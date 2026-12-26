// Implementação FALSA de window.cc (contrato v3, tudo em memória) para testar a tela no navegador.
// No Electron o preload define window.cc antes deste arquivo, então nada aqui é executado.
//
// Cenários (pela URL ?cenario=... ou pelo hash #cenario-...):
//   novo      → nenhuma conta salva neste computador (tela "Criar conta / Entrar")
//   pagar     → a conta "boaesperanca" está vencida (vai direto para o pagamento)
//   vencendo  → ~20 s depois de abrir uma conta a licença vence (trava ao vivo e mostra o pagamento)
//   admin     → o super admin aparece entre as contas salvas
//   (padrão)  → contas salvas "Lavanderia Boa Esperança" e "Confecções Silva"
//   offline=1 (ou #offline) → simula computador sem internet
// Senhas: boaesperanca / 123456 · silva / 123456 · admin mickael2254 / mickael2254.
// Modo teste: a cobrança gerada fica pendente até "Simular pagamento" (ou aprova sozinha após ~15 s).
'use strict';
(function () {
  if (window.cc) return;

  const params = new URLSearchParams(location.search);
  // Aceita "#cenario-vencendo", "#cenário-vencendo", maiúsculas etc.
  const normalizarHash = (x) => { try { x = decodeURIComponent(x); } catch {} return x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); };
  const hash = normalizarHash(location.hash || '');
  const mHash = /cenario-([a-z]+)/.exec(hash);
  // Hash trocado com a página já aberta: recarrega para aplicar o cenário.
  window.addEventListener('hashchange', () => { if (/cenario-|offline/.test(normalizarHash(location.hash || ''))) location.reload(); });
  const cenario = params.get('cenario') || (mHash && mHash[1]) || 'padrao';
  const online = params.get('offline') !== '1' && !/offline/.test(hash);

  const MENSALIDADE = 8990;
  const LIMITE_PERFIS = 3;
  const VENCER_EM_MS = 20000;
  const AUTO_APROVAR_MS = 15000;

  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const latencia = () => espera(60 + Math.random() * 140);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2));
  const agoraIso = () => new Date().toISOString();
  const dataLocal = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const hoje = () => dataLocal(new Date());
  const diasAtras = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return dataLocal(d); };
  const diasFrente = (n) => diasAtras(-n);
  // Assinatura: dia de Brasília, como a nuvem e o app (com o navegador em outro fuso o "vence hoje" não pode desencontrar).
  const fmtBr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
  const hojeBr = () => fmtBr.format(new Date());
  const diaBr = (n) => { const d = new Date(hojeBr() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const isoEm = (data, hora) => new Date(`${data}T${hora}`).toISOString();
  const diasEntre = (a, b) => Math.round((Date.parse(b + 'T12:00:00') - Date.parse(a + 'T12:00:00')) / 86400000);
  // Como a nuvem: 31/01 + 1 mês = 28/02 (último dia do mês).
  const somarMes = (iso) => { const [a, m, d] = iso.split('-').map(Number); const x = new Date(Date.UTC(a, m, 1)); x.setUTCDate(Math.min(d, new Date(Date.UTC(a, m + 1, 0)).getUTCDate())); return x.toISOString().slice(0, 10); };
  // Como o núcleo (lib/corte.js normalizar): sem acento, minúsculas, espaços repetidos contam como um.
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const copia = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
  function falha(mensagem, codigo) { const e = new Error(mensagem); e.codigo = codigo; return e; }

  // ---------------- Contas de exemplo ----------------
  function perfil(nome, dias) { return { id: uuid(), nome, criado_em: new Date(Date.now() - dias * 86400000).toISOString() }; }
  const contas = {
    boaesperanca: {
      id: 'c1', nome: 'Lavanderia Boa Esperança', usuario: 'boaesperanca', senha: '123456', super_admin: false,
      status: 'ativa', pago_ate: cenario === 'pagar' ? diaBr(-1) : diaBr(18),
      perfis: [perfil('Moacir', 120), perfil('Mikael', 90), perfil('Kátia', 40)],
      historico: [
        { pago_em: isoEm(diasAtras(12), '10:14:00'), valor_centavos: MENSALIDADE, forma: 'PIX', referencia: 'Mensalidade' },
        { pago_em: isoEm(diasAtras(43), '09:02:00'), valor_centavos: MENSALIDADE, forma: 'PIX', referencia: 'Mensalidade' },
        { pago_em: isoEm(diasAtras(74), '16:40:00'), valor_centavos: MENSALIDADE, forma: 'BOLETO', referencia: 'Mensalidade' },
      ],
      aparelhos: [
        { id: 'ap1', nome: 'BALCAO-PC', ultimo_acesso: agoraIso(), este: true, em_uso: true },
        { id: 'ap2', nome: 'NOTEBOOK-KATIA', ultimo_acesso: new Date(Date.now() - 3 * 86400000).toISOString(), este: false, em_uso: false },
      ],
      cortes: [], observacao: '', criado_em: isoEm(diasAtras(120), '08:00:00'), ultimo_acesso: agoraIso(),
    },
    silva: {
      id: 'c2', nome: 'Confecções Silva', usuario: 'silva', senha: '123456', super_admin: false,
      status: 'ativa', pago_ate: diaBr(4), perfis: [perfil('Ronaldo', 30)],
      historico: [{ pago_em: isoEm(diasAtras(26), '11:20:00'), valor_centavos: MENSALIDADE, forma: 'PIX', referencia: 'Mensalidade' }],
      aparelhos: [{ id: 'ap3', nome: 'ESCRITORIO-SILVA', ultimo_acesso: agoraIso(), este: true }],
      cortes: [], observacao: '', criado_em: isoEm(diasAtras(30), '08:00:00'), ultimo_acesso: new Date(Date.now() - 5 * 3600e3).toISOString(),
    },
    mickael2254: {
      id: 'cadm', nome: 'Administração', usuario: 'mickael2254', senha: 'mickael2254', super_admin: true,
      status: 'ativa', pago_ate: null, perfis: [perfil('Administrador', 200)], historico: [],
      aparelhos: [{ id: 'ap9', nome: 'MICKAEL-DESKTOP', ultimo_acesso: agoraIso(), este: true }],
      cortes: [], observacao: '', criado_em: isoEm(diasAtras(200), '08:00:00'), ultimo_acesso: agoraIso(),
    },
  };
  let salvas = [];
  if (cenario === 'padrao' || cenario === 'vencendo' || cenario === 'pagar') salvas = ['boaesperanca', 'silva'];
  if (cenario === 'admin') salvas = ['mickael2254', 'boaesperanca', 'silva'];

  // ---------------- Cortes de exemplo ----------------
  const CLIENTES = ['Hotel Mirante', 'Pousada Sol Nascente', 'Restaurante Dona Rosa', 'Academia Fit Lima', 'Clínica Bem Viver', 'Salão Primavera', 'Escola Estrela Kids'];
  (function gerar() {
    const refs = ['LENÇOL-120', 'TOALHA-88', 'UNIF-332', 'COLCHA-7', 'FRONHA-410', 'JALECO-19', 'AVENTAL-5', 'TAPETE-26', 'CORTINA-3', 'ROUPÃO-12'];
    const quem = ['Moacir', 'Mikael', 'Kátia'];
    let s = 11;
    const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
    for (let i = 0; i < 25; i++) {
      const entrada = Math.floor(rnd() * 70);
      const saiu = i % 3 !== 0 && entrada > 2;
      const saida = saiu ? Math.max(0, entrada - 1 - Math.floor(rnd() * Math.min(entrada - 1, 20))) : null;
      const de = diasAtras(entrada), ds = saiu ? diasAtras(saida) : null;
      const hE = `${String(8 + Math.floor(rnd() * 9)).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}:00`;
      const hS = `${String(8 + Math.floor(rnd() * 9)).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}:00`;
      const pe = quem[Math.floor(rnd() * 3)], ps = saiu ? quem[Math.floor(rnd() * 3)] : null;
      contas.boaesperanca.cortes.push({
        id: uuid(), cliente: CLIENTES[Math.floor(rnd() * CLIENTES.length)],
        referencia: refs[Math.floor(rnd() * refs.length)] + (i > 9 ? '-' + (i % 4 + 1) : ''),
        total_pecas: 10 + Math.floor(rnd() * 40) * 5,
        valor_peca_centavos: [150, 220, 300, 350, 480, 600, 890][Math.floor(rnd() * 7)],
        data_entrada: de, data_saida: ds,
        observacao: i % 4 === 0 ? 'Conferir manchas antes de devolver.' : '',
        entrada_por: pe, saida_por: ps, alterado_por: ps || pe,
        criado_em: isoEm(de, hE), alterado_em: ds ? isoEm(ds, hS) : isoEm(de, hE), excluido: 0, rev: i + 1,
        // Alguns com validade (bem longe: o alerta de vencimento só aparece pelo painel Demonstração).
        data_validade: i % 4 === 0 ? diasAtras(-(40 + i * 3)) : null,
      });
    }
    for (let i = 0; i < 5; i++) {
      const de = diasAtras(i * 4 + 1), ds = i % 2 ? diasAtras(i * 2) : null;
      contas.silva.cortes.push({
        id: uuid(), cliente: ['Loja Bella', 'Jeans & Cia', 'Moda Kids'][i % 3], referencia: 'CAM-' + (1020 + i),
        total_pecas: 40 + i * 15, valor_peca_centavos: 450, data_entrada: de, data_saida: ds, observacao: '',
        entrada_por: 'Ronaldo', saida_por: ds ? 'Ronaldo' : null, alterado_por: 'Ronaldo',
        criado_em: isoEm(de, '09:00:00'), alterado_em: ds ? isoEm(ds, '15:00:00') : isoEm(de, '09:00:00'), excluido: 0, rev: i + 1,
      });
    }
  })();

  // Contas só de exemplo na lista do admin (não dá para entrar nelas).
  const contasFicticias = [
    { conta_id: 'c3', nome: 'Tinturaria Avenida', usuario: 'avenida', perfis: ['Júlia', 'Pedro'], status: 'atrasada', pago_ate: diaBr(-2), aparelhos: 3, cortes: 1287, ultimo_pagamento: isoEm(diasAtras(33), '10:00:00'), criado_em: isoEm(diasAtras(300), '10:00:00'), ultimo_acesso: new Date(Date.now() - 26 * 3600e3).toISOString(), observacao: 'Pediu para pagar dia 25.' },
    { conta_id: 'c4', nome: 'Ateliê Fernanda', usuario: 'fer.rocha', perfis: [], status: 'pendente', pago_ate: null, aparelhos: 1, cortes: 0, ultimo_pagamento: null, criado_em: isoEm(diasAtras(5), '10:00:00'), ultimo_acesso: new Date(Date.now() - 5 * 86400e3).toISOString(), observacao: '' },
    { conta_id: 'c5', nome: 'Lavanderia Tavares', usuario: 'tavares', perfis: ['Marcos', 'Lu', 'Beto'], status: 'ativa', pago_ate: diaBr(24), aparelhos: 2, cortes: 733, ultimo_pagamento: isoEm(diasAtras(6), '14:30:00'), criado_em: isoEm(diasAtras(160), '10:00:00'), ultimo_acesso: new Date(Date.now() - 40 * 60e3).toISOString(), observacao: '' },
    { conta_id: 'c7', nome: 'Malharia Nova Era', usuario: 'novaera', perfis: ['Sandra'], status: 'pendente', pago_ate: null, teste_ate: new Date(Date.now() + 30 * 3600e3).toISOString(), aparelhos: 1, cortes: 12, ultimo_pagamento: null, criado_em: isoEm(diasAtras(1), '09:00:00'), ultimo_acesso: new Date(Date.now() - 2 * 3600e3).toISOString(), observacao: 'Teste grátis de 48 h combinado por telefone.' },
    { conta_id: 'c6', nome: 'Costura Patrícia', usuario: 'patricia', perfis: ['Patrícia'], status: 'cancelada', pago_ate: diaBr(-41), aparelhos: 0, cortes: 95, ultimo_pagamento: isoEm(diasAtras(71), '08:10:00'), criado_em: isoEm(diasAtras(400), '10:00:00'), ultimo_acesso: new Date(Date.now() - 45 * 86400e3).toISOString(), observacao: 'Cancelou em outubro.' },
  ];

  // ---------------- Sessão, licença e eventos ----------------
  let sessao = null; // { usuario, perfilId }
  const ultimoPerfil = {}; // usuario → id do último perfil escolhido neste computador
  const tentativasAdmin = []; // horários das senhas erradas do admin (5 em 15 min → MUITAS_TENTATIVAS)
  let cobranca = null; // { ..., usuario }
  let timerVencer = null, timerAprovar = null, jaVenceu = false;
  let ultimoBackup = new Date(Date.now() - 12 * 60e3).toISOString();
  const sync = { online, pendentes: online ? 0 : 2, ultimaSync: new Date(Date.now() - 4 * 60e3).toISOString(), sincronizando: false, erro: null, recebidos: 0 };
  const ouvintes = {};
  function emitir(nome, dados) { (ouvintes[nome] || []).forEach((fn) => { try { fn(copia(dados)); } catch (e) { console.error(e); } }); }
  // Como a nuvem (lib/auth.js situacaoAcesso): pago em dia OU teste grátis valendo (com hora; conta bloqueada nunca).
  const testeMs = (c) => (c.teste_ate ? Date.parse(c.teste_ate) : null);
  const fimDiaBr = (d) => Date.parse(d + 'T23:59:59-03:00');
  const pagoAtivo = (c) => c.status === 'ativa' && !!c.pago_ate && c.pago_ate >= hojeBr();
  const testeAtivo = (c) => !c.super_admin && c.status !== 'cancelada' && testeMs(c) != null && Date.now() < testeMs(c);
  const ativa = (c) => c.super_admin || pagoAtivo(c) || testeAtivo(c);
  const emTeste = (c) => testeAtivo(c) && (!pagoAtivo(c) || testeMs(c) > fimDiaBr(c.pago_ate));
  const testeAcabou = (c) => !c.super_admin && !ativa(c) && c.status !== 'cancelada' && testeMs(c) != null && testeMs(c) <= Date.now()
    && (!c.pago_ate || fimDiaBr(c.pago_ate) < testeMs(c));
  const camposTeste = (c) => ({ teste_ate: c.super_admin ? null : c.teste_ate || null, em_teste: emTeste(c), teste_acabou: testeAcabou(c) });
  const MSG_TESTE_ACABOU = 'Seu teste grátis acabou. Agora assine para continuar usando.';
  // Como o back-end: nunca negativo (0 = vence hoje); null sem pago_ate e para o super admin.
  const diasRestantes = (c) => (c.super_admin || !c.pago_ate ? null : Math.max(0, diasEntre(hojeBr(), c.pago_ate)));
  // Status efetivo: conta ativa com pago_ate < hoje aparece "atrasada".
  const statusEfetivo = (c) => (c.status === 'ativa' && !c.super_admin && (!c.pago_ate || c.pago_ate < hojeBr()) ? 'atrasada' : c.status);
  // Demonstração do limite de 3 computadores usando ao mesmo tempo / 5 com a conta.
  let limiteUsoDemo = false, limite5Demo = false;
  function estadoSync() {
    const c = sessao && contas[sessao.usuario];
    const p = c ? c.perfis.find((x) => x.id === sessao.perfilId) : null;
    // Como o núcleo: a lista de perfis vai junto (perfil criado/renomeado/excluído em outro computador chega à tela).
    return { ...sync, erro: limiteUsoDemo ? 'LIMITE_EM_USO' : sync.erro, licencaValida: c ? ativa(c) : false, precisaPagar: c ? !ativa(c) : false, limiteEmUso: limiteUsoDemo, perfilAtual: p ? { id: p.id, nome: p.nome } : null, conta: c ? contaPublica(c) : null, perfis: c ? c.perfis.map((x) => ({ id: x.id, nome: x.nome })) : [] };
  }
  function emitirSync() { if (sessao) emitir('sync', estadoSync()); }

  function contaAtual() { if (!sessao) throw falha('Abra a conta novamente.', 'NAO_AUTENTICADO'); return contas[sessao.usuario]; }
  function perfilAtual() { const c = contaAtual(); return c.perfis.find((p) => p.id === sessao.perfilId) || null; }
  function exigirLicenca() { const c = contaAtual(); if (!ativa(c)) throw falha(testeAcabou(c) ? MSG_TESTE_ACABOU : 'Sua assinatura venceu. Faça o pagamento para continuar.', 'ASSINATURA_INATIVA'); }
  function exigirPerfil() { exigirLicenca(); const p = perfilAtual(); if (!p) throw falha('Escolha um perfil para continuar.', 'PERFIL_NAO_ESCOLHIDO'); return p; }
  function contaPublica(c) {
    return { id: c.id, nome: c.nome, usuario: c.usuario, status: statusEfetivo(c), pago_ate: c.pago_ate, dias_restantes: diasRestantes(c), licenca_ativa: ativa(c), super_admin: c.super_admin, ...camposTeste(c) };
  }
  function estadoLogin() {
    const c = contaAtual(); const p = perfilAtual();
    return {
      conta: contaPublica(c),
      perfis: c.perfis.map((x) => ({ id: x.id, nome: x.nome })),
      perfilAtual: p ? { id: p.id, nome: p.nome } : null,
      ultimoPerfilId: ultimoPerfil[c.usuario] || null,
      licencaValida: ativa(c), precisaPagar: !ativa(c), limiteEmUso: limiteUsoDemo, offline: !sync.online,
    };
  }
  function lembrar(usuario) { if (!salvas.includes(usuario)) salvas.push(usuario); }
  // Teste grátis acabando com o programa aberto: como o núcleo (timer até o fim da licença), trava na hora.
  let timerTeste = null;
  function agendarFimTeste() {
    clearTimeout(timerTeste);
    const c = sessao && contas[sessao.usuario];
    if (!c || !emTeste(c)) return;
    const u = c.usuario;
    timerTeste = setTimeout(() => { if (sessao && sessao.usuario === u) emitirSync(); }, Math.min(testeMs(c) - Date.now() + 50, 2 ** 31 - 1));
  }
  function aoAbrirConta() {
    clearTimeout(timerVencer);
    agendarFimTeste();
    const c = contaAtual();
    if (cenario === 'vencendo' && !jaVenceu && !c.super_admin && ativa(c)) {
      timerVencer = setTimeout(() => {
        if (!sessao || sessao.usuario !== c.usuario) return;
        jaVenceu = true; c.pago_ate = diaBr(-1);
        console.info('[mock-cc] licença venceu agora (cenário vencendo)');
        emitirSync();
      }, VENCER_EM_MS);
    }
  }
  function aprovarPagamento(usuario) {
    const c = contas[usuario]; if (!c || !cobranca || cobranca.usuario !== usuario) return null;
    const base = c.pago_ate && c.pago_ate > hojeBr() ? c.pago_ate : hojeBr();
    c.pago_ate = somarMes(base); c.status = 'ativa';
    c.historico.unshift({ pago_em: agoraIso(), valor_centavos: cobranca.valor_centavos, forma: cobranca.forma, referencia: 'Mensalidade' });
    cobranca = null; clearTimeout(timerAprovar);
    // Como o app real: a rodada de verificação (5 s) percebe e emite sync com precisaPagar:false.
    setTimeout(() => { if (sessao && sessao.usuario === usuario) emitirSync(); }, 700);
    return c.pago_ate;
  }

  function mudou() {
    ultimoBackup = agoraIso();
    sync.pendentes += 1; emitirSync();
    if (sync.online) setTimeout(() => { sync.pendentes = 0; sync.ultimaSync = agoraIso(); emitirSync(); }, 900);
  }

  // ---------------- Cortes ----------------
  // Como o núcleo e a nuvem (lib/corte.js texto): quebra de linha e caracteres de controle viram espaço e espaços
  // repetidos viram um (a observação em várias linhas é gravada numa linha só; "Loja   Bela" = "Loja Bela").
  const textoNucleo = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/ +/g, ' ').trim();
  function validarCorte(d, parcial) {
    const o = {};
    if (!parcial || 'cliente' in d) { o.cliente = textoNucleo(d.cliente); if (!o.cliente) throw falha('Informe o cliente.', 'DADOS_INVALIDOS'); }
    if (!parcial || 'referencia' in d) { o.referencia = textoNucleo(d.referencia); if (!o.referencia) throw falha('Informe a referência.', 'DADOS_INVALIDOS'); }
    if (!parcial || 'total_pecas' in d) { o.total_pecas = Number(d.total_pecas); if (!Number.isInteger(o.total_pecas) || o.total_pecas <= 0) throw falha('Total de itens inválido.', 'DADOS_INVALIDOS'); }
    if (!parcial || 'valor_peca_centavos' in d) { o.valor_peca_centavos = Number(d.valor_peca_centavos); if (!Number.isInteger(o.valor_peca_centavos) || o.valor_peca_centavos < 0) throw falha('Valor por item inválido.', 'DADOS_INVALIDOS'); }
    // Validade (opcional), como o núcleo: data real entre 2000 e 2100; vazio = sem validade. Pode já ter vencido.
    if (!parcial || 'data_validade' in d) {
      const v = d.data_validade == null || d.data_validade === '' ? null : d.data_validade;
      const ok = v === null || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v && v >= '2000-01-01' && v <= '2100-12-31');
      if (!ok) throw falha('Data de validade inválida.', 'DADOS_INVALIDOS');
      o.data_validade = v;
    }
    if (!parcial || 'data_entrada' in d) { o.data_entrada = d.data_entrada; if (!/^\d{4}-\d{2}-\d{2}$/.test(o.data_entrada || '')) throw falha('Data de entrada inválida.', 'DADOS_INVALIDOS'); }
    if ('data_saida' in d) o.data_saida = d.data_saida || null;
    if (!parcial || 'observacao' in d) o.observacao = textoNucleo(d.observacao).slice(0, 500);
    return o;
  }
  // Como o núcleo (lib/nucleo.js): entrada de no máximo 12 meses atrás e não depois de hoje; baixa sempre hoje.
  function conferirEntrada(data) {
    if (typeof data !== 'string') return;
    if (data > hoje()) throw falha('A data de entrada não pode ser depois de hoje.', 'DADOS_INVALIDOS');
    const [a, m, d] = hoje().split('-').map(Number);
    const ultimo = new Date(Date.UTC(a - 1, m, 0)).getUTCDate();
    const min = `${a - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, ultimo)).padStart(2, '0')}`;
    if (data < min) throw falha('A data de entrada pode ser de no máximo 12 meses atrás.', 'DADOS_INVALIDOS');
  }
  const comTotal = (c) => ({ ...copia(c), valor_total_centavos: c.total_pecas * c.valor_peca_centavos });
  const vivos = () => contaAtual().cortes.filter((c) => !c.excluido);
  function achar(id) { const c = vivos().find((x) => x.id === id); if (!c) throw falha('Produto não encontrado.', 'NAO_ENCONTRADO'); return c; }
  // Ordenação do contrato v3 (sempre do mais recente para o mais antigo).
  const desc = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
  const ultimoMov = (c) => (c.data_saida && c.data_saida > c.data_entrada ? c.data_saida : c.data_entrada);
  const ORDENS = {
    saiu: (a, b) => desc(a.data_saida || '', b.data_saida || '') || desc(a.alterado_em, b.alterado_em),
    estoque: (a, b) => desc(a.data_entrada, b.data_entrada) || desc(a.criado_em, b.criado_em),
    todos: (a, b) => desc(ultimoMov(a), ultimoMov(b)) || desc(a.alterado_em, b.alterado_em),
  };
  function validarNomePerfil(nome) {
    nome = textoNucleo(nome);
    if (!nome) throw falha('Informe o nome do perfil.', 'DADOS_INVALIDOS');
    if (nome.length > 40) throw falha('O nome do perfil pode ter no máximo 40 caracteres.', 'DADOS_INVALIDOS');
    return nome;
  }

  const cc = {
    _mock: true,
    // ---------- Antes de abrir a conta ----------
    async contasSalvas() { await latencia(); return salvas.filter((u) => contas[u]).map((u) => ({ usuario: u, nome: contas[u].nome })); },
    async registrar({ nome, usuario, senha } = {}) {
      await espera(450);
      if (!sync.online) throw falha('Sem internet. Para criar a conta é preciso estar conectado.', 'SEM_INTERNET');
      nome = String(nome || '').trim(); usuario = String(usuario || '').trim();
      if (!nome) throw falha('Informe o nome da conta.', 'DADOS_INVALIDOS');
      if (nome.length > 80) throw falha('O nome da conta pode ter no máximo 80 caracteres.', 'DADOS_INVALIDOS');
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(usuario)) throw falha('Usuário deve ter 3 a 40 caracteres: letras, números, ponto, hífen ou _.', 'DADOS_INVALIDOS');
      if (String(senha || '').length < 6) throw falha('A senha deve ter pelo menos 6 caracteres.', 'DADOS_INVALIDOS');
      if (Object.keys(contas).some((u) => u.toLowerCase() === usuario.toLowerCase())) throw falha('Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE');
      contas[usuario] = {
        id: 'c' + uuid().slice(0, 6), nome, usuario, senha, super_admin: false, status: 'pendente', pago_ate: null,
        perfis: [], historico: [], cortes: [], observacao: '', criado_em: agoraIso(), ultimo_acesso: agoraIso(),
        aparelhos: [{ id: uuid(), nome: 'ESTE-COMPUTADOR', ultimo_acesso: agoraIso(), este: true }],
      };
      sessao = { usuario, perfilId: null }; lembrar(usuario); aoAbrirConta();
      return estadoLogin();
    },
    async entrar({ usuario, senha } = {}) {
      await espera(320);
      usuario = String(usuario || '').trim();
      const chave = Object.keys(contas).find((u) => u.toLowerCase() === usuario.toLowerCase());
      if (!sync.online && !salvas.includes(chave)) throw falha('Sem internet. Esta conta nunca foi aberta neste computador.', 'SEM_INTERNET');
      const c = chave && contas[chave];
      if (!c || c.senha !== senha) throw falha('Usuário ou senha incorretos.', 'SENHA_INCORRETA');
      if (limite5Demo) { limite5Demo = false; throw falha('Esta conta já está em 5 computadores. Remova um deles em Configurações → Computadores, em um dos outros computadores.', 'LIMITE_APARELHOS'); }
      sessao = { usuario: chave, perfilId: null }; lembrar(chave); c.ultimo_acesso = agoraIso(); aoAbrirConta();
      return estadoLogin();
    },
    async removerContaDoComputador({ usuario, senha } = {}) {
      await latencia();
      const c = contas[usuario];
      if (!c || c.senha !== senha) throw falha('Senha incorreta.', 'SENHA_INCORRETA');
      salvas = salvas.filter((u) => u !== usuario);
      if (sessao && sessao.usuario === usuario) sessao = null;
      return { ok: true };
    },

    // ---------- Depois de abrir a conta ----------
    async estadoLogin() { await latencia(); return estadoLogin(); },
    async sairDaConta() { await latencia(); sessao = null; clearTimeout(timerVencer); clearTimeout(timerTeste); return { ok: true }; },
    perfis: {
      async listar() { await latencia(); return copia(contaAtual().perfis); },
      async criar(nome) {
        await latencia(); exigirLicenca();
        const c = contaAtual(); nome = validarNomePerfil(nome);
        if (c.perfis.length >= LIMITE_PERFIS) throw falha('Sua conta já tem 3 perfis, que é o limite.', 'LIMITE_PERFIS');
        if (c.perfis.some((p) => norm(p.nome) === norm(nome))) throw falha('Já existe um perfil com esse nome.', 'PERFIL_EXISTE');
        const p = { id: uuid(), nome, criado_em: agoraIso() }; c.perfis.push(p); return { id: p.id, nome: p.nome };
      },
      async renomear(id, nome) {
        await latencia(); exigirLicenca();
        const c = contaAtual(); nome = validarNomePerfil(nome);
        const p = c.perfis.find((x) => x.id === id); if (!p) throw falha('Perfil não encontrado.', 'NAO_ENCONTRADO');
        if (c.perfis.some((x) => x !== p && norm(x.nome) === norm(nome))) throw falha('Já existe um perfil com esse nome.', 'PERFIL_EXISTE');
        p.nome = nome; return { id: p.id, nome: p.nome };
      },
      async excluir(id) {
        await latencia(); exigirLicenca();
        const c = contaAtual();
        if (!c.perfis.some((x) => x.id === id)) throw falha('Perfil não encontrado.', 'NAO_ENCONTRADO');
        c.perfis = c.perfis.filter((x) => x.id !== id);
        if (sessao.perfilId === id) sessao.perfilId = null;
        return { ok: true };
      },
      async escolher(id) {
        await latencia(); exigirLicenca();
        const p = contaAtual().perfis.find((x) => x.id === id); if (!p) throw falha('Perfil não encontrado.', 'NAO_ENCONTRADO');
        sessao.perfilId = p.id; ultimoPerfil[contaAtual().usuario] = p.id; return estadoLogin();
      },
      async atual() { await latencia(); const p = perfilAtual(); return p ? { id: p.id, nome: p.nome } : null; },
    },
    conta: {
      async mudarNome(nome) {
        await latencia(); nome = String(nome || '').trim();
        if (!nome) throw falha('Informe o nome da conta.', 'DADOS_INVALIDOS');
        if (nome.length > 80) throw falha('O nome da conta pode ter no máximo 80 caracteres.', 'DADOS_INVALIDOS');
        contaAtual().nome = nome; return { nome };
      },
      async mudarSenha({ atual, nova } = {}) {
        await espera(280);
        const c = contaAtual();
        if (c.senha !== atual) throw falha('A senha atual está incorreta.', 'SENHA_INCORRETA');
        if (String(nova || '').length < 6) throw falha('A nova senha deve ter pelo menos 6 caracteres.', 'DADOS_INVALIDOS');
        c.senha = nova; return { ok: true };
      },
    },
    cortes: {
      async criar(d) {
        await latencia(); const p = exigirPerfil();
        conferirEntrada(d && d.data_entrada);
        const agora = agoraIso(); // lançamento: alterado_em = criado_em (como no núcleo)
        const c = { id: uuid(), ...validarCorte(d, false), data_saida: null, entrada_por: p.nome, saida_por: null, alterado_por: p.nome, criado_em: agora, alterado_em: agora, excluido: 0, rev: 0 };
        contaAtual().cortes.push(c); mudou(); return comTotal(c);
      },
      async editar(id, campos) {
        await latencia(); const p = exigirPerfil();
        const c = achar(id);
        const { data_saida, ...resto } = campos || {}; // saída não se edita: é o dia em que deram baixa
        if (resto.data_entrada !== undefined && resto.data_entrada !== c.data_entrada) conferirEntrada(resto.data_entrada);
        Object.assign(c, validarCorte(resto, true), { alterado_em: agoraIso(), alterado_por: p.nome }); mudou(); return comTotal(c);
      },
      async darBaixa(id) {
        await latencia(); const p = exigirPerfil();
        const c = achar(id);
        if (c.data_saida) throw falha('Esse produto já saiu.', 'JA_SAIU');
        const data_saida = c.data_entrada > hoje() ? c.data_entrada : hoje(); // sempre o dia do clique
        Object.assign(c, { data_saida, saida_por: p.nome, alterado_por: p.nome, alterado_em: agoraIso() }); mudou(); return comTotal(c);
      },
      async desfazerBaixa(id) {
        await latencia(); const p = exigirPerfil();
        const c = achar(id); Object.assign(c, { data_saida: null, saida_por: '', alterado_por: p.nome, alterado_em: agoraIso() }); mudou(); return comTotal(c);
      },
      async excluir(id) { await latencia(); exigirPerfil(); const c = achar(id); c.excluido = 1; mudou(); return { ok: true }; },
      async pesquisar({ cliente, referencia, status = 'todos', limite = 200 } = {}) {
        await latencia(); exigirPerfil();
        const nc = norm(cliente), nr = norm(referencia);
        return vivos()
          .filter((c) => (!nc || norm(c.cliente).includes(nc)) && (!nr || norm(c.referencia).includes(nr)))
          .filter((c) => status === 'todos' || (status === 'estoque' ? !c.data_saida : !!c.data_saida))
          .sort(ORDENS[status] || ORDENS.todos)
          .slice(0, limite).map(comTotal);
      },
      async ultimosMovimentos({ limite = 8 } = {}) {
        await latencia(); exigirPerfil();
        const m = [];
        vivos().forEach((c) => {
          m.push({ tipo: 'entrada', data: c.data_entrada, quando: c.criado_em, corte: comTotal(c) });
          if (c.data_saida) m.push({ tipo: 'saida', data: c.data_saida, quando: c.alterado_em, corte: comTotal(c) });
        });
        m.sort((a, b) => desc(a.data, b.data) || desc(a.quando, b.quando));
        return m.slice(0, limite).map(({ quando, ...r }) => r);
      },
    },
    estoque: {
      async resumo() {
        await latencia(); exigirPerfil();
        const est = vivos().filter((c) => !c.data_saida);
        const por = {};
        // Como o núcleo: "Hotel" e "hotel" são o mesmo cliente (nome do primeiro corte); lista em ordem alfabética.
        est.forEach((c) => {
          const k = norm(c.cliente); por[k] = por[k] || { cliente: c.cliente, cortes: 0, pecas: 0, valor_centavos: 0 };
          por[k].cortes++; por[k].pecas += c.total_pecas; por[k].valor_centavos += c.total_pecas * c.valor_peca_centavos;
        });
        return {
          cortes: est.length, pecas: est.reduce((s, c) => s + c.total_pecas, 0),
          valor_centavos: est.reduce((s, c) => s + c.total_pecas * c.valor_peca_centavos, 0),
          porCliente: Object.values(por).sort((a, b) => a.cliente.localeCompare(b.cliente, 'pt-BR')),
        };
      },
      async listar({ cliente } = {}) {
        await latencia(); exigirPerfil();
        return vivos().filter((c) => !c.data_saida && (!cliente || norm(c.cliente) === norm(cliente))).sort(ORDENS.estoque).map(comTotal);
      },
    },
    async clientes() { await latencia(); const m = new Map(); vivos().forEach((c) => { if (!m.has(norm(c.cliente))) m.set(norm(c.cliente), c.cliente); }); return [...m.values()].sort((a, b) => a.localeCompare(b, 'pt-BR')); },
    backup: {
      async info() { await latencia(); return { pasta: `C:\\Users\\Usuario\\Documents\\BN Estoque\\${contaAtual().usuario}`, arquivo: 'backup-bn-estoque.json', ultimoSalvo: ultimoBackup }; },
      async baixar() { await espera(350); return { arquivo: 'C:\\Users\\Usuario\\Desktop\\backup-bn-estoque.json' }; },
      async carregar() { await espera(500); exigirPerfil(); mudou(); return { importados: 3, ignorados: vivos().length, invalidos: 0 }; },
      async abrirPasta() { await latencia(); return { ok: true }; },
    },
    sync: {
      async estado() { await espera(30); return estadoSync(); },
      async agora() {
        await espera(600);
        if (!sync.online) return { ...estadoSync(), erro: 'SEM_INTERNET' }; // como o app: a rodada não lança erro, avisa em "erro"
        if (limiteUsoDemo && contaAtual().aparelhos.filter((x) => !x.este && x.em_uso).length < 3) limiteUsoDemo = false; // abriu vaga
        if (limiteUsoDemo) { emitirSync(); return estadoSync(); }
        sync.pendentes = 0; sync.ultimaSync = agoraIso(); emitirSync(); return estadoSync();
      },
    },
    on(evento, fn) {
      (ouvintes[evento] = ouvintes[evento] || []).push(fn);
      return () => { ouvintes[evento] = (ouvintes[evento] || []).filter((f) => f !== fn); };
    },
    // Só no mock (para testes): simula outro computador excluindo o perfil em uso.
    _teste: {
      excluirPerfilAtualEmOutroPC() {
        const c = contaAtual(); const id = sessao.perfilId; if (!id) return false;
        c.perfis = c.perfis.filter((x) => x.id !== id); sessao.perfilId = null; emitirSync(); return true;
      },
    },
    async abrirExterno(url) { await latencia(); console.info('[mock-cc] abrir', url); return { ok: true }; },
    pagamento: {
      async estado() {
        await latencia();
        const c = contaAtual();
        const cob = cobranca && cobranca.usuario === c.usuario ? cobranca : null;
        return {
          status: statusEfetivo(c), pago_ate: c.pago_ate, dias_restantes: diasRestantes(c), licenca_ativa: ativa(c), ...camposTeste(c),
          valor_centavos: MENSALIDADE, modo_teste: true, historico: copia(c.historico),
          cobranca_atual: cob ? (({ usuario, ...r }) => copia(r))(cob) : null,
        };
      },
      async gerar({ forma, cpf_cnpj, nome } = {}) {
        await espera(600);
        if (!sync.online) throw falha('Sem internet. Conecte-se para gerar a cobrança.', 'SEM_INTERNET');
        const c = contaAtual();
        if (c.super_admin) throw falha('A conta de administrador não paga mensalidade.', 'NAO_PRECISA_PAGAR');
        const dig = String(cpf_cnpj || '').replace(/\D/g, '');
        if (dig.length !== 11 && dig.length !== 14) throw falha('CPF ou CNPJ inválido.', 'DADOS_INVALIDOS');
        if (!String(nome || '').trim()) throw falha('Informe o nome do pagador.', 'DADOS_INVALIDOS');
        const base = { cobranca_id: 'pay_' + uuid().slice(0, 8), forma, valor_centavos: MENSALIDADE, vencimento: forma === 'PIX' ? diasFrente(1) : diasFrente(3), modo_teste: true, usuario: c.usuario };
        cobranca = forma === 'PIX'
          ? { ...base, pix_copia_cola: '00020126580014br.gov.bcb.pix0136a1b2c3d4-0000-4000-8000-teste00000000520400005303986540589.905802BR5915CONTROLE CORTES6009SAO PAULO62070503***6304ABCD', pix_qrcode_base64: QR_TESTE }
          : { ...base, boleto_url: 'https://sandbox.asaas.com/b/pdf/teste', linha_digitavel: '23793.38128 60082.677139 66000.063307 9 98760000008990' };
        clearTimeout(timerAprovar);
        const u = c.usuario;
        timerAprovar = setTimeout(() => { if (cobranca && cobranca.usuario === u) { console.info('[mock-cc] pagamento aprovado sozinho'); aprovarPagamento(u); } }, AUTO_APROVAR_MS);
        const { usuario, ...r } = cobranca; return copia(r);
      },
      async simular() {
        await espera(300);
        const c = contaAtual();
        if (c.super_admin) throw falha('A conta de administrador não paga mensalidade.', 'NAO_PRECISA_PAGAR');
        // Como o back-end: sem cobrança atual, cria uma cobrança Pix de teste antes.
        if (!cobranca || cobranca.usuario !== c.usuario) cobranca = { cobranca_id: 'pay_' + uuid().slice(0, 8), forma: 'PIX', valor_centavos: MENSALIDADE, vencimento: diasFrente(1), modo_teste: true, usuario: c.usuario };
        return { ok: true, pago_ate: aprovarPagamento(c.usuario) };
      },
    },
    aparelhos: {
      async listar() { await latencia(); return copia(contaAtual().aparelhos); },
      async remover(id) {
        await latencia();
        const c = contaAtual(); const a = c.aparelhos.find((x) => x.id === id);
        if (!a) throw falha('Computador não encontrado.', 'NAO_ENCONTRADO');
        if (a.este) throw falha('Este é o computador que você está usando.', 'APARELHO_ATUAL');
        c.aparelhos = c.aparelhos.filter((x) => x.id !== id); return { ok: true };
      },
    },
    admin: {
      async clientes() {
        await espera(200);
        if (!contaAtual().super_admin) throw falha('Acesso restrito.', 'PROIBIDO');
        return [...Object.values(contas).filter((c) => !c.super_admin).map(clienteAdmin), ...contasFicticias.map(clienteAdmin)];
      },
      async acao(conta_id, { acao, senha, pago_ate, observacao, horas } = {}) {
        await espera(300);
        const adm = contaAtual();
        if (!adm.super_admin) throw falha('Acesso restrito.', 'PROIBIDO');
        const agora = Date.now();
        while (tentativasAdmin.length && agora - tentativasAdmin[0] > 15 * 60e3) tentativasAdmin.shift();
        if (tentativasAdmin.length >= 5) throw falha('Muitas tentativas com senha errada. Aguarde alguns minutos e tente de novo.', 'MUITAS_TENTATIVAS');
        if (senha !== adm.senha) { tentativasAdmin.push(agora); throw falha('Senha incorreta.', 'SENHA_INCORRETA'); }
        const real = Object.values(contas).find((c) => c.id === conta_id && !c.super_admin);
        const x = real || contasFicticias.find((c) => c.conta_id === conta_id);
        if (!x) throw falha('Conta não encontrada.', 'NAO_ENCONTRADO');
        const h = hojeBr();
        const statusPelaData = () => (x.pago_ate && x.pago_ate >= h ? 'ativa' : x.pago_ate ? 'atrasada' : 'pendente');
        if (acao === 'mais_um_mes') { x.pago_ate = somarMes(x.pago_ate && x.pago_ate > h ? x.pago_ate : h); x.status = 'ativa'; }
        else if (acao === 'bloquear') x.status = 'cancelada';
        else if (acao === 'desbloquear') x.status = statusPelaData();
        else if (acao === 'definir_vencimento') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(pago_ate || '')) throw falha('Data de vencimento inválida.', 'DADOS_INVALIDOS');
          x.pago_ate = pago_ate;
          if (x.status !== 'cancelada') x.status = statusPelaData();
        } else if (acao === 'teste_gratis') {
          // Como a nuvem: 24/48/72 h a partir de agora, substitui o anterior; conta bloqueada é recusada.
          if (![24, 48, 72].includes(horas)) throw falha('Escolha 24, 48 ou 72 horas de teste grátis.', 'DADOS_INVALIDOS');
          if (x.status === 'cancelada') throw falha('Esta conta está bloqueada. Desbloqueie a conta antes de dar o teste grátis.', 'CONTA_BLOQUEADA');
          x.teste_ate = new Date(Date.now() + horas * 3600e3).toISOString();
        } else if (acao === 'observacao') x.observacao = String(observacao || '').slice(0, 300);
        else throw falha('Ação inválida.', 'DADOS_INVALIDOS');
        if (real && sessao && sessao.usuario === real.usuario) emitirSync();
        return clienteAdmin(x);
      },
    },
  };

  // Linha da lista do admin (mesmo formato para contas reais e fictícias).
  function clienteAdmin(x) {
    if (x.conta_id) {
      const lic = ativa(x);
      return { ...copia(x), status: x.status === 'ativa' && !pagoAtivo(x) ? 'atrasada' : x.status, dias_restantes: x.pago_ate ? Math.max(0, diasEntre(hojeBr(), x.pago_ate)) : null, licenca_ativa: lic, ...camposTeste(x) };
    }
    return {
      conta_id: x.id, nome: x.nome, usuario: x.usuario, perfis: x.perfis.map((p) => p.nome), status: statusEfetivo(x), pago_ate: x.pago_ate,
      dias_restantes: diasRestantes(x), licenca_ativa: ativa(x), ...camposTeste(x), aparelhos: x.aparelhos.length, aparelhos_em_uso: x.aparelhos.filter((a) => a.em_uso).length, cortes: x.cortes.filter((c) => !c.excluido).length,
      ultimo_pagamento: x.historico[0] ? x.historico[0].pago_em : null, criado_em: x.criado_em, ultimo_acesso: x.ultimo_acesso, observacao: x.observacao,
    };
  }

  // QR de teste (imagem PNG gerada aqui, só para ver o layout).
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
  console.info('[mock-cc] window.cc falso (v3) ativo — cenário:', cenario);

  // ---------- Painel "Demonstração" (só existe no navegador, nunca no programa instalado) ----------
  // Permite testar o vencimento ao vivo sem mexer no endereço da página.
  // usuario: a conta que estava aberta quando a contagem começou (fechou ou trocou de conta: não vence outra).
  function vencerAgora(usuario) {
    if (!sessao || (usuario && sessao.usuario !== usuario)) { avisoDemo(usuario ? 'Contagem cancelada: a conta foi fechada.' : 'Abra uma conta primeiro.'); return; }
    const c = contas[sessao.usuario];
    if (c.super_admin) { avisoDemo('A conta do admin nunca vence. Abra a conta de um cliente.'); return; }
    jaVenceu = true; c.pago_ate = diaBr(-1); c.status = 'atrasada';
    emitirSync();
    avisoDemo('Assinatura vencida.');
  }
  // Coloca a conta aberta só no teste grátis (sem pagamento), acabando daqui a `ms`.
  function testeDemo(ms) {
    if (!sessao) { avisoDemo('Abra uma conta primeiro.'); return false; }
    const c = contas[sessao.usuario];
    if (c.super_admin) { avisoDemo('A conta do admin não precisa de teste. Abra a conta de um cliente.'); return false; }
    clearTimeout(timerDemo); clearTimeout(timerVencer);
    c.status = 'pendente'; c.pago_ate = null; c.teste_ate = new Date(Date.now() + ms).toISOString();
    agendarFimTeste(); emitirSync();
    return true;
  }
  let timerDemo = null;
  function avisoDemo(t) { estadoDemo.textContent = t; }
  const estadoDemo = document.createElement('div');
  function montarPainel() {
    const css = (el, o) => { Object.assign(el.style, o); return el; };
    const caixa = css(document.createElement('div'), { position: 'fixed', left: '14px', bottom: '14px', zIndex: '9999', fontFamily: 'system-ui, sans-serif', fontSize: '13px' });
    const botao = css(document.createElement('button'), { background: '#0b1320', color: '#fff', border: '1px solid #3a4a68', borderRadius: '20px', padding: '7px 14px', cursor: 'pointer', fontWeight: '600', boxShadow: '0 4px 14px rgba(11,19,32,.3)' });
    botao.type = 'button'; botao.textContent = 'Demonstração';
    const menu = css(document.createElement('div'), { display: 'none', marginBottom: '8px', background: '#fff', color: '#0b1320', border: '1px solid #d5dde8', borderRadius: '12px', padding: '10px', width: '270px', boxShadow: '0 10px 30px rgba(11,19,32,.2)' });
    const titulo = document.createElement('strong'); titulo.textContent = 'Testes da demonstração';
    const item = (texto, fn) => {
      const b = css(document.createElement('button'), { display: 'block', width: '100%', textAlign: 'left', marginTop: '6px', padding: '8px 10px', border: '1px solid #d5dde8', borderRadius: '8px', background: '#eef2f7', cursor: 'pointer', font: 'inherit', color: '#0b1320' });
      b.type = 'button'; b.textContent = texto; b.addEventListener('click', fn); return b;
    };
    css(estadoDemo, { marginTop: '8px', color: '#5b6b85', fontSize: '12px', minHeight: '16px' });
    menu.append(titulo,
      item('Fazer a assinatura vencer agora', () => { clearTimeout(timerDemo); vencerAgora(); }),
      item('Fazer vencer em 10 segundos', () => {
        if (!sessao) { avisoDemo('Abra uma conta primeiro.'); return; }
        if (contas[sessao.usuario].super_admin) { avisoDemo('A conta do admin nunca vence. Abra a conta de um cliente.'); return; }
        const alvo = sessao.usuario;
        clearTimeout(timerDemo); let n = 10; avisoDemo('Vence em 10 s… continue usando o programa.');
        const tique = () => { n -= 1; if (n <= 0) { vencerAgora(alvo); return; } avisoDemo(`Vence em ${n} s… continue usando o programa.`); timerDemo = setTimeout(tique, 1000); };
        timerDemo = setTimeout(tique, 1000);
      }),
      item('Faltar 2 dias para vencer', () => {
        if (!sessao) { avisoDemo('Abra uma conta primeiro.'); return; }
        const c = contas[sessao.usuario]; if (c.super_admin) { avisoDemo('A conta do admin nunca vence.'); return; }
        clearTimeout(timerDemo); c.status = 'ativa'; c.pago_ate = diaBr(2); emitirSync(); avisoDemo('Veja o aviso vermelho no canto de baixo, à direita.');
      }),
      item('Simular 3 outros computadores usando a conta', () => {
        if (!sessao) { avisoDemo('Abra uma conta primeiro.'); return; }
        const c = contas[sessao.usuario]; if (c.super_admin) { avisoDemo('A conta do admin não tem limite. Abra a conta de um cliente.'); return; }
        const outros = ['ESCRITORIO-PC', 'NOTEBOOK-KATIA', 'CAIXA-LOJA'];
        c.aparelhos = c.aparelhos.filter((a) => a.este).map((a) => ({ ...a, em_uso: false }))
          .concat(outros.map((nome, i) => ({ id: 'demo' + i, nome, ultimo_acesso: new Date(Date.now() - (i + 1) * 20e3).toISOString(), este: false, em_uso: true })));
        limiteUsoDemo = true; emitirSync(); avisoDemo('Este é o 4º computador: veja a tela de espera.');
      }),
      item('Fechar o programa em um dos outros', () => {
        if (!sessao) { avisoDemo('Abra uma conta primeiro.'); return; }
        const c = contas[sessao.usuario]; const outro = c.aparelhos.find((a) => !a.este && a.em_uso);
        if (!outro || !limiteUsoDemo) { avisoDemo('Use antes "Simular 3 outros computadores usando a conta".'); return; }
        outro.em_uso = false; c.aparelhos.forEach((a) => { if (a.este) a.em_uso = true; });
        avisoDemo(`"${outro.nome}" fechou o programa. Esta tela libera na próxima sincronização (ou em "Tentar agora").`);
        setTimeout(() => { limiteUsoDemo = false; emitirSync(); }, 3000);
      }),
      item('Próximo login: conta já em 5 computadores', () => { limite5Demo = true; avisoDemo('Saia da conta e entre de novo para ver o aviso.'); }),
      // Teste grátis (dado pelo admin na aba Clientes): a conta fica sem pagamento e só com o teste.
      item('Teste grátis: faltam 5 horas', () => { if (testeDemo(5 * 3600e3)) avisoDemo('Veja o aviso no canto de baixo, à direita.'); }),
      item('Teste grátis: acabar em 10 segundos', () => { if (testeDemo(10e3)) avisoDemo('O teste acaba em 10 s… continue usando o programa.'); }),
      // Validade: põe datas de validade perto de vencer em produtos em estoque (o alerta aparece embaixo, à esquerda).
      item('Validade: produtos vencendo', () => {
        if (!sessao) { avisoDemo('Abra uma conta primeiro.'); return; }
        const est = contaAtual().cortes.filter((c) => !c.excluido && !c.data_saida);
        if (!est.length) { avisoDemo('Registre um produto primeiro.'); return; }
        [-3, 0, 2, 5].forEach((d, i) => { if (est[i]) Object.assign(est[i], { data_validade: diasAtras(-d), alterado_em: agoraIso() }); });
        sync.recebidos = 1; emitirSync(); sync.recebidos = 0;
        avisoDemo('Veja o alerta vermelho no canto de baixo, à esquerda.');
      }),
      item('Recomeçar a demonstração', () => location.reload()),
      estadoDemo);
    botao.addEventListener('click', () => { menu.style.display = menu.style.display === 'none' ? 'block' : 'none'; });
    caixa.append(menu, botao);
    document.body.appendChild(caixa);
    // O alerta de vencimento (canto de baixo, à esquerda) sobe para cima deste botão (ver style.css).
    document.documentElement.classList.add('com-demo');
  }
  if (document.body) montarPainel(); else document.addEventListener('DOMContentLoaded', montarPainel);
})();
