'use strict';
// QA9 — "Sair da conta" com a internet travada (o fechamento espera até ~2 s para liberar a vaga na nuvem): clique
// duplo em "Sair da conta" e, logo em seguida, abrir outra vez a conta pela tela inicial. O 1º "sair" (que termina
// depois) não pode redesenhar a tela inicial por cima (fechando a janela da senha que a pessoa já abriu).
// Também: sair com a internet boa continua indo direto para a tela inicial.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa9-sair.js
const http = require('node:http');
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa9s' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';

// Proxy: 'ok' (repassa) ou 'trava' (nunca responde).
function criarProxy(alvo) {
  const st = { modo: 'ok' };
  const srv = http.createServer((req, res) => {
    if (st.modo === 'trava') return;
    const u = new URL(alvo);
    const p = http.request({ hostname: u.hostname, port: u.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(p);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => { st.url = `http://localhost:${srv.address().port}`; st.srv = srv; ok(st); }));
}

(async () => {
  const amb = L.criarAmbiente('qa9-sair');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const px = await criarProxy(amb.url);
  try {
    const A = await L.abrir(amb, 'A', { largura: 1024, altura: 640, env: { CC_NUVEM_URL: px.url } });
    const w = A.w;
    await L.registrarUI(A, 'Conta Sair', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Ana');

    // ---------- internet boa: sair vai direto ----------
    let t0 = Date.now();
    await w.click('.barra-perfil'); await w.click('.menu-sair');
    await L.esperarFase(A, 'inicial');
    R.ok(`sair com internet boa: tela inicial em ${Date.now() - t0} ms`);
    await L.entrarUI(A, U, SENHA);
    await L.escolherPerfil(A, 'Ana');

    // ---------- internet travada: clique duplo em "Sair da conta" e abre a conta de novo ----------
    px.modo = 'trava';
    t0 = Date.now();
    await w.click('.barra-perfil'); await w.click('.menu-sair');
    await L.esperar(150);
    const segundo = await w.evaluate(() => window.UI.app.estado.fase === 'app' && !!document.querySelector('.barra-perfil'));
    if (segundo) { await w.click('.barra-perfil'); await w.click('.menu-sair'); }
    await L.esperarFase(A, 'inicial');
    R.info(`2º clique em "Sair da conta" ${segundo ? 'feito' : 'não deu tempo'}; tela inicial em ${Date.now() - t0} ms`);
    await w.click(`.perfil-circulo[data-usuario="${U}"]`);
    await w.waitForSelector('.modal-login [name=senha]');
    await w.fill('.modal-login [name=senha]', 'abc');
    await L.esperar(3000); // o 1º "sair" termina (~2 s)
    const st = await w.evaluate(() => ({ fase: window.UI.app.estado.fase, modal: !!document.querySelector('.modal-login'), senha: (document.querySelector('.modal-login [name=senha]') || {}).value }));
    R[st.fase === 'inicial' && st.modal && st.senha === 'abc' ? 'ok' : 'bug'](`depois do clique duplo em "Sair": a janela da senha que a pessoa abriu continua aberta (${JSON.stringify(st)})`);

    // Abre de novo (sem internet: conta já usada neste computador abre offline) e sai: tudo normal.
    px.modo = 'ok';
    await w.fill('.modal-login [name=senha]', SENHA);
    await w.keyboard.press('Enter');
    await L.escolherPerfil(A, 'Ana');
    R.ok('abriu a conta de novo e escolheu o perfil');
    if (A.erros.length) A.erros.forEach((e) => R.bug(e)); else R.ok('sem erros no console');
  } catch (e) {
    R.bug('falhou: ' + (e.stack || e.message));
  } finally {
    await L.encerrarTudo(amb);
    px.srv.close();
    console.log('\n' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' BUG(s)');
  }
})();
