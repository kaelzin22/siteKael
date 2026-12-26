'use strict';
// QA3 — teclado e foco no app REAL: foco inicial dentro de cada modal, Tab não sai do modal (não chega aos botões
// por trás), Esc fecha só o de cima, foco volta para quem abriu, Enter duas vezes numa linha não dá baixa, aviso
// "Limite de 5 computadores" com Enter não reenvia o login, Esc no autocompletar fecha só a lista.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa3-teclado.js
const crypto = require('node:crypto');
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'qa3k' + suf, CHEIA = 'qa3f' + suf;
const SENHA = 'senha123';

// Onde está o foco: 'modal' (dentro do modal de cima), 'fundo' (fora de qualquer modal), 'body'.
const ondeFoco = (w) => w.evaluate(() => {
  const a = document.activeElement;
  const ms = [...document.querySelectorAll('.modal-fundo')];
  if (!a || a === document.body) return 'body';
  if (ms.length && ms[ms.length - 1].contains(a)) return 'modal';
  return 'fundo:' + (a.className || a.tagName) + ':' + (a.textContent || '').trim().slice(0, 30);
});
const nModais = (w) => w.$$eval('.modal-fundo', (l) => l.length);

(async () => {
  const amb = L.criarAmbiente('qa3-teclado');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    // conta já com 5 computadores (API)
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Cheia', usuario: CHEIA, senha: SENHA, device_id: crypto.randomUUID(), device_nome: 'c1' });
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, reg.corpo.access_token);
    for (let i = 2; i <= 5; i++) await L.entrarApi(amb, CHEIA, SENHA, 'c' + i);

    const A = await L.abrir(amb, 'A');
    const w = A.w;
    // ---------- aviso "Limite de 5 computadores" pelo formulário Entrar ----------
    await w.click('.opcao:has-text("Entrar")');
    await w.fill('[name=usuario]', CHEIA);
    await w.fill('[name=senha]', SENHA);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal:has-text("Limite de 5 computadores")', { timeout: 10000 });
    await L.esperar(300);
    let f = await ondeFoco(w);
    if (f === 'modal') R.ok('aviso de 5 computadores: foco dentro do modal'); else R.bug('aviso de 5 computadores: foco em ' + f);
    await w.keyboard.press('Enter');
    await L.esperar(1500);
    const n = await nModais(w);
    if (n === 0) R.ok('Enter no aviso fecha (não reenvia o login)'); else R.bug(`Enter no aviso de 5 computadores: ${n} modal(is) abertos (o Enter reenviou o formulário de login por trás)`);
    await w.keyboard.press('Escape'); await w.keyboard.press('Escape');
    await L.esperar(300);

    // ---------- conta normal ----------
    await w.click('.link-voltar');
    await L.registrarUI(A, 'Teclado QA3', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Ana');
    await w.evaluate(async () => {
      for (const r of ['K-1', 'K-2']) await window.cc.cortes.criar({ cliente: 'Hotel Teclado', referencia: r, total_pecas: 10, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) });
    });
    await w.evaluate(() => window.UI.app.irPara('home'));
    await w.waitForSelector('.mov-linha');
    await L.esperar(200);
    // Enter duas vezes numa linha
    await w.focus('.mov-linha >> nth=0');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal');
    await L.esperar(250);
    const focoDet = await w.evaluate(() => document.activeElement && document.activeElement.textContent.trim());
    await w.keyboard.press('Enter');
    await L.esperar(600);
    const semBaixa = (await w.evaluate(() => window.cc.cortes.pesquisar({ status: 'saiu' }))).length === 0;
    if (focoDet === 'Fechar' && semBaixa) R.ok('Enter duas vezes numa linha: abre e fecha (foco em "Fechar"), sem baixa'); else R.bug(`Enter duas vezes: foco "${focoDet}", baixa=${!semBaixa}`);
    f = await w.evaluate(() => document.activeElement && document.activeElement.classList.contains('mov-linha'));
    if (f) R.ok('fechou o detalhe: foco volta para a linha'); else R.bug('fechou o detalhe: o foco não volta para a linha (' + await ondeFoco(w) + ')');
    // Tab dentro do detalhe
    await w.click('.mov-linha >> nth=0');
    await w.waitForSelector('.modal');
    await L.esperar(250);
    const fora = [];
    for (let i = 0; i < 14; i++) { await w.keyboard.press('Tab'); const o = await ondeFoco(w); if (o !== 'modal') fora.push(o); }
    for (let i = 0; i < 4; i++) { await w.keyboard.press('Shift+Tab'); const o = await ondeFoco(w); if (o !== 'modal') fora.push(o); }
    if (!fora.length) R.ok('Tab/Shift+Tab ficam dentro do modal de detalhe'); else R.bug('Tab sai do modal de detalhe para: ' + [...new Set(fora)].join(' | '));
    // Excluir → confirmação → Esc fecha só a confirmação
    await w.click('.modal button:has-text("Excluir")');
    await w.waitForSelector('.modal:has-text("Excluir este produto?")');
    await L.esperar(250);
    await w.keyboard.press('Escape');
    await L.esperar(300);
    const nDep = await nModais(w);
    const focoVolta = await w.evaluate(() => document.activeElement && document.activeElement.textContent.trim());
    if (nDep === 1) R.ok('Esc na confirmação fecha só ela'); else R.bug('Esc na confirmação: ' + nDep + ' modais');
    if (focoVolta === 'Excluir') R.ok('foco volta para "Excluir"'); else R.bug('depois da confirmação o foco está em "' + focoVolta + '"');
    // Editar: Esc no autocompletar fecha só a lista
    await w.click('.modal button:has-text("Editar")');
    await w.waitForSelector('.modal [name=cliente]');
    await w.fill('.modal [name=cliente]', '');
    await w.type('.modal [name=cliente]', 'Hot');
    await w.waitForSelector('.modal .auto-lista:not([hidden])', { timeout: 3000 }).catch(() => {});
    const temLista = await w.$('.modal .auto-lista:not([hidden])');
    await w.keyboard.press('Escape');
    await L.esperar(250);
    if (temLista && (await nModais(w)) === 1 && !(await w.$('.modal .auto-lista:not([hidden])'))) R.ok('Esc no autocompletar fecha só a lista'); else R.bug(`Esc no autocompletar: lista=${!!temLista} modais=${await nModais(w)}`);
    // Enter num campo do editar salva
    await w.fill('.modal [name=cliente]', 'Hotel Teclado Novo');
    await w.press('.modal [name=total_pecas]', 'Enter');
    await w.waitForSelector('.toast:has-text("Alterações salvas")', { timeout: 6000 }).then(() => R.ok('Enter no editar salva'), () => R.bug('Enter no editar não salvou'));
    await w.keyboard.press('Escape');
    await L.esperar(300);
    if ((await nModais(w)) === 0) R.ok('Esc fecha o detalhe reaberto'); else R.bug('Esc: modais ' + await nModais(w));
    // Home: Enter na observação quebra linha (não registra); Enter na referência registra
    await w.fill('[name=cliente]', 'Hotel Enter');
    await w.fill('[name=referencia]', 'E-1');
    await w.fill('[name=total_pecas]', '3');
    await w.fill('[name=valor_peca]', '1,00');
    await w.focus('[name=observacao]');
    await w.keyboard.press('Enter');
    await L.esperar(500);
    let nE = (await w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'E-1' }))).length;
    if (nE === 0) R.ok('Enter na observação não registra'); else R.bug('Enter na observação registrou o corte');
    await w.press('[name=referencia]', 'Enter');
    await L.esperar(800);
    nE = (await w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'E-1' }))).length;
    if (nE === 1) R.ok('Enter na referência registra'); else R.bug('Enter na referência: ' + nE);
    // Perfis (config): modal de nome → foco no campo, Esc fecha, foco volta
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=perfis]');
    await w.click('button:has-text("Criar perfil")');
    await w.waitForSelector('.modal [name=nome]');
    await L.esperar(250);
    const fN = await w.evaluate(() => document.activeElement && document.activeElement.name);
    await w.keyboard.press('Escape');
    await L.esperar(300);
    const fV = await w.evaluate(() => document.activeElement && document.activeElement.textContent.trim());
    if (fN === 'nome') R.ok('modal de perfil: foco no nome'); else R.bug('modal de perfil: foco em ' + fN);
    if (fV === 'Criar perfil') R.ok('Esc: foco volta para "Criar perfil"'); else R.bug('Esc no modal de perfil: foco em "' + fV + '"');
    // Menu do perfil: Esc fecha
    await w.click('.barra-perfil');
    await w.keyboard.press('Escape');
    if (await w.$eval('.menu-perfil', (m) => m.hidden)) R.ok('Esc fecha o menu do perfil'); else R.bug('Esc não fecha o menu do perfil');
    // Tela inicial: "Outra conta" (modal sem campo) — foco dentro
    await w.click('.barra-perfil'); await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(A, 'inicial');
    await w.waitForSelector('.perfil-mais');
    await w.click('.perfil-mais');
    await w.waitForSelector('.modal .opcao');
    await L.esperar(250);
    f = await ondeFoco(w);
    if (f === 'modal') R.ok('"Outra conta": foco dentro do modal'); else R.bug('"Outra conta": foco em ' + f);
    await w.keyboard.press('Escape');
    // Gerenciar contas → remover → pedirSenha: foco na senha; Esc fecha só o de cima
    await w.click('button:has-text("Gerenciar contas")');
    await w.click('.gerenciar-item button:has-text("Remover deste computador") >> nth=0');
    await w.waitForSelector('.modal [type=password]');
    await L.esperar(250);
    const fS = await w.evaluate(() => document.activeElement && document.activeElement.type);
    await w.keyboard.press('Escape');
    await L.esperar(300);
    if (fS === 'password' && (await nModais(w)) === 1) R.ok('remover conta: foco na senha; Esc fecha só a senha'); else R.bug(`remover conta: foco ${fS}, modais ${await nModais(w)}`);
    f = await ondeFoco(w);
    if (f === 'modal') R.ok('foco volta para o modal "Contas deste computador"'); else R.bug('depois do Esc, foco em ' + f);
    await w.keyboard.press('Escape');
    // Círculo → senha → Esc → foco volta ao círculo
    await w.click(`.perfil-circulo[data-usuario="${U}"]`);
    await w.waitForSelector('.modal-login [name=senha]');
    await w.keyboard.press('Escape');
    await L.esperar(300);
    const fC = await w.evaluate(() => document.activeElement && document.activeElement.dataset && document.activeElement.dataset.usuario);
    if (fC === U) R.ok('Esc na senha da conta: foco volta ao círculo'); else R.info('Esc na senha da conta: foco em ' + fC);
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
