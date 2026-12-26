'use strict';
// QA3 — o que um computador faz e o outro VÊ na tela (2 apps REAIS na mesma conta): perfil renomeado (barra, "Olá",
// "Lançando como"), conta renomeada, corte novo/excluído com a lista aberta, corte excluído enquanto o detalhe dele
// está aberto no outro (dar baixa → mensagem, lista atualiza ao fechar), perfil criado com Configurações → Perfis aberto.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa3-multi.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa3m' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));
const novoCorte = (pc, ref) => pc.w.evaluate((r) => window.cc.cortes.criar({ cliente: 'Cliente Multi', referencia: r, total_pecas: 4, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) }), ref);

(async () => {
  const amb = L.criarAmbiente('qa3-multi');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A');
    await L.registrarUI(A, 'Multi QA3', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Ana');
    const B = await L.abrir(amb, 'B');
    await L.entrarUI(B, U, SENHA);
    await L.escolherPerfil(B, 'Bia');
    const a = A.w, b = B.w;

    // ---------- perfil de B renomeado em A ----------
    const idBia = (await a.evaluate(() => window.cc.perfis.listar())).find((p) => p.nome === 'Bia').id;
    await a.evaluate((id) => window.cc.perfis.renomear(id, 'Beatriz'), idBia);
    await syncAgora(B);
    await L.esperar(800);
    const barra = await b.textContent('.barra-perfil-nome');
    const ola = await b.textContent('.pagina-topo h1');
    const lanca = await b.textContent('.quem-lanca strong');
    if (barra === 'Beatriz') R.ok('B: barra mostra o perfil renomeado'); else R.bug('B: barra ' + barra);
    if (/Beatriz/.test(ola) && lanca === 'Beatriz') R.ok('B: Home "Olá"/"Lançando como" atualizados'); else R.bug(`B: Home continua "${ola}" / "Lançando como ${lanca}" depois de renomear o perfil (os cortes já saem como Beatriz)`);
    await novoCorte(B, 'M-0');
    const c0 = (await b.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'M-0' })))[0];
    if (c0.entrada_por === 'Beatriz') R.ok('corte lançado depois de renomear: entrada_por=Beatriz'); else R.bug('entrada_por: ' + c0.entrada_por);
    // ---------- conta renomeada em A ----------
    await a.click('.aba-config'); await a.click('.config-item[data-secao=conta]');
    await a.fill('[name=nome]', 'Multi QA3 Renomeada');
    await a.click('button:has-text("Salvar nome")');
    await a.waitForSelector('.toast:has-text("Nome da conta atualizado")');
    await syncAgora(B); await L.esperar(800);
    const contaB = await b.textContent('.barra-perfil-conta');
    if (contaB === 'Multi QA3 Renomeada') R.ok('B: barra mostra o nome novo da conta'); else R.bug('B: nome da conta na barra: ' + contaB);

    // ---------- lista aberta em B recebe corte novo de A ----------
    await b.click('.aba[data-aba=pesquisa]');
    await b.waitForSelector('.tab-pesquisa .tabela-linha');
    await novoCorte(A, 'M-1');
    await syncAgora(A); await syncAgora(B);
    await b.waitForSelector('.tab-pesquisa .tabela-linha:has-text("M-1")', { timeout: 5000 }).then(() => R.ok('B: Pesquisa aberta recebe o corte novo de A'), () => R.bug('B: Pesquisa aberta não mostrou o corte novo de A'));
    // ---------- detalhe aberto em B, A exclui o corte ----------
    await b.click('.tab-pesquisa .tabela-linha:has-text("M-1")');
    await b.waitForSelector('.modal button:has-text("Dar baixa")');
    const m1 = (await a.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'M-1' })))[0];
    await a.evaluate((id) => window.cc.cortes.excluir(id), m1.id);
    await syncAgora(A); await syncAgora(B);
    await L.esperar(600);
    await b.click('.modal button:has-text("Dar baixa")');
    await L.esperar(800);
    const erroB = await b.$eval('.modal .msg-erro', (e) => (e.hidden ? '' : e.textContent)).catch(() => '(modal fechou)');
    R.info('B: dar baixa num corte excluído em A → "' + erroB + '"');
    if (!erroB) R.bug('B: dar baixa num corte excluído em A não mostrou erro');
    const ressuscitou = (await b.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'M-1' }))).length;
    if (ressuscitou) R.bug('B: dar baixa num corte excluído recriou o corte');
    await b.keyboard.press('Escape');
    await L.esperar(800);
    if (await b.$('.tab-pesquisa .tabela-linha:has-text("M-1")')) R.bug('B: depois de fechar o detalhe, a Pesquisa ainda mostra o corte excluído em A (a atualização foi pulada porque o modal estava aberto)'); else R.ok('B: lista sem o corte excluído depois de fechar o detalhe');
    // ---------- Configurações → Perfis aberto em B, A cria perfil ----------
    await b.click('.aba-config'); await b.click('.config-item[data-secao=perfis]');
    await b.waitForSelector('.perfil-linha');
    await a.evaluate(() => window.cc.perfis.criar('Caio'));
    await syncAgora(B); await L.esperar(1500);
    if (await b.$('.perfil-linha:has-text("Caio")')) R.ok('B: lista de perfis aberta mostra "Caio"'); else R.info('B: Configurações → Perfis aberta não mostra o perfil criado em A até reabrir a seção');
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
