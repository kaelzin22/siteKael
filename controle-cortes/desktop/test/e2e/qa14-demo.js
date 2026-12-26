'use strict';
// QA14 — a demonstração (mock-cc.js) não pode mostrar uma coisa que o app real não faz: observação digitada em várias
// linhas e cliente/referência com espaços repetidos. O núcleo (e a nuvem) troca quebras de linha e caracteres de
// controle por espaço e junta espaços repetidos; a demonstração guardava como foi digitado (o detalhe mostrava as linhas).
// Mesmo fluxo pela tela no app REAL (Electron + nuvem local) e na demonstração (navegador), comparando o detalhe.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa14-demo.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const L = require('./qa2-lib');

const R = L.relatorio();
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const U = 'qa14m' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function servir() {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      const p = path.normalize(path.join(RENDERER, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!p.startsWith(RENDERER) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, () => ok(s));
  });
}

// Lança pela Home (observação com Enter no meio, cliente com espaço duplo) e lê o detalhe.
async function lancarELer(w, ref) {
  await w.click('.aba[data-aba=home]');
  await w.waitForSelector('form.reg-form');
  await w.fill('form.reg-form [name=cliente]', 'Loja   Bela');
  await w.keyboard.press('Escape');
  await w.fill('form.reg-form [name=referencia]', ref);
  await w.fill('form.reg-form [name=total_pecas]', '2');
  await w.fill('form.reg-form [name=valor_peca]', '1,00');
  await w.click('form.reg-form [name=observacao]');
  await w.keyboard.type('Linha um');
  await w.keyboard.press('Enter');
  await w.keyboard.type('Linha dois');
  await w.click('button:has-text("Registrar entrada")');
  await w.waitForSelector(`.mov-linha:has-text("${ref}")`);
  await w.click(`.mov-linha:has-text("${ref}")`);
  await w.waitForSelector('.modal .detalhe-obs p');
  const r = await w.evaluate(() => ({ obs: document.querySelector('.modal .detalhe-obs p').textContent, cliente: document.querySelector('.modal .modal-titulos p').textContent }));
  await w.keyboard.press('Escape');
  return r;
}

(async () => {
  const amb = L.criarAmbiente('qa14-demo');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P, nav, srv;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Demo QA14', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, reg.corpo.access_token);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, reg.corpo.access_token);
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768 });
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    const real = await lancarELer(P.w, 'OBS-1');
    R.info('app real: ' + JSON.stringify(real));

    srv = await servir();
    nav = await chromium.launch();
    const pg = await nav.newPage({ viewport: { width: 1366, height: 768 } });
    const errosDemo = [];
    pg.on('pageerror', (e) => errosDemo.push(e.message));
    await pg.goto(`http://localhost:${srv.address().port}/index.html`);
    await pg.waitForSelector('.perfil-circulo[data-usuario="boaesperanca"]');
    await pg.click('.perfil-circulo[data-usuario="boaesperanca"]');
    await pg.fill('.modal-login [name=senha]', '123456');
    await pg.press('.modal-login [name=senha]', 'Enter');
    await pg.waitForSelector('.perfil-circulo[data-id]');
    await pg.click('.perfil-circulo[data-id] >> nth=0');
    await pg.waitForFunction(() => window.UI.app.estado.fase === 'app');
    const demo = await lancarELer(pg, 'OBS-1');
    R.info('demonstração: ' + JSON.stringify(demo));
    R[demo.obs === real.obs ? 'ok' : 'bug'](`observação em duas linhas: real "${real.obs}" · demonstração "${demo.obs}"`);
    R[demo.cliente === real.cliente ? 'ok' : 'bug'](`cliente com espaços repetidos: real "${real.cliente}" · demonstração "${demo.cliente}"`);
    errosDemo.forEach((e) => R.bug('demonstração pageerror: ' + e));
  } catch (e) {
    R.bug('ERRO NO SCRIPT: ' + (e.stack || e).toString().slice(0, 800));
  } finally {
    if (P) P.erros.forEach((e) => R.bug('console/erro: ' + e));
    amb.log.forEach((e) => R.bug(e));
    if (nav) await nav.close().catch(() => {});
    if (srv) srv.close();
    await L.encerrarTudo(amb);
    const b = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n== ${R.linhas.length - b} ok/info, ${b} bug(s) ==`);
    process.exit(0);
  }
})();
