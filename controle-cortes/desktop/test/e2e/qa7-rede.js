'use strict';
// QA7 — app REAL com a nuvem atrás de um proxy controlado pelo teste: fora do ar (porta fechada), 500 em tudo e
// pedidos que nunca respondem (timeout). Cobre: 1ª abertura sem internet (criar conta / entrar), conta já usada
// neste computador aberta sem internet, lançar/editar/baixa/excluir com a nuvem em 500 e em timeout (fica local
// e sobe depois), "Sincronizar agora" sem internet / com 500 (a mensagem não pode dizer "Sincronizado"),
// perfis (exigem internet) com timeout, sessão encerrada em outro computador com um modal aberto e a 2ª janela
// do programa (instância única).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa7-rede.js
const http = require('node:http');
const path = require('node:path');
const { _electron } = require('playwright');
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa7r' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';

// Proxy: modo 'ok' (repassa), '500', 'trava' (nunca responde), 'fora' (fecha a conexão).
function criarProxy(alvo) {
  const st = { modo: 'ok', pedidos: [] };
  const srv = http.createServer((req, res) => {
    st.pedidos.push(req.method + ' ' + req.url);
    if (st.modo === 'fora') { req.socket.destroy(); return; }
    if (st.modo === 'trava') { req.on('close', () => {}); return; }
    if (st.modo === '500') { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ erro: 'Erro interno no servidor.', codigo: 'ERRO_INTERNO' })); return; }
    const u = new URL(alvo);
    const p = http.request({ hostname: u.hostname, port: u.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(p);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => { st.url = `http://localhost:${srv.address().port}`; st.srv = srv; ok(st); }));
}

const toasts = (w) => w.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()));
const limparToasts = (w) => w.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const syncTxt = (w) => w.evaluate(() => { const b = document.querySelector('.sync'); return b ? b.textContent.trim() : '(sem botão)'; });

