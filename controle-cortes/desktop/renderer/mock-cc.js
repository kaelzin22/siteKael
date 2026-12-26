// Implementação FALSA de window.cc (contrato v4, tudo em memória) para testar a tela no navegador.
// No Electron o preload define window.cc antes deste arquivo, então nada aqui é executado.
//
// Cenários (pela URL ?cenario=... ou pelo hash #cenario-...):
//   novo      → nenhuma conta salva neste computador (tela "Criar conta / Entrar")
//   pagar     → a conta "boaesperanca" está vencida (vai direto para o pagamento)
//   vencendo  → ~20 s depois de abrir uma conta a licença vence (trava ao vivo e mostra o pagamento)
//   admin     → o super admin aparece entre as contas salvas
//   (padrão)  → contas salvas "Lavanderia Boa Esperança" e "Confecções Silva"
//   offline=1 (ou #offline) → simula computador sem internet
// Senhas: boaesperanca / 123456 · silva / 123456 · admin mickael2254 / mickael2254. PIN do perfil Kátia: 135790.
// E-mails da "nuvem" (códigos, Permitir/Bloquear computador, trocar o principal): painel Demonstração → "Caixa de
// entrada de teste". Nada sai daqui: não há e-mail, chave ou senha de verdade neste arquivo.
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
  // Como a nuvem (QA 27, decisão do dono): cada mensalidade paga e o "+1 mês" do admin valem 30 dias exatos.
  const somarMes = (iso) => { const x = new Date(iso + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 30); return x.toISOString().slice(0, 10); };
  // Como o núcleo (lib/corte.js normalizar): sem acento, minúsculas, espaços repetidos contam como um.
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const copia = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
  // Como o preload: {message, codigo, dados} (dados congelado: tentativas_restantes, travado_ate, expira_em...).
  function falha(mensagem, codigo, dados) { const e = new Error(mensagem); e.codigo = codigo; if (dados) e.dados = Object.freeze({ ...dados }); return e; }

  // ---------------- Contas de exemplo ----------------
  function perfil(nome, dias, pin = null) { return { id: uuid(), nome, criado_em: new Date(Date.now() - dias * 86400000).toISOString(), pin, erros: 0, travado_ate: null }; }
  const atras = (ms) => new Date(Date.now() - ms).toISOString();
  const contas = {
    boaesperanca: {
      id: 'c1', nome: 'Lavanderia Boa Esperança', usuario: 'boaesperanca', senha: '123456', super_admin: false,
      email: 'contato@boaesperanca.com.br', email_verificado: true, esteId: 'ap1',
      status: 'ativa', pago_ate: cenario === 'pagar' ? diaBr(-1) : diaBr(18),
      perfis: [perfil('Moacir', 120), perfil('Mikael', 90), perfil('Kátia', 40, '135790')],
      historico: [
        { pago_em: isoEm(diasAtras(12), '10:14:00'), valor_centavos: MENSALIDADE, forma: 'PIX', referencia: 'Mensalidade' },
        { pago_em: isoEm(diasAtras(43), '09:02:00'), valor_centavos: MENSALIDADE, forma: 'PIX', referencia: 'Mensalidade' },
        { pago_em: isoEm(diasAtras(74), '16:40:00'), valor_centavos: MENSALIDADE, forma: 'BOLETO', referencia: 'Mensalidade' },
      ],
      // 3 computadores (este é o principal) e 1 bloqueado.
      aparelhos: [
        { id: 'ap1', nome: 'BALCAO-PC', so: 'Windows 11', principal: true, criado_em: atras(120 * 86400e3), ultimo_acesso: agoraIso(), em_uso: true },
        { id: 'ap2', nome: 'NOTEBOOK-KATIA', so: 'Windows 10', principal: false, criado_em: atras(40 * 86400e3), ultimo_acesso: atras(3 * 86400e3), em_uso: false },
        { id: 'ap4', nome: 'CAIXA-LOJA', so: 'Windows 11', principal: false, criado_em: atras(20 * 86400e3), ultimo_acesso: atras(2 * 3600e3), em_uso: false },
      ],
      bloqueados: [{ id: 'bl1', nome: 'PC-DESCONHECIDO', so: 'Windows 10', bloqueado_em: atras(6 * 86400e3) }],
      cortes: [], observacao: '', criado_em: isoEm(diasAtras(120), '08:00:00'), ultimo_acesso: agoraIso(),
    },
    silva: {
      id: 'c2', nome: 'Confecções Silva', usuario: 'silva', senha: '123456', super_admin: false,
      email: 'silva@confeccoessilva.com.br', email_verificado: true, esteId: 'ap3', bloqueados: [],
      status: 'ativa', pago_ate: diaBr(4), perfis: [perfil('Ronaldo', 30)],
      historico: [{ pago_em: isoEm(diasAtras(26), '11:20:00'), valor_centavos: MENSALIDADE, forma: 'PIX', referencia: 'Mensalidade' }],
      aparelhos: [{ id: 'ap3', nome: 'ESCRITORIO-SILVA', so: 'Windows 10', principal: true, criado_em: atras(30 * 86400e3), ultimo_acesso: agoraIso() }],
      cortes: [], observacao: '', criado_em: isoEm(diasAtras(30), '08:00:00'), ultimo_acesso: new Date(Date.now() - 5 * 3600e3).toISOString(),
    },
    mickael2254: {
      id: 'cadm', nome: 'Administração', usuario: 'mickael2254', senha: 'mickael2254', super_admin: true,
      email: 'admin@bnestoque.com.br', email_verificado: true, esteId: 'ap9', bloqueados: [],
      status: 'ativa', pago_ate: null, perfis: [perfil('Administrador', 200)], historico: [],
      aparelhos: [{ id: 'ap9', nome: 'MICKAEL-DESKTOP', so: 'Windows 11', principal: true, criado_em: atras(200 * 86400e3), ultimo_acesso: agoraIso() }],
      cortes: [], observacao: '', criado_em: isoEm(diasAtras(200), '08:00:00'), ultimo_acesso: agoraIso(),
    },
  };
  let salvas = [];
  if (cenario === 'padrao' || cenario === 'vencendo' || cenario === 'pagar') salvas = ['boaesperanca', 'silva'];
  if (cenario === 'admin') salvas = ['mickael2254', 'boaesperanca', 'silva'];
  const manter = {}; // usuario → "Manter conectado" ligado neste computador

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
    // Pagou, usou e pediu estorno (QA 24): a nuvem tirou o mês na hora — aparece "Estornado".
    { conta_id: 'c8', nome: 'Confecção Bom Fio', usuario: 'bomfio', perfis: ['Rita'], status: 'pendente', pago_ate: null, estornado: true, aparelhos: 1, cortes: 40, ultimo_pagamento: null, criado_em: isoEm(diasAtras(12), '11:00:00'), ultimo_acesso: new Date(Date.now() - 3 * 3600e3).toISOString(), observacao: 'Pix estornado pelo banco.' },
    { conta_id: 'c6', nome: 'Costura Patrícia', usuario: 'patricia', perfis: ['Patrícia'], status: 'cancelada', pago_ate: diaBr(-41), aparelhos: 0, cortes: 95, ultimo_pagamento: isoEm(diasAtras(71), '08:10:00'), criado_em: isoEm(diasAtras(400), '10:00:00'), ultimo_acesso: new Date(Date.now() - 45 * 86400e3).toISOString(), observacao: 'Cancelou em outubro.' },
  ];

  // ---------------- Sessão, licença e eventos ----------------
  let sessao = null; // { usuario, perfilId }
  const ultimoPerfil = {}; // usuario → id do último perfil escolhido neste computador
  const tentativasAdmin = []; // horários das senhas erradas do admin (5 em 15 min → MUITAS_TENTATIVAS)
  let cobranca = null; // { ..., usuario }
  let timerVencer = null, timerAprovar = null, jaVenceu = false;
  let ultimoBackup = new Date(Date.now() - 12 * 60e3).toISOString();
  // Alterações que não subiram quando a conta fechou (como o dados.json guarda): "Remover deste computador" avisa (QA 26).
  // Por conta, como no programa (QA 27: a contagem era uma só para o computador e a outra conta, aberta e fechada sem
  // mexer, "herdava" as alterações da primeira). Sem internet cada conta salva começa com as 2 da demonstração.
  const pendentesGuardados = {};
  if (!online) salvas.forEach((u) => { pendentesGuardados[u] = 2; });
  const guardarPendentes = () => { if (sessao) pendentesGuardados[sessao.usuario] = sync.pendentes; };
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
  // Estorno/contestação tirou o acesso (QA 24; `c.estornado` marcado na conta, limpo quando um pagamento cai).
  const estornado = (c) => !c.super_admin && !ativa(c) && c.status !== 'cancelada' && !!c.estornado;
  const testeAcabou = (c) => !c.super_admin && !ativa(c) && !estornado(c) && c.status !== 'cancelada' && testeMs(c) != null && testeMs(c) <= Date.now()
    && (!c.pago_ate || fimDiaBr(c.pago_ate) < testeMs(c));
  const camposTeste = (c) => ({ teste_ate: c.super_admin ? null : c.teste_ate || null, em_teste: emTeste(c), teste_acabou: testeAcabou(c), estornado: estornado(c) });
  const MSG_TESTE_ACABOU = 'Seu teste grátis acabou. Agora assine para continuar usando.';
  const MSG_ESTORNADO = 'Pagamento estornado. Para continuar usando, faça um novo pagamento.';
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
    return { ...sync, erro: limiteUsoDemo ? 'LIMITE_EM_USO' : sync.erro, licencaValida: c ? ativa(c) : false, precisaPagar: c ? !ativa(c) : false, limiteEmUso: limiteUsoDemo, perfilAtual: p ? { id: p.id, nome: p.nome } : null, conta: c ? contaPublica(c) : null, perfis: c ? c.perfis.map(perfilPublico) : [], aparelho: c ? aparelhoEste(c) : null };
  }
  function emitirSync() { if (sessao) emitir('sync', estadoSync()); }

  function contaAtual() { if (!sessao) throw falha('Abra a conta novamente.', 'NAO_AUTENTICADO'); return contas[sessao.usuario]; }
  function perfilAtual() { const c = contaAtual(); return c.perfis.find((p) => p.id === sessao.perfilId) || null; }
  function exigirLicenca() { const c = contaAtual(); if (!ativa(c)) throw falha(estornado(c) ? MSG_ESTORNADO : testeAcabou(c) ? MSG_TESTE_ACABOU : 'Sua assinatura venceu. Faça o pagamento para continuar.', 'ASSINATURA_INATIVA'); }
  function exigirPerfil() { exigirLicenca(); const p = perfilAtual(); if (!p) throw falha('Escolha um perfil para continuar.', 'PERFIL_NAO_ESCOLHIDO'); return p; }
  function contaPublica(c) {
    return { id: c.id, nome: c.nome, usuario: c.usuario, status: statusEfetivo(c), pago_ate: c.pago_ate, dias_restantes: diasRestantes(c), licenca_ativa: ativa(c), super_admin: c.super_admin, ...camposTeste(c),
      email_mascarado: mascarar(c.email), email_verificado: !!c.email && c.email_verificado === true };
  }
  /** Prova para mexer num perfil com PIN (renomear/excluir): PIN atual (conta na trava de 5) ou senha da conta. */
  function provaDoPerfil(c, p, prova, oque) {
    if (!p.pin) return;
    const { pin_atual, senha } = prova || {};
    if (p.travado_ate && Date.parse(p.travado_ate) > Date.now() && !senha) throw falha('Perfil travado por 15 minutos depois de 5 PINs errados.', 'PERFIL_TRAVADO', { travado_ate: p.travado_ate });
    if (senha) { if (senha !== c.senha) throw falha('A senha da conta está incorreta.', 'SENHA_INCORRETA'); return; }
    if (pin_atual == null || pin_atual === '') throw falha(`Para ${oque}, digite o PIN atual ou a senha da conta.`, 'PIN_NECESSARIO');
    if (String(pin_atual) !== p.pin) {
      p.erros += 1;
      if (p.erros >= 5) { p.erros = 0; p.travado_ate = new Date(Date.now() + 15 * MIN).toISOString(); throw falha('Perfil travado por 15 minutos depois de 5 PINs errados.', 'PERFIL_TRAVADO', { travado_ate: p.travado_ate }); }
      throw falha('O PIN atual está incorreto.', 'PIN_INCORRETO', { tentativas_restantes: 5 - p.erros });
    }
    p.erros = 0; p.travado_ate = null;
  }
  // O PIN nunca vai para a tela: só se o perfil tem PIN.
  const perfilPublico = (x) => ({ id: x.id, nome: x.nome, criado_em: x.criado_em, tem_pin: !!x.pin });
  const ehEste = (c, a) => !!a && a.id === c.esteId;
  function aparelhoEste(c) { const a = c.aparelhos.find((x) => ehEste(c, x)); return a ? { id: a.id, nome: a.nome, principal: !!a.principal } : null; }
  const ehPrincipal = (c) => { const a = aparelhoEste(c); return !!(a && a.principal); };
  function exigirPrincipal(c) { if (!ehPrincipal(c)) throw falha('Só o computador principal da conta pode fazer isso.', 'SO_PRINCIPAL'); }
  function exigirInternet(msg) { if (!sync.online) throw falha(msg || 'Sem internet. Conecte-se e tente de novo.', 'SEM_INTERNET'); }
  // A nuvem fechou a sessão (computador bloqueado/removido, senha trocada): a tela volta ao início com o aviso.
  function encerrar(erro, mensagem) {
    if (!sessao) return;
    const st = estadoSync();
    guardarPendentes();
    sessao = null; clearTimeout(timerVencer); clearTimeout(timerTeste);
    emitir('sync', { ...st, erro, mensagem, sessaoEncerrada: true, licencaValida: false, precisaPagar: false, perfilAtual: null });
  }
  function estadoLogin() {
    const c = contaAtual(); const p = perfilAtual();
    return {
      conta: contaPublica(c),
      perfis: c.perfis.map(perfilPublico),
      aparelho: aparelhoEste(c), manterConectado: !!manter[c.usuario],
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
    c.pago_ate = somarMes(base); c.status = 'ativa'; c.estornado = false;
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


  // ---------------- v4: e-mail da empresa, autorização de computador, PIN (como a nuvem, tudo em memória) ----------------
  const MIN = 60e3;
  // Opções do painel Demonstração.
  const DEMO = { computadorNovo: false, semInternetAbrir: false, contaSemEmail: false, dadosDanificados: false };
  // Atualização do programa (QA 31): só pelo painel Demonstração.
  const atualDemo = { estado: 'atualizado', versaoNova: null, progresso: 0, mensagem: null, falhar: false, timer: null };
  const BLOQUEIA_ATUALIZACAO = ['disponivel', 'baixando', 'erro_download', 'instalando', 'erro_instalacao'];
  const estadoAtualizacao = () => ({
    ativo: true, estado: atualDemo.estado, versaoAtual: '2.0.0', versaoNova: atualDemo.versaoNova, progresso: atualDemo.progresso,
    mensagem: atualDemo.mensagem, bloqueia: BLOQUEIA_ATUALIZACAO.includes(atualDemo.estado), primeiraVerificacao: false,
  });
  // QA 29 (como o store.listarContas): conta com o arquivo danificado neste computador continua na tela inicial, sem o
  // nome (o arquivo não abre), sem "Manter conectado" e com o aviso "Entre para recuperar".
  const danificadas = {};
  const caixaEntrada = []; // e-mails que a "nuvem" mandou (mais novo primeiro): {id, para, assunto, texto, quando, botoes}
  let aoMudarCaixa = () => {};
  const mascarar = (email) => { const [u, d] = String(email || '').split('@'); return u && d ? u[0] + '***@' + d : null; };
  const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function validarEmail(email) {
    email = String(email || '').trim().toLowerCase();
    if (!RE_EMAIL.test(email) || email.length > 254) throw falha('E-mail inválido. Confira e digite de novo.', 'EMAIL_INVALIDO');
    return email;
  }
  // botoes: [{texto, acao: () => texto do resultado}] — como os links Permitir/Bloquear/Confirmar (uso único).
  function mandarEmail(para, assunto, texto, botoes) {
    caixaEntrada.unshift({ id: uuid(), para, assunto, texto, quando: agoraIso(), botoes: botoes || [], lido: false });
    aoMudarCaixa();
  }
  // Código de 6 números: 15 min, 5 tentativas (como a nuvem).
  function novoCodigo(para) {
    const c = { codigo: String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), expira: Date.now() + 15 * MIN, tentativas: 5, para };
    mandarEmail(para, 'Seu código do BN ESTOQUE: ' + c.codigo, `Código: ${c.codigo}\nVale por 15 minutos. Se não foi você, ignore este e-mail.`);
    return c;
  }
  const respCodigo = (c) => ({ email_mascarado: mascarar(c.para), expira_em: new Date(c.expira).toISOString() });
  function conferirCodigo(c, codigo) {
    if (!/^\d{6}$/.test(String(codigo || ''))) throw falha('Digite os 6 números do código.', 'DADOS_INVALIDOS');
    if (!c || c.usado) throw falha('Código incorreto ou vencido. Peça um código novo.', 'CODIGO_INCORRETO');
    if (Date.now() > c.expira) throw falha('O código venceu. Peça um código novo.', 'CODIGO_EXPIRADO');
    if (c.tentativas <= 0) throw falha('Muitas tentativas. Peça um código novo.', 'MUITAS_TENTATIVAS');
    if (c.codigo !== String(codigo)) { c.tentativas -= 1; throw falha('Código incorreto ou vencido.', 'CODIGO_INCORRETO', { tentativas_restantes: c.tentativas }); }
    c.usado = true;
  }
  // O que está esperando antes de a conta abrir (como o núcleo): cadastro, e-mail de conta antiga ou aprovação.
  let pendente = null;
  function exigirPendente(tipo) { if (!pendente || pendente.tipo !== tipo) throw falha('Esse pedido acabou. Comece de novo.', 'SEM_PENDENCIA'); return pendente; }
  const codigosSenha = {}; // usuario → código "esqueci minha senha"
  const codigosPin = {}; // id do perfil → código "esqueci meu PIN"

  function abrirSessao(usuario, manterConectado) {
    const c = contas[usuario];
    sessao = { usuario, perfilId: null }; lembrar(usuario);
    // A fila é da conta aberta: com internet o que estava nela sobe; sem internet (cenário "offline", a internet cai
    // logo depois de abrir) continua a da própria conta.
    sync.pendentes = sync.online ? 0 : (pendentesGuardados[usuario] || 0);
    delete pendentesGuardados[usuario];
    manter[usuario] = !!manterConectado;
    c.ultimo_acesso = agoraIso();
    const a = c.aparelhos.find((x) => ehEste(c, x)); if (a) { a.ultimo_acesso = agoraIso(); a.em_uso = true; }
    aoAbrirConta();
    // QA 27 (como o núcleo): o arquivo da conta neste computador estava estragado — cópia guardada, dados da nuvem.
    if (DEMO.dadosDanificados || danificadas[usuario]) { DEMO.dadosDanificados = false; delete danificadas[usuario]; return { ...estadoLogin(), dadosRecuperados: true }; }
    return estadoLogin();
  }
  // Computador novo: e-mail com Permitir/Bloquear (30 min, uso único; reenviar mata o link anterior).
  let ultimoPedido = null;
  function pedirAprovacao(c, manterConectado) {
    const p = { tipo: 'aprovacao', usuario: c.usuario, manter: !!manterConectado, situacao: 'pendente', expira: Date.now() + 30 * MIN, token: null, timer: null };
    if (ultimoPedido) ultimoPedido.cancelado = false; // o link do pedido anterior (cancelado) deixa de valer
    pendente = p; ultimoPedido = p;
    enviarLinkAprovacao(p);
    p.timer = setInterval(() => consultarAprovacao(p), 3000); // como o núcleo: consulta a cada 3 s
    return p;
  }
  // Como a nuvem: "Cancelar" no programa só para de esperar aqui — o pedido continua valendo na nuvem até vencer. O dono
  // ainda pode clicar em "Permitir" (o computador entra direto na próxima vez, sem outro e-mail) ou "Bloquear".
  // Entrar de novo faz um pedido novo: o link do anterior deixa de valer.
  function enviarLinkAprovacao(p) {
    const c = contas[p.usuario];
    const token = uuid(); p.token = token;
    const vale = () => (pendente === p || p.cancelado) && p.token === token && p.situacao === 'pendente' && Date.now() < p.expira;
    mandarEmail(c.email, 'Um computador novo quer entrar na conta ' + c.usuario,
      'Computador: ESTE-COMPUTADOR (Windows 11).\nSe foi você, clique em "Permitir". Se não foi, clique em "Bloquear" e troque a senha.',
      [{ texto: 'Permitir', acao: () => { if (!vale()) return 'Este link não vale mais.'; p.situacao = 'aprovado'; if (pendente !== p) aprovarEste(c); return 'Computador permitido. Pode voltar ao programa.'; } },
        { texto: 'Bloquear', perigo: true, acao: () => { if (!vale()) return 'Este link não vale mais.'; p.situacao = 'bloqueado'; if (pendente !== p) bloquearEste(c); return 'Computador bloqueado.'; } }]);
  }
  // Computador aprovado: entra na lista da conta (o primeiro aprovado sem principal na conta vira o principal).
  function aprovarEste(c) {
    if (c.aparelhos.some((a) => ehEste(c, a))) return;
    c.esteId = c.esteId && !c.aparelhos.some((x) => x.id === c.esteId) ? c.esteId : 'ap-' + uuid().slice(0, 6);
    c.aparelhos.push({ id: c.esteId, nome: 'ESTE-COMPUTADOR', so: 'Windows 11', principal: !c.aparelhos.some((x) => x.principal), criado_em: agoraIso(), ultimo_acesso: agoraIso(), em_uso: true });
  }
  function bloquearEste(c) {
    c.bloqueados.unshift({ id: c.esteId || 'bl-' + uuid().slice(0, 6), nome: 'ESTE-COMPUTADOR', so: 'Windows 11', bloqueado_em: agoraIso() });
    if (!c.esteId) c.esteId = c.bloqueados[0].id;
  }
  function consultarAprovacao(p) {
    if (pendente !== p) { clearInterval(p.timer); return { situacao: 'nenhuma' }; }
    const c = contas[p.usuario];
    const fim = (r) => { clearInterval(p.timer); pendente = null; emitir('aprovacao', r); return r; };
    if (p.situacao === 'pendente' && Date.now() >= p.expira) p.situacao = 'expirado';
    if (p.situacao === 'aprovado') {
      aprovarEste(c);
      return fim({ situacao: 'aprovado', estado: abrirSessao(p.usuario, p.manter) });
    }
    if (p.situacao === 'bloqueado') {
      bloquearEste(c);
      return fim({ situacao: 'bloqueado' });
    }
    if (p.situacao === 'expirado') return fim({ situacao: 'expirado' });
    return { situacao: 'pendente', expira_em: new Date(p.expira).toISOString() };
  }
  const estaBloqueado = (c) => c.bloqueados.some((b) => b.id === c.esteId);
  const aprovadoAqui = (c) => c.aparelhos.some((a) => ehEste(c, a));

  const cc = {
    _mock: true,
    // ---------- Antes de abrir a conta ----------
    async contasSalvas() {
      await latencia();
      return salvas.filter((u) => contas[u]).map((u) => (danificadas[u]
        ? { usuario: u, nome: u, manterConectado: false, pendentes: 0, danificado: true }
        : { usuario: u, nome: contas[u].nome, manterConectado: !!manter[u], pendentes: pendentesGuardados[u] || 0 }));
    },
    // Criar conta: os dados ficam esperando o código que vai para o e-mail (a conta só nasce depois do código).
    async registrar({ nome, usuario, senha, email, manterConectado } = {}) {
      await espera(450);
      if (!sync.online) throw falha('Sem internet. Para criar a conta é preciso estar conectado.', 'SEM_INTERNET');
      nome = String(nome || '').trim(); usuario = String(usuario || '').trim();
      if (!nome) throw falha('Informe o nome da conta.', 'DADOS_INVALIDOS');
      if (nome.length > 80) throw falha('O nome da conta pode ter no máximo 80 caracteres.', 'DADOS_INVALIDOS');
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(usuario)) throw falha('Usuário deve ter 3 a 40 caracteres: letras, números, ponto, hífen ou _.', 'DADOS_INVALIDOS');
      if (String(senha || '').length < 6) throw falha('A senha deve ter pelo menos 6 caracteres.', 'DADOS_INVALIDOS');
      email = validarEmail(email);
      if (Object.keys(contas).some((u) => u.toLowerCase() === usuario.toLowerCase())) throw falha('Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE');
      pendente = { tipo: 'cadastro', dados: { nome, usuario, senha, email }, manter: !!manterConectado, cod: novoCodigo(email) };
      return { etapa: 'CODIGO_EMAIL', ...respCodigo(pendente.cod) };
    },
    async reenviarCodigoCadastro() {
      await latencia(); const p = exigirPendente('cadastro');
      p.cod = novoCodigo(p.dados.email); return respCodigo(p.cod);
    },
    async confirmarCadastro({ codigo } = {}) {
      await espera(300); const p = exigirPendente('cadastro');
      conferirCodigo(p.cod, codigo);
      const { nome, usuario, senha, email } = p.dados;
      if (contas[usuario]) { pendente = null; throw falha('Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE'); }
      const esteId = 'ap-' + uuid().slice(0, 6);
      contas[usuario] = {
        id: 'c' + uuid().slice(0, 6), nome, usuario, senha, email, email_verificado: true, esteId, super_admin: false, status: 'pendente', pago_ate: null,
        perfis: [], historico: [], cortes: [], observacao: '', criado_em: agoraIso(), ultimo_acesso: agoraIso(), bloqueados: [],
        aparelhos: [{ id: esteId, nome: 'ESTE-COMPUTADOR', so: 'Windows 11', principal: true, criado_em: agoraIso(), ultimo_acesso: agoraIso(), em_uso: true }],
      };
      pendente = null;
      return abrirSessao(usuario, p.manter);
    },
    async entrar({ usuario, senha, manterConectado } = {}) {
      await espera(320);
      if (pendente && pendente.timer) clearInterval(pendente.timer);
      pendente = null;
      usuario = String(usuario || '').trim();
      const chave = Object.keys(contas).find((u) => u.toLowerCase() === usuario.toLowerCase());
      // Abrir a conta sempre passa pela nuvem. (No cenário "offline" a internet cai logo DEPOIS de abrir.)
      if (DEMO.semInternetAbrir) throw falha('Sem internet. Para abrir a conta é preciso estar conectado.', 'SEM_INTERNET');
      if (!sync.online && !salvas.includes(chave)) throw falha('Sem internet. Para abrir a conta é preciso estar conectado.', 'SEM_INTERNET');
      const c = chave && contas[chave];
      if (!c || c.senha !== senha) throw falha('Usuário ou senha incorretos.', 'SENHA_INCORRETA');
      if (estaBloqueado(c)) throw falha('Este computador foi bloqueado pelo computador principal da conta.', 'APARELHO_BLOQUEADO');
      if (DEMO.contaSemEmail) { DEMO.contaSemEmail = false; c.email = null; c.email_verificado = false; }
      if (!c.email || !c.email_verificado) {
        pendente = { tipo: 'email', usuario: chave, manter: !!manterConectado, cod: null };
        throw falha('Esta conta ainda não tem e-mail. Informe o e-mail da empresa para continuar.', 'EMAIL_PENDENTE', { expira_em: new Date(Date.now() + 30 * MIN).toISOString() });
      }
      if (limite5Demo) { limite5Demo = false; throw falha('Esta conta já está em 5 computadores. Remova um deles em Configurações → Computadores, em um dos outros computadores.', 'LIMITE_APARELHOS'); }
      if (DEMO.computadorNovo || !aprovadoAqui(c)) {
        // Outro computador (o anterior continua na lista da conta com o nome dele).
        if (DEMO.computadorNovo) { DEMO.computadorNovo = false; c.esteId = 'ap-' + uuid().slice(0, 6); manter[chave] = false; }
        const p = pedirAprovacao(c, manterConectado);
        throw falha('Este computador precisa ser autorizado pelo e-mail da conta.', 'APARELHO_AGUARDANDO', { email_mascarado: mascarar(c.email), expira_em: new Date(p.expira).toISOString(), email_enviado: true });
      }
      return abrirSessao(chave, manterConectado);
    },
    // Círculo de conta com "Manter conectado": abre sem senha (precisa de internet).
    async entrarAutomatico({ usuario } = {}) {
      await espera(320);
      if (pendente && pendente.timer) clearInterval(pendente.timer);
      pendente = null;
      const c = contas[usuario];
      if (!c || !manter[usuario]) throw falha('Digite a senha da conta.', 'PRECISA_SENHA');
      if (DEMO.semInternetAbrir) throw falha('Sem internet. Para abrir a conta é preciso estar conectado.', 'SEM_INTERNET');
      if (estaBloqueado(c)) { manter[usuario] = false; throw falha('Este computador foi bloqueado pelo computador principal da conta.', 'APARELHO_BLOQUEADO'); }
      if (!aprovadoAqui(c)) { manter[usuario] = false; throw falha('Entre de novo com a senha da conta.', 'PRECISA_SENHA'); }
      return abrirSessao(usuario, true);
    },
    async desligarManterConectado({ usuario } = {}) {
      await latencia();
      if (!contas[usuario] || !salvas.includes(usuario)) throw falha('Conta não encontrada neste computador.', 'NAO_ENCONTRADO');
      manter[usuario] = false; return { ok: true };
    },
    email: {
      async informarPendente({ email } = {}) {
        await latencia(); const p = exigirPendente('email');
        exigirInternet('Sem internet. Conecte-se para receber o código.');
        p.email = validarEmail(email); p.cod = novoCodigo(p.email);
        return respCodigo(p.cod);
      },
      async confirmarPendente({ codigo } = {}) {
        await espera(300); const p = exigirPendente('email');
        if (!p.cod) throw falha('Informe o e-mail primeiro.', 'SEM_PENDENCIA');
        conferirCodigo(p.cod, codigo);
        const c = contas[p.usuario];
        c.email = p.email; c.email_verificado = true; pendente = null;
        if (!c.aparelhos.some((a) => a.principal)) { const a = c.aparelhos.find((x) => ehEste(c, x)); if (a) a.principal = true; }
        if (!aprovadoAqui(c)) c.aparelhos.push({ id: c.esteId, nome: 'ESTE-COMPUTADOR', so: 'Windows 11', principal: !c.aparelhos.some((x) => x.principal), criado_em: agoraIso(), ultimo_acesso: agoraIso() });
        return abrirSessao(p.usuario, p.manter);
      },
    },
    aprovacao: {
      async consultar() { await latencia(); return pendente && pendente.tipo === 'aprovacao' ? consultarAprovacao(pendente) : { situacao: 'nenhuma' }; },
      async reenviar() {
        await latencia(); const p = exigirPendente('aprovacao');
        exigirInternet('Sem internet. Conecte-se para reenviar o e-mail.');
        p.expira = Date.now() + 30 * MIN; enviarLinkAprovacao(p);
        return { email_mascarado: mascarar(contas[p.usuario].email), expira_em: new Date(p.expira).toISOString() };
      },
      async cancelar() { if (pendente && pendente.tipo === 'aprovacao') { clearInterval(pendente.timer); pendente.cancelado = true; pendente = null; } return { ok: true }; },
    },
    senha: {
      // Mesma resposta se o usuário não existir (ninguém descobre quais contas existem).
      async esqueci({ usuario } = {}) {
        await espera(300);
        exigirInternet('Sem internet. Conecte-se para receber o código.');
        usuario = String(usuario || '').trim();
        const chave = Object.keys(contas).find((u) => u.toLowerCase() === usuario.toLowerCase());
        const c = chave && contas[chave];
        let resp;
        if (c && c.email && c.email_verificado) { codigosSenha[chave] = novoCodigo(c.email); resp = respCodigo(codigosSenha[chave]); }
        else resp = { email_mascarado: mascarar((usuario || 'conta').toLowerCase() + '@gmail.com'), expira_em: new Date(Date.now() + 15 * MIN).toISOString() };
        return { ok: true, mensagem: 'Se a conta existir, enviamos um código para o e-mail dela.', ...resp };
      },
      // Senha nova: TODOS os computadores saem da conta (inclusive os com "Manter conectado").
      async redefinir({ usuario, codigo, nova } = {}) {
        await espera(300);
        exigirInternet('Sem internet. Conecte-se para trocar a senha.');
        const chave = Object.keys(contas).find((u) => u.toLowerCase() === String(usuario || '').trim().toLowerCase());
        if (String(nova || '').length < 6) throw falha('A nova senha deve ter pelo menos 6 caracteres.', 'DADOS_INVALIDOS');
        conferirCodigo(chave ? codigosSenha[chave] : null, codigo);
        contas[chave].senha = nova; delete codigosSenha[chave];
        manter[chave] = false;
        if (sessao && sessao.usuario === chave) encerrar('SESSAO_EXPIRADA', 'A senha foi trocada. Entre de novo.');
        return { ok: true };
      },
    },
    async removerContaDoComputador({ usuario, senha } = {}) {
      await latencia();
      exigirInternet('Sem internet. Conecte-se para remover a conta deste computador.');
      const c = contas[usuario];
      if (!c || c.senha !== senha) throw falha('Senha incorreta.', 'SENHA_INCORRETA');
      salvas = salvas.filter((u) => u !== usuario); manter[usuario] = false; delete pendentesGuardados[usuario]; delete danificadas[usuario];
      c.aparelhos = c.aparelhos.filter((a) => !ehEste(c, a));
      if (sessao && sessao.usuario === usuario) sessao = null;
      return { ok: true };
    },

    // ---------- Depois de abrir a conta ----------
    async estadoLogin() { await latencia(); return estadoLogin(); },
    // Fechar (tela recarregada/programa fechado): o "Manter conectado" continua. Sair da conta: desliga.
    async fecharConta() { await latencia(); guardarPendentes(); if (sessao) { const a = contaAtual().aparelhos.find((x) => ehEste(contaAtual(), x)); if (a) a.em_uso = false; } sessao = null; clearTimeout(timerVencer); clearTimeout(timerTeste); return { ok: true }; },
    async sairDaConta() { await latencia(); guardarPendentes(); if (sessao) { manter[sessao.usuario] = false; const a = contaAtual().aparelhos.find((x) => ehEste(contaAtual(), x)); if (a) a.em_uso = false; } sessao = null; clearTimeout(timerVencer); clearTimeout(timerTeste); return { ok: true }; },
    perfis: {
      async listar() { await latencia(); return contaAtual().perfis.map(perfilPublico); },
      async criar(nome, pin) {
        await latencia(); exigirLicenca();
        const c = contaAtual(); nome = validarNomePerfil(nome);
        if (pin != null && !/^\d{6}$/.test(String(pin))) throw falha('O PIN precisa ter 6 números.', 'PIN_INVALIDO');
        exigirInternet(); // como o app: criar/renomear/excluir perfil é feito na nuvem
        if (c.perfis.length >= LIMITE_PERFIS) throw falha('Sua conta já tem 3 perfis, que é o limite.', 'LIMITE_PERFIS');
        if (c.perfis.some((p) => norm(p.nome) === norm(nome))) throw falha('Já existe um perfil com esse nome.', 'PERFIL_EXISTE');
        const p = { id: uuid(), nome, criado_em: agoraIso(), pin: pin != null ? String(pin) : null, erros: 0, travado_ate: null }; c.perfis.push(p); return perfilPublico(p);
      },
      // Perfil com PIN: renomear/excluir pedem o PIN atual ou a senha da conta (como a nuvem — QA 20).
      async renomear(id, nome, prova) {
        await latencia(); exigirLicenca();
        const c = contaAtual(); nome = validarNomePerfil(nome);
        exigirInternet();
        const p = c.perfis.find((x) => x.id === id); if (!p) throw falha('Perfil não encontrado.', 'NAO_ENCONTRADO');
        provaDoPerfil(c, p, prova, 'renomear um perfil com PIN');
        if (c.perfis.some((x) => x !== p && norm(x.nome) === norm(nome))) throw falha('Já existe um perfil com esse nome.', 'PERFIL_EXISTE');
        p.nome = nome; return { id: p.id, nome: p.nome };
      },
      async excluir(id, prova) {
        await latencia(); exigirLicenca(); exigirInternet();
        const c = contaAtual();
        const p = c.perfis.find((x) => x.id === id);
        if (!p) throw falha('Perfil não encontrado.', 'NAO_ENCONTRADO');
        provaDoPerfil(c, p, prova, 'excluir um perfil com PIN');
        c.perfis = c.perfis.filter((x) => x.id !== id);
        if (sessao.perfilId === id) sessao.perfilId = null;
        return { ok: true };
      },
      // PIN conferido "na nuvem": 5 errados → travado 15 min. Sem internet só perfis sem PIN.
      async escolher(id, pin) {
        await latencia(); exigirLicenca();
        const p = contaAtual().perfis.find((x) => x.id === id); if (!p) throw falha('Perfil não encontrado.', 'NAO_ENCONTRADO');
        if (p.pin) {
          if (pin == null || pin === '') throw falha('Este perfil pede o PIN.', 'PIN_NECESSARIO');
          if (!/^\d{6}$/.test(String(pin))) throw falha('O PIN precisa ter 6 números.', 'PIN_INVALIDO');
          if (p.travado_ate && Date.parse(p.travado_ate) > Date.now()) throw falha('Perfil travado por 15 minutos depois de 5 PINs errados.', 'PERFIL_TRAVADO', { travado_ate: p.travado_ate });
          if (!sync.online) throw falha('Sem internet. Para usar um perfil com PIN é preciso estar conectado.', 'SEM_INTERNET');
          if (String(pin) !== p.pin) {
            p.erros += 1;
            if (p.erros >= 5) { p.erros = 0; p.travado_ate = new Date(Date.now() + 15 * MIN).toISOString(); throw falha('Perfil travado por 15 minutos depois de 5 PINs errados.', 'PERFIL_TRAVADO', { travado_ate: p.travado_ate }); }
            throw falha('PIN incorreto.', 'PIN_INCORRETO', { tentativas_restantes: 5 - p.erros });
          }
          p.erros = 0; p.travado_ate = null;
        }
        sessao.perfilId = p.id; ultimoPerfil[contaAtual().usuario] = p.id; return estadoLogin();
      },
      // Criar (sem prova), trocar ou remover (PIN atual OU senha da conta).
      async definirPin(id, { pin_novo, pin_atual, senha } = {}) {
        await latencia(); exigirLicenca();
        exigirInternet('Sem internet. Para mudar o PIN é preciso estar conectado.');
        const c = contaAtual();
        const p = c.perfis.find((x) => x.id === id); if (!p) throw falha('Perfil não encontrado.', 'NAO_ENCONTRADO');
        if (pin_novo != null && !/^\d{6}$/.test(String(pin_novo))) throw falha('O PIN precisa ter 6 números.', 'PIN_INVALIDO');
        if (p.pin) {
          if (p.travado_ate && Date.parse(p.travado_ate) > Date.now() && senha == null) throw falha('Perfil travado por 15 minutos depois de 5 PINs errados.', 'PERFIL_TRAVADO', { travado_ate: p.travado_ate });
          if (senha != null) { if (senha !== c.senha) throw falha('A senha da conta está incorreta.', 'SENHA_INCORRETA'); }
          else if (pin_atual != null) {
            if (String(pin_atual) !== p.pin) {
              p.erros += 1;
              if (p.erros >= 5) { p.erros = 0; p.travado_ate = new Date(Date.now() + 15 * MIN).toISOString(); throw falha('Perfil travado por 15 minutos depois de 5 PINs errados.', 'PERFIL_TRAVADO', { travado_ate: p.travado_ate }); }
              throw falha('O PIN atual está incorreto.', 'PIN_INCORRETO', { tentativas_restantes: 5 - p.erros });
            }
          } else throw falha('Para trocar ou tirar o PIN, digite o PIN atual ou a senha da conta.', 'PIN_NECESSARIO'); // como a nuvem (lib/pin.js)
        }
        p.pin = pin_novo != null ? String(pin_novo) : null; p.erros = 0; p.travado_ate = null;
        emitirSync();
        return { ok: true, tem_pin: !!p.pin };
      },
      async esqueciPin(id) {
        await latencia();
        exigirInternet('Sem internet. Conecte-se para receber o código.');
        const c = contaAtual();
        if (!c.perfis.some((x) => x.id === id)) throw falha('Perfil não encontrado.', 'NAO_ENCONTRADO');
        if (!c.email || !c.email_verificado) throw falha('A conta ainda não tem um e-mail confirmado.', 'EMAIL_PENDENTE');
        codigosPin[id] = novoCodigo(c.email); return respCodigo(codigosPin[id]);
      },
      async redefinirPin(id, { codigo, pin_novo } = {}) {
        await latencia();
        exigirInternet('Sem internet. Conecte-se para criar o PIN novo.');
        const p = contaAtual().perfis.find((x) => x.id === id); if (!p) throw falha('Perfil não encontrado.', 'NAO_ENCONTRADO');
        if (!/^\d{6}$/.test(String(pin_novo || ''))) throw falha('O PIN precisa ter 6 números.', 'PIN_INVALIDO');
        conferirCodigo(codigosPin[id], codigo);
        delete codigosPin[id];
        p.pin = String(pin_novo); p.erros = 0; p.travado_ate = null;
        emitirSync();
        return { ok: true, tem_pin: true };
      },
      async atual() { await latencia(); const p = perfilAtual(); return p ? { id: p.id, nome: p.nome } : null; },
    },
    conta: {
      async mudarNome(nome) {
        await latencia(); contaAtual(); exigirInternet(); // como o app: o nome e a senha da conta mudam na nuvem
        nome = String(nome || '').trim();
        if (!nome) throw falha('Informe o nome da conta.', 'DADOS_INVALIDOS');
        if (nome.length > 80) throw falha('O nome da conta pode ter no máximo 80 caracteres.', 'DADOS_INVALIDOS');
        contaAtual().nome = nome; return { nome };
      },
      async mudarSenha({ atual, nova } = {}) {
        await espera(280);
        const c = contaAtual(); exigirInternet();
        if (c.senha !== atual) throw falha('A senha atual está incorreta.', 'SENHA_INCORRETA');
        if (String(nova || '').length < 6) throw falha('A nova senha deve ter pelo menos 6 caracteres.', 'DADOS_INVALIDOS');
        c.senha = nova; return { ok: true };
      },
      // Só no principal: senha + código no e-mail NOVO; o antigo recebe um aviso.
      async mudarEmail({ senha, email } = {}) {
        await espera(250);
        exigirInternet();
        const c = contaAtual(); exigirPrincipal(c);
        email = validarEmail(email);
        if (senha !== c.senha) throw falha('A senha da conta está incorreta.', 'SENHA_INCORRETA');
        c.trocaEmail = { email, cod: novoCodigo(email) };
        return respCodigo(c.trocaEmail.cod);
      },
      async confirmarEmail({ codigo } = {}) {
        await espera(250);
        exigirInternet();
        const c = contaAtual();
        conferirCodigo(c.trocaEmail && c.trocaEmail.cod, codigo);
        const antigo = c.email;
        c.email = c.trocaEmail.email; c.email_verificado = true; c.trocaEmail = null;
        if (antigo) mandarEmail(antigo, 'O e-mail da conta ' + c.usuario + ' foi trocado', `O e-mail da conta agora é ${mascarar(c.email)}. Se não foi você, fale com o suporte.`);
        emitirSync();
        return { conta: contaPublica(c) };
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
        if (c.data_saida) throw falha('Este produto já saiu (baixa em ' + c.data_saida.split('-').reverse().join('/') + ').', 'JA_SAIU'); // como o núcleo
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
        if (limiteUsoDemo && contaAtual().aparelhos.filter((x) => !ehEste(contaAtual(), x) && x.em_uso).length < 3) limiteUsoDemo = false; // abriu vaga
        if (limiteUsoDemo) { emitirSync(); return estadoSync(); }
        sync.pendentes = 0; sync.ultimaSync = agoraIso(); emitirSync(); return estadoSync();
      },
    },
    // Atualização obrigatória (QA 31): na demonstração nunca há versão nova, a não ser pelo painel Demonstração
    // ("Simular atualização disponível"). O "download" é de mentira e no fim o programa "reiniciaria".
    atualizacao: {
      async estado() { await espera(20); return estadoAtualizacao(); },
      async instalar() {
        await latencia();
        const a = atualDemo;
        if (a.estado === 'baixando' || a.estado === 'instalando') return estadoAtualizacao();
        if (!['disponivel', 'erro_download', 'erro_instalacao'].includes(a.estado)) throw falha('Nenhuma atualização para instalar agora.', 'SEM_ATUALIZACAO');
        baixarDemo();
        return estadoAtualizacao();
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
        const c = contaAtual(); exigirInternet(); // como o app: a situação vem da nuvem (a tela mostra o que sabe)
        const cob = cobranca && cobranca.usuario === c.usuario ? cobranca : null;
        return {
          status: statusEfetivo(c), pago_ate: c.pago_ate, dias_restantes: diasRestantes(c), licenca_ativa: ativa(c), ...camposTeste(c),
          valor_centavos: MENSALIDADE, modo_teste: true, historico: copia(c.historico),
          cobranca_atual: cob ? (({ usuario, doc, ...r }) => copia(r))(cob) : null,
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
        // Como a nuvem (QA 27): "Pagar" de novo devolve a MESMA cobrança em aberto (mesma forma e CPF/CNPJ, não vencida).
        if (cobranca && cobranca.usuario === c.usuario && cobranca.forma === forma && cobranca.doc === dig && cobranca.vencimento >= hojeBr()) {
          const { usuario, doc, ...r } = cobranca; return copia(r);
        }
        const base = { cobranca_id: 'pay_' + uuid().slice(0, 8), forma, valor_centavos: MENSALIDADE, vencimento: forma === 'PIX' ? diasFrente(1) : diasFrente(3), modo_teste: true, usuario: c.usuario, doc: dig };
        cobranca = forma === 'PIX'
          ? { ...base, pix_copia_cola: '00020126580014br.gov.bcb.pix0136a1b2c3d4-0000-4000-8000-teste00000000520400005303986540589.905802BR5915CONTROLE CORTES6009SAO PAULO62070503***6304ABCD', pix_qrcode_base64: QR_TESTE }
          : { ...base, boleto_url: 'https://sandbox.asaas.com/b/pdf/teste', linha_digitavel: '23793.38128 60082.677139 66000.063307 9 98760000008990' };
        clearTimeout(timerAprovar);
        const u = c.usuario;
        timerAprovar = setTimeout(() => { if (cobranca && cobranca.usuario === u) { console.info('[mock-cc] pagamento aprovado sozinho'); aprovarPagamento(u); } }, AUTO_APROVAR_MS);
        const { usuario, doc, ...r } = cobranca; return copia(r);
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
    // O principal vê todos e remove/bloqueia/desbloqueia os outros; os outros veem só a si mesmos.
    aparelhos: {
      async listar() {
        await latencia(); exigirInternet();
        const c = contaAtual(); const pr = ehPrincipal(c);
        return c.aparelhos.filter((a) => pr || ehEste(c, a)).map((a) => ({ ...copia(a), este: ehEste(c, a), atual: ehEste(c, a), aprovado: true }));
      },
      async remover(id) {
        await latencia(); exigirInternet();
        const c = contaAtual(); const a = c.aparelhos.find((x) => x.id === id);
        if (a && ehEste(c, a)) {
          // Este computador sai da conta: a conta fecha aqui (a tela inicial aparece pelo evento).
          c.aparelhos = c.aparelhos.filter((x) => x !== a); manter[c.usuario] = false;
          encerrar('APARELHO_REMOVIDO', 'Este computador saiu da conta.');
          return { ok: true, saiu: true };
        }
        exigirPrincipal(c);
        if (!a) throw falha('Computador não encontrado.', 'NAO_ENCONTRADO');
        c.aparelhos = c.aparelhos.filter((x) => x.id !== id); return { ok: true };
      },
      async bloquear(id) {
        await latencia(); exigirInternet();
        const c = contaAtual(); exigirPrincipal(c);
        const a = c.aparelhos.find((x) => x.id === id);
        if (!a) throw falha('Computador não encontrado.', 'NAO_ENCONTRADO');
        if (ehEste(c, a)) throw falha('Este é o computador que você está usando.', 'APARELHO_ATUAL');
        c.aparelhos = c.aparelhos.filter((x) => x !== a);
        c.bloqueados.unshift({ id: a.id, nome: a.nome, so: a.so || '', bloqueado_em: agoraIso() });
        return { ok: true };
      },
      async bloqueados() { await latencia(); exigirInternet(); const c = contaAtual(); exigirPrincipal(c); return copia(c.bloqueados); },
      async desbloquear(id) {
        await latencia(); exigirInternet();
        const c = contaAtual(); exigirPrincipal(c);
        if (!c.bloqueados.some((b) => b.id === id)) throw falha('Computador não encontrado.', 'NAO_ENCONTRADO');
        c.bloqueados = c.bloqueados.filter((b) => b.id !== id); return { ok: true };
      },
      // Tornar este computador o principal: senha + "Confirmar" no e-mail.
      async pedirPrincipal({ senha } = {}) {
        await espera(250); exigirInternet();
        const c = contaAtual();
        if (ehPrincipal(c)) throw falha('Este computador já é o principal.', 'JA_PRINCIPAL');
        if (senha !== c.senha) throw falha('A senha da conta está incorreta.', 'SENHA_INCORRETA');
        const expira = Date.now() + 30 * MIN; const esteId = c.esteId; let usado = false;
        mandarEmail(c.email, 'Trocar o computador principal da conta ' + c.usuario,
          'Pediram para ESTE-COMPUTADOR virar o computador principal. Se foi você, clique em "Confirmar".',
          [{ texto: 'Confirmar', acao: () => {
            if (usado || Date.now() > expira || !c.aparelhos.some((a) => a.id === esteId)) return 'Este link não vale mais.';
            usado = true;
            c.aparelhos.forEach((a) => { a.principal = a.id === esteId; });
            if (sessao && sessao.usuario === c.usuario) emitirSync();
            return 'Pronto: este computador agora é o principal.';
          } }]);
        return { email_mascarado: mascarar(c.email), expira_em: new Date(expira).toISOString() };
      },
    },
    admin: {
      // Só ver: computadores de um cliente.
      async aparelhos(conta_id) {
        await espera(200); contaAtual(); exigirInternet();
        if (!contaAtual().super_admin) throw falha('Acesso restrito.', 'PROIBIDO');
        const real = Object.values(contas).find((c) => c.id === conta_id);
        if (real) return { aparelhos: real.aparelhos.map((a) => copia(a)), bloqueados: copia(real.bloqueados), pedidos_pendentes: pendente && pendente.tipo === 'aprovacao' && pendente.usuario === real.usuario ? 1 : 0 };
        const x = contasFicticias.find((c) => c.conta_id === conta_id);
        if (!x) throw falha('Conta não encontrada.', 'NAO_ENCONTRADO');
        return { aparelhos: Array.from({ length: x.aparelhos }, (_, i) => ({ id: x.conta_id + '-' + i, nome: 'COMPUTADOR-' + (i + 1), so: 'Windows 11', principal: i === 0, em_uso: false, ultimo_acesso: x.ultimo_acesso })), bloqueados: [], pedidos_pendentes: 0 };
      },
      async clientes() {
        await espera(200); contaAtual(); exigirInternet();
        if (!contaAtual().super_admin) throw falha('Acesso restrito.', 'PROIBIDO');
        return [...Object.values(contas).filter((c) => !c.super_admin).map(clienteAdmin), ...contasFicticias.map(clienteAdmin)];
      },
      async acao(conta_id, { acao, senha, pago_ate, observacao, horas } = {}) {
        await espera(300); contaAtual(); exigirInternet();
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
        if (acao === 'mais_um_mes') { x.pago_ate = somarMes(x.pago_ate && x.pago_ate > h ? x.pago_ate : h); x.status = 'ativa'; x.estornado = false; }
        else if (acao === 'bloquear') x.status = 'cancelada';
        else if (acao === 'desbloquear') x.status = statusPelaData();
        else if (acao === 'definir_vencimento') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(pago_ate || '')) throw falha('Data de vencimento inválida.', 'DADOS_INVALIDOS');
          x.pago_ate = pago_ate; x.estornado = false; // como a nuvem (QA 25): o admin decidiu, a marca de estorno sai
          if (x.status !== 'cancelada') x.status = statusPelaData();
        } else if (acao === 'teste_gratis') {
          // Como a nuvem: 24/48/72 h a partir de agora, substitui o anterior; conta bloqueada é recusada.
          if (![24, 48, 72].includes(horas)) throw falha('Escolha 24, 48 ou 72 horas de teste grátis.', 'DADOS_INVALIDOS');
          if (x.status === 'cancelada') throw falha('Esta conta está bloqueada. Desbloqueie a conta antes de dar o teste grátis.', 'CONTA_BLOQUEADA');
          x.teste_ate = new Date(Date.now() + horas * 3600e3).toISOString(); x.estornado = false;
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
  console.info('[mock-cc] window.cc falso (v4) ativo — cenário:', cenario);

  // ---------- Painel "Demonstração" (só existe no navegador, nunca no programa instalado) ----------
  // Permite testar o vencimento ao vivo sem mexer no endereço da página.
  // usuario: a conta que estava aberta quando a contagem começou (fechou ou trocou de conta: não vence outra).
  function vencerAgora(usuario) {
    if (!sessao || (usuario && sessao.usuario !== usuario)) { avisoDemo(usuario ? 'Contagem cancelada: a conta foi fechada.' : 'Abra uma conta primeiro.'); return; }
    const c = contas[sessao.usuario];
    if (c.super_admin) { avisoDemo('A conta do admin nunca vence. Abra a conta de um cliente.'); return; }
    // Também encerra um teste grátis em andamento (QA 23: depois de "Teste grátis: faltam 5 horas" a opção dizia
    // "Assinatura vencida." e o programa continuava liberado pelo teste).
    jaVenceu = true; c.pago_ate = diaBr(-1); c.status = 'atrasada'; c.teste_ate = null;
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
  // Atualização de mentira (o estado tem o mesmo formato do programa: lib/atualizacao.js).
  function mudarAtualizacao(parcial) { Object.assign(atualDemo, parcial); emitir('atualizacao', estadoAtualizacao()); }
  function simularAtualizacao(falhar) {
    if (['baixando', 'instalando'].includes(atualDemo.estado)) { avisoDemo('A atualização de mentira já está em andamento.'); return; }
    clearTimeout(atualDemo.timer);
    atualDemo.falhar = !!falhar;
    mudarAtualizacao({ estado: 'disponivel', versaoNova: '2.0.1', progresso: 0, mensagem: null });
    avisoDemo(falhar ? 'Clique em "Atualizar agora": o download para no meio; depois clique em "Tentar de novo".' : 'Veja a caixa "Atualização disponível" e clique em "Atualizar agora".');
  }
  function baixarDemo() {
    mudarAtualizacao({ estado: 'baixando', progresso: 0, mensagem: null });
    const passo = () => {
      if (atualDemo.estado !== 'baixando') return;
      const p = Math.min(100, atualDemo.progresso + 10);
      if (atualDemo.falhar && p >= 50) {
        atualDemo.falhar = false;
        mudarAtualizacao({ estado: 'erro_download', mensagem: 'Não foi possível baixar a atualização (a internet caiu ou está lenta). Confira a internet e clique em "Tentar de novo".' });
        return;
      }
      if (p < 100) { mudarAtualizacao({ progresso: p }); atualDemo.timer = setTimeout(passo, 250); return; }
      mudarAtualizacao({ estado: 'instalando', progresso: 100, mensagem: `Demonstração: o programa reiniciaria aqui. No programa de verdade ele salva tudo, fecha, instala a versão ${atualDemo.versaoNova} e abre de novo sozinho.` });
      avisoDemo('O programa reiniciaria aqui (na demonstração a caixa some em alguns segundos).');
      atualDemo.timer = setTimeout(() => mudarAtualizacao({ estado: 'atualizado', versaoNova: null, progresso: 0, mensagem: null }), 6000);
    };
    atualDemo.timer = setTimeout(passo, 250);
  }
  const estadoDemo = document.createElement('div');
  function montarPainel() {
    const css = (el, o) => { Object.assign(el.style, o); return el; };
    const caixa = css(document.createElement('div'), { position: 'fixed', left: '14px', bottom: '14px', zIndex: '9999', fontFamily: 'system-ui, sans-serif', fontSize: '13px' });
    const botao = css(document.createElement('button'), { background: '#0b1320', color: '#fff', border: '1px solid #3a4a68', borderRadius: '20px', padding: '7px 14px', cursor: 'pointer', fontWeight: '600', boxShadow: '0 4px 14px rgba(11,19,32,.3)' });
    botao.type = 'button'; botao.textContent = 'Demonstração';
    const menu = css(document.createElement('div'), { display: 'none', marginBottom: '8px', background: '#fff', color: '#0b1320', border: '1px solid #d5dde8', borderRadius: '12px', padding: '10px', width: '300px', maxHeight: 'calc(100vh - 80px)', overflowY: 'auto', boxShadow: '0 10px 30px rgba(11,19,32,.2)' });
    menu.className = 'demo-menu';
    const titulo = document.createElement('strong'); titulo.textContent = 'Testes da demonstração';
    const item = (texto, fn) => {
      const b = css(document.createElement('button'), { display: 'block', width: '100%', textAlign: 'left', marginTop: '6px', padding: '8px 10px', border: '1px solid #d5dde8', borderRadius: '8px', background: '#eef2f7', cursor: 'pointer', font: 'inherit', color: '#0b1320' });
      b.type = 'button'; b.textContent = texto; b.addEventListener('click', fn); return b;
    };
    // Opção liga/desliga: o texto mostra o estado.
    const alternar = (texto, chave, aoMudar) => {
      const b = item('', () => { DEMO[chave] = !DEMO[chave]; mostrar(); if (aoMudar) aoMudar(DEMO[chave]); });
      const mostrar = () => { b.textContent = `${texto}: ${DEMO[chave] ? 'LIGADO' : 'desligado'}`; b.setAttribute('aria-pressed', String(!!DEMO[chave])); };
      mostrar(); return b;
    };
    const subtitulo = (t) => { const x = css(document.createElement('div'), { marginTop: '12px', fontWeight: '700', fontSize: '12px', textTransform: 'uppercase', letterSpacing: '.04em', color: '#5b6b85' }); x.textContent = t; return x; };

    // "Caixa de entrada de teste": os e-mails que a nuvem mandou (código, Permitir/Bloquear, Confirmar).
    const caixa1 = css(document.createElement('div'), { marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '6px' });
    caixa1.className = 'demo-caixa';
    function contarNovos() {
      const novos = caixaEntrada.filter((e) => !e.lido).length;
      botao.textContent = novos ? `Demonstração · ${novos} e-mail${novos > 1 ? 's' : ''} novo${novos > 1 ? 's' : ''}` : 'Demonstração';
    }
    function desenharCaixaEntrada() {
      caixa1.replaceChildren();
      contarNovos();
      if (!caixaEntrada.length) { const v = css(document.createElement('div'), { color: '#5b6b85', fontSize: '12px' }); v.textContent = 'Nenhum e-mail ainda. Os códigos e os pedidos de autorização aparecem aqui.'; caixa1.append(v); return; }
      caixaEntrada.slice(0, 8).forEach((e) => {
        const card = css(document.createElement('div'), { border: '1px solid #d5dde8', borderRadius: '8px', padding: '8px 10px', background: e.lido ? '#fff' : '#f4f8fd' });
        card.className = 'demo-email';
        const de = css(document.createElement('div'), { fontSize: '11.5px', color: '#5b6b85' });
        de.textContent = `Para ${e.para} · ${new Date(e.quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
        const as = css(document.createElement('div'), { fontWeight: '700', marginTop: '2px', overflowWrap: 'anywhere' }); as.textContent = e.assunto; as.className = 'demo-email-assunto';
        const tx = css(document.createElement('div'), { fontSize: '12px', whiteSpace: 'pre-line', marginTop: '2px', color: '#26334a' }); tx.textContent = e.texto;
        card.append(de, as, tx);
        if (e.botoes.length) {
          const linha = css(document.createElement('div'), { display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap' });
          e.botoes.forEach((bt) => {
            const b = css(document.createElement('button'), { padding: '5px 10px', borderRadius: '6px', border: '1px solid ' + (bt.perigo ? '#c8312b' : '#0b1320'), background: bt.perigo ? '#fff' : '#0b1320', color: bt.perigo ? '#c8312b' : '#fff', cursor: 'pointer', font: 'inherit', fontWeight: '600' });
            b.type = 'button'; b.textContent = bt.texto; b.className = 'demo-link';
            b.addEventListener('click', () => { e.lido = true; const r = bt.acao(); avisoDemo(r); desenharCaixaEntrada(); });
            linha.append(b);
          });
          card.append(linha);
        }
        // Passou o mouse: marca como lido sem redesenhar a caixa (redesenhar trocava o "Permitir" debaixo do mouse e o
        // clique feito naquele instante se perdia).
        card.addEventListener('mouseenter', () => { if (!e.lido) { e.lido = true; setTimeout(() => { card.style.background = '#fff'; contarNovos(); }, 1500); } });
        caixa1.append(card);
      });
    }
    aoMudarCaixa = desenharCaixaEntrada;
    css(estadoDemo, { marginTop: '8px', color: '#5b6b85', fontSize: '12px', minHeight: '16px' });
    menu.append(titulo,
      subtitulo('Caixa de entrada de teste'), caixa1,
      subtitulo('Segurança'),
      alternar('Próximo login: computador novo (precisa de autorização)', 'computadorNovo', (l) => avisoDemo(l ? 'Saia da conta e entre de novo: o e-mail com "Permitir" chega na caixa de entrada acima.' : '')),
      item('Este computador não é o principal', () => {
        const c = sessao ? contas[sessao.usuario] : contas.boaesperanca;
        const este = c.aparelhos.find((a) => ehEste(c, a));
        if (!este) { avisoDemo('Este computador não está nesta conta.'); return; }
        if (!este.principal) { c.aparelhos.forEach((a) => { a.principal = a === este; }); avisoDemo('Este computador voltou a ser o principal.'); }
        else {
          let outro = c.aparelhos.find((a) => !ehEste(c, a));
          if (!outro) { outro = { id: 'ap-' + uuid().slice(0, 6), nome: 'ESCRITORIO-PC', so: 'Windows 11', criado_em: agoraIso(), ultimo_acesso: agoraIso(), em_uso: false }; c.aparelhos.push(outro); }
          c.aparelhos.forEach((a) => { a.principal = a === outro; });
          avisoDemo(`Agora "${outro.nome}" é o principal. Veja Configurações → Computadores.`);
        }
        emitirSync();
      }),
      alternar('Sem internet ao abrir', 'semInternetAbrir', (l) => avisoDemo(l ? 'Tente abrir uma conta (com ou sem "Manter conectado").' : '')),
      item('Próximo login: conta antiga sem e-mail', () => { DEMO.contaSemEmail = true; avisoDemo('Saia da conta e entre de novo: o programa vai pedir o e-mail da empresa.'); }),
      item('Próximo login: dados deste computador danificados', () => {
        DEMO.dadosDanificados = true;
        if (sessao) { danificadas[sessao.usuario] = true; manter[sessao.usuario] = false; }
        avisoDemo('Saia da conta: na tela inicial ela aparece com "Entre para recuperar". Entre com a senha: aparece o aviso de dados recuperados.');
      }),
      item('Outro computador bloqueou este', () => {
        if (!sessao) { avisoDemo('Abra uma conta primeiro.'); return; }
        const c = contas[sessao.usuario]; const este = c.aparelhos.find((a) => ehEste(c, a));
        if (este) { c.aparelhos = c.aparelhos.filter((a) => a !== este); c.bloqueados.unshift({ id: este.id, nome: este.nome, so: este.so || '', bloqueado_em: agoraIso() }); if (este.principal && c.aparelhos[0]) c.aparelhos[0].principal = true; }
        manter[c.usuario] = false;
        encerrar('APARELHO_BLOQUEADO', 'Este computador foi bloqueado pelo computador principal da conta.');
        avisoDemo('Para usar esta conta de novo aqui, recomece a demonstração.');
      }),
      item('Senha trocada em outro computador', () => {
        if (!sessao) { avisoDemo('Abra uma conta primeiro.'); return; }
        manter[sessao.usuario] = false;
        encerrar('SESSAO_EXPIRADA', 'A senha foi trocada. Entre de novo.');
        avisoDemo('Na demonstração a senha continua a mesma.');
      }),
      subtitulo('Assinatura e uso'),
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
        c.aparelhos = c.aparelhos.filter((a) => ehEste(c, a)).map((a) => ({ ...a, em_uso: false, principal: true }))
          .concat(outros.map((nome, i) => ({ id: 'demo' + i, nome, so: 'Windows 11', principal: false, ultimo_acesso: new Date(Date.now() - (i + 1) * 20e3).toISOString(), em_uso: true })));
        limiteUsoDemo = true; emitirSync(); avisoDemo('Este é o 4º computador: veja a tela de espera.');
      }),
      item('Fechar o programa em um dos outros', () => {
        if (!sessao) { avisoDemo('Abra uma conta primeiro.'); return; }
        const c = contas[sessao.usuario]; const outro = c.aparelhos.find((a) => !ehEste(c, a) && a.em_uso);
        if (!outro || !limiteUsoDemo) { avisoDemo('Use antes "Simular 3 outros computadores usando a conta".'); return; }
        outro.em_uso = false; c.aparelhos.forEach((a) => { if (ehEste(c, a)) a.em_uso = true; });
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
      subtitulo('Atualização do programa'),
      // O menu fecha: a caixa da atualização fica por cima de tudo (e o painel fica sem clique enquanto ela aparece).
      item('Simular atualização disponível', () => { menu.style.display = 'none'; simularAtualizacao(false); }),
      item('Simular atualização com erro no download', () => { menu.style.display = 'none'; simularAtualizacao(true); }),
      item('Recomeçar a demonstração', () => location.reload()),
      estadoDemo);
    botao.addEventListener('click', () => { menu.style.display = menu.style.display === 'none' ? 'block' : 'none'; });
    desenharCaixaEntrada();
    caixa.append(menu, botao);
    document.body.appendChild(caixa);
    // O alerta de vencimento (canto de baixo, à esquerda) sobe para cima deste botão (ver style.css).
    document.documentElement.classList.add('com-demo');
  }
  if (document.body) montarPainel(); else document.addEventListener('DOMContentLoaded', montarPainel);
})();
