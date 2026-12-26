'use strict';
// Tela inicial com várias contas: "+" (entrar em outra / criar nova), teclado (Tab/Enter/Esc) e
// "Gerenciar contas" (remover deste computador pede a senha).
const L = require('./qa-fluxo-lib');
const assert = require('node:assert');

const USU = process.env.QA_USU;
const ok = (t) => console.log('OK  ' + t);

(async () => {
  const { app, w } = await L.abrir('jornada-' + USU);
  try {
    await w.waitForSelector('.perfil-mais');
    // "+" → modal com as 2 opções; Esc fecha
    await w.click('.perfil-mais');
    await w.waitForSelector('.modal .opcao:has-text("Entrar em outra conta")');
    await w.keyboard.press('Escape'); await w.waitForTimeout(300);
    assert.strictEqual(await w.$$eval('.modal-fundo', (l) => l.length), 0);
    await w.click('.perfil-mais');
    await w.click('.modal .opcao:has-text("Criar conta nova")');
    await w.waitForSelector('form.form-auth [name=senha2]');
    await w.click('button:has-text("Voltar às contas")');
    await w.click('.perfil-mais');
    await w.click('.modal .opcao:has-text("Entrar em outra conta")');
    await w.fill('[name=usuario]', 'mickael2254'); await w.fill('[name=senha]', 'mickael2254');
    await w.keyboard.press('Enter');
    await L.esperarFase(w, 'perfis');
    await w.click('button:has-text("Sair da conta")');
    await L.esperarFase(w, 'inicial');
    await w.waitForSelector('.perfil-circulo[data-usuario="mickael2254"]');
    assert.strictEqual(await w.$$eval('.perfis-lista .perfil-circulo:not(.perfil-mais)', (l) => l.length), 2);
    await L.foto(w, 'i01-duas-contas');
    ok('"+" → criar/entrar; entrar em outra conta; volta com 2 círculos');

    // teclado: Tab até o círculo e Enter abre a senha; Esc fecha
    await w.focus(`.perfil-circulo[data-usuario="${USU}"]`);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal-login');
    const foco = await w.evaluate(() => document.activeElement && document.activeElement.name);
    assert.strictEqual(foco, 'senha', 'foco vai para a senha');
    await w.keyboard.press('Escape'); await w.waitForTimeout(300);
    assert.strictEqual(await w.$$eval('.modal-fundo', (l) => l.length), 0);
    ok('teclado: Enter no círculo abre a senha (com foco), Esc fecha');

    // Gerenciar contas → remover admin: senha errada → erro; certa → some
    await w.click('button:has-text("Gerenciar contas")');
    await w.click('.gerenciar-item:has-text("@mickael2254") button:has-text("Remover")');
    await w.fill('.modal [name=senha]', 'errada');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal .msg-erro:not([hidden])');
    console.log('   remover com senha errada →', await w.textContent('.modal .msg-erro'));
    await w.fill('.modal [name=senha]', 'mickael2254');
    await w.keyboard.press('Enter');
    await L.esperarToast(w, 'removida');
    await w.keyboard.press('Escape'); await w.waitForTimeout(600);
    assert.strictEqual(await w.$$eval('.perfil-circulo[data-usuario="mickael2254"]', (l) => l.length), 0);
    await L.foto(w, 'i02-depois-remover');
    ok('gerenciar contas: remover pede senha (errada recusada), certa remove; lista atualiza');
    console.log('ERROS DE CONSOLE:', w.erros);
    assert.deepStrictEqual(w.erros, []);
  } catch (e) {
    await L.foto(w, 'i99-falha').catch(() => {});
    console.error('FALHOU:', e);
    console.log('ERROS DE CONSOLE:', w.erros);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
})();
