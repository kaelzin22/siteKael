'use strict';
// QA8 — app REAL com a nuvem atrás de um proxy que pode TRAVAR (pedidos que nunca respondem). Desde a rodada 6 a
// sincronização espera até 120 s antes de desistir (as outras rotas, 8 s). Cobre:
// (1) "Sincronizar agora" com a nuvem travada: o botão mostra que está sincronizando, um 2º clique não dispara
//     outra rodada, as abas e o lançamento continuam funcionando, "Trocar perfil" e "Sair da conta" não esperam a
//     sincronização; e a resposta ATRASADA dessa rodada (120 s depois) não pode derrubar a conta aberta de novo.
// (2) Tela de espera (3 computadores usando): "Tentar agora" com a nuvem travada, "Sair da conta" no meio, abrir a
//     conta de novo (vaga liberada) — a resposta atrasada também não pode derrubar a sessão nova.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa8-trava.js
const http = require('node:http');
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'qa8t' + suf, V = 'qa8v' + suf;
const SENHA = 'senha123';
const T0 = Date.now();
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function criarProxy(alvo) {
  const st = { modo: 'ok', pedidos: [], log: [] };
  const srv = http.createServer((req, res) => {
    st.pedidos.push(req.method + ' ' + req.url);
    st.log.push(`${((Date.now() - T0) / 1000).toFixed(1)}s ${st.modo} ${req.method} ${req.url.slice(0, 40)}`);
    if (st.modo === 'trava' || (st.modo === 'travaSync' && req.url.startsWith('/v1/sync'))) return; // nunca responde
    const u = new URL(alvo);
    const p = http.request({ hostname: u.hostname, port: u.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(p);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => { st.url = `http://localhost:${srv.address().port}`; st.srv = srv; ok(st); }));
}
const toasts = (w) => w.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()));
const limparToasts = (w) => w.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const syncTxt = (w) => w.evaluate(() => { const b = document.querySelector('.sync'); return b ? b.textContent.trim() + (b.classList.contains('girando') ? ' [girando]' : '') : '(sem botão)'; });

// Diário da tela: mudanças de fase e avisos, com o horário (para saber O QUE derrubou a conta).
const diario = (w) => w.evaluate((t0) => {
  if (window.__diario) return;
  window.__diario = []; let f = null; const vistos = new WeakSet();
  setInterval(() => {
    const s = ((Date.now() - t0) / 1000).toFixed(1) + 's ';
    const nf = window.UI && window.UI.app && window.UI.app.estado.fase;
    if (nf !== f) { f = nf; window.__diario.push(s + 'fase ' + nf); }
    document.querySelectorAll('.toast').forEach((x) => { if (!vistos.has(x)) { vistos.add(x); window.__diario.push(s + 'aviso ' + x.textContent.trim()); } });
  }, 100);
}, T0);
const lerDiario = (w) => w.evaluate(() => window.__diario || []);

async function menuSair(w) {
  await w.click('.barra-perfil');
  await w.click('.menu-item:has-text("Sair da conta")');
}

