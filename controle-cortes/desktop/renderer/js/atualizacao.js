// BN ESTOQUE — caixa da atualização obrigatória (QA 31). Quem procura, baixa e instala é o programa (lib/atualizacao.js);
// esta tela só mostra a situação (evento 'atualizacao') e manda o clique em "Atualizar agora" (cc.atualizacao.instalar).
// - Ao abrir: enquanto a 1ª procura não termina (no máximo 10 s), "Procurando atualizações..." cobre a tela inicial.
// - Achou versão nova: caixa por cima de tudo, sem fechar (não dá para entrar nem continuar sem atualizar). Com o
//   programa em uso e um formulário aberto, a caixa espera ele fechar (no máximo 3 min) para não perder o que foi digitado.
// - Depois do clique: progresso do download; no fim o programa fecha, instala e abre de novo sozinho.
// - Erro no download: mensagem e "Tentar de novo". Erro ao PROCURAR (sem internet): não aparece nada.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar } = UI;
  const cc = () => window.cc;
  const ESPERA_INICIO_MS = 10_000;
  const ADIAR_MAX_MS = 3 * 60_000;

  let estado = null; // último estado recebido do programa
  let fundo = null; // a caixa (null = escondida)
  let procurando = false;
  let timerProcura = null;
  let adiando = false;
  let timerAdiar = null;
  let inertes = [];
  let observador = null;
  let clicou = false;

  const emUso = () => !!(UI.app && UI.app.estado && UI.app.estado.fase && UI.app.estado.fase !== 'inicial');

  function receber(s) {
    if (!s || typeof s !== 'object') return;
    const mudouEstado = !estado || estado.estado !== s.estado;
    estado = s;
    if (mudouEstado) clicou = false;
    if (procurando && !s.primeiraVerificacao) { procurando = false; clearTimeout(timerProcura); }
    if (s.bloqueia) mostrarOuAdiar();
    else if (procurando) desenhar();
    else esconder();
  }

  function fimDaEspera() {
    procurando = false;
    if (estado && estado.bloqueia) mostrarOuAdiar(); else esconder();
  }

  // Em uso, com um formulário/modal aberto: espera ele fechar (ou 3 min) — a pessoa termina o que estava fazendo.
  function mostrarOuAdiar() {
    if (fundo) { desenhar(); return; }
    if (adiando) return;
    if (emUso() && UI.temModalAberto && UI.temModalAberto()) {
      adiando = true;
      timerAdiar = setTimeout(() => { adiando = false; if (estado && estado.bloqueia) desenhar(); }, ADIAR_MAX_MS);
      return;
    }
    desenhar();
  }
  if (UI.aoFecharModais) UI.aoFecharModais(() => { if (!adiando) return; adiando = false; clearTimeout(timerAdiar); if (estado && estado.bloqueia) desenhar(); });

  function textoErro(err) { return (err && err.message) || 'Não foi possível atualizar agora. Clique em "Tentar de novo".'; }

  function clicarAtualizar() {
    if (clicou) return; // clique duplo: um pedido só
    clicou = true;
    desenhar();
    Promise.resolve().then(() => cc().atualizacao.instalar()).then((s) => { if (s && s.estado) receber(s); }).catch((err) => {
      clicou = false;
      if (estado) estado = { ...estado, mensagem: textoErro(err) };
      desenhar();
    });
  }

  function corpo() {
    const s = estado || {};
    const versao = s.versaoNova ? ` (versão ${s.versaoNova})` : '';
    const botao = (texto, ic) => h('button', { class: 'btn btn-pri btn-grande atualizacao-botao', type: 'button', disabled: clicou, on: { click: clicarAtualizar } }, icone(ic, 18), h('span', { text: texto }));
    if (procurando && !s.bloqueia) {
      return { titulo: 'Procurando atualizações...', ic: 'atualizar', gira: true, partes: [h('p', { text: 'Só um instante.' })] };
    }
    switch (s.estado) {
      case 'baixando': {
        const p = Math.max(0, Math.min(100, Number(s.progresso) || 0));
        return {
          titulo: 'Baixando a atualização' + versao, ic: 'baixar',
          partes: [
            h('progress', { class: 'atualizacao-progresso', attrs: { max: '100', value: String(p), 'aria-label': 'Progresso do download' } }),
            h('p', { class: 'atualizacao-pct', text: `${p}% — não feche o programa.` }),
          ],
        };
      }
      case 'instalando':
        return {
          titulo: 'Instalando a atualização' + versao, ic: 'atualizar', gira: true,
          partes: [h('p', { text: s.mensagem || 'Tudo foi salvo. O programa vai fechar, instalar a versão nova e abrir de novo sozinho em alguns segundos.' })],
        };
      case 'erro_download':
      case 'erro_instalacao':
        return {
          titulo: 'Atualização disponível' + versao, ic: 'alerta',
          partes: [h('div', { class: 'msg-erro', attrs: { role: 'alert' }, text: s.mensagem || 'Não foi possível atualizar agora.' }), botao('Tentar de novo', 'atualizar')],
        };
      default: // 'disponivel'
        return {
          titulo: 'Atualização disponível' + versao, ic: 'atualizar',
          partes: [
            h('p', {
              text: emUso()
                ? 'Saiu uma versão nova do BN ESTOQUE, com correções e melhorias. Para continuar usando, clique em "Atualizar agora". Tudo o que você já registrou está salvo: o programa envia o que falta para a nuvem, fecha, atualiza e abre de novo sozinho (leva cerca de 1 minuto).'
                : 'Saiu uma versão nova do BN ESTOQUE, com correções e melhorias. Para entrar no sistema, atualize agora: leva cerca de 1 minuto e o programa abre de novo sozinho.',
            }),
            s.mensagem ? h('div', { class: 'msg-erro', attrs: { role: 'alert' }, text: s.mensagem }) : null,
            botao(clicou ? 'Preparando...' : 'Atualizar agora', 'baixar'),
          ],
        };
    }
  }

  function desenhar() {
    const c = corpo();
    const novo = !fundo;
    if (novo) {
      fundo = h('div', { class: 'atualizacao-fundo', attrs: { role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'atualizacao-titulo', 'aria-describedby': 'atualizacao-corpo' } });
      travarResto();
      document.body.appendChild(fundo);
    }
    const focoNoBotao = fundo.contains(document.activeElement) && document.activeElement.tagName === 'BUTTON';
    limpar(fundo).append(h('div', { class: 'atualizacao-caixa', attrs: { tabindex: '-1' } },
      h('div', { class: ['atualizacao-ic', c.gira && 'atualizacao-gira'] }, icone(c.ic, 26)),
      h('h2', { text: c.titulo, attrs: { id: 'atualizacao-titulo' } }),
      h('div', { class: 'atualizacao-corpo', attrs: { id: 'atualizacao-corpo', 'aria-live': 'polite' } }, c.partes)));
    const b = fundo.querySelector('button:not(:disabled)');
    if (b && (novo || focoNoBotao || !fundo.contains(document.activeElement))) b.focus();
    else if (!fundo.contains(document.activeElement)) fundo.querySelector('.atualizacao-caixa').focus();
  }

  function esconder() {
    clearTimeout(timerAdiar); adiando = false;
    if (!fundo) return;
    fundo.remove(); fundo = null;
    if (observador) { observador.disconnect(); observador = null; }
    for (const el of inertes) el.inert = false;
    inertes = [];
  }

  // Tudo o que está por trás (tela, modais, avisos que abrirem depois) fica inerte: nem mouse nem teclado.
  function travar(el) { if (el !== fundo && el.nodeType === 1 && el.id !== 'toasts' && !el.inert) { el.inert = true; inertes.push(el); } }
  function travarResto() {
    [...document.body.children].forEach(travar);
    observador = new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(travar)));
    observador.observe(document.body, { childList: true });
  }

  // Teclado: atalhos do programa (Ctrl+1..4, Esc dos modais) não agem por trás; Tab fica na caixa.
  window.addEventListener('keydown', (e) => {
    if (!fundo) return;
    e.stopImmediatePropagation();
    const dentro = fundo.contains(e.target);
    if (e.key === 'Tab' || !dentro) {
      e.preventDefault();
      const b = fundo.querySelector('button:not(:disabled)') || fundo.querySelector('.atualizacao-caixa');
      if (b) b.focus();
    }
  }, true);

  UI.atualizacao = { receber, estado: () => estado, visivel: () => !!fundo };

  if (!cc() || !cc().atualizacao || typeof cc().on !== 'function') return;
  try { cc().on('atualizacao', receber); } catch { return; }
  Promise.resolve().then(() => cc().atualizacao.estado()).then((s) => {
    if (!s || !s.ativo) return;
    if (s.primeiraVerificacao) {
      procurando = true;
      timerProcura = setTimeout(fimDaEspera, ESPERA_INICIO_MS); // sem resposta em 10 s: deixa entrar (procura de novo depois)
    }
    receber(s);
  }).catch(() => {});
})();
