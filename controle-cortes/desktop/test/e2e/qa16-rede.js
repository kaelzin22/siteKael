'use strict';
// QA16 — a nuvem cai e volta com uma tela em uso (app REAL atrás de um proxy controlado pelo teste):
//  1) Configurações → Assinatura aberta sem internet: o histórico não pode dizer "Nenhum pagamento ainda" (a conta
//     já pagou duas vezes) e, quando a internet volta, a seção se carrega sozinha com o histórico de verdade.
//  2) "Quem está usando?" → Novo perfil com a nuvem lenta, Esc e "Sair da conta" antes da resposta: a resposta
//     atrasada não dá erro na tela inicial (antes: "Cannot set properties of null") nem mexe na conta aberta depois.
//  3) Criar perfil / remover computador / gerar cobrança com a nuvem fora ou travada: o botão volta, a mensagem fala
//     de conexão e, com a nuvem de volta, a mesma ação funciona.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa16-rede.js
const http = require('node:http');
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa16r' + Date.now().toString(36).slice(-5);
const UB = 'qa16s' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// Proxy: modo 'ok' (repassa, com `atraso` opcional), 'fora' (fecha a conexão), 'trava' (nunca responde).
function criarProxy(alvo) {
  const st = { modo: 'ok', atraso: 0, atrasoPerfis: 0 };
  const srv = http.createServer((req, res) => {
    if (st.modo === 'fora') { req.socket.destroy(); return; }
    if (st.modo === 'trava') return;
    const u = new URL(alvo);
    const ir = () => {
      const p = http.request({ hostname: u.hostname, port: u.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      p.on('error', () => { res.writeHead(502); res.end(); });
      req.pipe(p);
    };
    const atraso = st.atraso || (req.method === 'POST' && req.url.startsWith('/v1/perfis') ? st.atrasoPerfis : 0);
    if (atraso) setTimeout(ir, atraso); else ir();
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => { st.url = `http://localhost:${srv.address().port}`; st.srv = srv; ok(st); }));
}
const toasts = (w) => w.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()));
// Só os avisos de erro (os de "Sem internet" / "Conexão restabelecida" da barra são esperados).
const erros = (w) => w.evaluate(() => [...document.querySelectorAll('.toast-erro')].map((t) => t.textContent.trim()));
const limparToasts = (w) => w.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));

