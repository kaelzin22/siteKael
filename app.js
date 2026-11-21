'use strict';

/* =========================================================
   Minhas Finanças — assistente pessoal com registro por voz
   Dados salvos localmente (localStorage) no próprio aparelho.
   ========================================================= */

const STORE_KEY = 'financas.v1';

const CATEGORIES = {
  despesa: [
    { id: 'alimentacao', name: 'Comida', icon: '🍔' },
    { id: 'mercado', name: 'Mercado', icon: '🛒' },
    { id: 'transporte', name: 'Transporte', icon: '🚗' },
    { id: 'moradia', name: 'Casa', icon: '🏠' },
    { id: 'saude', name: 'Saúde', icon: '💊' },
    { id: 'vestuario', name: 'Vestuário', icon: '👕' },
    { id: 'lazer', name: 'Lazer', icon: '🎉' },
    { id: 'educacao', name: 'Educação', icon: '📚' },
    { id: 'assinaturas', name: 'Assinaturas', icon: '📺' },
    { id: 'outros', name: 'Outros', icon: '📦' },
  ],
  receita: [
    { id: 'salario', name: 'Salário', icon: '💼' },
    { id: 'freela', name: 'Freela', icon: '💻' },
    { id: 'vendas', name: 'Vendas', icon: '🏷️' },
    { id: 'presente', name: 'Presente', icon: '🎁' },
    { id: 'outros_in', name: 'Outros', icon: '💰' },
  ],
};
const ACCOUNTS = { banco: { name: 'Banco', icon: '🏦' }, especie: { name: 'Espécie', icon: '💵' } };

// Palavras-chave para a categoria (sem acento, minúsculas)
const CATEGORY_KEYWORDS = {
  mercado: ['mercado', 'supermercado', 'feira', 'hortifruti', 'atacadao', 'acougue', 'sacolao', 'compras do mes'],
  alimentacao: ['comida', 'almoco', 'janta', 'jantar', 'lanche', 'cafe', 'restaurante', 'ifood', 'pizza', 'hamburguer', 'padaria', 'pao', 'acai', 'sorvete', 'marmita', 'salgado', 'churrasco', 'refrigerante', 'agua de coco', 'doce', 'delivery', 'sushi', 'pastel', 'cerveja'],
  transporte: ['uber', '99', 'taxi', 'gasolina', 'combustivel', 'etanol', 'alcool', 'onibus', 'metro', 'passagem', 'estacionamento', 'pedagio', 'oficina', 'mecanico', 'carro', 'moto', 'trem', 'ipva', 'lavagem', 'pneu'],
  moradia: ['aluguel', 'luz', 'energia', 'agua', 'internet', 'condominio', 'gas', 'iptu', 'casa', 'movel', 'moveis', 'limpeza', 'faxina', 'conta de luz', 'conta de agua', 'telefone', 'celular'],
  saude: ['farmacia', 'remedio', 'medico', 'consulta', 'dentista', 'exame', 'hospital', 'plano de saude', 'academia', 'psicologo', 'terapia', 'vitamina', 'suplemento', 'drogaria'],
  vestuario: ['roupa', 'roupas', 'camisa', 'camiseta', 'calca', 'tenis', 'sapato', 'bermuda', 'vestido', 'blusa', 'jaqueta', 'meia', 'cueca', 'bone', 'chinelo', 'short', 'moletom', 'oculos', 'relogio'],
  lazer: ['cinema', 'bar', 'show', 'festa', 'viagem', 'jogo', 'game', 'balada', 'passeio', 'ingresso', 'praia', 'parque', 'hotel', 'role', 'futebol'],
  educacao: ['curso', 'livro', 'faculdade', 'escola', 'aula', 'material', 'apostila', 'mensalidade', 'udemy', 'ingles'],
  assinaturas: ['netflix', 'spotify', 'assinatura', 'amazon prime', 'prime', 'disney', 'hbo', 'max', 'youtube', 'icloud', 'globoplay', 'deezer', 'chatgpt', 'claude'],
  salario: ['salario', 'pagamento', 'holerite', 'adiantamento', 'decimo terceiro', 'ferias', 'vale'],
  freela: ['freela', 'freelance', 'servico', 'bico', 'trampo', 'projeto', 'cliente'],
  vendas: ['vendi', 'venda', 'vendas'],
  presente: ['presente', 'ganhei', 'mesada', 'pix de'],
};

/* ---------------- Estado ---------------- */
const state = {
  data: load(),
  tab: 'home',
  month: monthKey(new Date()),
  filter: 'all',
  editing: null, // transação em edição
  form: null,
};