(async () => {
  const amb = L.criarAmbiente('qa8-trava');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const px = await criarProxy(amb.url);
  try {
    // ================= (1) "Sincronizar agora" com a nuvem travada =================
    const A = await L.abrir(amb, 'A', { largura: 1024, altura: 560, env: { CC_NUVEM_URL: px.url } });
    let w = A.w;
    await diario(w);
    await L.registrarUI(A, 'Conta Trava', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Ana');
    await L.esperar(1500);
    await limparToasts(w);
    px.modo = 'travaSync'; // só a sincronização trava (até 120 s); o resto da nuvem responde
    const tClique = Date.now();
    await w.click('.sync');
    await L.esperar(1500);
    R.info('2 s depois de "Sincronizar agora" (nuvem travada): "' + await syncTxt(w) + '"');
    const pedidosAntes = px.pedidos.length;
    await w.click('.sync'); await L.esperar(800);
    R[px.pedidos.length === pedidosAntes ? 'ok' : 'bug']('2º clique durante a sincronização travada: ' + (px.pedidos.length - pedidosAntes) + ' pedido(s) novo(s)');
    // abas e lançamento continuam
    await w.evaluate(() => window.UI.app.irPara('estoque')); await L.esperar(300);
    await w.evaluate(() => window.UI.app.irPara('home')); await L.esperar(300);
    await w.fill('.reg-form [name=cliente]', 'Loja Trava'); await w.fill('.reg-form [name=referencia]', 'TR-1');
    await w.fill('.reg-form [name=total_pecas]', '3'); await w.fill('.reg-form [name=valor_peca]', '1,00');
    await w.click('.reg-form button[type=submit]');
    await w.waitForSelector('.toast:has-text("Entrada registrada")', { timeout: 5000 }).then(() => R.ok('lançar com a sincronização travada: na hora'), () => R.bug('lançar com a sincronização travada: sem confirmação'));
    // Trocar perfil (perfis exigem a nuvem: 8 s) e voltar
    let t0 = Date.now();
    await w.click('.barra-perfil'); await w.click('.menu-item:has-text("Trocar perfil")');
    await L.esperarFase(A, 'perfis', 5000).then(() => R.ok(`"Trocar perfil" com a sincronização travada: tela de perfis em ${Date.now() - t0} ms`), () => R.bug('"Trocar perfil" travou'));
    await w.waitForSelector('.perfil-circulo:has-text("Ana"), .msg-erro:not([hidden]), .estado-vazio', { timeout: 15000 }).catch(() => {});
    R.info(`perfis com a nuvem travada (${Date.now() - t0} ms): ` + (await w.evaluate(() => document.querySelector('.tela-perfis, main') ? document.querySelector('main').innerText.replace(/\s+/g, ' ').slice(0, 160) : '?')));
    await L.foto(amb, A, 'perfis-travado');
    // Sair da conta (a sincronização ainda pendurada)
    t0 = Date.now();
    const saiuBtn = await w.$('button:has-text("Sair da conta")');
    if (saiuBtn) await saiuBtn.click(); else { await L.escolherPerfil(A, 'Ana'); await menuSair(w); }
    await L.esperarFase(A, 'inicial', 10000).then(() => R.ok(`"Sair da conta" com a sincronização travada: tela inicial em ${Date.now() - t0} ms`), () => R.bug('"Sair da conta" com a sincronização travada: não voltou em 10 s'));
    // A nuvem volta; a pessoa abre a conta de novo
    px.modo = 'ok';
    await w.waitForSelector(`.perfil-circulo[data-usuario="${U}"]`);
    await L.entrarUI(A, U, SENHA);
    await L.escolherPerfil(A, 'Ana');
    R.ok(`conta aberta de novo ${Math.round((Date.now() - tClique) / 1000)} s depois do clique travado`);
    await limparToasts(w);
    // espera a rodada antiga desistir (120 s depois do clique) + folga
    const falta = 128_000 - (Date.now() - tClique);
    if (falta > 0) await L.esperar(falta);
    const fase1 = await L.fase(A);
    const t1 = await toasts(w);
    R[fase1 === 'app' ? 'ok' : 'bug'](`120 s depois do "Sincronizar agora" travado (conta já reaberta): fase "${fase1}", avisos ${JSON.stringify(t1)}`);
    R.info('sync agora: "' + await syncTxt(w) + '"');
    if (fase1 !== 'app') {
      R.info('diário da tela: ' + JSON.stringify(await lerDiario(w)));
      R.info('pedidos à nuvem: ' + JSON.stringify(px.log.filter((x) => !/GET \/v1\/sync\?/.test(x) || /trava/.test(x))));
      await L.foto(amb, A, 'derrubou'); await L.entrarUI(A, U, SENHA).catch(() => {}); await L.escolherPerfil(A, 'Ana').catch(() => {});
    }
    // "Sincronizar agora" travado até o fim (conta aberta o tempo todo): quanto tempo gira e o que diz no fim
    await L.esperar(3000);
    await limparToasts(w);
    px.modo = 'travaSync';
    const tS = Date.now();
    await w.click('.sync');
    await w.waitForFunction(() => !document.querySelector('.sync.girando'), null, { timeout: 140_000, polling: 500 }).catch(() => {});
    const dur = Math.round((Date.now() - tS) / 1000);
    const avs = (await lerDiario(w)).filter((x) => /aviso/.test(x) && parseFloat(x) * 1000 >= tS - T0);
    R[dur <= 125 ? 'ok' : 'bug'](`"Sincronizar agora" com a sincronização travada: girou ${dur} s; termina com "${await syncTxt(w)}"; avisos ${JSON.stringify(avs)}`);
    if (avs.some((x) => /Sincronizado com a nuvem/.test(x))) R.bug('"Sincronizar agora" que desistiu disse "Sincronizado com a nuvem"');
    px.modo = 'ok';
    await L.fecharJanela(A);

    // ================= (2) Tela de espera: "Tentar agora" travado =================
    const tok = {};
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Espera Trava', usuario: V, senha: SENHA, device_id: DEV(1), device_nome: 'API-p1' });
    tok[1] = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, tok[1]);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, tok[1]);
    for (const n of [2, 3]) { const r = await L.api(amb, 'POST', '/v1/entrar', { usuario: V, senha: SENHA, device_id: DEV(n), device_nome: 'API-p' + n }); tok[n] = r.corpo.access_token; }
    await Promise.all([1, 2, 3].map((n) => L.api(amb, 'GET', '/v1/sync?desde=0', null, tok[n])));
    const B = await L.abrir(amb, 'B', { largura: 1024, altura: 560, env: { CC_NUVEM_URL: px.url } });
    w = B.w;
    await L.entrarUI(B, V, SENHA);
    await L.esperarFase(B, 'limite', 20000).then(() => R.ok('4º computador → espera'), async () => R.bug('não foi à espera: ' + await L.fase(B)));
    await L.foto(amb, B, 'espera-560');
    const vis = await w.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /Tentar agora/.test(x.textContent)); const r = b.getBoundingClientRect(); return { y: r.bottom, h: innerHeight, sc: document.scrollingElement.scrollHeight }; });
    R.info('espera a 1024x560: "Tentar agora" termina em y=' + Math.round(vis.y) + ' de ' + vis.h);
    px.modo = 'travaSync'; // /v1/eu responde; a sincronização (que diz se há vaga) trava até 120 s
    const tT = Date.now();
    await w.click('button:has-text("Tentar agora")');
    const ocupadoTentar = () => w.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /Tentar agora/.test(x.textContent)); return b ? b.disabled || b.classList.contains('ocupado') : null; });
    let livreEm = null;
    for (let i = 0; i < 30 && livreEm == null; i++) { await L.esperar(1000); if (!(await ocupadoTentar())) livreEm = Math.round((Date.now() - tT) / 1000); }
    R[livreEm != null && livreEm <= 20 ? 'ok' : 'bug']('"Tentar agora" com a sincronização travada: ' + (livreEm != null ? `botão livre de novo em ${livreEm} s` : 'botão continua ocupado depois de 30 s (parece travado)') + '; avisos ' + JSON.stringify(await toasts(w)));
    await L.foto(amb, B, 'espera-tentar-travado');
    // Sair da conta na espera; uma vaga é liberada; abre de novo
    t0 = Date.now();
    await w.click('button:has-text("Sair da conta")');
    await L.esperarFase(B, 'inicial', 10000).then(() => R.ok(`"Sair da conta" na espera com "Tentar agora" travado: ${Date.now() - t0} ms`), () => R.bug('"Sair da conta" na espera travou'));
    await L.api(amb, 'DELETE', '/v1/uso', null, tok[3]);
    px.modo = 'ok';
    await L.entrarUI(B, V, SENHA);
    await L.escolherPerfil(B, 'Ana');
    await limparToasts(w);
    const falta2 = 128_000 - (Date.now() - tT);
    if (falta2 > 0) await L.esperar(falta2);
    const fase2 = await L.fase(B);
    R[fase2 === 'app' ? 'ok' : 'bug'](`120 s depois do "Tentar agora" travado (conta já reaberta com vaga): fase "${fase2}", avisos ${JSON.stringify(await toasts(w))}`);

    const erros = amb.apps.flatMap((p) => p.erros).filter((e) => !/SEM_INTERNET|ERR_CONNECTION|net::/.test(e));
    if (erros.length) erros.slice(0, 8).forEach((e) => R.bug(e)); else R.ok('sem erros no console');
  } catch (e) {
    R.bug('falhou: ' + (e.stack || e.message));
    for (const p of amb.apps) await L.foto(amb, p, 'excecao-' + p.nome);
  } finally {
    for (const l of amb.log) R.bug(l);
    px.srv.close(); px.srv.closeAllConnections?.();
    await L.encerrarTudo(amb);
    console.log('\n' + R.linhas.filter((x) => x.startsWith('BUG')).length + ' BUG(s)');
  }
})();
