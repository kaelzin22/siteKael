// Peças das telas de segurança (e-mail da empresa, autorização de computador, PIN do perfil):
// campo de 6 números (código do e-mail ou PIN), contagem até o prazo, "Reenviar" com espera, textos dos erros de
// código e PIN, aviso com botões e caixa de marcar. Nada aqui fala com a nuvem: só monta a tela.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, abrirModal, botao } = UI;

  UI.MSG_SEM_INTERNET_ABRIR = 'Sem internet. Para abrir a conta é preciso estar conectado.';
  UI.MSG_BLOQUEADO = 'Este computador foi bloqueado pelo computador principal da conta.';
  // A nuvem não diz qual dos dois (a sessão é apagada nos dois casos): a mensagem cita os dois.
  UI.MSG_SESSAO_EXPIRADA = 'A senha foi trocada ou este computador foi removido da conta. Entre de novo.';
  UI.MSG_APARELHO_REMOVIDO = 'Este computador foi removido da conta. Para usar de novo, entre com a senha.';
  const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const emailValido = (s) => RE_EMAIL.test(String(s || '').trim()) && String(s).trim().length <= 254;

  /**
   * Campo de 6 números. Só aceita dígitos ("123 456" ou "123-456" colado vira "123456"). `aoCompletar(valor)` é
   * chamado quando o 6º número entra (digitado ou colado) — a tela envia sozinha, sem precisar do Enter.
   */
  function campoCodigo({ rotulo, nome = 'codigo', pin = false, dica, aoCompletar }) {
    const input = h('input', {
      name: nome, type: pin ? 'password' : 'text', class: ['entrada-codigo', pin && 'entrada-pin'],
      placeholder: pin ? '••••••' : '6 números',
      // maxlength folgado: colar a linha do e-mail ("Código: 123456", 14 letras) era cortado em 12 e virava "1234".
      attrs: { inputmode: 'numeric', maxlength: 64, autocomplete: pin ? 'off' : 'one-time-code', spellcheck: 'false', 'aria-label': rotulo },
    });
    let antes = '', enviouEm = 0;
    input.addEventListener('input', () => {
      const todos = input.value.replace(/\D/g, '');
      const v = todos.slice(0, 6);
      if (v !== input.value) input.value = v;
      // Colou MAIS de 6 números ("1234567"): ficam os 6 primeiros, mas não envia sozinho — gastaria uma das 5
      // tentativas (ou entraria no perfil) com um número que a pessoa não conferiu. Enter envia.
      const completou = v.length === 6 && antes.length < 6 && todos.length === 6;
      antes = v;
      if (completou && aoCompletar) { enviouEm = Date.now(); aoCompletar(v); }
    });
    // Enter logo depois do 6º número (costume de quem digita): o envio já saiu sozinho. Se a resposta (erro) chegou
    // antes do Enter, o campo já estava limpo e o Enter trocava "Código incorreto. Restam 4 tentativas." por
    // "Digite os 6 números...". Campo vazio + Enter até 2 s depois do envio automático não faz nada.
    if (aoCompletar) input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !input.value && Date.now() - enviouEm < 2000) e.preventDefault(); });
    // Limpo por código (erro: o campo é esvaziado para digitar de novo): o próximo 6º número envia de novo.
    input.limpar = () => { input.value = ''; antes = ''; };
    return h('label', { class: ['campo', 'campo-codigo'] }, h('span', { class: 'rotulo', text: rotulo }), input, dica ? h('span', { class: 'dica', text: dica }) : null);
  }

  const doisDig = (n) => String(n).padStart(2, '0');
  /** "14:32" no relógio deste computador. */
  function horaCurta(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '' : `${doisDig(d.getHours())}:${doisDig(d.getMinutes())}`;
  }

  /**
   * Contagem até um prazo, escrita em `el`: "O código vale por mais 14 min (até 14:32)" / "… 40 s". Quando acaba:
   * `fim` e `aoAcabar()` (uma vez). → {definir(iso), parar()}. Para sozinha quando o `el` sai da tela.
   */
  function contagem(el, expiraIso, { prefixo = 'Vale por mais', fim = 'O prazo acabou.', aoAcabar } = {}) {
    let alvo = Date.parse(expiraIso);
    let timer = null, acabou = false, entrou = false;
    function tique() {
      if (el.isConnected) entrou = true;
      else if (entrou) { parar(); return; }
      if (!Number.isFinite(alvo)) { el.hidden = true; return; }
      el.hidden = false;
      const r = alvo - Date.now();
      el.classList.toggle('contagem-fim', r <= 0);
      if (r <= 0) {
        el.textContent = fim;
        if (!acabou) { acabou = true; if (aoAcabar) aoAcabar(); }
        return;
      }
      const s = Math.ceil(r / 1000);
      el.textContent = `${prefixo} ${s >= 60 ? Math.ceil(s / 60) + ' min' : s + ' s'} (até ${horaCurta(alvo)})`;
    }
    function parar() { clearInterval(timer); timer = null; }
    tique();
    timer = setInterval(tique, 1000);
    return {
      definir(iso) { alvo = Date.parse(iso); acabou = false; if (!timer) timer = setInterval(tique, 1000); tique(); },
      parar,
    };
  }

  /** Botão "Reenviar" parado por `segundos` (o texto mostra quanto falta). → função que cancela a espera. */
  function esperaReenvio(btn, segundos = 30) {
    const span = btn.querySelector('span') || btn;
    const original = btn.dataset.texto || span.textContent;
    btn.dataset.texto = original;
    let n = segundos;
    const mostrar = () => { span.textContent = `${original} (${n} s)`; };
    btn.disabled = true; mostrar();
    const t = setInterval(() => {
      n -= 1;
      if (n <= 0 || !btn.isConnected) { cancelar(); return; }
      mostrar();
    }, 1000);
    function cancelar() { clearInterval(t); btn.disabled = false; span.textContent = original; }
    return cancelar;
  }

  const tentativas = (n) => (n === 1 ? 'Resta 1 tentativa.' : `Restam ${n} tentativas.`);
  /** Texto curto para os erros de código do e-mail (nunca o código técnico). */
  function textoErroCodigo(err) {
    const c = err && err.codigo;
    const d = (err && err.dados) || {};
    if (c === 'CODIGO_INCORRETO' && typeof d.tentativas_restantes === 'number') {
      return d.tentativas_restantes > 0 ? `Código incorreto. ${tentativas(d.tentativas_restantes)}` : 'Código incorreto. Peça um código novo em "Reenviar código".';
    }
    if (c === 'CODIGO_EXPIRADO') return 'O código venceu. Peça um código novo em "Reenviar código".';
    if (c === 'MUITAS_TENTATIVAS') return (err && err.message) || 'Muitas tentativas. Peça um código novo.';
    if (c === 'SEM_INTERNET') return (err && err.message) || 'Sem internet. Conecte-se e tente de novo.';
    return (err && err.message) || 'Algo deu errado. Tente de novo.';
  }
  /** Texto curto para os erros do PIN. */
  function textoErroPin(err) {
    const c = err && err.codigo;
    const d = (err && err.dados) || {};
    if (c === 'PIN_INCORRETO') return typeof d.tentativas_restantes === 'number' && d.tentativas_restantes > 0 ? `PIN incorreto. ${tentativas(d.tentativas_restantes)}` : 'PIN incorreto.';
    if (c === 'PERFIL_TRAVADO') {
      const hora = d.travado_ate ? horaCurta(d.travado_ate) : '';
      return hora ? `Perfil travado até ${hora} depois de 5 PINs errados. Espere ou use "Esqueci meu PIN".` : 'Perfil travado por 15 minutos depois de 5 PINs errados. Espere ou use "Esqueci meu PIN".';
    }
    if (c === 'SEM_INTERNET') return 'Sem internet. Para usar um perfil com PIN é preciso estar conectado.';
    if (c === 'PIN_INVALIDO') return 'O PIN precisa ter 6 números.';
    return (err && err.message) || 'Algo deu errado. Tente de novo.';
  }

  /** Mostra o erro na caixa com botões de ação (ex.: "Tentar de novo"). acoes: [{texto, fn, icone}] */
  function erroComAcao(caixa, msg, acoes = []) {
    limpar(caixa);
    caixa.hidden = !msg;
    if (!msg) return;
    caixa.append(h('span', { text: msg }));
    if (acoes.length) {
      caixa.classList.add('msg-erro-acoes');
      caixa.append(h('span', { class: 'msg-erro-botoes' }, acoes.map((a) => botao({ texto: a.texto, icone: a.icone, classe: 'btn-sec btn-peq', aoClicar: a.fn }))));
    } else caixa.classList.remove('msg-erro-acoes');
  }

  /** Caixa de marcar ("Manter conectado neste computador"). */
  function marcar({ nome, texto, marcado = false, dica }) {
    const inp = h('input', { type: 'checkbox', name: nome, checked: !!marcado });
    return h('div', { class: 'marcar' },
      h('label', { class: 'check' }, inp, h('span', { class: 'check-caixa' }, icone('check', 12)), h('span', { text: texto })),
      dica ? h('span', { class: 'dica', text: dica }) : null);
  }

  /** Modal só de aviso, com botões. acoes: [{texto, classe, fn}] (o 1º recebe o foco). → modal */
  function avisoModal({ titulo, mensagem, icone: ic = 'alerta', perigo = false, acoes = [{ texto: 'Entendi', classe: 'btn-pri' }] }) {
    let m;
    const bts = acoes.map((a, i) => botao({ texto: a.texto, classe: a.classe || (i === 0 ? 'btn-pri' : 'btn-sec'), attrs: i === 0 ? { 'data-foco': '' } : null, aoClicar: () => { m.fechar(); if (a.fn) a.fn(); } }));
    m = abrirModal({ titulo, icone: ic, largura: 'p', classe: perigo ? 'modal-perigo' : '', corpo: h('p', { class: 'texto-modal', text: mensagem }), rodape: bts.slice().reverse() });
    return m;
  }

  Object.assign(UI, { campoCodigo, contagem, esperaReenvio, textoErroCodigo, textoErroPin, erroComAcao, marcar, avisoModal, horaCurta, emailValido });
})();