function defaultData() {
  return { version: 1, transactions: [], prefs: { defaultAccount: 'banco', confirmVoice: true, name: '' } };
}
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultData();
    const d = JSON.parse(raw);
    return { ...defaultData(), ...d, prefs: { ...defaultData().prefs, ...(d.prefs || {}) } };
  } catch (e) { return defaultData(); }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state.data)); }
  catch (e) { toast('Não foi possível salvar no aparelho'); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

/* ---------------- Utilitários ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = v => brl.format(v || 0);
const moneyShort = v => Math.abs(v) >= 10000
  ? 'R$ ' + new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(v)
  : money(v);
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function pad(n) { return String(n).padStart(2, '0'); }
function isoDate(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function monthKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
function parseISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); }
function shiftMonth(key, delta) { const d = parseISO(key + '-01'); d.setMonth(d.getMonth() + delta); return monthKey(d); }
function monthName(key, opts = { month: 'long', year: 'numeric' }) { return parseISO(key + '-01').toLocaleDateString('pt-BR', opts).replace(' de ', ' '); }
function norm(s) { return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function catById(id) { return [...CATEGORIES.despesa, ...CATEGORIES.receita].find(c => c.id === id) || { id, name: 'Outros', icon: '📦' }; }
function parseAmount(str) {
  if (typeof str === 'number') return str;
  let s = String(str).trim().replace(/[^\d.,-]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = parseFloat(s);
  return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
function fmtInput(n) { return n ? n.toFixed(2).replace('.', ',') : ''; }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ---------------- Cálculos ---------------- */
function balances() {
  const b = { banco: 0, especie: 0 };
  for (const t of state.data.transactions) {
    if (t.type === 'receita') b[t.account] += t.amount;
    else if (t.type === 'despesa') b[t.account] -= t.amount;
    else if (t.type === 'ajuste') b[t.account] += t.amount;
    else if (t.type === 'transferencia') { b[t.from] -= t.amount; b[t.to] += t.amount; }
  }
  return b;
}
function balancesUntil(dateStr) {
  const b = { banco: 0, especie: 0 };
  for (const t of state.data.transactions) {
    if (t.date > dateStr) continue;
    if (t.type === 'receita') b[t.account] += t.amount;
    else if (t.type === 'despesa') b[t.account] -= t.amount;
    else if (t.type === 'ajuste') b[t.account] += t.amount;
    else if (t.type === 'transferencia') { b[t.from] -= t.amount; b[t.to] += t.amount; }
  }
  return b.banco + b.especie;
}
function txOfMonth(key) { return state.data.transactions.filter(t => t.date.startsWith(key)); }
function monthTotals(key) {
  let inc = 0, out = 0;
  for (const t of txOfMonth(key)) {
    if (t.type === 'receita') inc += t.amount;
    else if (t.type === 'despesa') out += t.amount;
  }
  return { inc, out, net: inc - out };
}
function byCategory(key) {
  const map = {};
  for (const t of txOfMonth(key)) if (t.type === 'despesa') map[t.category] = (map[t.category] || 0) + t.amount;
  return Object.entries(map).map(([id, v]) => ({ cat: catById(id), value: v })).sort((a, b) => b.value - a.value);
}
function sortedTx(list) { return [...list].sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created); }

/* ---------------- Assistente: interpretar frase ---------------- */
const NUM_WORDS = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9,
  dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17,
  dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70,
  oitenta: 80, noventa: 90, cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300, quatrocentos: 400,
  quinhentos: 500, seiscentos: 600, setecentos: 700, oitocentos: 800, novecentos: 900, mil: 1000,
};

// Converte números por extenso em dígitos ("mil e duzentos" -> "1200")
function wordsToDigits(text) {
  const tokens = text.split(/\s+/);
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    const w = tokens[i];
    if (w in NUM_WORDS && !((w === 'um' || w === 'uma') && !(tokens[i + 1] in NUM_WORDS) && !/^(rea|mil|cent)/.test(tokens[i + 1] || ''))) {
      let total = 0, cur = 0, j = i;
      while (j < tokens.length) {
        const t = tokens[j];
        if (t in NUM_WORDS) {
          const v = NUM_WORDS[t];
          if (v === 1000) { total += (cur || 1) * 1000; cur = 0; } else cur += v;
          j++;
        } else if (t === 'e' && tokens[j + 1] in NUM_WORDS && j > i) { j++; }
        else break;
      }
      const val = total + cur;
      // "3 mil" / "2,5 mil": número em dígitos seguido de "mil"
      const prevTok = out[out.length - 1];
      if (w === 'mil' && j === i + 1 && /^\d+(,\d+)?$/.test(prevTok || '')) out[out.length - 1] = String(parseFloat(prevTok.replace(',', '.')) * 1000);
      else out.push(String(val));
      i = j;
    } else { out.push(w); i++; }
  }
  return out.join(' ');
}

