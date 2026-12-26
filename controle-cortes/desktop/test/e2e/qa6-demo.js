'use strict';
// QA6 — demonstração (mock-cc.js): itens do painel "Demonstração" ainda sem teste — "Fazer vencer em 10 segundos"
// (vence de verdade; Sair da conta / trocar de conta / "Faltar 2 dias" durante a contagem), cada item sem conta
// aberta, o admin, "Recomeçar a demonstração" — em file:// e num iframe de outra origem, em 1024x640. Também:
// o painel não cobre botões do app (rodapé dos modais, "Mostrar mais").
// Rodar: cd desktop && node test/e2e/qa6-demo.js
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

async function painel(f, texto) {
  if (!(await f.isVisible('button:text-is("Fazer a assinatura vencer agora")'))) await f.click('button:text-is("Demonstração")');
  await f.click(`button:text-is("${texto}")`);
  await esperar(150);
}
const avisoPainel = (f) => f.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === 'Recomeçar a demonstração'); return b && b.nextElementSibling ? b.nextElementSibling.textContent : null; });
const fase = (f) => f.evaluate(() => window.UI.app.estado.fase);
// Fecha o menu do painel (ele fica aberto depois de um item, para mostrar o aviso).
async function fecharPainel(f) { if (await f.isVisible('button:text-is("Fazer a assinatura vencer agora")')) await f.click('button:text-is("Demonstração")'); }
async function abrirConta(f, usuario, senha) {
  await fecharPainel(f);
  await f.click(`.perfil-circulo[data-usuario="${usuario}"]`);
  await f.fill('.modal-login [name=senha]', senha);
  await f.press('.modal-login [name=senha]', 'Enter');
  await f.waitForFunction(() => ['perfis', 'pagamento'].includes(window.UI.app.estado.fase), null, { timeout: 10000 });
  if (await fase(f) === 'perfis') { await f.click('.perfil-circulo:not(.perfil-mais) >> nth=0'); await f.waitForFunction(() => window.UI.app.estado.fase === 'app'); }
}
async function sair(f) { await fecharPainel(f); await f.evaluate(() => window.UI.app.sairDaConta()); await f.waitForSelector('.perfil-circulo[data-usuario]'); }

