'use strict';
// QA11 — botão de sincronização em todas as passagens (rodada 9: "Não sincronizado" depois de uma rodada que falhou),
// app REAL com a nuvem atrás de um proxy controlado pelo teste:
//  ok → 500 ("Não sincronizado") → 500 com alteração ("1 pendente") → fora ("Offline · 1 pendente") → ok ("Sincronizado"),
//  fora → ok sem clicar (volta sozinho), 500 → ok sem clicar, venceu → pagou (o botão não fica em "Não sincronizado"),
//  tela de espera (3 computadores usando) → vaga liberada (botão certo ao voltar).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa11-sync.js
const http = require('node:http');
const L = require('./qa2-lib');

const R0 = L.relatorio();
const R = { ...R0, ok: (t) => R0.ok(new Date().toISOString().slice(11, 19) + ' ' + t), bug: (t) => R0.bug(new Date().toISOString().slice(11, 19) + ' ' + t), info: (t) => R0.info(t) };
const U = 'qa11s' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const hojeBR = (desloc = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + desloc * 86400_000));

function criarProxy(alvo) {
  const st = { modo: 'ok' };
  const srv = http.createServer((req, res) => {
    if (st.modo === 'fora') { req.socket.destroy(); return; }
    if (st.modo === '500') { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ erro: 'Erro interno no servidor.', codigo: 'ERRO_INTERNO' })); return; }
    const u = new URL(alvo);
    const p = http.request({ hostname: u.hostname, port: u.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(p);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => { st.url = `http://localhost:${srv.address().port}`; st.srv = srv; ok(st); }));
}

const syncTxt = (w) => w.evaluate(() => { const b = document.querySelector('.sync'); return b ? b.textContent.trim() : '(sem botão)'; });
const syncTitulo = (w) => w.evaluate(() => { const b = document.querySelector('.sync'); return b ? b.title : ''; });
const toasts = (w) => w.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()));
const limparToasts = (w) => w.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
async function esperarTxt(w, re, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const t = await syncTxt(w); if (re.test(t)) return t; await L.esperar(200); }
  return null;
}
async function clicarSync(w) {
  await w.waitForFunction(() => { const b = document.querySelector('.sync'); return !b || !b.classList.contains('girando'); }, null, { timeout: 20000 }).catch(() => {});
  await limparToasts(w);
  await w.click('.sync');
  await w.waitForFunction(() => { const b = document.querySelector('.sync'); return !b || !b.classList.contains('girando'); }, null, { timeout: 30000 }).catch(() => {});
  await L.esperar(200);
}

