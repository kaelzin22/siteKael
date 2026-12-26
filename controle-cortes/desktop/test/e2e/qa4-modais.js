'use strict';
// QA4 — modais no app REAL: confirmação dentro do detalhe (Esc, Tab, foco de volta), abrir/fechar rápido,
// troca de tela com modal aberto (venceu → pagamento, espera dos 3 computadores, sessão encerrada, Ctrl+número),
// Esc com o calendário nativo aberto, foco quando a linha que abriu o modal foi redesenhada.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa4-modais.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa4d' + Date.now().toString(36).slice(-5);
let SENHA = 'senha123';
const hojeBR = (desloc = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + desloc * 86400_000));
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));

async function semModal(w, onde) {
  await L.esperar(350);
  const r = await w.evaluate(() => ({
    fundos: document.querySelectorAll('.modal-fundo').length,
    aberto: window.UI.temModalAberto(),
    foco: document.activeElement ? (document.activeElement === document.body ? 'body' : document.activeElement.tagName + '.' + document.activeElement.className) : 'nada',
    focoNaTela: !document.activeElement || document.activeElement === document.body || document.getElementById('raiz').contains(document.activeElement),
  }));
  if (!r.fundos && !r.aberto && r.focoNaTela) R.ok(`${onde}: nenhum modal sobrou (foco: ${r.foco})`);
  else R.bug(`${onde}: modal sobrou na tela nova: ${JSON.stringify(r)}`);
  // Tab não pode ficar preso (nem ir para um modal que sumiu).
  await w.keyboard.press('Tab'); await w.keyboard.press('Tab');
  const depois = await w.evaluate(() => document.getElementById('raiz').contains(document.activeElement));
  if (!depois) R.bug(`${onde}: Tab não anda pela tela nova`);
}