async function rodar(nome, f) {
  await f.waitForSelector('.perfil-circulo[data-usuario]');
  // 1) sem conta aberta
  for (const it of ['Fazer a assinatura vencer agora', 'Fazer vencer em 10 segundos', 'Faltar 2 dias para vencer', 'Simular 3 outros computadores usando a conta', 'Fechar o programa em um dos outros']) {
    await painel(f, it);
    const a = await avisoPainel(f);
    if (a === 'Abra uma conta primeiro.') R.ok(`${nome}: sem conta, "${it}" → ${a}`); else R.bug(`${nome}: sem conta, "${it}" → "${a}"`);
  }
  await esperar(1500);
  const a0 = await avisoPainel(f);
  if (/Vence em/.test(a0)) R.bug(`${nome}: sem conta, a contagem de 10 s começou mesmo assim ("${a0}")`);

  // 2) 10 segundos → vence de verdade
  await abrirConta(f, 'boaesperanca', '123456');
  await painel(f, 'Fazer vencer em 10 segundos');
  await esperar(2200);
  R.info(`${nome}: contagem → "${await avisoPainel(f)}"`);
  await f.click('.aba[data-aba=estoque]');
  await f.waitForFunction(() => window.UI.app.estado.fase === 'pagamento', null, { timeout: 15000 }).then(
    async () => R.ok(`${nome}: 10 s → tela de pagamento "${await f.textContent('.pag-h1')}" / painel "${await avisoPainel(f)}"`),
    async () => R.bug(`${nome}: 10 s passaram e não venceu (fase ${await fase(f)})`));
  // pagar (simular) → volta
  await f.click('button:has-text("Pix")').catch(() => {});
  const bSim = await f.waitForSelector('button:has-text("Simular pagamento (teste)")', { timeout: 8000 }).catch(() => null);
  if (bSim) { await bSim.click(); await f.waitForFunction(() => window.UI.app.estado.fase === 'app', null, { timeout: 15000 }).then(() => R.ok(`${nome}: simular pagamento → volta ao app`), () => R.bug(`${nome}: simular não liberou`)); }
  else R.bug(`${nome}: sem "Simular pagamento (teste)" na tela de vencida`);

  // 3) contagem e "Sair da conta" antes do fim
  if (await fase(f) === 'app') {
    await painel(f, 'Fazer vencer em 10 segundos');
    await esperar(1200);
    await sair(f);
    await esperar(10500);
    const a = await avisoPainel(f);
    if (/Assinatura vencida/.test(a)) R.bug(`${nome}: saiu da conta durante a contagem e o painel diz "${a}" (nenhuma conta aberta)`); else R.ok(`${nome}: saiu durante a contagem → "${a}"`);
    // a conta venceu escondida? abrir de novo
    await abrirConta(f, 'boaesperanca', '123456');
    R.info(`${nome}: reabrir depois da contagem → fase ${await fase(f)}`);
    if (await fase(f) === 'pagamento') {
      const b = await f.waitForSelector('button:has-text("Simular pagamento (teste)")', { timeout: 8000 }).catch(() => null);
      if (b) { await b.click(); await f.waitForFunction(() => window.UI.app.estado.fase !== 'pagamento', null, { timeout: 15000 }).catch(() => {}); }
      if (await fase(f) === 'perfis') { await f.click('.perfil-circulo:not(.perfil-mais) >> nth=0'); await f.waitForFunction(() => window.UI.app.estado.fase === 'app'); }
    }
  }
  // 4) contagem e "Faltar 2 dias" cancela
  if (await fase(f) === 'app') {
    await painel(f, 'Fazer vencer em 10 segundos');
    await esperar(1200);
    await painel(f, 'Faltar 2 dias para vencer');
    await esperar(10500);
    if (await fase(f) === 'app') R.ok(`${nome}: "Faltar 2 dias" cancela a contagem`); else R.bug(`${nome}: venceu mesmo depois de "Faltar 2 dias" (${await fase(f)})`);
    const faixa = await f.$eval('.faixa', (e) => (e.hidden ? '(escondida)' : e.textContent)).catch(() => '(sem faixa)');
    if (/2 dias para vencer/.test(faixa)) R.ok(`${nome}: faixa "${faixa}"`); else R.bug(`${nome}: faixa depois de "Faltar 2 dias": ${faixa}`);
    // o painel (fechado) não cobre botões do app
    await fecharPainel(f);
    await f.click('.aba[data-aba=home]');
    await f.waitForSelector('.mov-linha');
    await f.click('.mov-linha >> nth=0');
    await f.waitForSelector('.modal .detalhe');
    await esperar(300);
    const cobertos = await f.evaluate(() => [...document.querySelectorAll('.modal-rodape button, .mais-btn:not([hidden]), .faixa:not([hidden])')].filter((b) => {
      const r = b.getBoundingClientRect(); if (!r.width) return false;
      return [[r.left + 3, r.top + 3], [r.left + 3, r.bottom - 3], [r.right - 3, r.bottom - 3], [r.left + r.width / 2, r.top + r.height / 2]].some(([x, y]) => { const e = document.elementFromPoint(x, y); return e && !b.contains(e) && e.closest('button') && !e.closest('#raiz') && !e.closest('.modal-fundo'); });
    }).map((b) => b.textContent.trim()));
    if (cobertos.length) R.bug(`${nome}: o painel Demonstração cobre ${JSON.stringify(cobertos)}`); else R.ok(`${nome}: o painel não cobre botões do modal`);
    await f.press('.modal', 'Escape');
  }
  // 5) admin
  await sair(f);
  if (await f.$('.perfil-circulo[data-usuario="mickael2254"]')) {
    await abrirConta(f, 'mickael2254', 'mickael2254');
    for (const it of ['Fazer a assinatura vencer agora', 'Faltar 2 dias para vencer', 'Simular 3 outros computadores usando a conta']) {
      await painel(f, it);
      const a = await avisoPainel(f);
      if (/admin/.test(a) && await fase(f) === 'app') R.ok(`${nome}: admin, "${it}" → ${a}`); else R.bug(`${nome}: admin, "${it}" → "${a}" fase ${await fase(f)}`);
    }
    await painel(f, 'Fazer vencer em 10 segundos');
    await esperar(11000);
    const a = await avisoPainel(f);
    if (await fase(f) === 'app' && !/Assinatura vencida/.test(a)) R.ok(`${nome}: admin, 10 s → "${a}"`); else R.bug(`${nome}: admin, "Fazer vencer em 10 segundos" → "${a}" (fase ${await fase(f)})`);
    await sair(f);
  }
  // 6) recomeçar
  await painel(f, 'Recomeçar a demonstração');
  await f.waitForSelector('.perfil-circulo[data-usuario]', { timeout: 10000 }).then(() => R.ok(`${nome}: Recomeçar → tela inicial`), () => R.bug(`${nome}: Recomeçar não voltou à tela inicial`));
}

(async () => {
  const browser = await chromium.launch({ executablePath: fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined });
  const servidores = [];
  const erros = [];
  try {
    // file://, cenário admin (admin + clientes salvos)
    const p1 = await browser.newPage({ viewport: { width: 1024, height: 640 } });
    p1.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push('file: ' + m.text().slice(0, 200)); });
    p1.on('pageerror', (e) => erros.push('file pageerror: ' + e.message));
    await p1.goto('file://' + path.join(RENDERER, 'index.html') + '?cenario=admin');
    await rodar('file://', p1.mainFrame());
    await p1.close();

    // iframe de outra origem
    const sApp = await servir(RENDERER); servidores.push(sApp);
    const pApp = sApp.address().port;
    const sPai = await servir(null, `<!doctype html><html><body style="margin:0"><iframe src="http://127.0.0.1:${pApp}/index.html#cenario-admin" sandbox="allow-scripts allow-same-origin allow-forms" style="width:1024px;height:640px;border:0"></iframe></body></html>`); servidores.push(sPai);
    const p2 = await browser.newPage({ viewport: { width: 1034, height: 650 } });
    p2.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push('iframe: ' + m.text().slice(0, 200)); });
    p2.on('pageerror', (e) => erros.push('iframe pageerror: ' + e.message));
    await p2.goto(`http://localhost:${sPai.address().port}/`);
    let f = null;
    for (let i = 0; i < 50 && !f; i++) { f = p2.frames().find((x) => x.url().startsWith(`http://127.0.0.1:${pApp}`)); if (!f) await esperar(100); }
    await rodar('iframe', f);
    if (!erros.length) R.ok('sem erros no console'); else R.bug('erros: ' + erros.slice(0, 5).join(' || '));
  } catch (e) {
    R.bug('EXCEÇÃO: ' + (e && e.stack || e));
  } finally {
    await browser.close();
    servidores.forEach((s) => s.close());
    console.log('\n' + R.n + ' bug(s)');
  }
})();
