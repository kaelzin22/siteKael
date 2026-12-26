'use strict';
// QA19 — PIN do perfil, e-mail da conta e conta antiga sem e-mail no app REAL:
// criar perfil com PIN; o círculo pede o PIN (cadeado; Enter/6º número envia; Esc volta o foco ao círculo); 5 PINs
// errados → "Perfil travado até hh:mm" (conferido na nuvem); "Esqueci meu PIN" (código no e-mail) destrava; criar/
// trocar/remover PIN em Configurações → Perfis (PIN atual ou senha da conta); PIN sem internet; trocar o e-mail
// (código no e-mail NOVO, aviso no antigo); conta antiga sem e-mail (informa o e-mail + código); 1024×560.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa19-pin.js
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const L = require('./qa2-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa19p' + Date.now().toString(36).slice(-5);
const U2 = 'qa19v' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const texto = (pc) => pc.w.evaluate(() => document.querySelector('#raiz').innerText.replace(/\s+/g, ' '));

(async () => {
  const amb = L.criarAmbiente('qa19-pin');
  console.log('dir:', amb.dir);
  try {
    await L.iniciarNuvem(amb);
    const A = await L.abrir(amb, 'A', { largura: 1024, altura: 560 });
    const w = A.w;
    await L.vigiarToasts(A);
    await L.registrarUI(A, 'Padaria QA19', U, SENHA);
    await L.esperarFase(A, 'pagamento', 20000);
    await L.admin(amb, 'mais_um_mes', U);
    await L.esperarFase(A, 'perfis', 40000);

    // ---------- 1) Primeiro perfil sem PIN; segundo com PIN (opcional) ----------
    await w.waitForSelector('form.primeiro-perfil');
    await w.fill('form.primeiro-perfil [name=nome]', 'Caixa');
    await w.click('form.primeiro-perfil button[type=submit]');
    await w.waitForSelector('.perfil-circulo:has-text("Caixa")');
    await w.click('.perfil-mais');
    await w.fill('.modal [name=nome]', 'Gerente');
    await w.click('.modal button:has-text("Criar PIN (opcional)")');
    await w.fill('.modal [name=pin_novo]', '123');
    await w.fill('.modal [name=pin_novo2]', '123');
    await w.keyboard.press('Enter');
    let e = await L.erroNaTela(A, '.modal');
    conferir(/6 números/.test(e), 'criar perfil: PIN curto avisa "6 números"', 'criar perfil: ' + e);
    await w.fill('.modal [name=pin_novo]', '246810');
    await w.fill('.modal [name=pin_novo2]', '246810');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-circulo:has-text("Gerente") .perfil-cadeado', { timeout: 10000 });
    conferir(!(await w.$('.perfil-circulo:has-text("Caixa") .perfil-cadeado')), 'criar perfil com PIN: cadeado só no "Gerente"', 'cadeado no perfil sem PIN');

    // ---------- 2) Círculo com PIN: teclado, Esc, PIN errado ×5 → travado ----------
    await w.focus('.perfil-circulo:has-text("Gerente")');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal-pin [name=pin]');
    const focoPin = await w.evaluate(() => document.activeElement && document.activeElement.name);
    conferir(focoPin === 'pin', 'PIN: Enter no círculo abre a janela com o foco no PIN', 'PIN: foco em ' + focoPin);
    await w.keyboard.press('Escape');
    await w.waitForSelector('.modal-pin', { state: 'detached' });
    const foco = await w.evaluate(() => document.activeElement && document.activeElement.textContent);
    conferir(/Gerente/.test(foco || ''), 'PIN: Esc fecha e o foco volta ao círculo', 'PIN: foco depois do Esc: ' + foco);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal-pin [name=pin]');
    let ultimo = '';
    for (let i = 1; i <= 5; i++) {
      await w.waitForSelector('.modal-pin [name=pin]:not([disabled])');
      await w.fill('.modal-pin [name=pin]', '00000' + i); // o 6º número envia
      await w.waitForFunction((n) => { const x = document.querySelector('.modal-pin .msg-erro'); return x && !x.hidden && x.textContent !== n; }, ultimo, { timeout: 10000 });
      ultimo = await w.textContent('.modal-pin .msg-erro');
      if (i === 1) conferir(/PIN incorreto\. Restam 4 tentativas\./.test(ultimo), 'PIN errado: "PIN incorreto. Restam 4 tentativas."', 'PIN errado: ' + ultimo);
    }
    const trav = await w.$eval('.modal-pin [name=pin]', (i) => i.disabled);
    conferir(/Perfil travado até \d\d:\d\d/.test(ultimo) && trav, '5 PINs errados: "Perfil travado até hh:mm" (campo trava)', '5 errados: ' + ultimo + ' disabled=' + trav);
    const fe = await w.evaluate(() => document.activeElement && document.activeElement.textContent);
    conferir(/Esqueci meu PIN/.test(fe || ''), 'travado: foco em "Esqueci meu PIN"', 'travado: foco em ' + fe);
    // o certo também não entra enquanto travado (fecha e abre de novo)
    await w.keyboard.press('Escape');
    await w.click('.perfil-circulo:has-text("Gerente")');
    await w.fill('.modal-pin [name=pin]', '246810');
    await w.waitForFunction(() => /travado/.test(document.querySelector('.modal-pin .msg-erro').textContent), null, { timeout: 10000 });
    R.ok('travado: nem o PIN certo entra (a nuvem confere)');

    // ---------- 3) Esqueci meu PIN ----------
    const t0 = Date.now() - 2000;
    await w.click('.modal-pin button:has-text("Esqueci meu PIN")');
    await w.waitForSelector('.modal [name=codigo]', { timeout: 10000 });
    const mEsq = await w.textContent('.modal:has([name=codigo])');
    conferir(/q\*\*\*@empresa\.teste/.test(mEsq), 'Esqueci meu PIN: código para o e-mail da empresa (escondido)', 'Esqueci PIN: ' + mEsq);
    await w.fill('.modal [name=codigo]', await L.ultimoCodigo(amb, L.emailDe(U), { depoisDe: t0 }));
    await w.fill('.modal [name=pin_novo]', '135799');
    await w.fill('.modal [name=pin_novo2]', '135799');
    await w.keyboard.press('Enter');
    await L.esperarFase(A, 'app', 15000);
    R.ok('Esqueci meu PIN: código + PIN novo → destrava e entra no perfil');

    // ---------- 4) Configurações → Perfis: criar / trocar / remover ----------
    await L.irConfig(A, 'perfis');
    await w.waitForSelector('.perfil-linha:has-text("Caixa") button:has-text("Criar PIN")');
    await w.click('.perfil-linha:has-text("Caixa") button:has-text("Criar PIN")');
    await w.fill('.modal [name=pin_novo]', '111222');
    await w.fill('.modal [name=pin_novo2]', '111222');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Caixa") button:has-text("Trocar PIN")', { timeout: 10000 });
    R.ok('Configurações → Perfis: Criar PIN (perfil sem PIN não pede prova)');
    await w.click('.perfil-linha:has-text("Caixa") button:has-text("Trocar PIN")');
    await w.fill('.modal [name=pin_atual]', '999999');
    await w.fill('.modal [name=pin_novo]', '333444');
    await w.fill('.modal [name=pin_novo2]', '333444');
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => /PIN atual está incorreto/.test(document.querySelector('.modal .msg-erro').textContent), null, { timeout: 8000 });
    await w.fill('.modal [name=pin_atual]', '111222');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal', { state: 'detached', timeout: 8000 });
    R.ok('Trocar PIN: PIN atual errado avisa; certo troca');
    await w.click('.perfil-linha:has-text("Caixa") button:has-text("Remover PIN")');
    await w.click('.modal button:has-text("Usar a senha da conta")');
    await w.fill('.modal [name=senha]', SENHA);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Caixa") button:has-text("Criar PIN")', { timeout: 10000 });
    R.ok('Remover PIN com a senha da conta');
    // o círculo da tela de perfis acompanha (sem cadeado no Caixa)
    await w.click('.barra-perfil');
    await w.click('.menu-perfil .menu-item:has-text("Trocar perfil")');
    await L.esperarFase(A, 'perfis');
    await w.waitForSelector('.perfil-circulo:has-text("Caixa")');
    conferir(!(await w.$('.perfil-circulo:has-text("Caixa") .perfil-cadeado')) && !!(await w.$('.perfil-circulo:has-text("Gerente") .perfil-cadeado')), 'perfis: cadeados acompanham as mudanças', 'perfis: cadeados errados');

    // ---------- 5) PIN sem internet ----------
    await L.pararNuvem(amb);
    await w.click('.perfil-circulo:has-text("Gerente")');
    await w.fill('.modal-pin [name=pin]', '135799');
    await w.waitForFunction(() => /Sem internet/.test(document.querySelector('.modal-pin .msg-erro').textContent), null, { timeout: 20000 });
    conferir(/Tentar de novo/.test(await w.textContent('.modal-pin .msg-erro')), 'PIN sem internet: aviso + "Tentar de novo"', 'PIN sem internet: sem botão');
    await L.iniciarNuvem(amb);
    await w.click('.modal-pin button:has-text("Tentar de novo")');
    await L.esperarFase(A, 'app', 20000);
    R.ok('PIN: "Tentar de novo" com a internet de volta entra');
    await w.click('.barra-perfil');
    await w.click('.menu-perfil .menu-item:has-text("Trocar perfil")');
    await L.esperarFase(A, 'perfis');
    await w.click('.perfil-circulo:has-text("Caixa")'); // sem PIN: entra direto
    await L.esperarFase(A, 'app', 10000);
    R.ok('perfil sem PIN entra direto');

    // ---------- 6) Trocar o e-mail (principal) ----------
    await L.irConfig(A, 'conta');
    await w.click('button:has-text("Trocar e-mail")');
    const NOVO = 'novo.' + U + '@empresa.teste';
    await w.fill('.modal [name=email]', NOVO);
    await w.fill('.modal [name=senha]', 'errada11');
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => /senha da conta está incorreta/.test(document.querySelector('.modal .msg-erro').textContent), null, { timeout: 8000 });
    await w.fill('.modal [name=senha]', SENHA);
    const t1 = Date.now() - 2000;
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal [name=codigo]', { timeout: 10000 });
    conferir(/n\*\*\*@empresa\.teste/.test(await w.textContent('.modal')), 'trocar e-mail: código para o e-mail NOVO', 'trocar e-mail: ' + await w.textContent('.modal'));
    await w.fill('.modal [name=codigo]', await L.ultimoCodigo(amb, NOVO, { depoisDe: t1 }));
    await w.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
    await w.waitForFunction(() => /n\*\*\*@empresa\.teste/.test(document.querySelector('.email-txt strong').textContent), null, { timeout: 10000 });
    R.ok('trocar e-mail: código certo → e-mail novo na tela');
    const antigo = await L.emails(amb, L.emailDe(U));
    conferir(antigo.some((x) => !/Código/.test(x.texto || '') && x.em && Date.parse(x.em) >= t1), 'trocar e-mail: o e-mail antigo recebe um aviso', 'trocar e-mail: sem aviso no antigo');

    // ---------- 7) Conta antiga sem e-mail ----------
    await L.api(amb, 'POST', '/v1/registrar', { nome: 'Antiga', usuario: U2, senha: SENHA, device_id: '22222222-2222-4222-8222-222222222222', device_nome: 'api' });
    const db = new DatabaseSync(path.join(amb.dataDir, 'nuvem.db'));
    db.prepare('UPDATE contas SET email = NULL, email_verificado_em = NULL WHERE usuario = ?').run(U2);
    db.close();
    await w.click('.barra-perfil');
    await w.click('.menu-perfil .menu-item:has-text("Sair da conta")');
    await L.esperarFase(A, 'inicial');
    await L.entrarUI(A, U2, SENHA, { aprovar: false });
    await w.waitForSelector('form.form-auth [name=email]', { timeout: 15000 });
    conferir(/Informe o e-mail da empresa/.test(await texto(A)), 'conta antiga sem e-mail: pede o e-mail da empresa', 'conta antiga: ' + (await texto(A)).slice(0, 300));
    const EM2 = L.emailDe(U2);
    const t2 = Date.now() - 2000;
    await w.fill('form.form-auth [name=email]', EM2);
    await w.keyboard.press('Enter');
    await w.waitForSelector('form.form-auth [name=codigo]', { timeout: 15000 });
    await w.fill('form.form-auth [name=codigo]', await L.ultimoCodigo(amb, EM2, { depoisDe: t2 }));
    await w.waitForFunction(() => window.UI.app.estado.fase !== 'inicial' || document.querySelector('.aguardando'), null, { timeout: 15000 });
    if (await w.$('.aguardando')) { await L.clicarLink(amb, await L.ultimoLink(amb, U2), 'permitir'); }
    await w.waitForFunction(() => window.UI.app.estado.fase !== 'inicial', null, { timeout: 20000 });
    R.ok('conta antiga sem e-mail: e-mail + código → a conta abre (fase ' + await L.fase(A) + ')');

    // ---------- 8) 1024×560 ----------
    const lado = await w.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    conferir(lado, '1024×560: sem rolagem lateral', '1024×560: rolagem lateral');

    for (const pc of amb.apps) {
      const erros = pc.erros.filter((x) => !/Autofill|DevTools|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED|net::/.test(x));
      if (erros.length) R.bug(`${pc.nome}: erros no console: ${erros.slice(0, 4).join(' | ')}`); else R.ok(`${pc.nome}: sem erros no console`);
    }
  } catch (err) {
    R.bug('ERRO NO SCRIPT: ' + String(err.stack || err).slice(0, 900));
    for (const pc of amb.apps) await L.foto(amb, pc, 'erro-' + pc.nome);
  } finally {
    await L.encerrarTudo(amb);
    const bugs = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n${bugs} BUG(s)`);
    process.exit(bugs ? 1 : 0);
  }
})();
