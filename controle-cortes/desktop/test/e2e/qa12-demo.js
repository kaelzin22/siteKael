'use strict';
// QA12 — demonstração no navegador (mock-cc.js), em file:// e num iframe de OUTRA origem, a 1024x560: fuzz dos campos
// do corte (valor por peça em formatos ambíguos, nomes invisíveis, emoji/RTL, colagem de 10 mil caracteres),
// perfil com emoji (iniciais sem meio emoji), nome de perfil só com caracteres invisíveis, e layout com o nome longo.
// Sem erros no console (CSP) e sem "Erro inesperado".
// Rodar: cd desktop && node test/e2e/qa12-demo.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('./qa2-lib').vigiarBugs(); // QA 29: terminou com BUG → código de saída 1

const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const R = { n: 0, ok: (t) => console.log('OK   ' + t), bug: (t) => { R.n++; console.log('BUG  ' + t); }, info: (t) => console.log('INFO ' + t) };
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const ZW = '\u200B\u200C\u200D\u2060\uFEFF';
const SOLTO = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const DEZ_MIL = ('Ação 😀 עברית ' + 'x'.repeat(20)).repeat(400);

function servir(raiz, html) {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      if (html) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
      const p = path.normalize(path.join(raiz, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!p.startsWith(raiz) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, () => ok(s));
  });
}

async function cenario(f, onde) {
  const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const erroForm = (raiz) => f.evaluate((r) => [...document.querySelectorAll(r + ' .msg-erro')].filter((e) => !e.hidden).map((e) => e.textContent).join(' | '), raiz);
  const generico = async (o) => { const t = await f.evaluate(() => document.body.innerText); if (/Erro inesperado|Algo deu errado|NaN|undefined/.test(t)) R.bug(`${onde}: ${o}: texto quebrado/genérico na tela`); };
  await f.waitForSelector('.perfil-circulo');
  await f.click('.perfil-circulo[data-usuario="boaesperanca"]');
  await f.fill('.modal-login [name=senha]', '123456');
  await f.press('.modal-login [name=senha]', 'Enter');
  await f.waitForSelector('.perfil-circulo[data-id]', { timeout: 15000 }).catch(() => {});
  await f.waitForFunction(() => window.UI.app.estado.fase === 'perfis');
  await f.waitForSelector('.perfis-lista');
  // Perfil novo: só invisíveis → recusado; com emoji → iniciais inteiras
  if (await f.$('.perfil-mais')) {
    await f.click('.perfil-mais');
    await f.waitForSelector('.modal [name=nome]');
    await f.fill('.modal [name=nome]', ZW);
    await f.press('.modal [name=nome]', 'Enter');
    await espera(800);
    const e = await erroForm('.modal');
    R[/Informe o nome do perfil/.test(e) ? 'ok' : 'bug'](`${onde}: perfil só com invisíveis: "${e}"`);
    await f.fill('.modal [name=nome]', '😀 Zé');
    await f.press('.modal [name=nome]', 'Enter');
    await f.waitForSelector('.perfil-circulo[title="Entrar como 😀 Zé"]', { timeout: 10000 });
    const b = await f.textContent('.perfil-circulo[title="Entrar como 😀 Zé"] .perfil-bola');
    R[SOLTO.test(b) ? 'bug' : 'ok'](`${onde}: iniciais do perfil emoji: ${JSON.stringify(b)}`);
    await f.click('.perfil-circulo[title="Entrar como 😀 Zé"]');
  } else {
    R.info(`${onde}: demo já tem 3 perfis; entra no primeiro`);
    await f.click('.perfil-circulo:not(.perfil-mais) >> nth=0');
  }
  await f.waitForFunction(() => window.UI.app.estado.fase === 'app');
  await f.waitForSelector('form.reg-form');
  await espera(300);
  const S = (n) => `form.reg-form [name=${n}]`;
  const contar = () => f.evaluate(() => window.cc.cortes.pesquisar({ cliente: '', referencia: '', status: 'todos', limite: 5000 }).then((l) => l.length));
  let n0 = await contar();
  for (const [campo, v, re] of [
    ['cliente', ZW, /Informe o cliente/], ['referencia', '\u200B', /Informe a referência/],
    ['valor_peca', '1,234.56', /Valor por item inválido/], ['valor_peca', '0,001', /Valor por item inválido/], ['valor_peca', '0.001', /Valor por item inválido/],
    ['valor_peca', '12,345', /Valor por item inválido/], ['valor_peca', '-5', /Valor por item inválido/],
  ]) {
    const base = { cliente: 'Demo QA', referencia: 'D-1', total_pecas: '3', valor_peca: '2,50' };
    base[campo] = v;
    for (const [k, x] of Object.entries(base)) await f.fill(S(k), x);
    await f.press(S('referencia'), 'Enter');
    await espera(400);
    const e = await erroForm('form.reg-form');
    const n = await contar();
    R[re.test(e) && n === n0 ? 'ok' : 'bug'](`${onde}: ${campo}=${JSON.stringify(v)}: "${e}" (salvos ${n0}→${n})`);
    n0 = n;
    await generico(campo);
  }
  // Válido com emoji/RTL e colagem enorme (cortada pelo campo)
  await f.fill(S('cliente'), '🧵 Ateliê עברית');
  await f.fill(S('referencia'), DEZ_MIL);
  await f.fill(S('total_pecas'), '9999999');
  await f.fill(S('valor_peca'), 'R$ 1.000.000,00');
  await f.click('form.reg-form button[type=submit]');
  await espera(1500);
  const ult = await f.evaluate(() => window.cc.cortes.ultimosMovimentos({ limite: 1 }).then((l) => l[0] && l[0].corte));
  R[ult && ult.cliente === '🧵 Ateliê עברית' && ult.referencia.length <= 60 && !SOLTO.test(ult.referencia) && ult.valor_peca_centavos === 100000000 ? 'ok' : 'bug'](`${onde}: corte válido emoji/colagem: ${JSON.stringify(ult && { c: ult.cliente, r: ult.referencia.length, v: ult.valor_peca_centavos })}`);
  await f.evaluate(() => document.querySelector('.mov-cartao').scrollIntoView());
  const lay = await f.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.mov-linha, .rolagem, html')) if (el.scrollWidth > el.clientWidth + 1) out.push(`${el.className || el.tagName} ${el.scrollWidth}>${el.clientWidth}`);
    return out;
  });
  R[lay.length ? 'bug' : 'ok'](`${onde}: lista da Home com valor máximo: ${lay.join('; ') || 'sem transbordar'}`);
}

