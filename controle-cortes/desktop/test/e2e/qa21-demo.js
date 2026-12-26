'use strict';
// QA21 — DEMONSTRAÇÃO (mock-cc.js no navegador) na mesma jornada do app real (qa21-jornada.js): criar conta com o
// código da caixa de entrada de teste, pagamento R$ 89,90, perfis, produtos com e sem validade e com entrada antiga,
// números do Estoque, Vencimentos + alerta, baixa repetida, exclusão, layout a 1024×560 e 1920×1080 com o botão
// "Demonstração", o alerta de vencimento e os avisos sem se cobrir, e nenhum erro no console. As mensagens têm de ser
// as mesmas do programa.
// Rodar: cd desktop && node test/e2e/qa21-demo.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const L = require('./qa2-lib');
const Q = require('./qa21-lib');

const R = L.relatorio();
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const texto = (w, sel) => w.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim()).catch(() => '');
const esperarFase = (w, f, ms = 10000) => w.waitForFunction((x) => window.UI && window.UI.app.estado.fase === x, f, { timeout: ms });
const erroVisivel = (w, sel = '') => w.evaluate((s) => [...document.querySelectorAll(s + ' .msg-erro')].filter((e) => !e.hidden && e.textContent.trim()).map((e) => e.textContent.trim()).join(' | '), sel);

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
const painel = (w, abrir = true) => w.evaluate((a) => { const m = document.querySelector('.demo-menu'); if (m) m.style.display = a ? 'block' : 'none'; }, abrir);
async function codigoDemo(w) {
  await painel(w, true);
  const t = await w.$$eval('.demo-email', (l) => l.map((e) => e.innerText));
  await painel(w, false);
  for (const x of t) { const m = /Código: (\d{6})/.exec(x); if (m) return m[1]; }
  return null;
}

