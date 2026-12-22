// Controle de Cortes — casca do app: login → pagamento → app (barra superior + abas).
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, avatar, toast, fecharTodosModais, fmtData, tempoAtras, fmtDataHora, botao } = UI;
  const cc = () => window.cc;
  const raiz = document.getElementById('raiz');

  const estado = { login: null, aba: 'home', tela: null, sync: null, desligarSync: null };

  const ABAS = [
    { id: 'home', icone: 'casa', nome: 'Home' },
    { id: 'pesquisa', icone: 'lupa', nome: 'Pesquisa' },
    { id: 'estoque', icone: 'caixa', nome: 'Estoque' },
    { id: 'clientes', icone: 'pessoas', nome: 'Clientes', admin: true },
  ];

  // ---------- Fluxo ----------
  function mostrarInicial() {
    estado.login = null; estado.tela = null;
    if (estado.desligarSync) { estado.desligarSync(); estado.desligarSync = null; }
    fecharTodosModais();
    document.body.className = 'fora';
    UI.telas.inicial.mostrar(raiz);
  }

  function aposLogin(est, opcoes = {}) {
    estado.login = est;
    fecharTodosModais();
    if (est.precisaPagar && !est.perfil.super_admin) return mostrarPagamento({ novaConta: !!opcoes.novaConta });
    estado.aba = 'home';
    mostrarApp();
  }

  function mostrarPagamento({ podeVoltar = false, novaConta = false } = {}) {
    document.body.className = 'fora';
    UI.telas.pagamento.mostrar(raiz, { login: estado.login, podeVoltar, novaConta });
  }

  async function sair() {
    fecharTodosModais();
    try { await cc().sair(); } catch (err) { /* mesmo sem internet a sessão local é encerrada */ }
    mostrarInicial();
  }

  // Erros: códigos especiais mudam de tela; outros viram toast (a menos que "silencioso").
  function tratarErro(err, silencioso) {
    const c = err && err.codigo;
    if (c === 'ASSINATURA_INATIVA') {
      toast('Sua assinatura não está ativa. Regularize o pagamento para continuar.', 'erro');
      if (estado.login) { estado.login.precisaPagar = true; mostrarPagamento(); }
      return;
    }
    if (c === 'SESSAO_EXPIRADA' || c === 'NAO_AUTENTICADO' || c === 'APARELHO_REMOVIDO') {
      toast(err.message || 'Faça login novamente.', 'erro');
      mostrarInicial(); return;
    }
    if (!silencioso) toast((err && err.message) || 'Algo deu errado.', 'erro');
  }

  // ---------- App ----------
  const els = {};
  function mostrarApp() {
    document.body.className = 'dentro';
    fecharTodosModais();
    const login = estado.login;
    const admin = !!login.perfil.super_admin;

    // Perfil (esquerda) + menu
    els.perfilBtn = h('button', { class: 'barra-perfil', type: 'button', attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false' } });
    els.menu = h('div', { class: 'menu-perfil', hidden: true, attrs: { role: 'menu' } });
    // Abas
    els.abas = ABAS.filter((a) => !a.admin || admin).map((a) =>
      h('button', { class: 'aba', type: 'button', data: { aba: a.id }, on: { click: () => irPara(a.id) } }, icone(a.icone, 18), h('span', { text: a.nome })));
    // Direita
    els.sync = h('button', { class: 'sync', type: 'button', title: 'Sincronizar agora' });
    els.config = h('button', { class: 'aba aba-config', type: 'button', data: { aba: 'configuracoes' }, title: 'Configurações', on: { click: () => irPara('configuracoes') } }, icone('engrenagem', 18), h('span', { text: 'Configurações' }));
    els.faixa = h('div', { class: 'faixa', hidden: true });
    els.conteudo = h('main', { class: 'conteudo', id: 'conteudo' });

    limpar(raiz).append(
      h('header', { class: 'barra' },
        h('div', { class: 'barra-esq' }, els.perfilBtn, els.menu),
        h('nav', { class: 'abas', attrs: { 'aria-label': 'Abas' } }, els.abas),
        h('div', { class: 'barra-dir' }, els.sync, els.config)),
      els.faixa,
      h('div', { class: 'rolagem' }, els.conteudo));

    atualizarBarra();
    els.perfilBtn.addEventListener('click', (e) => { e.stopPropagation(); alternarMenu(); });
    document.addEventListener('click', fecharMenuFora);
    els.sync.addEventListener('click', sincronizarAgora);

    // Faixa de aviso (assinatura atrasada / offline sem licença longa)
    desenharFaixa();

    // Sincronização
    if (estado.desligarSync) estado.desligarSync();
    estado.desligarSync = null;
    if (cc().on) {
      const off = cc().on('sync', (s) => {
        const antes = estado.sync;
        estado.sync = s; desenharSync();
        if (s && (s.recebidos > 0 || s.recebidas > 0) && estado.tela && estado.tela.atualizar && !document.querySelector('.modal-fundo')) estado.tela.atualizar();
        if (s && s.precisaPagar && estado.login && !estado.login.perfil.super_admin && document.body.className === 'dentro') {
          estado.login.precisaPagar = true; toast('Sua assinatura não está ativa. Regularize o pagamento para continuar.', 'erro'); mostrarPagamento(); return;
        }
        if (antes && typeof antes.online === 'boolean' && typeof s.online === 'boolean' && antes.online !== s.online) toast(s.online ? 'Conexão restabelecida. Sincronizando...' : 'Sem internet. Você pode continuar usando; as alterações sobem depois.', s.online ? 'ok' : 'info');
      });
      if (typeof off === 'function') estado.desligarSync = off;
    }
    cc().sync.estado().then((s) => { estado.sync = s; desenharSync(); }).catch(() => {});

    irPara(estado.aba || 'home');
  }

  function atualizarBarra() {
    const p = estado.login.perfil;
    limpar(els.perfilBtn).append(avatar(p.nome, 'avatar-barra'), h('span', { class: 'barra-perfil-nome', text: p.nome }), icone('baixo', 15, 'barra-perfil-seta'));
    const papel = p.super_admin ? 'Administrador do sistema' : p.dono ? 'Dono da conta' : 'Perfil da conta';
    limpar(els.menu).append(
      h('div', { class: 'menu-cab' }, avatar(p.nome, 'avatar-m'), h('div', null, h('strong', { text: p.nome }), h('span', { text: '@' + p.usuario }), h('span', { class: 'menu-papel', text: papel }))),
      h('button', { class: 'menu-item', type: 'button', attrs: { role: 'menuitem' }, on: { click: () => { fecharMenu(); irPara('configuracoes'); } } }, icone('engrenagem', 17), h('span', { text: 'Configurações' })),
      h('button', { class: 'menu-item menu-sair', type: 'button', attrs: { role: 'menuitem' }, on: { click: () => { fecharMenu(); sair(); } } }, icone('sair', 17), h('span', { text: 'Sair' })));
  }
  function alternarMenu() { const abrir = els.menu.hidden; els.menu.hidden = !abrir; els.perfilBtn.setAttribute('aria-expanded', String(abrir)); els.perfilBtn.classList.toggle('aberto', abrir); }
  function fecharMenu() { if (!els.menu) return; els.menu.hidden = true; els.perfilBtn.setAttribute('aria-expanded', 'false'); els.perfilBtn.classList.remove('aberto'); }
  function fecharMenuFora(e) { if (els.menu && !els.menu.hidden && !els.menu.contains(e.target)) fecharMenu(); }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharMenu(); });

  function desenharFaixa() {
    const l = estado.login; const f = els.faixa;
    limpar(f); f.hidden = true; f.className = 'faixa';
    if (l.perfil.super_admin) return;
    if (l.conta && l.conta.status === 'atrasada') {
      f.hidden = false; f.classList.add('faixa-perigo');
      f.append(icone('alerta', 17), h('span', { text: `Sua mensalidade está atrasada${l.conta.pago_ate ? ' (pago até ' + fmtData(l.conta.pago_ate) + ')' : ''}. Regularize para não perder o acesso.` }),
        botao({ texto: 'Pagar agora', icone: 'cartao', classe: 'btn-claro btn-peq', aoClicar: () => mostrarPagamento({ podeVoltar: true }) }));
    }
  }

  function desenharSync() {
    const s = estado.sync; const b = els.sync; if (!b || !s) return;
    let ic, txt, cls;
    if (s.online == null) { ic = 'nuvem'; cls = 'enviando'; txt = 'Conectando...'; }
    else if (s.sincronizando) { ic = 'atualizar'; cls = 'enviando'; txt = 'Sincronizando...'; }
    else if (!s.online) { ic = 'nuvemOff'; cls = 'off'; txt = s.pendentes ? `Offline · ${s.pendentes} pendente${s.pendentes > 1 ? 's' : ''}` : 'Offline'; }
    else if (s.pendentes > 0) { ic = 'atualizar'; cls = 'enviando'; txt = `${s.pendentes} pendente${s.pendentes > 1 ? 's' : ''}`; }
    else { ic = 'nuvemOk'; cls = 'ok'; txt = 'Sincronizado'; }
    b.className = 'sync sync-' + cls;
    b.title = (s.online ? 'Online' : 'Sem internet') + (s.ultimaSync ? ` · última sincronização ${fmtDataHora(s.ultimaSync)} (${tempoAtras(s.ultimaSync)})` : '') + ' · clique para sincronizar agora';
    limpar(b).append(h('span', { class: 'sync-ponto' }), icone(ic, 17, ic === 'atualizar' ? 'sync-ic gira' : 'sync-ic'), h('span', { text: txt }));
  }

  async function sincronizarAgora() {
    if (els.sync.classList.contains('girando')) return;
    els.sync.classList.add('girando');
    try {
      const s = await cc().sync.agora();
      if (s) { estado.sync = s; desenharSync(); }
      toast('Sincronizado com a nuvem.');
      if (estado.tela && estado.tela.atualizar) estado.tela.atualizar();
    } catch (err) { tratarErro(err); }
    finally { els.sync.classList.remove('girando'); }
  }

  function irPara(aba) {
    const admin = !!(estado.login && estado.login.perfil.super_admin);
    if (aba === 'clientes' && !admin) aba = 'home';
    estado.aba = aba;
    fecharMenu();
    [...els.abas, els.config].forEach((b) => { const sim = b.dataset.aba === aba; b.classList.toggle('ativa', sim); if (sim) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    const ctx = { login: estado.login, irPara };
    els.conteudo.className = 'conteudo conteudo-' + aba;
    const r = UI.telas[aba].render(els.conteudo, ctx);
    estado.tela = r || null;
    els.conteudo.parentNode.scrollTop = 0;
  }

  // Atalhos de teclado: Ctrl+1..4 trocam de aba.
  document.addEventListener('keydown', (e) => {
    if (!estado.login || document.body.className !== 'dentro' || !e.ctrlKey || e.altKey) return;
    const n = Number(e.key);
    const visiveis = ABAS.filter((a) => !a.admin || estado.login.perfil.super_admin);
    if (n >= 1 && n <= visiveis.length) { e.preventDefault(); fecharTodosModais(); irPara(visiveis[n - 1].id); }
  });

  UI.app = { aposLogin, mostrarApp, mostrarPagamento, mostrarInicial, sair, tratarErro, atualizarBarra, irPara, estado };

  if (!window.cc) {
    limpar(raiz).appendChild(h('div', { class: 'tela-cheia centro' }, UI.estadoVazio({ icone: 'alerta', titulo: 'Erro ao iniciar', texto: 'A ponte do sistema (window.cc) não foi encontrada.' })));
    return;
  }
  mostrarInicial();
})();
