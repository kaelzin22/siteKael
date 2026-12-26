// BN ESTOQUE — casca do app (v3):
// tela inicial (contas) → senha da conta → [pagamento] → escolher perfil → app (barra superior + abas).
// A qualquer momento, se a licença vencer (evento sync com precisaPagar ou erro ASSINATURA_INATIVA),
// tudo é fechado e a tela de pagamento aparece na hora.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, avatar, toast, fecharTodosModais, fmtData, tempoAtras, fmtDataHora, botao } = UI;
  const cc = () => window.cc;
  const raiz = document.getElementById('raiz');

  // fase: 'inicial' | 'pagamento' | 'limite' | 'perfis' | 'app'
  const estado = { login: null, aba: 'home', tela: null, sync: null, fase: 'inicial', telaCheia: null };

  const ABAS = [
    { id: 'home', icone: 'casa', nome: 'Home' },
    { id: 'pesquisa', icone: 'lupa', nome: 'Pesquisa' },
    { id: 'estoque', icone: 'caixa', nome: 'Estoque' },
    { id: 'clientes', icone: 'pessoas', nome: 'Clientes', admin: true },
  ];
  const ehAdmin = () => !!(estado.login && estado.login.conta && estado.login.conta.super_admin);
  // Sincronização recusada pelo certificado (NUVEM_INSEGURA — QA 23): a internet pode estar funcionando; dizer só
  // "Sem internet" confundia (relógio do computador errado, wi-fi de hotel/empresa).
  const MSG_SYNC_INSEGURA = 'Sem conexão segura com a nuvem (certificado de segurança recusado). Confira se a data e a hora deste computador estão certas ou tente outra rede. As alterações ficam guardadas neste computador.';
  const MSG_DADOS_RECUPERADOS = 'Os dados desta conta neste computador estavam danificados. Guardamos uma cópia do arquivo antigo e os seus dados vão voltar da nuvem agora. O que ainda não tinha sido enviado pode estar no backup (Documentos > BN Estoque).';

  // Troca de tela cheia: desmonta a anterior (timers, ouvintes).
  function trocarFase(fase, controle) {
    if (estado.telaCheia && estado.telaCheia.desmontar) { try { estado.telaCheia.desmontar(); } catch (e) { console.error(e); } }
    estado.telaCheia = controle || null;
    estado.fase = fase;
    estado.atualizarAoFecharModal = false; // a tela anterior sai: nada a redesenhar nela
    fecharMenu();
    fecharTodosModais();
  }

  // ---------- Fluxo ----------
  function mostrarInicial() {
    estado.aberturas = (estado.aberturas || 0) + 1; // conta fechada: respostas atrasadas da conta anterior são ignoradas
    estado.login = null; estado.tela = null; estado.aba = 'home'; estado.sync = null; // a próxima conta começa sem o estado de sincronização desta
    trocarFase('inicial');
    document.body.className = 'fora';
    UI.telas.inicial.mostrar(raiz);
  }

  // Depois de digitar a senha da conta (entrar) ou de criar a conta.
  function aposAbrirConta(est, opcoes = {}) {
    estado.login = est;
    estado.aba = 'home';
    // Já pagou antes (tem pago_ate): é vencimento ("Sua assinatura venceu"), não ativação.
    if (est.precisaPagar && !ehAdmin()) mostrarPagamento({ novaConta: !!opcoes.novaConta, venceu: !opcoes.novaConta && !!(est.conta && est.conta.pago_ate) });
    else if (est.limiteEmUso && !ehAdmin()) mostrarLimiteUso();
    else mostrarEscolherPerfil();
    // QA 27: o arquivo desta conta neste computador estava estragado (cópia guardada; os dados voltam da nuvem). Depois
    // de trocar de tela (a troca fecha os modais).
    if (est.dadosRecuperados) UI.avisoModal({ titulo: 'Dados deste computador recuperados', icone: 'info', mensagem: MSG_DADOS_RECUPERADOS });
  }

  // 3 computadores já estão usando a conta: espera uma vaga (a tela libera sozinha).
  function mostrarLimiteUso() {
    if (!estado.login || estado.fase === 'limite') return;
    estado.login.limiteEmUso = true;
    trocarFase('limite');
    document.body.className = 'fora';
    estado.telaCheia = UI.telas.limite.mostrar(raiz, { login: estado.login }) || null;
  }
  function liberouUso() {
    if (!estado.login) return;
    estado.login.limiteEmUso = false;
    if (estado.fase !== 'limite') return;
    toast('Vaga liberada. Pode continuar.', 'ok');
    if (estado.login.perfilAtual) mostrarApp(); else mostrarEscolherPerfil();
  }

  function mostrarEscolherPerfil() {
    trocarFase('perfis');
    document.body.className = 'fora';
    estado.telaCheia = UI.telas.perfis.mostrar(raiz, { login: estado.login }) || null;
  }

  // Perfil escolhido → app.
  function entrarComPerfil(est) {
    estado.login = est;
    estado.aba = 'home';
    mostrarApp();
  }

  // mostrarPagamento({podeVoltar, novaConta, venceu})
  function mostrarPagamento(opcoes = {}) {
    trocarFase('pagamento');
    document.body.className = 'fora';
    const ctrl = UI.telas.pagamento.mostrar(raiz, { login: estado.login, ...opcoes });
    estado.telaCheia = ctrl || null;
  }

  // Chamado pela tela de pagamento quando o pagamento caiu.
  function aposPagamento(est) {
    if (est) estado.login = est;
    estado.login.precisaPagar = false;
    if (estado.login.limiteEmUso) mostrarLimiteUso();
    else if (estado.login.perfilAtual) mostrarApp();
    else mostrarEscolherPerfil();
  }

  // Licença venceu agora: trava tudo e vai para o pagamento.
  function venceu() {
    if (!estado.login || ehAdmin() || estado.fase === 'pagamento' || estado.fase === 'inicial') return;
    estado.login.precisaPagar = true;
    mostrarPagamento({ venceu: true });
  }

  async function sairDaConta() {
    // Fechar espera até ~2 s (libera a vaga na nuvem). Um 2º clique nesse meio tempo volta na hora: o 1º, que
    // termina depois, não redesenha a tela inicial por cima do que a pessoa já começou (ex.: abrir outra conta).
    const abertura = estado.aberturas;
    try { await cc().sairDaConta(); } catch (err) { /* mesmo sem internet a conta é fechada neste computador */ }
    if (abertura === estado.aberturas) mostrarInicial();
  }

  // "Sair da conta" (menu, perfis, pagamento, espera): com "Manter conectado" ligado, avisa que ele é desligado (fechar o
  // programa não desliga). Sem ele, sai direto, como antes.
  let perguntandoSair = false;
  async function pedirSairDaConta() {
    if (perguntandoSair) return;
    if (estado.login && estado.login.manterConectado) {
      perguntandoSair = true;
      const ok = await UI.confirmar({
        titulo: 'Sair da conta?', icone: 'sair', textoOk: 'Sair da conta',
        mensagem: 'Este computador vai pedir a senha na próxima vez: o "Manter conectado" é desligado. Para continuar conectado, só feche o programa (no X da janela).',
      });
      perguntandoSair = false;
      if (!ok || !estado.login) return;
    }
    return sairDaConta();
  }

  function trocarPerfil() { mostrarEscolherPerfil(); }

  // Erros: códigos especiais mudam de tela; outros viram toast (a menos que "silencioso").
  function tratarErro(err, silencioso) {
    const c = err && err.codigo;
    if (c === 'ASSINATURA_INATIVA') { venceu(); return true; }
    if (c === 'LIMITE_EM_USO') { if (estado.fase === 'app' || estado.fase === 'perfis') mostrarLimiteUso(); return true; }
    if (c === 'PERFIL_NAO_ESCOLHIDO') {
      if (estado.fase === 'app') { toast('Escolha um perfil para continuar.', 'info'); mostrarEscolherPerfil(); }
      return true;
    }
    if (c === 'SESSAO_EXPIRADA' || c === 'NAO_AUTENTICADO' || c === 'APARELHO_REMOVIDO' || c === 'SESSAO_REVOGADA' || c === 'SESSAO_INVALIDA' || c === 'APARELHO_BLOQUEADO') {
      // sairDaConta também fecha a conta no núcleo (nada fica aberto por trás da tela inicial).
      if (estado.fase !== 'inicial') { estado.fase = 'inicial'; toast(mensagemFim(c, err.message), 'erro'); sairDaConta(); } // fase já marcada: um aviso só
      return true;
    }
    if (!silencioso) toast((err && err.message) || 'Algo deu errado.', 'erro');
    return false;
  }

  // Conta fechada pela nuvem: a mensagem de cada motivo (senha trocada, computador bloqueado ou removido).
  function mensagemFim(c, msg) {
    if (c === 'APARELHO_BLOQUEADO') return UI.MSG_BLOQUEADO;
    if (c === 'APARELHO_REMOVIDO') return msg || UI.MSG_APARELHO_REMOVIDO;
    if (c === 'SESSAO_EXPIRADA' || c === 'SESSAO_REVOGADA' || c === 'SESSAO_INVALIDA') return UI.MSG_SESSAO_EXPIRADA;
    return msg || 'Abra a conta novamente.';
  }

  // ---------- Evento de sincronização (um só ouvinte, para o app inteiro) ----------
  function aoSync(s) {
    if (!s || !estado.login) return;
    // A nuvem encerrou a sessão (computador desconectado, senha trocada em outro computador): a conta já foi
    // fechada no núcleo; volta para a tela inicial (abrir de novo pede a senha, com internet).
    if (s.sessaoEncerrada) { tratarErro({ codigo: s.erro === 'APARELHO_BLOQUEADO' || s.erro === 'APARELHO_REMOVIDO' ? s.erro : 'SESSAO_EXPIRADA', message: s.mensagem }); return; }
    const antes = estado.sync;
    estado.sync = s;
    // Perfis e conta mudados em outro computador (ou pagou / o admin mudou o vencimento): valem em qualquer tela.
    const chavePerfis = (l) => JSON.stringify((Array.isArray(l) ? l : []).map((p) => [p.id, p.nome, !!p.tem_pin]));
    const mudouPerfis = Array.isArray(s.perfis) && chavePerfis(s.perfis) !== chavePerfis(estado.login.perfis);
    if (mudouPerfis) estado.login.perfis = s.perfis.map((p) => ({ id: p.id, nome: p.nome, tem_pin: !!p.tem_pin }));
    // Este computador virou (ou deixou de ser) o principal: Configurações → Computadores/Conta acompanham.
    const chaveAp = (a) => (a ? `${a.id}|${a.nome}|${!!a.principal}` : '');
    const mudouAparelho = 'aparelho' in s && chaveAp(s.aparelho) !== chaveAp(estado.login.aparelho);
    if (mudouAparelho) estado.login.aparelho = s.aparelho ? { ...s.aparelho } : null;
    const ca = estado.login.conta;
    const mudouConta = !!(s.conta && ca && ['nome', 'status', 'pago_ate', 'dias_restantes', 'teste_ate', 'em_teste', 'teste_acabou', 'estornado', 'email_mascarado', 'email_verificado'].some((k) => s.conta[k] !== ca[k]));
    if (mudouConta) Object.assign(ca, s.conta);
    if (estado.fase === 'pagamento') {
      const t = estado.telaCheia;
      // Estava pagando adiantado (sistema liberado) e a licença venceu agora: vira a tela de pagamento obrigatória.
      if (s.precisaPagar === true && t && t.obrigatorio === false && !ehAdmin()) { estado.login.precisaPagar = true; mostrarPagamento({ venceu: true }); return; }
      if (mudouConta && t && t.contaMudou) t.contaMudou();
      if (t && t.aoSync) t.aoSync(s);
      return;
    }
    if (s.precisaPagar === true && (estado.fase === 'app' || estado.fase === 'perfis' || estado.fase === 'limite')) { venceu(); return; }
    if (estado.fase === 'limite') {
      if (s.limiteEmUso === false) liberouUso();
      else if (estado.telaCheia && estado.telaCheia.aoSync) { if (mudouConta && estado.telaCheia.contaMudou) estado.telaCheia.contaMudou(); estado.telaCheia.aoSync(s); }
      return;
    }
    if (s.limiteEmUso === true && !ehAdmin() && (estado.fase === 'app' || estado.fase === 'perfis')) { mostrarLimiteUso(); return; }
    // "Quem está usando?": perfil criado/renomeado/excluído ou conta renomeada em outro computador (antes a tela ficava
    // com os círculos velhos e o clique num perfil já excluído só dava "Perfil não encontrado").
    if (estado.fase === 'perfis') {
      const t = estado.telaCheia;
      if (mudouPerfis && t && t.perfisMudaram) t.perfisMudaram(estado.login.perfis);
      if (mudouConta && t && t.contaMudou) t.contaMudou();
      return;
    }
    if (estado.fase !== 'app') return;
    // Perfil renomeado ou excluído em outro computador.
    if ('perfilAtual' in s) {
      const atual = estado.login.perfilAtual;
      if (s.perfilAtual == null && atual) {
        estado.login.perfilAtual = null;
        toast(`O perfil "${atual.nome}" foi excluído em outro computador. Escolha um perfil.`, 'info');
        mostrarEscolherPerfil(); return;
      }
      if (s.perfilAtual && atual && s.perfilAtual.id === atual.id && s.perfilAtual.nome !== atual.nome) {
        atual.nome = s.perfilAtual.nome; atualizarBarra();
        if (estado.tela && estado.tela.perfilMudou) estado.tela.perfilMudou(atual.nome);
      }
    }
    // Pagou (ou o admin mudou o vencimento / renomearam a conta) em outro lugar: faixa e barra se atualizam.
    if (mudouConta) {
      atualizarBarra(); desenharFaixa();
      if (estado.tela && estado.tela.contaMudou) estado.tela.contaMudou(); // ex.: Configurações → Assinatura/Conta abertas
    }
    if (mudouPerfis && estado.tela && estado.tela.perfisMudaram) estado.tela.perfisMudaram(); // Configurações → Perfis aberta
    if (mudouAparelho && estado.tela && estado.tela.aparelhoMudou) estado.tela.aparelhoMudou(); // Configurações → Computadores/Conta
    if (!s.sincronizando && s.online && estado.tela && estado.tela.sincronizou) estado.tela.sincronizou(); // ex.: Computadores aberta
    desenharSync();
    // Produtos que chegaram de outro computador podem entrar (ou sair) do alerta de vencimento.
    if (s.recebidos > 0 || s.recebidas > 0) atualizarAlertaValidade();
    // Com um modal aberto (ex.: detalhe de um produto) a lista não é redesenhada agora: fica para quando ele fechar.
    if ((s.recebidos > 0 || s.recebidas > 0) && estado.tela && estado.tela.atualizar) {
      if (UI.temModalAberto()) estado.atualizarAoFecharModal = true; else estado.tela.atualizar();
    }
    // Nuvem respondeu com erro (500): há conexão, mas nada sincronizou — não anuncia "restabelecida".
    if (antes && typeof antes.online === 'boolean' && typeof s.online === 'boolean' && antes.online !== s.online && !(s.online && s.erro)) {
      toast(s.online ? 'Conexão restabelecida. Sincronizando...' : s.erro === 'NUVEM_INSEGURA' ? MSG_SYNC_INSEGURA : 'Sem internet. Você pode continuar usando; as alterações sobem depois.', s.online ? 'ok' : 'info');
    }
  }

  // ---------- App ----------
  const els = {};
  function mostrarApp() {
    trocarFase('app');
    document.body.className = 'dentro';
    const admin = ehAdmin();

    els.perfilBtn = h('button', { class: 'barra-perfil', type: 'button', attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false' } });
    els.menu = h('div', { class: 'menu-perfil', hidden: true, attrs: { role: 'menu' } });
    els.abas = ABAS.filter((a) => !a.admin || admin).map((a) =>
      h('button', { class: 'aba', type: 'button', data: { aba: a.id }, on: { click: () => irPara(a.id) } }, icone(a.icone, 18), h('span', { text: a.nome })));
    els.sync = h('button', { class: 'sync', type: 'button', title: 'Sincronizar agora' });
    els.config = h('button', { class: 'aba aba-config', type: 'button', data: { aba: 'configuracoes' }, title: 'Configurações', on: { click: () => irPara('configuracoes') } }, icone('engrenagem', 18), h('span', { text: 'Configurações' }));
    els.faixa = h('button', { class: 'faixa', type: 'button', hidden: true, on: { click: () => mostrarPagamento({ podeVoltar: true }) } });
    els.alertaValidade = h('button', { class: 'alerta-validade', type: 'button', hidden: true, on: { click: abrirVencimentos } });
    els.conteudo = h('main', { class: 'conteudo', id: 'conteudo' });

    limpar(raiz).append(
      h('header', { class: ['barra', admin && 'barra-admin'] },
        h('div', { class: 'barra-esq' }, els.perfilBtn, els.menu),
        h('nav', { class: 'abas', attrs: { 'aria-label': 'Abas' } }, els.abas),
        h('div', { class: 'barra-dir' }, h('span', { class: 'barra-marca', title: UI.NOME_APP }, UI.logo(15), h('span', { class: 'barra-nome', text: UI.NOME_APP })), els.sync, els.config)),
      els.alertaValidade,
      els.faixa,
      h('div', { class: 'rolagem' }, els.conteudo));

    atualizarBarra();
    // Dois cliques no perfil (costume do Windows): o 2º fechava o menu que o 1º abriu.
    els.perfilBtn.addEventListener('click', (e) => { e.stopPropagation(); if (!UI.cliqueRepetido(e)) alternarMenu(); });
    els.sync.addEventListener('click', sincronizarAgora);
    desenharFaixa();
    atualizarAlertaValidade();
    if (estado.sync) desenharSync();
    cc().sync.estado().then((s) => {
      estado.sync = s;
      if (s && s.precisaPagar === true) return venceu();
      if (estado.fase === 'app') desenharSync();
    }).catch(() => {});

    irPara(estado.aba || 'home');
  }

  function atualizarBarra() {
    if (!els.perfilBtn || !estado.login) return;
    const l = estado.login;
    const p = l.perfilAtual || { nome: '—' };
    const conta = l.conta || {};
    limpar(els.perfilBtn).append(
      avatar(p.nome, 'avatar-barra'),
      h('span', { class: 'barra-perfil-txt' }, h('span', { class: 'barra-perfil-nome', text: p.nome }), h('span', { class: 'barra-perfil-conta', text: conta.nome || '' })),
      icone('baixo', 15, 'barra-perfil-seta'));
    els.perfilBtn.title = `${p.nome} · ${conta.nome || ''}`;
    const item = (ic, t, fn, cls) => h('button', { class: ['menu-item', cls], type: 'button', attrs: { role: 'menuitem' }, on: { click: () => { fecharMenu(); fn(); } } }, icone(ic, 17), h('span', { text: t }));
    limpar(els.menu).append(
      h('div', { class: 'menu-cab' }, avatar(p.nome, 'avatar-m'),
        h('div', null,
          h('strong', { text: p.nome }),
          h('span', { class: 'menu-conta' }, icone('predio', 13), h('span', { text: conta.nome || '' })),
          conta.super_admin ? h('span', { class: 'menu-papel', text: 'Administrador do sistema' }) : null)),
      item('trocar', 'Trocar perfil', trocarPerfil),
      item('engrenagem', 'Configurações', () => irPara('configuracoes')),
      h('div', { class: 'menu-sep' }),
      item('sair', 'Sair da conta', pedirSairDaConta, 'menu-sair'));
  }
  function alternarMenu() { const abrir = els.menu.hidden; els.menu.hidden = !abrir; els.perfilBtn.setAttribute('aria-expanded', String(abrir)); els.perfilBtn.classList.toggle('aberto', abrir); }
  function fecharMenu() { if (!els.menu) return; els.menu.hidden = true; if (els.perfilBtn) { els.perfilBtn.setAttribute('aria-expanded', 'false'); els.perfilBtn.classList.remove('aberto'); } }
  document.addEventListener('click', (e) => { if (els.menu && !els.menu.hidden && !els.menu.contains(e.target)) fecharMenu(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // Esc com o foco num item do menu: o item some junto com o menu; o foco volta ao botão do perfil.
    const noMenu = els.menu && !els.menu.hidden && els.menu.contains(document.activeElement);
    fecharMenu();
    if (noMenu && els.perfilBtn) els.perfilBtn.focus();
  });
  // Teclado: Tab para fora do botão/menu do perfil fecha o menu (não fica aberto por cima da tela). No keyup o foco
  // já mudou. Só o Tab da pessoa: um foco feito pelo programa (o Cliente ao abrir a Home) não fecha o menu.
  document.addEventListener('keyup', (e) => {
    if (e.key !== 'Tab' || !els.menu || els.menu.hidden) return;
    const a = document.activeElement;
    if (!els.menu.contains(a) && a !== els.perfilBtn) fecharMenu();
  });

  // Teste grátis: quanto falta, em dias e em horas no último dia. Os dias são arredondados para CIMA (pedido do
  // dono): teste de 48 h mostra "faltam 2 dias", de 72 h "faltam 3 dias"; nas últimas 24 h mostra as horas.
  // null = o aviso não aparece (mais de 3 dias; o teste dado pelo admin é de no máximo 72 h).
  function textoTeste(ateIso, agoraMs = Date.now()) {
    const r = Date.parse(ateIso) - agoraMs;
    if (!Number.isFinite(r) || r <= 0) return null;
    const HORA = 3600_000, DIA = 24 * HORA;
    if (r > DIA) {
      const d = Math.ceil(r / DIA);
      if (d > 3) return null;
      return d === 1 ? 'Teste grátis: falta 1 dia' : `Teste grátis: faltam ${d} dias`;
    }
    if (r < HORA) return 'Teste grátis: menos de 1 hora';
    const hh = Math.floor(r / HORA);
    return hh === 1 ? 'Teste grátis: falta 1 hora' : `Teste grátis: faltam ${hh} horas`;
  }

  // Faixa de aviso quando faltam poucos dias para vencer (ou quanto falta do teste grátis).
  // ---------- Alerta de vencimento de produtos (canto de baixo, à esquerda) ----------
  // Aparece quando há produto EM ESTOQUE com validade até daqui a 7 dias (inclui vencidos e "vence hoje"). Clicar
  // abre o Estoque em "Vencimentos" (vencidos primeiro, depois os mais perto). Atualiza depois de registrar, editar,
  // dar baixa, excluir, restaurar backup, quando chegam produtos de outro computador e quando o dia vira.
  let seqAlerta = 0, timerAlerta = null;
  function atualizarAlertaValidade() {
    clearTimeout(timerAlerta);
    timerAlerta = setTimeout(desenharAlertaValidade, 150); // várias alterações seguidas: uma consulta só
  }
  async function desenharAlertaValidade() {
    const b = els.alertaValidade;
    if (!b || estado.fase !== 'app') return;
    const meu = ++seqAlerta;
    let lista;
    try { lista = await cc().estoque.listar({}); } catch { lista = null; } // sem licença/perfil: sem alerta
    if (meu !== seqAlerta || b !== els.alertaValidade) return;
    const r = lista ? UI.resumoValidade(lista) : { emAlerta: 0 };
    limpar(b);
    b.hidden = !r.emAlerta;
    if (!r.emAlerta) return;
    // Ao passar o mouse: só o número (pedido do dono, mais simples). Clicar abre o Estoque nos vencimentos.
    const txt = UI.plural(r.emAlerta, 'produto em vencimento', 'produtos em vencimento');
    b.append(icone('alerta', 15), h('span', { text: txt }));
    b.title = txt;
    b.setAttribute('aria-label', `${txt}. Abrir os vencimentos no Estoque.`);
  }
  function abrirVencimentos() {
    fecharTodosModais();
    UI.telas.estoque.abrirVencimentos();
    irPara('estoque');
  }

  function desenharFaixa() {
    const l = estado.login; const f = els.faixa;
    if (!f) return;
    limpar(f); f.hidden = true; f.className = 'faixa';
    if (!l || ehAdmin() || !l.conta) return;
    if (l.conta.em_teste && l.conta.teste_ate) {
      // Mesmo aviso (pequeno, vermelho claro, canto de baixo); clicar leva ao pagamento.
      const quando = textoTeste(l.conta.teste_ate);
      if (!quando) return;
      f.hidden = false;
      f.title = `Seu teste grátis vai até ${UI.fmtDataHoraBrasil(l.conta.teste_ate)} (horário de Brasília). Clique para assinar.`;
      f.append(icone('relogio', 15), h('span', { text: quando }), icone('direita', 14));
      return;
    }
    const d = l.conta.dias_restantes;
    // Aviso pequeno e vermelho no canto de baixo, só nos últimos 2 dias. Clicar leva ao pagamento
    // (pagar antes soma +30 dias ao fim do período já pago).
    if (typeof d !== 'number' || d > 2 || d < 0) return;
    const quando = d === 0 ? 'Vence hoje' : d === 1 ? '1 dia para vencer' : `${d} dias para vencer`;
    f.hidden = false;
    f.title = `Sua assinatura vence em ${fmtData(l.conta.pago_ate)}. Clique para pagar agora — os 30 dias novos são somados ao que você já tem.`;
    f.append(icone('alerta', 15), h('span', { text: quando }), icone('direita', 14));
  }

  function desenharSync() {
    const s = estado.sync; const b = els.sync; if (!b || !s || !b.isConnected) return;
    let ic, txt, cls;
    if (s.online == null) { ic = 'nuvem'; cls = 'enviando'; txt = 'Conectando...'; }
    else if (s.sincronizando) { ic = 'atualizar'; cls = 'enviando'; txt = 'Sincronizando...'; }
    else if (!s.online) { ic = 'nuvemOff'; cls = 'off'; txt = s.pendentes ? `Offline · ${UI.fmtNum(s.pendentes)} pendente${s.pendentes > 1 ? 's' : ''}` : 'Offline'; }
    else if (s.pendentes > 0) { ic = 'atualizar'; cls = 'enviando'; txt = `${UI.fmtNum(s.pendentes)} pendente${s.pendentes > 1 ? 's' : ''}`; }
    // A última rodada falhou com internet (nuvem com defeito, disco cheio ao gravar o que chegou): não diz "Sincronizado".
    else if (s.erro) { ic = 'alerta'; cls = 'enviando'; txt = 'Não sincronizado'; }
    else { ic = 'nuvemOk'; cls = 'ok'; txt = 'Sincronizado'; }
    b.className = 'sync sync-' + cls + (b.classList.contains('girando') ? ' girando' : ''); // "girando" = clique em andamento (barra o 2º clique)
    b.title = (s.online ? 'Online' : s.erro === 'NUVEM_INSEGURA' ? 'Sem conexão segura com a nuvem (certificado recusado)' : 'Sem internet') + (s.online && s.erro ? ' · a última tentativa não deu certo (o programa tenta de novo sozinho)' : '') + (s.ultimaSync ? ` · última sincronização ${fmtDataHora(s.ultimaSync)} (${tempoAtras(s.ultimaSync)})` : '') + ' · clique para sincronizar agora';
    limpar(b).append(h('span', { class: 'sync-ponto' }), icone(ic, 17, ic === 'atualizar' ? 'sync-ic gira' : 'sync-ic'), h('span', { text: txt }));
  }

  async function sincronizarAgora() {
    const b = els.sync;
    if (b.classList.contains('girando')) return;
    b.classList.add('girando');
    const estavaOnline = !!(estado.sync && estado.sync.online); // ficou sem internet agora: o aviso da mudança já aparece
    // A rodada pode levar até 2 minutos com a internet ruim. Se a pessoa saiu da conta nesse meio tempo (e talvez já
    // abriu de novo), a resposta atrasada é da conta fechada ("A conta foi fechada neste computador"): não derruba a nova.
    const abertura = estado.aberturas;
    try {
      const s = await cc().sync.agora();
      if (abertura !== estado.aberturas) return;
      if (s) { estado.sync = s; if (s.precisaPagar === true) return venceu(); desenharSync(); }
      // A rodada não lança erro: sem internet ou nuvem com defeito vêm em s.erro (nada foi perdido; tenta de novo sozinho).
      if (s && s.erro) {
        if (tratarErro({ codigo: s.erro }, true)) return; // sem vaga, sessão encerrada etc.: a tela muda
        if (s.erro === 'SEM_INTERNET' && estavaOnline) return;
        if (s.erro === 'NUVEM_INSEGURA') { if (!estavaOnline) toast(MSG_SYNC_INSEGURA, 'info'); return; } // ficou agora: o aviso da mudança já aparece
        toast(s.erro === 'SEM_INTERNET'
          ? 'Sem internet. As alterações ficam guardadas neste computador e sobem quando a conexão voltar.'
          : 'Não foi possível sincronizar agora. As alterações ficam guardadas neste computador e o programa tenta de novo sozinho.', 'info');
        return;
      }
      toast('Sincronizado com a nuvem.');
      if (estado.tela && estado.tela.atualizar) estado.tela.atualizar();
    } catch (err) { if (abertura === estado.aberturas) tratarErro(err); }
    finally { b.classList.remove('girando'); }
  }

  function irPara(aba) {
    if (estado.fase !== 'app') return;
    if (aba === 'clientes' && !ehAdmin()) aba = 'home';
    estado.aba = aba;
    estado.atualizarAoFecharModal = false; // a tela nova já carrega tudo
    fecharMenu();
    [...els.abas, els.config].forEach((b) => { const sim = b.dataset.aba === aba; b.classList.toggle('ativa', sim); if (sim) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    const ctx = { login: estado.login, irPara };
    els.conteudo.className = 'conteudo conteudo-' + aba;
    const r = UI.telas[aba].render(els.conteudo, ctx);
    estado.tela = r || null;
    els.conteudo.parentNode.scrollTop = 0;
  }

  // O dia mudou com o programa aberto (meia-noite, computador que dormiu de um dia para o outro): a tela aberta
  // se ajusta (data de hoje no lançamento, dias em estoque). O dia de Brasília também conta (vencimentos na lista
  // de Clientes): com o computador em outro fuso ele vira em outra hora.
  const diaAgora = () => UI.hoje() + '|' + UI.hojeBrasil();
  let diaAberto = diaAgora();
  setInterval(() => {
    // Teste grátis: o aviso conta as horas — redesenha sozinho.
    if (estado.fase === 'app' && estado.login && estado.login.conta && estado.login.conta.em_teste) desenharFaixa();
    const d = diaAgora(); if (d === diaAberto) return;
    diaAberto = d;
    const t = estado.tela;
    if (estado.fase !== 'app' || !t) return;
    atualizarAlertaValidade(); // "vence em 8 dias" virou "vence em 7 dias" (ou venceu)
    if (t.novoDia) t.novoDia();
    else if (t.atualizar) { if (UI.temModalAberto()) estado.atualizarAoFecharModal = true; else t.atualizar(); }
  }, 30_000);

  UI.aoFecharModais(() => {
    if (!estado.atualizarAoFecharModal) return;
    estado.atualizarAoFecharModal = false;
    if (estado.fase === 'app' && estado.tela && estado.tela.atualizar) estado.tela.atualizar();
  });

  // Atalhos de teclado: Ctrl+1..4 trocam de aba.
  document.addEventListener('keydown', (e) => {
    if (estado.fase !== 'app' || !e.ctrlKey || e.altKey) return;
    const n = Number(e.key);
    const visiveis = ABAS.filter((a) => !a.admin || ehAdmin());
    if (n >= 1 && n <= visiveis.length) { e.preventDefault(); fecharTodosModais(); irPara(visiveis[n - 1].id); }
  });

  // Atualiza o EstadoLogin guardado (ex.: depois de mudar o nome da conta ou dos perfis).
  function atualizarLogin(parcial) {
    if (!estado.login) return;
    Object.assign(estado.login, parcial || {});
    atualizarBarra(); desenharFaixa();
  }

  UI.app = {
    aposAbrirConta, mostrarEscolherPerfil, entrarComPerfil, mostrarApp, mostrarPagamento, aposPagamento, mostrarInicial, liberouUso,
    sairDaConta, pedirSairDaConta, trocarPerfil, tratarErro, atualizarBarra, atualizarLogin, irPara, venceu, estado, textoTeste, desenharFaixa, atualizarAlertaValidade,
  };

  if (!window.cc) {
    limpar(raiz).appendChild(h('div', { class: 'tela-cheia centro' }, UI.estadoVazio({ icone: 'alerta', titulo: 'Erro ao iniciar', texto: 'A ponte do sistema (window.cc) não foi encontrada.' })));
    return;
  }
  if (cc().on) cc().on('sync', aoSync);
  // Tela recarregada com uma conta ainda aberta no processo principal: fecha (abrir sempre pede a senha).
  Promise.resolve().then(() => (cc().fecharConta ? cc().fecharConta() : cc().sairDaConta())).catch(() => {}).finally(mostrarInicial);
})();
