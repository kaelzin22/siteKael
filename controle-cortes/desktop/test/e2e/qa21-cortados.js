'use strict';
// QA21 — textos cortados sem "..." em todas as telas da DEMONSTRAÇÃO (mesmas telas do programa), a 1024×560, 1366×768
// e 1920×1080: tela inicial, criar conta, entrar, perfis, pagamento (escolha e cobrança), Home, Pesquisa, Estoque,
// Vencimentos, Configurações (todas as seções), Clientes e os modais (detalhe, editar, PIN, ações do administrador).
// Um texto é "cortado" quando sai da caixa que esconde o que passa (overflow hidden) e não termina em "...".
// Rodar: cd desktop && node test/e2e/qa21-cortados.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const L = require('./qa2-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

/** Elementos com texto que passam da borda de um ancestral com overflow escondido (sem reticências). */
function cortados() {
  const out = [];
  const visivel = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  for (const el of document.querySelectorAll('#raiz *, .modal-fundo.visivel *')) {
    if (!visivel(el)) continue;
    const temTexto = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!temTexto) continue;
    const cs = getComputedStyle(el);
    const b = el.getBoundingClientRect();
    // o próprio elemento esconde o que passa (sem "...")
    if ((cs.overflowX === 'hidden' || cs.overflow === 'hidden') && cs.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 1 && cs.whiteSpace === 'nowrap') {
      out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 30)} "${el.textContent.trim().slice(0, 30)}" (próprio)`);
      continue;
    }
    // um ancestral esconde o que passa
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (ps.overflowX !== 'hidden' && ps.overflow !== 'hidden' && ps.overflowX !== 'clip') continue;
      const pb = p.getBoundingClientRect();
      if (b.right > pb.right + 1.5 || b.left < pb.left - 1.5) {
        if (cs.textOverflow === 'ellipsis') break;
        out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 30)} "${el.textContent.trim().slice(0, 30)}" passa de ${p.tagName.toLowerCase()}.${String(p.className).slice(0, 30)} (${Math.round(b.right - pb.right)} px)`);
      }
      break;
    }
  }
  return [...new Set(out)].slice(0, 8);
}

(async () => {
  const s = await new Promise((ok) => {
    const sv = http.createServer((req, res) => {
      const p = path.normalize(path.join(RENDERER, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!p.startsWith(RENDERER) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, () => ok(sv));
  });
  const base = `http://localhost:${s.address().port}/index.html`;
  const nav = await chromium.launch();
  const achados = new Map(); // texto do problema → telas
  const olhar = async (w, tela) => {
    for (const [lw, la] of [[1024, 560], [1366, 768], [1920, 1080]]) {
      await w.setViewportSize({ width: lw, height: la });
      await L.esperar(150);
      for (const c of await w.evaluate(cortados)) { const k = c; if (!achados.has(k)) achados.set(k, []); achados.get(k).push(`${tela}@${lw}`); }
    }
    await w.setViewportSize({ width: 1366, height: 768 });
  };
  try {
    const w = await nav.newPage({ viewport: { width: 1366, height: 768 } });
    const fase = (f) => w.waitForFunction((x) => window.UI && window.UI.app && window.UI.app.estado.fase === x, f, { timeout: 10000 });
    // ---- novo: boas-vindas, criar conta, entrar
    await w.goto(base + '?cenario=novo'); await fase('inicial'); await L.esperar(300);
    await olhar(w, 'boas-vindas');
    await w.click('.opcao:has-text("Criar conta")'); await w.waitForSelector('[name=senha2]');
    await olhar(w, 'criar conta');
    await w.click('.link-voltar'); await w.click('.opcao:has-text("Entrar")'); await w.waitForSelector('form.form-auth [name=usuario]');
    await olhar(w, 'entrar');
    // ---- padrão: contas, perfis, app
    await w.goto(base); await fase('inicial'); await w.waitForSelector('.perfil-circulo[data-usuario="boaesperanca"]');
    await olhar(w, 'contas');
    await L.entrarUI({ w }, 'boaesperanca', '123456');
    await fase('perfis'); await w.waitForSelector('.perfis-lista');
    await olhar(w, 'perfis');
    await w.click('.perfil-circulo:has-text("Kátia")'); await w.waitForSelector('.modal [name=pin]');
    await olhar(w, 'PIN');
    await w.keyboard.type('135790'); await fase('app');
    for (const aba of ['home', 'pesquisa', 'estoque']) { await w.click(`.aba[data-aba=${aba}]`); await L.esperar(500); await olhar(w, aba); }
    await w.click('.seg-btn[data-vista=validade]'); await L.esperar(400); await olhar(w, 'vencimentos');
    await w.click('.seg-btn[data-vista=geral]');
    await w.click('.tab-estoque .tabela-linha'); await w.waitForSelector('.modal .detalhe'); await olhar(w, 'detalhe');
    await w.click('.modal button:has-text("Editar")'); await w.waitForSelector('.modal [name=total_pecas]'); await olhar(w, 'editar');
    await w.keyboard.press('Escape'); await L.esperar(300);
    await w.click('.aba[data-aba=configuracoes]');
    for (const sec of ['conta', 'perfis', 'backup', 'computadores', 'assinatura']) { await w.click(`.config-item[data-secao=${sec}]`); await L.esperar(500); await olhar(w, 'config ' + sec); }
    await w.click('.config-item[data-secao=assinatura]'); await w.click('button:has-text("Pagar agora")'); await fase('pagamento'); await w.waitForSelector('form.form-pag');
    await olhar(w, 'pagamento');
    await w.fill('form.form-pag [name=cpf_cnpj]', '12345678909'); await w.click('button:has-text("Gerar cobrança")'); await w.waitForSelector('.cob-topo');
    await olhar(w, 'cobrança Pix');
    // ---- admin
    await w.goto(base + '?cenario=admin'); await fase('inicial'); await w.waitForSelector('.perfil-circulo[data-usuario="mickael2254"]');
    await L.entrarUI({ w }, 'mickael2254', 'mickael2254'); await L.escolherPerfil({ w }, 'Administrador');
    await w.click('.aba[data-aba=clientes]'); await w.waitForSelector('.tab-clientes .tabela-linha');
    await olhar(w, 'clientes');
    await w.click('.tab-clientes .tabela-linha button[data-chave$=":teste"]'); await w.waitForSelector('.modal .teste-opcoes');
    await olhar(w, 'teste grátis (modal)');
    await w.keyboard.press('Escape'); await L.esperar(300);
    await w.click('.tab-clientes .tabela-linha button[data-chave$=":mais"]'); await w.click('.modal .opcao:has-text("Computadores")'); await w.waitForSelector('.modal .lista-admin-pcs h3');
    await olhar(w, 'computadores do cliente');
    for (const [k, telas] of achados) R.bug(`texto cortado: ${k} — em ${[...new Set(telas)].slice(0, 6).join(', ')}`);
    conferir(!achados.size, 'nenhum texto cortado sem "..." nas telas da demonstração (1024, 1366, 1920)', `${achados.size} texto(s) cortado(s)`);
  } catch (e) {
    R.bug('o roteiro parou: ' + (e && e.stack || e));
  } finally {
    await nav.close(); s.close();
    console.log('\nRESUMO: ' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' BUG(s)');
  }
})();
