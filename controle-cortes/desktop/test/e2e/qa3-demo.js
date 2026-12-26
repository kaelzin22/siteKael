'use strict';
// QA3 — demonstração no navegador (mock-cc.js) DENTRO de um iframe de OUTRA origem (como o dono vê no claude.ai):
// com e sem sandbox. Percorre entrar → perfil → abas → detalhe → Configurações (todas as seções) → aviso de 2 dias →
// pagamento antecipado → espera dos 3 computadores → admin. Falha em qualquer erro de página/console.
// Rodar: cd desktop && node test/e2e/qa3-demo.js   (usa /usr/bin/google-chrome; não precisa de Electron)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('./qa2-lib').vigiarBugs(); // QA 29: terminou com BUG → código de saída 1

const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const SAIDA = process.env.QA2_DIR || '/tmp/claude-0/s/645939933485/scratchpad/qa-e2e';
const R = { linhas: [], ok(t) { this.linhas.push('OK   ' + t); console.log('OK   ' + t); }, bug(t) { this.linhas.push('BUG  ' + t); console.log('BUG  ' + t); }, info(t) { this.linhas.push('INFO ' + t); console.log('INFO ' + t); } };
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

function servir(raiz, porta, html) {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      if (html) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
      const p = path.normalize(path.join(raiz, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!p.startsWith(raiz) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream', 'Access-Control-Allow-Origin': '*' }); // fontes num iframe sandbox (origem "null")
      fs.createReadStream(p).pipe(res);
    }).listen(porta, () => ok(s));
  });
}
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function percorrer(browser, rotulo, sandbox, cenario = '') {
  // Porta 0: o sistema escolhe uma livre (porta sorteada já colidiu com outra em uso — EADDRINUSE).
  const sApp = await servir(RENDERER, 0);
  const pApp = sApp.address().port;
  const src = `http://127.0.0.1:${pApp}/index.html${cenario}`;
  const sPai = await servir(null, 0, `<!doctype html><html><body style="margin:0"><iframe id="f" src="${src}" ${sandbox ? `sandbox="${sandbox}"` : ''} style="width:1280px;height:800px;border:0"></iframe></body></html>`);
  const page = await browser.newPage({ viewport: { width: 1300, height: 820 } });
  const erros = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') erros.push(`${m.type()}: ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  const fecharTudo = async () => { await page.close(); sApp.close(); sPai.close(); };
  try {
    await page.goto(`http://localhost:${sPai.address().port}/`);
    let f = null;
    for (let i = 0; i < 50 && !f; i++) { f = page.frames().find((x) => x.url().startsWith(`http://127.0.0.1:${pApp}`)); if (!f) await esperar(100); }
    await f.waitForSelector('#raiz > *');
    const fase = () => f.evaluate(() => window.UI.app.estado.fase);
    const esperarFase = (x, ms = 15000) => f.waitForFunction((y) => window.UI.app.estado.fase === y, x, { timeout: ms });
    if (cenario.includes('admin')) {
      await f.click('.perfil-circulo[data-usuario="mickael2254"]');
      await f.fill('.modal-login [name=senha]', 'mickael2254');
      await page.keyboard.press('Enter');
      await esperarFase('perfis');
      await f.click('.perfil-circulo:not(.perfil-mais)');
      await esperarFase('app');
      await f.click('.aba[data-aba=clientes]');
      await f.waitForSelector('.tab-clientes .tabela-linha');
      const t = await f.textContent('.tab-clientes .tabela-linha');
      if (/de 5 PCs · \d usando/.test(t)) R.ok(`${rotulo}: Clientes mostra "de 5 PCs · N usando"`); else R.bug(`${rotulo}: linha do cliente: ${t.replace(/\s+/g, ' ').slice(0, 160)}`);
      await f.click('.tab-clientes .tabela-linha >> nth=0 >> button:has-text("+1 mês")');
      await f.fill('.modal [name=senha_admin]', 'errada');
      await page.keyboard.press('Enter');
      await f.waitForSelector('.modal .msg-erro:not([hidden])');
      await f.fill('.modal [name=senha_admin]', 'mickael2254');
      await page.keyboard.press('Enter');
      await f.waitForSelector('.modal', { state: 'detached' });
      await f.click('.tab-clientes .tabela-linha >> nth=0 >> .btn-icone');
      await f.click('.modal .opcao:has-text("Definir vencimento")');
      await f.fill('.modal .data-txt', '01/01/3000');
      await f.fill('.modal [name=senha_admin]', 'mickael2254');
      await page.keyboard.press('Enter');
      await f.waitForSelector('.modal .msg-erro:not([hidden])');
      R.ok(`${rotulo}: admin +1 mês (senha errada → certa) e 01/01/3000 → "${await f.textContent('.modal .msg-erro')}"`);
      await page.keyboard.press('Escape');
    } else {
      await f.click('.perfil-circulo[data-usuario="boaesperanca"]');
      await f.fill('.modal-login [name=senha]', '123456');
      await page.keyboard.press('Enter');
      await esperarFase('perfis');
      await f.click('.perfil-circulo:has-text("Moacir")');
      await esperarFase('app');
      R.ok(`${rotulo}: entrou (conta → senha → perfil)`);
      for (const aba of ['pesquisa', 'estoque', 'home']) { await f.click(`.aba[data-aba=${aba}]`); await esperar(400); }
      await f.click('.mov-linha >> nth=0');
      await f.waitForSelector('.modal button:has-text("Fechar")');
      await page.keyboard.press('Enter');
      await f.waitForSelector('.modal', { state: 'detached' });
      // calendário: clique no botão (no iframe de outra origem showPicker pode ser recusado — não pode dar erro)
      await f.click('.painel-registro .data-cal', { force: true }).catch(() => {});
      await esperar(300);
      await page.keyboard.press('Escape');
      await f.click('.aba-config');
      for (const s of ['conta', 'perfis', 'backup', 'computadores', 'assinatura']) { await f.click(`.config-item[data-secao=${s}]`); await esperar(500); }
      await f.click('.config-item[data-secao=backup]');
      await f.click('button:has-text("Carregar backup")');
      await f.click('.modal button:has-text("Escolher arquivo")');
      await f.waitForSelector('.toast:has-text("Backup carregado")', { timeout: 5000 }).then(() => R.ok(`${rotulo}: carregar backup (mock) → aviso`), () => R.bug(`${rotulo}: carregar backup sem aviso`));
      // aviso de 2 dias pelo painel da demonstração
      await f.click('button:text-is("Demonstração")');
      await f.click('button:has-text("Faltar 2 dias para vencer")');
      await f.click('button:text-is("Demonstração")'); // fecha o painel (fica por cima do menu de Configurações)
      await f.waitForSelector('.faixa:not([hidden])', { timeout: 5000 });
      await f.click('.faixa');
      await esperarFase('pagamento');
      await f.click('button:has-text("Voltar ao sistema")');
      await esperarFase('app');
      await f.click('.faixa');
      await esperarFase('pagamento');
      await f.click('button:has-text("Simular pagamento (teste)")');
      await esperarFase('app', 15000);
      if (await f.$('.faixa:not([hidden])')) R.bug(`${rotulo}: aviso continua depois de pagar`); else R.ok(`${rotulo}: aviso 2 dias → pagar → aviso some`);
      // Pix: gerar cobrança e copiar (clipboard pode ser negado no iframe → mensagem, sem erro)
      await f.click('.aba-config'); await f.click('.config-item[data-secao=assinatura]');
      await f.click('button:has-text("Pagar agora")');
      await esperarFase('pagamento');
      await f.fill('[name=cpf_cnpj]', '12345678901');
      await f.click('button:has-text("Gerar cobrança")');
      await f.waitForSelector('button:has-text("Copiar")');
      await f.click('button:has-text("Copiar")');
      await f.waitForSelector('.toast:has-text("Pix")', { timeout: 4000 }).catch(() => {});
      const tc = await f.$$eval('.toast', (l) => l.map((x) => x.textContent).join(' | '));
      R.info(`${rotulo}: copiar Pix → "${tc}"`);
      await f.click('button:has-text("Voltar ao sistema")');
      await esperarFase('app');
      // espera dos 3 computadores
      await f.click('button:text-is("Demonstração")');
      await f.click('button:has-text("Simular 3 outros computadores")');
      await esperarFase('limite', 5000);
      await f.click('button:has-text("Fechar o programa em um dos outros")');
      await f.click('button:text-is("Demonstração")');
      await esperarFase('app', 10000).then(() => R.ok(`${rotulo}: espera dos 3 computadores libera sozinha`), async () => R.bug(`${rotulo}: espera não liberou: ${await fase()}`));
      await f.click('.barra-perfil'); await f.click('.menu-item:has-text("Sair da conta")');
      await esperarFase('inicial');
    }
    await page.screenshot({ path: path.join(SAIDA, `demo-${rotulo.replace(/\W+/g, '-')}.png`) });
  } catch (e) {
    R.bug(`${rotulo}: FALHA ${e.message.split('\n')[0]}`);
    await page.screenshot({ path: path.join(SAIDA, `demo-falha-${rotulo.replace(/\W+/g, '-')}.png`) }).catch(() => {});
  }
  const relevantes = erros.filter((x) => !/favicon|\[mock-cc\]/.test(x));
  if (relevantes.length) R.bug(`${rotulo}: erros no console: ${relevantes.join(' || ')}`); else R.ok(`${rotulo}: nenhum erro de página/console`);
  await fecharTudo();
}

(async () => {
  fs.mkdirSync(SAIDA, { recursive: true });
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  try {
    await percorrer(browser, 'iframe outra origem', null);
    await percorrer(browser, 'iframe sandbox sem same-origin', 'allow-scripts allow-forms allow-popups allow-modals');
    await percorrer(browser, 'iframe sandbox admin', 'allow-scripts allow-forms', '?cenario=admin');
  } finally {
    await browser.close();
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
