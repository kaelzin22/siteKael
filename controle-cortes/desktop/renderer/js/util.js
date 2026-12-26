// Utilidades da interface: criação de elementos (sempre com textContent), formatos pt-BR,
// toasts, modais, confirmação, autocompletar.
'use strict';
(function () {
  const UI = window.UI;
  const icone = UI.icone;
  UI.NOME_APP = 'BN ESTOQUE';

  // ---------- Criação de elementos (nunca innerHTML com dados) ----------
  // h('div', {class:'x', on:{click:fn}, attrs:{type:'button'}, data:{id:1}, text:'...'}, filhos...)
  function h(tag, props, ...filhos) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
        else if (k === 'data') for (const [dk, dv] of Object.entries(v)) el.dataset[dk] = dv;
        else if (k === 'attrs') for (const [ak, av] of Object.entries(v)) { if (av != null && av !== false) el.setAttribute(ak, av === true ? '' : av); }
        else if (k in el && typeof v !== 'string') el[k] = v;
        else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'type' || k === 'placeholder' || k === 'name' || k === 'title' || k === 'id' || k === 'htmlFor') el[k] = v;
        else el.setAttribute(k, v);
      }
    }
    anexar(el, filhos);
    return el;
  }
  function anexar(el, filhos) {
    for (const f of filhos.flat(Infinity)) {
      if (f == null || f === false || f === true) continue;
      el.appendChild(f instanceof Node ? f : document.createTextNode(String(f)));
    }
    return el;
  }
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  function limpar(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Formatos ----------
  const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  // Vencimento da assinatura é contado no dia de Brasília (nuvem e núcleo também): com o computador em outro fuso
  // (Manaus, Acre, Windows em outro país) o "vence hoje"/"vencida" da tela não pode discordar do aviso e da licença.
  const fmtBrasil = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
  const hojeBrasil = () => fmtBrasil.format(new Date());
  // Data e hora (ex.: criado_em "2026-12-25T01:30:00Z") vira o dia DESTE computador: cortar o texto dava o dia em UTC
  // (criado às 22:30 em Brasília aparecia com a data de amanhã).
  const fmtData = (iso) => {
    if (!iso) return '—';
    const s = String(iso);
    if (s.length > 10 && s[10] === 'T') { const d = new Date(s); if (!isNaN(d)) return d.toLocaleDateString('pt-BR'); }
    return s.slice(0, 10).split('-').reverse().join('/');
  };
  // Data e hora no horário de Brasília ("27/12 14:30"): fim do teste grátis (a nuvem conta com o relógio dela, em hora).
  const fmtHoraBr = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const fmtDataHoraBrasil = (iso) => {
    const d = new Date(iso); if (!iso || isNaN(d)) return '—';
    const p = Object.fromEntries(fmtHoraBr.formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.day}/${p.month} ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
  };
  const fmtDataHora = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso); if (isNaN(d)) return '—';
    return d.toLocaleDateString('pt-BR') + ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  };
  const fmtNum = (n) => Number(n || 0).toLocaleString('pt-BR');
  // "1 produto" / "2 produtos"; palavra terminada em "m" faz o plural em "ns" ("1 item" / "3 itens", nunca "items").
  // Frases ("produto restaurado") passam o plural pronto.
  const plural = (n, um, varios = /m$/.test(um) ? um.slice(0, -1) + 'ns' : um + 's') => `${fmtNum(n)} ${Number(n) === 1 ? um : varios}`;
  const fmtReal = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const lerValor = (s) => {
    const t = String(s ?? '').trim().replace(/\s|R\$/gi, '');
    // Só dígitos, ponto e vírgula (nada de letras, sinal, "1e3" ou "0x1F").
    if (!/^[\d.,]*\d[\d.,]*$/.test(t)) return NaN;
    // No máximo 2 casas de centavos e ponto só como milhar antes da vírgula: "1,234.56" (formato americano) virava
    // R$ 1,23, "0.001" virava R$ 1,00 e "12,345" era arredondado sem aviso — agora são recusados (a pessoa corrige).
    let n;
    if (/^(\d*|\d{1,3}(\.\d{3})+),\d{0,2}$/.test(t)) n = Number(t.replace(/\./g, '').replace(',', '.')); // "1.234,56" → 1234.56
    else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) n = Number(t.replace(/\./g, '')); // "1.234" → 1234 (ponto de milhar)
    else if (/^\d*\.?\d{0,2}$/.test(t)) n = Number(t); // "12.50" → 12.5
    else return NaN;
    return Number.isFinite(n) ? n : NaN;
  };
  // Nome feito só de caracteres invisíveis (largura zero, marcas de direção, preenchimentos) conta como vazio:
  // senão a conta/perfil/cliente ficava salvo com um nome em branco na tela.
  const temTexto = (s) => String(s ?? '').replace(/[\s\p{Cc}\p{Cf}\u115F\u1160\u2800\u3164\uFFA0]/gu, '') !== '';
  const paraCentavos = (s) => { const n = lerValor(s); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN; };
  const valorParaCampo = (c) => (Number(c || 0) / 100).toFixed(2).replace('.', ',');
  const diasEntre = (a, b) => Math.round((Date.parse(b + 'T12:00:00') - Date.parse(a + 'T12:00:00')) / 86400000);
  const diasEmEstoque = (c) => Math.max(0, diasEntre(c.data_entrada, c.data_saida || hoje()));
  const totalCorte = (c) => (c.valor_total_centavos != null ? c.valor_total_centavos : c.total_pecas * c.valor_peca_centavos);

  // ---------- Validade do produto (opcional) ----------
  // Mesmos limites do núcleo (lib/corte.js). Os dias contam no dia DESTE computador, como "dias em estoque".
  const VALIDADE_MIN = '2000-01-01', VALIDADE_MAX = '2100-12-31';
  const VALIDADE_ALERTA_DIAS = 7; // "vence em até 7 dias" (inclui hoje): laranja na lista e entra no alerta
  /** {dias, texto, classe} da validade de um produto (null se não tem). dias < 0 = já venceu. */
  function situacaoValidade(c) {
    if (!c || !c.data_validade) return null;
    const dias = diasEntre(hoje(), c.data_validade);
    const texto = dias < 0 ? `Vencido há ${plural(-dias, 'dia')}` : dias === 0 ? 'Vence hoje' : `Vence em ${plural(dias, 'dia')}`;
    return { dias, texto, classe: ['dias', 'dias-validade', dias < 0 && 'dias-muito', dias >= 0 && dias <= VALIDADE_ALERTA_DIAS && 'dias-medio'] };
  }
  /**
   * Resumo da validade dos produtos EM ESTOQUE: os que têm validade em ordem (vencidos primeiro, o mais antigo
   * antes; depois "vence hoje"; depois os próximos, o mais perto antes) e os contadores.
   */
  function resumoValidade(lista) {
    let vencidos = 0, ate7 = 0, semValidade = 0;
    const comValidade = [];
    for (const c of lista || []) {
      if (c.data_saida) continue;
      if (!c.data_validade) { semValidade++; continue; }
      comValidade.push(c);
      const d = diasEntre(hoje(), c.data_validade);
      if (d < 0) vencidos++; else if (d <= VALIDADE_ALERTA_DIAS) ate7++;
    }
    comValidade.sort((a, b) => a.data_validade.localeCompare(b.data_validade) || String(a.cliente).localeCompare(String(b.cliente), 'pt-BR')
      || String(a.referencia).localeCompare(String(b.referencia), 'pt-BR') || String(a.criado_em || '').localeCompare(String(b.criado_em || '')));
    return { vencidos, ate7, semValidade, comValidade, emAlerta: vencidos + ate7 };
  }
  const textoVencidos = (r) => plural(r.vencidos, 'vencido');
  const textoAte7 = (r) => `${fmtNum(r.ate7)} ${r.ate7 === 1 ? 'vence' : 'vencem'} em até ${VALIDADE_ALERTA_DIAS} dias`;
  // Letras por "caractere que a pessoa vê": nome com emoji ("😀 Zé") ou acento decomposto não pode virar meio
  // caractere (um "�" no círculo do perfil).
  const segmentador = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('pt-BR', { granularity: 'grapheme' }) : null;
  const letras = (s) => (segmentador ? [...segmentador.segment(s)].map((x) => x.segment) : Array.from(s));
  const iniciais = (nome) => {
    const p = String(nome || '?').trim().split(/\s+/).filter(Boolean).map(letras);
    return ((p[0] || ['?'])[0] + (p.length > 1 ? p[p.length - 1][0] : (p[0] || [])[1] || '')).toUpperCase();
  };
  // Datas do calendário: 31/01 + 1 mês = 28/02 (último dia do mês), não 03/03.
  const somarMeses = (iso, n) => {
    const [a, m, d] = String(iso || hoje()).split('-').map(Number);
    const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
    alvo.setUTCDate(Math.min(d, new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate()));
    return alvo.toISOString().slice(0, 10);
  };
  // QA 27 (decisão do dono): a mensalidade e o "+1 mês" do admin valem 30 dias exatos (como a nuvem).
  const DIAS_MENSALIDADE = 30;
  const somarDias = (iso, n) => { const d = new Date(String(iso || hoje()) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const tempoAtras = (iso) => {
    if (!iso) return 'nunca';
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'agora mesmo';
    if (s < 3600) return `há ${Math.round(s / 60)} min`;
    if (s < 86400) return `há ${Math.round(s / 3600)} h`;
    const d = Math.round(s / 86400); return d === 1 ? 'ontem' : `há ${fmtNum(d)} dias`;
  };
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  // ---------- Botões e campos ----------
  function botao({ texto, icone: ic, classe = 'btn-sec', tipo = 'button', aoClicar, titulo, attrs } = {}) {
    return h('button', { class: ['btn', classe], type: tipo, title: titulo, on: aoClicar ? { click: aoClicar } : null, attrs },
      ic ? icone(ic, 18) : null, texto ? h('span', { text: texto }) : null);
  }
  function ocupado(btn, sim) {
    if (!btn) return;
    btn.disabled = !!sim; btn.classList.toggle('ocupado', !!sim);
  }
  // campo({rotulo, nome, tipo, valor, ...}) → <label class="campo">
  function campo({ rotulo, nome, tipo = 'text', valor, placeholder, dica, attrs = {}, classe, prefixo, icone: ic }) {
    const input = tipo === 'textarea'
      ? h('textarea', { name: nome, placeholder, attrs: { rows: 2, ...attrs } })
      : h('input', { name: nome, type: tipo, placeholder, attrs: { autocomplete: 'off', spellcheck: 'false', ...attrs } });
    if (valor != null) input.value = valor;
    const caixa = (prefixo || ic)
      ? h('div', { class: 'entrada-com-prefixo' }, ic ? h('span', { class: 'prefixo-ic' }, icone(ic, 17)) : h('span', { class: 'prefixo', text: prefixo }), input)
      : input;
    return h('label', { class: ['campo', classe] }, h('span', { class: 'rotulo', text: rotulo }), caixa, dica ? h('span', { class: 'dica', text: dica }) : null);
  }
  function campoSenha({ rotulo, nome, placeholder, autocomplete = 'current-password', dica }) {
    const input = h('input', { name: nome, type: 'password', placeholder, attrs: { autocomplete, spellcheck: 'false' } });
    const olho = h('button', { class: 'olho', type: 'button', title: 'Mostrar senha', attrs: { tabindex: '-1', 'aria-label': 'Mostrar senha' } }, icone('olho', 17));
    olho.addEventListener('click', () => {
      const ver = input.type === 'password'; input.type = ver ? 'text' : 'password';
      limpar(olho).appendChild(icone(ver ? 'olhoFechado' : 'olho', 17)); olho.title = ver ? 'Esconder senha' : 'Mostrar senha';
    });
    return h('label', { class: 'campo' }, h('span', { class: 'rotulo', text: rotulo }),
      h('div', { class: 'entrada-senha' }, input, olho), dica ? h('span', { class: 'dica', text: dica }) : null);
  }
  // Campo de data sempre em dd/mm/aaaa (independe do idioma do Windows).
  // O valor ISO (AAAA-MM-DD) fica num <input type=date> escondido com o "nome", usado pelos formulários
  // e pelo calendário (botão). Para mudar o valor por código: inp.value = iso; inp.dispatchEvent(new Event('change')).
  function campoData({ rotulo, nome, valor, classe, min, max }) {
    const iso = h('input', { type: 'date', name: nome, class: 'data-iso', attrs: { tabindex: '-1', 'aria-hidden': 'true', min, max } });
    const txt = h('input', { type: 'text', class: 'data-txt', placeholder: 'dd/mm/aaaa', attrs: { inputmode: 'numeric', maxlength: 10, autocomplete: 'off', 'aria-label': rotulo } });
    const bCal = h('button', { class: 'data-cal', type: 'button', title: 'Abrir calendário', attrs: { 'aria-label': 'Abrir calendário' } }, icone('calendario', 17));
    // Dígitos do texto antes desta digitação (para saber se o Backspace/Delete só apagou uma barra).
    let digitosAntes = '';
    const paraTxt = () => { txt.value = iso.value ? fmtData(iso.value) : ''; digitosAntes = txt.value.replace(/\D/g, ''); };
    function lerTxt() {
      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(txt.value);
      if (!m) { iso.value = ''; return; }
      const v = `${m[3]}-${m[2]}-${m[1]}`;
      const d = new Date(v + 'T00:00:00Z'); // em UTC: meio-dia local já é outro dia em UTC+13/+14 e UTC−12
      iso.value = !isNaN(d) && d.toISOString().slice(0, 10) === v ? v : '';
    }
    txt.addEventListener('input', (e) => {
      // Corrigir no meio pelo teclado (setas + Backspace no dia): o "2/12/2026" que sobrava virava "02/12/2026" e o
      // cursor pulava para o fim — o número digitado em seguida não entrava (campo cheio). Agora apagar não completa
      // com zero e o cursor fica onde a pessoa estava (contado em dígitos).
      const apagando = !!(e && typeof e.inputType === 'string' && e.inputType.startsWith('delete'));
      const noFim = txt.selectionStart == null || txt.selectionEnd === txt.value.length;
      let antes = txt.value.slice(0, txt.selectionStart == null ? txt.value.length : txt.selectionStart).replace(/\D/g, '').length;
      // Data colada com separadores ("2026-12-05" ou "5/12/2026"): só os dígitos virava "20/26/1205" / "51/22/026".
      const iso8601 = apagando ? null : /^\s*(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s*$/.exec(txt.value);
      const dma = apagando ? null : /^\s*(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\s*$/.exec(txt.value);
      const dois = (s) => s.padStart(2, '0');
      if (iso8601) txt.value = `${dois(iso8601[3])}/${dois(iso8601[2])}/${iso8601[1]}`;
      else if (dma) txt.value = `${dois(dma[1])}/${dois(dma[2])}/${dma[3]}`;
      let d = txt.value.replace(/\D/g, '');
      // Backspace logo depois de uma barra (ou Delete logo antes dela): a barra volta sozinha — apaga o número vizinho.
      if (apagando && d === digitosAntes) {
        if (e.inputType === 'deleteContentBackward' && antes > 0) { d = d.slice(0, antes - 1) + d.slice(antes); antes -= 1; }
        else if (e.inputType === 'deleteContentForward') d = d.slice(0, antes) + d.slice(antes + 1);
      }
      d = d.slice(0, 8);
      txt.value = d.length > 4 ? `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}` : d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
      digitosAntes = d;
      if (!iso8601 && !dma && !noFim && document.activeElement === txt) {
        let pos = 0;
        for (let n = 0; pos < txt.value.length && n < antes; pos++) if (/\d/.test(txt.value[pos])) n++;
        txt.setSelectionRange(pos, pos);
      }
      lerTxt(); iso.dispatchEvent(new Event('input', { bubbles: true }));
    });
    txt.addEventListener('focus', () => { digitosAntes = txt.value.replace(/\D/g, ''); });
    txt.addEventListener('blur', () => { if (iso.value) paraTxt(); });
    iso.addEventListener('change', paraTxt);
    // O mouse clica direto no <input type=date> invisível que fica sobre o botão (ver style.css).
    // O botão continua para o teclado (Tab + Enter).
    bCal.addEventListener('click', () => { try { iso.showPicker(); } catch { txt.focus(); } });
    iso.addEventListener('click', (e) => e.stopPropagation()); // não deixa o <label> mandar o foco para o texto
    if (valor) iso.value = valor;
    paraTxt();
    return h('label', { class: ['campo', classe] }, h('span', { class: 'rotulo', text: rotulo }),
      h('div', { class: 'entrada-data' }, txt, iso, bCal));
  }
  function focar(form, nome) { const el = form[nome]; if (!el) return; if (el.classList.contains('data-iso')) el.parentNode.querySelector('.data-txt').focus(); else el.focus(); }
  function definirData(input, iso) { input.value = iso || ''; input.dispatchEvent(new Event('change')); }

  function caixaErro() { return h('p', { class: 'msg-erro', attrs: { role: 'alert' }, hidden: true }); }
  function mostrarErro(el, msg) { el.textContent = msg || ''; el.hidden = !msg; }
  function selo(texto, tipo) { return h('span', { class: ['selo', 'selo-' + tipo] }, h('span', { class: 'ponto' }), texto); }
  function seloCorte(c) { return c.data_saida ? selo('Saiu em ' + fmtData(c.data_saida), 'saiu') : selo('Em estoque', 'estoque'); }
  function avatar(nome, classe = '') { return h('span', { class: ['avatar', classe], attrs: { 'aria-hidden': 'true' }, text: iniciais(nome) }); }
  function estadoVazio({ icone: ic = 'vazio', titulo, texto, acao }) {
    return h('div', { class: 'vazio' }, h('div', { class: 'vazio-ic' }, icone(ic, 28)), h('strong', { text: titulo }), texto ? h('p', { text: texto }) : null, acao || null);
  }
  function carregando(texto = 'Carregando...') { return h('div', { class: 'carregando' }, h('span', { class: 'giro' }), h('span', { text: texto })); }
  function chave({ ligado, aoMudar, rotulo }) {
    const inp = h('input', { type: 'checkbox', checked: !!ligado, attrs: { role: 'switch', 'aria-label': rotulo || 'Ligar ou desligar' } });
    if (aoMudar) inp.addEventListener('change', () => aoMudar(inp.checked, inp));
    return h('label', { class: 'chave' }, inp, h('span', { class: 'trilho' }, h('span', { class: 'bolinha' })));
  }

  // ---------- Toasts ----------
  function toast(msg, tipo = 'ok') {
    let pilha = $('#toasts');
    if (!pilha) { pilha = h('div', { id: 'toasts', attrs: { 'aria-live': 'polite' } }); document.body.appendChild(pilha); }
    const ic = tipo === 'erro' ? 'alerta' : tipo === 'info' ? 'info' : 'ok';
    const t = h('div', { class: ['toast', 'toast-' + tipo] }, icone(ic, 18), h('span', { text: msg }));
    pilha.appendChild(t);
    requestAnimationFrame(() => t.classList.add('visivel'));
    // Mensagem longa fica mais tempo na tela (dá tempo de ler).
    const ms = Math.min(9000, Math.max(tipo === 'erro' ? 5000 : 3200, String(msg).length * 55));
    setTimeout(() => { t.classList.remove('visivel'); setTimeout(() => t.remove(), 300); }, ms);
  }

  // ---------- Modais ----------
  const modaisAbertos = [];
  let numModal = 0; // id do título (nome do diálogo para o leitor de tela)
  const focaveis = (el) => [...el.querySelectorAll('button, input, textarea, select, a[href], [tabindex]')]
    .filter((x) => x.tabIndex >= 0 && !x.disabled && x.getClientRects().length);
  document.addEventListener('keydown', (e) => {
    if (!modaisAbertos.length) return;
    const m = modaisAbertos[modaisAbertos.length - 1];
    if (e.key === 'Escape') { if (m.fecharComEsc) m.fechar(); return; }
    // Tab fica dentro do modal de cima (não chega aos botões e campos por trás dele).
    if (e.key === 'Tab') {
      const l = focaveis(m.el);
      const i = l.indexOf(document.activeElement);
      if (!l.length) { e.preventDefault(); m.el.focus(); }
      else if (e.shiftKey && i <= 0) { e.preventDefault(); l[l.length - 1].focus(); }
      else if (!e.shiftKey && (i < 0 || i === l.length - 1)) { e.preventDefault(); l[0].focus(); }
    }
  });
  // Enter SEGURADO (repetição automática do teclado): o 1º Enter abre a confirmação com o foco no "Excluir"/"Desconectar"
  // e a repetição do mesmo Enter confirmava sozinha (excluía corte/perfil, desconectava o computador). A repetição não
  // aciona nada; soltar e apertar de novo, sim. Numa caixa de texto de várias linhas a repetição continua valendo.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.repeat && !(e.target && e.target.tagName === 'TEXTAREA')) e.preventDefault();
  }, true);
  // Foco que vai parar atrás do modal (clique, timer de uma tela por trás) volta para o modal: Enter não age por trás.
  document.addEventListener('focusin', (e) => {
    const m = modaisAbertos[modaisAbertos.length - 1];
    if (m && !m.fundo.contains(e.target)) m.el.focus();
  });
  // abrirModal({titulo, subtitulo, icone, corpo: Node, rodape: Node[], largura:'p'|'m'|'g', aoFechar})
  function abrirModal({ titulo, subtitulo, icone: ic, corpo, rodape, largura = 'm', aoFechar, fecharComEsc = true, classe }) {
    const fundo = h('div', { class: 'modal-fundo' });
    const btnX = h('button', { class: 'modal-x', type: 'button', title: 'Fechar', attrs: { 'aria-label': 'Fechar' } }, icone('x', 18));
    const anterior = document.activeElement; // o foco volta para cá ao fechar
    const idTitulo = 'modal-titulo-' + (++numModal);
    const caixa = h('div', { class: ['modal', 'modal-' + largura, classe], attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': idTitulo, tabindex: '-1' } },
      h('div', { class: 'modal-topo' },
        ic ? h('div', { class: 'modal-ic' }, icone(ic, 20)) : null,
        h('div', { class: 'modal-titulos' }, h('h2', { text: titulo, attrs: { id: idTitulo } }), subtitulo ? h('p', { text: subtitulo }) : null),
        btnX),
      h('div', { class: 'modal-corpo' }, corpo),
      rodape && rodape.length ? h('div', { class: 'modal-rodape' }, rodape) : null);
    fundo.appendChild(caixa);
    const m = {
      el: caixa, fundo, fecharComEsc,
      fechar() {
        const i = modaisAbertos.indexOf(m); if (i < 0) return;
        modaisAbertos.splice(i, 1);
        fundo.classList.remove('visivel'); setTimeout(() => fundo.remove(), 160);
        // Devolve o foco a quem abriu (se ainda existe); senão, ao modal que ficou por baixo.
        const baixo = modaisAbertos[modaisAbertos.length - 1];
        // A lista foi redesenhada com o modal aberto (ex.: salvou a edição, chegou sincronização): a linha que
        // abriu o modal não existe mais — volta para a linha nova do mesmo corte (data-chave).
        let volta = anterior;
        if (volta && !volta.isConnected && volta.dataset && volta.dataset.chave) {
          volta = [...document.querySelectorAll('#raiz [data-chave]')].find((x) => x.dataset.chave === anterior.dataset.chave) || null;
        }
        if (fundo.contains(document.activeElement) || document.activeElement === document.body) {
          if (volta && volta.isConnected && volta !== document.body && (!baixo || baixo.fundo.contains(volta))) volta.focus();
          else if (baixo) baixo.el.focus();
          else if (fundo.contains(document.activeElement)) document.activeElement.blur();
        }
        if (aoFechar) aoFechar();
        if (!modaisAbertos.length) ouvintesFechou.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
      },
    };
    btnX.addEventListener('click', () => m.fechar());
    // Clique duplo no que abriu o modal (linha da lista, círculo da conta — costume do Windows): o 1º clique abre o
    // modal na hora e o 2º cai DENTRO dele, no que estiver naquele ponto (o "Dar baixa" do detalhe dava baixa sem
    // querer) ou no fundo escuro (o modal abria e fechava sozinho). Cliques que continuam uma sequência começada
    // FORA do modal (detail > 1 sem um 1º clique aqui) são ignorados; um clique duplo de verdade dentro dele vale.
    let cliqueProprio = false, ignorando = false;
    const ignorarDuplo = (e) => {
      if (e.type === 'mousedown') {
        ignorando = e.detail > 1 && !cliqueProprio;
        if (e.detail === 1) cliqueProprio = true;
      }
      if (ignorando) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    ['mousedown', 'mouseup', 'click', 'dblclick'].forEach((t) => fundo.addEventListener(t, ignorarDuplo, true));
    let apertouFora = false;
    fundo.addEventListener('mousedown', (e) => { apertouFora = e.target === fundo; });
    fundo.addEventListener('click', (e) => { if (e.target === fundo && apertouFora && fecharComEsc) m.fechar(); });
    document.body.appendChild(fundo);
    modaisAbertos.push(m);
    // Foco já na abertura (um Enter logo em seguida não pode agir na tela por trás).
    const foco = caixa.querySelector('[data-foco]') || caixa.querySelector('.modal-corpo input:not([type=checkbox]):not([readonly]):not([tabindex="-1"]), .modal-corpo textarea');
    // Sem campo: o foco fica no próprio modal (Enter não age em nada por trás; Tab vai para o 1º botão).
    (foco || caixa).focus();
    requestAnimationFrame(() => fundo.classList.add('visivel'));
    return m;
  }
  const ouvintesFechou = [];
  const aoFecharModais = (fn) => ouvintesFechou.push(fn); // chamado quando o último modal aberto fecha
  const temModalAberto = () => modaisAbertos.length > 0;
  // Lista redesenhada (sincronização) com o foco numa linha: devolve o foco à mesma linha (data-chave) depois.
  // A linha saiu da lista (baixa no Estoque, excluído): o foco vai para a linha que ficou no lugar dela.
  function guardarFocoLinha(container) {
    const a = document.activeElement;
    const chave = a && a !== container && container.contains(a) && a.dataset ? a.dataset.chave : null;
    const pos = chave ? [...container.querySelectorAll('[data-chave]')].indexOf(a) : -1;
    return () => {
      if (!chave) return;
      const linhas = [...container.querySelectorAll('[data-chave]')];
      const el = linhas.find((x) => x.dataset.chave === chave);
      if (el) { el.focus(); return; }
      if (pos >= 0 && linhas.length && (document.activeElement === document.body || !document.activeElement)) linhas[Math.min(pos, linhas.length - 1)].focus();
    };
  }
  function fecharTodosModais() { [...modaisAbertos].reverse().forEach((m) => m.fechar()); }
  // 2º clique de um clique duplo que COMEÇOU em outro botão (ex.: "Mostrar mais" desceu com a lista que cresceu,
  // "Excluir corte" fechou a confirmação e o detalhe): caiu numa linha da lista e abria outro corte. A linha só abre
  // com o 1º clique (um clique duplo na própria linha já abriu o corte no 1º). Teclado (Enter) chega com detail 0.
  const cliqueRepetido = (e) => !!(e && e.detail > 1);

  // confirmar({titulo, mensagem, textoOk, perigo}) → Promise<boolean>
  function confirmar({ titulo, mensagem, textoOk = 'Confirmar', perigo = false, icone: ic }) {
    return new Promise((resolve) => {
      let ok = false;
      const bOk = botao({ texto: textoOk, classe: perigo ? 'btn-perigo' : 'btn-pri', attrs: { 'data-foco': '' } });
      const bNao = botao({ texto: 'Cancelar', classe: 'btn-sec' });
      const m = abrirModal({
        titulo, icone: ic || (perigo ? 'alerta' : 'info'), largura: 'p', classe: perigo ? 'modal-perigo' : '',
        corpo: h('p', { class: 'texto-modal', text: mensagem }), rodape: [bNao, bOk],
        aoFechar: () => resolve(ok),
      });
      bNao.addEventListener('click', () => m.fechar());
      bOk.addEventListener('click', () => { ok = true; m.fechar(); });
    });
  }

  // pedirSenha({titulo, mensagem, textoOk, perigo, acao: async(senha)=>{}}) → Promise<boolean>
  function pedirSenha({ titulo, mensagem, textoOk = 'Confirmar', perigo = false, acao }) {
    return new Promise((resolve) => {
      // tarefa: ação em andamento. Fechou (Esc) antes de ela terminar: responde só quando terminar.
      let ok = false, tarefa = null, fechado = false;
      const cs = campoSenha({ rotulo: 'Senha', nome: 'senha', placeholder: 'Digite a senha' });
      const erro = caixaErro();
      const form = h('form', { class: 'form-modal' }, mensagem ? h('p', { class: 'texto-modal', text: mensagem }) : null, cs, erro);
      const bOk = botao({ texto: textoOk, classe: perigo ? 'btn-perigo' : 'btn-pri', tipo: 'submit' });
      bOk.setAttribute('form', 'f-senha-' + Date.now()); form.id = bOk.getAttribute('form');
      const bNao = botao({ texto: 'Cancelar' });
      const m = abrirModal({ titulo, icone: 'cadeado', largura: 'p', corpo: form, rodape: [bNao, bOk],
        aoFechar: () => { fechado = true; Promise.resolve(tarefa).catch(() => {}).then(() => resolve(ok)); } });
      bNao.addEventListener('click', () => m.fechar());
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const senha = form.senha.value;
        if (!senha) return mostrarErro(erro, 'Digite a senha.');
        mostrarErro(erro, ''); ocupado(bOk, true);
        tarefa = (async () => { await acao(senha); ok = true; })();
        try { await tarefa; m.fechar(); }
        catch (err) { if (fechado) toast(err.message, 'erro'); else { mostrarErro(erro, err.message); form.senha.select(); } }
        finally { ocupado(bOk, false); }
      });
    });
  }

  // ---------- Autocompletar ----------
  // Igual ao núcleo (lib/corte.js normalizar): espaços repetidos contam como um ("Loja  Bela" = "Loja Bela").
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  function autocompletar(input, obterLista, aoEscolher) {
    const lista = h('ul', { class: 'auto-lista', hidden: true, attrs: { role: 'listbox' } });
    input.setAttribute('autocomplete', 'off');
    const envolve = h('div', { class: 'auto' });
    input.parentNode.insertBefore(envolve, input); envolve.appendChild(input); envolve.appendChild(lista);
    let itens = [], ativo = -1;
    function escolher(v) { input.value = v; fechar(); input.dispatchEvent(new Event('input', { bubbles: true })); if (aoEscolher) aoEscolher(v); }
    function fechar() { lista.hidden = true; ativo = -1; }
    function marcar() { [...lista.children].forEach((li, i) => li.classList.toggle('ativo', i === ativo)); }
    function abrir() {
      const q = norm(input.value);
      const todos = obterLista() || [];
      itens = todos.filter((c) => !q || norm(c).includes(q)).filter((c) => norm(c) !== q).slice(0, 8);
      limpar(lista);
      if (!itens.length) return fechar();
      itens.forEach((c) => lista.appendChild(h('li', { attrs: { role: 'option' }, on: { mousedown: (e) => { e.preventDefault(); escolher(c); } } }, icone('predio', 15), h('span', { text: c }))));
      lista.hidden = false; ativo = -1;
    }
    input.addEventListener('input', (e) => { if (e.isTrusted !== false && document.activeElement === input) abrir(); });
    input.addEventListener('click', abrir);
    // Formulário limpo (registrou com Enter no Cliente, "Limpar campos"): o foco fica no campo e a lista antiga
    // continuava aberta sobre o campo vazio.
    if (input.form) input.form.addEventListener('reset', fechar);
    input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) fechar(); }, 120));
    input.addEventListener('keydown', (e) => {
      // Seta para baixo com a lista fechada (campo vazio, ou depois do Esc) abre as sugestões, como o clique do mouse
      // no campo: só pelo teclado não havia como ver os clientes sem digitar.
      if (lista.hidden && e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey) {
        abrir();
        if (!lista.hidden) { e.preventDefault(); ativo = 0; marcar(); }
        return;
      }
      if (lista.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); ativo = Math.min(itens.length - 1, ativo + 1); marcar(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); ativo = Math.max(0, ativo - 1); marcar(); }
      else if (e.key === 'Enter' && ativo >= 0) { e.preventDefault(); escolher(itens[ativo]); }
      else if (e.key === 'Escape') { e.stopPropagation(); fechar(); }
    });
    return { fechar };
  }

  async function copiarTexto(texto) {
    // Num iframe de outra origem (demonstração) a área de transferência é bloqueada pela política da página:
    // nem tenta (o navegador registraria um erro no console) e vai direto para o modo antigo.
    const politica = document.permissionsPolicy || document.featurePolicy;
    try {
      if (!navigator.clipboard || (politica && politica.allowsFeature && !politica.allowsFeature('clipboard-write'))) throw new Error('sem clipboard');
      await navigator.clipboard.writeText(texto); return true;
    } catch {
      const t = h('textarea', { class: 'fora-da-tela' }); t.value = texto; document.body.appendChild(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch {} t.remove(); return ok;
    }
  }

  Object.assign(UI, {
    h, anexar, $, $$, limpar, esc, hoje, hojeBrasil, fmtData, fmtDataHora, fmtDataHoraBrasil, fmtNum, plural, fmtReal, lerValor, temTexto, paraCentavos, valorParaCampo,
    diasEntre, diasEmEstoque, totalCorte, VALIDADE_MIN, VALIDADE_MAX, VALIDADE_ALERTA_DIAS, situacaoValidade, resumoValidade, textoVencidos, textoAte7, iniciais, somarMeses, somarDias, DIAS_MENSALIDADE, tempoAtras, debounce, botao, ocupado, campo, campoSenha,
    campoData, definirData, focar, caixaErro, mostrarErro, selo, seloCorte, avatar, estadoVazio, carregando, chave, toast, abrirModal, fecharTodosModais, aoFecharModais, temModalAberto, guardarFocoLinha,
    confirmar, pedirSenha, autocompletar, copiarTexto, norm, cliqueRepetido,
  });
})();
