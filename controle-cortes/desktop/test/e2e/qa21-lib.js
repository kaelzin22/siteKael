'use strict';
// QA21 — utilidades extras para as jornadas de vários dias: nuvem DENTRO do script (relógio controlável, banco à mão)
// e relógio do app (processo principal E tela) adiantado junto. O resto vem da qa2-lib.
const path = require('node:path');
const L = require('./qa2-lib');

process.env.ASAAS_API_KEY = ''; // modo teste (Simular pagamento)
delete process.env.NODE_ENV;
delete process.env.RENDER; // QA 25: na "Render" a nuvem é produção e não sobe sem as variáveis de lá
delete process.env.ADMIN_USUARIO; delete process.env.ADMIN_SENHA; // os testes entram com o admin padrão de desenvolvimento
const { criarNuvem } = require('../../../nuvem/lib/app');
const { NUVEM_TESTE } = require('../ajuda');

const DIA = 24 * 3600_000;

/** Nuvem real (lib/app.js) neste processo, com e-mails em arquivo; `amb.desloc.ms` adianta o relógio dela. */
async function nuvemLocal(amb) {
  amb.desloc = { ms: 0 };
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  try { amb.nuvemObj = criarNuvem({ ...NUVEM_TESTE, dataDir: amb.dataDir, agora: () => new Date(Date.now() + amb.desloc.ms) }); }
  finally { console.log = log; console.warn = aviso; }
  const porta = await amb.nuvemObj.escutar(0);
  amb.url = `http://localhost:${porta}`;
  amb.db = amb.nuvemObj.ctx.db;
  return amb.nuvemObj;
}

/** Adianta o relógio (Date) do processo principal e da tela do computador `pc` em `ms` (0 = relógio real). */
async function relogioPc(pc, ms) {
  const fn = (d) => {
    const g = globalThis;
    if (!g.__DateReal) g.__DateReal = Date;
    const Real = g.__DateReal;
    if (!d) { g.Date = Real; return; }
    class Falso extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + d); } static now() { return Real.now() + d; } }
    g.Date = Falso;
  };
  await pc.app.evaluate((_e, [src, d]) => { (0, eval)('(' + src + ')')(d); }, [fn.toString(), ms]);
  await pc.w.evaluate(([src, d]) => { (0, eval)('(' + src + ')')(d); }, [fn.toString(), ms]);
}
/** Adianta tudo (nuvem + todos os computadores abertos). */
async function relogio(amb, ms) {
  amb.desloc.ms = ms;
  for (const pc of amb.apps) { try { await relogioPc(pc, ms); } catch { /* janela fechada */ } }
}

/** Retângulos dos elementos fixos visíveis (alerta de vencimento, aviso da assinatura, avisos, botão Demonstração). */
async function fixos(w) {
  return w.evaluate(() => {
    const r = (el) => { if (!el || el.hidden) return null; const b = el.getBoundingClientRect(); if (!b.width || !b.height) return null; return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    const demo = [...document.querySelectorAll('button')].find((b) => /^Demonstração/.test(b.textContent) && getComputedStyle(b.parentNode).position === 'fixed');
    return {
      alerta: r(document.querySelector('.alerta-validade')),
      faixa: r(document.querySelector('.faixa')),
      toasts: [...document.querySelectorAll('.toast.visivel')].map(r).filter(Boolean),
      demo: r(demo),
      vw: innerWidth, vh: innerHeight,
    };
  });
}
const sobrepoe = (a, b) => !!(a && b && a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b);

/** Elementos visíveis cortados pela direita da janela (rolagem horizontal escondida) ou texto vazando de botões. */
async function vazamentos(w) {
  return w.evaluate(() => {
    const out = [];
    const vw = document.documentElement.clientWidth;
    for (const el of document.querySelectorAll('#raiz *, .modal *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const b = el.getBoundingClientRect();
      if (b.width && b.right > vw + 1 && !el.closest('.fora-da-tela')) out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} right=${Math.round(b.right)} > ${vw}`);
      if ((el.tagName === 'BUTTON' || el.classList.contains('selo') || el.classList.contains('stat-valor')) && el.scrollWidth > el.clientWidth + 2 && cs.overflow !== 'hidden' && cs.textOverflow !== 'ellipsis') {
        out.push(`texto vaza: ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} "${el.textContent.trim().slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    return [...new Set(out)].slice(0, 12);
  });
}

/** Palavras do ramo antigo (corte/peça/lote) visíveis na tela. */
async function palavrasVelhas(w) {
  return w.evaluate(() => {
    const t = (document.body.innerText || '') + ' ' + [...document.querySelectorAll('[title],[placeholder],[aria-label]')].map((e) => [e.title, e.placeholder, e.getAttribute('aria-label')].join(' ')).join(' ');
    return [...new Set((t.match(/\b(cortes?|peças?|pe[cç]a|lotes?)\b/gi) || []))];
  });
}

async function tamanho(pc, l, a) {
  await pc.app.evaluate(({ BrowserWindow }, [x, y]) => { const j = BrowserWindow.getAllWindows()[0]; j.setMinimumSize(400, 300); j.setContentSize(x, y); }, [l, a]);
  await L.esperar(250);
}

/** Registra um produto pela Home (campos da tela). */
async function lancarUI(w, { cliente, referencia, itens, valor, entrada, validade, obs }) {
  await w.waitForSelector('form.reg-form');
  await w.fill('form.reg-form [name=cliente]', cliente);
  await w.keyboard.press('Escape');
  await w.fill('form.reg-form [name=referencia]', referencia);
  await w.fill('form.reg-form [name=total_pecas]', String(itens));
  await w.fill('form.reg-form [name=valor_peca]', valor);
  if (entrada) { await w.fill('form.reg-form .campo:has-text("Data de entrada") .data-txt', entrada); }
  if (obs) await w.fill('form.reg-form [name=observacao]', obs);
  if (validade) {
    await w.click('form.reg-form .link-validade');
    await w.fill('form.reg-form .campo-validade .data-txt', validade);
  }
  await w.click('form.reg-form button:has-text("Registrar entrada")');
}
const br = (iso) => iso.split('-').reverse().join('/');

module.exports = { nuvemLocal, relogio, relogioPc, fixos, sobrepoe, vazamentos, palavrasVelhas, tamanho, lancarUI, br, DIA };
