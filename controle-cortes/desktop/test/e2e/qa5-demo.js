'use strict';
// QA5 — demonstração (mock-cc.js) num iframe de OUTRA origem (como no claude.ai): percorre as abas como uma pessoa,
// confere que os números do Estoque batem entre si (cards = soma do "Por cliente" = soma da lista), que a
// Pesquisa conta certo, e que os textos não têm "(s)", NaN, undefined nem "1 peças"/"1 cortes".
// Rodar: cd desktop && node test/e2e/qa5-demo.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('./qa2-lib').vigiarBugs(); // QA 29: terminou com BUG → código de saída 1

const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const R = { n: 0, ok: (t) => console.log('OK   ' + t), bug: (t) => { R.n++; console.log('BUG  ' + t); }, info: (t) => console.log('INFO ' + t) };
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const real = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
const lerReal = (t) => Math.round(Number(t.replace(/[^\d,]/g, '').replace(',', '.')) * 100);
const lerNum = (t) => Number(t.replace(/\D/g, ''));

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

(async () => {
  const browser = await chromium.launch({ executablePath: fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined });
  const servidores = [];
  try {
    const sApp = await servir(RENDERER); servidores.push(sApp);
    const pApp = sApp.address().port;
    const sPai = await servir(null, `<!doctype html><html><body style="margin:0"><iframe src="http://127.0.0.1:${pApp}/index.html" style="width:1366px;height:768px;border:0"></iframe></body></html>`); servidores.push(sPai);
    const page = await browser.newPage({ viewport: { width: 1376, height: 778 } });
    const erros = [];
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
    await page.goto(`http://localhost:${sPai.address().port}/`);
    let f = null;
    for (let i = 0; i < 50 && !f; i++) { f = page.frames().find((x) => x.url().startsWith(`http://127.0.0.1:${pApp}`)); if (!f) await esperar(100); }
    await f.waitForSelector('.perfil-circulo[data-usuario]');
    const usuario = await f.getAttribute('.perfil-circulo[data-usuario]', 'data-usuario');
    await f.click('.perfil-circulo[data-usuario]');
    await f.fill('.modal-login [name=senha]', '123456');
    await page.keyboard.press('Enter');
    await f.waitForFunction(() => window.UI.app.estado.fase === 'perfis' || window.UI.app.estado.fase === 'pagamento', null, { timeout: 10000 });
    R.info('demo: conta ' + usuario + ' → ' + await f.evaluate(() => window.UI.app.estado.fase));
    await f.click('.perfil-circulo:not(.perfil-mais) >> nth=0');
    await f.waitForFunction(() => window.UI.app.estado.fase === 'app');
    const textos = [];
    // Estoque: cards × por cliente × lista
    await f.click('.aba[data-aba=estoque]');
    await f.waitForSelector('.stat .stat-valor');
    await f.waitForSelector('.tab-estoque .tabela-linha, .tab-estoque .vazio');
    await esperar(400);
    const cards = await f.$$eval('.stat-valor', (l) => l.map((x) => x.textContent));
    const porcli = await f.$$eval('.porcli-linha', (l) => l.map((b) => [...b.children].map((x) => x.textContent)));
    const lista = await f.$$eval('.tab-estoque .tabela-linha', (l) => l.map((b) => [...b.children].map((x) => x.textContent)));
    const somaCli = porcli.reduce((s, x) => [s[0] + lerNum(x[2]), s[1] + lerNum(x[3]), s[2] + lerReal(x[4])], [0, 0, 0]);
    const somaLista = lista.reduce((s, x) => [s[0] + 1, s[1] + lerNum(x[4]), s[2] + lerReal(x[6])], [0, 0, 0]);
    const doCard = [lerNum(cards[0]), lerNum(cards[1]), lerReal(cards[2])];
    if (JSON.stringify(doCard) === JSON.stringify(somaCli) && JSON.stringify(doCard) === JSON.stringify(somaLista)) R.ok(`demo Estoque: cards = por cliente = lista (${cards.join(' / ').replace(/\u00a0/g, ' ')})`);
    else R.bug(`demo Estoque não bate: cards ${doCard} por cliente ${somaCli} lista ${somaLista}`);
    const linhaErrada = lista.find((x) => lerReal(x[6]) !== lerNum(x[4]) * lerReal(x[5]));
    if (!linhaErrada) R.ok('demo: total de cada linha = peças × valor por peça'); else R.bug('demo linha: ' + linhaErrada.join(' | '));
    textos.push(await f.evaluate(() => document.body.innerText));
    await f.click('.porcli-linha >> nth=0'); await esperar(400);
    textos.push(await f.evaluate(() => document.body.innerText));
    // Pesquisa
    await f.click('.aba[data-aba=pesquisa]');
    await f.waitForSelector('.tab-pesquisa .tabela-linha');
    await esperar(400);
    const info = (await f.textContent('.res-info')).replace(/\u00a0/g, ' ');
    const linhasP = await f.$$eval('.tab-pesquisa .tabela-linha', (l) => l.map((b) => b.classList.contains('linha-saiu')));
    const nEst = linhasP.filter((x) => !x).length;
    if (info.startsWith(`${linhasP.length} resultado`) && info.includes(`${nEst} em estoque`)) R.ok('demo Pesquisa: ' + info); else R.bug(`demo Pesquisa: "${info}" linhas ${linhasP.length} est ${nEst}`);
    if (nEst === doCard[0]) R.ok('demo: em estoque na Pesquisa = card do Estoque'); else R.bug(`demo: Pesquisa ${nEst} em estoque, card ${doCard[0]}`);
    textos.push(await f.evaluate(() => document.body.innerText));
    for (const aba of ['home', 'configuracoes']) { await f.click(`[data-aba=${aba}]`); await esperar(500); textos.push(await f.evaluate(() => document.body.innerText)); }
    // Home: total com 1 peça
    await f.click('[data-aba=home]');
    await f.fill('.reg-form [name=total_pecas]', '1'); await f.dispatchEvent('.reg-form [name=total_pecas]', 'input');
    await f.fill('.reg-form [name=valor_peca]', '2,5'); await f.dispatchEvent('.reg-form [name=valor_peca]', 'input');
    const det = (await f.textContent('.reg-total-det')).replace(/\u00a0/g, ' ');
    if (det === '1 item × R$ 2,50') R.ok('demo Home: ' + det); else R.bug('demo Home total: ' + det);
    const tudo = textos.join('\n');
    const ruins = [...new Set((tudo.match(/[^\n]{0,30}(\(s\)|\(es\)|\bNaN\b|undefined|\bnull\b|\b1 (dias|peças|cortes|itens|produtos|clientes|resultados)\b)[^\n]{0,20}/g) || []))];
    if (!ruins.length) R.ok('demo textos: sem "(s)", NaN, undefined, "1 cortes"'); else R.bug('demo textos: ' + ruins.slice(0, 8).join(' | '));
    if (!erros.length) R.ok('demo: sem erros no console'); else R.bug('demo erros: ' + erros.slice(0, 5).join(' || '));
    void real;
  } catch (e) {
    R.bug('EXCEÇÃO: ' + (e && e.stack || e));
  } finally {
    await browser.close();
    servidores.forEach((s) => s.close());
    console.log('\n' + R.n + ' bug(s)');
  }
})();