(async () => {
  const s = await servir();
  const nav = await chromium.launch();
  const erros = [];
  try {
    const w = await nav.newPage({ viewport: { width: 1366, height: 768 } });
    w.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
    w.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') erros.push(`console.${m.type()}: ${m.text()}`); });
    await w.goto(`http://localhost:${s.address().port}/index.html?cenario=novo`);
    await esperarFase(w, 'inicial');
    // criar conta
    await w.click('.opcao:has-text("Criar conta")');
    await w.fill('[name=nome]', 'Mercadinho Demo');
    await w.fill('[name=usuario]', 'mercadinho');
    await w.fill('[name=email]', 'dono@mercadinho.com.br');
    await w.fill('[name=senha]', 'senha123');
    await w.fill('[name=senha2]', 'senha123');
    await w.click('button:has-text("Criar conta e continuar")');
    await w.waitForSelector('form.form-auth [name=codigo]');
    const cod = await codigoDemo(w);
    await w.fill('form.form-auth [name=codigo]', cod);
    await esperarFase(w, 'pagamento');
    await w.waitForSelector('.pag-preco strong');
    const h1 = await texto(w, '.pag-h1'), preco = await texto(w, '.pag-preco strong');
    conferir(h1 === 'Falta pouco! Ative sua assinatura' && preco === 'R$ 89,90', `demo: conta nova → "${h1}" ${preco} (igual ao programa)`, `demo: conta nova "${h1}" ${preco}`);
    await w.click('button:has-text("Simular pagamento (teste)")');
    await esperarFase(w, 'perfis', 15000);
    await w.waitForSelector('form.primeiro-perfil');
    await w.fill('form.primeiro-perfil [name=nome]', 'Moacir Souza');
    await w.click('form.primeiro-perfil button[type=submit]');
    await w.waitForSelector('.perfil-circulo:has-text("Moacir")');
    await w.click('.perfil-circulo:has-text("Moacir")');
    await esperarFase(w, 'app');

    const hoje = await w.evaluate(() => window.UI.hoje());
    const d = (n) => L.diaAntes(hoje, n);
    const prods = [
      { cliente: 'Padaria Pão Quente', referencia: 'LEITE-1L', itens: 24, valor: '4,99', validade: Q.br(d(-3)) },
      { cliente: 'Padaria Pão Quente', referencia: 'FARINHA-5KG', itens: 10, valor: '21,50' },
      { cliente: 'Hotel Mar Azul', referencia: 'TOALHA-G', itens: 1200, valor: '1.234,56', entrada: Q.br(d(200)) },
      { cliente: 'hotel  mar azul', referencia: 'IOGURTE', itens: 6, valor: '2,5', validade: Q.br(d(1)) },
    ];
    for (const p of prods) { await Q.lancarUI(w, p); await w.waitForSelector(`.mov-linha:has-text("${p.referencia}")`, { timeout: 10000 }); }
    await Q.lancarUI(w, { cliente: 'X', referencia: 'VELHO', itens: 1, valor: '1,00', entrada: Q.br(d(400)) });
    await L.esperar(300);
    const eVelho = await erroVisivel(w);
    conferir(/no máximo 12 meses atrás \(a partir de/.test(eVelho), 'demo: entrada de 400 dias recusada com a mesma mensagem', 'demo entrada velha: ' + eVelho);
    await w.click('form.reg-form .link:has-text("Limpar campos")');
    const alerta = await w.waitForSelector('.alerta-validade:not([hidden])', { timeout: 5000 }).then(() => texto(w, '.alerta-validade'), () => '');
    conferir(alerta === '2 produtos em vencimento', 'demo: alerta "2 produtos em vencimento"', 'demo alerta: ' + alerta);
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.stats .stat .stat-valor');
    const c = await w.$$eval('.stats .stat', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
    conferir(/Produtos em estoque 4 de 2 clientes/.test(c[0]) && /1\.240/.test(c[1]) && /R\$\s?1\.481\.821,76/.test(c[2]), 'demo: Estoque 4 produtos de 2 clientes ("hotel  mar azul" = "Hotel Mar Azul"), 1.240 itens, R$ 1.481.821,76', 'demo Estoque: ' + JSON.stringify(c));
    // baixa repetida (mensagem igual à do programa)
    const msgs = await w.evaluate(async () => {
      const l = await window.cc.cortes.pesquisar({ referencia: 'FARINHA' });
      await window.cc.cortes.darBaixa(l[0].id);
      try { await window.cc.cortes.darBaixa(l[0].id); return 'sem erro'; } catch (e) { return e.codigo + ': ' + e.message; }
    });
    conferir(/^JA_SAIU: Este produto já saiu \(baixa em \d\d\/\d\d\/\d{4}\)\.$/.test(msgs), 'demo: baixa repetida → "Este produto já saiu (baixa em dd/mm/aaaa)." (igual ao programa)', 'demo baixa repetida: ' + msgs);
    await w.click('.aba[data-aba=home]');

    // Layout com o botão Demonstração
    for (const [lw, la] of [[1024, 560], [1920, 1080]]) {
      await w.setViewportSize({ width: lw, height: la });
      for (const aba of ['home', 'pesquisa', 'estoque', 'configuracoes']) {
        await w.click(`.aba[data-aba=${aba}]`);
        await L.esperar(400);
        const v = await Q.vazamentos(w);
        conferir(!v.length, `demo ${lw}×${la} ${aba}: nada cortado`, `demo ${lw}×${la} ${aba}: ${v.join(' | ')}`);
      }
      const fx = await Q.fixos(w);
      conferir(fx.demo && fx.alerta && !Q.sobrepoe(fx.alerta, fx.demo), `demo ${lw}×${la}: alerta de vencimento acima do botão Demonstração`, `demo ${lw}×${la}: alerta e Demonstração ${JSON.stringify(fx)}`);
      conferir(!fx.faixa || !Q.sobrepoe(fx.faixa, fx.demo), `demo ${lw}×${la}: aviso da assinatura e Demonstração separados`, `demo ${lw}×${la}: faixa e Demonstração ${JSON.stringify(fx)}`);
      await w.screenshot({ path: path.join('/tmp/claude-0/s/645939933485/scratchpad/qa21', `demo-${lw}.png`) });
    }
    await w.setViewportSize({ width: 1366, height: 768 });
    const pv = await Q.palavrasVelhas(w);
    conferir(!pv.length, 'demo: sem "corte/peça/lote" na tela', 'demo: palavras antigas: ' + pv.join(', '));
    const e = erros.filter((x) => !/Failed to load resource/.test(x));
    conferir(!e.length, 'demo: nenhum erro no console', 'demo: erros ' + e.slice(0, 5).join(' | '));
  } catch (e) {
    R.bug('o roteiro parou: ' + (e && e.stack || e));
  } finally {
    await nav.close(); s.close();
    console.log('\nRESUMO: ' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' BUG(s)');
  }
})();
