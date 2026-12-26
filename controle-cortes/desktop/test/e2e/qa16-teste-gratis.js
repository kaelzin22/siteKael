'use strict';
// QA16 — teste grátis de ponta a ponta: o admin dá 24 h pela aba Clientes (com a senha), o cliente usa o sistema
// (aviso "Teste grátis: faltam N horas"), o relógio passa do fim (nuvem E processo principal do app) → "Seu teste grátis
// acabou. Agora assine para continuar usando.", paga (simulado) e continua com os dados. Depois, o mesmo na
// demonstração (mock-cc.js, no navegador).
// A nuvem roda DENTRO deste script (criarNuvem, a mesma do server.js) para o relógio dela poder ser adiantado.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa16-teste-gratis.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const L = require('./qa2-lib');

process.env.ASAAS_API_KEY = ''; // modo teste (rota de simular pagamento)
delete process.env.NODE_ENV;
delete process.env.RENDER; delete process.env.ADMIN_USUARIO; delete process.env.ADMIN_SENHA; // QA 25: sempre fora de produção
const { criarNuvem } = require('../../../nuvem/lib/app');
const { NUVEM_TESTE } = require('../ajuda'); // QA 17: e-mails em arquivo (códigos e links) e limites folgados

const R = L.relatorio();
const U = 'qa16t' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123', ADM = 'mickael2254';
const HORA = 3600_000;
const MSG = 'Seu teste grátis acabou. Agora assine para continuar usando.';
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

/** Adianta o relógio (Date) do processo principal do app em `deslocMs` (0 = relógio real). */
const mudarRelogio = (app, deslocMs) => app.evaluate((_e, d) => {
  if (!globalThis.__DateReal) globalThis.__DateReal = Date;
  const Real = globalThis.__DateReal;
  if (!d) { globalThis.Date = Real; return; }
  class Falso extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + d); } static now() { return Real.now() + d; } }
  globalThis.Date = Falso;
}, deslocMs);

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
const texto = (w, sel) => w.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim()).catch(() => '');
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));

async function lancar(w, ref) {
  await w.click('.aba[data-aba=home]');
  await w.waitForSelector('form.reg-form');
  await w.fill('form.reg-form [name=cliente]', 'Loja Teste');
  await w.keyboard.press('Escape');
  await w.fill('form.reg-form [name=referencia]', ref);
  await w.fill('form.reg-form [name=total_pecas]', '3');
  await w.fill('form.reg-form [name=valor_peca]', '1,00');
  await w.click('button:has-text("Registrar entrada")');
  await w.waitForSelector(`.mov-linha:has-text("${ref}")`, { timeout: 10000 });
}

/** Na aba Clientes: abre o "Teste grátis" da conta `usuario`, escolhe `horas`, digita `senha` e confirma. */
async function darTesteUI(w, usuario, horas, senha) {
  const linha = `.tabela-linha:has-text("@${usuario}")`;
  await w.waitForSelector(linha, { timeout: 15000 });
  await w.click(`${linha} button[data-chave$=":teste"]`);
  await w.waitForSelector('.modal .teste-opcoes');
  await w.click(`.modal .teste-opcao:has-text("${horas} horas")`);
  await w.fill('.modal [name=senha_admin]', senha);
  await w.click('.modal button:has-text("Dar teste grátis")');
}