function interpret(raw) {
  const original = raw.trim();
  let t = ' ' + norm(original).replace(/r\$\s*/g, ' ').replace(/[!?;]/g, ' ') + ' ';
  t = wordsToDigits(t.replace(/\s+/g, ' '));
  t = ' ' + t.trim() + ' ';

  const today = new Date();
  const result = { type: 'despesa', amount: NaN, category: null, account: null, from: 'banco', to: 'especie', date: isoDate(today), desc: '' };

  // Data
  let m;
  if (/\banteontem\b/.test(t)) { const d = new Date(); d.setDate(d.getDate() - 2); result.date = isoDate(d); }
  else if (/\bontem\b/.test(t)) { const d = new Date(); d.setDate(d.getDate() - 1); result.date = isoDate(d); }
  if ((m = t.match(/\bdia (\d{1,2})\b/))) {
    const day = +m[1];
    if (day >= 1 && day <= 31) {
      const d = new Date(today.getFullYear(), today.getMonth(), day);
      if (d > today) d.setMonth(d.getMonth() - 1);
      result.date = isoDate(d);
    }
    t = t.replace(m[0], ' ');
  }

  // Valor
  const numRe = /(\d{1,3}(?:\.\d{3})+|\d+)(?:[,.](\d{1,2}))?/;
  if ((m = t.match(new RegExp(numRe.source + '\\s*(?:reais|real)?\\s*e\\s*(\\d{1,2})\\s*centavos?')))) {
    result.amount = parseAmount(m[1]) + (+m[3]) / 100;
    t = t.replace(m[0], ' ');
  } else if ((m = t.match(new RegExp(numRe.source + '\\s*mil\\b')))) {
    result.amount = parseAmount(m[1] + (m[2] ? ',' + m[2] : '')) * 1000;
    t = t.replace(m[0], ' ');
  } else if ((m = t.match(/(\d{1,2})\s*centavos?/))) {
    result.amount = +m[1] / 100;
    t = t.replace(m[0], ' ');
  } else if ((m = t.match(numRe))) {
    result.amount = parseAmount(m[1] + (m[2] ? ',' + m[2] : ''));
    t = t.replace(m[0], ' ');
  }
  result.amount = Math.round(result.amount * 100) / 100;

  // Tipo
  if (/\b(saquei|saque|sacar|tirei do banco|retirei)\b/.test(t)) { result.type = 'transferencia'; result.from = 'banco'; result.to = 'especie'; }
  else if (/\b(depositei|deposito|depositar|coloquei no banco|guardei no banco)\b/.test(t)) { result.type = 'transferencia'; result.from = 'especie'; result.to = 'banco'; }
  else if (/\b(recebi|ganhei|entrou|entraram|caiu|cairam|vendi|rendeu|renda|reembolso|me pagaram|me pagou|salario|receita)\b/.test(t)
           && !/\b(gastei|paguei|comprei)\b/.test(t)) result.type = 'receita';

  // Conta
  if (/\b(em dinheiro|no dinheiro|dinheiro vivo|em especie|especie|em maos|cash|na mao)\b/.test(t)) result.account = 'especie';
  else if (/\b(pix|cartao|debito|credito|banco|conta|transferencia|boleto|nubank|inter|itau|bradesco|caixa|santander)\b/.test(t)) result.account = 'banco';

  // Categoria
  const cats = result.type === 'receita' ? ['salario', 'freela', 'vendas', 'presente'] : ['mercado', 'alimentacao', 'transporte', 'moradia', 'saude', 'vestuario', 'lazer', 'educacao', 'assinaturas'];
  let best = null, bestPos = Infinity;
  for (const c of cats) {
    for (const kw of CATEGORY_KEYWORDS[c]) {
      const re = new RegExp('\\b' + kw.replace(/\s+/g, '\\s+') + '\\b');
      const mm = t.match(re);
      if (mm && mm.index < bestPos) { best = c; bestPos = mm.index; }
    }
  }
  result.category = best || (result.type === 'receita' ? 'outros_in' : 'outros');

  // Descrição: limpa verbos, valores e palavras de ligação
  let d = t
    .replace(/\b(eu|hoje|ontem|anteontem|reais|real|centavos?|conto|contos|pila|gastei|paguei|comprei|recebi|ganhei|entrou|caiu|saquei|depositei|foi|foram|um gasto|gasto|de gasto|registra|registrar|anota|anotar|adiciona|adicionar|coloca|com|valor|total)\b/g, ' ')
    .replace(/\b(em dinheiro|no dinheiro|dinheiro vivo|em especie|especie|em maos|na mao|cash|no pix|via pix|pix|no cartao|cartao de credito|cartao de debito|cartao|no debito|no credito|debito|credito|no banco|do banco|banco)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const stop = /^(no|na|nos|nas|de|do|da|dos|das|em|um|uma|o|a|os|as|pra|pro|para|por|e|que|mais|so)\s+|\s+(no|na|de|do|da|em|e|pra|pro|para|por|o|a)$/;
  let prev;
  do { prev = d; d = d.replace(stop, '').trim(); } while (d !== prev);
  // recupera acentos da frase original quando possível
  if (d) {
    const words = original.split(/\s+/);
    d = d.split(' ').map(w => words.find(o => norm(o).replace(/[^\w]/g, '') === w)?.replace(/[.,!?]/g, '') || w).join(' ');
    result.desc = d.charAt(0).toUpperCase() + d.slice(1);
  }
  if (result.desc.length > 40) result.desc = result.desc.slice(0, 40).trim() + '…';
  if (result.type === 'transferencia') result.desc = result.from === 'banco' ? 'Saque' : 'Depósito';
  return result;
}

function handleUtterance(text, fromVoice) {
  if (!text.trim()) return;
  const r = interpret(text);
  const p = state.data.prefs;
  const tx = {
    id: uid(), created: Date.now(), type: r.type, amount: r.amount, date: r.date, desc: r.desc,
    category: r.type === 'transferencia' ? null : r.category,
    account: r.type === 'transferencia' ? null : (r.account || (r.type === 'receita' ? 'banco' : p.defaultAccount)),
    from: r.type === 'transferencia' ? r.from : null,
    to: r.type === 'transferencia' ? r.to : null,
  };
  const ok = isFinite(tx.amount) && tx.amount > 0;
  if (!ok || (fromVoice && p.confirmVoice)) {
    openSheet(tx, { isNew: true, heard: text, warn: !ok });
  } else {
    addTx(tx);
  }
}

/* ---------------- CRUD ---------------- */
function addTx(tx) {
  state.data.transactions.push(tx);
  save();
  render();
  const label = tx.type === 'transferencia' ? `${ACCOUNTS[tx.from].name} → ${ACCOUNTS[tx.to].name}` : catById(tx.category).name;
  toast(`${tx.type === 'receita' ? '+' : tx.type === 'despesa' ? '−' : '⇄'} ${money(tx.amount)} · ${label}`, () => {
    state.data.transactions = state.data.transactions.filter(t => t.id !== tx.id);
    save(); render();
  });
}
function updateTx(tx) {
  const i = state.data.transactions.findIndex(t => t.id === tx.id);
  if (i >= 0) state.data.transactions[i] = tx;
  save(); render(); toast('Registro atualizado');
}
function deleteTx(id) {
  const old = state.data.transactions.find(t => t.id === id);
  state.data.transactions = state.data.transactions.filter(t => t.id !== id);
  save(); render();
  toast('Registro excluído', () => { state.data.transactions.push(old); save(); render(); });
}
function adjustBalance(acc) {
  const cur = balances()[acc];
  const v = prompt(`Quanto você tem hoje em ${ACCOUNTS[acc].name}?`, fmtInput(cur) || '0,00');
  if (v === null) return;
  const n = parseAmount(v);
  if (!isFinite(n)) return toast('Valor inválido');
  const diff = Math.round((n - cur) * 100) / 100;
  if (!diff) return toast('Saldo já está correto');
  state.data.transactions.push({ id: uid(), created: Date.now(), type: 'ajuste', amount: diff, account: acc, date: isoDate(new Date()), desc: 'Ajuste de saldo' });
  save(); render(); toast(`${ACCOUNTS[acc].name}: ${money(n)}`);
}

/* ---------------- Render ---------------- */
function render() {
  const p = state.data.prefs;
  const h = new Date().getHours();
  $('#greeting').textContent = `${h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'}${p.name ? ', ' + p.name : ''} 👋`;
  const titles = { home: 'Início', records: 'Registros', summary: 'Resumo', settings: 'Ajustes' };
  $('#page-title').textContent = titles[state.tab];
  $('#month-nav').hidden = !(state.tab === 'records' || state.tab === 'summary');
  $('#month-label').textContent = monthName(state.month, { month: 'short', year: 'numeric' }).replace('.', '');
  $$('.view').forEach(v => v.hidden = v.id !== 'view-' + state.tab);
  $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  ({ home: renderHome, records: renderRecords, summary: renderSummary, settings: renderSettings })[state.tab]();
}

function renderHome() {
  const b = balances();
  $('#total-balance').textContent = money(b.banco + b.especie);
  $('#bal-banco').textContent = money(b.banco);
  $('#bal-especie').textContent = money(b.especie);
  const now = monthKey(new Date());
  const tot = monthTotals(now);
  $('#home-month').textContent = monthName(now, { month: 'long' });
  $('#m-in').textContent = moneyShort(tot.inc);
  $('#m-out').textContent = moneyShort(tot.out);
  const net = $('#m-net'); net.textContent = (tot.net > 0 ? '+' : '') + moneyShort(tot.net); net.className = tot.net < 0 ? 'neg' : tot.net > 0 ? 'pos' : '';
  renderCatBars($('#home-cats'), byCategory(now).slice(0, 4), tot.out, 'Nenhum gasto neste mês ainda.');
  const recent = sortedTx(state.data.transactions.filter(t => t.type !== 'ajuste')).slice(0, 5);
  renderTxList($('#home-recent'), recent, true);
}

function renderCatBars(el, rows, total, emptyMsg) {
  el.innerHTML = '';
  if (!rows.length) { el.innerHTML = `<p class="empty">${emptyMsg}</p>`; return; }
  const max = rows[0].value;
  for (const r of rows) {
    const pct = total ? Math.round(r.value / total * 100) : 0;
    const div = document.createElement('div');
    div.className = 'cat-bar';
    div.innerHTML = `<span class="ico">${r.cat.icon}</span><span class="name"></span><span class="val">${money(r.value)}<span class="pct">${pct}%</span></span><div class="track"><div class="fill" style="width:${Math.max(2, r.value / max * 100)}%"></div></div>`;
    $('.name', div).textContent = r.cat.name;
    el.appendChild(div);
  }
}

function txView(t, showDate) {
  const btn = document.createElement('button');
  btn.className = 'tx';
  let icon, title, sub, amt, cls = '';
  const dateStr = parseISO(t.date).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
  if (t.type === 'transferencia') {
    icon = '⇄'; title = t.desc || 'Transferência'; sub = `${ACCOUNTS[t.from].name} → ${ACCOUNTS[t.to].name}`; amt = money(t.amount);
  } else if (t.type === 'ajuste') {
    icon = '⚖️'; title = 'Ajuste de saldo'; sub = ACCOUNTS[t.account].name; amt = (t.amount > 0 ? '+' : '−') + money(Math.abs(t.amount));
  } else {
    const c = catById(t.category);
    icon = c.icon; title = t.desc || c.name; sub = `${c.name} · ${ACCOUNTS[t.account].icon} ${ACCOUNTS[t.account].name}`;
    amt = (t.type === 'receita' ? '+' : '−') + money(t.amount); cls = t.type === 'receita' ? 'pos' : '';
  }
  if (showDate) sub = dateStr + ' · ' + sub;
  btn.innerHTML = `<span class="ico">${icon}</span><span class="info"><div class="title"></div><div class="sub"></div></span><span class="amt ${cls}">${amt}</span>`;
  $('.title', btn).textContent = title;
  $('.sub', btn).textContent = sub;
  btn.addEventListener('click', () => {
    if (t.type === 'ajuste') { if (confirm('Excluir este ajuste de saldo?')) deleteTx(t.id); return; }
    openSheet({ ...t }, { isNew: false });
  });
  return btn;
}
function renderTxList(el, list, showDate) {
  el.innerHTML = '';
  if (!list.length) { el.innerHTML = '<p class="empty">Nada registrado ainda. Toque no 🎙️ e fale um gasto!</p>'; return; }
  list.forEach(t => el.appendChild(txView(t, showDate)));
}

function renderRecords() {
  const key = state.month;
  const tot = monthTotals(key);
  $('#r-in').textContent = moneyShort(tot.inc);
  $('#r-out').textContent = moneyShort(tot.out);
  const net = $('#r-net'); net.textContent = (tot.net > 0 ? '+' : '') + moneyShort(tot.net); net.className = tot.net < 0 ? 'neg' : tot.net > 0 ? 'pos' : '';

  const all = txOfMonth(key);
  const chips = $('#filter-chips'); chips.innerHTML = '';
  const used = new Set(all.map(t => t.category).filter(Boolean));
  const opts = [{ id: 'all', label: 'Todos' }, { id: 'despesa', label: 'Gastos' }, { id: 'receita', label: 'Entradas' }, { id: 'transferencia', label: 'Transferências' },
    ...[...CATEGORIES.despesa, ...CATEGORIES.receita].filter(c => used.has(c.id)).map(c => ({ id: 'cat:' + c.id, label: c.icon + ' ' + c.name }))];
  if (!opts.some(o => o.id === state.filter)) state.filter = 'all';
  for (const o of opts) {
    const b = document.createElement('button');
    b.className = 'chip' + (state.filter === o.id ? ' active' : '');
    b.textContent = o.label;
    b.onclick = () => { state.filter = o.id; renderRecords(); };
    chips.appendChild(b);
  }

  let list = all;
  const f = state.filter;
  if (f === 'despesa' || f === 'receita') list = list.filter(t => t.type === f);
  else if (f === 'transferencia') list = list.filter(t => t.type === 'transferencia' || t.type === 'ajuste');
  else if (f.startsWith('cat:')) list = list.filter(t => t.category === f.slice(4));

  const el = $('#records-list'); el.innerHTML = '';
  if (!list.length) { el.innerHTML = `<div class="card"><p class="empty">Nenhum registro em ${monthName(key, { month: 'long' })}.</p></div>`; return; }
  const groups = {};
  for (const t of sortedTx(list)) (groups[t.date] ||= []).push(t);
  for (const [date, items] of Object.entries(groups)) {
    const g = document.createElement('div'); g.className = 'day-group';
    const dayOut = items.filter(t => t.type === 'despesa').reduce((s, t) => s + t.amount, 0);
    const d = parseISO(date);
    const isToday = date === isoDate(new Date());
    const label = isToday ? 'Hoje' : d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }).replace(/\./g, '');
    g.innerHTML = `<div class="day-head"><span>${label}</span><span>${dayOut ? '−' + money(dayOut) : ''}</span></div><div class="tx-list"></div>`;
    items.forEach(t => $('.tx-list', g).appendChild(txView(t, false)));
    el.appendChild(g);
  }
}