(async () => {
  const amb = L.criarAmbiente('qa4-modais');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Modais QA4', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API-p1' });
    const p1 = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, p1);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, p1);
    const W = await L.abrir(amb, 'W', { largura: 1366, altura: 768 });
    const w = W.w;
    await L.entrarUI(W, U, SENHA);
    await L.escolherPerfil(W, 'Ana');
    for (let i = 1; i <= 12; i++) await w.evaluate((n) => window.cc.cortes.criar({ cliente: 'Cli ' + (n % 3), referencia: 'MD-' + n, total_pecas: n, valor_peca_centavos: 150, data_entrada: new Date().toISOString().slice(0, 10) }), i);
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.tab-estoque .tabela-linha:has-text("MD-5")');

    // ---------- confirmação dentro do detalhe ----------
    await w.click('.tab-estoque .tabela-linha:has-text("MD-5")');
    await w.click('.modal button:has-text("Excluir")');
    await w.waitForSelector('.modal-perigo');
    await w.keyboard.press('Escape');
    await L.esperar(250);
    const n1 = await w.$$eval('.modal-fundo', (l) => l.length);
    const foco1 = await w.evaluate(() => document.activeElement.textContent.trim());
    if (n1 === 1 && foco1 === 'Excluir') R.ok('Esc fecha só a confirmação; foco volta ao "Excluir" do detalhe');
    else R.bug(`Esc na confirmação: ${n1} modais, foco em "${foco1}"`);
    let fora = 0;
    for (let i = 0; i < 14; i++) { await w.keyboard.press(i % 3 ? 'Tab' : 'Shift+Tab'); if (!(await w.evaluate(() => !!document.activeElement.closest('.modal')))) fora++; }
    if (!fora) R.ok('Tab/Shift+Tab ficam dentro do detalhe'); else R.bug(`Tab saiu do detalhe ${fora}x`);
    await w.keyboard.press('Escape');
    await L.esperar(250);
    const foco2 = await w.evaluate(() => document.activeElement.className + '|' + (document.activeElement.textContent || '').slice(0, 30));
    if (/tabela-linha/.test(foco2) && /MD-5/.test(foco2)) R.ok('Esc no detalhe: foco volta à linha MD-5'); else R.bug('foco depois de fechar o detalhe: ' + foco2);

    // ---------- abrir/fechar rápido ----------
    for (let i = 0; i < 15; i++) { await w.click('.tab-estoque .tabela-linha:has-text("MD-7")', { noWaitAfter: true }); await w.keyboard.press('Escape'); }
    await L.esperar(400);
    const rap = await w.evaluate(() => ({ f: document.querySelectorAll('.modal-fundo').length, a: window.UI.temModalAberto() }));
    if (!rap.f && !rap.a) R.ok('abrir/fechar 15x rápido: nada sobra'); else R.bug('abrir/fechar rápido: sobrou ' + JSON.stringify(rap));
    await w.dblclick('.tab-estoque .tabela-linha:has-text("MD-7")');
    await L.esperar(300);
    const dbl = await w.$$eval('.modal-fundo', (l) => l.length);
    if (dbl === 1) R.ok('duplo clique na linha abre 1 detalhe'); else R.bug('duplo clique abre ' + dbl + ' detalhes');
    // Enter duas vezes rápido na linha (foco já na linha)
    await w.keyboard.press('Escape'); await L.esperar(250);
    await w.keyboard.press('Enter'); await w.keyboard.press('Enter');
    await L.esperar(400);
    const ent2 = await w.evaluate(() => ({ f: document.querySelectorAll('.modal-fundo').length, est: document.querySelectorAll('.tab-estoque .tabela-linha').length }));
    if (ent2.f <= 1 && ent2.est === 12) R.ok('Enter 2x na linha: no máximo 1 modal e nada baixado'); else R.bug('Enter 2x na linha: ' + JSON.stringify(ent2));
    await w.keyboard.press('Escape'); await L.esperar(250);

    // ---------- Esc com o calendário nativo aberto (data de entrada no editar; a baixa não tem data) ----------
    await w.click('.tab-estoque .tabela-linha:has-text("MD-8")');
    await w.click('.modal button:has-text("Editar")');
    await w.click('.modal .form-corte-editar .data-iso').catch((e) => R.info('clicar no calendário: ' + e.message.split('\n')[0]));
    await L.esperar(400);
    await w.keyboard.press('Escape');
    await L.esperar(300);
    R.info('Esc com o calendário aberto: modais abertos = ' + await w.$$eval('.modal-fundo', (l) => l.length) + ' (1 = Esc fechou só o calendário)');
    await w.evaluate(() => window.UI.fecharTodosModais());
    await L.esperar(250);

    // ---------- Ctrl+2 com modal aberto ----------
    await w.click('.tab-estoque .tabela-linha:has-text("MD-9")');
    await w.click('.modal button:has-text("Editar")');
    await w.keyboard.press('Control+2');
    await L.esperar(300);
    const ab = await w.evaluate(() => window.UI.app.estado.aba);
    if (ab === 'pesquisa') await semModal(w, 'Ctrl+2 com a edição aberta'); else R.bug('Ctrl+2 com modal: aba ' + ab);

    // ---------- foco depois de editar (lista redesenhada com o modal aberto) ----------
    await w.waitForSelector('.tab-pesquisa .tabela-linha:has-text("MD-9")');
    await w.click('.tab-pesquisa .tabela-linha:has-text("MD-9")');
    await w.click('.modal button:has-text("Editar")');
    await w.fill('.modal [name=observacao]', 'obs nova');
    await w.click('.modal button:has-text("Salvar alterações")');
    await w.waitForSelector('.modal h2:has-text("Editar produto")', { state: 'detached' });
    await L.esperar(400);
    await w.click('.modal button:has-text("Fechar")');
    await L.esperar(300);
    const foco3 = await w.evaluate(() => document.activeElement.className + '|' + (document.activeElement.textContent || '').slice(0, 40));
    if (/tabela-linha/.test(foco3) && /MD-9/.test(foco3)) R.ok('depois de salvar a edição e fechar: foco na linha MD-9'); else R.bug('foco depois de editar e fechar: ' + foco3);
    // Salvar sem mudar nada
    await w.click('.tab-pesquisa .tabela-linha:has-text("MD-9")');
    await w.click('.modal button:has-text("Editar")');
    await w.click('.modal button:has-text("Salvar alterações")');
    await w.waitForSelector('.toast:has-text("Nada foi alterado")', { timeout: 3000 }).then(() => R.ok('salvar sem mudar nada: aviso e volta ao detalhe'), () => R.info('salvar sem mudar nada: sem aviso'));
    await w.keyboard.press('Escape'); await L.esperar(250);

    // ---------- venceu com a confirmação aberta dentro do detalhe ----------
    await w.click('.aba[data-aba=estoque]');
    await w.click('.tab-estoque .tabela-linha:has-text("MD-3")');
    await w.click('.modal button:has-text("Excluir")');
    await w.waitForSelector('.modal-perigo');
    await L.admin(amb, 'definir_vencimento', U, { pago_ate: hojeBR(-1) });
    await syncAgora(W);
    await L.esperarFase(W, 'pagamento', 20000).then(() => R.ok('venceu com confirmação aberta → pagamento'), async () => R.bug('venceu com modal: fase ' + await L.fase(W)));
    await semModal(w, 'venceu → pagamento');
    // o corte não foi excluído (a confirmação fechou como "Cancelar")
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(W, 'app', 20000);
    await semModal(w, 'pagou → volta ao app');
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.tab-estoque .tabela-linha:has-text("MD-3")', { timeout: 5000 }).then(() => R.ok('MD-3 continua (confirmação fechada pela troca de tela = cancelar)'), () => R.bug('MD-3 sumiu depois da troca de tela com a confirmação aberta'));

    // ---------- tela de espera com modal aberto (código LIMITE_EM_USO vindo de uma ação) ----------
    await w.click('.tab-estoque .tabela-linha:has-text("MD-4")');
    await w.click('.modal button:has-text("Editar")');
    await w.evaluate(() => window.UI.app.tratarErro({ codigo: 'LIMITE_EM_USO', message: 'x' }));
    await L.esperarFase(W, 'limite', 5000).then(() => R.ok('LIMITE_EM_USO com edição aberta → espera'), async () => R.bug('LIMITE_EM_USO: fase ' + await L.fase(W)));
    await semModal(w, 'espera dos 3 computadores');
    await w.click('button:has-text("Tentar agora")');
    await L.esperarFase(W, 'app', 15000).then(() => R.ok('espera → "Tentar agora" com vaga volta ao app'), async () => R.bug('espera não liberou: ' + await L.fase(W)));

    // ---------- sessão encerrada (senha trocada em outro computador) com modal aberto ----------
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=perfis]');
    await w.click('button:has-text("Criar perfil")');
    await w.waitForSelector('.modal [name=nome]');
    const ts = await L.api(amb, 'POST', '/v1/conta/senha', { atual: SENHA, nova: 'senha456' }, p1);
    if (ts.status !== 200) R.info('trocar senha pela API: ' + JSON.stringify(ts));
    SENHA = 'senha456';
    await syncAgora(W);
    await L.esperarFase(W, 'inicial', 20000).then(() => R.ok('sessão encerrada com modal aberto → tela inicial'), async () => R.bug('sessão encerrada: fase ' + await L.fase(W)));
    await w.waitForSelector('.perfil-circulo, .opcao', { timeout: 5000 }).catch(() => {});
    await semModal(w, 'sessão encerrada → inicial');
    await L.foto(amb, W, 'fim');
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
