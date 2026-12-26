'use strict';
// QA14 — regras de data (decisão do produto, dez/2026), pela TELA, no app REAL (Electron + nuvem local) e na
// demonstração (mock-cc.js no navegador), que não pode mostrar outra coisa:
//  1) "Dar baixa" não tem campo de data: a baixa é sempre no dia do clique (toast e data_saida = hoje);
//     a ponte também ignora uma data mandada (cc.cortes.darBaixa(id, '2026-01-01') → hoje).
//  2) Home: entrada com mais de 12 meses é recusada com a mensagem (e nada é gravado); o limite exato é aceito.
//  3) Editar: mudar a entrada para mais de 12 meses atrás é recusado com a mensagem; o formulário não tem data de saída.
//  4) Corte antigo (entrada há 14 meses, vindo de outro computador): editar sem mexer na data salva; mudar para outra
//     data antiga é recusado; corte antigo que já saiu: editar mantém a saída.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa14-datas.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const L = require('./qa2-lib');

const R = L.relatorio();
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const U = 'qa14d' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const br = (iso) => iso.split('-').reverse().join('/');
const diaRel = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
/** Mesmo dia, 12 meses antes (29/02 → 28/02): o limite da regra. */
const limite12 = () => { const [a, m, d] = diaRel(0).split('-').map(Number); const u = new Date(Date.UTC(a - 1, m, 0)).getUTCDate(); return `${a - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, u)).padStart(2, '0')}`; };
const antesDe = (iso) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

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

const erroEm = (w, sel) => w.evaluate((s) => { const e = document.querySelector(s + ' .msg-erro'); return e && !e.hidden ? e.textContent : ''; }, sel);
const pesquisar = (w, ref) => w.evaluate((r) => window.cc.cortes.pesquisar({ referencia: r, limite: 5000 }).then((l) => l.find((c) => c.referencia === r) || null), ref);
const total = (w) => w.evaluate(() => window.cc.cortes.pesquisar({ limite: 5000 }).then((l) => l.length));