function renderSummary() {
  const key = state.month;
  // Tendência — 6 meses terminando no mês selecionado
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(key, i - 5));
  const vals = months.map(m => monthTotals(m).out);
  const max = Math.max(...vals, 1);
  const chart = $('#trend-chart'); chart.innerHTML = '';
  months.forEach((m, i) => {
    const col = document.createElement('button');
    col.className = 'col' + (m === key ? ' current' : '');
    const h = vals[i] / max * 100;
    col.innerHTML = `<div class="bar-area"><span class="bar-val" style="bottom:calc(${h}% + 4px)">${m === key && vals[i] ? moneyShort(vals[i]).replace('R$ ', '') : ''}</span><div class="bar" style="height:${h}%"></div></div><span class="m">${monthName(m, { month: 'short' }).replace('.', '')}</span>`;
    col.setAttribute('aria-label', `${monthName(m)}: ${money(vals[i])} em gastos`);
    const show = e => showTip(col, monthName(m), money(vals[i]));
    col.addEventListener('pointerenter', show);
    col.addEventListener('focus', show);
    col.addEventListener('pointerleave', hideTip);
    col.addEventListener('blur', hideTip);
    col.addEventListener('click', () => { state.month = m; render(); });
    chart.appendChild(col);
  });

  const tot = monthTotals(key);
  $('#sum-month').textContent = monthName(key, { month: 'long' });
  renderCatBars($('#sum-cats'), byCategory(key), tot.out, 'Nenhum gasto neste mês.');

  // KPIs
  const exp = txOfMonth(key).filter(t => t.type === 'despesa');
  const now = new Date();
  const isCurrent = key === monthKey(now);
  const daysInMonth = new Date(+key.slice(0, 4), +key.slice(5), 0).getDate();
  const days = isCurrent ? now.getDate() : daysInMonth;
  const biggest = exp.reduce((a, t) => (!a || t.amount > a.amount ? t : a), null);
  const prev = monthTotals(shiftMonth(key, -1)).out;
  const diff = prev ? Math.round((tot.out - prev) / prev * 100) : null;
  const endBal = balancesUntil(isoDate(new Date(+key.slice(0, 4), +key.slice(5), 0)));
  $('#kpis').innerHTML = `
    <div class="kpi"><span>Média por dia</span><strong>${money(tot.out / days)}</strong></div>
    <div class="kpi"><span>Maior gasto</span><strong>${biggest ? money(biggest.amount) : '—'}</strong><span>${biggest ? esc(biggest.desc || catById(biggest.category).name) : ''}</span></div>
    <div class="kpi"><span>vs. mês anterior</span><strong class="${diff > 0 ? 'neg' : diff < 0 ? 'pos' : ''}">${diff === null ? '—' : (diff > 0 ? '+' : '') + diff + '%'}</strong><span>nos gastos</span></div>
    <div class="kpi"><span>${isCurrent ? 'Guardado hoje' : 'Guardado no fim do mês'}</span><strong>${money(endBal)}</strong></div>`;

  // Tabela histórico
  const allMonths = [...new Set(state.data.transactions.map(t => t.date.slice(0, 7)))].sort().reverse();
  if (!allMonths.includes(monthKey(now))) allMonths.unshift(monthKey(now));
  const rows = allMonths.map(m => {
    const t = monthTotals(m);
    const last = new Date(+m.slice(0, 4), +m.slice(5), 0);
    const bal = balancesUntil(isoDate(last));
    return `<tr><td>${monthName(m, { month: 'short', year: '2-digit' }).replace('.', '')}</td><td class="pos">${moneyShort(t.inc)}</td><td class="neg">${moneyShort(t.out)}</td><td>${moneyShort(bal)}</td></tr>`;
  }).join('');
  $('#history-table').innerHTML = `<thead><tr><th>Mês</th><th>Entradas</th><th>Gastos</th><th>Guardado</th></tr></thead><tbody>${rows}</tbody>`;
}