async function appReal() {
  const amb = L.criarAmbiente('qa16-teste');
  console.log('dir:', amb.dir);
  const desloc = { ms: 0 };
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try { nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir: amb.dataDir, agora: () => new Date(Date.now() + desloc.ms) }); }
  finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  amb.url = `http://localhost:${porta}`;
  try {
    // ---- cliente cria a conta: vai para o pagamento
    const C = await L.abrir(amb, 'cliente');
    await L.registrarUI(C, 'Malharia Teste Grátis', U, SENHA);
    await L.esperarFase(C, 'pagamento');
    R.ok('cliente: conta criada, tela de pagamento');

    // ---- admin dá 24 h pela aba Clientes (senha errada primeiro)
    const M = await L.abrir(amb, 'admin');
    await L.entrarUI(M, ADM, ADM);
    await L.escolherPerfil(M, 'Administrador');
    await M.w.click('.aba[data-aba=clientes]');
    await darTesteUI(M.w, U, 24, 'senha-errada');
    await M.w.waitForSelector('.modal .msg-erro:has-text("Senha incorreta")', { timeout: 10000 })
      .then(() => R.ok('admin: senha errada → "Senha incorreta. Nada foi alterado."'), () => R.bug('admin: senha errada não mostrou erro'));
    const antes = await nuvem.ctx.db.prepare('SELECT teste_ate FROM contas WHERE usuario = ?').get(U);
    conferir(antes.teste_ate === null, 'admin: senha errada não gravou nada', 'senha errada gravou teste_ate ' + antes.teste_ate);
    await M.w.fill('.modal [name=senha_admin]', ADM);
    const t0 = Date.now();
    await M.w.click('.modal button:has-text("Dar teste grátis")');
    await M.w.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
    const linha = `.tabela-linha:has-text("@${U}")`;
    await M.w.waitForSelector(`${linha} .cel-teste:has-text("Teste até")`, { timeout: 10000 });
    const cel = await texto(M.w, `${linha} .cel-teste`);
    const selo = await texto(M.w, `${linha} .selo`);
    conferir(/^Teste até \d\d\/\d\d \d\d:\d\d$/.test(cel) && selo === 'Teste grátis', `admin: linha mostra "${selo}" e "${cel}"`, `admin: linha "${selo}" / "${cel}"`);
    const gravado = Date.parse((await nuvem.ctx.db.prepare('SELECT teste_ate FROM contas WHERE usuario = ?').get(U)).teste_ate);
    conferir(Math.abs(gravado - (t0 + 24 * HORA)) < 15_000, 'nuvem: teste_ate = agora + 24 h', 'teste_ate inesperado: ' + new Date(gravado).toISOString());
    await L.foto(amb, M, 'admin-teste-dado');

    // ---- cliente: a tela de pagamento libera sozinha ("Teste grátis liberado!") e o sistema funciona
    await C.w.waitForSelector('.pag-ok h2', { timeout: 20000 });
    R.info('cliente: ' + await texto(C.w, '.pag-ok'));
    conferir((await texto(C.w, '.pag-ok h2')) === 'Teste grátis liberado!', 'cliente: "Teste grátis liberado!" (não "Pagamento confirmado")', 'cliente: confirmação ' + await texto(C.w, '.pag-ok h2'));
    await L.escolherPerfil(C, 'Moacir');
    await lancar(C.w, 'TG-1');
    R.ok('cliente: lançou um corte durante o teste');
    const faixa = await texto(C.w, '.faixa');
    conferir(/^Teste grátis: faltam 2[34] horas$/.test(faixa), `cliente: aviso no canto "${faixa}"`, `cliente: aviso do teste "${faixa}"`);
    await L.foto(amb, C, 'cliente-em-teste');

    // ---- o relógio passa do fim do teste (nuvem e app)
    const passo = 24 * HORA + 2 * 60_000;
    desloc.ms = passo;
    await mudarRelogio(C.app, passo);
    await C.w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(C, 'pagamento', 20000);
    const h1 = await texto(C.w, '.pag-h1');
    const alerta = await texto(C.w, '.pag-alerta strong');
    conferir(h1 === 'Seu teste grátis acabou' && alerta === MSG, `cliente: "${h1}" / "${alerta}"`, `cliente: textos "${h1}" / "${alerta}"`);
    const erro = await C.w.evaluate(() => window.cc.cortes.criar({ cliente: 'X', referencia: 'Y', total_pecas: 1, data_entrada: window.UI.hoje() }).then(() => null, (e) => [e.codigo, e.message]));
    conferir(erro && erro[0] === 'ASSINATURA_INATIVA' && erro[1] === MSG, 'cliente: lançar travado com ASSINATURA_INATIVA + mensagem do teste', 'cliente: criar depois do teste: ' + JSON.stringify(erro));
    await C.w.waitForSelector('.pag-status .selo', { timeout: 10000 }).catch(() => {});
    R.info('cliente: situação "' + await texto(C.w, '.pag-status') + '"');
    await L.foto(amb, C, 'cliente-teste-acabou');
    // admin vê que acabou
    await M.w.click('button:has-text("Atualizar")');
    await M.w.waitForSelector(`${linha} .cel-teste:has-text("Teste acabou")`, { timeout: 10000 })
      .then(() => R.ok('admin: linha mostra "Teste acabou ..."'), () => R.bug('admin: linha não mostra o fim do teste'));

    // ---- campo CPF/CNPJ: corrigir um dígito no meio não pode trocar o CPF (cursor contado em dígitos)
    const doc = 'form.form-pag [name=cpf_cnpj]';
    const lerDoc = () => C.w.evaluate((s) => { const i = document.querySelector(s); return [i.value, i.selectionStart]; }, doc);
    const cursor = (p) => C.w.evaluate(([s, p]) => document.querySelector(s).setSelectionRange(p, p), [doc, p]);
    await C.w.click(doc);
    await C.w.keyboard.type('12345678909');
    const passos = [];
    passos.push(['digitado', ...(await lerDoc())]);
    await cursor(3); await C.w.keyboard.press('Backspace'); await C.w.keyboard.type('9'); // troca o 3 por 9
    passos.push(['troca 3→9', ...(await lerDoc())]);
    await cursor(4); await C.w.keyboard.press('Backspace'); // logo depois do ".": apaga o 9
    passos.push(['backspace após "."', ...(await lerDoc())]);
    await C.w.keyboard.type('3');
    passos.push(['digita 3', ...(await lerDoc())]);
    await cursor(0); await C.w.keyboard.press('Delete'); await C.w.keyboard.type('7');
    passos.push(['troca 1→7 (Delete)', ...(await lerDoc())]);
    const esperado = [['digitado', '123.456.789-09', 14], ['troca 3→9', '129.456.789-09', 3], ['backspace após "."', '124.567.890-9', 2],
      ['digita 3', '123.456.789-09', 3], ['troca 1→7 (Delete)', '723.456.789-09', 1]];
    conferir(JSON.stringify(passos) === JSON.stringify(esperado), 'cliente: CPF corrigido no meio mantém o cursor (' + passos.map((x) => x[1]).join(' → ') + ')',
      'cliente: CPF corrigido no meio: ' + JSON.stringify(passos));
    await C.w.fill(doc, '');

    // ---- paga (simulado) e continua com os dados
    await C.w.click('button:has-text("Simular pagamento (teste)")');
    await C.w.waitForSelector('.pag-ok h2:has-text("Pagamento confirmado")', { timeout: 20000 })
      .then(() => R.ok('cliente: "Pagamento confirmado!"'), () => R.bug('cliente: pagamento não confirmou'));
    await L.esperarFase(C, 'app', 20000);
    const refs = await C.w.evaluate(() => window.cc.cortes.pesquisar({}).then((l) => l.map((c) => c.referencia)));
    conferir(refs.includes('TG-1'), 'cliente: depois de pagar, o corte do teste continua lá', 'cliente: cortes depois de pagar ' + JSON.stringify(refs));
    await lancar(C.w, 'TG-2');
    R.ok('cliente: lança normalmente depois de pagar');
    const conta = await C.w.evaluate(() => window.UI.app.estado.login.conta);
    conferir(!conta.em_teste && !conta.teste_acabou && !!conta.pago_ate, `cliente: pago até ${conta.pago_ate}, sem aviso de teste`, 'cliente: conta depois de pagar ' + JSON.stringify(conta));
    const faixa2 = await C.w.evaluate(() => { const f = document.querySelector('.faixa'); return f && !f.hidden ? f.textContent : ''; });
    conferir(!/Teste/.test(faixa2), 'cliente: aviso do teste sumiu', 'cliente: aviso depois de pagar: ' + faixa2);
    await L.foto(amb, C, 'cliente-pago');
    await mudarRelogio(C.app, 0);
    for (const pc of amb.apps) R.info(`${pc.nome}: ${pc.erros.length} erro(s) no console` + (pc.erros.length ? ': ' + pc.erros.slice(0, 3).join(' | ') : ''));
  } finally {
    for (const pc of amb.apps) { try { await Promise.race([pc.app.close(), L.esperar(5000)]); } catch { /* */ } L.matar(pc); }
    await nuvem.fechar();
  }
}

