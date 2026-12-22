'use strict';
// Núcleo do app desktop: implementa todas as funções de window.cc (ver ARQUITETURA.md) sem
// depender do Electron. O main.js só injeta caminhos, safeStorage, diálogos e repassa via IPC.

const path = require('node:path');
const { ErroApp } = require('./api');
const { criarStore } = require('./store');
const { criarBackup, lerArquivoBackup } = require('./backup');
const { criarSincronizador } = require('./sync');
const { hojeLocal } = require('./corte');
const licencaLib = require('./licenca');

const REGEX_USUARIO = /^[A-Za-z0-9._-]{3,40}$/;

/** Sessão com a nuvem: access token em memória, refresh token guardado (cifrado) no perfil. */
function criarSessao({ api, perfil, deviceId, aoAtualizar, accessToken = null }) {
  let access = accessToken;
  let renovando = null;

  function renovar() {
    if (renovando) return renovando;
    renovando = (async () => {
      const refresh = perfil.lerRefresh();
      if (!refresh) throw new ErroApp('Sua sessão expirou. Saia e entre de novo com a senha.', 'SESSAO_EXPIRADA');
      try {
        const r = await api.chamar('POST', '/v1/renovar', { corpo: { refresh_token: refresh, device_id: deviceId } });
        access = r.access_token;
        aoAtualizar(r);
        return r;
      } catch (e) {
        if (e.status === 401) {
          perfil.guardarRefresh(null);
          perfil.salvar();
          throw new ErroApp('Sua sessão expirou. Saia e entre de novo com a senha.', 'SESSAO_EXPIRADA');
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
 */
function criarNucleo({
  pastaDados, pastaDocumentos, cofre = null, api, chavePublicaPem, deviceId, deviceNome = 'Computador',
  dialogos = {}, emitir = () => {}, relogio = () => new Date(), intervaloSyncMs = 30_000, esperaBackupMs = 1000,
  verificarLicenca = licencaLib.verificarLicenca,
}) {
  const store = criarStore({ pastaBase: pastaDados, cofre, relogio });
  /** Perfil logado: {perfil, sessao, sync, backup, offline} */
  let ativo = null;

  // ---------- utilidades ----------
  const validarUsuario = (u) => {
    if (typeof u !== 'string' || !REGEX_USUARIO.test(u.trim())) throw new ErroApp('Usuário inválido.', 'DADOS_INVALIDOS');
    return u.trim();
  };
  const mesmoUsuario = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  /** Usa a instância já aberta quando é o perfil logado (evita duas cópias do mesmo arquivo). */
  const abrirPerfil = (usuario) => (ativo && mesmoUsuario(ativo.perfil.usuario, usuario) ? ativo.perfil : store.abrir(usuario));

  function situacaoLicenca(perfil) {
    const d = perfil.dados;
    if (!chavePublicaPem || !d.licenca) return { valida: false, motivo: chavePublicaPem ? 'SEM_LICENCA' : 'SEM_CHAVE' };
    const r = verificarLicenca(d.licenca, chavePublicaPem, { agora: relogio(), maiorHorarioVisto: d.maiorHorarioVisto, deviceId });
    let valida = r.valida;
    if (valida && (r.payload.conta_id !== d.conta.id || (r.payload.perfil_id && r.payload.perfil_id !== d.perfil.id))) valida = false;
    // Guarda o maior horário visto (detecta relógio atrasado de propósito); grava no máximo 1x por minuto.
    if (Number.isFinite(r.maiorHorarioVisto) && r.maiorHorarioVisto > (d.maiorHorarioVisto || 0) + 60_000) {
      d.maiorHorarioVisto = r.maiorHorarioVisto;
      try { perfil.salvar(); } catch { /* tenta de novo depois */ }
    }
    return { valida, motivo: valida ? null : r.motivo || 'OUTRA_CONTA' };
  }

  function estadoLogin(perfil, offline) {
    const d = perfil.dados;
    const lic = situacaoLicenca(perfil);
    return {
      perfil: { nome: d.perfil.nome, usuario: d.perfil.usuario, dono: !!d.perfil.dono, super_admin: !!d.perfil.super_admin },
      conta: { status: d.conta.status, pago_ate: d.conta.pago_ate },
      licencaValida: lic.valida,
      // Só a licença ASSINADA decide. Não usar d.perfil.super_admin aqui: o arquivo local é editável
      // e um servidor falso (CC_NUVEM_URL) poderia responder super_admin: true. O admin recebe licença de 30 dias.
      precisaPagar: !lic.valida,
      offline: !!offline,
    };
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

  /** Atualiza o perfil local com a resposta da nuvem (Sessão ou /v1/eu). */
  function aplicarRespostaNuvem(perfil, r) {
    const d = perfil.dados;
    if (r.conta && d.conta.id && r.conta.id !== d.conta.id) {
      // Mesmo usuário, outra conta (conta recriada na nuvem): descarta a cópia local antiga.
      d.cortes = {}; d.outbox = []; d.ultimo_rev = 0; d.ultimaSync = null;
    }
    // O usuário (nome da pasta local) nunca muda depois de criado.
    if (r.perfil) Object.assign(d.perfil, { id: r.perfil.id, nome: r.perfil.nome, usuario: mesmoUsuario(r.perfil.usuario, d.perfil.usuario) ? r.perfil.usuario : d.perfil.usuario, dono: !!r.perfil.dono, super_admin: !!r.perfil.super_admin });
    if (r.conta) d.conta = { id: r.conta.id, status: r.conta.status, pago_ate: r.conta.pago_ate || null };
    if (typeof r.licenca === 'string' && licencaMaisNova(r.licenca, d.licenca)) {
      d.licenca = r.licenca;
      // Licença nova acabou de vir da nuvem: realinha o "maior horário visto" com o relógio atual
      // (se o relógio estava adiantado e foi corrigido, não pode ficar bloqueado para sempre).
      // Relógio muito atrasado em relação à nuvem continua barrado pela data de emissão da licença.
      // SEGURANÇA: só para licença com assinatura válida e emitida DEPOIS da que já temos — senão um
      // servidor falso poderia reapresentar uma licença antiga (verdadeira) e zerar a proteção do relógio.
      d.maiorHorarioVisto = null;
    }
    if (typeof r.refresh_token === 'string') perfil.guardarRefresh(r.refresh_token);
    perfil.salvar();
  }

  function eventoSync() {
    if (!ativo) return;
    const st = ativo.sync.estado();
    const lic = estadoLogin(ativo.perfil, ativo.offline);
    if (st.online) ativo.offline = false;
    emitir('sync', { ...st, licencaValida: lic.licencaValida, precisaPagar: lic.precisaPagar });
  }

  async function atualizarDaNuvem() {
    if (!ativo) return;
    const r = await ativo.sessao.chamar('GET', '/v1/eu');
    aplicarRespostaNuvem(ativo.perfil, r);
  }

  function ativar(perfil, { accessToken = null, offline = false } = {}) {
    if (ativo) desativar();
    const sessao = criarSessao({ api, perfil, deviceId, accessToken, aoAtualizar: (r) => aplicarRespostaNuvem(perfil, r) });
    const atual = { perfil, sessao, offline, sync: null, backup: null };
    atual.backup = criarBackup({
      pastaDocumentos, usuario: perfil.usuario, debounceMs: esperaBackupMs,
      obterCortes: () => perfil.todosVivos(),
      aoErro: (e) => console.error('Falha ao gravar backup:', e.message),
    });
    atual.sync = criarSincronizador({
      chamar: sessao.chamar,
      perfil,
      intervaloMs: intervaloSyncMs,
      relogio,
      aoMudar: () => eventoSync(),
      // Enquanto precisa pagar, pergunta à nuvem se o pagamento já caiu (licença nova).
      antesDeSincronizar: async () => { if (estadoLogin(perfil).precisaPagar) await atualizarDaNuvem(); },
      aoAssinaturaInativa: () => atualizarDaNuvem(),
    });
    ativo = atual;
    perfil.aplicarRetencao();
    atual.backup.agendar();
    atual.sync.iniciar().then(() => {
      // Os cortes baixados também entram no backup.
      if (ativo === atual) atual.backup.agendar();
    });
    return estadoLogin(perfil, offline);
  }

  function desativar() {
    if (!ativo) return;
    const a = ativo;
    ativo = null;
    a.sync.parar();
    a.backup.parar();
  }

  function exigirLogin() {
    if (!ativo) throw new ErroApp('Entre com seu perfil primeiro.', 'NAO_AUTENTICADO');
    return ativo;
  }
  function exigirLicenca() {
    const a = exigirLogin();
    if (estadoLogin(a.perfil).precisaPagar) {
      throw new ErroApp('Assinatura inativa. Regularize o pagamento para usar os cortes.', 'ASSINATURA_INATIVA');
    }
    return a;
  }
  /** Depois de qualquer alteração: backup + sincronização. */
  function alterou(a) {
    a.backup.agendar();
    a.sync.agendar();
  }
  const online = (metodo, rota, corpo) => exigirLogin().sessao.chamar(metodo, rota, corpo);

  // ---------- tela inicial ----------
  async function registrar({ nome, usuario, senha } = {}) {
    usuario = validarUsuario(usuario);
    const r = await api.chamar('POST', '/v1/registrar', { corpo: { nome, usuario, senha, device_id: deviceId, device_nome: deviceNome } });
    const perfil = abrirPerfil(r.perfil.usuario) || store.criar(r.perfil.usuario);
    aplicarRespostaNuvem(perfil, r);
    perfil.definirSenha(senha);
    perfil.salvar();
    return ativar(perfil, { accessToken: r.access_token });
  }

  async function entrar({ usuario, senha, manterConectado } = {}) {
    usuario = validarUsuario(usuario);
    if (typeof senha !== 'string' || !senha) throw new ErroApp('Informe a senha.', 'DADOS_INVALIDOS');
    let r;
    try {
      r = await api.chamar('POST', '/v1/entrar', { corpo: { usuario, senha, device_id: deviceId, device_nome: deviceNome } });
    } catch (e) {
      if (e.codigo !== 'SEM_INTERNET') throw e;
      // ---- sem internet: só perfis que já entraram neste computador, com senha local e licença válida
      const perfil = abrirPerfil(usuario);
      if (!perfil) throw new ErroApp('Sem internet. Para entrar pela primeira vez neste computador é preciso estar conectado.', 'SEM_INTERNET');
      if (!perfil.conferirSenha(senha)) throw new ErroApp('Usuário ou senha incorretos.', 'SENHA_INCORRETA');
      const est = estadoLogin(perfil, true);
      if (est.precisaPagar) {
        throw new ErroApp('Sem internet e a licença deste computador expirou. Conecte-se à internet para continuar.', 'SEM_INTERNET');
      }
      if (typeof manterConectado === 'boolean') perfil.dados.manterConectado = manterConectado;
      perfil.salvar();
      return ativar(perfil, { offline: true });
    }
    const perfil = abrirPerfil(r.perfil.usuario) || store.criar(r.perfil.usuario);
    aplicarRespostaNuvem(perfil, r);
    if (!perfil.conferirSenha(senha)) perfil.definirSenha(senha);
    if (typeof manterConectado === 'boolean') perfil.dados.manterConectado = manterConectado;
    perfil.salvar();
    return ativar(perfil, { accessToken: r.access_token });
  }

  async function entrarAutomatico(usuario) {
    usuario = validarUsuario(usuario);
    const perfil = abrirPerfil(usuario);
    if (!perfil || !perfil.dados.manterConectado) throw new ErroApp('Digite a senha para entrar.', 'PRECISA_SENHA');
    if (ativo && ativo.perfil === perfil) return estadoLogin(perfil, ativo.offline);
    if (!perfil.lerRefresh()) throw new ErroApp('Digite a senha para entrar.', 'PRECISA_SENHA');
    const sessao = criarSessao({ api, perfil, deviceId, aoAtualizar: (r) => aplicarRespostaNuvem(perfil, r) });
    try {
      const r = await sessao.renovar();
      return ativar(perfil, { accessToken: r.access_token });
    } catch (e) {
      if (e.codigo === 'SESSAO_EXPIRADA') throw new ErroApp('Sua sessão expirou. Digite a senha para entrar.', 'PRECISA_SENHA');
      if (e.codigo !== 'SEM_INTERNET') throw e;
      if (estadoLogin(perfil, true).precisaPagar) {
        throw new ErroApp('Sem internet e a licença deste computador expirou. Conecte-se à internet para continuar.', 'SEM_INTERNET');
      }
      return ativar(perfil, { offline: true });
    }
  }

  async function removerPerfilDoComputador({ usuario, senha } = {}) {
    usuario = validarUsuario(usuario);
    const perfil = abrirPerfil(usuario);
    if (!perfil) throw new ErroApp('Perfil não encontrado neste computador.', 'NAO_ENCONTRADO');
    let ok = perfil.conferirSenha(senha);
    if (!ok && typeof senha === 'string' && senha) {
      // A senha pode ter sido trocada em outro computador: confere na nuvem.
      try {
        const r = await api.chamar('POST', '/v1/entrar', { corpo: { usuario, senha, device_id: deviceId, device_nome: deviceNome } });
        ok = true;
        api.chamar('POST', '/v1/sair', { token: r.access_token }).catch(() => {});
      } catch (e) {
        if (e.codigo !== 'SENHA_INCORRETA' && e.codigo !== 'SEM_INTERNET') throw e;
      }
    }
    if (!ok) throw new ErroApp('Senha incorreta.', 'SENHA_INCORRETA');
    if (ativo && ativo.perfil === perfil) {
      await ativo.sync.agora().catch(() => {}); // tenta não perder alterações pendentes
      desativar();
    }
    const refresh = perfil.lerRefresh();
    if (refresh) api.chamar('POST', '/v1/sair', { corpo: { refresh_token: refresh } }).catch(() => {});
    store.remover(usuario);
    return { ok: true };
  }

  function definirManterConectado({ usuario, valor } = {}) {
    usuario = validarUsuario(usuario);
    const perfil = abrirPerfil(usuario);
    if (!perfil) throw new ErroApp('Perfil não encontrado neste computador.', 'NAO_ENCONTRADO');
    perfil.dados.manterConectado = !!valor;
    perfil.salvar();
    return { ok: true };
  }

  // ---------- depois do login ----------
  async function sair() {
    desativar();
    return { ok: true };
  }

  async function estadoLoginAtual() {
    const a = exigirLogin();
    try { await atualizarDaNuvem(); a.offline = false; } catch (e) { if (e.codigo === 'SEM_INTERNET') a.offline = true; }
    return estadoLogin(a.perfil, a.offline);
  }

  const nomePerfil = (a) => a.perfil.dados.perfil.nome;

  const cortes = {
    async criar(campos = {}) { const a = exigirLicenca(); const c = a.perfil.criar(campos, nomePerfil(a)); alterou(a); return c; },
    async editar(id, campos = {}) { const a = exigirLicenca(); const c = a.perfil.editar(id, campos, nomePerfil(a)); alterou(a); return c; },
    async darBaixa(id, dataSaida) {
      const a = exigirLicenca();
      const c = a.perfil.darBaixa(id, dataSaida || hojeLocal(relogio()), nomePerfil(a));
      alterou(a);
      return c;
    },
    async desfazerBaixa(id) { const a = exigirLicenca(); const c = a.perfil.desfazerBaixa(id); alterou(a); return c; },
    async excluir(id) { const a = exigirLicenca(); a.perfil.excluir(id); alterou(a); return { ok: true }; },
    async pesquisar(filtro = {}) { return exigirLicenca().perfil.pesquisar(filtro); },
    async ultimosMovimentos(op = {}) { return exigirLicenca().perfil.ultimosMovimentos(op); },
  };

  const estoque = {
    async resumo() { return exigirLicenca().perfil.resumo(); },
    async listar(filtro = {}) { return exigirLicenca().perfil.listarEstoque(filtro); },
  };

  const perfilApi = {
    /** Perfis da conta (máx. 2): [{nome, usuario, dono}]. */
    async listar() {
      const l = await online('GET', '/v1/perfis');
      return Array.isArray(l) ? l.map((x) => ({ nome: x.nome, usuario: x.usuario, dono: !!x.dono })) : [];
    },
    async mudarNome(nome) {
      const a = exigirLogin();
      const r = await online('PUT', '/v1/perfil', { nome });
      a.perfil.dados.perfil.nome = r.perfil.nome;
      a.perfil.salvar();
      return { nome: r.perfil.nome };
    },
    async mudarSenha({ atual, nova } = {}) {
      const a = exigirLogin();
      await online('POST', '/v1/perfil/senha', { atual, nova });
      a.perfil.definirSenha(nova);
      a.perfil.salvar();
      return { ok: true };
    },
    async criarSegundo({ nome, usuario, senha } = {}) {
      const r = await online('POST', '/v1/perfis', { nome, usuario, senha });
      return r.perfil;
    },
  };

  const backup = {
    async info() { return exigirLogin().backup.info(); },
    async baixar() {
      const a = exigirLogin();
      const sugestao = path.join(a.backup.pasta, `backup-controle-cortes-${hojeLocal(relogio())}.json`);
      const destino = dialogos.salvar ? await dialogos.salvar(sugestao) : null;
      if (!destino) return { cancelado: true };
      return { arquivo: a.backup.exportarPara(destino) };
    },
    async carregar() {
      exigirLicenca();
      const origem = dialogos.abrir ? await dialogos.abrir() : null;
      if (!origem) return { cancelado: true };
      const lido = lerArquivoBackup(origem, relogio());
      const a = exigirLicenca(); // o perfil pode ter saído enquanto o diálogo estava aberto
      const r = a.perfil.importar(lido.cortes);
      alterou(a);
      return { ...r, invalidos: lido.invalidos };
    },
    async abrirPasta() {
      const a = exigirLogin();
      a.backup.salvarAgora();
      if (dialogos.abrirPasta) await dialogos.abrirPasta(a.backup.pasta);
      return { pasta: a.backup.pasta };
    },
  };

  const sync = {
    async estado() {
      const a = exigirLogin();
      const lic = estadoLogin(a.perfil, a.offline);
      return { ...a.sync.estado(), licencaValida: lic.licencaValida, precisaPagar: lic.precisaPagar };
    },
    async agora() {
      const a = exigirLogin();
      await a.sync.agora();
      return sync.estado();
    },
  };

  const pagamento = {
    async estado() {
      const r = await online('GET', '/v1/pagamento');
      atualizarDaNuvem().then(eventoSync, () => {});
      return r;
    },
    async gerar({ forma, cpf_cnpj, nome } = {}) { return online('POST', '/v1/pagamento', { forma, cpf_cnpj, nome }); },
  };

  const aparelhos = {
    async listar() {
      const l = await online('GET', '/v1/aparelhos');
      return Array.isArray(l) ? l.map((x) => ({ ...x, atual: !!x.este })) : l;
    },
    async remover(id) {
      if (typeof id !== 'string' || !/^[0-9a-fA-F-]{36}$/.test(id)) throw new ErroApp('Computador inválido.', 'DADOS_INVALIDOS');
      return online('DELETE', '/v1/aparelhos/' + id);
    },
  };

  const admin = {
    async clientes() { return online('GET', '/v1/admin/clientes'); },
    async atualizarCliente(contaId, campos = {}) {
      if (typeof contaId !== 'string' || !/^[0-9a-fA-F-]{36}$/.test(contaId)) throw new ErroApp('Cliente inválido.', 'DADOS_INVALIDOS');
      return online('PUT', '/v1/admin/clientes/' + contaId, campos);
    },
  };

  return {
    perfisSalvos: async () => store.listarPerfis(),
    registrar,
    entrar,
    entrarAutomatico,
    removerPerfilDoComputador,
    definirManterConectado: async (op) => definirManterConectado(op),
    estadoLogin: estadoLoginAtual,
    sair,
    cortes,
    estoque,
    clientes: async () => exigirLicenca().perfil.clientes(),
    perfil: perfilApi,
    backup,
    sync,
    pagamento,
    aparelhos,
    admin,
    /** Para o main.js ao fechar o app. */
    encerrar: () => desativar(),
    /** Só para testes. */
    _ativo: () => ativo,
  };
}

module.exports = { criarNucleo, criarSessao };