(async () => {
  const browser = await chromium.launch({ executablePath: fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined });
  const servidores = [];
  try {
    for (const modo of ['file://', 'iframe']) {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 560 } });
      const page = await ctx.newPage();
      const erros = [];
      page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
      let fr;
      if (modo === 'file://') { await page.goto('file://' + path.join(RENDERER, 'index.html')); fr = page.mainFrame(); }
      else {
        const sApp = await servir(RENDERER); servidores.push(sApp);
        const pApp = sApp.address().port;
        const sPai = await servir(null, `<!doctype html><html><body style="margin:0"><iframe src="http://127.0.0.1:${pApp}/index.html" style="width:1024px;height:560px;border:0"></iframe></body></html>`); servidores.push(sPai);
        await page.goto(`http://localhost:${sPai.address().port}/`);
        fr = await (await page.waitForSelector('iframe')).contentFrame();
      }
      try { await cenario(fr, modo); } catch (e) { R.bug(`${modo}: ERRO NO SCRIPT: ${String(e.stack || e).slice(0, 600)}`); await page.screenshot({ path: path.join(process.env.QA2_DIR || '/tmp/claude-0/s/645939933485/scratchpad/qa-e2e', `qa12-demo-${modo.replace(/\W/g, '')}.png`) }).catch(() => {}); }
      if (erros.length) erros.forEach((e) => R.bug(`${modo}: ${e}`)); else R.ok(`${modo}: sem erros no console`);
      await ctx.close();
    }
  } finally {
    servidores.forEach((s) => s.close());
    await browser.close();
    console.log('\n' + R.n + ' BUG(s)');
  }
})();