(async () => {
  const amb = L.criarAmbiente('qa11-sync');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const px = await criarProxy(amb.url);
  let manter = null;
  try {
    const A = await L.abrir(amb, 'A', { largura: 1280, altura: 800, env: { CC_NUVEM_URL: px.url } });
    const w = A.w;
    w.on('pageerror', (e) => console.log('PAGEERROR ' + new Date().toISOString() + ' ' + (e.stack || e.message)));
    await L.registrarUI(A, 'Conta Sync', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Ana');
    let t = await esperarTxt(w, /^Sincronizado$/, 15000);
    R[t ? 'ok' : 'bug']('conta nova no app: botão "' + (t || await syncTxt(w)) + '"');

    // ---------- 500 ----------
    px.modo = '500';
    await clicarSync(w);
    t = await syncTxt(w);
    let tt = await toasts(w), ti = await syncTitulo(w);
    R[t === 'Não sincronizado' && tt.some((x) => /Não foi possível sincronizar/.test(x)) && /última tentativa não deu certo/.test(ti) ? 'ok' : 'bug'](`nuvem 500 + clique: "${t}" · ${JSON.stringify(tt)} · título "${ti}"`);
    // alteração com a nuvem em 500
    await w.fill('.reg-form [name=cliente]', 'Loja 500'); await w.fill('.reg-form [name=referencia]', 'S-500');
    await w.fill('.reg-form [name=total_pecas]', '3'); await w.fill('.reg-form [name=valor_peca]', '1,00');
    await w.click('.reg-form button[type=submit]');
    await L.esperar(2500);
    t = await syncTxt(w);
    R[t === '1 pendente' ? 'ok' : 'bug']('lançou com a nuvem em 500: "' + t + '"');

    // ---------- fora ----------
    px.modo = 'fora';
    await clicarSync(w);
    t = await syncTxt(w); tt = await toasts(w);
    R[t === 'Offline · 1 pendente' && !tt.some((x) => /Sincronizado com/.test(x)) ? 'ok' : 'bug'](`sem internet + clique: "${t}" · ${JSON.stringify(tt)}`);

    // ---------- volta (clique) ----------
    px.modo = 'ok';
    await clicarSync(w);
    t = await syncTxt(w); tt = await toasts(w);
    R[t === 'Sincronizado' && tt.some((x) => /Sincronizado com a nuvem/.test(x)) ? 'ok' : 'bug'](`internet de volta + clique: "${t}" · ${JSON.stringify(tt)}`);
    const naNuvem = await L.entrarApi(amb, U, SENHA, 'qa-api');
    const sv = await L.api(amb, 'GET', '/v1/sync?desde=0', null, naNuvem.token);
    R[(sv.corpo.cortes || []).some((c) => c.referencia === 'S-500') ? 'ok' : 'bug']('corte lançado com 500 chegou à nuvem');
    await L.api(amb, 'DELETE', '/v1/uso', null, naNuvem.token);

    // ---------- fora → ok sem clicar ----------
    px.modo = 'fora';
    t = await esperarTxt(w, /^Offline$/, 40000);
    R[t ? 'ok' : 'bug']('sem internet (rodada automática): "' + (t || await syncTxt(w)) + '"');
    await limparToasts(w);
    px.modo = 'ok';
    t = await esperarTxt(w, /^Sincronizado$/, 40000);
    tt = await toasts(w);
    R[t && tt.some((x) => /Conexão restabelecida/.test(x)) ? 'ok' : 'bug'](`internet volta sozinha: "${t || await syncTxt(w)}" · ${JSON.stringify(tt)}`);

    // ---------- 500 → ok sem clicar ----------
    px.modo = '500';
    t = await esperarTxt(w, /^Não sincronizado$/, 40000);
    R[t ? 'ok' : 'bug']('nuvem em 500 (rodada automática): "' + (t || await syncTxt(w)) + '"');
    px.modo = 'ok';
    t = await esperarTxt(w, /^Sincronizado$/, 40000);
    R[t ? 'ok' : 'bug']('nuvem de volta sem clicar: "' + (t || await syncTxt(w)) + '"');

    // ---------- venceu → pagou ----------
    await L.admin(amb, 'definir_vencimento', U, { pago_ate: hojeBR(-1) });
    await clicarSync(w).catch(() => {});
    await L.esperarFase(A, 'pagamento', 40000).then(() => R.ok('venceu → tela de pagamento'), async () => R.bug('venceu: fase ' + await L.fase(A)));
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'app', 30000).then(() => R.ok('pagou → volta ao app'), async () => R.bug('pagou: fase ' + await L.fase(A)));
    const seq = [];
    for (let i = 0; i < 25; i++) { const x = await syncTxt(w); if (seq[seq.length - 1] !== x) seq.push(x); await L.esperar(200); }
    t = await esperarTxt(w, /^Sincronizado$/, 15000);
    R[t && !seq.includes('Não sincronizado') ? 'ok' : 'bug']('depois de pagar, o botão: ' + JSON.stringify(seq) + ' → "' + (t || await syncTxt(w)) + '"');

    // ---------- espera (3 computadores usando) → vaga ----------
    const api = {};
    for (const n of [1, 2, 3]) api['p' + n] = (await L.entrarApi(amb, U, SENHA, 'PC ' + n)).token;
    const ocupar = () => Promise.all([1, 2, 3].map((n) => L.api(amb, 'GET', '/v1/sync?desde=0', null, api['p' + n])));
    // O app já está usando: precisa sair e entrar para ser o 4º. Fecha a conta e ocupa as 3 vagas.
    await w.click('.barra-perfil'); await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(A, 'inicial');
    const rs = await ocupar();
    R.info('3 computadores (API): ' + rs.map((x) => x.status).join(','));
    manter = setInterval(() => ocupar().catch(() => {}), 50_000);
    await L.entrarUI(A, U, SENHA);
    await L.esperarFase(A, 'limite', 30000).then(() => R.ok('4º computador → tela de espera'), async () => R.bug('4º computador: fase ' + await L.fase(A)));
    clearInterval(manter); manter = null;
    await L.api(amb, 'DELETE', '/v1/uso', null, api.p3);
    await L.esperarFase(A, 'perfis', 60000).then(() => R.ok('vaga liberada → perfis'), async () => R.bug('vaga liberada: fase ' + await L.fase(A)));
    await L.escolherPerfil(A, 'Ana');
    const seq2 = [];
    for (let i = 0; i < 15; i++) { const x = await syncTxt(w); if (seq2[seq2.length - 1] !== x) seq2.push(x); await L.esperar(200); }
    t = await esperarTxt(w, /^Sincronizado$/, 40000);
    R[t ? 'ok' : 'bug']('depois da espera, o botão: ' + JSON.stringify(seq2) + ' → "' + (t || await syncTxt(w)) + '"');

    const erros = A.erros.filter((e) => !/ERR_CONNECTION|Failed to load resource|net::/.test(e));
    R[erros.length ? 'bug' : 'ok']('sem erros no console' + (erros.length ? ': ' + erros.slice(0, 4).join(' | ') : ''));
  } catch (e) {
    R.bug('exceção: ' + (e && e.stack || e));
  } finally {
    if (manter) clearInterval(manter);
    await L.encerrarTudo(amb);
    px.srv.close();
  }
  const n = R.linhas.filter((l) => l.startsWith('BUG')).length;
  console.log(n ? `\n${n} BUG(s)` : '\nNenhum bug');
  process.exit(n ? 1 : 0);
})();