async function lancar(w, ref, data) {
  await w.click('.aba[data-aba=home]');
  await w.waitForSelector('form.reg-form');
  await w.fill('form.reg-form [name=cliente]', 'Cliente Datas');
  await w.keyboard.press('Escape');
  await w.fill('form.reg-form [name=referencia]', ref);
  await w.fill('form.reg-form [name=total_pecas]', '3');
  await w.fill('form.reg-form [name=valor_peca]', '1,00');
  await w.fill('form.reg-form .data-txt', '');
  await w.type('form.reg-form .data-txt', br(data).replace(/\//g, ''));
  const antes = await total(w);
  await w.click('button:has-text("Registrar entrada")');
  const t0 = Date.now();
  while (Date.now() - t0 < 4000 && !(await erroEm(w, 'form.reg-form')) && (await total(w)) === antes) await L.esperar(100);
  return { erro: await erroEm(w, 'form.reg-form'), criou: (await total(w)) - antes };
}

async function abrirDetalhe(w, ref) {
  await w.click('.aba[data-aba=pesquisa]');
  await w.waitForSelector('.tab-pesquisa');
  await w.fill('.busca-cartao [name=referencia]', ref);
  await w.waitForFunction((r) => [...document.querySelectorAll('.tab-pesquisa .tabela-linha')].some((l) => l.textContent.includes(r)), ref);
  await w.click(`.tab-pesquisa .tabela-linha:has-text("${ref}")`);
  await w.waitForSelector('.modal .detalhe');
}

async function editar(w, ref, { data, obs }) {
  await abrirDetalhe(w, ref);
  await w.click('.modal button:has-text("Editar")');
  await w.waitForSelector('#f-editar-corte');
  // (a data de validade, opcional, é outro campo: aqui só contam as datas de entrada/saída)
  const nDatas = await w.$$eval('#f-editar-corte .data-txt', (l) => l.filter((x) => !x.closest('.validade')).length);
  if (data) { await w.fill('#f-editar-corte .data-txt', ''); await w.type('#f-editar-corte .data-txt', br(data).replace(/\//g, '')); }
  if (obs) await w.fill('#f-editar-corte [name=observacao]', obs);
  await w.click('.modal button:has-text("Salvar alterações")');
  await L.esperar(700);
  const erro = await erroEm(w, '#f-editar-corte');
  const aberto = !!(await w.$('#f-editar-corte'));
  while (await w.$('.modal')) { await w.keyboard.press('Escape'); await L.esperar(200); }
  return { erro, aberto, nDatas };
}

async function cenario(w, nome, { antigos }) {
  const hoje = diaRel(0);
  // 1) Baixa sem data, no dia do clique
  let r = await lancar(w, 'BX-1', diaRel(-30));
  R[r.criou === 1 ? 'ok' : 'bug'](`${nome}: entrada de 30 dias atrás aceita (${r.erro || 'ok'})`);
  await abrirDetalhe(w, 'BX-1');
  const campos = await w.$$eval('.modal .caixa-baixa input, .modal .caixa-baixa .data-cal', (l) => l.length);
  R[campos === 0 ? 'ok' : 'bug'](`${nome}: caixa "Dar baixa" sem campo de data (${campos} campo(s))`);
  await w.click('.modal button:has-text("Dar baixa")');
  await w.waitForSelector('.modal', { state: 'detached' });
  const toast = await w.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | '));
  const bx = await pesquisar(w, 'BX-1');
  R[bx && bx.data_saida === hoje && toast.includes(`Baixa registrada em ${br(hoje)}: Ref. BX-1`) ? 'ok' : 'bug'](`${nome}: baixa no dia do clique (saída ${bx && bx.data_saida}; toast "${toast}")`);
  // A ponte ignora uma data mandada (o que a tela não manda mais).
  r = await lancar(w, 'BX-2', diaRel(-30));
  const id2 = (await pesquisar(w, 'BX-2')).id;
  const bx2 = await w.evaluate((id) => window.cc.cortes.darBaixa(id, '2026-01-01').then((c) => c.data_saida, (e) => 'erro: ' + e.message), id2);
  R[bx2 === hoje ? 'ok' : 'bug'](`${nome}: darBaixa(id, data antiga) pela ponte → ${bx2} (esperado hoje ${hoje})`);

  // 2) Home: mais de 12 meses
  const lim = limite12();
  r = await lancar(w, 'VELHO-1', antesDe(lim));
  R[r.criou === 0 && /12 meses/.test(r.erro) ? 'ok' : 'bug'](`${nome}: Home recusa ${br(antesDe(lim))} ("${r.erro}", criou ${r.criou})`);
  r = await lancar(w, 'LIM-1', lim);
  R[r.criou === 1 && !r.erro ? 'ok' : 'bug'](`${nome}: Home aceita o limite ${br(lim)} (${r.erro || 'ok'})`);
  r = await lancar(w, 'FUT-1', diaRel(1));
  R[r.criou === 0 && /depois de hoje/.test(r.erro) ? 'ok' : 'bug'](`${nome}: Home recusa amanhã ("${r.erro}")`);

  // 3) Editar: mudar para mais de 12 meses é recusado; sem campo de saída (BX-1 já saiu)
  let e = await editar(w, 'LIM-1', { data: antesDe(lim) });
  let c = await pesquisar(w, 'LIM-1');
  R[e.aberto && /12 meses/.test(e.erro) && c.data_entrada === lim ? 'ok' : 'bug'](`${nome}: editar para ${br(antesDe(lim))} recusado ("${e.erro}"; entrada ${c.data_entrada})`);
  e = await editar(w, 'BX-1', { obs: 'editado depois da baixa' });
  c = await pesquisar(w, 'BX-1');
  R[e.nDatas === 1 && !e.erro && c.observacao === 'editado depois da baixa' && c.data_saida === hoje ? 'ok' : 'bug'](`${nome}: editar corte que saiu: ${e.nDatas} campo(s) de data, salvo (${e.erro || 'ok'}), saída ${c.data_saida}`);

  if (!antigos) return;
  // 4) Corte antigo (de outro computador): editar sem mexer na data salva; mudar para outra data antiga é recusado.
  const velho = diaRel(-425);
  e = await editar(w, 'ANT-1', { obs: 'corte antigo editado' });
  c = await pesquisar(w, 'ANT-1');
  R[!e.erro && !e.aberto && c.observacao === 'corte antigo editado' && c.data_entrada === velho ? 'ok' : 'bug'](`${nome}: corte com entrada ${br(velho)} editado sem mexer na data (${e.erro || 'salvo'}; entrada ${c.data_entrada})`);
  e = await editar(w, 'ANT-1', { data: diaRel(-430) });
  c = await pesquisar(w, 'ANT-1');
  R[e.aberto && /12 meses/.test(e.erro) && c.data_entrada === velho ? 'ok' : 'bug'](`${nome}: corte antigo, mudar para ${br(diaRel(-430))} recusado ("${e.erro}")`);
  e = await editar(w, 'ANT-1', { data: diaRel(-10) });
  c = await pesquisar(w, 'ANT-1');
  R[!e.erro && c.data_entrada === diaRel(-10) ? 'ok' : 'bug'](`${nome}: corte antigo, mudar para ${br(diaRel(-10))} (dentro dos 12 meses) salvo (${e.erro || 'ok'})`);
  e = await editar(w, 'ANT-2', { obs: 'saiu e foi editado' });
  c = await pesquisar(w, 'ANT-2');
  R[!e.erro && c.observacao === 'saiu e foi editado' && c.data_saida === diaRel(-20) && c.data_entrada === diaRel(-400) ? 'ok' : 'bug'](`${nome}: corte antigo que saiu editado: entrada ${c.data_entrada}, saída ${c.data_saida} (${e.erro || 'ok'})`);
}

(async () => {
  const amb = L.criarAmbiente('qa14-datas');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P, nav, srv;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Datas QA14', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, reg.corpo.access_token);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, reg.corpo.access_token);
    await L.api(amb, 'POST', '/v1/sair', {}, reg.corpo.access_token);
    // Cortes antigos lançados em outro computador antes da regra (a conta local aceita o que já existe).
    await L.semearCortes(amb, U, SENHA, [
      { cliente: 'Cliente Antigo', referencia: 'ANT-1', total_pecas: 5, valor_peca_centavos: 100, data_entrada: diaRel(-425) },
      { cliente: 'Cliente Antigo', referencia: 'ANT-2', total_pecas: 6, valor_peca_centavos: 100, data_entrada: diaRel(-400), data_saida: diaRel(-20) },
    ]);
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768 });
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    await P.w.waitForFunction(() => window.cc.cortes.pesquisar({ referencia: 'ANT', limite: 50 }).then((l) => l.length === 2), null, { timeout: 40000, polling: 300 });
    await cenario(P.w, 'app real', { antigos: true });

    srv = await servir();
    nav = await chromium.launch();
    const pg = await nav.newPage({ viewport: { width: 1366, height: 768 } });
    const errosDemo = [];
    pg.on('pageerror', (er) => errosDemo.push(er.message));
    await pg.goto(`http://localhost:${srv.address().port}/index.html`);
    await pg.waitForSelector('.perfil-circulo[data-usuario="boaesperanca"]');
    await pg.click('.perfil-circulo[data-usuario="boaesperanca"]');
    await pg.fill('.modal-login [name=senha]', '123456');
    await pg.press('.modal-login [name=senha]', 'Enter');
    await pg.waitForSelector('.perfil-circulo[data-id]');
    await pg.click('.perfil-circulo[data-id] >> nth=0');
    await pg.waitForFunction(() => window.UI.app.estado.fase === 'app');
    await cenario(pg, 'demonstração', { antigos: false });
    errosDemo.forEach((er) => R.bug('demonstração pageerror: ' + er));
  } catch (e) {
    R.bug('ERRO NO SCRIPT: ' + (e.stack || e).toString().slice(0, 800));
    if (P) await L.foto(amb, P, 'falha').catch(() => {});
  } finally {
    if (P) P.erros.forEach((e) => R.bug('console/erro: ' + e));
    amb.log.forEach((e) => R.bug(e));
    if (nav) await nav.close().catch(() => {});
    if (srv) srv.close();
    await L.encerrarTudo(amb);
    const b = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n== ${R.linhas.length - b} ok/info, ${b} bug(s) ==`);
    process.exit(0);
  }
})();