function renderSettings() {
  const p = state.data.prefs;
  $('#pref-account').value = p.defaultAccount;
  $('#pref-confirm').checked = p.confirmVoice;
  $('#pref-name').value = p.name;
}

/* ---------------- Tooltip / toast ---------------- */
function showTip(el, label, value) {
  const tip = $('#tooltip'); const r = el.getBoundingClientRect();
  tip.innerHTML = ''; const s = document.createElement('strong'); s.textContent = value; tip.append(s, document.createTextNode(label));
  tip.style.left = r.left + r.width / 2 + 'px'; tip.style.top = r.top + 8 + 'px'; tip.hidden = false;
}
function hideTip() { $('#tooltip').hidden = true; }
let toastTimer;
function toast(msg, undo) {
  const el = $('#toast'); el.innerHTML = '';
  const span = document.createElement('span'); span.textContent = msg; el.appendChild(span);
  if (undo) { const b = document.createElement('button'); b.textContent = 'Desfazer'; b.onclick = () => { undo(); el.hidden = true; }; el.appendChild(b); }
  el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => el.hidden = true, undo ? 5000 : 2500);
}

/* ---------------- Formulário ---------------- */
function openSheet(tx, { isNew, heard, warn }) {
  state.form = { ...tx };
  state.editing = isNew ? null : tx.id;
  $('#sheet-title').textContent = isNew ? (heard ? 'Confirme o registro' : 'Novo registro') : 'Editar registro';
  const h = $('#heard');
  h.hidden = !heard;
  if (heard) h.textContent = (warn ? '⚠️ Não entendi o valor. ' : '🎙️ ') + '“' + heard + '”';
  $('#f-amount').value = isFinite(tx.amount) && tx.amount ? fmtInput(Math.abs(tx.amount)) : '';
  $('#f-desc').value = tx.desc || '';
  $('#f-date').value = tx.date;
  $('#f-delete').hidden = isNew;
  syncForm();
  $('#sheet-overlay').hidden = false;
  if (!isFinite(tx.amount) || !tx.amount) setTimeout(() => $('#f-amount').focus(), 250);
}
function syncForm() {
  const f = state.form;
  $$('#type-seg button').forEach(b => b.classList.toggle('active', b.dataset.type === f.type));
  const isTr = f.type === 'transferencia';
  $('#cat-field').hidden = isTr;
  if (!isTr) {
    const list = CATEGORIES[f.type];
    if (!list.some(c => c.id === f.category)) f.category = list[0].id === 'alimentacao' ? 'outros' : 'outros_in';
    const grid = $('#cat-grid'); grid.innerHTML = '';
    for (const c of list) {
      const b = document.createElement('button'); b.type = 'button';
      b.className = c.id === f.category ? 'active' : '';
      b.innerHTML = `<span>${c.icon}</span>${c.name}`;
      b.onclick = () => { f.category = c.id; syncForm(); };
      grid.appendChild(b);
    }
    if (!f.account) f.account = state.data.prefs.defaultAccount;
    $('#acc-label').textContent = 'Conta';
    $$('#acc-seg button').forEach(b => { b.classList.toggle('active', b.dataset.acc === f.account); b.innerHTML = `${ACCOUNTS[b.dataset.acc].icon} ${ACCOUNTS[b.dataset.acc].name}`; });
  } else {
    if (!f.from) { f.from = 'banco'; f.to = 'especie'; }
    $('#acc-label').textContent = 'Origem → destino';
    $$('#acc-seg button').forEach(b => {
      const from = b.dataset.acc, to = from === 'banco' ? 'especie' : 'banco';
      b.classList.toggle('active', f.from === from);
      b.textContent = `${ACCOUNTS[from].name} → ${ACCOUNTS[to].name}`;
    });
  }
}
function closeSheet() { $('#sheet-overlay').hidden = true; state.form = null; }

