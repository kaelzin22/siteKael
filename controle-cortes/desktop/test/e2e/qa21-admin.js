'use strict';
// QA21 — aba Clientes do administrador (mickael2254) no app REAL com contas em todas as situações (ativa, teste grátis,
// teste que acabou, vencida, pendente, bloqueada): os quadros do topo somam o total de contas (antes a conta em teste
// não entrava em nenhum), cada filtro mostra o que o quadro diz, o ícone do teste fica marcado na conta em teste,
// "Teste até"/"Teste acabou", e a tela cabe em 1024×560 e 1920×1080. Também na demonstração.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1920x1200x24" node test/e2e/qa21-admin.js
const crypto = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const L = require('./qa2-lib');
const Q = require('./qa21-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const S = Date.now().toString(36).slice(-4);
const SENHA = 'senha123', ADM = 'mickael2254';
const texto = (w, sel) => w.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim()).catch(() => '');
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

/** "Teste grátis" e as outras situações cabem na coluna; o texto da busca aparece inteiro. */
async function conferirCortes(w, onde) {
  const r = await w.evaluate(() => {
    const selos = [...document.querySelectorAll('.tab-clientes .tabela-linha .selo')].filter((s) => s.getBoundingClientRect().right > s.parentNode.getBoundingClientRect().right + 0.5).map((s) => s.textContent);
    const i = document.querySelector('.busca-admin input');
    const c = document.createElement('canvas').getContext('2d'); c.font = getComputedStyle(i).font;
    const cabe = i.clientWidth - parseFloat(getComputedStyle(i).paddingLeft) - parseFloat(getComputedStyle(i).paddingRight);
    return { selos, busca: c.measureText(i.placeholder).width <= cabe };
  });
  conferir(!r.selos.length, `${onde}: situação inteira na coluna (inclusive "Teste grátis")`, `${onde}: situação cortada: ${r.selos.join(', ')}`);
  conferir(r.busca, `${onde}: "Buscar conta, usuário ou perfil" aparece inteiro`, `${onde}: texto da busca cortado`);
}

/** Quadros do topo e linhas por filtro. */
async function conferirQuadros(w, onde) {
  const q = await w.$$eval('.stats-claros .stat-claro', (l) => l.map((x) => [x.querySelector('.stat-rotulo').textContent, Number(x.querySelector('strong').textContent.replace(/\D/g, ''))]));
  const m = Object.fromEntries(q);
  const soma = (m.Ativas || 0) + (m['Em teste'] || 0) + (m.Vencidas || 0) + (m.Pendentes || 0) + (m.Bloqueadas || 0);
  conferir(soma === m.Contas, `${onde}: quadros somam o total (${JSON.stringify(m)})`, `${onde}: quadros não somam o total de contas: ${JSON.stringify(m)}`);
  const FILTROS = { Ativas: 'Ativas', 'Em teste': 'Em teste', Vencidas: 'Vencidas', Pendentes: 'Pendentes', Bloqueadas: 'Bloqueadas' };
  for (const [rot, filtro] of Object.entries(FILTROS)) {
    await w.click(`.cartao-topo .seg-btn:has-text("${filtro}")`);
    const n = await w.$$eval('.tab-clientes .tabela-linha', (l) => l.length);
    conferir(n === (m[rot] || 0), `${onde}: filtro "${filtro}" mostra ${n} (quadro ${m[rot]})`, `${onde}: filtro "${filtro}" mostra ${n}, quadro diz ${m[rot]}`);
  }
  await w.click('.cartao-topo .seg-btn:has-text("Todas")');
  return m;
}

