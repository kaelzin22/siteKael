'use strict';
// QA8 — demonstração (mock-cc.js) depois das mudanças da rodada 6, em file:// (com ?offline=1) e num iframe de outra
// origem: "Sincronizar agora" (online: "Sincronizado com a nuvem"; sem internet: aviso de informação, nunca
// "Sincronizado" nem aviso vermelho), Esc no menu do perfil devolve o foco ao botão do perfil, modais com nome
// acessível (aria-labelledby) e sem erros no console (CSP).
// Rodar: cd desktop && node test/e2e/qa8-demo.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('./qa2-lib').vigiarBugs(); // QA 29: terminou com BUG → código de saída 1

const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const R = { n: 0, ok: (t) => console.log('OK   ' + t), bug: (t) => { R.n++; console.log('BUG  ' + t); }, info: (t) => console.log('INFO ' + t) };
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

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

async function percorrer(page, f, onde, offline) {
  const avisos = () => f.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.className.replace(/\s+/g, '.') + ': ' + t.textContent.trim()));
  await f.waitForSelector('.perfil-circulo[data-usuario]');
  await f.click('.perfil-circulo[data-usuario]');
  await f.waitForSelector('.modal-login [name=senha]');
  const rot = await f.evaluate(() => { const m = document.querySelector('.modal'); const id = m.getAttribute('aria-labelledby'); return id && document.getElementById(id) ? document.getElementById(id).textContent : null; });
  R[rot ? 'ok' : 'bug'](`${onde}: modal com nome acessível: ${JSON.stringify(rot)}`);
  await f.fill('.modal-login [name=senha]', '123456');
  await page.keyboard.press('Enter');
  await f.waitForFunction(() => ['perfis', 'pagamento'].includes(window.UI.app.estado.fase), null, { timeout: 10000 });
  if (await f.evaluate(() => window.UI.app.estado.fase) === 'pagamento') { R.info(onde + ': conta da demo pede pagamento'); return; }
  await f.click('.perfil-circulo:not(.perfil-mais) >> nth=0');
  await f.waitForFunction(() => window.UI.app.estado.fase === 'app');
  await esperar(1500);
  await f.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  await f.click('.sync');
  await esperar(1500);
  const t = await avisos();
  const sinc = t.some((x) => /Sincronizado com a nuvem/.test(x));
  const vermelho = t.some((x) => /erro/.test(x.split(':')[0]));
  if (offline) R[!sinc && !vermelho && t.some((x) => /Sem internet/.test(x)) ? 'ok' : 'bug'](`${onde}: "Sincronizar agora" sem internet: ${JSON.stringify(t)}`);
  else R[sinc ? 'ok' : 'bug'](`${onde}: "Sincronizar agora": ${JSON.stringify(t)}`);
  R.info(`${onde}: botão de sincronização: "${await f.textContent('.sync')}"`);
  // Esc no menu do perfil
  await f.click('.barra-perfil');
  await f.focus('.menu-perfil .menu-item');
  await page.keyboard.press('Escape');
  const fo = await f.evaluate(() => [document.querySelector('.menu-perfil').hidden, document.activeElement && document.activeElement.className]);
  R[fo[0] && /barra-perfil/.test(fo[1]) ? 'ok' : 'bug'](`${onde}: Esc no menu do perfil: menu ${fo[0] ? 'fechado' : 'aberto'}, foco em ${fo[1]}`);
}

(async () => {
  const browser = await chromium.launch({ executablePath: fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined });
  const servidores = [];
  try {
    for (const [onde, offline] of [['file://', false], ['file:// ?offline=1', true]]) {
      const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
      const erros = [];
      page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push(m.text().slice(0, 200)); });
      page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
      await page.goto('file://' + path.join(RENDERER, 'index.html') + (offline ? '?offline=1' : ''));
      await percorrer(page, page.mainFrame(), onde, offline);
      if (erros.length) erros.forEach((e) => R.bug(onde + ': ' + e)); else R.ok(onde + ': sem erros no console');
      await page.close();
    }
    const sApp = await servir(RENDERER); servidores.push(sApp);
    const pApp = sApp.address().port;
    const sPai = await servir(null, `<!doctype html><html><body style="margin:0"><iframe src="http://127.0.0.1:${pApp}/index.html" style="width:1024px;height:640px;border:0"></iframe></body></html>`); servidores.push(sPai);
    const page = await browser.newPage({ viewport: { width: 1034, height: 650 } });
    const erros = [];
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
    await page.goto(`http://localhost:${sPai.address().port}/`);
    let f = null;
    for (let i = 0; i < 50 && !f; i++) { f = page.frames().find((x) => x.url().startsWith(`http://127.0.0.1:${pApp}`)); if (!f) await esperar(100); }
    await percorrer(page, f, 'iframe de outra origem', false);
    if (erros.length) erros.forEach((e) => R.bug('iframe: ' + e)); else R.ok('iframe: sem erros no console');
  } catch (e) {
    R.bug('falhou: ' + (e.stack || e.message));
  } finally {
    for (const s of servidores) s.close();
    await browser.close();
    console.log('\n' + R.n + ' BUG(s)');
  }
})();
