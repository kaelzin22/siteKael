'use strict';
// QA27 — "Remover deste computador" com alterações que ainda não subiram (aviso da QA 26), no app REAL (Electron)
// contra uma nuvem local de verdade, e na DEMONSTRAÇÃO (mock-cc.js no navegador).
//  App real:
//   1. Conta nova paga, um produto já enviado. A nuvem cai: 2 produtos novos + edição do já enviado + 2ª edição de um
//      novo (o mesmo produto conta uma vez) → 3 pendentes. "Sair da conta" → tela inicial → Gerenciar contas →
//      "Remover deste computador": o aviso diz "3 alterações ... ainda não foram enviadas" e manda entrar com internet.
//   2. Cancelar mantém tudo (a conta na lista, o dados.json com a fila de 3). Senha certa sem internet → erro, nada sai.
//   3. A nuvem volta: entrar → as alterações sobem (conferidas NA NUVEM) → sair → o aviso não aparece mais (texto
//      normal "os dados continuam na nuvem").
//   4. Singular: 1 alteração sem internet → "1 alteração ... vai sumir". Volta a internet, sobe, e a remoção de verdade
//      funciona (a conta some deste computador).
//  Demonstração: sem internet (?offline=1) o aviso mostra as alterações da conta certa (a outra conta não herda as da
//  primeira), cancelar mantém; com internet, depois de enviar, o aviso não aparece.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa27-remover.js
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const L = require('./qa2-lib');
const { lancarUI } = require('./qa21-lib');

const R = L.relatorio();
const U = 'qa27r' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));

const pendentes = (pc) => pc.w.evaluate(() => window.cc.sync.estado().then((s) => s.pendentes));
async function esperarPendentes(pc, n, ms = 40000) {
  const t0 = Date.now();
  for (;;) {
    const p = await pendentes(pc).catch(() => -1);
    if (p === n) return true;
    if (Date.now() - t0 > ms) return false;
    await pc.w.evaluate(() => window.cc.sync.agora().catch(() => {})).catch(() => {});
    await L.esperar(500);
  }
}
function arquivoDados(pc) {
  const base = path.join(pc.ud, 'contas');
  for (const n of fs.existsSync(base) ? fs.readdirSync(base) : []) {
    const f = path.join(base, n, 'dados.json');
    if (fs.existsSync(f)) { try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); if (d.conta && d.conta.usuario.toLowerCase() === U.toLowerCase()) return { f, d }; } catch { /* */ } }
  }
  return null;
}
async function sairDaConta(pc) {
  await pc.w.click('.barra-perfil, [aria-haspopup=menu]').catch(() => {});
  const viaMenu = await pc.w.click('.menu-sair', { timeout: 3000 }).then(() => true, () => false);
  if (!viaMenu) await pc.w.evaluate(() => window.UI.app.pedirSairDaConta());
  await L.esperarFase(pc, 'inicial', 20000);
  await pc.w.waitForSelector('button:has-text("Gerenciar contas")', { timeout: 10000 });
}
/** Gerenciar contas → "Remover deste computador" da conta → texto do aviso (o modal da senha fica aberto). */
async function abrirRemover(w, usuario) {
  if (!(await w.$('.gerenciar-item'))) await w.click('button:has-text("Gerenciar contas")');
  const item = w.locator('.gerenciar-item', { hasText: '@' + usuario });
  await item.waitFor({ timeout: 10000 });
  await item.locator('button:has-text("Remover deste computador")').click();
  await w.waitForSelector('.modal .texto-modal', { timeout: 10000 });
  return w.$eval('.modal:last-of-type .texto-modal', (e) => e.textContent.trim()).catch(() => w.locator('.modal .texto-modal').last().textContent());
}
async function cancelarRemover(w) {
  await w.locator('.modal button:has-text("Cancelar")').last().click();
  await L.esperar(400);
}
async function fecharModais(w) { for (let i = 0; i < 4 && await w.$('.modal'); i++) { await w.keyboard.press('Escape'); await L.esperar(300); } }
async function naNuvem(amb) {
  const s = await L.entrarApi(amb, U, SENHA, 'qa27-api');
  const r = await L.api(amb, 'GET', '/v1/sync?desde=0', null, s.token);
  await L.api(amb, 'POST', '/v1/sair', {}, s.token);
  return (r.corpo && r.corpo.cortes || []).filter((c) => !c.excluido);
}
const RE_PLURAL = /^Atenção: (\d+) alterações feitas neste computador ainda não foram enviadas para a nuvem e vão sumir daqui \(ficam só no backup em Documentos\)\. Para não perder, cancele, entre na conta com internet e espere enviar\./;
const RE_SINGULAR = /^Atenção: 1 alteração feita neste computador ainda não foi enviada para a nuvem e vai sumir daqui/;
const RE_NORMAL = /^A conta sai só deste computador: os dados continuam na nuvem e o backup em Documentos é mantido\./;