(async () => {
  const amb = L.criarAmbiente('qa7-rede');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const px = await criarProxy(amb.url);
  try {
    // ---------- 1ª abertura sem internet ----------
    px.modo = 'fora';
    const N = await L.abrir(amb, 'N', { largura: 1024, altura: 640, env: { CC_NUVEM_URL: px.url } });
    let w = N.w;
    await L.registrarUI(N, 'Conta Rede', U, SENHA);
    await w.waitForSelector('.msg-erro:not([hidden])', { timeout: 15000 }).catch(() => {});
    let msg = await w.evaluate(() => { const e = document.querySelector('.msg-erro:not([hidden])'); return e ? e.textContent : null; });
    const bt = await w.evaluate(() => { const b = document.querySelector('form.form-auth button[type=submit]'); return b && !b.disabled; });
    R[msg && /internet/i.test(msg) && bt ? 'ok' : 'bug']('1ª abertura sem internet, criar conta: "' + msg + '" (botão ' + (bt ? 'livre' : 'travado') + ')');
    // entrar
    await w.click('button:has-text("Voltar"), .voltar').catch(() => {});
    await L.esperar(200);
    await L.entrarUI(N, U, SENHA).catch((e) => R.info('entrarUI: ' + e.message.split('\n')[0]));
    await w.waitForSelector('.msg-erro:not([hidden])', { timeout: 15000 }).catch(() => {});
    msg = await w.evaluate(() => { const e = document.querySelector('.msg-erro:not([hidden])'); return e ? e.textContent : null; });
    R[msg && /internet/i.test(msg) ? 'ok' : 'bug']('1ª abertura sem internet, entrar: "' + msg + '"');
    // trava (timeout 8 s): o botão mostra que está ocupado e libera depois
    px.modo = 'trava';
    await w.click('form.form-auth button[type=submit]');
    await L.esperar(1000);
    const ocup = await w.evaluate(() => document.querySelector('form.form-auth button[type=submit]').disabled);
    R[ocup ? 'ok' : 'bug']('entrar com a nuvem travada: botão ' + (ocup ? 'ocupado' : 'livre (clique duplo possível)'));
    await w.waitForFunction(() => !document.querySelector('form.form-auth button[type=submit]').disabled, null, { timeout: 15000 }).then(
      async () => R.ok('nuvem travada: libera depois do tempo limite com "' + await w.textContent('.msg-erro') + '"'),
      () => R.bug('nuvem travada: o botão Entrar ficou travado mais de 15 s'));

    // ---------- Conta criada e usada (online) ----------
    px.modo = 'ok';
    await w.click('form.form-auth button[type=submit]');
    // conta ainda não existe: criar
    await w.waitForSelector('.msg-erro:not([hidden])', { timeout: 10000 }).catch(() => {});
    R.info('entrar conta inexistente: ' + await w.textContent('.msg-erro'));
    await L.fecharJanela(N);
    const A = await L.abrir(amb, 'A', { largura: 1024, altura: 640, env: { CC_NUVEM_URL: px.url } });
    w = A.w;
    await L.registrarUI(A, 'Conta Rede', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Ana');
    const hojeR = await w.evaluate(() => window.UI.hoje());
    await w.evaluate((d) => window.cc.cortes.criar({ cliente: 'Loja A', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: d }), L.diaAntes(hojeR, 24));
    await w.evaluate(() => window.cc.sync.agora());
    await L.fecharJanela(A);

    // ---------- Reabrir sem internet (usuário que já usou este computador) ----------
    px.modo = 'fora';
    const B = await L.abrir(amb, 'A', { largura: 1024, altura: 640, env: { CC_NUVEM_URL: px.url } });
    w = B.w;
    await w.waitForSelector(`.perfil-circulo[data-usuario="${U}"]`);
    R.ok('reabrir sem internet: círculo da conta aparece');
    // senha errada offline
    await w.click(`.perfil-circulo[data-usuario="${U}"]`);
    await w.waitForSelector('.modal-login [name=senha]');
    await w.fill('.modal-login [name=senha]', 'errada1'); await w.keyboard.press('Enter');
    await w.waitForSelector('.modal-login .msg-erro:not([hidden])', { timeout: 15000 }).catch(() => {});
    R.info('senha errada sem internet: "' + await w.evaluate(() => { const e = document.querySelector('.modal-login .msg-erro:not([hidden])'); return e ? e.textContent : '(nada)'; }) + '"');
    // QA 17: abrir a conta precisa de internet — nem a senha certa abre; "Tentar de novo" com a internet de volta abre
    await w.fill('.modal-login [name=senha]', SENHA); await w.keyboard.press('Enter');
    await w.waitForFunction(() => /Sem internet\. Para abrir a conta é preciso estar conectado\./.test(document.querySelector('.modal-login').textContent), null, { timeout: 15000 })
      .then(() => R.ok('senha certa sem internet: a conta não abre ("Sem internet. Para abrir a conta é preciso estar conectado.")'), async () => R.bug('senha certa sem internet: fase ' + await L.fase(B)));
    px.modo = 'ok';
    await w.click('.modal-login button:has-text("Tentar de novo")');
    await L.esperarFase(B, 'perfis', 20000);
    await L.escolherPerfil(B, 'Ana');
    px.modo = 'fora'; // a internet cai depois de abrir: o programa continua funcionando
    await w.evaluate(() => window.cc.sync.agora()).catch(() => {});
    await L.esperar(800);
    R.info('sync sem internet: "' + await syncTxt(w) + '"');
    await limparToasts(w);
    // lançar sem internet
    await w.evaluate(() => window.UI.app.irPara('home')); await L.esperar(300);
    await w.fill('.reg-form [name=cliente]', 'Loja Off'); await w.fill('.reg-form [name=referencia]', 'OFF-1');
    await w.fill('.reg-form [name=total_pecas]', '5'); await w.fill('.reg-form [name=valor_peca]', '2,00');
    await w.click('.reg-form button[type=submit]');
    await w.waitForSelector('.toast:has-text("Entrada registrada")', { timeout: 5000 }).then(() => R.ok('lançar sem internet: registrado na hora'), () => R.bug('lançar sem internet: sem confirmação'));
    await L.esperar(500);
    R.info('sync depois de lançar offline: "' + await syncTxt(w) + '"');
    // Sincronizar agora sem internet
    await limparToasts(w);
    await w.click('.sync');
    await L.esperar(2500);
    let t = await toasts(w);
    if (t.some((x) => /Sincronizado com a nuvem/.test(x))) R.bug('"Sincronizar agora" sem internet mostra "' + t.join(' | ') + '"');
    else R.ok('"Sincronizar agora" sem internet: ' + JSON.stringify(t));

    // ---------- Nuvem com erro 500 no meio do uso ----------
    px.modo = '500';
    await limparToasts(w);
    await w.click('.sync'); await L.esperar(2500);
    t = await toasts(w);
    if (t.some((x) => /Sincronizado com a nuvem|restabelecida/.test(x))) R.bug('"Sincronizar agora" com a nuvem em erro 500 mostra "' + t.join(' | ') + '"');
    else R.ok('"Sincronizar agora" com 500: ' + JSON.stringify(t));
    R.info('sync com 500: "' + await syncTxt(w) + '"');
    // editar, baixa e excluir com 500
    await w.click('.mov-linha:has-text("OFF-1")'); await w.waitForSelector('.modal .detalhe');
    await w.click('.modal button:has-text("Editar")'); await w.waitForSelector('.modal form.form-corte-editar');
    await w.fill('.modal [name=total_pecas]', '7'); await w.click('.modal button:has-text("Salvar")');
    await w.waitForSelector('.toast:has-text("alterado"), .toast:has-text("salv")', { timeout: 6000 }).then(async () => R.ok('editar com 500: ' + (await toasts(w)).slice(-1)), async () => R.bug('editar com 500: ' + JSON.stringify(await toasts(w))));
    await L.esperar(400);
    if (await w.$('.modal')) { await w.keyboard.press('Escape'); await L.esperar(300); }
    await w.click('.mov-linha:has-text("R1")'); await w.waitForSelector('.modal .detalhe');
    await w.click('.modal button:has-text("Dar baixa")');
    await w.waitForSelector('.toast:has-text("Baixa registrada")', { timeout: 6000 }).then(() => R.ok('baixa com 500: registrada'), async () => R.bug('baixa com 500: ' + JSON.stringify(await toasts(w))));
    await L.esperar(400);
    if (await w.$('.modal')) { await w.keyboard.press('Escape'); await L.esperar(300); }

    // ---------- Timeout (nuvem não responde) ----------
    px.modo = 'trava';
    await w.click('.mov-linha:has-text("OFF-1") >> nth=0'); await w.waitForSelector('.modal .detalhe');
    await w.click('.modal button:has-text("Excluir")'); await w.waitForSelector('.modal-perigo');
    const t0 = Date.now();
    await w.click('.modal-perigo button:has-text("Excluir")');
    await w.waitForSelector('.toast:has-text("xcluído")', { timeout: 10000 }).then(() => R.ok(`excluir com a nuvem travada: na hora (${Date.now() - t0} ms)`), async () => R.bug('excluir com a nuvem travada: ' + JSON.stringify(await toasts(w))));
    await L.esperar(400);
    // perfis exigem internet: criar com timeout
    await w.evaluate(() => window.UI.app.irPara('configuracoes'));
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('button:has-text("Criar perfil")');
    await w.click('button:has-text("Criar perfil")'); await w.waitForSelector('.modal [name=nome]');
    await w.fill('.modal [name=nome]', 'Beto'); await w.keyboard.press('Enter');
    await L.esperar(1000);
    const ocupP = await w.evaluate(() => [...document.querySelectorAll('.modal button')].some((b) => b.disabled));
    R[ocupP ? 'ok' : 'info']('criar perfil com a nuvem travada: botão ' + (ocupP ? 'ocupado' : 'livre'));
    await w.waitForSelector('.modal .msg-erro:not([hidden])', { timeout: 15000 }).then(async () => R.ok('criar perfil travado: erro depois do tempo limite: "' + await w.textContent('.modal .msg-erro') + '"'), async () => R.bug('criar perfil travado: nada depois de 15 s; toasts ' + JSON.stringify(await toasts(w))));
    await w.keyboard.press('Escape'); await L.esperar(300);

    // ---------- Volta a internet: tudo sobe ----------
    px.modo = 'ok';
    await limparToasts(w);
    await w.click('.sync');
    await w.waitForFunction(() => /Sincronizado/.test(document.querySelector('.sync').textContent), null, { timeout: 20000 }).then(() => R.ok('internet de volta: "Sincronizado"'), async () => R.bug('internet de volta: "' + await syncTxt(w) + '"'));
    const tok = await L.entrarApi(amb, U, SENHA, 'conferir');
    const nuvem = await L.api(amb, 'GET', '/v1/sync?desde=0', null, tok.token);
    const cs = (nuvem.corpo.cortes || []);
    const off = cs.find((c) => c.referencia === 'OFF-1'); const r1 = cs.find((c) => c.referencia === 'R1');
    R[!off || off.excluido ? 'ok' : 'bug']('OFF-1 (lançado offline, editado com 500, excluído com timeout) na nuvem: ' + (off ? JSON.stringify({ total: off.total_pecas, excluido: off.excluido }) : 'nunca subiu (excluído antes de chegar à nuvem)'));
    R[r1 && r1.data_saida ? 'ok' : 'bug']('R1 (baixa com 500) na nuvem: ' + JSON.stringify(r1 && { saida: r1.data_saida, por: r1.saida_por }));

    // ---------- Sessão encerrada em outro computador com um modal aberto ----------
    await w.evaluate(() => window.UI.app.irPara('home')); await L.esperar(300);
    await w.fill('.reg-form [name=cliente]', 'Digitando'); // formulário em andamento
    await w.click('.mov-linha >> nth=0'); await w.waitForSelector('.modal .detalhe');
    await w.click('.modal button:has-text("Editar")'); await w.waitForSelector('.modal form.form-corte-editar');
    await L.tornarPrincipalApi(amb, U, SENHA, tok.token); // QA 17: só o computador principal remove os outros
    const aps = await L.api(amb, 'GET', '/v1/aparelhos', null, tok.token);
    const este = aps.corpo.find((a) => a.nome !== 'conferir' && a.em_uso) || aps.corpo.find((a) => a.nome !== 'conferir');
    const rm = await L.api(amb, 'DELETE', '/v1/aparelhos/' + este.id, null, tok.token);
    R.info('remover este computador pelo outro: ' + rm.status);
    await w.evaluate(() => window.cc.sync.agora()).catch(() => {});
    await L.esperarFase(B, 'inicial', 40000).then(() => R.ok('sessão encerrada com modal aberto: volta à tela inicial'), () => R.bug('sessão encerrada: continua na fase ' + 'app'));
    await L.esperar(500);
    const modais = await w.$$eval('.modal', (l) => l.length);
    R[modais ? 'bug' : 'ok']('modais depois da sessão encerrada: ' + modais);
    t = await toasts(w);
    R.info('toasts: ' + JSON.stringify(t));
    if (t.length > 1 && new Set(t).size < t.length) R.bug('aviso repetido: ' + JSON.stringify(t));

    // ---------- 2ª janela do programa (mesma pasta de dados) ----------
    const t1 = Date.now();
    const seg = await _electron.launch({
      executablePath: path.join(L.DESKTOP, 'node_modules/electron/dist/electron'),
      args: [L.DESKTOP, '--no-sandbox', '--user-data-dir=' + B.ud],
      env: { ...process.env, CC_NUVEM_URL: px.url, CC_LICENCA_PUBLICA: path.join(amb.dataDir, 'licenca-publica.pem'), HOME: path.join(amb.dir, 'home-A') },
    }).catch((e) => ({ erro: e.message }));
    if (seg.erro) R.ok('2ª instância não abriu janela (' + seg.erro.split('\n')[0].slice(0, 80) + ')');
    else {
      const saiu = await new Promise((ok) => { const p = seg.process(); if (p.exitCode != null) ok(true); p.once('exit', () => ok(true)); setTimeout(() => ok(false), 8000); });
      const janelas = saiu ? 0 : await seg.windows().length;
      R[saiu || !janelas ? 'ok' : 'bug'](`2ª instância: ${saiu ? 'saiu sozinha' : 'continua aberta com ' + janelas + ' janela(s)'} em ${Date.now() - t1} ms`);
      if (!saiu) await seg.close().catch(() => {});
    }
    const viva = await w.evaluate(() => window.UI.app.estado.fase).catch(() => null);
    R[viva ? 'ok' : 'bug']('1ª janela continua funcionando: ' + viva);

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