/* ---------------- Voz ---------------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, finalText = '';
function startVoice() {
  if (!SR) {
    toast('Seu navegador não tem reconhecimento de voz. Use o 🎙️ do teclado no campo do assistente.');
    state.tab = 'home'; render(); $('#assistant-input').focus();
    return;
  }
  if (rec) return;
  finalText = '';
  rec = new SR();
  rec.lang = 'pt-BR';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  $('#voice-text').textContent = '';
  $('#voice-status').textContent = 'Pode falar… ex.: “gastei 40 no mercado”';
  $('#voice-overlay').hidden = false;
  rec.onresult = e => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
      else interim += e.results[i][0].transcript;
    }
    $('#voice-text').textContent = finalText + interim;
  };
  rec.onerror = e => {
    const msgs = { 'not-allowed': 'Permita o uso do microfone nas configurações do navegador.', 'no-speech': 'Não ouvi nada. Tente de novo.', 'network': 'Sem internet para reconhecer a voz.', 'service-not-allowed': 'Reconhecimento de voz indisponível aqui. Use o 🎙️ do teclado.' };
    toast(msgs[e.error] || 'Erro no reconhecimento: ' + e.error);
  };
  rec.onend = () => {
    const text = (finalText || $('#voice-text').textContent).trim();
    rec = null;
    $('#voice-overlay').hidden = true;
    if (text) handleUtterance(text, true);
  };
  try { rec.start(); } catch (e) { rec = null; $('#voice-overlay').hidden = true; toast('Não foi possível iniciar o microfone'); }
}
function stopVoice() { if (rec) rec.stop(); else $('#voice-overlay').hidden = true; }

/* ---------------- Eventos ---------------- */
$$('.tab').forEach(b => b.addEventListener('click', () => { state.tab = b.dataset.tab; render(); window.scrollTo(0, 0); }));
$$('[data-goto]').forEach(b => b.addEventListener('click', () => { state.tab = b.dataset.goto; state.month = monthKey(new Date()); render(); window.scrollTo(0, 0); }));
$$('[data-month]').forEach(b => b.addEventListener('click', () => { state.month = shiftMonth(state.month, +b.dataset.month); render(); }));
$$('[data-adjust]').forEach(b => b.addEventListener('click', () => adjustBalance(b.dataset.adjust)));
$$('[data-new]').forEach(b => b.addEventListener('click', () => {
  const type = b.dataset.new;
  openSheet({ id: uid(), created: Date.now(), type, amount: NaN, date: isoDate(new Date()), desc: '',
    category: type === 'receita' ? 'salario' : 'alimentacao', account: type === 'receita' ? 'banco' : state.data.prefs.defaultAccount,
    from: 'banco', to: 'especie' }, { isNew: true });
}));
$('#mic-fab').addEventListener('click', startVoice);
$('#mic-inline').addEventListener('click', startVoice);
$('#voice-stop').addEventListener('click', stopVoice);
$('#voice-overlay').addEventListener('click', e => { if (e.target.id === 'voice-overlay') stopVoice(); });

