'use strict';
// QA10 — demonstração (mock-cc.js) depois da rodada 8, num iframe de OUTRA origem (e em file://), com o relógio da
// página controlado (page.clock):
//  - virada do dia com a tela inicial / escolha de perfil abertas não quebra nada e a Home aberta depois já usa o dia novo;
//  - depois de sair e entrar de novo 2 vezes, a virada do dia recarrega o Estoque UMA vez só (um timer só);
//  - Home aberta na virada: data de entrada e topo do dia novo; o lançamento entra no dia novo;
//  - sem erros no console (CSP).
// Rodar: cd desktop && node test/e2e/qa10-demo.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('./qa2-lib').vigiarBugs(); // QA 29: terminou com BUG → código de saída 1

const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const R = { n: 0, ok: (t) => console.log('OK   ' + t), bug: (t) => { R.n++; console.log('BUG  ' + t); }, info: (t) => console.log('INFO ' + t) };
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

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

async function cenario(page, f, onde) {
  const run = (ms) => page.clock.runFor(ms);
  const fase = () => f.evaluate(() => window.UI.app.estado.fase);
  async function abrirConta(usuario = 'boaesperanca', senha = '123456') {
    await f.click(`.perfil-circulo[data-usuario="${usuario}"]`);
    await run(300);
    await f.fill('.modal-login [name=senha]', senha);
    await f.press('.modal-login [name=senha]', 'Enter');
    await run(2500);
  }
  async function perfil() { await f.click('.perfil-circulo:not(.perfil-mais) >> nth=0'); await run(2500); }
  async function sair() { await f.click('.barra-perfil'); await f.click('.menu-item:has-text("Sair da conta")'); await run(3000); }

  await run(2000);
  // Virada com a tela inicial aberta, depois com a escolha de perfil
  await run(3 * 60_000); // 23:58 → 00:01
  await abrirConta();
  R[await fase() === 'perfis' ? 'ok' : 'bug'](`${onde}: virada do dia na tela inicial: conta abre normalmente`);
  await run(24 * 3600_000);
  await perfil();
  const home = await f.evaluate(() => ({ ent: document.querySelector('.reg-form .data-txt').value, max: document.querySelector('.reg-form .data-iso').max, hoje: window.UI.hoje() }));
  R[home.max === home.hoje && home.ent.split('/').reverse().join('-') === home.hoje ? 'ok' : 'bug'](`${onde}: Home aberta depois de viradas fora do app: data ${home.ent} (máx. ${home.max}, hoje ${home.hoje})`);

  // Sair e entrar 2 vezes; Estoque aberto; conta quantas vezes a virada recarrega
  await sair(); await abrirConta(); await perfil();
  await sair(); await abrirConta(); await perfil();
  await f.click('.aba[data-aba=estoque]'); await run(1500);
  await f.evaluate(() => {
    window.__resumos = 0;
    const o = window.cc.estoque.resumo; window.cc.estoque.resumo = (...a) => { window.__resumos++; return o.apply(window.cc.estoque, a); };
  });
  // agora é 00:01 + 1 dia; avança até 00:01 do dia seguinte (uma virada)
  await run(24 * 3600_000);
  const n = await f.evaluate(() => window.__resumos);
  R[n === 1 ? 'ok' : 'bug'](`${onde}: depois de sair/entrar 2 vezes, uma virada do dia recarregou o Estoque ${n} vez(es)`);

  // Home: lançar logo depois da virada
  await f.click('.aba[data-aba=home]'); await run(800);
  await run(24 * 3600_000);
  await f.fill('.reg-form [name=cliente]', 'Cliente Iframe');
  await f.fill('.reg-form [name=referencia]', 'IFR-1');
  await f.fill('.reg-form [name=total_pecas]', '3');
  await f.fill('.reg-form [name=valor_peca]', '1,00');
  await f.click('.reg-form button[type=submit]');
  await run(1500);
  const lanc = await f.evaluate(() => { const l = [...document.querySelectorAll('.mov-linha')].find((x) => /IFR-1/.test(x.textContent)); return { data: l && l.querySelector('.mov-data').textContent, hoje: window.UI.fmtData(window.UI.hoje()) }; });
  R[lanc.data === lanc.hoje ? 'ok' : 'bug'](`${onde}: lançado depois da virada com a Home aberta: ${lanc.data} (hoje ${lanc.hoje})`);
  await sair();
}

(async () => {
  const browser = await chromium.launch({ executablePath: fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined });
  const servidores = [];
  try {
    // file://
    {
      // Fuso de Brasília: a virada do dia local e a de Brasília são a mesma (uma recarga só por virada).
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, timezoneId: 'America/Sao_Paulo' });
      const erros = [];
      page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
      await page.clock.install({ time: new Date(2026, 11, 25, 23, 58, 0) });
      await page.goto('file://' + path.join(RENDERER, 'index.html'));
      await cenario(page, page.mainFrame(), 'file://');
      if (erros.length) erros.forEach((e) => R.bug('file://: ' + e)); else R.ok('file://: sem erros no console');
      await page.close();
    }
    // iframe de outra origem
    const sApp = await servir(RENDERER); servidores.push(sApp);
    const pApp = sApp.address().port;
    const sPai = await servir(null, `<!doctype html><html><body style="margin:0"><iframe src="http://127.0.0.1:${pApp}/index.html" style="width:1280px;height:800px;border:0"></iframe></body></html>`); servidores.push(sPai);
    const page = await browser.newPage({ viewport: { width: 1300, height: 820 }, timezoneId: 'America/Sao_Paulo' });
    const erros = [];
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
    await page.clock.install({ time: new Date(2026, 11, 25, 23, 58, 0) });
    await page.goto(`http://localhost:${sPai.address().port}/`);
    const fr = page.frames().find((x) => x.url().includes(':' + pApp + '/')) || (await (await page.waitForSelector('iframe')).contentFrame());
    await fr.waitForSelector('#raiz > *');
    await cenario(page, fr, 'iframe');
    if (erros.length) erros.forEach((e) => R.bug('iframe: ' + e)); else R.ok('iframe: sem erros no console');
  } catch (e) {
    R.bug('falhou: ' + (e.stack || e.message));
  } finally {
    servidores.forEach((s) => s.close());
    await browser.close();
    console.log('\n' + R.n + ' BUG(s)');
  }
})();
