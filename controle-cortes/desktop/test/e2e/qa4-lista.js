'use strict';
// QA4 — lista redesenhada ao fechar o detalhe (novidades de outro computador chegaram com o modal aberto):
// a rolagem, o cliente escolhido no Estoque, o painel "Por cliente" aberto/fechado, o "Mostrar mais" da Home e os
// filtros da Pesquisa continuam como estavam; o foco volta para a linha. 2 apps REAIS na mesma conta.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa4-lista.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa4l' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));
const novo = (pc, cliente, ref, dias = 0) => pc.w.evaluate(([c, r, d]) => window.cc.cortes.criar({ cliente: c, referencia: r, total_pecas: 2, valor_peca_centavos: 100, data_entrada: new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10) }), [cliente, ref, dias]);
const rolagem = (w) => w.evaluate(() => document.querySelector('.rolagem').scrollTop);
const foco = (w) => w.evaluate(() => (document.activeElement.dataset && document.activeElement.dataset.chave) || document.activeElement.tagName);

(async () => {
  const amb = L.criarAmbiente('qa4-lista');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A', { largura: 1280, altura: 720 });
    await L.registrarUI(A, 'Lista QA4', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Ana');
    const B = await L.abrir(amb, 'B');
    await L.entrarUI(B, U, SENHA);
    await L.escolherPerfil(B, 'Bia');
    const a = A.w;
    for (let i = 1; i <= 40; i++) await novo(A, i % 2 ? 'Cliente Par' : 'Cliente Ímpar', 'L-' + String(i).padStart(2, '0'), i);
    await syncAgora(A); await syncAgora(B);

    // ---------- Estoque: cliente escolhido, painel fechado, rolado até o fim ----------
    await a.click('.aba[data-aba=estoque]');
    await a.click('.porcli-linha:has-text("Cliente Par")');
    await a.waitForSelector('.filtro-ativo:not([hidden])');
    await a.click('.porcli-topo'); // fecha o painel
    await a.evaluate(() => { const r = document.querySelector('.rolagem'); r.scrollTop = r.scrollHeight; });
    await L.esperar(200);
    const ultima = a.locator('.tab-estoque .tabela-linha').last();
    const chaveUlt = await ultima.getAttribute('data-chave');
    await ultima.click();
    await a.waitForSelector('.modal');
    const r0 = await rolagem(a);
    await novo(B, 'Cliente Par', 'L-NOVO-B'); await syncAgora(B); await syncAgora(A); await L.esperar(500);
    await a.keyboard.press('Escape');
    await L.esperar(700);
    const est = await a.evaluate(() => ({
      filtro: !document.querySelector('.filtro-ativo').hidden, titulo: document.querySelector('.tab-estoque').closest('.cartao').querySelector('h2').textContent,
      painel: !document.querySelector('.porcli-corpo').hidden, linhas: document.querySelectorAll('.tab-estoque .tabela-linha').length,
      novo: !!document.querySelector('.tab-estoque .tabela-linha[title]') && [...document.querySelectorAll('.tab-estoque .tabela-linha')].some((l) => /L-NOVO-B/.test(l.textContent)),
    }));
    const r1 = await rolagem(a);
    if (est.filtro && /Cliente Par/.test(est.titulo) && !est.painel && est.novo && est.linhas === 21) R.ok('Estoque: filtro do cliente, painel fechado e corte novo de B depois de fechar o detalhe');
    else R.bug('Estoque depois de fechar o detalhe: ' + JSON.stringify(est));
    if (Math.abs(r1 - r0) < 80) R.ok(`Estoque: rolagem mantida (${r0} → ${r1})`); else R.bug(`Estoque: rolagem pulou ${r0} → ${r1}`);
    const f1 = await foco(a);
    if (f1 === chaveUlt) R.ok('Estoque: foco na mesma linha'); else R.bug(`Estoque: foco em ${f1} (esperado ${chaveUlt})`);

    // ---------- Home: "Mostrar mais" aberto, rolado ----------
    await a.click('.aba[data-aba=home]');
    await a.waitForSelector('.mov-linha');
    await a.click('.mais-btn:not(.menos-btn)');
    await L.esperar(500);
    const nAntes = await a.$$eval('.mov-linha', (l) => l.length);
    await a.evaluate(() => { const r = document.querySelector('.rolagem'); r.scrollTop = r.scrollHeight - 1200; });
    await L.esperar(200);
    const alvo = a.locator('.mov-linha').nth(nAntes - 3);
    const chaveH = await alvo.getAttribute('data-chave');
    await alvo.click();
    await a.waitForSelector('.modal');
    const h0 = await rolagem(a);
    await novo(B, 'Cliente Par', 'L-NOVO-B2'); await syncAgora(B); await syncAgora(A); await L.esperar(500);
    await a.keyboard.press('Escape');
    await L.esperar(700);
    const nDepois = await a.$$eval('.mov-linha', (l) => l.length);
    const h1 = await rolagem(a);
    if (nDepois >= nAntes) R.ok(`Home: "Mostrar mais" mantido (${nAntes} → ${nDepois} linhas)`); else R.bug(`Home: lista encolheu ${nAntes} → ${nDepois} depois de fechar o detalhe`);
    if (Math.abs(h1 - h0) < 80) R.ok(`Home: rolagem mantida (${h0} → ${h1})`); else R.bug(`Home: rolagem pulou ${h0} → ${h1}`);
    const f2 = await foco(a);
    if (f2 === chaveH) R.ok('Home: foco na mesma linha'); else R.bug(`Home: foco em ${f2} (esperado ${chaveH})`);

    // ---------- Pesquisa: filtro "Em estoque" + texto ----------
    await a.click('.aba[data-aba=pesquisa]');
    await a.fill('.busca-cartao [name=cliente]', 'impar');
    await a.click('.seg-btn[data-v=estoque]');
    await L.esperar(600);
    const pAntes = await a.$$eval('.tab-pesquisa .tabela-linha', (l) => l.length);
    await a.click('.tab-pesquisa .tabela-linha >> nth=3');
    await a.waitForSelector('.modal');
    await novo(B, 'Cliente Ímpar', 'L-NOVO-B3'); await syncAgora(B); await syncAgora(A); await L.esperar(500);
    await a.keyboard.press('Escape');
    await L.esperar(700);
    const pes = await a.evaluate(() => ({ txt: document.querySelector('.busca-cartao [name=cliente]').value, seg: document.querySelector('.seg-btn.ativo').dataset.v, n: document.querySelectorAll('.tab-pesquisa .tabela-linha').length }));
    if (pes.txt === 'impar' && pes.seg === 'estoque' && pes.n === pAntes + 1) R.ok('Pesquisa: texto e filtro mantidos, corte novo de B aparece');
    else R.bug(`Pesquisa depois de fechar o detalhe: ${JSON.stringify(pes)} (antes ${pAntes})`);

    // ---------- perfil renomeado em B com o detalhe aberto em A ----------
    await a.click('.aba[data-aba=home]');
    await a.click('.mov-linha >> nth=0');
    await a.waitForSelector('.modal');
    const idAna = (await a.evaluate(() => window.cc.perfis.listar())).find((p) => p.nome === 'Ana').id;
    await B.w.evaluate((id) => window.cc.perfis.renomear(id, 'Ana Paula'), idAna);
    await syncAgora(A); await L.esperar(600);
    const barra = await a.textContent('.barra-perfil-nome');
    const aberto = await a.$('.modal');
    if (barra === 'Ana Paula' && aberto) R.ok('perfil renomeado com o detalhe aberto: barra atualiza e o detalhe continua aberto'); else R.bug(`perfil renomeado com modal: barra "${barra}", modal ${!!aberto}`);
    await a.keyboard.press('Escape'); await L.esperar(300);
    const ola = await a.textContent('.pagina-topo h1');
    if (/Ana/.test(ola)) R.ok('Home: "' + ola + '"'); else R.bug('Home: ' + ola);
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
