'use strict';
// QA4 — mescla campo a campo VISTA NA TELA (2 apps REAIS na mesma conta):
// A fica sem internet (proxy desligado) e muda a referência de um corte pela tela; B dá baixa no mesmo corte pela tela.
// A volta: as duas telas mostram o resultado mesclado (baixa mantida + referência nova) sem atualizar à mão.
// Também: detalhe do corte aberto em A enquanto a mescla chega (modal não some, lista atualiza ao fechar, foco volta).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa4-mescla.js
const http = require('node:http');
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa4m' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));

(async () => {
  const amb = L.criarAmbiente('qa4-mescla');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const direto = amb.url;
  let fora = false;
  const proxy = http.createServer((req, res) => {
    if (fora) { req.socket.destroy(); return; }
    const p = http.request(direto + req.url, { method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(p);
  });
  await new Promise((ok) => proxy.listen(0, ok));
  try {
    amb.url = `http://localhost:${proxy.address().port}`;
    const A = await L.abrir(amb, 'A');
    amb.url = direto;
    await L.registrarUI(A, 'Mescla QA4', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Ana');
    const B = await L.abrir(amb, 'B');
    await L.entrarUI(B, U, SENHA);
    await L.escolherPerfil(B, 'Bia');
    const a = A.w, b = B.w;

    // Corte lançado em A pela Home.
    await a.fill('.reg-form [name=cliente]', 'Cliente Mescla');
    await a.fill('.reg-form [name=referencia]', 'REF-ANTIGA');
    await a.fill('.reg-form [name=total_pecas]', '10');
    await a.fill('.reg-form [name=valor_peca]', '2,50');
    await a.click('.reg-form button[type=submit]');
    await a.waitForSelector('.mov-linha:has-text("REF-ANTIGA")');
    await syncAgora(A); await syncAgora(B);
    await b.click('.aba[data-aba=estoque]');
    await b.waitForSelector('.tab-estoque .tabela-linha:has-text("REF-ANTIGA")');

    // A sem internet.
    fora = true;
    const sA = await syncAgora(A);
    R.info('A offline: online=' + sA.online + ' erro=' + sA.erro);
    await L.esperar(300);
    // A edita a referência pela tela (Home → linha → Editar).
    await a.click('.mov-linha:has-text("REF-ANTIGA")');
    await a.click('.modal button:has-text("Editar")');
    await a.fill('.modal [name=referencia]', 'REF-NOVA');
    await a.click('.modal button:has-text("Salvar alterações")');
    await a.waitForSelector('.modal .modal-titulos h2:has-text("Editar produto")', { state: 'detached' });
    await a.waitForSelector('.modal h2:has-text("Ref. REF-NOVA")');
    // Detalhe fica aberto em A.

    // B dá baixa pela tela (Estoque → linha → Dar baixa).
    await b.click('.tab-estoque .tabela-linha:has-text("REF-ANTIGA")');
    await b.click('.modal button:has-text("Dar baixa")');
    await b.waitForSelector('.toast:has-text("Baixa registrada")');
    await b.waitForSelector('.modal', { state: 'detached' });
    await syncAgora(B);

    // A volta. Sincronização (a mesma que o timer de 30 s faz).
    fora = false;
    const s2 = await syncAgora(A);
    R.info('A sync depois de voltar: ' + JSON.stringify({ online: s2.online, pendentes: s2.pendentes, recebidos: s2.recebidos, erro: s2.erro }));
    await L.esperar(800);
    const local = (await a.evaluate(() => window.cc.cortes.pesquisar({ cliente: 'Cliente Mescla' })))[0];
    if (local && local.referencia === 'REF-NOVA' && local.data_saida) R.ok('A: dados mesclados (REF-NOVA + baixa) no núcleo');
    else R.bug('A: dados depois da mescla: ' + JSON.stringify(local && { ref: local.referencia, saida: local.data_saida }));
    if (await a.$('.modal h2:has-text("Ref. REF-NOVA")')) R.ok('A: detalhe aberto continua aberto quando a mescla chega');
    else R.bug('A: detalhe sumiu quando a mescla chegou');
    const seloModal = await a.textContent('.modal .detalhe-status').catch(() => '');
    R.info('A: detalhe aberto (cópia de antes) mostra: "' + seloModal.trim() + '"');
    // Fecha com Esc → lista atualiza sozinha e o foco volta para a linha do corte.
    await a.keyboard.press('Escape');
    await L.esperar(700);
    const linhasA = await a.$$eval('.mov-linha', (l) => l.map((x) => x.textContent));
    if (linhasA.some((t) => /Saída/.test(t) && /REF-NOVA/.test(t)) && !linhasA.some((t) => /REF-ANTIGA/.test(t))) R.ok('A: Home mostra a saída com a referência nova sem atualizar à mão');
    else R.bug('A: Home depois de fechar o detalhe: ' + JSON.stringify(linhasA));
    const focoA = await a.evaluate(() => { const e = document.activeElement; return e ? e.className + '|' + (e.dataset && e.dataset.chave || '') : ''; });
    if (/mov-linha/.test(focoA)) R.ok('A: foco voltou para a linha do corte (' + focoA + ')'); else R.bug('A: foco depois de fechar o detalhe (lista redesenhada enquanto o modal estava aberto) foi para: "' + focoA + '"');

    // B: sincroniza e vê a referência nova na Pesquisa (estoque some, pesquisa mostra "Saiu").
    await syncAgora(B); await L.esperar(800);
    await b.click('.aba[data-aba=pesquisa]');
    await b.waitForSelector('.tab-pesquisa .tabela-linha');
    const linhasB = await b.$$eval('.tab-pesquisa .tabela-linha', (l) => l.map((x) => x.textContent));
    if (linhasB.length === 1 && /REF-NOVA/.test(linhasB[0]) && /Saiu/.test(linhasB[0])) R.ok('B: Pesquisa mostra REF-NOVA com a baixa');
    else R.bug('B: Pesquisa: ' + JSON.stringify(linhasB));

    // B com a Pesquisa aberta; A muda a observação (online) → B atualiza sem clicar.
    const id = local.id;
    await a.evaluate((x) => window.cc.cortes.editar(x, { observacao: 'mudou em A' }), id).catch((e) => R.info('editar parcial: ' + e.message));
    await syncAgora(A); await syncAgora(B); await L.esperar(600);
    await b.click('.tab-pesquisa .tabela-linha:has-text("REF-NOVA")');
    const obs = await b.textContent('.modal .detalhe-obs').catch(() => '');
    if (/mudou em A/.test(obs)) R.ok('B: detalhe mostra a observação mudada em A'); else R.info('B: observação no detalhe: "' + obs + '"');
    await b.keyboard.press('Escape');

    // ---------- concorrência ao contrário: A offline dá baixa, B (online) muda a referência ----------
    await a.click('.aba[data-aba=estoque]');
    const c2 = await a.evaluate(() => window.cc.cortes.criar({ cliente: 'Cliente Mescla', referencia: 'R2', total_pecas: 3, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) }));
    await syncAgora(A); await syncAgora(B);
    fora = true; await syncAgora(A);
    await a.click('.aba[data-aba=estoque]');
    await a.click('.tab-estoque .tabela-linha:has-text("R2")');
    await a.click('.modal button:has-text("Dar baixa")');
    await a.waitForSelector('.modal', { state: 'detached' });
    await b.evaluate((x) => window.cc.cortes.editar(x, { cliente: 'Cliente Mescla', referencia: 'R2-B', total_pecas: 3, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10), observacao: '' }), c2.id);
    await syncAgora(B);
    // B com o Estoque aberto mostra R2-B em estoque.
    await b.click('.aba[data-aba=estoque]');
    await b.waitForSelector('.tab-estoque .tabela-linha:has-text("R2-B")');
    fora = false; await syncAgora(A); await L.esperar(600); await syncAgora(B); await L.esperar(800);
    const estB = await b.$$eval('.tab-estoque .tabela-linha', (l) => l.map((x) => x.textContent));
    if (!estB.some((t) => /R2/.test(t))) R.ok('B: Estoque aberto tira o corte que A baixou offline'); else R.bug('B: Estoque aberto ainda mostra: ' + JSON.stringify(estB));
    await a.click('.aba[data-aba=pesquisa]');
    await a.waitForSelector('.tab-pesquisa .tabela-linha');
    const r2a = await a.$$eval('.tab-pesquisa .tabela-linha', (l) => l.map((x) => x.textContent).filter((t) => /R2/.test(t)));
    if (r2a.length === 1 && /R2-B/.test(r2a[0]) && /Saiu/.test(r2a[0])) R.ok('A: Pesquisa mostra R2-B baixado'); else R.bug('A: Pesquisa R2: ' + JSON.stringify(r2a));

    // ---------- detalhe velho aberto em A: B muda a referência; A clica Editar e muda só as peças ----------
    const c3 = await a.evaluate(() => window.cc.cortes.criar({ cliente: 'Cliente Mescla', referencia: 'R3', total_pecas: 5, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) }));
    await syncAgora(A); await syncAgora(B);
    await a.click('.aba[data-aba=estoque]');
    await a.click('.tab-estoque .tabela-linha:has-text("R3")');
    await a.waitForSelector('.modal h2:has-text("Ref. R3")');
    await b.evaluate((x) => window.cc.cortes.editar(x, { cliente: 'Cliente Mescla', referencia: 'R3-B', total_pecas: 5, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10), observacao: '' }), c3.id);
    await syncAgora(B); await syncAgora(A); await L.esperar(500);
    await a.click('.modal button:has-text("Editar")');
    const refForm = await a.inputValue('.modal [name=referencia]');
    R.info('A: formulário de edição aberto do detalhe velho mostra referência "' + refForm + '"');
    await a.fill('.modal [name=total_pecas]', '7');
    await a.click('.modal button:has-text("Salvar alterações")');
    await a.waitForSelector('.modal h2:has-text("Editar produto")', { state: 'detached' });
    await a.keyboard.press('Escape');
    await syncAgora(A); await syncAgora(B); await L.esperar(500);
    const finA = (await a.evaluate(() => window.cc.cortes.pesquisar({ cliente: 'Cliente Mescla', status: 'estoque' }))).find((x) => x.total_pecas === 7 || /R3/.test(x.referencia));
    const finB = (await b.evaluate(() => window.cc.cortes.pesquisar({ cliente: 'Cliente Mescla', status: 'estoque' }))).find((x) => /R3/.test(x.referencia));
    if (finA && finA.referencia === 'R3-B' && finA.total_pecas === 7 && finB && finB.referencia === 'R3-B' && finB.total_pecas === 7) R.ok('editar a partir do detalhe velho: mantém R3-B (de B) e 7 peças (de A)');
    else R.bug('editar a partir do detalhe velho desfez a mudança de B: A=' + JSON.stringify(finA && [finA.referencia, finA.total_pecas]) + ' B=' + JSON.stringify(finB && [finB.referencia, finB.total_pecas]));
    await L.foto(amb, A, 'final-A'); await L.foto(amb, B, 'final-B');
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'falha-' + pc.nome);
  } finally {
    const erros = amb.apps.flatMap((p) => p.erros);
    console.log('\nERROS DE CONSOLE/MAIN:\n' + (erros.join('\n') || '(nenhum)'));
    console.log('NUVEM:', amb.log.join('\n') || '(nada)');
    await L.encerrarTudo(amb);
    try { proxy.close(); proxy.closeAllConnections(); } catch { /* */ }
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