$('#assistant-form').addEventListener('submit', e => {
  e.preventDefault();
  const inp = $('#assistant-input');
  const text = inp.value.trim();
  if (!text) return;
  inp.value = '';
  inp.blur();
  handleUtterance(text, false);
});
['gastei 35 no almoço', 'paguei 120 de luz', 'mercado 250 no cartão', 'recebi 3 mil de salário', 'saquei 200', 'uber 18,50 ontem'].forEach(ex => {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = ex;
  b.onclick = () => { $('#assistant-input').value = ex; $('#assistant-input').focus(); };
  $('#examples').appendChild(b);
});

$$('#type-seg button').forEach(b => b.addEventListener('click', () => { state.form.type = b.dataset.type; syncForm(); }));
$$('#acc-seg button').forEach(b => b.addEventListener('click', () => {
  const f = state.form;
  if (f.type === 'transferencia') { f.from = b.dataset.acc; f.to = b.dataset.acc === 'banco' ? 'especie' : 'banco'; }
  else f.account = b.dataset.acc;
  syncForm();
}));
$('#sheet-close').addEventListener('click', closeSheet);
$('#sheet-overlay').addEventListener('click', e => { if (e.target.id === 'sheet-overlay') closeSheet(); });
$('#f-delete').addEventListener('click', () => { if (confirm('Excluir este registro?')) { deleteTx(state.editing); closeSheet(); } });
$('#tx-form').addEventListener('submit', e => {
  e.preventDefault();
  const f = state.form;
  const amount = parseAmount($('#f-amount').value);
  if (!isFinite(amount) || amount <= 0) { toast('Informe um valor válido'); $('#f-amount').focus(); return; }
  const tx = {
    id: f.id, created: f.created || Date.now(), type: f.type, amount, date: $('#f-date').value || isoDate(new Date()),
    desc: $('#f-desc').value.trim(),
    category: f.type === 'transferencia' ? null : f.category,
    account: f.type === 'transferencia' ? null : f.account,
    from: f.type === 'transferencia' ? f.from : null,
    to: f.type === 'transferencia' ? f.to : null,
  };
  if (tx.type === 'transferencia' && !tx.desc) tx.desc = tx.from === 'banco' ? 'Saque' : 'Depósito';
  if (state.editing) updateTx(tx); else addTx(tx);
  closeSheet();
});

