'use strict';
// QA20 — DEMONSTRAÇÃO (mock-cc.js no navegador) igual ao app real:
// PIN colado com 7 números não entra sozinho; "Criar PIN" com a lista velha (PIN criado "em outro computador") avisa e
// a lista vira "Trocar PIN"; perfil travado destrava sozinho na hora (janela aberta); "Cancelar" na espera e depois
// "Permitir" no e-mail → a próxima entrada abre direto (como a nuvem); passar o mouse no e-mail não troca o botão
// "Permitir" debaixo do mouse.
// Rodar: cd desktop && node test/e2e/qa20-demo.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const L = require('./qa2-lib');

const R = L.relatorio();
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));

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
const fase = (w) => w.evaluate(() => window.UI.app.estado.fase);
const esperarFase = (w, f, ms = 10000) => w.waitForFunction((x) => window.UI && window.UI.app.estado.fase === x, f, { timeout: ms });
const erroVisivel = (w, sel = '') => w.evaluate((sel) => [...document.querySelectorAll(sel + ' .msg-erro')].filter((e) => !e.hidden && e.textContent.trim()).map((e) => e.textContent.trim()).join(' | '), sel);
async function vigiarToasts(w) {
  await w.evaluate(() => {
    window.__toasts = [];
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.textContent.trim()); })))
      .observe(document.body, { childList: true, subtree: true });
  });
}
const toasts = (w) => w.evaluate(() => (window.__toasts || []).splice(0));
const painel = (w, abrir = true) => w.evaluate((a) => { const m = document.querySelector('.demo-menu'); if (m) m.style.display = a ? 'block' : 'none'; }, abrir);
async function itemDemo(w, comeco) { await painel(w, true); await w.click(`.demo-menu button:has-text("${comeco}")`); await painel(w, false); }
async function entrarCirculo(w, usuario, senha) {
  await w.click(`.perfil-circulo[data-usuario="${usuario}"]`);
  await w.waitForSelector('.modal-login [name=senha]');
  await w.fill('.modal-login [name=senha]', senha);
  await w.keyboard.press('Enter');
}
async function sairConta(w) {
  await w.click('.barra-perfil');
  await w.click('.menu-perfil .menu-item:has-text("Sair da conta")');
  const conf = await w.waitForSelector('.modal button:has-text("Sair da conta")', { timeout: 1500 }).catch(() => null);
  if (conf) await conf.click();
  await esperarFase(w, 'inicial');
}

