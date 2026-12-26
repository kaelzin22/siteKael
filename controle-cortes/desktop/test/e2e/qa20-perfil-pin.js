'use strict';
// QA20 — perfil com PIN no app REAL: Configurações → Perfis → Renomear/Excluir um perfil com PIN pedem o PIN atual ou a
// senha da conta (sem isso, excluir e criar de novo sem PIN — ou renomear — furava o PIN). Perfil sem PIN: como antes.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa20-perfil-pin.js
const L = require('./qa2-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa20p' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const erroModal = (w) => w.evaluate(() => { const e = document.querySelector('.modal .msg-erro'); return e && !e.hidden ? e.textContent : ''; });

(async () => {
  const amb = L.criarAmbiente('qa20-perfil-pin');
  console.log('dir:', amb.dir);
  try {
    await L.iniciarNuvem(amb);
    const A = await L.abrir(amb, 'A', { largura: 1024, altura: 560 });
    const w = A.w;
    await L.vigiarToasts(A);
    await L.registrarUI(A, 'Padaria QA20', U, SENHA);
    await L.esperarFase(A, 'pagamento', 20000);
    await L.admin(amb, 'mais_um_mes', U);
    await L.esperarFase(A, 'perfis', 40000);
    await w.waitForSelector('form.primeiro-perfil');
    await w.fill('form.primeiro-perfil [name=nome]', 'Caixa');
    await w.click('form.primeiro-perfil button[type=submit]');
    await w.waitForSelector('.perfil-circulo:has-text("Caixa")');
    await w.click('.perfil-mais');
    await w.fill('.modal [name=nome]', 'Gerente');
    await w.click('.modal button:has-text("Criar PIN (opcional)")');
    await w.fill('.modal [name=pin_novo]', '246810');
    await w.fill('.modal [name=pin_novo2]', '246810');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-circulo:has-text("Gerente") .perfil-cadeado', { timeout: 10000 });
    await L.escolherPerfil(A, 'Caixa');
    await L.esperarFase(A, 'app', 15000);
    await L.irConfig(A, 'perfis');
    await w.waitForSelector('.perfil-linha:has-text("Gerente") button:has-text("Excluir")');

    // Excluir o perfil com PIN: pede a prova; vazio e PIN errado avisam; nada é excluído.
    await w.click('.perfil-linha:has-text("Gerente") button:has-text("Excluir")');
    await w.waitForSelector('.modal [name=pin_atual]');
    conferir(await w.evaluate(() => document.activeElement && document.activeElement.name === 'pin_atual'), 'excluir com PIN: foco no PIN atual', 'excluir com PIN: foco fora do PIN');
    await w.keyboard.press('Enter');
    conferir(/6 números do PIN atual/.test(await erroModal(w)), 'excluir com PIN: sem prova avisa', 'excluir com PIN sem prova: ' + await erroModal(w));
    await w.fill('.modal [name=pin_atual]', '000000');
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => /PIN atual está incorreto/.test(document.querySelector('.modal .msg-erro').textContent), null, { timeout: 8000 });
    R.ok('excluir com PIN: PIN errado avisa (conta na trava)');
    await w.keyboard.press('Escape');
    await w.waitForSelector('.modal', { state: 'detached' });
    conferir(!!(await w.$('.perfil-linha:has-text("Gerente")')), 'excluir com PIN: cancelado, o perfil continua', 'perfil excluído sem prova');

    // Renomear o perfil com PIN: o mesmo modal do nome pede a prova; com a senha da conta renomeia.
    await w.click('.perfil-linha:has-text("Gerente") button:has-text("Renomear")');
    await w.waitForSelector('.modal [name=nome]');
    await w.fill('.modal [name=nome]', 'Caixa 2');
    await w.keyboard.press('Enter');
    conferir(/6 números do PIN atual/.test(await erroModal(w)), 'renomear com PIN: sem prova avisa', 'renomear com PIN sem prova: ' + await erroModal(w));
    await w.click('.modal button:has-text("Usar a senha da conta")');
    await w.fill('.modal [name=senha]', 'errada!!');
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => /senha da conta está incorreta/.test(document.querySelector('.modal .msg-erro').textContent), null, { timeout: 8000 });
    R.ok('renomear com PIN: senha errada avisa');
    await w.fill('.modal [name=senha]', SENHA);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Caixa 2")', { timeout: 10000 });
    R.ok('renomear com PIN: com a senha da conta renomeia');

    // Excluir com o PIN atual certo.
    await w.click('.perfil-linha:has-text("Caixa 2") button:has-text("Excluir")');
    await w.fill('.modal [name=pin_atual]', '246810');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Caixa 2")', { state: 'detached', timeout: 10000 });
    R.ok('excluir com PIN: com o PIN atual exclui');

    // Perfil sem PIN: renomear como antes (sem prova).
    await w.click('.perfil-linha:has-text("Caixa") button:has-text("Renomear")');
    conferir(!(await w.$('.modal [name=pin_atual]')), 'renomear sem PIN: não pede prova', 'renomear sem PIN pediu prova');
    await w.fill('.modal [name=nome]', 'Caixa Central');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Caixa Central")', { timeout: 10000 });
    R.ok('renomear sem PIN: renomeia');
    const lateral = await w.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    conferir(!lateral, '1024×560: sem rolagem lateral', '1024×560: rolagem lateral');
    const erros = A.erros.filter((x) => !/Autofill|DevTools|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED|net::/.test(x));
    conferir(!erros.length, 'A: sem erros no console', 'A: erros no console: ' + erros.slice(0, 4).join(' | '));
  } catch (e) {
    R.bug('EXCEÇÃO: ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'erro-' + pc.nome);
  } finally {
    await L.encerrarTudo(amb);
  }
  const bugs = R.linhas.filter((l) => l.startsWith('BUG')).length;
  console.log(`\n${bugs} BUG(s)`);
  process.exit(bugs ? 1 : 0);
})();