(async () => {
  const amb = L.criarAmbiente('qa16-rede');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const px = await criarProxy(amb.url);
  let P;
  try {
    let t;
    for (const [u, n, d] of [[U, 'Rede QA16', 1], [UB, 'Rede QA16 B', 2]]) {
      const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: n, usuario: u, senha: SENHA, device_id: DEV(d), device_nome: 'API' });
      const tk = reg.corpo.access_token;
      await L.api(amb, 'POST', '/v1/pagamento/simular', null, tk);
      await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, tk);
      await L.api(amb, 'DELETE', '/v1/uso', null, tk);
      if (u === U) { t = tk; await L.api(amb, 'POST', '/v1/pagamento/simular', null, tk); }
    }
    const velho = await L.entrarApi(amb, U, SENHA, 'PC-VELHO');
    await L.api(amb, 'DELETE', '/v1/uso', null, velho.token);
    P = await L.abrir(amb, 'P', { largura: 1024, altura: 640, env: { CC_NUVEM_URL: px.url } });
    const w = P.w;
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    await L.tornarPrincipal(P, U, SENHA); // QA 17: só o computador principal vê e remove os outros
    const hist = () => w.$eval('.historico', (x) => x.textContent.trim().replace(/\s+/g, ' ').slice(0, 110));

    // ---------- 1) Assinatura sem internet ----------
    await w.click('.aba-config');
    px.modo = 'fora';
    await w.click('.config-item[data-secao=assinatura]');
    await w.waitForFunction(() => !document.querySelector('.historico .carregando'), null, { timeout: 15000 });
    const h1 = await hist();
    const t1 = await erros(w);
    R[!/Nenhum pagamento/.test(h1) ? 'ok' : 'bug'](`Assinatura sem internet: histórico "${h1}"`);
    R[t1.length === 1 ? 'ok' : 'bug'](`um aviso só: ${JSON.stringify(t1)}`);
    await limparToasts(w);
    // a sincronização automática sem internet não repete o aviso
    await w.evaluate(() => window.cc.sync.agora()); await L.esperar(800);
    R[(await erros(w)).length === 0 ? 'ok' : 'bug'](`sincronização sem internet não repete o aviso de erro: ${JSON.stringify(await erros(w))}`);
    px.modo = 'ok';
    await w.evaluate(() => window.cc.sync.agora());
    await w.waitForFunction(() => /Pix|Liberação|Boleto|R\$/.test(document.querySelector('.historico').textContent), null, { timeout: 15000 }).catch(() => {});
    const h2 = await hist();
    R[/R\$/.test(h2) && (await w.$$('.hist-linha')).length === 2 ? 'ok' : 'bug'](`internet voltou: histórico "${h2}"`);
    R[(await erros(w)).length === 0 ? 'ok' : 'bug'](`sem avisos de erro ao voltar: ${JSON.stringify(await erros(w))}`);

    // ---------- 3a) Criar perfil sem internet, depois com ----------
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfis-acoes button:has-text("Criar perfil")');
    px.modo = 'fora';
    await w.click('.perfis-acoes button:has-text("Criar perfil")');
    await w.fill('.modal [name=nome]', 'Bia');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal .msg-erro:not([hidden])', { timeout: 15000 });
    const e3 = await w.$eval('.modal .msg-erro', (x) => x.textContent);
    const b3 = await w.$eval('.modal button[type=submit]', (b) => b.disabled);
    R[/conex|internet/i.test(e3) && !b3 ? 'ok' : 'bug'](`criar perfil sem internet: "${e3}" (botão ${b3 ? 'preso' : 'livre'}); nome digitado "${await w.inputValue('.modal [name=nome]')}"`);
    px.modo = 'ok';
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Bia")', { timeout: 15000 }).then(() => R.ok('com a internet de volta, o mesmo Enter cria "Bia"'), () => R.bug('internet de volta: "Bia" não foi criado'));
    await limparToasts(w);

    // ---------- 3b) Remover computador com a nuvem travada ----------
    await w.click('.config-item[data-secao=computadores]');
    await w.waitForSelector('.aparelho:has-text("PC-VELHO")');
    px.modo = 'trava';
    await w.click('.aparelho:has-text("PC-VELHO") button:has-text("Remover")');
    await w.click('.modal button:has-text("Remover")');
    await w.waitForFunction(() => document.querySelectorAll('.toast').length > 0, null, { timeout: 15000 }).catch(() => {});
    const t3 = await erros(w);
    R[t3.length === 1 && /conex|internet/i.test(t3[0]) ? 'ok' : 'bug'](`remover com a nuvem travada: ${JSON.stringify(t3)}`);
    px.modo = 'ok';
    await limparToasts(w);
    await w.click('.aparelho:has-text("PC-VELHO") button:has-text("Remover")');
    await w.click('.modal button:has-text("Remover")');
    await w.waitForFunction(() => ![...document.querySelectorAll('.aparelho strong')].some((x) => /PC-VELHO/.test(x.textContent)), null, { timeout: 15000 })
      .then(() => R.ok('internet de volta: "Remover" de novo tira o PC-VELHO da lista'), () => R.bug('internet de volta: PC-VELHO continua na lista'));

    // ---------- 2) Perfil criado com a nuvem lenta e "Sair da conta" antes da resposta ----------
    const pf = (await L.api(amb, 'GET', '/v1/perfis', null, t)).corpo;
    await L.api(amb, 'DELETE', '/v1/perfis/' + pf.find((p) => p.nome === 'Bia').id, null, t); // vaga para mais 2
    await w.evaluate(() => window.UI.app.trocarPerfil());
    await L.esperarFase(P, 'perfis');
    await w.waitForSelector('.perfil-mais');
    px.atrasoPerfis = 4000;
    await w.click('.perfil-mais');
    await w.fill('.modal [name=nome]', 'Caio');
    await w.keyboard.press('Enter');
    await L.esperar(300);
    await w.keyboard.press('Escape');
    await L.esperar(200);
    await w.click('button:has-text("Sair da conta")');
    await L.esperarFase(P, 'inicial');
    await L.esperar(6000);
    const errosAntes = P.erros.length;
    R[errosAntes === 0 ? 'ok' : 'bug'](`resposta atrasada depois de sair: sem erro na tela (${errosAntes ? P.erros.join(' | ') : 'console limpo'})`);
    P.erros.length = 0;
    // a conta B aberta antes da resposta atrasada da conta A: nada dela muda
    await L.entrarUI(P, U, SENHA);
    await L.esperarFase(P, 'perfis');
    await w.waitForSelector('.perfil-mais');
    await w.click('.perfil-mais');
    await w.fill('.modal [name=nome]', 'Duda');
    await w.keyboard.press('Enter');
    await L.esperar(300);
    await w.keyboard.press('Escape');
    await w.click('button:has-text("Sair da conta")');
    await L.esperarFase(P, 'inicial');
    await L.entrarUI(P, UB, SENHA);
    await L.esperarFase(P, 'perfis', 30000);
    await L.esperar(6000);
    const perfisB = await w.evaluate(() => window.UI.app.estado.login.perfis.map((p) => p.nome));
    const circB = await w.$$eval('.perfil-circulo:not(.perfil-mais) .perfil-nome', (l) => l.map((x) => x.textContent));
    R[JSON.stringify(perfisB) === '["Ana"]' && JSON.stringify(circB) === '["Ana"]' ? 'ok' : 'bug'](`conta B depois da resposta atrasada da conta A: perfis ${JSON.stringify(perfisB)}, círculos ${JSON.stringify(circB)}`);
    await L.foto(amb, P, 'fim');
  } catch (e) {
    R.bug('ERRO NO SCRIPT: ' + (e.stack || e).toString().slice(0, 800));
  } finally {
    if (P) P.erros.forEach((e) => R.bug('console/erro: ' + e));
    amb.log.forEach((e) => R.bug(e));
    await L.encerrarTudo(amb);
    px.srv.close();
    const b = R.linhas.filter((x) => x.startsWith('BUG')).length;
    console.log(`\n== ${R.linhas.length - b} ok/info, ${b} bug(s) ==`);
    process.exit(b ? 1 : 0);
  }
})();