$('#pref-account').addEventListener('change', e => { state.data.prefs.defaultAccount = e.target.value; save(); });
$('#pref-confirm').addEventListener('change', e => { state.data.prefs.confirmVoice = e.target.checked; save(); });
$('#pref-name').addEventListener('change', e => { state.data.prefs.name = e.target.value.trim(); save(); render(); });
$('#btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state.data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `financas-backup-${isoDate(new Date())}.json`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#btn-import').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.transactions)) throw 0;
    if (!confirm(`Importar ${d.transactions.length} registros? Isso substitui os dados atuais.`)) return;
    state.data = { ...defaultData(), ...d, prefs: { ...defaultData().prefs, ...(d.prefs || {}) } };
    save(); render(); toast('Backup importado');
  } catch (err) { toast('Arquivo de backup inválido'); }
  e.target.value = '';
});
$('#btn-reset').addEventListener('click', () => {
  if (confirm('Apagar TODOS os registros? Essa ação não pode ser desfeita.') && confirm('Tem certeza mesmo?')) {
    state.data = defaultData(); save(); render(); toast('Dados apagados');
  }
});

// Atalho: abrir direto no microfone via ?voz (para atalho na tela inicial)
if (new URLSearchParams(location.search).has('voz')) setTimeout(startVoice, 400);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

render();

// Exposto para testes
window.__interpret = interpret;
