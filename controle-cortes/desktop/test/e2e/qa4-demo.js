'use strict';
// QA4 — demonstração (mock-cc.js) dentro de um iframe de OUTRA origem, como o dono vê no claude.ai:
// aviso dos 5 computadores, vencer/espera pelo painel com modal aberto (modal não pode sobrar na tela nova),
// cenário "vencendo" (timer) com a confirmação aberta, ícone do calendário (clique e teclado) e tamanhos pequenos.
// Rodar: cd desktop && node test/e2e/qa4-demo.js   (usa /usr/bin/google-chrome)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('./qa2-lib').vigiarBugs(); // QA 29: terminou com BUG → código de saída 1

const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const SAIDA = path.join(process.env.QA2_DIR || '/tmp/claude-0/s/645939933485/scratchpad/qa-e2e', 'qa4-demo');
const R = { linhas: [], ok(t) { this.linhas.push('OK   ' + t); console.log('OK   ' + t); }, bug(t) { this.linhas.push('BUG  ' + t); console.log('BUG  ' + t); }, info(t) { this.linhas.push('INFO ' + t); console.log('INFO ' + t); } };
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

function servir(raiz, html) {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      if (html) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
      const p = path.normalize(path.join(raiz, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!p.startsWith(raiz) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream', 'Access-Control-Allow-Origin': '*' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, () => ok(s));
  });
}

async function abrirDemo(browser, { largura = 1280, altura = 800, cenario = '', sandbox = null } = {}) {
  const sApp = await servir(RENDERER);
  const pApp = sApp.address().port;
  const src = `http://127.0.0.1:${pApp}/index.html${cenario}`;
  const sPai = await servir(null, `<!doctype html><html><body style="margin:0"><iframe id="f" src="${src}" ${sandbox ? `sandbox="${sandbox}"` : ''} style="width:${largura}px;height:${altura}px;border:0"></iframe></body></html>`);
  const page = await browser.newPage({ viewport: { width: largura + 10, height: altura + 10 } });
  const erros = [];
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push(`${m.type()}: ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  await page.goto(`http://localhost:${sPai.address().port}/`);
  let f = null;
  for (let i = 0; i < 50 && !f; i++) { f = page.frames().find((x) => x.url().startsWith(`http://127.0.0.1:${pApp}`)); if (!f) await esperar(100); }
  await f.waitForSelector('#raiz > *');
  const d = {
    page, f, erros,
    fase: () => f.evaluate(() => window.UI.app.estado.fase),
    esperarFase: (x, ms = 15000) => f.waitForFunction((y) => window.UI.app.estado.fase === y, x, { timeout: ms }),
    async entrar(usuario = 'boaesperanca', senha = '123456', perfil = 'Moacir') {
      await f.click(`.perfil-circulo[data-usuario="${usuario}"]`);
      await f.fill('.modal-login [name=senha]', senha);
      await page.keyboard.press('Enter');
      await d.esperarFase('perfis');
      await f.click(`.perfil-circulo:has-text("${perfil}")`);
      await d.esperarFase('app');
    },
    async demo(item) {
      await f.click('button:text-is("Demonstração")');
      await f.click(`button:has-text("${item}")`);
      if (await f.isVisible(`button:has-text("${item}")`)) await f.click('button:text-is("Demonstração")');
    },
    async semModal(onde) {
      await esperar(350);
      const r = await f.evaluate(() => ({ fundos: document.querySelectorAll('.modal-fundo').length, aberto: window.UI.temModalAberto() }));
      if (!r.fundos && !r.aberto) R.ok(`${onde}: nenhum modal sobrou`); else R.bug(`${onde}: modal sobrou: ${JSON.stringify(r)}`);
    },
    async fechar() { await page.close(); sApp.close(); sPai.close(); },
  };
  return d;
}

const pixels = async (page) => page.screenshot();
function diff(a, b) { let n = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) n++; return n + Math.abs(a.length - b.length); }