async function demonstracao() {
  const s = await servir();
  const nav = await chromium.launch();
  try {
    const w = await nav.newPage({ viewport: { width: 1300, height: 820 } });
    const erros = [];
    w.on('pageerror', (e) => erros.push(e.message));
    await w.goto(`http://localhost:${s.address().port}/index.html?cenario=admin`);
    const pc = { w };
    await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial');
    await w.waitForSelector(`.perfil-circulo[data-usuario="${ADM}"]`); // (os círculos das contas salvas aparecem depois da fase)
    await L.entrarUI(pc, ADM, ADM);
    await L.escolherPerfil(pc, 'Administrador');
    await w.click('.aba[data-aba=clientes]');
    const nova = '.tabela-linha:has-text("@novaera")';
    await w.waitForSelector(nova);
    const cel = await texto(w, `${nova} .cel-teste`);
    conferir(/^Teste até \d\d\/\d\d \d\d:\d\d$/.test(cel) && (await texto(w, `${nova} .selo`)) === 'Teste grátis', `demo: conta em teste mostra "${cel}"`, 'demo: conta em teste: ' + cel);
    await w.click('.seg-btn:has-text("Em teste")');
    const nTeste = await w.$$eval('.tab-clientes .tabela-linha', (l) => l.length);
    conferir(nTeste === 1, 'demo: filtro "Em teste" mostra 1 conta', 'demo: filtro Em teste: ' + nTeste);
    await w.click('.seg-btn:has-text("Todas")');
    await darTesteUI(w, 'fer.rocha', 72, ADM);
    await w.waitForSelector('.tabela-linha:has-text("@fer.rocha") .cel-teste:has-text("Teste até")', { timeout: 5000 })
      .then(() => R.ok('demo: admin deu 72 h para "fer.rocha" (linha mostra "Teste até")'), () => R.bug('demo: teste dado não apareceu na linha'));
    // conta bloqueada: recusa
    await darTesteUI(w, 'patricia', 24, ADM);
    await w.waitForSelector('.modal .msg-erro:has-text("bloqueada")', { timeout: 5000 })
      .then(() => R.ok('demo: conta bloqueada → "Esta conta está bloqueada..."'), () => R.bug('demo: conta bloqueada aceitou o teste'));
    await w.keyboard.press('Escape');
    await w.evaluate(() => window.UI.app.sairDaConta());
    await w.waitForFunction(() => window.UI.app.estado.fase === 'inicial');
    // cliente: teste acabando em 10 s pelo painel "Demonstração"
    await w.waitForSelector('.perfil-circulo[data-usuario="boaesperanca"]');
    await L.entrarUI(pc, 'boaesperanca', '123456');
    await L.escolherPerfil(pc, 'Moacir');
    await w.click('button:text-is("Demonstração")');
    await w.click('button:has-text("Teste grátis: acabar em 10 segundos")');
    await w.waitForSelector('.faixa:not([hidden])', { timeout: 5000 });
    const faixa = await texto(w, '.faixa');
    conferir(faixa === 'Teste grátis: menos de 1 hora', `demo: aviso "${faixa}"`, 'demo: aviso ' + faixa);
    await L.esperarFase(pc, 'pagamento', 20000);
    await w.screenshot({ path: path.join(process.env.QA2_DIR || '/tmp', 'qa16-demo-teste-acabou.png') }).catch(() => {});
    const h1 = await texto(w, '.pag-h1');
    const alerta = await texto(w, '.pag-alerta strong');
    conferir(h1 === 'Seu teste grátis acabou' && alerta === MSG, `demo: "${h1}" / "${alerta}"`, `demo: textos "${h1}" / "${alerta}"`);
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(pc, 'app', 20000);
    R.ok('demo: pagou e voltou ao sistema');
    conferir(!erros.length, 'demo: sem erros na página', 'demo: erros ' + erros.join(' | '));
  } finally {
    await nav.close();
    s.close();
  }
}

(async () => {
  try { await appReal(); } catch (e) { R.bug('app real: ' + (e.stack || e).toString().split('\n').slice(0, 3).join(' ')); }
  try { await demonstracao(); } catch (e) { R.bug('demonstração: ' + (e.stack || e).toString().split('\n').slice(0, 12).join(' ')); }
  const bugs = R.linhas.filter((l) => l.startsWith('BUG')).length;
  console.log(`\n${bugs ? bugs + ' BUG(s)' : 'TUDO OK'}`);
  process.exit(bugs ? 1 : 0);
})();
