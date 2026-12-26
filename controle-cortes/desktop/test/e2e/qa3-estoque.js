'use strict';
// QA3 — muitos cortes (~200) num computador REAL: Home "Mostrar mais/menos", Pesquisa (contagens e ordem de cada filtro),
// Estoque (cards de totais, painel por cliente, filtro, ordenação "Dias em estoque" nos dois sentidos) conferidos contra
// os dados; e o aviso de vencimento (2/1/0 dias) → pagamento antecipado com "Voltar ao sistema" e +30 dias somados.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa3-estoque.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa3s' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const hojeBR = (desloc = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + desloc * 86400_000));
const isoDeBR = (s) => s.trim().split('/').reverse().join('-');
const num = (s) => Number(String(s).replace(/[^\d,]/g, '').replace(',', '.'));

(async () => {
  const amb = L.criarAmbiente('qa3-estoque');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A');
    const w = A.w;
    await L.registrarUI(A, 'Estoque QA3', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Ana');
    const t0 = Date.now();
    // 200 cortes; 1 em cada 3 já saiu num dia entre a entrada e hoje. A baixa no app é sempre no dia do clique
    // (regra do produto, dez/2026): os que saíram em dias passados vêm de "outro computador" pela nuvem.
    const cli = ['Hotel Alfa', 'Pousada Beta', 'Clínica Gama', 'Escola Delta', 'Academia Épsilon', 'Restaurante Zeta'];
    let sem = 7; const rnd = () => { sem = (sem * 9301 + 49297) % 233280; return sem / 233280; };
    const dia = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
    const pelaPonte = [], saidos = [];
    for (let i = 0; i < 200; i++) {
      const ent = Math.floor(rnd() * 300);
      const c = { cliente: cli[i % cli.length], referencia: 'REF-' + i, total_pecas: 1 + Math.floor(rnd() * 500), valor_peca_centavos: 50 + Math.floor(rnd() * 2000), data_entrada: dia(ent) };
      if (i % 3 === 0) saidos.push({ ...c, data_saida: dia(Math.floor(rnd() * ent)), entrada_por: 'Ana' }); else pelaPonte.push(c);
    }
    await w.evaluate(async (l) => { for (const c of l) await window.cc.cortes.criar(c); }, pelaPonte);
    await L.semearCortes(amb, U, SENHA, saidos);
    await w.evaluate(() => window.cc.sync.agora());
    await w.waitForFunction(() => window.cc.cortes.pesquisar({ limite: 1000 }).then((l) => l.length === 200), null, { timeout: 60000, polling: 500 });
    R.info(`200 cortes (${pelaPonte.length} pela ponte, ${saidos.length} já saídos pela nuvem) em ${Date.now() - t0} ms`);
    const todos = await w.evaluate(() => window.cc.cortes.pesquisar({ limite: 1000 }));
    const est = todos.filter((c) => !c.data_saida);
    // ---------- Home ----------
    await w.evaluate(() => window.UI.app.irPara('home'));
    await w.waitForSelector('.mov-linha');
    const nLinhas = () => w.$$eval('.mov-lista .mov-linha', (l) => l.length);
    const n1 = await nLinhas();
    await w.click('.mais-btn:not(.menos-btn)'); await L.esperar(500);
    const n2 = await nLinhas();
    await w.click('.mais-btn:not(.menos-btn)'); await L.esperar(500);
    const n3 = await nLinhas();
    const datasHome = await w.$$eval('.mov-lista .mov-data', (l) => l.map((e) => e.textContent));
    const isoH = datasHome.map(isoDeBR);
    const ordenadoH = isoH.every((d, i) => i === 0 || isoH[i - 1] >= d);
    if (n1 === 8 && n2 === 24 && n3 === 40) R.ok('Home: 8 → 24 → 40 com "Mostrar mais"'); else R.bug(`Home mostrar mais: ${n1} → ${n2} → ${n3}`);
    if (ordenadoH) R.ok('Home: movimentos do mais recente para o mais antigo'); else R.bug('Home fora de ordem: ' + datasHome.slice(0, 15).join(' '));
    await w.click('.menos-btn'); await L.esperar(500);
    if ((await nLinhas()) === 8) R.ok('Home "Mostrar menos" → 8'); else R.bug('Home mostrar menos → ' + await nLinhas());
    // ---------- Pesquisa ----------
    await w.click('.aba[data-aba=pesquisa]');
    await w.waitForSelector('.tab-pesquisa .tabela-linha');
    await L.esperar(400);
    const info = await w.textContent('.res-info');
    const nSaiu = todos.length - est.length;
    const esperado = `${todos.length} resultado${todos.length === 1 ? '' : 's'} · ${est.length} em estoque · ${nSaiu} ${nSaiu === 1 ? 'já saiu' : 'já saíram'}`;
    if (info.replace(/\./g, '') === esperado) R.ok('Pesquisa: ' + info); else R.bug(`Pesquisa contagem "${info}" ≠ "${esperado}"`);
    // ordem "estoque" por data de entrada desc
    await w.click('.seg-btn[data-v=estoque]'); await L.esperar(600);
    let ent = (await w.$$eval('.tab-pesquisa .tabela-linha > span:nth-child(4)', (l) => l.map((e) => e.textContent))).map(isoDeBR);
    if (ent.length === est.length && ent.every((d, i) => i === 0 || ent[i - 1] >= d)) R.ok(`Pesquisa "Em estoque": ${ent.length}, entrada mais recente primeiro`); else R.bug(`Pesquisa estoque: ${ent.length} linhas (esperado ${est.length}), ordem ok=${ent.every((d, i) => i === 0 || ent[i - 1] >= d)}`);
    await w.click('.seg-btn[data-v=saiu]'); await L.esperar(600);
    const sai = (await w.$$eval('.tab-pesquisa .tabela-linha .selo', (l) => l.map((e) => e.textContent))).map((t) => isoDeBR(t.replace(/.*Saiu em /, '')));
    if (sai.length === todos.length - est.length && sai.every((d, i) => i === 0 || sai[i - 1] >= d)) R.ok(`Pesquisa "Saíram": ${sai.length}, saída mais recente primeiro`); else R.bug('Pesquisa saíram: ordem/quantidade errada ' + sai.slice(0, 10).join(' '));
    // busca por cliente com acento sem acento
    await w.click('.seg-btn[data-v=todos]');
    await w.fill('[name=cliente]', 'clinica gama');
    await L.esperar(700);
    const nCli = await w.$$eval('.tab-pesquisa .tabela-linha', (l) => l.length);
    const espCli = todos.filter((c) => c.cliente === 'Clínica Gama').length;
    if (nCli === espCli) R.ok(`busca "clinica gama" (sem acento) → ${nCli}`); else R.bug(`busca sem acento: ${nCli} (esperado ${espCli})`);
    // "Dias" na Pesquisa para corte que saiu = dias que ficou
    await w.fill('[name=cliente]', '');
    // ---------- Estoque ----------
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.tab-estoque .tabela-linha');
    await L.esperar(500);
    const cards = await w.$$eval('.stat .stat-valor', (l) => l.map((e) => e.textContent));
    const pecas = est.reduce((s, c) => s + c.total_pecas, 0), valor = est.reduce((s, c) => s + c.total_pecas * c.valor_peca_centavos, 0);
    if (num(cards[0]) === est.length && Number(cards[1].replace(/\D/g, '')) === pecas && Math.round(num(cards[2]) * 100) === valor) R.ok(`Estoque cards: ${cards.join(' | ')}`); else R.bug(`Estoque cards ${cards.join(' | ')} ≠ ${est.length} | ${pecas} | ${valor / 100}`);
    const diasCol = async () => (await w.$$eval('.tab-estoque .tabela-linha .dias', (l) => l.map((e) => Number(e.textContent.replace(/\D/g, '')))));
    let d = await diasCol();
    if (d.length === est.length && d.every((x, i) => i === 0 || d[i - 1] >= x)) R.ok(`Estoque: ${d.length} linhas, há mais tempo primeiro (${d[0]} … ${d[d.length - 1]} dias)`); else R.bug('Estoque ordem padrão: ' + d.slice(0, 10).join(','));
    await w.click('.cab-ordenar'); await L.esperar(500);
    d = await diasCol();
    if (d.every((x, i) => i === 0 || d[i - 1] <= x)) R.ok(`"Dias em estoque" invertido: ${d[0]} … ${d[d.length - 1]}`); else R.bug('Estoque ordem invertida: ' + d.slice(0, 10).join(','));
    const sub = await w.textContent('.tabela-cartao .cartao-topo p');
    if (/menos tempo/.test(sub)) R.ok('subtítulo: ' + sub); else R.bug('subtítulo depois de inverter: ' + sub);
    await w.click('.cab-ordenar'); await L.esperar(300);
    // painel por cliente
    const porCli = await w.$$eval('.porcli-linha', (l) => l.map((b) => [...b.children].map((x) => x.textContent)));
    let okCli = true;
    for (const [nome, , cortes, pc, val] of porCli) {
      const meus = est.filter((c) => c.cliente === nome);
      if (meus.length !== num(cortes) || meus.reduce((s, c) => s + c.total_pecas, 0) !== Number(pc.replace(/\D/g, '')) || meus.reduce((s, c) => s + c.total_pecas * c.valor_peca_centavos, 0) !== Math.round(num(val) * 100)) { okCli = false; R.bug(`por cliente ${nome}: ${cortes}/${pc}/${val} ≠ ${meus.length}`); }
    }
    if (okCli && porCli.length === new Set(est.map((c) => c.cliente)).size) R.ok(`painel por cliente confere (${porCli.length} clientes)`);
    await w.click('.porcli-linha:has-text("Pousada Beta")'); await L.esperar(600);
    const nB = await w.$$eval('.tab-estoque .tabela-linha', (l) => l.length);
    const fTxt = await w.textContent('.filtro-ativo');
    if (nB === est.filter((c) => c.cliente === 'Pousada Beta').length && /Pousada/.test(await w.textContent('.tabela-cartao h2'))) R.ok(`filtro Pousada Beta: ${nB} linhas · ${fTxt.trim()}`); else R.bug('filtro por cliente: ' + nB);
    // dar baixa pela lista filtrada atualiza cards e lista
    await w.click('.tab-estoque .tabela-linha >> nth=0');
    await w.click('.modal button:has-text("Dar baixa")');
    await w.waitForSelector('.toast:has-text("Baixa registrada")');
    await L.esperar(600);
    const nB2 = await w.$$eval('.tab-estoque .tabela-linha', (l) => l.length);
    const c0 = num((await w.$$eval('.stat .stat-valor', (l) => l.map((e) => e.textContent)))[0]);
    if (nB2 === nB - 1 && c0 === est.length - 1) R.ok('baixa no Estoque filtrado: lista e cards atualizam'); else R.bug(`baixa no Estoque: linhas ${nB}→${nB2}, cards ${c0}`);
    await w.click('.filtro-x'); await L.esperar(400);
    await L.foto(amb, A, 'estoque-200');

    // ---------- aviso de vencimento → pagamento antecipado ----------
    await L.admin(amb, 'definir_vencimento', U, { pago_ate: hojeBR(2) });
    await w.evaluate(() => window.cc.sync.agora());
    await w.waitForSelector('.faixa:not([hidden])', { timeout: 8000 });
    const faixa = await w.textContent('.faixa');
    if (/2 dias para vencer/.test(faixa)) R.ok('aviso: "' + faixa.trim() + '"'); else R.bug('aviso 2 dias: ' + faixa);
    await w.click('.faixa');
    await L.esperarFase(A, 'pagamento');
    const tit = await w.textContent('.pag-h1');
    if (/Pagar mensalidade/.test(tit) && await w.$('button:has-text("Voltar ao sistema")')) R.ok('aviso → "Pagar mensalidade" com "Voltar ao sistema"'); else R.bug('pagamento antecipado: ' + tit);
    await w.click('button:has-text("Voltar ao sistema")');
    await L.esperarFase(A, 'app');
    if ((await w.evaluate(() => window.UI.app.estado.aba)) === 'estoque') R.ok('"Voltar ao sistema" volta para a mesma aba (Estoque)'); else R.info('voltar ao sistema → aba ' + await w.evaluate(() => window.UI.app.estado.aba));
    await w.click('.faixa');
    await L.esperarFase(A, 'pagamento');
    await w.waitForSelector('button:has-text("Simular pagamento (teste)")');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await w.waitForSelector('.pag-ok', { timeout: 15000 });
    const okTxt = await w.textContent('.pag-ok');
    await L.esperarFase(A, 'app', 10000);
    const novo = await w.evaluate(() => window.UI.app.estado.login.conta.pago_ate);
    // QA 27 (decisão do dono): cada mensalidade paga vale 30 dias exatos.
    const esperadoMes = (() => { const x = new Date(hojeBR(2) + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 30); return x.toISOString().slice(0, 10); })();
    if (novo === esperadoMes) R.ok(`pagar antes: ${hojeBR(2)} + 30 dias = ${novo} ("${okTxt.replace(/\s+/g, ' ').trim()}")`); else R.bug(`pagar antes: pago_ate ${novo}, esperado ${esperadoMes}`);
    if (await w.$('.faixa:not([hidden])')) R.bug('aviso continua depois de pagar'); else R.ok('aviso some depois de pagar');
    for (const [dias, t] of [[1, '1 dia para vencer'], [0, 'Vence hoje'], [3, null]]) {
      await L.admin(amb, 'definir_vencimento', U, { pago_ate: hojeBR(dias) });
      await w.evaluate(() => window.cc.sync.agora());
      await L.esperar(700);
      const vis = await w.$('.faixa:not([hidden])');
      const tx = vis ? (await w.textContent('.faixa')).trim() : null;
      if (tx === t) R.ok(`${dias} dia(s): ${t ? '"' + t + '"' : 'sem aviso'}`); else R.bug(`${dias} dia(s): aviso "${tx}" (esperado ${t})`);
    }
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'falha-' + pc.nome);
  } finally {
    const erros = amb.apps.flatMap((p) => p.erros);
    console.log('\nERROS DE CONSOLE/MAIN:\n' + (erros.join('\n') || '(nenhum)'));
    console.log('NUVEM:', amb.log.join('\n') || '(nada)');
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