(async () => {
  fs.mkdirSync(SAIDA, { recursive: true });
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  try {
    // ---------- 5 computadores, vencer e espera com modal aberto ----------
    {
      const d = await abrirDemo(browser);
      const { f, page } = d;
      try {
        await d.entrar();
        await d.demo('Próximo login: conta já em 5 computadores');
        await f.click('.barra-perfil'); await f.click('.menu-item:has-text("Sair da conta")');
        await d.esperarFase('inicial');
        await f.click('.perfil-circulo[data-usuario="boaesperanca"]');
        await f.fill('.modal-login [name=senha]', '123456');
        await page.keyboard.press('Enter');
        await f.waitForSelector('.modal h2:has-text("Limite de 5 computadores")', { timeout: 5000 })
          .then(() => R.ok('demo: aviso "Limite de 5 computadores" com o passo a passo'), () => R.bug('demo: aviso dos 5 computadores não apareceu'));
        const passos = await f.$$eval('.modal .limite-passo', (l) => l.length);
        if (passos === 4) R.ok('demo: 4 passos no aviso'); else R.bug('demo: passos no aviso = ' + passos);
        await page.keyboard.press('Enter');
        await d.semModal('demo: Enter fecha o aviso');
        await d.entrar();

        // detalhe + confirmação abertos → vencer pelo painel
        await f.click('.aba[data-aba=estoque]');
        await f.click('.tab-estoque .tabela-linha >> nth=0');
        await f.click('.modal button:has-text("Excluir")');
        await f.waitForSelector('.modal-perigo');
        const antes = await f.$$eval('.tab-estoque .tabela-linha', (l) => l.length);
        await d.demo('Fazer a assinatura vencer agora');
        await d.esperarFase('pagamento', 5000).then(() => R.ok('demo: vencer com confirmação aberta → pagamento'), async () => R.bug('demo: vencer com modal → ' + await d.fase()));
        await d.semModal('demo: venceu');
        await f.click('button:has-text("Simular pagamento (teste)")');
        await d.esperarFase('app', 15000);
        await f.click('.aba[data-aba=estoque]');
        await f.waitForSelector('.tab-estoque .tabela-linha');
        const depois = await f.$$eval('.tab-estoque .tabela-linha', (l) => l.length);
        if (depois === antes) R.ok('demo: nada excluído pela confirmação fechada na troca de tela'); else R.bug(`demo: estoque ${antes} → ${depois}`);

        // edição aberta → 3 outros computadores (espera) → libera
        await f.click('.tab-estoque .tabela-linha >> nth=0');
        await f.click('.modal button:has-text("Editar")');
        await d.demo('Simular 3 outros computadores usando a conta');
        await d.esperarFase('limite', 5000).then(() => R.ok('demo: espera com a edição aberta'), async () => R.bug('demo: espera → ' + await d.fase()));
        await d.semModal('demo: espera');
        const lista = await f.$$eval('.limite-uso-lista li', (l) => l.map((x) => x.textContent).join(' | '));
        if (/ESCRITORIO-PC/.test(lista)) R.ok('demo: espera lista os 3 outros'); else R.bug('demo: lista da espera: ' + lista);
        await d.demo('Fechar o programa em um dos outros');
        await d.esperarFase('app', 10000).then(() => R.ok('demo: espera libera sozinha'), async () => R.bug('demo: espera não liberou: ' + await d.fase()));

        // aviso de vencimento (2 dias → 1 dia) e Configurações → Computadores
        await d.demo('Faltar 2 dias para vencer');
        await f.waitForSelector('.faixa:not([hidden])', { timeout: 5000 });
        const faixa = (await f.textContent('.faixa')).trim();
        if (faixa === '2 dias para vencer') R.ok('demo: aviso "2 dias para vencer"'); else R.bug('demo: aviso: ' + faixa);
        const caixa = await f.$eval('.faixa', (e) => { const r = e.getBoundingClientRect(); return { x: r.right, y: r.bottom, w: innerWidth, h: innerHeight }; });
        if (caixa.w - caixa.x < 40 && caixa.h - caixa.y < 40) R.ok('demo: aviso no canto inferior direito'); else R.bug('demo: posição do aviso ' + JSON.stringify(caixa));
        await f.click('.aba-config'); await f.click('.config-item[data-secao=computadores]');
        await f.waitForSelector('.aparelho');
        const cont = await f.textContent('.contador');
        if (/de 5 computadores · \d de 3 usando agora/.test(cont)) R.ok('demo: Computadores "' + cont + '"'); else R.bug('demo: contador de computadores: ' + cont);
        if (d.erros.length) R.bug('demo: erros no console: ' + d.erros.join(' || ')); else R.ok('demo (5 PCs/vencer/espera): nenhum erro no console');
      } catch (e) { R.bug('demo: FALHA ' + e.message.split('\n')[0]); await page.screenshot({ path: path.join(SAIDA, 'falha-1.png') }); }
      await d.fechar();
    }

    // ---------- cenário "vencendo" (timer de 20 s) com a edição aberta ----------
    {
      const d = await abrirDemo(browser, { cenario: '#cenario-vencendo' });
      const { f, page } = d;
      try {
        await d.entrar();
        await f.click('.mov-linha >> nth=0');
        await f.click('.modal button:has-text("Editar")');
        await f.fill('.modal [name=observacao]', 'digitando quando venceu');
        await d.esperarFase('pagamento', 30000).then(() => R.ok('demo vencendo: timer vence com a edição aberta → pagamento'), async () => R.bug('demo vencendo: ' + await d.fase()));
        await d.semModal('demo vencendo');
        // Enter na tela de pagamento não pode agir num modal que sumiu
        await page.keyboard.press('Enter');
        await esperar(300);
        if (await d.fase() === 'pagamento') R.ok('demo vencendo: Enter depois não faz nada estranho'); else R.bug('demo vencendo: Enter mudou a fase para ' + await d.fase());
        if (d.erros.length) R.bug('demo vencendo: erros no console: ' + d.erros.join(' || ')); else R.ok('demo vencendo: nenhum erro no console');
      } catch (e) { R.bug('demo vencendo: FALHA ' + e.message.split('\n')[0]); await page.screenshot({ path: path.join(SAIDA, 'falha-2.png') }); }
      await d.fechar();
    }

    // ---------- foco depois de redesenhar a lista (admin +1 mês, renomear perfil, Esc com a ação em andamento) ----------
    {
      const d = await abrirDemo(browser, { cenario: '?cenario=admin', sandbox: 'allow-scripts allow-forms' });
      const { f, page } = d;
      try {
        await d.entrar('mickael2254', 'mickael2254', 'Administrador');
        await f.evaluate(() => window.cc.perfis.criar('Segundo'));
        await f.click('.aba[data-aba=clientes]');
        await f.waitForSelector('.tab-clientes .tabela-linha');
        const b = f.locator('.tab-clientes .tabela-linha >> nth=1 >> button:has-text("+1 mês")');
        const chave = await b.getAttribute('data-chave');
        await b.click();
        await f.fill('.modal [name=senha_admin]', 'mickael2254');
        await page.keyboard.press('Enter');
        await f.waitForSelector('.modal', { state: 'detached' });
        await esperar(600);
        const foco = await f.evaluate(() => document.activeElement.dataset.chave || document.activeElement.tagName);
        if (foco === chave) R.ok('demo admin: depois do +1 mês o foco volta ao mesmo botão'); else R.bug(`demo admin: foco em ${foco} (esperado ${chave})`);
        // Configurações → Perfis: renomear (lenta) e Esc antes de terminar
        await f.click('.aba-config'); await f.click('.config-item[data-secao=perfis]');
        await f.waitForSelector('.perfil-linha');
        await f.evaluate(() => { const o = window.cc.perfis.renomear; window.cc.perfis.renomear = async (...a) => { await new Promise((r) => setTimeout(r, 1200)); return o(...a); }; });
        const linhaNaoEu = f.locator('.perfil-linha:not(.perfil-eu)').first();
        if (await linhaNaoEu.count()) {
          await linhaNaoEu.locator('button:has-text("Renomear")').click();
          await f.fill('.modal [name=nome]', 'Renomeado Agora');
          await page.keyboard.press('Enter'); await esperar(150); await page.keyboard.press('Escape');
          await esperar(1800);
          const nomes = await f.$$eval('.perfil-linha strong', (l) => l.map((x) => x.textContent));
          if (nomes.includes('Renomeado Agora')) R.ok('demo: Esc com o renomear em andamento → lista atualiza quando termina'); else R.bug('demo: Esc no renomear: lista ' + nomes.join(', '));
        } else R.info('demo admin: só 1 perfil, renomear não testado');
        if (d.erros.length) R.bug('demo admin: erros no console: ' + d.erros.join(' || ')); else R.ok('demo admin: nenhum erro no console');
      } catch (e) { R.bug('demo admin: FALHA ' + e.message.split('\n')[0]); await page.screenshot({ path: path.join(SAIDA, 'falha-admin.png') }); }
      await d.fechar();
    }

    // ---------- calendário no iframe + tamanhos pequenos ----------
    for (const [l, a, sandbox] of [[1366, 768, null], [1024, 768, 'allow-scripts allow-forms'], [1024, 640, null]]) {
      const d = await abrirDemo(browser, { largura: l, altura: a, sandbox });
      const { f, page } = d;
      const rot = `demo ${l}x${a}${sandbox ? ' sandbox' : ''}`;
      try {
        await d.entrar();
        await f.waitForSelector('.painel-registro .data-cal');
        await esperar(500);
        const s0 = await pixels(page);
        // Clique do mouse onde está o ícone (o <input type=date> invisível fica por cima dele).
        const bc = await f.$eval('.painel-registro .data-cal', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
        await page.mouse.click(bc.x, bc.y);
        await esperar(600);
        const s1 = await pixels(page);
        const n = diff(s0, s1);
        await page.screenshot({ path: path.join(SAIDA, `cal-${l}x${a}.png`) });
        if (n > 2000) R.ok(`${rot}: clique no ícone abre o calendário (${n} bytes mudaram)`); else R.bug(`${rot}: clique no ícone do calendário não abriu nada (${n})`);
        await page.keyboard.press('Escape');
        await esperar(300);
        // teclado: Tab até o botão e Enter (no iframe de outra origem showPicker é recusado → foco vai para o texto)
        await f.focus('.painel-registro .data-cal');
        await page.keyboard.press('Enter');
        await esperar(500);
        const foco = await f.evaluate(() => document.activeElement.className);
        R.info(`${rot}: Enter no botão do calendário → foco em "${foco}"`);
        await page.keyboard.press('Escape');
        // nada transborda na horizontal em cada aba
        for (const aba of ['home', 'pesquisa', 'estoque', 'configuracoes']) {
          await f.click(aba === 'configuracoes' ? '.aba-config' : `.aba[data-aba=${aba}]`);
          await esperar(500);
          const o = await f.evaluate(() => { const r = document.querySelector('.rolagem'); return { sw: r.scrollWidth, cw: r.clientWidth, doc: document.documentElement.scrollWidth, w: innerWidth }; });
          if (o.sw > o.cw + 1 || o.doc > o.w + 1) R.bug(`${rot} ${aba}: rolagem horizontal ${JSON.stringify(o)}`);
        }
        // o nome BN ESTOQUE na barra continua visível e pequeno
        const marca = await f.$eval('.barra-marca', (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e.querySelector('.barra-nome')); return { w: r.width, h: r.height, vis: r.width > 0 && s.display !== 'none', fs: s.fontSize }; }).catch(() => null);
        R.info(`${rot}: marca na barra ${JSON.stringify(marca)}`);
        await page.screenshot({ path: path.join(SAIDA, `config-${l}x${a}.png`) });
        if (d.erros.length) R.bug(`${rot}: erros no console: ` + d.erros.join(' || ')); else R.ok(`${rot}: nenhum erro no console`);
      } catch (e) { R.bug(`${rot}: FALHA ` + e.message.split('\n')[0]); await page.screenshot({ path: path.join(SAIDA, `falha-${l}x${a}.png`) }); }
      await d.fechar();
    }
  } finally {
    await browser.close();
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