(async () => {
  const s = await servir();
  const nav = await chromium.launch();
  const erros = [];
  try {
    const w = await nav.newPage({ viewport: { width: 1300, height: 820 } });
    w.on('pageerror', (e) => erros.push(e.message));
    w.on('console', (m) => { if (m.type() === 'error') erros.push(m.text()); });
    await w.clock.install(); // relógio de mentira (anda sozinho; "fastForward" pula a trava de 15 min)
    await w.goto(`http://localhost:${s.address().port}/index.html`);
    await esperarFase(w, 'inicial');
    await vigiarToasts(w);
    await w.waitForSelector('.perfil-circulo[data-usuario="boaesperanca"]');
    await entrarCirculo(w, 'boaesperanca', '123456');
    await esperarFase(w, 'perfis');
    await w.waitForSelector('.perfis-lista .perfil-circulo');

    // ---------- 1) PIN colado com 7 números: fica com 6 e não entra sozinho ----------
    await w.click('.perfil-circulo:has-text("Kátia")');
    await w.waitForSelector('.modal-pin [name=pin]');
    await w.keyboard.insertText('1357901');
    await w.waitForTimeout(1200);
    const v = await w.inputValue('.modal-pin [name=pin]');
    conferir(v === '135790' && (await fase(w)) === 'perfis', 'demo: PIN colado com 7 números fica com 6 e não entra sozinho', `demo: PIN colado com 7 → "${v}", fase ${await fase(w)}`);
    await w.keyboard.press('Enter');
    await esperarFase(w, 'app');
    R.ok('demo: Enter entra com os 6 números');

    // ---------- 2) "Criar PIN" com a lista velha ----------
    await w.click('.aba[data-aba=configuracoes]');
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfil-linha:has-text("Moacir") button:has-text("Criar PIN")');
    await w.click('.perfil-linha:has-text("Moacir") button:has-text("Criar PIN")');
    await w.waitForSelector('.modal [name=pin_novo]');
    await w.evaluate(async () => { const p = (await window.cc.perfis.listar()).find((x) => x.nome === 'Moacir'); await window.cc.perfis.definirPin(p.id, { pin_novo: '111222' }); });
    await toasts(w);
    await w.fill('.modal [name=pin_novo]', '333444');
    await w.fill('.modal [name=pin_novo2]', '333444');
    await w.keyboard.press('Enter');
    const fechou = await w.waitForSelector('.modal', { state: 'detached', timeout: 8000 }).then(() => true, () => false);
    const lista = await w.waitForSelector('.perfil-linha:has-text("Moacir") button:has-text("Trocar PIN")', { timeout: 8000 }).then(() => true, () => false);
    await w.waitForTimeout(300);
    const t = await toasts(w);
    conferir(fechou && lista && t.some((x) => /já tem PIN \(criado em outro computador\)/.test(x)),
      'demo: "Criar PIN" com a lista velha avisa, fecha e a lista mostra "Trocar PIN" (como o app real)',
      `demo: "Criar PIN" lista velha: fechou=${fechou} lista=${lista} toasts=${JSON.stringify(t)} erro=${await erroVisivel(w, '.modal')}`);

    // ---------- 3) perfil travado destrava sozinho com a janela aberta ----------
    await w.click('.barra-perfil');
    await w.click('.menu-perfil .menu-item:has-text("Trocar perfil")');
    await esperarFase(w, 'perfis');
    await w.click('.perfil-circulo:has-text("Moacir")');
    await w.waitForSelector('.modal-pin [name=pin]');
    let ultimo = '';
    for (let i = 1; i <= 5; i++) {
      await w.waitForSelector('.modal-pin [name=pin]:not([disabled])');
      await w.fill('.modal-pin [name=pin]', '00000' + i);
      await w.waitForFunction((n) => { const x = document.querySelector('.modal-pin .msg-erro'); return x && !x.hidden && x.textContent !== n; }, ultimo, { timeout: 8000 });
      ultimo = await w.textContent('.modal-pin .msg-erro');
    }
    const travado = await w.$eval('.modal-pin [name=pin]', (i) => i.disabled);
    conferir(travado && /travado/.test(ultimo), 'demo: 5 PINs errados travam o campo', 'demo: 5 errados: ' + ultimo);
    await w.clock.fastForward('16:00');
    const destravou = await w.waitForSelector('.modal-pin [name=pin]:not([disabled])', { timeout: 5000 }).then(() => true, () => false);
    conferir(destravou, 'demo: passada a trava, o campo do PIN volta sozinho (sem fechar e abrir)', 'demo: campo continua travado depois da hora');
    if (destravou) {
      await w.fill('.modal-pin [name=pin]', '111222');
      await esperarFase(w, 'app');
      R.ok('demo: depois da trava, o PIN certo entra');
    } else await w.keyboard.press('Escape');

    // ---------- 4) "Cancelar" na espera e "Permitir" depois → próxima entrada abre direto ----------
    if ((await fase(w)) !== 'app') { await w.click('.perfil-circulo:has-text("Mikael")'); await esperarFase(w, 'app'); }
    await sairConta(w);
    await itemDemo(w, 'Próximo login: computador novo');
    await entrarCirculo(w, 'boaesperanca', '123456');
    await w.waitForSelector('.aguardando');
    await w.click('.aguardando button:has-text("Cancelar")');
    await w.waitForSelector('.perfil-circulo[data-usuario="boaesperanca"]');
    await painel(w, true);
    // passar o mouse no e-mail e esperar: o "Permitir" debaixo do mouse continua o mesmo botão
    const bPermitir = await w.$('.demo-email .demo-link:text-is("Permitir")');
    await bPermitir.hover();
    await w.waitForTimeout(1800);
    const vivo = await bPermitir.evaluate((b) => b.isConnected);
    conferir(vivo, 'demo: passar o mouse no e-mail não troca o botão "Permitir" (o clique não se perde)', 'demo: o "Permitir" foi redesenhado debaixo do mouse');
    await w.click('.demo-email .demo-link:text-is("Permitir")');
    await painel(w, false);
    await entrarCirculo(w, 'boaesperanca', '123456');
    const r = await Promise.race([
      esperarFase(w, 'perfis', 8000).then(() => 'perfis'),
      w.waitForSelector('.aguardando', { timeout: 8000 }).then(() => 'espera'),
    ]).catch(() => 'nada');
    conferir(r === 'perfis', 'demo: "Cancelar" e depois "Permitir" no e-mail → a próxima entrada abre direto (como a nuvem)', 'demo: depois de Permitir um pedido cancelado → ' + r);

    const reais = erros.filter((x) => !/favicon|ERR_/.test(x));
    conferir(!reais.length, 'demo: sem erros no console', 'demo: erros ' + JSON.stringify(reais.slice(0, 5)));
  } catch (e) {
    R.bug('ERRO NO SCRIPT: ' + String(e.stack || e).slice(0, 900));
  } finally {
    await nav.close();
    s.close();
    const bugs = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n${R.linhas.length} linhas, ${bugs} BUG`);
    process.exit(bugs ? 1 : 0);
  }
})();