async function appReal() {
  const amb = L.criarAmbiente('qa27-remover');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A');
    const w = A.w;
    await L.registrarUI(A, 'Remover QA27', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Ana');
    const hoje = await w.evaluate(() => window.UI.hoje());
    const ent = L.diaAntes(hoje, 3).split('-').reverse().join('/');
    await lancarUI(w, { cliente: 'Loja Base', referencia: 'R27-BASE', itens: 10, valor: '2,00', entrada: ent });
    await w.waitForSelector('.toast:has-text("registrad"), .toast', { timeout: 8000 }).catch(() => {});
    conferir(await esperarPendentes(A, 0), 'produto inicial enviado (fila vazia)', 'produto inicial não subiu: pendentes ' + await pendentes(A));
    const base = (await w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'R27-BASE' })))[0];

    // ---- 1. sem internet: 3 produtos com alterações ----
    await L.pararNuvem(amb);
    await lancarUI(w, { cliente: 'Loja Nova', referencia: 'R27-N1', itens: 5, valor: '1,50', entrada: ent });
    await L.esperar(500);
    await lancarUI(w, { cliente: 'Loja Nova', referencia: 'R27-N2', itens: 7, valor: '3,00', entrada: ent });
    await L.esperar(500);
    const r = await w.evaluate(async (id) => {
      await window.cc.cortes.editar(id, { total_pecas: 12 });
      const n1 = (await window.cc.cortes.pesquisar({ referencia: 'R27-N1' }))[0];
      await window.cc.cortes.editar(n1.id, { observacao: 'mudado sem internet' });
      return (await window.cc.cortes.pesquisar({})).length;
    }, base.id);
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    const pOff = await pendentes(A);
    conferir(pOff === 3 && r === 3, `sem internet: ${r} produtos, ${pOff} pendentes`, `sem internet: ${r} produtos, ${pOff} pendentes (esperado 3/3)`);
    await sairDaConta(A);

    // ---- 2. aviso + cancelar ----
    const msg = await abrirRemover(w, U);
    const m = RE_PLURAL.exec(msg);
    conferir(m && m[1] === '3' && /Digite a senha da conta para confirmar \(precisa de internet\)\.$/.test(msg),
      'aviso ao remover: "' + msg + '"', 'aviso ao remover (esperado 3 alterações + entrar com internet): "' + msg + '"');
    await L.foto(amb, A, 'aviso-3-pendentes');
    await cancelarRemover(w);
    const naLista = await w.locator('.gerenciar-item', { hasText: '@' + U }).count();
    const arq = arquivoDados(A);
    conferir(naLista === 1 && arq && arq.d.outbox.length === 3 && Object.values(arq.d.cortes).filter((c) => !c.excluido).length === 3,
      'cancelar: a conta continua na lista e o dados.json guarda os 3 produtos e a fila de 3',
      `cancelar: na lista ${naLista}, arquivo ${arq ? `fila ${arq.d.outbox.length}, produtos ${Object.keys(arq.d.cortes).length}` : 'SUMIU'}`);
    // senha certa sem internet: recusa e nada sai
    await abrirRemover(w, U);
    await w.locator('.modal [name=senha]').last().fill(SENHA);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal .msg-erro:not([hidden])', { timeout: 15000 }).catch(() => {});
    const eSem = await L.erroNaTela(A, '.modal');
    const arq2 = arquivoDados(A);
    conferir(/Sem internet/.test(eSem) && arq2 && arq2.d.outbox.length === 3, `remover sem internet: "${eSem}" e nada saiu`, `remover sem internet: "${eSem}", arquivo ${arq2 ? 'fila ' + arq2.d.outbox.length : 'SUMIU'}`);
    await fecharModais(w);
    const circulo = await w.$(`.perfil-circulo[data-usuario="${U}"]`);
    conferir(!!circulo, 'a conta continua na tela inicial', 'o círculo da conta sumiu da tela inicial');

    // ---- 3. internet volta: entrar → sobe → aviso some ----
    await L.iniciarNuvem(amb);
    await L.entrarUI(A, U, SENHA);
    await L.escolherPerfil(A, 'Ana');
    conferir(await esperarPendentes(A, 0), 'com internet: as 3 alterações subiram', 'com internet: pendentes ' + await pendentes(A));
    const nv = await naNuvem(amb);
    const ref = (x) => nv.find((c) => c.referencia === x);
    conferir(nv.length === 3 && ref('R27-BASE') && ref('R27-BASE').total_pecas === 12 && ref('R27-N1') && ref('R27-N1').observacao === 'mudado sem internet' && ref('R27-N2') && ref('R27-N2').total_pecas === 7,
      'na nuvem: R27-BASE com 12, R27-N1 com a observação, R27-N2 — nada perdido nem repetido',
      'na nuvem: ' + JSON.stringify(nv.map((c) => [c.referencia, c.total_pecas, c.observacao])));
    await sairDaConta(A);
    const msg2 = await abrirRemover(w, U);
    conferir(RE_NORMAL.test(msg2) && !/Atenção/.test(msg2), 'depois de enviar: aviso normal "' + msg2.slice(0, 80) + '…"', 'depois de enviar, o aviso continua: "' + msg2 + '"');
    await cancelarRemover(w);
    await fecharModais(w);

    // ---- 4. singular + remover de verdade ----
    await L.entrarUI(A, U, SENHA);
    await L.escolherPerfil(A, 'Ana');
    await esperarPendentes(A, 0);
    await L.pararNuvem(amb);
    await w.evaluate(async () => { const c = (await window.cc.cortes.pesquisar({ referencia: 'R27-N2' }))[0]; await window.cc.cortes.darBaixa(c.id); });
    conferir(await pendentes(A) === 1, 'sem internet: 1 baixa pendente', 'sem internet: pendentes ' + await pendentes(A));
    await sairDaConta(A);
    const msg3 = await abrirRemover(w, U);
    conferir(RE_SINGULAR.test(msg3), 'aviso no singular: "' + msg3.slice(0, 95) + '…"', 'aviso com 1 alteração: "' + msg3 + '"');
    await cancelarRemover(w);
    await fecharModais(w);
    await L.iniciarNuvem(amb);
    await L.entrarUI(A, U, SENHA);
    await L.escolherPerfil(A, 'Ana');
    conferir(await esperarPendentes(A, 0), 'a baixa subiu', 'a baixa não subiu');
    const n2 = (await naNuvem(amb)).find((c) => c.referencia === 'R27-N2');
    conferir(n2 && n2.data_saida === hoje, 'na nuvem: R27-N2 com saída hoje', 'na nuvem: R27-N2 ' + JSON.stringify(n2));
    await sairDaConta(A);
    const msg4 = await abrirRemover(w, U);
    conferir(RE_NORMAL.test(msg4), 'aviso normal antes de remover', 'aviso antes de remover: "' + msg4 + '"');
    await w.locator('.modal [name=senha]').last().fill(SENHA);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.toast:has-text("Conta removida deste computador")', { timeout: 15000 })
      .then(() => R.ok('remover de verdade: "Conta removida deste computador."'), () => R.bug('remover de verdade: o aviso não apareceu'));
    await L.esperar(800);
    conferir(!arquivoDados(A), 'o dados.json da conta saiu deste computador', 'o dados.json continua depois de remover');
  } catch (e) {
    R.bug('FALHA DO SCRIPT (app real): ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'falha-' + pc.nome);
  } finally {
    const erros = amb.apps.flatMap((p) => p.erros).filter((t) => !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(t));
    if (erros.length) R.bug('erros de console/main:\n' + erros.join('\n'));
    if (amb.log.length) R.bug('erro interno na nuvem: ' + amb.log.join('\n'));
    await L.encerrarTudo(amb);
  }
}

