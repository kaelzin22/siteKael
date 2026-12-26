// Tela "3 computadores já estão usando a conta" (limite de uso ao mesmo tempo).
// Aparece quando a nuvem responde LIMITE_EM_USO. Libera sozinha: o programa tenta de novo a cada
// sincronização (30 s) e o botão "Tentar agora" tenta na hora.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, avatar, toast, fmtDataHora } = UI;
  const cc = () => window.cc;

  function mostrar(raiz, { login }) {
    const conta = (login && login.conta) || {};
    const lista = h('ul', { class: 'limite-uso-lista' });
    const bTentar = botao({ texto: 'Tentar agora', icone: 'atualizar', classe: 'btn-pri' });
    const passo = (n, t) => h('li', { class: 'limite-passo' }, h('span', { class: 'limite-num', text: String(n) }), h('span', { text: t }));
    // Conta renomeada em outro computador (chega pela sincronização): o topo acompanha.
    const chip = h('span', { class: 'conta-chip', title: 'Conta aberta' });
    const desenharChip = () => limpar(chip).append(avatar(conta.nome, 'avatar-p avatar-conta'),
      h('span', { class: 'conta-chip-txt' }, h('strong', { text: conta.nome || '' }), h('span', { text: '@' + (conta.usuario || '') })));
    desenharChip();
    limpar(raiz).appendChild(h('div', { class: 'tela-perfis tela-limite-uso' },
      h('header', { class: 'perfis-topo' },
        h('div', { class: 'marca marca-escura' }, h('span', { class: 'marca-ic' }, UI.logo(30)), h('span', { class: 'marca-nome', text: UI.NOME_APP })),
        h('div', { class: 'perfis-topo-dir' }, chip,
          botao({ texto: 'Sair da conta', icone: 'sair', classe: 'btn-sec', aoClicar: () => UI.app.pedirSairDaConta() }))),
      h('main', { class: 'perfis-meio' },
        h('div', { class: 'limite-uso-cartao' },
          h('div', { class: 'limite-uso-ic' }, icone('notebook', 30)),
          h('h1', { text: '3 computadores já estão usando a conta' }),
          h('p', { class: 'limite-uso-sub', text: 'A conta pode estar em até 5 computadores, mas só 3 podem usar ao mesmo tempo.' }),
          h('ol', { class: 'limite-passos' },
            passo(1, 'Feche o BN ESTOQUE em um dos computadores que estão usando a conta (ou use "Sair da conta" nele).'),
            passo(2, 'Esta tela libera sozinha em até 30 segundos — ou clique em "Tentar agora".')),
          h('div', { class: 'limite-uso-usando' }, h('strong', { text: 'Usando agora' }), lista),
          h('div', { class: 'limite-uso-acoes' }, bTentar)))));

    let vivo = true;
    async function carregarLista() {
      let l;
      try { l = await cc().aparelhos.listar(); } catch { l = null; }
      if (!vivo) return;
      limpar(lista);
      const usando = Array.isArray(l) ? l.filter((a) => a.em_uso && !(a.este || a.atual)) : [];
      // Só o computador principal vê os outros (QA 17): aqui a lista volta só com este computador.
      const ehPrincipal = Array.isArray(l) && l.some((a) => (a.este || a.atual) && a.principal);
      if (Array.isArray(l) && !ehPrincipal && !usando.length) {
        lista.appendChild(h('li', { class: 'limite-uso-vazio', text: 'Só o computador principal da conta vê quais computadores estão usando agora.' }));
        return;
      }
      if (!usando.length) { lista.appendChild(h('li', { class: 'limite-uso-vazio', text: Array.isArray(l) ? 'Nenhum outro computador usando agora. Clique em "Tentar agora".' : 'Sem internet para ver os computadores.' })); return; }
      usando.forEach((a) => lista.appendChild(h('li', null, icone('notebook', 17),
        h('span', { class: 'limite-uso-nome', text: a.nome || 'Computador' }),
        h('span', { class: 'limite-uso-quando', text: a.ultimo_acesso ? 'ativo em ' + fmtDataHora(a.ultimo_acesso) : '' }))));
    }
    // Internet ruim: a sincronização pode levar até 2 minutos. O botão não fica preso esse tempo todo: em 15 s ele
    // volta (a tela continua tentando sozinha e libera pelo evento sync quando houver vaga).
    let tentativa = 0;
    bTentar.addEventListener('click', async () => {
      const n = ++tentativa;
      ocupado(bTentar, true);
      const lento = setTimeout(() => {
        if (!vivo || n !== tentativa) return;
        ocupado(bTentar, false);
        toast('A nuvem está demorando para responder. Esta tela continua tentando sozinha e libera assim que houver vaga.', 'info');
      }, 15_000);
      try {
        const s = await cc().sync.agora();
        if (!vivo) return; // saiu da espera (ex.: "Sair da conta") antes da resposta: ela é da conta fechada
        if (s && s.limiteEmUso === false) UI.app.liberouUso(); // o evento sync também faz isso
        else if (n === tentativa) { toast(s && s.erro === 'SEM_INTERNET' ? 'Sem internet. Conecte-se para tentar de novo.' : 'Ainda não há vaga. Feche o programa em um dos outros computadores.', 'info'); carregarLista(); }
      } catch (err) { if (vivo && !UI.app.tratarErro(err, true) && n === tentativa) toast(err.message, 'erro'); }
      finally { clearTimeout(lento); if (vivo && n === tentativa) ocupado(bTentar, false); }
    });
    carregarLista();
    const timer = setInterval(carregarLista, 30_000);
    return { desmontar() { vivo = false; clearInterval(timer); }, aoSync() { carregarLista(); }, contaMudou() { if (vivo) desenharChip(); } };
  }

  UI.telas = UI.telas || {};
  UI.telas.limite = { mostrar };
})();
