'use strict';
// Núcleo do app desktop (v3): implementa todas as funções de window.cc (ver ARQUITETURA.md) sem
// depender do Electron. O main.js só injeta caminhos, safeStorage, diálogos e repassa via IPC.
//
// Modelo v3: a CONTA (usuario + senha) é aberta neste computador SEMPRE com senha; dentro dela há até
// 3 PERFIS (só nome, sem senha). Todos os perfis veem os mesmos cortes; cada alteração grava o nome
// do perfil escolhido. A licença assinada decide se o app pode ser usado; quando ela vence (app aberto
// ou ao abrir), tudo trava e o app passa a consultar o pagamento a cada 5 s até liberar.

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
        const r = await api.chamar('POST', '/v1/renovar', { corpo: { refresh_token: refresh, device_id: deviceId } });
        access = r.access_token;
        aoAtualizar(r);
        return r;
      } catch (e) {
        // Só os códigos da própria nuvem encerram a sessão: um 401 que não veio dela (proxy/portal de wi-fi
        // respondendo HTML ou um JSON qualquer sem esses códigos) não apaga nada.
        const encerrada = e.status === 401 && (e.codigo === 'SESSAO_INVALIDA' || e.codigo === 'SESSAO_REVOGADA');
        // Refresh guardado já trocou (entrou de novo com a senha enquanto este pedido andava): a sessão
        // encerrada é a antiga — não apaga a nova nem fecha a conta.
        if (encerrada && conta.lerRefresh() !== refresh) throw e;
        if (encerrada) {
          // A nuvem encerrou a sessão (computador desconectado, senha trocada em outro computador...):
          // apaga também a licença local, senão o computador continuaria usando a conta (e abrindo sem
          // internet com a senha antiga) até o vencimento. Para voltar: entrar de novo, com internet.
          conta.guardarRefresh(null);
          conta.dados.licenca = null;
          conta.salvar();
          const erro = new ErroApp('Este computador foi desconectado da conta (ou a senha foi trocada). Entre de novo com a senha da conta.', 'SESSAO_EXPIRADA');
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
 * @param {{salvar(sugestao): Promise<string|null>, abrir(): Promise<string|null>, abrirPasta(pasta): Promise<void>}} op.dialogos
 * @param {(evento: string, dados: object) => void} op.emitir
 * @param {() => Date} [op.relogio]                 injetável nos testes
 * @param {{setTimeout, clearTimeout}} [op.temporizador]  injetável nos testes (relógio falso)
 * @param {number} [op.intervaloPagamentoMs]        consulta do pagamento enquanto precisa pagar (5 s)
 */
function criarNucleo({
  pastaDados, pastaDocumentos, cofre = null, api, chavePublicaPem, deviceId, deviceNome = 'Computador',
  dialogos = {}, emitir = () => {}, relogio = () => new Date(), intervaloSyncMs = 30_000, esperaBackupMs = 1000,
  intervaloPagamentoMs = 5000, temporizador = temporizadorPadrao, verificarLicenca = licencaLib.verificarLicenca,
}) {
  const store = criarStore({ pastaBase: pastaDados, cofre, relogio });
  /**
   * Conta aberta: {conta (ContaLocal), sessao, sync, backup, offline, perfilAtual, timerVencimento,
   * timerPagamento, consultandoPagamento, precisaPagarAnterior}
   */
  let ativo = null;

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
    if (c.super_admin) return { emTeste: false, testeAcabou: false, testeAte: null };
    const doTeste = !!(lic.payload && lic.payload.teste === true);
    const emTeste = lic.valida && doTeste;
    const testeAcabou = !lic.valida && ((doTeste && lic.motivo === 'EXPIRADA') || c.teste_acabou === true);
    const testeAte = emTeste ? new Date(lic.validoAte).toISOString() : (typeof c.teste_ate === 'string' ? c.teste_ate : null);
    return { emTeste, testeAcabou, testeAte };
  }

  /** Data de emissão (ms) de uma licença com assinatura válida; null se inválida. */
  function emissaoLicenca(token) {
    if (!chavePublicaPem || typeof token !== 'string') return null;
    const r = verificarLicenca(token, chavePublicaPem, { agora: relogio(), deviceId });
    if (!r.payload || r.motivo === 'ASSINATURA_INVALIDA' || r.motivo === 'APARELHO_DIFERENTE') return null;
    const t = Date.parse(r.payload.emitido_em);
    return Number.isFinite(t) ? t : null;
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
    };
  }

  /** EstadoLogin v3. */
  function estadoDe(conta, a = ativo && ativo.conta === conta ? ativo : null) {
    const lic = situacaoLicenca(conta);
    return {
      conta: contaParaTela(conta, lic),
      perfis: conta.dados.perfis.map((p) => ({ id: p.id, nome: p.nome })),
      perfilAtual: a && a.perfilAtual ? { ...a.perfilAtual } : null,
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
      };
    }
    if (Array.isArray(r.perfis)) {
      // Sessão e /v1/eu mandam só {id, nome}: a data de criação (de GET /v1/perfis) que já estava guardada fica.
      const criadoEm = new Map(d.perfis.filter((p) => p && p.criado_em).map((p) => [p.id, p.criado_em]));
      d.perfis = r.perfis
        .filter((p) => p && typeof p.id === 'string' && REGEX_UUID.test(p.id) && typeof p.nome === 'string')
        .slice(0, 10)
        // criado_em: a tela de Configurações → Perfis mostra "Criado em dd/mm/aaaa" (a nuvem manda; fica no cache).
        .map((p) => {
          const id = p.id.toLowerCase();
          const criado = dataHoraValida(p.criado_em) ? p.criado_em : criadoEm.get(id);
          return { id, nome: p.nome.slice(0, 40), ...(criado ? { criado_em: criado } : {}) };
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
    emitir('sync', { ...st, licencaValida: lic.valida, precisaPagar: !lic.valida, limiteEmUso: !!a.conta.dados.limiteEmUso, perfilAtual: a.perfilAtual ? { ...a.perfilAtual } : null, conta: contaParaTela(a.conta, lic), perfis: a.conta.dados.perfis.map((p) => ({ id: p.id, nome: p.nome })) });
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
    try { conta.aplicarRetencao(); } catch (e) { console.error('Retenção não gravada:', e.code || e.message); }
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

  /** Avisa a nuvem que este computador parou de usar a conta (libera a vaga dos 3 na hora). Melhor esforço. */
  function liberarVaga(a, rodada = Promise.resolve()) {
    if (a.conta.removida || !a.conta.lerRefresh()) return Promise.resolve();
    // Espera a sincronização que já estava a caminho: se ela chegasse à nuvem depois do DELETE, ocuparia a vaga de novo.
    // Não manda se, nesse meio tempo, a conta foi removida deste computador (a remoção do aparelho já libera)
    // ou aberta de novo aqui (a abertura nova está usando a vaga).
    const mandar = () => (a.conta.removida || (ativo && ativo.conta === a.conta) ? null : a.sessao.chamar('DELETE', '/v1/uso'));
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
      throw new ErroApp(situacaoTeste(a.conta).testeAcabou ? MSG_TESTE_ACABOU : 'Assinatura vencida. Faça o pagamento para continuar usando.', 'ASSINATURA_INATIVA');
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
  // `dados || {}`: null vindo da tela (o padrão `= {}` só vale para undefined) virava TypeError ("Erro inesperado").
  async function registrar(dados) {
    let { nome, usuario, senha } = dados || {};
    usuario = validarUsuario(usuario);
    validarSenhaInformada(senha);
    const r = exigirSessao(await api.chamar('POST', '/v1/registrar', { corpo: { nome, usuario, senha, device_id: deviceId, device_nome: deviceNome } }), usuario);
    if (ativo) await desativar(); // espera o "parei de usar" da abertura anterior chegar antes da nova
    const conta = store.abrir(r.conta.usuario) || store.criar(r.conta.usuario);
    aplicarRespostaNuvem(conta, r);
    conta.definirSenha(senha);
    conta.salvar();
    return ativar(conta, { accessToken: r.access_token });
  }

  /** Abre a conta. SEMPRE com senha (não existe "manter conectado"). */
  async function entrar(dados) {
    let { usuario, senha } = dados || {};
    usuario = validarUsuario(usuario);
    validarSenhaInformada(senha);
    let r;
    try {
      r = exigirSessao(await api.chamar('POST', '/v1/entrar', { corpo: { usuario, senha, device_id: deviceId, device_nome: deviceNome } }), usuario);
    } catch (e) {
      // MUITAS_TENTATIVAS: alguém errando a senha de propósito não pode trancar o dono para fora — nas
      // contas já abertas neste computador a senha é conferida aqui (hash local), como sem internet.
      // Erro no servidor (5xx): também abre como sem internet (offline-first: nuvem com defeito não trava ninguém).
      const semInternet = e.codigo === 'SEM_INTERNET';
      if (!semInternet && e.codigo !== 'MUITAS_TENTATIVAS' && !(e.status >= 500)) throw e;
      // ---- sem internet: só contas já abertas neste computador, com a senha local e licença válida
      const conta = abrirLocal(usuario);
      if (!conta && !semInternet) throw e;
      if (!conta) throw new ErroApp('Sem internet. Para abrir a conta pela primeira vez neste computador é preciso estar conectado.', 'SEM_INTERNET');
      if (!conta.conferirSenha(senha)) throw new ErroApp('Usuário ou senha incorretos.', 'SENHA_INCORRETA');
      if (!situacaoLicenca(conta).valida) {
        if (!semInternet) throw e;
        if (situacaoTeste(conta).testeAcabou) throw new ErroApp(MSG_TESTE_ACABOU + ' Conecte-se à internet para assinar.', 'SEM_INTERNET');
        throw new ErroApp('Sem internet e a licença deste computador venceu. Conecte-se à internet para continuar.', 'SEM_INTERNET');
      }
      if (ativo) await desativar();
      return ativar(conta, { offline: true });
    }
    if (ativo) await desativar();
    const conta = store.abrir(r.conta.usuario) || store.criar(r.conta.usuario);
    aplicarRespostaNuvem(conta, r);
    if (!conta.conferirSenha(senha)) conta.definirSenha(senha);
    conta.salvar();
    return ativar(conta, { accessToken: r.access_token });
  }

  /** Apaga os dados desta conta neste computador (pede a senha; o backup em Documentos fica). */
  async function removerContaDoComputador(dados) {
    let { usuario, senha } = dados || {};
    usuario = validarUsuario(usuario);
    const conta = abrirLocal(usuario);
    if (!conta) throw new ErroApp('Conta não encontrada neste computador.', 'NAO_ENCONTRADO');
    let ok = conta.conferirSenha(senha);
    let tokenNuvem = null;
    if (!ok && typeof senha === 'string' && senha) {
      // A senha pode ter sido trocada em outro computador: confere na nuvem.
      try {
        const r = await api.chamar('POST', '/v1/entrar', { corpo: { usuario, senha, device_id: deviceId, device_nome: deviceNome } });
        ok = true;
        tokenNuvem = r.access_token;
      } catch (e) {
        // LIMITE_APARELHOS só vem depois de a nuvem aceitar a senha (este computador já não estava na conta).
        if (e.codigo === 'LIMITE_APARELHOS') ok = true;
        else if (e.codigo !== 'SENHA_INCORRETA' && e.codigo !== 'SEM_INTERNET') throw e;
      }
    }
    if (!ok) throw new ErroApp('Senha incorreta.', 'SENHA_INCORRETA');
    if (ativo && ativo.conta === conta) {
      await ativo.sync.agora().catch(() => {}); // tenta não perder alterações pendentes
      desativar();
    }
    const refresh = conta.lerRefresh();
    store.remover(conta.usuario);
    // Libera a vaga deste computador na conta (apagar o aparelho na nuvem também encerra as sessões dele).
    // Melhor esforço: sem internet, a vaga pode ser liberada depois em Computadores, por outro computador.
    (async () => {
      let token = tokenNuvem;
      if (!token && refresh) token = (await api.chamar('POST', '/v1/renovar', { corpo: { refresh_token: refresh, device_id: deviceId } })).access_token;
      if (!token) return;
      const lista = await api.chamar('GET', '/v1/aparelhos', { token });
      const este = Array.isArray(lista) ? lista.find((x) => x && x.este) : null;
      if (este) await api.chamar('DELETE', '/v1/aparelhos/' + este.id, { token });
      else await api.chamar('POST', '/v1/sair', { token });
    })().catch(() => {});
    return { ok: true };
  }

  // ---------- conta aberta ----------
  async function estadoLogin() {
    const a = exigirConta();
    try { await atualizarDaNuvem(a); } catch (e) { if (e.codigo === 'SEM_INTERNET') a.offline = true; }
    return estadoDe(a.conta, a);
  }

  async function sairDaConta() {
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
        if (e.codigo !== 'SEM_INTERNET' && !(e.code && !e.codigo)) throw e;
      }
      return a.conta.dados.perfis.map((p) => ({ id: p.id, nome: p.nome, criado_em: p.criado_em || null }));
    },
    async criar(nome) {
      const a = exigirVaga(exigirLicenca());
      const p = await a.sessao.chamar('POST', '/v1/perfis', { nome: nomePerfilValido(nome) });
      const lista = a.conta.dados.perfis.filter((x) => x.id !== p.id).concat({ id: p.id, nome: p.nome, criado_em: p.criado_em });
      aplicarRespostaNuvem(a.conta, { perfis: lista });
      return { id: p.id, nome: p.nome };
    },
    async renomear(id, nome) {
      const a = exigirVaga(exigirLicenca());
      id = validarId(id, 'Perfil');
      const p = await a.sessao.chamar('PUT', '/v1/perfis/' + id, { nome: nomePerfilValido(nome) });
      aplicarRespostaNuvem(a.conta, { perfis: a.conta.dados.perfis.map((x) => (x.id === p.id ? { ...x, id: p.id, nome: p.nome } : x)) });
      return { id: p.id, nome: p.nome };
    },
    async excluir(id) {
      const a = exigirVaga(exigirLicenca());
      id = validarId(id, 'Perfil');
      await a.sessao.chamar('DELETE', '/v1/perfis/' + id);
      if (a.conta.dados.ultimoPerfilId === id) a.conta.dados.ultimoPerfilId = null;
      aplicarRespostaNuvem(a.conta, { perfis: a.conta.dados.perfis.filter((x) => x.id !== id) });
      return { ok: true };
    },
    /** Define o perfil atual (sem senha). Lembra o último escolhido neste computador só para pré-selecionar. */
    async escolher(id) {
      const a = exigirLicenca();
      id = validarId(id, 'Perfil');
      const p = a.conta.dados.perfis.find((x) => x.id === id);
      if (!p) throw new ErroApp('Perfil não encontrado.', 'NAO_ENCONTRADO');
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
  };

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
      await a.sessao.chamar('POST', '/v1/conta/senha', { atual, nova });
      a.conta.definirSenha(nova);
      // A nuvem já trocou: falha ao gravar aqui (disco cheio) não pode aparecer como "não trocou" — a pessoa
      // tentaria de novo com a senha antiga ("senha atual incorreta"). Fica em memória; a próxima gravação leva.
      try { a.conta.salvar(); } catch { /* grava na próxima */ }
      return { ok: true };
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
      if (ativo !== a) throw new ErroApp('A conta foi fechada neste computador. Entre de novo com a senha da conta.', 'SESSAO_EXPIRADA');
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

  const aparelhos = {
    async listar() {
      const l = await online('GET', '/v1/aparelhos');
      return Array.isArray(l) ? l.map((x) => ({ ...x, atual: !!(x && x.este) })) : l;
    },
    async remover(id) {
      return online('DELETE', '/v1/aparelhos/' + validarId(id, 'Computador'));
    },
  };

  const admin = {
    async clientes() { return online('GET', '/v1/admin/clientes'); },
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
    entrar,
    removerContaDoComputador,
    estadoLogin,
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
    encerrar: () => desativar(),
    /** Só para testes. */
    _ativo: () => ativo,
  };
}

module.exports = { criarNucleo, criarSessao, MAX_TIMER_MS };
