// Implementação FALSA de window.cc (tudo em memória) para testar a tela no navegador.
// No Electron o preload define window.cc antes deste arquivo, então nada aqui é executado.
//
// Cenários pela URL:
//   ?cenario=novo    → nenhum perfil salvo neste computador (tela de registro)
//   ?cenario=pagar   → perfil "ana" com conta pendente (vai para o pagamento)
//   ?cenario=admin   → inclui o super admin "mickael2254" nos perfis salvos
//   (padrão)         → perfis "ana" (dona) e "carlos" (manter conectado ligado)
//   &offline=1       → simula computador sem internet
// Senhas de exemplo: 123456 (admin: mickael2254).
'use strict';
(function () {
  if (window.cc) return;

  const params = new URLSearchParams(location.search);
  const cenario = params.get('cenario') || 'padrao';
  let online = params.get('offline') !== '1';

  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const latencia = () => espera(80 + Math.random() * 160);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2));
  const agoraIso = () => new Date().toISOString();
  const dataLocal = (d) => {
    const x = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return x.toISOString().slice(0, 10);
  };
  const diasAtras = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return dataLocal(d); };
  const diasFrente = (n) => diasAtras(-n);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const copia = (o) => JSON.parse(JSON.stringify(o));
  function falha(mensagem, codigo) { const e = new Error(mensagem); e.codigo = codigo; return e; }

  // ---------------- Dados de exemplo ----------------
  const contas = {
    c1: { id: 'c1', status: cenario === 'pagar' ? 'pendente' : 'ativa', pago_ate: cenario === 'pagar' ? null : diasFrente(18) },
    cadm: { id: 'cadm', status: 'ativa', pago_ate: diasFrente(30) },
  };
  const perfis = {
    'ana.silva': { nome: 'Ana Silva', usuario: 'ana.silva', senha: '123456', conta_id: 'c1', dono: true, super_admin: false },
    carlos: { nome: 'Carlos Souza', usuario: 'carlos', senha: '123456', conta_id: 'c1', dono: false, super_admin: false },
    mickael2254: { nome: 'Mickael', usuario: 'mickael2254', senha: 'mickael2254', conta_id: 'cadm', dono: true, super_admin: true },
  };
  let perfisLocais = [];
  if (cenario === 'padrao') perfisLocais = [
    { usuario: 'ana.silva', nome: 'Ana Silva', manterConectado: false },
    { usuario: 'carlos', nome: 'Carlos Souza', manterConectado: true },
  ];
  if (cenario === 'pagar') perfisLocais = [{ usuario: 'ana.silva', nome: 'Ana Silva', manterConectado: false }];
  if (cenario === 'admin') perfisLocais = [
    { usuario: 'mickael2254', nome: 'Mickael', manterConectado: false },
    { usuario: 'ana.silva', nome: 'Ana Silva', manterConectado: false },
  ];

  const aparelhos = {
    c1: [
      { id: 'ap1', nome: 'ESCRITORIO-PC', ultimo_acesso: agoraIso(), atual: true },
      { id: 'ap2', nome: 'NOTEBOOK-ANA', ultimo_acesso: new Date(Date.now() - 3 * 86400000).toISOString(), atual: false },
    ],
    cadm: [{ id: 'ap9', nome: 'MICKAEL-DESKTOP', ultimo_acesso: agoraIso(), atual: true }],
  };

  const CLIENTES = ['Confecções Bela Vista', 'Malharia São Jorge', 'Atelier Dona Rosa', 'Jeans & Cia', 'Moda Fitness Lima', 'Ateliê Primavera', 'Estilo Kids Ltda'];
  const cortes = { c1: [], cadm: [] };
  (function gerarCortes() {
    const refs = ['CAM-1024', 'BL-332', 'CALÇA 7781', 'VEST-210', 'SAIA-88', 'JAQ-4410', 'BERM-19', 'CROP-501', 'MOL-7', 'POLO-260', 'LEG-930', 'BODY-12'];
    let semente = 7;
    const rnd = () => { semente = (semente * 9301 + 49297) % 233280; return semente / 233280; };
    for (let i = 0; i < 26; i++) {
      const entrada = Math.floor(rnd() * 95);
      const saiu = i % 3 !== 0 && entrada > 4;
      const saida = saiu ? Math.max(0, entrada - 2 - Math.floor(rnd() * Math.min(entrada - 2, 30))) : null;
      const quem = rnd() > 0.5 ? 'Ana Silva' : 'Carlos Souza';
      cortes.c1.push({
        id: uuid(),
        cliente: CLIENTES[Math.floor(rnd() * CLIENTES.length)],
        referencia: refs[Math.floor(rnd() * refs.length)] + (i > 11 ? '-' + (i % 5 + 1) : ''),
        total_pecas: 20 + Math.floor(rnd() * 46) * 10,
        valor_peca_centavos: [250, 380, 450, 520, 600, 750, 890, 1200][Math.floor(rnd() * 8)],
        data_entrada: diasAtras(entrada),
        data_saida: saiu ? diasAtras(saida) : null,
        observacao: i % 4 === 0 ? 'Conferir aviamentos antes de devolver.' : '',
        entrada_por: quem,
        saida_por: saiu ? (rnd() > 0.5 ? 'Ana Silva' : 'Carlos Souza') : null,
        criado_em: agoraIso(), alterado_em: agoraIso(), excluido: 0, rev: i + 1,
      });
    }
  })();

  const contasAdmin = [
    { conta_id: 'c1', dono: 'Ana Silva', usuarios: ['ana.silva', 'carlos'], status: contas.c1.status, pago_ate: contas.c1.pago_ate, aparelhos: 2, cortes: 26, ultimo_acesso: agoraIso(), observacao: '' },
    { conta_id: 'c2', dono: 'Roberto Lima', usuarios: ['roberto'], status: 'ativa', pago_ate: diasFrente(9), aparelhos: 1, cortes: 412, ultimo_acesso: new Date(Date.now() - 2 * 3600e3).toISOString(), observacao: '' },
    { conta_id: 'c3', dono: 'Júlia Martins', usuarios: ['julia.m', 'pedro.m'], status: 'atrasada', pago_ate: diasAtras(2), aparelhos: 3, cortes: 1287, ultimo_acesso: new Date(Date.now() - 26 * 3600e3).toISOString(), observacao: 'Pediu para pagar dia 25.' },
    { conta_id: 'c4', dono: 'Fernanda Rocha', usuarios: ['fer.rocha'], status: 'pendente', pago_ate: null, aparelhos: 1, cortes: 0, ultimo_acesso: new Date(Date.now() - 5 * 86400e3).toISOString(), observacao: '' },
    { conta_id: 'c5', dono: 'Marcos Tavares', usuarios: ['marcos', 'lu.tavares'], status: 'ativa', pago_ate: diasFrente(24), aparelhos: 2, cortes: 733, ultimo_acesso: new Date(Date.now() - 40 * 60e3).toISOString(), observacao: '' },
    { conta_id: 'c6', dono: 'Patrícia Gomes', usuarios: ['patricia'], status: 'cancelada', pago_ate: diasAtras(41), aparelhos: 0, cortes: 95, ultimo_acesso: new Date(Date.now() - 45 * 86400e3).toISOString(), observacao: 'Cancelou em outubro.' },
  ];

  // ---------------- Sessão / sincronização ----------------
  let sessao = null; // { usuario }
  let cobranca = null;
  let ultimoBackup = new Date(Date.now() - 12 * 60e3).toISOString();
  const sync = { online, pendentes: online ? 0 : 2, ultimaSync: new Date(Date.now() - 4 * 60e3).toISOString() };
  const ouvintes = { sync: [] };
  function emitir(nome, dados) { (ouvintes[nome] || []).forEach((fn) => { try { fn(copia(dados)); } catch (e) { console.error(e); } }); }
  function mudou() {
    ultimoBackup = agoraIso();
    sync.pendentes += 1;
    emitir('sync', sync);
    if (sync.online) setTimeout(() => { sync.pendentes = 0; sync.ultimaSync = agoraIso(); emitir('sync', sync); }, 900);
  }

  function perfilAtual() { if (!sessao) throw falha('Faça login novamente.', 'SESSAO_EXPIRADA'); return perfis[sessao.usuario]; }
  function contaAtual() { return contas[perfilAtual().conta_id]; }
  function cortesConta() { return cortes[perfilAtual().conta_id]; }
  function estadoLogin() {
    const p = perfilAtual(); const c = contas[p.conta_id];
    const ativa = p.super_admin || (c.status === 'ativa' || c.status === 'atrasada') && c.pago_ate && c.pago_ate >= diasAtras(3);
    return {
      perfil: { nome: p.nome, usuario: p.usuario, dono: p.dono, super_admin: p.super_admin },
      conta: { status: c.status, pago_ate: c.pago_ate },
      licencaValida: !!ativa, precisaPagar: !ativa, offline: !sync.online,
    };
  }
  function lembrarLocal(p, manter) {
    const i = perfisLocais.findIndex((x) => x.usuario === p.usuario);
    const item = { usuario: p.usuario, nome: p.nome, manterConectado: !!manter };
    if (i >= 0) perfisLocais[i] = item; else perfisLocais.push(item);
  }
  function exigirLicenca() { if (estadoLogin().precisaPagar) throw falha('Assinatura inativa. Regularize o pagamento.', 'ASSINATURA_INATIVA'); }
  function validarCorte(d, parcial) {
    const o = {};
    if (!parcial || 'cliente' in d) { o.cliente = String(d.cliente || '').trim(); if (!o.cliente) throw falha('Informe o cliente.', 'DADOS_INVALIDOS'); }
    if (!parcial || 'referencia' in d) { o.referencia = String(d.referencia || '').trim(); if (!o.referencia) throw falha('Informe a referência.', 'DADOS_INVALIDOS'); }
    if (!parcial || 'total_pecas' in d) { o.total_pecas = Number(d.total_pecas); if (!Number.isInteger(o.total_pecas) || o.total_pecas <= 0) throw falha('Total de peças inválido.', 'DADOS_INVALIDOS'); }
    if (!parcial || 'valor_peca_centavos' in d) { o.valor_peca_centavos = Number(d.valor_peca_centavos); if (!Number.isInteger(o.valor_peca_centavos) || o.valor_peca_centavos < 0) throw falha('Valor por peça inválido.', 'DADOS_INVALIDOS'); }
    if (!parcial || 'data_entrada' in d) { o.data_entrada = d.data_entrada; if (!/^\d{4}-\d{2}-\d{2}$/.test(o.data_entrada || '')) throw falha('Data de entrada inválida.', 'DADOS_INVALIDOS'); }
    if ('data_saida' in d) o.data_saida = d.data_saida || null;
    if (!parcial || 'observacao' in d) o.observacao = String(d.observacao || '').slice(0, 500);
    return o;
  }
  const comTotal = (c) => ({ ...copia(c), valor_total_centavos: c.total_pecas * c.valor_peca_centavos });
  const vivos = () => cortesConta().filter((c) => !c.excluido);
  function achar(id) { const c = vivos().find((x) => x.id === id); if (!c) throw falha('Corte não encontrado.', 'NAO_ENCONTRADO'); return c; }

  const cc = {
    _mock: true,
    // ---- tela inicial ----
    async perfisSalvos() { await latencia(); return copia(perfisLocais); },
    async registrar({ nome, usuario, senha }) {
      await espera(500);
      if (!sync.online) throw falha('Sem internet. Para criar a conta é preciso estar conectado.', 'SEM_INTERNET');
      nome = String(nome || '').trim(); usuario = String(usuario || '').trim();
      if (!nome) throw falha('Informe seu nome.', 'DADOS_INVALIDOS');
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(usuario)) throw falha('Usuário deve ter 3 a 40 caracteres: letras, números, ponto, hífen ou _.', 'DADOS_INVALIDOS');
      if (String(senha || '').length < 6) throw falha('A senha deve ter pelo menos 6 caracteres.', 'DADOS_INVALIDOS');
      if (perfis[usuario.toLowerCase()] || perfis[usuario]) throw falha('Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE');
      const conta_id = 'c' + uuid().slice(0, 6);
      contas[conta_id] = { id: conta_id, status: 'pendente', pago_ate: null };
      cortes[conta_id] = [];
      aparelhos[conta_id] = [{ id: uuid(), nome: 'ESTE-COMPUTADOR', ultimo_acesso: agoraIso(), atual: true }];
      perfis[usuario] = { nome, usuario, senha, conta_id, dono: true, super_admin: false };
      sessao = { usuario }; cobranca = null;
      lembrarLocal(perfis[usuario], false);
      return estadoLogin();
    },
    async entrar({ usuario, senha, manterConectado }) {
      await espera(350);
      const p = perfis[String(usuario || '').trim()];
      if (!p || p.senha !== senha) throw falha('Usuário ou senha incorretos.', 'SENHA_INCORRETA');
      sessao = { usuario: p.usuario };
      lembrarLocal(p, manterConectado);
      return estadoLogin();
    },
    async entrarAutomatico(usuario) {
      await latencia();
      const l = perfisLocais.find((x) => x.usuario === usuario);
      if (!l || !l.manterConectado) throw falha('Digite a senha para entrar.', 'PRECISA_SENHA');
      sessao = { usuario };
      return estadoLogin();
    },
    async removerPerfilDoComputador({ usuario, senha }) {
      await latencia();
      const p = perfis[usuario];
      if (!p || p.senha !== senha) throw falha('Senha incorreta.', 'SENHA_INCORRETA');
      perfisLocais = perfisLocais.filter((x) => x.usuario !== usuario);
      return true;
    },
    async definirManterConectado({ usuario, valor }) {
      await latencia();
      const l = perfisLocais.find((x) => x.usuario === usuario); if (l) l.manterConectado = !!valor;
      return true;
    },
    // Extra (pedido ao back-end): estado atual da sessão, renovando licença se possível.
    async estadoLogin() { await latencia(); return estadoLogin(); },

    // ---- depois do login ----
    async sair() { await latencia(); sessao = null; return true; },
    cortes: {
      async criar(d) {
        await latencia(); exigirLicenca();
        const p = perfilAtual();
        const c = { id: uuid(), ...validarCorte(d, false), data_saida: null, entrada_por: p.nome, saida_por: null, criado_em: agoraIso(), alterado_em: agoraIso(), excluido: 0, rev: 0 };
        cortesConta().push(c); mudou(); return comTotal(c);
      },
      async editar(id, campos) {
        await latencia(); exigirLicenca();
        const c = achar(id); Object.assign(c, validarCorte(campos, true), { alterado_em: agoraIso() }); mudou(); return comTotal(c);
      },
      async darBaixa(id, data_saida) {
        await latencia(); exigirLicenca();
        const c = achar(id);
        if (c.data_saida) throw falha('Esse corte já saiu.', 'JA_SAIU');
        if (!data_saida || data_saida < c.data_entrada) throw falha('A data de saída não pode ser antes da entrada.', 'DADOS_INVALIDOS');
        c.data_saida = data_saida; c.saida_por = perfilAtual().nome; c.alterado_em = agoraIso(); mudou(); return comTotal(c);
      },
      async desfazerBaixa(id) {
        await latencia(); exigirLicenca();
        const c = achar(id); c.data_saida = null; c.saida_por = null; c.alterado_em = agoraIso(); mudou(); return comTotal(c);
      },
      async excluir(id) { await latencia(); exigirLicenca(); const c = achar(id); c.excluido = 1; mudou(); return true; },
      async pesquisar({ cliente, referencia, status = 'todos', limite = 200 } = {}) {
        await latencia();
        const nc = norm(cliente), nr = norm(referencia);
        return vivos()
          .filter((c) => (!nc || norm(c.cliente).includes(nc)) && (!nr || norm(c.referencia).includes(nr)))
          .filter((c) => status === 'todos' || (status === 'estoque' ? !c.data_saida : !!c.data_saida))
          .sort((a, b) => (b.data_entrada.localeCompare(a.data_entrada)) || b.criado_em.localeCompare(a.criado_em))
          .slice(0, limite).map(comTotal);
      },
      async ultimosMovimentos({ limite = 8 } = {}) {
        await latencia();
        const m = [];
        vivos().forEach((c) => {
          m.push({ tipo: 'entrada', data: c.data_entrada, quando: c.criado_em, corte: comTotal(c) });
          if (c.data_saida) m.push({ tipo: 'saida', data: c.data_saida, quando: c.alterado_em, corte: comTotal(c) });
        });
        m.sort((a, b) => b.data.localeCompare(a.data) || b.quando.localeCompare(a.quando) || (a.tipo === 'saida' ? -1 : 1));
        return m.slice(0, limite).map(({ quando, ...r }) => r);
      },
    },
    estoque: {
      async resumo() {
        await latencia();
        const est = vivos().filter((c) => !c.data_saida);
        const por = {};
        est.forEach((c) => {
          const k = c.cliente; por[k] = por[k] || { cliente: k, cortes: 0, pecas: 0, valor_centavos: 0 };
          por[k].cortes++; por[k].pecas += c.total_pecas; por[k].valor_centavos += c.total_pecas * c.valor_peca_centavos;
        });
        return {
          cortes: est.length,
          pecas: est.reduce((s, c) => s + c.total_pecas, 0),
          valor_centavos: est.reduce((s, c) => s + c.total_pecas * c.valor_peca_centavos, 0),
          porCliente: Object.values(por).sort((a, b) => b.valor_centavos - a.valor_centavos),
        };
      },
      async listar({ cliente } = {}) {
        await latencia();
        return vivos().filter((c) => !c.data_saida && (!cliente || c.cliente === cliente))
          .sort((a, b) => a.data_entrada.localeCompare(b.data_entrada)).map(comTotal);
      },
    },
    async clientes() {
      await latencia();
      const s = new Set(vivos().map((c) => c.cliente));
      return [...s].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    },
    perfil: {
      async mudarNome(nome) {
        await latencia(); nome = String(nome || '').trim();
        if (!nome) throw falha('Informe o nome.', 'DADOS_INVALIDOS');
        const p = perfilAtual(); p.nome = nome; lembrarLocal(p, (perfisLocais.find((x) => x.usuario === p.usuario) || {}).manterConectado);
        return { nome };
      },
      async mudarSenha({ atual, nova }) {
        await espera(300);
        const p = perfilAtual();
        if (p.senha !== atual) throw falha('A senha atual está incorreta.', 'SENHA_INCORRETA');
        if (String(nova || '').length < 6) throw falha('A nova senha deve ter pelo menos 6 caracteres.', 'DADOS_INVALIDOS');
        p.senha = nova; return true;
      },
      async criarSegundo({ nome, usuario, senha }) {
        await espera(300);
        const p = perfilAtual();
        if (!p.dono) throw falha('Somente o dono da conta pode criar outro perfil.', 'SEM_PERMISSAO');
        if (Object.values(perfis).filter((x) => x.conta_id === p.conta_id).length >= 2) throw falha('Sua conta já tem 2 perfis (limite).', 'LIMITE_PERFIS');
        if (!/^[A-Za-z0-9._-]{3,40}$/.test(usuario || '')) throw falha('Usuário deve ter 3 a 40 caracteres: letras, números, ponto, hífen ou _.', 'DADOS_INVALIDOS');
        if (perfis[usuario]) throw falha('Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE');
        perfis[usuario] = { nome, usuario, senha, conta_id: p.conta_id, dono: false, super_admin: false };
        return { nome, usuario, dono: false };
      },
      // Extra (pedido ao back-end): perfis da conta.
      async listar() {
        await latencia();
        const p = perfilAtual();
        return Object.values(perfis).filter((x) => x.conta_id === p.conta_id).map((x) => ({ nome: x.nome, usuario: x.usuario, dono: x.dono }));
      },
    },
    backup: {
      async info() { await latencia(); const u = perfilAtual().usuario; return { pasta: `C:\\Users\\Usuario\\Documents\\ControleCortes\\${u}`, arquivo: 'backup-controle-cortes.json', ultimoSalvo: ultimoBackup }; },
      async baixar() { await espera(400); return { salvoEm: 'C:\\Users\\Usuario\\Desktop\\backup-controle-cortes.json' }; },
      async carregar() { await espera(600); mudou(); return { cortes: vivos().length }; },
      async abrirPasta() { await latencia(); return true; },
    },
    sync: {
      async estado() { await espera(40); return copia(sync); },
      async agora() {
        await espera(700);
        if (!sync.online) throw falha('Sem internet no momento. As alterações ficam guardadas e sobem depois.', 'SEM_INTERNET');
        sync.pendentes = 0; sync.ultimaSync = agoraIso(); emitir('sync', sync); return copia(sync);
      },
    },
    on(evento, fn) {
      (ouvintes[evento] = ouvintes[evento] || []).push(fn);
      return () => { ouvintes[evento] = ouvintes[evento].filter((f) => f !== fn); };
    },
    pagamento: {
      async estado() {
        await latencia();
        const c = contaAtual();
        // Simulação: depois de gerar a cobrança, ao verificar ela já aparece como paga.
        if (cobranca && !cobranca.paga) {
          cobranca.paga = true; c.status = 'ativa';
          const base = c.pago_ate && c.pago_ate > diasAtras(0) ? new Date(c.pago_ate + 'T12:00:00') : new Date();
          base.setMonth(base.getMonth() + 1); c.pago_ate = dataLocal(base);
        }
        return { status: c.status, pago_ate: c.pago_ate, valor_centavos: 4990, cobranca_atual: cobranca && !cobranca.paga ? copia(cobranca) : null };
      },
      async gerar({ forma, cpf_cnpj, nome }) {
        await espera(700);
        if (!sync.online) throw falha('Sem internet. Conecte-se para gerar a cobrança.', 'SEM_INTERNET');
        const dig = String(cpf_cnpj || '').replace(/\D/g, '');
        if (dig.length !== 11 && dig.length !== 14) throw falha('CPF ou CNPJ inválido.', 'DADOS_INVALIDOS');
        if (!String(nome || '').trim()) throw falha('Informe o nome do pagador.', 'DADOS_INVALIDOS');
        const base = { cobranca_id: 'pay_' + uuid().slice(0, 8), forma, valor_centavos: 4990, vencimento: diasFrente(3), modo_teste: true, paga: false };
        cobranca = forma === 'PIX'
          ? { ...base, pix_copia_cola: '00020126580014br.gov.bcb.pix0136a1b2c3d4-0000-4000-8000-teste0000000005204000053039865405' + '49.905802BR5913CONTROLE CORTE6009SAO PAULO62070503***6304ABCD', pix_qrcode_base64: QR_TESTE }
          : { ...base, boleto_url: 'https://sandbox.asaas.com/b/pdf/teste', linha_digitavel: '23793.38128 60082.677139 66000.063307 9 98760000004990' };
        const { paga, ...r } = cobranca; return copia(r);
      },
    },
    aparelhos: {
      async listar() { await latencia(); return copia(aparelhos[perfilAtual().conta_id] || []); },
      async remover(id) {
        await latencia();
        const l = aparelhos[perfilAtual().conta_id];
        const a = l.find((x) => x.id === id);
        if (a && a.atual) throw falha('Este é o computador que você está usando.', 'APARELHO_ATUAL');
        aparelhos[perfilAtual().conta_id] = l.filter((x) => x.id !== id); return true;
      },
    },
    admin: {
      async clientes() {
        await espera(250);
        if (!perfilAtual().super_admin) throw falha('Acesso restrito.', 'SEM_PERMISSAO');
        return copia(contasAdmin);
      },
      async atualizarCliente(conta_id, campos) {
        await latencia();
        if (!perfilAtual().super_admin) throw falha('Acesso restrito.', 'SEM_PERMISSAO');
        const c = contasAdmin.find((x) => x.conta_id === conta_id);
        if (!c) throw falha('Conta não encontrada.', 'NAO_ENCONTRADO');
        Object.assign(c, campos);
        if (contas[conta_id]) Object.assign(contas[conta_id], { status: c.status, pago_ate: c.pago_ate });
        return copia(c);
      },
    },
  };

  // QR de teste (imagem PNG minúscula em base64, só para ver o layout).
  const QR_TESTE = (function () {
    const c = document.createElement('canvas'); const n = 29, k = 6; c.width = c.height = n * k;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#0b1320';
    let s = 3; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const olho = (x, y) => { g.fillRect(x * k, y * k, 7 * k, 7 * k); g.fillStyle = '#fff'; g.fillRect((x + 1) * k, (y + 1) * k, 5 * k, 5 * k); g.fillStyle = '#0b1320'; g.fillRect((x + 2) * k, (y + 2) * k, 3 * k, 3 * k); };
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const nosOlhos = (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
      if (!nosOlhos && r() > 0.52) g.fillRect(x * k, y * k, k, k);
    }
    olho(0, 0); olho(n - 7, 0); olho(0, n - 7);
    return c.toDataURL('image/png').split(',')[1];
  })();

  window.cc = cc;
  console.info('[mock-cc] window.cc falso ativo — cenário:', cenario);
})();
