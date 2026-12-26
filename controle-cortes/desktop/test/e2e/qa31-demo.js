'use strict';
// QA31 — DEMONSTRAÇÃO (mock-cc.js no navegador): painel → "Simular atualização disponível" mostra a mesma caixa do
// programa (na tela inicial e com a conta aberta), o progresso de mentira e termina em "o programa reiniciaria aqui";
// "Simular atualização com erro no download" mostra o erro e "Tentar de novo". Nenhum erro no console.
// Rodar: cd desktop && node test/e2e/qa31-demo.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('./qa2-lib').vigiarBugs();
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const SHOTS = path.join(process.env.QA2_DIR || '/tmp/claude-0/s/645939933485/scratchpad/qa-e2e', 'qa31-demo-' + Date.now().toString(36));
fs.mkdirSync(SHOTS, { recursive: true });
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
let oks = 0; let bugs = 0;
const ok = (t) => { oks++; console.log('OK   ' + t); };
const bug = (t) => { bugs++; console.log('BUG  ' + t); };
const conferir = (c, a, b) => (c ? ok(a) : bug(b));
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function servir() {
  return new Promise((r) => {
    const s = http.createServer((req, res) => {
      const p = path.normalize(path.join(RENDERER, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!p.startsWith(RENDERER) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, () => r(s));
  });
}

(async () => {
  const srv = await servir();
  const nav = await chromium.launch();
  const erros = [];
  try {
    const ctx = await nav.newContext({ viewport: { width: 1366, height: 768 } });
    const w = await ctx.newPage();
    w.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
    w.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') erros.push(`console.${m.type()}: ${m.text().slice(0, 200)}`); });
    await w.goto(`http://localhost:${srv.address().port}/index.html`);
    await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial');
    await esperar(400);
    conferir(!(await w.$('.atualizacao-fundo')), 'demo: ao abrir não há atualização (nada bloqueia)', 'demo: caixa ao abrir');
    const caixa = () => w.evaluate(() => { const f = document.querySelector('.atualizacao-fundo'); return f ? f.innerText.replace(/\s+/g, ' ') : ''; });
    const opcao = async (texto) => {
      await w.evaluate(() => { document.querySelector('.demo-menu').style.display = 'block'; });
      await w.locator('.demo-menu button', { hasText: texto }).first().click();
    };

    // Tela inicial: caixa "Para entrar"; clicar → progresso → reiniciaria → some.
    await opcao('Simular atualização disponível');
    await w.waitForSelector('.atualizacao-fundo h2:has-text("Atualização disponível")', { timeout: 3000 });
    let t = await caixa();
    conferir(/versão 2\.0\.1/.test(t) && /Para entrar no sistema/.test(t), 'demo: "Simular atualização disponível" mostra a caixa', 'demo: caixa ' + t);
    conferir(await w.evaluate(() => document.querySelector('#raiz').inert), 'demo: a tela inicial fica sem clique', 'demo: tela inicial clicável');
    await w.screenshot({ path: path.join(SHOTS, '01-disponivel.png') });
    await w.click('.atualizacao-fundo button:has-text("Atualizar agora")');
    await w.waitForSelector('.atualizacao-fundo progress', { timeout: 3000 });
    await esperar(900);
    await w.screenshot({ path: path.join(SHOTS, '02-baixando.png') });
    await w.waitForFunction(() => /reiniciaria aqui/.test((document.querySelector('.atualizacao-fundo') || {}).innerText || ''), null, { timeout: 8000 })
      .then(() => ok('demo: progresso de mentira e "o programa reiniciaria aqui"'), () => bug('demo: não chegou ao "reiniciaria aqui"'));
    await w.screenshot({ path: path.join(SHOTS, '03-reiniciaria.png') });
    await w.waitForFunction(() => !document.querySelector('.atualizacao-fundo'), null, { timeout: 10000 })
      .then(() => ok('demo: depois a caixa some e a demonstração continua'), () => bug('demo: a caixa não sumiu'));
    conferir(!(await w.evaluate(() => document.querySelector('#raiz').inert)), 'demo: a tela volta a ter clique', 'demo: tela continua inerte');

    // Conta aberta + erro no download → Tentar de novo.
    await w.click('.perfil-circulo[data-usuario="silva"]');
    await w.fill('.modal-login [name=senha]', '123456');
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => ['perfis', 'app'].includes(window.UI.app.estado.fase), null, { timeout: 10000 });
    if (await w.evaluate(() => window.UI.app.estado.fase) === 'perfis') { await w.click('.perfil-circulo:not(.perfil-com-pin)'); await w.waitForFunction(() => window.UI.app.estado.fase === 'app'); }
    await opcao('Simular atualização com erro no download');
    await w.waitForSelector('.atualizacao-fundo h2:has-text("Atualização disponível")', { timeout: 3000 });
    t = await caixa();
    conferir(/Para continuar usando/.test(t), 'demo em uso: caixa "Para continuar usando"', 'demo em uso: ' + t);
    await w.click('.atualizacao-fundo button:has-text("Atualizar agora")');
    await w.waitForSelector('.atualizacao-fundo button:has-text("Tentar de novo")', { timeout: 5000 })
      .then(() => ok('demo: erro no download → "Tentar de novo"'), () => bug('demo: sem "Tentar de novo"'));
    await w.screenshot({ path: path.join(SHOTS, '04-erro.png') });
    await w.click('.atualizacao-fundo button:has-text("Tentar de novo")');
    await w.waitForFunction(() => /reiniciaria aqui/.test((document.querySelector('.atualizacao-fundo') || {}).innerText || ''), null, { timeout: 8000 })
      .then(() => ok('demo: "Tentar de novo" termina em "reiniciaria aqui"'), () => bug('demo: "Tentar de novo" não terminou'));
    await w.waitForFunction(() => !document.querySelector('.atualizacao-fundo'), null, { timeout: 10000 }).catch(() => {});
    conferir(await w.evaluate(() => window.UI.app.estado.fase) === 'app', 'demo: a conta continua aberta depois', 'demo: fase mudou');
    for (const e of erros) bug(e);
  } catch (e) {
    bug('roteiro parou: ' + e.message);
  } finally {
    await nav.close();
    srv.close();
    console.log(`\nQA31 demonstração: ${oks} OK, ${bugs} BUG (fotos em ${SHOTS})`);
  }
})();