// ---------------- Demonstração ----------------
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
function servir() {
  return new Promise((r) => {
    const s = http.createServer((req, res) => {
      const p = path.normalize(path.join(RENDERER, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!p.startsWith(RENDERER) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, () => r(s));
  });
}
async function demo() {
  const { chromium } = require('playwright');
  const srv = await servir();
  const nav = await chromium.launch();
  const erros = [];
  const base = `http://localhost:${srv.address().port}/index.html`;
  const fase = (w) => w.evaluate(() => window.UI.app.estado.fase);
  const esperarFase = (w, f, ms = 15000) => w.waitForFunction((x) => window.UI.app.estado.fase === x, f, { timeout: ms });
  async function pagina(q) {
    const ctx = await nav.newContext({ viewport: { width: 1366, height: 768 } });
    const w = await ctx.newPage();
    w.on('pageerror', (e) => erros.push(`[demo${q}] pageerror: ${e.message}`));
    w.on('console', (m) => { if (m.type() === 'error') erros.push(`[demo${q}] console: ${m.text().slice(0, 200)}`); });
    await w.goto(base + q);
    await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial');
    return w;
  }
  async function entrar(w, usuario, perfil) {
    await w.click(`.perfil-circulo[data-usuario="${usuario}"]`);
    await w.waitForSelector('.modal-login [name=senha]', { timeout: 6000 });
    await w.fill('.modal-login [name=senha]', '123456'); await w.keyboard.press('Enter');
    await esperarFase(w, 'perfis');
    await w.waitForSelector('.perfis-lista');
    await w.click(`.perfil-circulo:has-text("${perfil}")`);
    await esperarFase(w, 'app');
  }
  async function sair(w) { await w.evaluate(() => window.UI.app.pedirSairDaConta()); await esperarFase(w, 'inicial'); await w.waitForSelector('button:has-text("Gerenciar contas")'); }
  const pend = (w) => w.evaluate(() => window.cc.sync.estado().then((s) => s.pendentes));
  const editar = (w) => w.evaluate(async () => { const c = (await window.cc.cortes.pesquisar({ status: 'estoque' }))[0]; await window.cc.cortes.editar(c.id, { observacao: 'demo qa27 ' + Date.now() }); });
  try {
    // Sem internet: alterações na Lavanderia; a Silva não herda.
    let w = await pagina('?offline=1');
    const salvasIni = await w.evaluate(() => window.cc.contasSalvas());
    await entrar(w, 'boaesperanca', 'Moacir');
    const p0 = await pend(w);
    await editar(w); await editar(w);
    const p1 = await pend(w);
    conferir(p1 === p0 + 2, `demo sem internet: ${p0} → ${p1} pendentes`, `demo sem internet: ${p0} → ${p1} pendentes`);
    await sair(w);
    const msg = await abrirRemover(w, 'boaesperanca');
    const m = RE_PLURAL.exec(msg);
    conferir(m && Number(m[1]) === p1, `demo: aviso com ${p1} alterações`, `demo: aviso (esperado ${p1}): "${msg}"`);
    await cancelarRemover(w);
    conferir(await w.locator('.gerenciar-item', { hasText: '@boaesperanca' }).count() === 1, 'demo: cancelar mantém a conta', 'demo: cancelar tirou a conta');
    // A outra conta (sem alterações feitas nela nesta demonstração) mostra só as dela.
    const ini = salvasIni.find((c) => c.usuario === 'silva') || {};
    const msgS = await abrirRemover(w, 'silva');
    const ms = RE_PLURAL.exec(msgS) || RE_SINGULAR.exec(msgS);
    const nS = ms ? Number(ms[1] || 1) : 0;
    conferir(nS === (ini.pendentes || 0), `demo: a outra conta mostra as dela (${nS})`, `demo: a outra conta herdou as alterações da primeira: "${msgS.slice(0, 90)}" (dela: ${ini.pendentes || 0})`);
    await cancelarRemover(w); await fecharModais(w);
    // Abrir a Silva e voltar: as da Lavanderia continuam com a Lavanderia.
    await entrar(w, 'silva', 'Ronaldo');
    await sair(w);
    const msgB = await abrirRemover(w, 'boaesperanca');
    const mb = RE_PLURAL.exec(msgB);
    conferir(mb && Number(mb[1]) === p1, `demo: depois de abrir outra conta, a Lavanderia ainda avisa ${p1}`, `demo: depois de abrir outra conta, aviso da Lavanderia: "${msgB.slice(0, 90)}"`);
    await cancelarRemover(w);
    const msgS2 = await abrirRemover(w, 'silva');
    const ms2 = RE_PLURAL.exec(msgS2) || RE_SINGULAR.exec(msgS2);
    const nS2 = ms2 ? Number(ms2[1] || 1) : 0;
    conferir(nS2 === nS, `demo: abrir e fechar a outra conta sem mexer não muda as dela (${nS2})`, `demo: a outra conta, aberta e fechada sem mexer, avisa: "${msgS2.slice(0, 90)}" (dela: ${nS})`);
    await cancelarRemover(w); await fecharModais(w);
    await w.context().close();

    // Com internet: edita, envia, sai → aviso normal.
    w = await pagina('');
    await entrar(w, 'boaesperanca', 'Moacir');
    await editar(w);
    for (let i = 0; i < 40 && await pend(w) !== 0; i++) await new Promise((r) => setTimeout(r, 200));
    await sair(w);
    const msgOn = await abrirRemover(w, 'boaesperanca');
    conferir(RE_NORMAL.test(msgOn), 'demo com internet: aviso normal depois de enviar', 'demo com internet: "' + msgOn + '"');
    await cancelarRemover(w); await fecharModais(w);
    await w.context().close();
  } catch (e) {
    R.bug('FALHA DO SCRIPT (demo): ' + (e && e.stack || e));
  } finally {
    if (erros.length) R.bug('demo: erros de console:\n' + erros.join('\n'));
    await nav.close(); srv.close();
  }
}

(async () => {
  const so = process.env.QA27_SO; // 'app' ou 'demo' (só uma parte)
  if (so !== 'demo') await appReal();
  if (so !== 'app') await demo();
  console.log('\nRESUMO\n' + R.linhas.join('\n'));
  process.exit(R.linhas.some((l) => l.startsWith('BUG')) ? 1 : 0);
})();
