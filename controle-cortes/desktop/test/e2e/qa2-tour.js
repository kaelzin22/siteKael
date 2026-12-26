'use strict';
// QA2 — passeio por todas as telas (cliente e super admin) colhendo erros de console/página/processo main.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa2-tour.js
const L = require('./qa2-lib');

const R = L.relatorio();
const USU = 'qa2tr' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';

(async () => {
  const amb = L.criarAmbiente('tour');
  await L.iniciarNuvem(amb);
  let A, M;
  try {
    A = await L.abrir(amb, 'A', { largura: 1024, altura: 640 }); // tamanho mínimo da janela
    await L.registrarUI(A, 'Tour QA2 com um nome de conta bem comprido para ver o layout', USU, SENHA);
    await L.esperarFase(A, 'pagamento');
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Maria Aparecida da Silva Santos');
    for (let i = 0; i < 12; i++) {
      await A.w.evaluate((n) => window.cc.cortes.criar({ cliente: 'Cliente ' + (n % 4), referencia: 'R-' + n, total_pecas: 10 + n, valor_peca_centavos: 150, data_entrada: new Date().toISOString().slice(0, 10) }), i);
    }
    const cs = await A.w.evaluate(() => window.cc.cortes.pesquisar({}));
    for (const c of cs.slice(0, 4)) await A.w.evaluate((id) => window.cc.cortes.darBaixa(id), c.id);
    await A.w.evaluate(() => window.UI.app.irPara('home'));
    await L.esperar(800); await L.foto(amb, A, 't-home');
    await A.w.click('.mais-btn:not(.menos-btn)').catch(() => {});
    for (const aba of ['pesquisa', 'estoque']) {
      await A.w.evaluate((x) => window.UI.app.irPara(x), aba); await L.esperar(800); await L.foto(amb, A, 't-' + aba);
    }
    await A.w.evaluate(() => window.UI.app.irPara('pesquisa'));
    await A.w.fill('.busca-linha input >> nth=0', 'Cliente 1'); await L.esperar(800);
    const nPes = await A.w.$$eval('.tabela-linha', (x) => x.length);
    if (nPes === 3) R.ok('Pesquisa "Cliente 1" → 3 cortes'); else R.bug('Pesquisa "Cliente 1" → ' + nPes + ' (esperado 3)');
    await A.w.evaluate(() => window.UI.app.irPara('estoque')); await L.esperar(600);
    await A.w.click('.porcli-topo').catch(() => {}); await L.esperar(400);
    await A.w.click('.cab-ordenar').catch(() => {}); await L.esperar(400);
    await A.w.evaluate(() => window.UI.app.irPara('configuracoes'));
    for (const s of ['conta', 'perfis', 'backup', 'computadores', 'assinatura']) {
      await A.w.click(`.config-item[data-secao=${s}]`); await L.esperar(900); await L.foto(amb, A, 't-config-' + s);
      const lay = await A.w.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
      if (lay) R.bug(`Configurações/${s} com rolagem horizontal em 1024x640`);
    }
    // menu do perfil, trocar perfil, pagamento adiantado e voltar
    await A.w.click('button:has-text("Pagar agora")'); await L.esperarFase(A, 'pagamento');
    await L.foto(amb, A, 't-pagar-agora');
    await A.w.click('button:has-text("Voltar ao sistema")'); await L.esperarFase(A, 'app');
    await A.w.click('.barra-perfil'); await A.w.click('.menu-item:has-text("Trocar perfil")'); await L.esperarFase(A, 'perfis');
    await A.w.click('.perfil-circulo >> nth=0'); await L.esperarFase(A, 'app');
    // atalhos Ctrl+1..3
    await A.w.keyboard.press('Control+2'); await L.esperar(300);
    if ((await A.w.evaluate(() => window.UI.app.estado.aba)) === 'pesquisa') R.ok('Ctrl+2 → Pesquisa'); else R.bug('Ctrl+2 não abriu Pesquisa');
    R.ok('passeio do cliente sem travar (1024x640)');

    // ---- super admin ----
    M = await L.abrir(amb, 'M');
    await L.entrarUI(M, 'mickael2254', 'mickael2254');
    await L.escolherPerfil(M, 'Administrador');
    await M.w.evaluate(() => window.UI.app.irPara('clientes'));
    await M.w.waitForSelector(`.tabela-corpo :text("${USU}")`, { timeout: 10000 });
    await L.foto(amb, M, 't-admin-clientes');
    const linha = M.w.locator('.tabela-corpo > *', { hasText: USU }).first();
    await linha.locator('button:has-text("+1 mês")').click();
    await M.w.waitForSelector('.modal [name=senha_admin]');
    await M.w.fill('.modal [name=senha_admin]', 'errada');
    await M.w.keyboard.press('Enter');
    await M.w.waitForSelector('.modal .msg-erro:not([hidden])', { timeout: 8000 }).then(() => R.ok('admin: senha errada recusada no "+1 mês"'), () => R.bug('admin: senha errada não mostrou erro'));
    await M.w.fill('.modal [name=senha_admin]', 'mickael2254');
    await M.w.keyboard.press('Enter');
    await M.w.waitForSelector('.toast', { timeout: 8000 });
    console.log('admin +1 mês →', await M.w.textContent('.toast >> nth=-1'));
    const est = await A.w.evaluate(() => window.cc.estadoLogin());
    console.log('pago_ate do cliente agora:', est.conta.pago_ate);
    await M.w.evaluate(() => window.UI.app.irPara('configuracoes'));
    for (const s of ['conta', 'perfis', 'backup', 'computadores', 'assinatura']) { await M.w.click(`.config-item[data-secao=${s}]`); await L.esperar(700); }
    R.ok('passeio do admin');
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'falha-' + pc.nome);
  } finally {
    const erros = amb.apps.flatMap((p) => p.erros);
    console.log('\nERROS DE CONSOLE/MAIN:\n' + (erros.join('\n') || '(nenhum)'));
    if (erros.length) R.bug(erros.length + ' erro(s) de console/main durante o passeio');
    console.log('NUVEM:', amb.log.join('\n') || '(nada)');
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
