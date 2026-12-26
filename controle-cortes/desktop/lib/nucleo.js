'use strict';
// Núcleo do app desktop (v3): implementa todas as funções de window.cc (ver ARQUITETURA.md) sem
// depender do Electron. O main.js só injeta caminhos, safeStorage, diálogos e repassa via IPC.
//
// Modelo v3: a CONTA (usuario + senha) é aberta neste computador SEMPRE pela nuvem (QA 17: não existe mais abrir
// sem internet): senha (ou o "Manter conectado" deste computador), computador aprovado pelo e-mail da empresa e não
// bloqueado. Dentro dela há até 3 PERFIS (nome e, opcional, PIN de 6 números conferido na nuvem). Todos os perfis
// veem os mesmos cortes; cada alteração grava o nome do perfil escolhido. Com a conta ABERTA o trabalho continua sem
// internet (fila de envio); a licença assinada decide se o app pode ser usado; quando ela vence (app aberto), tudo
// trava e o app passa a consultar o pagamento a cada 5 s até liberar.

const path = require('node:path');
const { ErroApp } = require('./api');
const { criarStore } = require('./store');
const { criarBackup, lerArquivoBackup } = require('./backup');
const { criarSincronizador } = require('./sync');
const { hojeLocal, hojeBrasil, diasEntre, somarMeses, dataValida, texto, REGEX_UUID } = require('./corte');
const licencaLib = require('./licenca');

const REGEX_USUARIO = /^[A-Za-z0-9._-]{3,40}$/;
/** Maior espera aceita por setTimeout (acima disso o Node dispara na hora). */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** Data e hora ISO (ex.: criado_em vindo da nuvem); outra coisa não vai para o arquivo local nem para a tela. */
const dataHoraValida = (v) => typeof v === 'string' && v.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v));
const ACOES_ADMIN = new Set(['mais_um_mes', 'bloquear', 'desbloquear', 'definir_vencimento', 'observacao', 'teste_gratis']);
/** Teste grátis que acabou: o MESMO bloqueio de assinatura vencida (mesmo código), só a mensagem muda. */
const MSG_TESTE_ACABOU = 'Seu teste grátis acabou. Agora assine para continuar usando.';
// Estorno/contestação do pagamento tirou o acesso (QA 24): a nuvem trava na hora; aqui só muda a mensagem.
const MSG_ESTORNADO = 'Pagamento estornado. Para continuar usando, faça um novo pagamento.';
const MSG_SEM_INTERNET = 'Sem internet. Para abrir a conta é preciso estar conectado.';
/** Códigos da nuvem que encerram a sessão deste computador (senha trocada, computador bloqueado ou removido). */
const CODIGOS_SESSAO_ENCERRADA = new Set(['SESSAO_INVALIDA', 'SESSAO_REVOGADA', 'APARELHO_BLOQUEADO']);
const MAX_ERROS_PIN = 5;
const TRAVA_PIN_MS = 15 * 60_000;

const temporizadorPadrao = {
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; },
  clearTimeout: (t) => clearTimeout(t),
};

/** Sessão com a nuvem: access token em memória, refresh token guardado (cifrado) na conta local. */
function criarSessao({ api, conta, deviceId, aoAtualizar, aoEncerrar = () => {}, accessToken = null }) {
  let access = accessToken;
  let renovando = null;

  function renovar() {
    if (renovando) return renovando;
    renovando = (async () => {
      const refresh = conta.lerRefresh();
      if (!refresh) throw new ErroApp('Sua sessão expirou. Saia da conta e entre de novo com a senha.', 'SESSAO_EXPIRADA');
      try {
        // `usuario`: a nuvem só diz "bloqueado" se o bloqueio for NESTA conta (QA 23).
        const usuario = conta.dados && conta.dados.conta && typeof conta.dados.conta.usuario === 'string' ? conta.dados.conta.usuario : undefined;
        const r = await api.chamar('POST', '/v1/renovar', { corpo: { refresh_token: refresh, device_id: deviceId, usuario } });
        access = r.access_token;
        aoAtualizar(r);
        return r;
      } catch (e) {
        // Só os códigos da própria nuvem encerram a sessão: um 401 que não veio dela (proxy/portal de wi-fi
        // respondendo HTML ou um JSON qualquer sem esses códigos) não apaga nada.
        const encerrada = e.status === 401 && CODIGOS_SESSAO_ENCERRADA.has(e.codigo);
        // Refresh guardado já trocou (entrou de novo com a senha enquanto este pedido andava): a sessão
        // encerrada é a antiga — não apaga a nova nem fecha a conta.
        if (encerrada && conta.lerRefresh() !== refresh) throw e;
        if (encerrada) {
          // A nuvem encerrou a sessão (senha trocada, computador bloqueado ou removido pelo principal...): fecha NA
          // HORA, no primeiro contato que deu certo. Apaga a licença local e o "Manter conectado" deste computador.
          // Para voltar: entrar de novo com a senha (com internet; bloqueado não volta).
          conta.guardarRefresh(null);
          conta.dados.manterConectado = false;
          conta.dados.licenca = null;
          try { conta.salvar(); } catch { /* fecha assim mesmo */ }
          const erro = e.codigo === 'APARELHO_BLOQUEADO'
            ? new ErroApp(e.message || 'Este computador foi bloqueado nesta conta.', 'APARELHO_BLOQUEADO', 401)
            : new ErroApp('Este computador foi desconectado da conta (senha trocada ou computador removido). Entre de novo com a senha da conta.', 'SESSAO_EXPIRADA');
          aoEncerrar(erro);
          throw erro;
        }
        throw e;
      }
    })().finally(() => { renovando = null; });
    return renovando;
  }

  async function chamar(metodo, rota, corpo) {
    if (!access) await renovar();
    try {
      return await api.chamar(metodo, rota, { corpo, token: access });
    } catch (e) {
      if (e.status !== 401 || e.codigo !== 'NAO_AUTENTICADO') throw e;
      await renovar();
      return api.chamar(metodo, rota, { corpo, token: access });
    }
  }

  return { chamar, renovar, temAccess: () => !!access };
}

/**
 * @param {object} op
 * @param {string} op.pastaDados        app.getPath('userData')
 * @param {string} op.pastaDocumentos   app.getPath('documents')
 * @param {{disponivel, cifrar, decifrar}|null} op.cofre  safeStorage
 * @param {ReturnType<import('./api').criarApi>} op.api
 * @param {string|null} op.chavePublicaPem
 * @param {string} op.deviceId
 * @param {string} op.deviceNome
 * @param {string} [op.deviceSo]                   sistema (ex.: "Windows 11 Pro") — vai no e-mail de aprovação
 * @param {number} [op.intervaloAprovacaoMs]       consulta do "Permitir" no e-mail enquanto espera (3 s)
 * @param {{salvar(sugestao): Promise<string|null>, abrir(): Promise<string|null>, abrirPasta(pasta): Promise<void>}} op.dialogos
 * @param {(evento: string, dados: object) => void} op.emitir
 * @param {() => Date} [op.relogio]                 injetável nos testes
 * @param {{setTimeout, clearTimeout}} [op.temporizador]  injetável nos testes (relógio falso)
 * @param {number} [op.intervaloPagamentoMs]        consulta do pagamento enquanto precisa pagar (5 s)
 */