(async () => {
  const amb = L.criarAmbiente('qa21-admin');
  console.log('dir:', amb.dir);
  await Q.nuvemLocal(amb);
  try {
    // contas em cada situação (pela API)
    const contas = { ativa: 'qa21a' + S, teste: 'qa21t' + S, acabou: 'qa21x' + S, vencida: 'qa21v' + S, pendente: 'qa21n' + S, bloqueada: 'qa21b' + S };
    for (const [sit, u] of Object.entries(contas)) {
      const r = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Empresa ' + sit, usuario: u, senha: SENHA, device_id: crypto.randomUUID(), device_nome: 'pc' });
      if (r.status !== 200) throw new Error('registrar ' + u + ' ' + r.status + JSON.stringify(r.corpo));
    }
    await L.admin(amb, 'mais_um_mes', contas.ativa);
    await L.admin(amb, 'teste_gratis', contas.teste, { horas: 72 });
    await L.admin(amb, 'teste_gratis', contas.acabou, { horas: 24 });
    amb.db.prepare('UPDATE contas SET teste_ate = ? WHERE usuario = ?').run(new Date(Date.now() - 3600_000).toISOString(), contas.acabou);
    await L.admin(amb, 'definir_vencimento', contas.vencida, { pago_ate: '2026-01-10' });
    await L.admin(amb, 'mais_um_mes', contas.bloqueada);
    await L.admin(amb, 'bloquear', contas.bloqueada);

    const M = await L.abrir(amb, 'admin', { largura: 1024, altura: 560 });
    await L.entrarUI(M, ADM, ADM);
    await L.escolherPerfil(M, 'Administrador');
    await M.w.click('.aba[data-aba=clientes]');
    await M.w.waitForSelector(`.tabela-linha:has-text("@${contas.bloqueada}")`, { timeout: 15000 });
    const m = await conferirQuadros(M.w, 'app');
    conferir(m['Em teste'] === 1 && m.Contas === 6, 'app: 6 contas, 1 em teste', 'app quadros: ' + JSON.stringify(m));
    const linha = (u) => `.tabela-linha:has-text("@${u}")`;
    const icTeste = await M.w.$eval(`${linha(contas.teste)} button[data-chave$=":teste"]`, (b) => b.classList.contains('ativo'));
    const icOutro = await M.w.$eval(`${linha(contas.ativa)} button[data-chave$=":teste"]`, (b) => b.classList.contains('ativo'));
    conferir(icTeste && !icOutro, 'app: ícone do teste marcado só na conta em teste', `app: ícone do teste teste=${icTeste} ativa=${icOutro}`);
    const cTeste = await texto(M.w, `${linha(contas.teste)} .cel-teste`), cAcabou = await texto(M.w, `${linha(contas.acabou)} .cel-teste`);
    const sAcabou = await texto(M.w, `${linha(contas.acabou)} .selo`);
    conferir(/^Teste até \d\d\/\d\d \d\d:\d\d$/.test(cTeste) && /^Teste acabou \d\d\/\d\d \d\d:\d\d$/.test(cAcabou), `app: "${cTeste}" / "${cAcabou}" (${sAcabou})`, `app: teste "${cTeste}" / acabou "${cAcabou}"`);
    for (const [lw, la] of [[1024, 560], [1920, 1080]]) {
      await Q.tamanho(M, lw, la);
      const v = await Q.vazamentos(M.w);
      conferir(!v.length, `app ${lw}×${la}: Clientes cabe na tela`, `app ${lw}×${la}: ${v.join(' | ')}`);
      await conferirCortes(M.w, `app ${lw}×${la}`);
      await L.foto(amb, M, 'clientes-' + lw);
    }
    const e = M.erros.filter((x) => !/Failed to load resource|net::ERR/.test(x));
    conferir(!e.length, 'app: nenhum erro no console', 'app: erros ' + e.slice(0, 4).join(' | '));

    // ---- demonstração
    const s = await new Promise((ok) => {
      const sv = http.createServer((req, res) => {
        const p = path.normalize(path.join(RENDERER, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
        if (!p.startsWith(RENDERER) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' });
        fs.createReadStream(p).pipe(res);
      }).listen(0, () => ok(sv));
    });
    const nav = await chromium.launch();
    try {
      const w = await nav.newPage({ viewport: { width: 1024, height: 560 } });
      const erros = [];
      w.on('pageerror', (x) => erros.push(x.message));
      await w.goto(`http://localhost:${s.address().port}/index.html?cenario=admin`);
      await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial');
      await w.waitForSelector(`.perfil-circulo[data-usuario="${ADM}"]`);
      await L.entrarUI({ w }, ADM, ADM);
      await L.escolherPerfil({ w }, 'Administrador');
      await w.click('.aba[data-aba=clientes]');
      await w.waitForSelector('.tab-clientes .tabela-linha');
      await conferirQuadros(w, 'demo');
      const v = await Q.vazamentos(w);
      conferir(!v.length, 'demo 1024×560: Clientes cabe', 'demo 1024×560: ' + v.join(' | '));
      for (const lw of [1024, 1150, 1366]) { await w.setViewportSize({ width: lw, height: 700 }); await L.esperar(200); await conferirCortes(w, 'demo ' + lw); }
      conferir(!erros.length, 'demo: nenhum erro', 'demo erros: ' + erros.join(' | '));
    } finally { await nav.close(); s.close(); }
  } catch (e) {
    R.bug('o roteiro parou: ' + (e && e.stack || e));
  } finally {
    for (const pc of amb.apps) { try { await Promise.race([pc.app.close(), L.esperar(5000)]); } catch { /* */ } L.matar(pc); }
    await amb.nuvemObj.fechar().catch(() => {});
    console.log('\nRESUMO: ' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' BUG(s)');
  }
})();