function criarNucleo({
  pastaDados, pastaDocumentos, cofre = null, api, chavePublicaPem, deviceId, deviceNome = 'Computador', deviceSo = '',
  dialogos = {}, emitir = () => {}, relogio = () => new Date(), intervaloSyncMs = 30_000, esperaBackupMs = 1000,
  intervaloPagamentoMs = 5000, intervaloAprovacaoMs = 3000, temporizador = temporizadorPadrao, verificarLicenca = licencaLib.verificarLicenca,
}) {
  const store = criarStore({ pastaBase: pastaDados, cofre, relogio });
  /**
   * Conta aberta: {conta (ContaLocal), sessao, sync, backup, offline, perfilAtual, timerVencimento,
   * timerPagamento, consultandoPagamento, precisaPagarAnterior}
   */
  let ativo = null;
  /**
   * Etapa de entrada em andamento (conta ainda NÃO aberta), guardada só em memória (os segredos não vão para a tela):
   * {tipo: 'cadastro', usuario, cadastroId, manterConectado} | {tipo: 'email', usuario, tokenEmail, manterConectado}
   * | {tipo: 'aprovacao', usuario, pedidoId, pedidoSegredo, manterConectado, timer, consultando}
   */
  let pendente = null;
  /** PIN errado contado também aqui: perfil id → {erros, ate (ms)}. A nuvem é quem manda; isto só adianta a trava. */
  const travasPin = new Map();

  // ---------- utilidades ----------
  const validarUsuario = (u) => {
    if (typeof u !== 'string' || !REGEX_USUARIO.test(u.trim())) throw new ErroApp('Usuário inválido.', 'DADOS_INVALIDOS');
    return u.trim();
  };
  const validarSenhaInformada = (s) => {
    if (typeof s !== 'string' || !s) throw new ErroApp('Informe a senha.', 'DADOS_INVALIDOS');
    if (s.length > 1024) throw new ErroApp('Senha longa demais.', 'DADOS_INVALIDOS');
    return s;
  };
  const validarId = (id, oque) => {
    if (typeof id !== 'string' || !REGEX_UUID.test(id)) throw new ErroApp(`${oque} inválido.`, 'DADOS_INVALIDOS');
    return id.toLowerCase();
  };
  const nomePerfilValido = (nome) => texto(nome, 'o nome do perfil', 40, true);
  const validarCodigo = (c) => {
    const v = typeof c === 'string' ? c.replace(/\s+/g, '') : typeof c === 'number' ? String(c) : '';
    if (!/^\d{6}$/.test(v)) throw new ErroApp('O código tem 6 números (veja o e-mail).', 'DADOS_INVALIDOS');
    return v;
  };
  const validarPin = (pin) => {
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) throw new ErroApp('O PIN precisa ter 6 números.', 'PIN_INVALIDO');
    return pin;
  };
  const validarEmailInformado = (email) => {
    if (typeof email !== 'string' || !email.trim() || email.length > 254) throw new ErroApp('Informe um e-mail válido.', 'EMAIL_INVALIDO');
    return email.trim();
  };
  const corpoDevice = () => ({ device_id: deviceId, device_nome: deviceNome, device_so: deviceSo });
  /** Sem internet → mensagem da situação; outros erros passam como vieram. */
  const semInternet = (e, mensagem) => (e && e.codigo === 'SEM_INTERNET' ? new ErroApp(mensagem, 'SEM_INTERNET') : e);
  const respostaInvalida = () => new ErroApp('O servidor respondeu de forma inesperada. Tente de novo em instantes.', 'RESPOSTA_INVALIDA');
  const mesmoUsuario = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  /** Usa a instância já aberta quando é a conta aberta (evita duas cópias do mesmo arquivo). */
  const abrirLocal = (usuario) => (ativo && mesmoUsuario(ativo.conta.usuario, usuario) ? ativo.conta : store.abrir(usuario));

  // ---------- licença ----------
  /** Verifica a licença guardada. Só ela decide se precisa pagar (nunca status/super_admin em JSON). */
  function situacaoLicenca(conta) {
    const d = conta.dados;
    if (!chavePublicaPem || !d.licenca) return { valida: false, motivo: chavePublicaPem ? 'SEM_LICENCA' : 'SEM_CHAVE', validoAte: null };
    const r = verificarLicenca(d.licenca, chavePublicaPem, { agora: relogio(), maiorHorarioVisto: d.maiorHorarioVisto, deviceId });
    let valida = r.valida;
    if (valida && r.payload.conta_id !== d.conta.id) valida = false;
    // Guarda o maior horário visto (detecta relógio atrasado de propósito); grava no máximo 1x por minuto.
    if (Number.isFinite(r.maiorHorarioVisto) && r.maiorHorarioVisto > (d.maiorHorarioVisto || 0) + 60_000) {
      d.maiorHorarioVisto = r.maiorHorarioVisto;
      try { conta.salvar(); } catch { /* tenta de novo depois */ }
    }
    // payload (assinatura conferida, da conta): só para saber se a licença vem do teste grátis (`teste: true`).
    const payload = r.payload && r.payload.conta_id === d.conta.id && r.motivo !== 'ASSINATURA_INVALIDA' && r.motivo !== 'APARELHO_DIFERENTE' ? r.payload : null;
    return { valida, motivo: valida ? null : r.motivo || 'OUTRA_CONTA', validoAte: valida ? Date.parse(r.payload.valido_ate) : null, payload };
  }

  /**
   * Teste grátis, pela licença ASSINADA (vale sem internet): `emTeste` = a licença válida vem do teste (vence no fim
   * dele, com hora); `testeAcabou` = a licença venceu e era do teste, ou a nuvem disse que o teste acabou (e a conta
   * não pagou depois). Só muda mensagens — o bloqueio é o mesmo de assinatura vencida.
   */
  function situacaoTeste(conta, lic = situacaoLicenca(conta)) {
    const c = conta.dados.conta;
    if (c.super_admin) return { emTeste: false, testeAcabou: false, testeAte: null, estornado: false };
    const doTeste = !!(lic.payload && lic.payload.teste === true);
    const emTeste = lic.valida && doTeste;
    // Estornado (QA 24): licença assinada da nuvem dizendo que travou por estorno, ou a nuvem disse (sem licença valendo).
    const estornado = !lic.valida && (!!(lic.payload && lic.payload.estornado === true) || c.estornado === true);
    const testeAcabou = !lic.valida && !estornado && ((doTeste && lic.motivo === 'EXPIRADA') || c.teste_acabou === true);
    const testeAte = emTeste ? new Date(lic.validoAte).toISOString() : (typeof c.teste_ate === 'string' ? c.teste_ate : null);
    return { emTeste, testeAcabou, testeAte, estornado };
  }

  /** Data de emissão (ms) de uma licença com assinatura válida; null se inválida. */
  function emissaoLicenca(token) {
    if (!chavePublicaPem || typeof token !== 'string') return null;
    const r = verificarLicenca(token, chavePublicaPem, { agora: relogio(), deviceId });
    if (!r.payload || r.motivo === 'ASSINATURA_INVALIDA' || r.motivo === 'APARELHO_DIFERENTE') return null;
    const t = Date.parse(r.payload.emitido_em);
    return Number.isFinite(t) ? t : null;
  }
  /**
   * "Hoje" da retenção local (apaga daqui o que saiu há mais de 12 meses): o relógio deste computador, mas no máximo
   * 1 dia depois do horário da NUVEM (emissão da licença guardada, assinada). QA 26: com o relógio do Windows anos
   * adiantado, só abrir a conta apagava DESTE computador, para sempre, o histórico que a nuvem ainda tem (nada baixa de
   * novo o que já foi baixado) — e o backup em Documentos era regravado sem ele. Relógio atrasado: vale o dele.
   */
  function agoraRetencao(conta) {
    const agora = relogio();
    const emissao = emissaoLicenca(conta.dados.licenca);
    return emissao == null ? agora : new Date(Math.min(agora.getTime(), emissao + 86_400_000));
  }
  /** A licença recebida é verdadeira e mais nova que a guardada? */
  function licencaMaisNova(nova, atual) {
    const tNova = emissaoLicenca(nova);
    if (tNova == null) return false;
    const tAtual = emissaoLicenca(atual);
    return tAtual == null || tNova > tAtual;
  }

  function contaParaTela(conta, lic = situacaoLicenca(conta)) {
    const licencaValida = lic.valida;
    const t = situacaoTeste(conta, lic);
    const c = conta.dados.conta;
    const hoje = hojeBrasil(relogio());
    const superAdmin = !!c.super_admin;
    let status = superAdmin ? 'ativa' : c.status;
    if (status === 'ativa' && !licencaValida && !superAdmin) status = 'atrasada';
    return {
      nome: c.nome,
      usuario: c.usuario,
      status,
      pago_ate: superAdmin ? null : c.pago_ate || null,
      // Contado aqui (Brasília) para o contador continuar certo sem internet.
      dias_restantes: superAdmin || !c.pago_ate ? null : Math.max(0, diasEntre(hoje, c.pago_ate)),
      super_admin: superAdmin,
      // Teste grátis: em_teste → o aviso do canto mostra quanto falta (teste_ate, com hora); teste_acabou → a tela de
      // pagamento diz "Seu teste grátis acabou. Agora assine para continuar usando."
      teste_ate: superAdmin ? null : t.testeAte,
      em_teste: t.emTeste,
      teste_acabou: t.testeAcabou,
      estornado: t.estornado, // a tela de pagamento diz "Pagamento estornado. Para continuar usando, faça um novo pagamento."
      // E-mail da empresa (mascarado: "b***@gmail.com") — vai o código de cadastro, aprovação de computador, senha e PIN.
      email_mascarado: typeof c.email_mascarado === 'string' ? c.email_mascarado : null,
      email_verificado: c.email_verificado === true,
    };
  }
  const perfisParaTela = (conta) => conta.dados.perfis.map((p) => ({ id: p.id, nome: p.nome, tem_pin: !!p.tem_pin }));
  const aparelhoParaTela = (conta) => (conta.dados.aparelho ? { ...conta.dados.aparelho } : null);

  /** EstadoLogin v3. */
  function estadoDe(conta, a = ativo && ativo.conta === conta ? ativo : null) {
    const lic = situacaoLicenca(conta);
    return {
      conta: contaParaTela(conta, lic),
      perfis: perfisParaTela(conta),
      perfilAtual: a && a.perfilAtual ? { ...a.perfilAtual } : null,
      // Este computador na conta: só o principal gerencia os outros (Computadores) e troca o e-mail.
      aparelho: aparelhoParaTela(conta),
      manterConectado: !!conta.dados.manterConectado,
      ultimoPerfilId: conta.dados.ultimoPerfilId || null,
      licencaValida: lic.valida,
      // Só a licença ASSINADA decide. Não usar super_admin/status aqui: o arquivo local é editável
      // e um servidor falso (CC_NUVEM_URL) poderia responder super_admin: true.
      precisaPagar: !lic.valida,
      limiteEmUso: !!conta.dados.limiteEmUso,
      offline: !!(a && a.offline),
    };
  }
  const precisaPagar = (a) => !situacaoLicenca(a.conta).valida;

  const contaDaNuvem = (r) => (r && r.conta && typeof r.conta === 'object' && typeof r.conta.id === 'string' && r.conta.id ? r.conta : null);
  /** Sessão (registrar/entrar) com a conta pedida; senão a resposta não serve (nuvem com defeito). */
  function exigirSessao(r, usuario) {
    const c = contaDaNuvem(r);
    if (!c || typeof c.usuario !== 'string' || !mesmoUsuario(c.usuario, usuario)) {
      throw new ErroApp('O servidor respondeu de forma inesperada. Tente de novo em instantes.', 'RESPOSTA_INVALIDA');
    }
    return r;
  }

  /** Atualiza a conta local com a resposta da nuvem (Sessão ou /v1/eu). */
  function aplicarRespostaNuvem(conta, r) {
    const d = conta.dados;
    // Só uma conta com id: `conta` estragada (nuvem com defeito: texto, objeto sem id) passava por "outra conta" e
    // apagava a cópia local inteira — inclusive os cortes que ainda não tinham subido.
    const rConta = contaDaNuvem(r);
    if (rConta && d.conta.id && rConta.id !== d.conta.id) {
      // Mesmo usuário, outra conta (conta recriada na nuvem): descarta a cópia local antiga.
      d.cortes = {}; d.outbox = []; d.ultimo_rev = 0; d.ultimaSync = null; d.perfis = []; d.ultimoPerfilId = null;
    }
    if (rConta) {
      d.conta = {
        id: String(r.conta.id),
        nome: typeof r.conta.nome === 'string' ? r.conta.nome.slice(0, 80) : d.conta.nome,
        // O usuário (nome da pasta local) nunca muda depois de criado.
        usuario: mesmoUsuario(r.conta.usuario, d.conta.usuario) ? r.conta.usuario : d.conta.usuario,
        status: typeof r.conta.status === 'string' ? r.conta.status : 'pendente',
        pago_ate: typeof r.conta.pago_ate === 'string' ? r.conta.pago_ate : null,
        super_admin: !!r.conta.super_admin, // só para mostrar a aba Clientes; a nuvem confere sempre
        // Teste grátis (só para mensagens; quem decide o acesso é a licença assinada).
        teste_ate: typeof r.conta.teste_ate === 'string' && dataHoraValida(r.conta.teste_ate) ? r.conta.teste_ate : null,
        teste_acabou: r.conta.teste_acabou === true,
        estornado: r.conta.estornado === true,
        email_mascarado: typeof r.conta.email_mascarado === 'string' ? r.conta.email_mascarado.slice(0, 260) : null,
        email_verificado: r.conta.email_verificado === true,
      };
    }
    if (r && r.aparelho && typeof r.aparelho === 'object' && typeof r.aparelho.id === 'string' && REGEX_UUID.test(r.aparelho.id)) {
      d.aparelho = { id: r.aparelho.id.toLowerCase(), nome: typeof r.aparelho.nome === 'string' ? r.aparelho.nome.slice(0, 80) : '', principal: r.aparelho.principal === true };
    }
    if (Array.isArray(r.perfis)) {
      // Sessão e /v1/eu mandam só {id, nome}: a data de criação (de GET /v1/perfis) que já estava guardada fica.
      const criadoEm = new Map(d.perfis.filter((p) => p && p.criado_em).map((p) => [p.id, p.criado_em]));
      const temPin = new Map(d.perfis.map((p) => [p.id, !!p.tem_pin]));
      d.perfis = r.perfis
        .filter((p) => p && typeof p.id === 'string' && REGEX_UUID.test(p.id) && typeof p.nome === 'string')
        .slice(0, 10)
        // criado_em: a tela de Configurações → Perfis mostra "Criado em dd/mm/aaaa" (a nuvem manda; fica no cache).
        .map((p) => {
          const id = p.id.toLowerCase();
          const criado = dataHoraValida(p.criado_em) ? p.criado_em : criadoEm.get(id);
          // tem_pin: escolher o perfil pede o PIN (conferido na nuvem). Sem o campo na resposta, fica o que já sabia.
          const pin = typeof p.tem_pin === 'boolean' ? p.tem_pin : !!temPin.get(id);
          return { id, nome: p.nome.slice(0, 40), tem_pin: pin, ...(criado ? { criado_em: criado } : {}) };
        });
    }
    if (typeof r.licenca === 'string' && licencaMaisNova(r.licenca, d.licenca)) {
      d.licenca = r.licenca;
      // Licença nova acabou de vir da nuvem: realinha o "maior horário visto" com o relógio atual
      // (se o relógio estava adiantado e foi corrigido, não pode ficar bloqueado para sempre).
      // Relógio muito atrasado em relação à nuvem continua barrado pela data de emissão da licença.
      // SEGURANÇA: só para licença com assinatura válida e emitida DEPOIS da que já temos — senão um
      // servidor falso poderia reapresentar uma licença antiga (verdadeira) e zerar a proteção do relógio.
      // (O horário de agora, e não "nenhum": é o que a conferência logo abaixo gravaria — numa segunda gravação
      // do dados.json inteiro a cada sincronização.)
      d.maiorHorarioVisto = relogio().getTime();
    }
    if (typeof r.refresh_token === 'string') conta.guardarRefresh(r.refresh_token);
    conta.salvar();
    if (ativo && ativo.conta === conta) {
      ajustarPerfilAtual(ativo);
      reavaliar(ativo);
    }
  }

  /** O perfil escolhido foi renomeado ou excluído (talvez em outro computador)? */
  function ajustarPerfilAtual(a) {
    if (!a.perfilAtual) return;
    const p = a.conta.dados.perfis.find((x) => x.id === a.perfilAtual.id);
    a.perfilAtual = p ? { id: p.id, nome: p.nome } : null;
  }

  // ---------- eventos, vencimento na hora e liberação na hora ----------
  function eventoSync(a = ativo) {
    if (!a || ativo !== a) return;
    const st = a.sync.estado();
    if (st.online) a.offline = false;
    const lic = situacaoLicenca(a.conta);
    a.precisaPagarAnterior = !lic.valida;
    // `conta` (nome, pago_ate, dias...) vai junto: pagou/renomeou em outro computador → a tela se atualiza.
    // `perfis` também: perfil criado/renomeado/excluído em outro computador → "Quem está usando?" e Configurações →
    // Perfis acompanham (antes ficavam com a lista velha até sair e voltar).
    emitir('sync', { ...st, licencaValida: lic.valida, precisaPagar: !lic.valida, limiteEmUso: !!a.conta.dados.limiteEmUso, perfilAtual: a.perfilAtual ? { ...a.perfilAtual } : null, conta: contaParaTela(a.conta, lic), perfis: perfisParaTela(a.conta), aparelho: aparelhoParaTela(a.conta) });
  }

  /**
   * Limite de 3 computadores USANDO a conta ao mesmo tempo. A nuvem decide (409 LIMITE_EM_USO na
   * sincronização). Fica gravado: este computador continua travado até uma sincronização dar certo
   * (inclusive se fechar e abrir o programa sem internet).
   */
  function atualizarLimiteEmUso(a, st) {
    const antes = !!a.conta.dados.limiteEmUso;
    let agora = antes;
    if (st.erro === 'LIMITE_EM_USO') agora = true;
    else if (!st.erro && st.online) agora = false; // sincronizou: tem vaga
    if (agora === antes) return;
    a.conta.dados.limiteEmUso = agora;
    a.conta.salvar();
  }

  /**
   * Confere a licença e ajusta tudo: agenda o timer do vencimento, liga/desliga a consulta do
   * pagamento e avisa a tela (evento `sync`) quando "precisa pagar" muda. Retorna true se avisou.
   */
  function reavaliar(a) {
    if (!a || ativo !== a) return false;
    const lic = situacaoLicenca(a.conta);
    agendarVencimento(a, lic);
    if (!lic.valida) iniciarConsultaPagamento(a);
    else pararConsultaPagamento(a);
    if (a.precisaPagarAnterior !== !lic.valida) {
      const liberou = a.precisaPagarAnterior === true && lic.valida;
      eventoSync(a);
      if (liberou) a.sync.agendar(); // pagou: sincroniza logo (sobe o que ficou na fila, baixa novidades)
      return true;
    }
    return false;
  }

  /** Timer para o instante exato em que a licença vence (re-agenda em etapas se passar de ~24,8 dias). */
  function agendarVencimento(a, lic = situacaoLicenca(a.conta)) {
    if (a.timerVencimento) { temporizador.clearTimeout(a.timerVencimento); a.timerVencimento = null; }
    if (!lic.valida || !Number.isFinite(lic.validoAte)) return;
    const espera = Math.min(Math.max(lic.validoAte - relogio().getTime(), 0), MAX_TIMER_MS);
    a.timerVencimento = temporizador.setTimeout(() => {
      a.timerVencimento = null;
      reavaliar(a); // se venceu: trava e avisa; se ainda não (espera longa), agenda o resto
    }, espera);
  }

  function iniciarConsultaPagamento(a) {
    if (a.timerPagamento || a.consultandoPagamento || ativo !== a) return;
    a.timerPagamento = temporizador.setTimeout(() => { a.timerPagamento = null; consultarPagamento(a); }, intervaloPagamentoMs);
  }
  function pararConsultaPagamento(a) {
    if (a.timerPagamento) { temporizador.clearTimeout(a.timerPagamento); a.timerPagamento = null; }
  }

  /** Enquanto precisa pagar: pergunta à nuvem se o pagamento caiu; se sim, busca a licença nova. */
  async function consultarPagamento(a) {
    if (ativo !== a || !precisaPagar(a)) return;
    a.consultandoPagamento = true;
    try {
      const p = await a.sessao.chamar('GET', '/v1/pagamento');
      if (p && p.licenca_ativa) await atualizarDaNuvem(a);
    } catch (e) {
      if (e && e.codigo === 'SEM_INTERNET') a.offline = true;
    } finally {
      a.consultandoPagamento = false;
      if (ativo === a && precisaPagar(a)) iniciarConsultaPagamento(a);
    }
  }

  async function atualizarDaNuvem(a = ativo) {
    if (!a) return;
    const r = await a.sessao.chamar('GET', '/v1/eu');
    if (ativo === a) a.offline = false;
    aplicarRespostaNuvem(a.conta, r);
  }

  // ---------- abrir / fechar a conta ----------
  function ativar(conta, { accessToken = null, offline = false } = {}) {
    if (ativo) desativar();
    const sessao = criarSessao({
      api, conta, deviceId, accessToken, aoAtualizar: (r) => aplicarRespostaNuvem(conta, r),
      // Sessão encerrada pela nuvem: fecha a conta neste computador na hora e avisa a tela (volta ao início).
      aoEncerrar: (erro) => {
        if (!ativo || ativo.conta !== conta) return;
        const st = ativo.sync.estado();
        ativo.encerradoPor = erro; // sync.agora() devolve o motivo (senha trocada / computador bloqueado)
        desativar();
        emitir('sync', { ...st, erro: erro.codigo, mensagem: erro.message, sessaoEncerrada: true, licencaValida: false, precisaPagar: false, perfilAtual: null });
      },
    });
    const a = {
      conta, sessao, offline, sync: null, backup: null, perfilAtual: null,
      timerVencimento: null, timerPagamento: null, consultandoPagamento: false, precisaPagarAnterior: undefined,
    };
    a.backup = criarBackup({
      pastaDocumentos, usuario: conta.usuario, debounceMs: esperaBackupMs,
      obterCortes: () => conta.todosVivos(),
      // Cópia local nova (dados.json perdido/corrompido, computador formatado, conta recriada): o backup que
      // já existe pode ter cortes que nunca subiram — guarda uma cópia dele antes de sobrescrever.
      copiaNova: !conta.dados.ultimaSync,
      aoErro: (e) => console.error('Falha ao gravar backup:', e.message),
    });
    a.sync = criarSincronizador({
      chamar: sessao.chamar,
      conta,
      intervaloMs: intervaloSyncMs,
      relogio,
      agoraRetencao: () => agoraRetencao(conta),
      aoMudar: () => {
        const st = a.sync.estado();
        if (!st.sincronizando) atualizarLimiteEmUso(a, st);
        if (!st.sincronizando && st.recebidos > 0) a.backup.agendar(); // o que veio de outro computador entra no backup
        if (!reavaliar(a)) eventoSync(a);
      },
      // A cada rodada: licença/perfis atualizados (pagou em outro PC, renomearam um perfil...).
      antesDeSincronizar: () => atualizarDaNuvem(a),
      aoAssinaturaInativa: () => atualizarDaNuvem(a),
    });
    ativo = a;
    a.precisaPagarAnterior = precisaPagar(a);
    // Retenção grava o arquivo: com disco cheio não pode impedir de abrir a conta (roda de novo em cada sincronização).
    try { conta.aplicarRetencao(agoraRetencao(conta)); } catch (e) { console.error('Retenção não gravada:', e.code || e.message); }
    a.backup.agendar();
    reavaliar(a);
    a.sync.iniciar().then(() => {
      if (ativo === a) a.backup.agendar(); // os cortes baixados também entram no backup
    });
    return estadoDe(conta, a);
  }

  function desativar() {
    if (!ativo) return Promise.resolve();
    const a = ativo;
    ativo = null;
    if (a.timerVencimento) temporizador.clearTimeout(a.timerVencimento);
    pararConsultaPagamento(a);
    const rodada = a.sync.parar();
    a.backup.parar();
    return liberarVaga(a, rodada);
  }

  /**
   * Avisa a nuvem que este computador parou de usar a conta (libera a vaga dos 3 na hora). Melhor esforço.
   * Sem "Manter conectado": ENCERRA a sessão na nuvem (POST /v1/sair, que também libera a vaga) e esquece o token —
   * na próxima vez a senha é pedida. Com "Manter conectado": só libera a vaga (DELETE /v1/uso).
   */
  function liberarVaga(a, rodada = Promise.resolve()) {
    const refresh = a.conta.lerRefresh();
    if (a.conta.removida || !refresh) return Promise.resolve();
    // Espera a sincronização que já estava a caminho: se ela chegasse à nuvem depois do DELETE, ocuparia a vaga de novo.
    // Não manda se, nesse meio tempo, a conta foi removida deste computador (a remoção do aparelho já libera)
    // ou aberta de novo aqui (a abertura nova está usando a vaga).
    const mandar = () => {
      if (a.conta.removida || (ativo && ativo.conta === a.conta)) return null;
      if (a.conta.dados.manterConectado) return a.sessao.chamar('DELETE', '/v1/uso');
      // Pelo refresh token (sem renovar: renovar aqui poderia pegar o token de uma abertura nova desta conta).
      return api.chamar('POST', '/v1/sair', { corpo: { refresh_token: refresh } }).then(() => {
        if (!a.conta.dados.manterConectado && a.conta.lerRefresh() === refresh && !(ativo && ativo.conta === a.conta)) a.conta.guardarRefresh(null);
      });
    };
    let rodadaAcabou = false;
    const fimRodada = Promise.resolve(rodada).catch(() => {}).then(() => { rodadaAcabou = true; });
    // Rede lenta: espera a rodada no máximo 1 s e manda assim mesmo (o fechamento inteiro fica em ~2 s). Se a
    // rodada ainda estava a caminho, manda de novo quando ela terminar (se o programa ainda estiver aberto).
    const pedido = Promise.race([fimRodada, new Promise((ok) => temporizador.setTimeout(ok, 1000))])
      .then(() => {
        if (!rodadaAcabou) fimRodada.then(mandar).catch(() => {});
        return mandar();
      })
      .catch(() => {});
    return Promise.race([pedido, new Promise((ok) => temporizador.setTimeout(ok, 2000))]);
  }

  function exigirConta() {
    if (!ativo) throw new ErroApp('Abra uma conta primeiro.', 'NAO_AUTENTICADO');
    return ativo;
  }
  function exigirLicenca() {
    const a = exigirConta();
    if (precisaPagar(a)) {
      reavaliar(a); // garante que a tela de pagamento apareça e a consulta do pagamento esteja ligada
      const t = situacaoTeste(a.conta);
      throw new ErroApp(t.estornado ? MSG_ESTORNADO : t.testeAcabou ? MSG_TESTE_ACABOU : 'Assinatura vencida. Faça o pagamento para continuar usando.', 'ASSINATURA_INATIVA');
    }
    return a;
  }
  /**
   * Sem vaga entre os 3 computadores em uso: nada que altere a conta (cortes, perfis, nome). Continuam
   * liberados o que serve para sair da espera: perfis.listar/escolher, computadores, senha, pagamento, sync, sair.
   */
  function exigirVaga(a) {
    if (a.conta.dados.limiteEmUso) {
      a.sync.agendar(); // tenta de novo logo (pode ter liberado uma vaga)
      throw new ErroApp('A conta já está sendo usada em 3 computadores ao mesmo tempo. Feche o programa em um deles para usar aqui.', 'LIMITE_EM_USO');
    }
    return a;
  }
  /** Cortes/estoque: licença válida, vaga de uso e um perfil escolhido. */
  function exigirUso() {
    const a = exigirVaga(exigirLicenca());
    if (!a.perfilAtual) throw new ErroApp('Escolha um perfil para continuar.', 'PERFIL_NAO_ESCOLHIDO');
    return a;
  }
  /** Depois de qualquer alteração: backup + sincronização. */
  function alterou(a) {
    a.backup.agendar();
    a.sync.agendar();
  }
  const online = (metodo, rota, corpo) => exigirConta().sessao.chamar(metodo, rota, corpo);

  // ---------- antes de abrir a conta ----------
  function limparPendente() {
    if (pendente && pendente.timer) temporizador.clearTimeout(pendente.timer);
    pendente = null;
  }
  function novoPendente(p) {
    limparPendente();
    pendente = { ...p, timer: null, consultando: null };
    return pendente;
  }
  function exigirPendente(tipo) {
    if (!pendente || pendente.tipo !== tipo) {
      const msg = { cadastro: 'Comece o cadastro de novo.', email: 'Entre de novo com a senha da conta.', aprovacao: 'Entre de novo com a senha da conta.' }[tipo];
      throw new ErroApp(msg, 'SEM_PENDENCIA');
    }
    return pendente;
  }

  /** Abre a conta com uma Sessão que a nuvem acabou de dar (entrar, cadastro, e-mail confirmado, aprovação, manter conectado). */
  async function abrirComSessao(r, usuario, manterConectado) {
    exigirSessao(r, usuario);
    if (ativo) await desativar(); // espera o "parei de usar" da abertura anterior chegar antes da nova
    const conta = store.abrir(r.conta.usuario) || store.criar(r.conta.usuario);
    conta.dados.manterConectado = !!manterConectado;
    aplicarRespostaNuvem(conta, r); // guarda o refresh token (no disco só com "Manter conectado"), licença, perfis...
    const est = ativar(conta, { accessToken: r.access_token });
    // QA 27: o arquivo desta conta estava estragado — a cópia dele foi guardada (store.criar) e os dados voltam da nuvem.
    // A tela avisa uma vez.
    if (conta.recuperada) { est.dadosRecuperados = true; conta.recuperada = null; }
    return est;
  }

  /** Esquece a sessão deste computador nesta conta (token, "Manter conectado" e licença). */
  function esquecerSessao(conta) {
    conta.guardarRefresh(null);
    conta.dados.manterConectado = false;
    conta.dados.licenca = null;
    try { conta.salvar(); } catch { /* grava na próxima */ }
  }

  /**
   * Resposta de erro do login/renovação: guarda a etapa pendente (e-mail da conta antiga, aprovação do computador) e
   * devolve o erro para a tela SEM os segredos (token_email, pedido_segredo ficam só aqui).
   */
  function erroDeEntrada(e, usuario, manterConectado) {
    if (!e || !e.codigo) return e;
    if (e.codigo === 'SEM_INTERNET') return new ErroApp(MSG_SEM_INTERNET, 'SEM_INTERNET');
    const d = e.dados || {};
    if (e.codigo === 'EMAIL_PENDENTE' && typeof d.token_email === 'string') {
      novoPendente({ tipo: 'email', usuario, tokenEmail: d.token_email, manterConectado });
      return new ErroApp(e.message, e.codigo, e.status, { expira_em: d.expira_em });
    }
    if (e.codigo === 'APARELHO_AGUARDANDO' && typeof d.pedido_id === 'string' && typeof d.pedido_segredo === 'string') {
      const p = novoPendente({ tipo: 'aprovacao', usuario, pedidoId: d.pedido_id, pedidoSegredo: d.pedido_segredo, manterConectado });
      agendarAprovacao(p);
      return new ErroApp(e.message, e.codigo, e.status, { email_mascarado: d.email_mascarado, expira_em: d.expira_em, email_enviado: d.email_enviado === true });
    }
    if (e.codigo === 'APARELHO_BLOQUEADO') {
      // Arquivo da conta ocupado ou de versão mais nova (VERSAO_NOVA): o aviso continua sendo o do bloqueio (QA 23).
      let conta = null;
      try { conta = abrirLocal(usuario); } catch { /* só não apaga a sessão guardada agora */ }
      if (conta && !(ativo && ativo.conta === conta)) esquecerSessao(conta);
    }
    return e;
  }

  /**
   * Cadastro, etapa 1: manda o código de 6 números para o e-mail da empresa. A conta só é criada na nuvem depois do
   * código (confirmarCadastro). → {etapa: 'CODIGO_EMAIL', email_mascarado, expira_em}
   * `dados || {}`: null vindo da tela (o padrão `= {}` só vale para undefined) virava TypeError ("Erro inesperado").
   */
  async function registrar(dados) {
    const { nome, senha, manterConectado } = dados || {};
    const usuario = validarUsuario((dados || {}).usuario);
    validarSenhaInformada(senha);
    const email = validarEmailInformado((dados || {}).email);
    limparPendente();
    let r;
    try {
      r = await api.chamar('POST', '/v1/registrar', { corpo: { nome, usuario, senha, email, ...corpoDevice() } });
    } catch (e) { throw semInternet(e, 'Sem internet. Para criar a conta é preciso estar conectado.'); }
    if (!r || typeof r.cadastro_id !== 'string') throw respostaInvalida();
    novoPendente({ tipo: 'cadastro', usuario, cadastroId: r.cadastro_id, manterConectado: !!manterConectado });
    return { etapa: 'CODIGO_EMAIL', email_mascarado: r.email_mascarado || null, expira_em: r.expira_em || null };
  }

  /** Cadastro, etapa 2: o código do e-mail cria a conta; este computador vira o principal. → EstadoLogin */
  async function confirmarCadastro(dados) {
    const p = exigirPendente('cadastro');
    const codigo = validarCodigo((dados || {}).codigo);
    let r;
    try {
      r = await api.chamar('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: p.cadastroId, codigo, device_id: deviceId } });
    } catch (e) {
      if (pendente === p && (e.codigo === 'CADASTRO_INVALIDO' || e.codigo === 'USUARIO_EXISTE')) limparPendente();
      throw semInternet(e, 'Sem internet. Para criar a conta é preciso estar conectado.');
    }
    if (pendente === p) limparPendente();
    return abrirComSessao(r, p.usuario, p.manterConectado);
  }

  /** Manda outro código do cadastro (o anterior para de valer). → {email_mascarado, expira_em} */
  async function reenviarCodigoCadastro() {
    const p = exigirPendente('cadastro');
    try {
      return await api.chamar('POST', '/v1/registrar/reenviar', { corpo: { cadastro_id: p.cadastroId, device_id: deviceId } });
    } catch (e) {
      if (pendente === p && e.codigo === 'CADASTRO_INVALIDO') limparPendente();
      throw semInternet(e, 'Sem internet. Conecte-se para receber o código.');
    }
  }

  /**
   * Abre a conta com a senha — SEMPRE pela nuvem (sem internet: SEM_INTERNET). Erros com etapa a seguir:
   * EMAIL_PENDENTE (conta antiga sem e-mail → email.informarPendente), APARELHO_AGUARDANDO (computador novo →
   * esperar o "Permitir" no e-mail; evento 'aprovacao'), APARELHO_BLOQUEADO, LIMITE_APARELHOS, SENHA_INCORRETA.
   */
  async function entrar(dados) {
    const { senha, manterConectado } = dados || {};
    const usuario = validarUsuario((dados || {}).usuario);
    validarSenhaInformada(senha);
    limparPendente();
    let r;
    try {
      r = await api.chamar('POST', '/v1/entrar', { corpo: { usuario, senha, ...corpoDevice() } });
    } catch (e) { throw erroDeEntrada(e, usuario, !!manterConectado); }
    return abrirComSessao(r, usuario, !!manterConectado);
  }

  /**
   * "Manter conectado": abre a conta sem a senha, com o token guardado neste computador — também conferido pela nuvem
   * (senha trocada, computador bloqueado/removido ou sessão vencida → PRECISA_SENHA / APARELHO_BLOQUEADO).
   */
  async function entrarAutomatico(dados) {
    const usuario = validarUsuario((dados || {}).usuario);
    limparPendente();
    const conta = abrirLocal(usuario);
    const refresh = conta && conta.dados.manterConectado ? conta.lerRefresh() : null;
    if (!refresh) throw new ErroApp('Digite a senha da conta.', 'PRECISA_SENHA');
    let r;
    try {
      r = await api.chamar('POST', '/v1/renovar', { corpo: { refresh_token: refresh, device_id: deviceId, usuario } });
    } catch (e) {
      if (e.codigo === 'SEM_INTERNET') throw new ErroApp(MSG_SEM_INTERNET, 'SEM_INTERNET');
      if (e.status === 401 && CODIGOS_SESSAO_ENCERRADA.has(e.codigo)) {
        if (conta.lerRefresh() === refresh) esquecerSessao(conta);
        if (e.codigo === 'APARELHO_BLOQUEADO') throw new ErroApp(e.message, 'APARELHO_BLOQUEADO', 401);
        throw new ErroApp('Entre de novo com a senha da conta.', 'PRECISA_SENHA');
      }
      throw e;
    }
    return abrirComSessao(r, usuario, true);
  }

  /** Desliga o "Manter conectado" desta conta neste computador (apaga o token do disco e encerra a sessão guardada). */
  async function desligarManterConectado(dados) {
    const usuario = validarUsuario((dados || {}).usuario);
    const conta = abrirLocal(usuario);
    if (!conta) throw new ErroApp('Conta não encontrada neste computador.', 'NAO_ENCONTRADO');
    if (ativo && ativo.conta === conta) {
      conta.definirManterConectado(false); // a sessão aberta continua; ao fechar, é encerrada
      conta.salvar();
      return { ok: true };
    }
    const refresh = conta.lerRefresh();
    esquecerSessao(conta);
    if (refresh) api.chamar('POST', '/v1/sair', { corpo: { refresh_token: refresh } }).catch(() => {});
    return { ok: true };
  }

  // ---- conta antiga sem e-mail (entrar respondeu EMAIL_PENDENTE) ----
  const email = {
    /** Informa o e-mail da empresa; o código vai para ele. → {email_mascarado, expira_em} */
    async informarPendente(dados) {
      const p = exigirPendente('email');
      const em = validarEmailInformado((dados || {}).email);
      try {
        return await api.chamar('POST', '/v1/email/pendente', { corpo: { token_email: p.tokenEmail, device_id: deviceId, email: em } });
      } catch (e) {
        if (pendente === p && e.codigo === 'TOKEN_INVALIDO') limparPendente();
        throw semInternet(e, 'Sem internet. Conecte-se para continuar.');
      }
    },
    /** Código do e-mail: confirma o e-mail e abre a conta (este computador vira o principal se não houver). → EstadoLogin */
    async confirmarPendente(dados) {
      const p = exigirPendente('email');
      const codigo = validarCodigo((dados || {}).codigo);
      let r;
      try {
        r = await api.chamar('POST', '/v1/email/pendente/confirmar', { corpo: { token_email: p.tokenEmail, device_id: deviceId, codigo } });
      } catch (e) {
        if (pendente === p && e.codigo === 'TOKEN_INVALIDO') limparPendente();
        throw semInternet(e, 'Sem internet. Conecte-se para continuar.');
      }
      if (pendente === p) limparPendente();
      return abrirComSessao(r, p.usuario, p.manterConectado);
    },
  };

  // ---- computador novo esperando o "Permitir" no e-mail ----
  function agendarAprovacao(p) {
    if (pendente !== p || p.timer) return;
    p.timer = temporizador.setTimeout(() => {
      p.timer = null;
      consultarAprovacao(p).catch(() => {});
    }, intervaloAprovacaoMs);
  }

  /**
   * Pergunta à nuvem se o pedido foi respondido. Uma consulta por vez (a sessão só é entregue uma vez).
   * Fim (aprovado/bloqueado/expirado/concluido/invalido): emite 'aprovacao' {situacao, estado?} uma vez só.
   */
  function consultarAprovacao(p) {
    if (pendente !== p) return Promise.resolve({ situacao: 'cancelado' });
    if (p.consultando) return p.consultando;
    const fim = (r) => {
      if (pendente === p) limparPendente();
      emitir('aprovacao', r);
      return r;
    };
    p.consultando = (async () => {
      let r;
      try {
        r = await api.chamar('POST', '/v1/aparelhos/pedido', { corpo: { pedido_id: p.pedidoId, pedido_segredo: p.pedidoSegredo, device_id: deviceId } });
      } catch (e) {
        if (pendente !== p) return { situacao: 'cancelado' };
        if (e.codigo === 'PEDIDO_INVALIDO') return fim({ situacao: 'invalido' });
        agendarAprovacao(p); // sem internet / erro passageiro: tenta de novo
        return { situacao: 'pendente', offline: e.codigo === 'SEM_INTERNET' };
      }
      if (pendente !== p) return { situacao: 'cancelado' };
      const situacao = r && typeof r.situacao === 'string' ? r.situacao : 'pendente';
      if (situacao === 'aprovado' && r.sessao) {
        limparPendente();
        let estado;
        try {
          estado = await abrirComSessao(r.sessao, p.usuario, p.manterConectado);
        } catch (e) {
          // A nuvem já entregou a sessão (uma vez só) e o computador já está aprovado: se abrir a conta aqui falhou
          // (arquivo em uso, resposta estragada), a tela não pode ficar esperando para sempre — entrar de novo com a
          // senha abre direto (QA 21).
          console.error('Falha ao abrir a conta aprovada:', e && (e.codigo || e.code || e.message));
          return fim({ situacao: 'concluido', erro: (e && e.codigo) || 'ERRO' });
        }
        return fim({ situacao: 'aprovado', estado });
      }
      if (situacao === 'pendente') {
        agendarAprovacao(p);
        return { situacao: 'pendente', expira_em: r.expira_em || null };
      }
      return fim({ situacao: ['bloqueado', 'expirado', 'concluido'].includes(situacao) ? situacao : 'invalido' });
    })().finally(() => { p.consultando = null; });
    return p.consultando;
  }

  const aprovacao = {
    /** → {situacao: 'pendente'|'aprovado'|'bloqueado'|'expirado'|'concluido'|'invalido'|'nenhuma', estado?, expira_em?, offline?} */
    async consultar() {
      if (!pendente || pendente.tipo !== 'aprovacao') return { situacao: 'nenhuma' };
      return consultarAprovacao(pendente);
    },
    /** Manda o e-mail de novo (link novo; o anterior para de valer). → {email_mascarado, expira_em} */
    async reenviar() {
      const p = exigirPendente('aprovacao');
      try {
        return await api.chamar('POST', '/v1/aparelhos/pedido/reenviar', { corpo: { pedido_id: p.pedidoId, pedido_segredo: p.pedidoSegredo, device_id: deviceId } });
      } catch (e) { throw semInternet(e, 'Sem internet. Conecte-se para reenviar o e-mail.'); }
    },
    /** Para de esperar (volta para a tela de entrar). */
    async cancelar() { if (pendente && pendente.tipo === 'aprovacao') limparPendente(); return { ok: true }; },
  };

  // ---- esqueci minha senha ----
  const senha = {
    /** Manda um código para o e-mail da empresa. Mesma resposta se o usuário não existir. → {ok, email_mascarado, mensagem, expira_em} */
    async esqueci(dados) {
      const usuario = validarUsuario((dados || {}).usuario);
      try { return await api.chamar('POST', '/v1/senha/esqueci', { corpo: { usuario } }); }
      catch (e) { throw semInternet(e, 'Sem internet. Conecte-se para receber o código.'); }
    },
    /** Código + senha nova. Encerra a conta em TODOS os computadores (inclusive "Manter conectado"). → {ok} */
    async redefinir(dados) {
      const { codigo, nova } = dados || {};
      const usuario = validarUsuario((dados || {}).usuario);
      const cod = validarCodigo(codigo);
      validarSenhaInformada(nova);
      let r;
      try { r = await api.chamar('POST', '/v1/senha/redefinir', { corpo: { usuario, codigo: cod, nova } }); }
      catch (e) { throw semInternet(e, 'Sem internet. Conecte-se para trocar a senha.'); }
      const conta = abrirLocal(usuario);
      if (conta && !(ativo && ativo.conta === conta)) esquecerSessao(conta);
      return r;
    },
  };

  /**
   * Apaga os dados desta conta neste computador e tira o computador da conta na nuvem. A senha é conferida NA NUVEM
   * (não existe mais senha guardada aqui): sem internet → SEM_INTERNET. O backup em Documentos fica.
   */
  async function removerContaDoComputador(dados) {
    const { senha: s } = dados || {};
    const usuario = validarUsuario((dados || {}).usuario);
    const conta = abrirLocal(usuario);
    // QA 29: conta com o arquivo danificado também aparece na tela inicial (e em "Gerenciar contas"): remover tem de
    // funcionar sem conseguir abrir o arquivo.
    const danificada = !conta && store.listarContas().some((c) => c.danificado && mesmoUsuario(c.usuario, usuario));
    if (!conta && !danificada) throw new ErroApp('Conta não encontrada neste computador.', 'NAO_ENCONTRADO');
    if (typeof s !== 'string' || !s) throw new ErroApp('Senha incorreta.', 'SENHA_INCORRETA');
    if (conta && ativo && ativo.conta === conta) await ativo.sync.agora().catch(() => {}); // tenta não perder alterações pendentes
    try {
      await api.chamar('POST', '/v1/aparelhos/remover-este', { corpo: { usuario, senha: s, device_id: deviceId } });
    } catch (e) {
      if (e.codigo === 'SENHA_INCORRETA') throw new ErroApp('Senha incorreta.', 'SENHA_INCORRETA');
      throw semInternet(e, 'Sem internet. Para remover a conta deste computador é preciso estar conectado (a senha é conferida no servidor).');
    }
    store.remover(conta ? conta.usuario : usuario); // a cópia aberta não grava mais; a vaga e as sessões já saíram na nuvem
    if (conta && ativo && ativo.conta === conta) desativar();
    return { ok: true };
  }

  // ---------- conta aberta ----------
  async function estadoLogin() {
    const a = exigirConta();
    try { await atualizarDaNuvem(a); } catch (e) { if (e.codigo === 'SEM_INTERNET') a.offline = true; }
    return estadoDe(a.conta, a);
  }

  /** Fecha a conta neste computador (volta para a tela inicial). Mantém o "Manter conectado" como estava. */
  async function fecharConta() {
    limparPendente();
    await desativar();
    return { ok: true };
  }

  /** "Sair da conta": fecha, encerra a sessão na nuvem e DESLIGA o "Manter conectado" deste computador. */
  async function sairDaConta() {
    limparPendente();
    const a = ativo;
    if (a) {
      a.conta.definirManterConectado(false);
      try { a.conta.salvar(); } catch { /* o token sai do disco na próxima gravação */ }
    }
    await desativar();
    return { ok: true };
  }

  const nomeDoPerfil = (a) => a.perfilAtual.nome;

  // Regras de data do programa (decisão do produto):
  // - entrada: no máximo 12 meses para trás e nunca depois de hoje (ao registrar, e ao editar se mudou);
  // - baixa: sempre no dia do clique; a data de saída não é escolhida nem editada.
  // Um ano digitado errado fazia a retenção (12 meses após a saída) apagar o corte na hora, em todo lugar.
  // A conta local (sync, backup) continua aceitando qualquer data válida que já exista.
  function conferirEntrada(data) {
    // Data que não existe, vazia ou fora do formato ("2028-02-30", "", "29/02/2028"): a validação da conta dá a
    // mensagem certa ("Data de entrada inválida.") — comparada como texto, caía em "depois de hoje"/"12 meses".
    if (!dataValida(data)) return;
    const hoje = hojeLocal(relogio());
    if (data > hoje) throw new ErroApp('A data de entrada não pode ser depois de hoje.', 'DADOS_INVALIDOS');
    const min = somarMeses(hoje, -12);
    if (data < min) throw new ErroApp(`A data de entrada pode ser de no máximo 12 meses atrás (a partir de ${min.split('-').reverse().join('/')}).`, 'DADOS_INVALIDOS');
  }

  const vivoOuNulo = (a, id) => { try { return a.conta._vivo(id); } catch { return null; } };

  const cortes = {
    async criar(campos = {}) {
      const a = exigirUso();
      conferirEntrada((campos || {}).data_entrada);
      const c = a.conta.criar(campos, nomeDoPerfil(a)); alterou(a); return c;
    },
    async editar(id, campos = {}) {
      const a = exigirUso();
      const { data_saida, ...resto } = campos || {}; // saída não se edita: é o dia em que deram baixa
      if (resto.data_entrada !== undefined) {
        // Corte que não existe (excluído em outro computador com a edição aberta aqui): "não encontrado" vem de
        // conta.editar — a regra dos 12 meses dava a mensagem errada para um corte antigo com a data sem mudar.
        const atual = vivoOuNulo(a, id);
        if (atual && resto.data_entrada !== atual.data_entrada) conferirEntrada(resto.data_entrada);
      }
      const c = a.conta.editar(id, resto, nomeDoPerfil(a)); alterou(a); return c;
    },
    async darBaixa(id) {
      const a = exigirUso();
      const atual = vivoOuNulo(a, id);
      const hoje = hojeLocal(relogio());
      // Entrada "amanhã" vinda de outro computador com relógio/fuso adiantado: a saída não fica antes dela.
      const dia = atual && typeof atual.data_entrada === 'string' && atual.data_entrada > hoje ? atual.data_entrada : hoje;
      const c = a.conta.darBaixa(id, dia, nomeDoPerfil(a));
      alterou(a);
      return c;
    },
    async desfazerBaixa(id) { const a = exigirUso(); const c = a.conta.desfazerBaixa(id, nomeDoPerfil(a)); alterou(a); return c; },
    async excluir(id) { const a = exigirUso(); a.conta.excluir(id); alterou(a); return { ok: true }; },
    async pesquisar(filtro = {}) { return exigirUso().conta.pesquisar(filtro || {}); },
    async ultimosMovimentos(op = {}) { return exigirUso().conta.ultimosMovimentos(op || {}); },
  };

  const estoque = {
    async resumo() { return exigirUso().conta.resumo(); },
    async listar(filtro = {}) { return exigirUso().conta.listarEstoque(filtro || {}); },
  };

  /** Perfis: criar/renomear/excluir exigem internet (SEM_INTERNET); a lista fica em cache para abrir offline. */
  const perfis = {
    async listar() {
      const a = exigirLicenca();
      try {
        const lista = await a.sessao.chamar('GET', '/v1/perfis');
        if (Array.isArray(lista)) aplicarRespostaNuvem(a.conta, { perfis: lista });
      } catch (e) {
        // Sem internet: lista em cache. Disco cheio/travado (e.code de sistema): a lista nova já está em memória,
        // só não foi gravada — mostrar a lista não pode falhar por isso.
        // Certificado recusado (NUVEM_INSEGURA, QA 23): a nuvem não foi alcançada — como sem internet, usa o cache.
        if (e.codigo !== 'SEM_INTERNET' && e.codigo !== 'NUVEM_INSEGURA' && !(e.code && !e.codigo)) throw e;
      }
      return a.conta.dados.perfis.map((p) => ({ id: p.id, nome: p.nome, tem_pin: !!p.tem_pin, criado_em: p.criado_em || null }));
    },
    /** `pin` opcional (6 números): escolher o perfil vai pedir o PIN. */
    async criar(nome, pin) {
      const a = exigirVaga(exigirLicenca());
      const corpo = { nome: nomePerfilValido(nome) };
      if (pin !== undefined && pin !== null && pin !== '') corpo.pin = validarPin(pin);
      const p = await a.sessao.chamar('POST', '/v1/perfis', corpo);
      const lista = a.conta.dados.perfis.filter((x) => x.id !== p.id).concat({ id: p.id, nome: p.nome, tem_pin: !!p.tem_pin, criado_em: p.criado_em });
      aplicarRespostaNuvem(a.conta, { perfis: lista });
      return { id: p.id, nome: p.nome, tem_pin: !!p.tem_pin };
    },
    /** Perfil com PIN: `prova` = {pin_atual} ou {senha} (da conta) — a nuvem exige (QA 20). */
    async renomear(id, nome, prova) {
      const a = exigirVaga(exigirLicenca());
      id = validarId(id, 'Perfil');
      const p = await a.sessao.chamar('PUT', '/v1/perfis/' + id, { nome: nomePerfilValido(nome), ...provaPin(prova) });
      aplicarRespostaNuvem(a.conta, { perfis: a.conta.dados.perfis.map((x) => (x.id === p.id ? { ...x, id: p.id, nome: p.nome } : x)) });
      return { id: p.id, nome: p.nome, tem_pin: !!(a.conta.dados.perfis.find((x) => x.id === p.id) || {}).tem_pin };
    },
    /** Perfil com PIN: `prova` = {pin_atual} ou {senha} (da conta) — a nuvem exige (QA 20). */
    async excluir(id, prova) {
      const a = exigirVaga(exigirLicenca());
      id = validarId(id, 'Perfil');
      await a.sessao.chamar('DELETE', '/v1/perfis/' + id, provaPin(prova));
      if (a.conta.dados.ultimoPerfilId === id) a.conta.dados.ultimoPerfilId = null;
      aplicarRespostaNuvem(a.conta, { perfis: a.conta.dados.perfis.filter((x) => x.id !== id) });
      return { ok: true };
    },
    /**
     * Define o perfil atual. Perfil com PIN: o PIN é conferido NA NUVEM (sem internet → SEM_INTERNET); 5 errados
     * travam o perfil 15 min (PERFIL_TRAVADO, dados.travado_ate). Perfil sem PIN: escolhe aqui (funciona sem
     * internet; a lista de quem tem PIN vem da nuvem a cada sincronização). Lembra o último escolhido neste
     * computador só para pré-selecionar.
     */
    async escolher(id, pin) {
      const a = exigirLicenca();
      id = validarId(id, 'Perfil');
      const p = a.conta.dados.perfis.find((x) => x.id === id);
      if (!p) throw new ErroApp('Perfil não encontrado.', 'NAO_ENCONTRADO');
      if (p.tem_pin) await conferirPin(a, p, pin);
      if (ativo !== a) throw new ErroApp('A conta foi fechada neste computador.', 'NAO_AUTENTICADO');
      a.perfilAtual = { id: p.id, nome: p.nome };
      a.conta.dados.ultimoPerfilId = p.id;
      // Só lembra o último perfil usado: disco cheio não pode impedir de trabalhar (grava na próxima).
      try { a.conta.salvar(); } catch { /* grava na próxima */ }
      eventoSync(a);
      return estadoDe(a.conta, a);
    },
    async atual() {
      const a = exigirConta();
      return a.perfilAtual ? { ...a.perfilAtual } : null;
    },
    /**
     * Coloca, troca ou tira (pin_novo: null) o PIN. Perfil que já tem PIN: prova com pin_atual OU senha (da conta).
     * → {ok, tem_pin}
     */
    async definirPin(id, dados) {
      const a = exigirVaga(exigirLicenca());
      id = validarId(id, 'Perfil');
      const { pin_novo, pin_atual, senha: senhaConta } = dados || {};
      const corpo = { pin_novo: pin_novo === null || pin_novo === '' ? null : validarPin(pin_novo) };
      if (pin_atual !== undefined && pin_atual !== null && pin_atual !== '') corpo.pin_atual = validarPin(pin_atual);
      if (typeof senhaConta === 'string' && senhaConta) corpo.senha = senhaConta;
      const r = await a.sessao.chamar('PUT', `/v1/perfis/${id}/pin`, corpo);
      travasPin.delete(id);
      marcarTemPin(a, id, !!(r && r.tem_pin));
      return { ok: true, tem_pin: !!(r && r.tem_pin) };
    },
    /** "Esqueci meu PIN": código no e-mail da empresa. → {email_mascarado, expira_em} */
    async esqueciPin(id) {
      const a = exigirConta();
      return a.sessao.chamar('POST', `/v1/perfis/${validarId(id, 'Perfil')}/pin/esqueci`);
    },
    /** Código do e-mail + PIN novo (destrava o perfil). → {ok, tem_pin: true} */
    async redefinirPin(id, dados) {
      const a = exigirConta();
      id = validarId(id, 'Perfil');
      const { codigo, pin_novo } = dados || {};
      const r = await a.sessao.chamar('POST', `/v1/perfis/${id}/pin/redefinir`, { codigo: validarCodigo(codigo), pin_novo: validarPin(pin_novo) });
      travasPin.delete(id);
      marcarTemPin(a, id, true);
      void r;
      return { ok: true, tem_pin: true };
    },
  };

  /**
   * Prova para mexer num perfil com PIN (renomear, excluir): {pin_atual} (6 números) ou {senha} da conta. Só o que
   * veio; a nuvem decide se precisa (perfil sem PIN não pede nada; com PIN e sem prova → PIN_NECESSARIO).
   */
  function provaPin(prova) {
    const { pin_atual, senha: senhaConta } = prova && typeof prova === 'object' ? prova : {};
    if (pin_atual !== undefined && pin_atual !== null && pin_atual !== '') return { pin_atual: validarPin(pin_atual) };
    if (typeof senhaConta === 'string' && senhaConta) return { senha: validarSenhaInformada(senhaConta) };
    return {};
  }

  function marcarTemPin(a, id, tem) {
    if (ativo !== a) return;
    aplicarRespostaNuvem(a.conta, { perfis: a.conta.dados.perfis.map((x) => (x.id === id ? { ...x, tem_pin: tem } : x)) });
  }

  /** PIN do perfil conferido na nuvem, com a trava contada também aqui (5 errados → 15 min). */
  async function conferirPin(a, p, pin) {
    const agora = relogio().getTime();
    const trava = travasPin.get(p.id);
    if (trava && trava.ate > agora) {
      throw new ErroApp('Este perfil está travado por 15 minutos depois de 5 PINs errados. Espere ou use "Esqueci meu PIN".', 'PERFIL_TRAVADO', 423, { travado_ate: new Date(trava.ate).toISOString() });
    }
    if (pin === undefined || pin === null || pin === '') throw new ErroApp('Digite o PIN deste perfil.', 'PIN_NECESSARIO');
    validarPin(pin);
    try {
      await a.sessao.chamar('POST', `/v1/perfis/${p.id}/pin/conferir`, { pin });
      travasPin.delete(p.id);
    } catch (e) {
      if (e.codigo === 'SEM_INTERNET') throw new ErroApp('Sem internet. Para escolher um perfil com PIN é preciso estar conectado.', 'SEM_INTERNET');
      if (e.codigo === 'PIN_INCORRETO') {
        const erros = (trava && !trava.ate ? trava.erros : 0) + 1; // trava vencida: recomeça
        if (erros >= MAX_ERROS_PIN) {
          travasPin.set(p.id, { erros: 0, ate: agora + TRAVA_PIN_MS });
          throw new ErroApp('Este perfil está travado por 15 minutos depois de 5 PINs errados. Espere ou use "Esqueci meu PIN".', 'PERFIL_TRAVADO', 423, { travado_ate: new Date(agora + TRAVA_PIN_MS).toISOString() });
        }
        travasPin.set(p.id, { erros, ate: 0 });
      } else if (e.codigo === 'PERFIL_TRAVADO') {
        const ate = e.dados && Date.parse(e.dados.travado_ate);
        // Horário da nuvem; se o relógio daqui estiver diferente, no máximo 15 min a partir de agora.
        travasPin.set(p.id, { erros: 0, ate: Math.min(Number.isFinite(ate) ? ate : Infinity, agora + TRAVA_PIN_MS) });
      } else if (e.codigo === 'PIN_NECESSARIO') {
        marcarTemPin(a, p.id, true);
      }
      throw e;
    }
  }

  const conta = {
    async mudarNome(nome) {
      const a = exigirVaga(exigirConta());
      const r = await a.sessao.chamar('PUT', '/v1/conta', { nome });
      aplicarRespostaNuvem(a.conta, { conta: r.conta });
      return { nome: a.conta.dados.conta.nome };
    },
    async mudarSenha(dados) {
      const { atual, nova } = dados || {};
      const a = exigirConta();
      // A nuvem troca e derruba a conta nos OUTROS computadores na hora (no primeiro contato deles); este continua.
      // Nada de senha guardada aqui.
      await a.sessao.chamar('POST', '/v1/conta/senha', { atual, nova });
      return { ok: true };
    },
    /** Trocar o e-mail da empresa (só no computador principal): senha + código no e-mail NOVO. → {email_mascarado, expira_em} */
    async mudarEmail(dados) {
      const { senha: senhaConta } = dados || {};
      const em = validarEmailInformado((dados || {}).email);
      validarSenhaInformada(senhaConta);
      return exigirConta().sessao.chamar('POST', '/v1/conta/email', { senha: senhaConta, email: em });
    },
    /** Código que chegou no e-mail novo. O antigo recebe um aviso. → {conta: {email_mascarado, ...}} */
    async confirmarEmail(dados) {
      const a = exigirConta();
      const r = await a.sessao.chamar('POST', '/v1/conta/email/confirmar', { codigo: validarCodigo((dados || {}).codigo) });
      if (ativo === a && r && r.conta) aplicarRespostaNuvem(a.conta, { conta: r.conta });
      return { conta: contaParaTela(a.conta) };
    },
  };

  const backup = {
    async info() { return exigirConta().backup.info(); },
    async baixar() {
      const a = exigirConta();
      const sugestao = path.join(a.backup.pasta, `backup-bn-estoque-${hojeLocal(relogio())}.json`);
      const destino = dialogos.salvar ? await dialogos.salvar(sugestao) : null;
      if (!destino) return { cancelado: true };
      return { arquivo: a.backup.exportarPara(destino) };
    },
    async carregar() {
      exigirUso();
      const origem = dialogos.abrir ? await dialogos.abrir() : null;
      if (!origem) return { cancelado: true };
      const lido = lerArquivoBackup(origem, relogio());
      const a = exigirUso(); // a conta pode ter sido fechada enquanto o diálogo estava aberto
      // Backup de OUTRA conta (outra empresa) misturaria os registros e subiria para a nuvem e os outros PCs.
      if (lido.usuario && !mesmoUsuario(lido.usuario, a.conta.usuario)) {
        throw new ErroApp(`Este backup é da conta "${lido.usuario}". Abra essa conta para restaurá-lo.`, 'BACKUP_INVALIDO');
      }
      const r = a.conta.importar(lido.cortes);
      alterou(a);
      return { ...r, invalidos: lido.invalidos };
    },
    async abrirPasta() {
      const a = exigirConta();
      a.backup.salvarAgora();
      if (dialogos.abrirPasta) await dialogos.abrirPasta(a.backup.pasta);
      return { pasta: a.backup.pasta };
    },
  };

  const sync = {
    async estado() {
      const a = exigirConta();
      const lic = situacaoLicenca(a.conta);
      return { ...a.sync.estado(), licencaValida: lic.valida, precisaPagar: !lic.valida, limiteEmUso: !!a.conta.dados.limiteEmUso, perfilAtual: a.perfilAtual ? { ...a.perfilAtual } : null };
    },
    async agora() {
      const a = exigirConta();
      await a.sync.agora();
      // A pessoa fechou e abriu a conta de novo durante a rodada: o resultado atrasado é da conta antiga e não
      // pode derrubar a que está aberta agora — devolve o estado da atual.
      if (ativo && ativo !== a) return sync.estado();
      // A nuvem encerrou a sessão durante a rodada (a conta já foi fechada e a tela avisada).
      if (ativo !== a) {
        if (a.encerradoPor && a.encerradoPor.codigo === 'APARELHO_BLOQUEADO') throw new ErroApp(a.encerradoPor.message, 'APARELHO_BLOQUEADO', 401);
        throw new ErroApp('A conta foi fechada neste computador. Entre de novo com a senha da conta.', 'SESSAO_EXPIRADA');
      }
      return sync.estado();
    },
  };

  const pagamento = {
    async estado() {
      const a = exigirConta();
      const r = await a.sessao.chamar('GET', '/v1/pagamento');
      if (r && r.licenca_ativa && precisaPagar(a)) atualizarDaNuvem(a).catch(() => {});
      return r;
    },
    async gerar(dados) { const { forma, cpf_cnpj, nome } = dados || {}; return online('POST', '/v1/pagamento', { forma, cpf_cnpj, nome }); },
    /** Só em modo teste (a nuvem responde 404 em produção). Libera na hora. */
    async simular() {
      const a = exigirConta();
      const r = await a.sessao.chamar('POST', '/v1/pagamento/simular');
      await atualizarDaNuvem(a).catch(() => {});
      return r;
    },
  };

  /**
   * Computadores da conta. O PRINCIPAL vê todos e remove/bloqueia/desbloqueia os outros; os outros veem só a si
   * mesmos e podem se remover (SO_PRINCIPAL para o resto).
   */
  const aparelhos = {
    async listar() {
      const l = await online('GET', '/v1/aparelhos');
      return Array.isArray(l) ? l.map((x) => ({ ...x, atual: !!(x && x.este) })) : l;
    },
    /** Remover este computador fecha a conta aqui na hora (→ {ok, saiu: true}); para voltar, aprovação pelo e-mail. */
    async remover(id) {
      const a = exigirConta();
      id = validarId(id, 'Computador');
      const r = await a.sessao.chamar('DELETE', '/v1/aparelhos/' + id);
      if (ativo === a && a.conta.dados.aparelho && a.conta.dados.aparelho.id === id) {
        esquecerSessao(a.conta);
        const st = a.sync.estado();
        desativar();
        emitir('sync', { ...st, erro: 'APARELHO_REMOVIDO', mensagem: 'Este computador saiu da conta.', sessaoEncerrada: true, licencaValida: false, precisaPagar: false, perfilAtual: null });
        return { ok: true, saiu: true };
      }
      return r;
    },
    /** Só o principal: bloqueia (não entra nem com a senha certa; sessões caem na hora; não conta nos 5). */
    async bloquear(id) { return online('POST', `/v1/aparelhos/${validarId(id, 'Computador')}/bloquear`); },
    /** Só o principal: [{id, nome, so, bloqueado_em}] */
    async bloqueados() { return online('GET', '/v1/aparelhos/bloqueados'); },
    /** Só o principal: o computador volta a poder pedir aprovação. */
    async desbloquear(id) { return online('DELETE', '/v1/aparelhos/bloqueados/' + validarId(id, 'Bloqueio')); },
    /** Tornar ESTE computador o principal: senha + link de confirmação no e-mail. → {email_mascarado, expira_em} */
    async pedirPrincipal(dados) {
      const { senha: senhaConta } = dados || {};
      validarSenhaInformada(senhaConta);
      return online('POST', '/v1/aparelhos/principal', { senha: senhaConta });
    },
  };

  const admin = {
    async clientes() { return online('GET', '/v1/admin/clientes'); },
    /** Computadores de um cliente (só ver): {aparelhos, bloqueados, pedidos_pendentes} */
    async aparelhos(contaId) { return online('GET', `/v1/admin/clientes/${validarId(contaId, 'Cliente')}/aparelhos`); },
    /** Ação da aba Clientes; a nuvem exige e confere a senha do admin em cada ação. */
    async acao(contaId, dados) {
      const { acao, senha, pago_ate, observacao, horas } = dados || {};
      contaId = validarId(contaId, 'Cliente');
      if (typeof acao !== 'string' || !ACOES_ADMIN.has(acao)) throw new ErroApp('Ação inválida.', 'DADOS_INVALIDOS');
      if (typeof senha !== 'string' || !senha) throw new ErroApp('Digite a sua senha de administrador para confirmar.', 'SENHA_INCORRETA');
      const corpo = { acao, senha };
      if (pago_ate !== undefined) corpo.pago_ate = pago_ate;
      if (observacao !== undefined) corpo.observacao = observacao;
      if (horas !== undefined) corpo.horas = horas; // teste_gratis: 24, 48 ou 72 (a nuvem confere)
      return online('PUT', '/v1/admin/clientes/' + contaId, corpo);
    },
  };

  return {
    contasSalvas: async () => store.listarContas(),
    registrar,
    confirmarCadastro,
    reenviarCodigoCadastro,
    entrar,
    entrarAutomatico,
    desligarManterConectado,
    email,
    aprovacao,
    senha,
    removerContaDoComputador,
    estadoLogin,
    fecharConta,
    sairDaConta,
    perfis,
    conta,
    cortes,
    estoque,
    clientes: async () => exigirUso().conta.clientes(),
    backup,
    sync,
    pagamento,
    aparelhos,
    admin,
    /** Para o main.js ao fechar o app (libera a vaga na nuvem; espera no máximo ~2 s). */
    encerrar: () => { limparPendente(); return desativar(); },
    /** Só para testes. */
    _ativo: () => ativo,
  };
}

module.exports = { criarNucleo, criarSessao, MAX_TIMER_MS };
