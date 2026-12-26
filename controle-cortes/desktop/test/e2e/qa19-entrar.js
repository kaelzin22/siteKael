'use strict';
// QA19 — entrar no app REAL (Electron + nuvem local com e-mails em arquivo): criar conta com o código do e-mail
// (código errado, "Reenviar código" com espera, duplo clique), "Manter conectado" ligado/desligado com o programa
// reiniciado, sem internet ao abrir (mensagem exata + "Tentar de novo"), "Sair da conta" (pergunta e desliga) x fechar
// o programa (continua conectado), Configurações → Conta → Desligar, esqueci minha senha (o outro computador sai),
// caminho só com teclado e 1024×560.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa19-entrar.js
const L = require('./qa2-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa19e' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const texto = (pc) => pc.w.evaluate(() => document.querySelector('#raiz').innerText.replace(/\s+/g, ' '));

(async () => {
  const amb = L.criarAmbiente('qa19-entrar');
  console.log('dir:', amb.dir);
  try {
    await L.iniciarNuvem(amb);
    let A = await L.abrir(amb, 'A', { largura: 1024, altura: 560 });
    const w = () => A.w;
    await L.vigiarToasts(A);

    // ---------- 1) Criar conta: e-mail obrigatório, código errado, reenviar com espera, código certo ----------
    await w().click('.opcao:has-text("Criar conta")');
    await w().fill('[name=nome]', 'Mercado QA19');
    await w().fill('[name=usuario]', U);
    await w().fill('[name=senha]', SENHA);
    await w().fill('[name=senha2]', SENHA);
    await w().click('button:has-text("Criar conta e continuar")');
    let e = await L.erroNaTela(A);
    conferir(/e-mail/i.test(e), 'cadastro: sem e-mail não continua (' + e + ')', 'cadastro sem e-mail: ' + e);
    await w().fill('[name=email]', L.emailDe(U));
    // duplo clique no botão: um cadastro só (um e-mail só)
    await w().dblclick('button:has-text("Criar conta e continuar")');
    await w().waitForSelector('form.form-auth [name=codigo]', { timeout: 15000 });
    await L.esperar(800);
    const enviados = (await L.emails(amb, L.emailDe(U))).length;
    conferir(enviados === 1, 'cadastro: duplo clique manda UM código', `cadastro: duplo clique mandou ${enviados} e-mails`);
    let t = await texto(A);
    conferir(/Confirme seu e-mail/.test(t) && /Enviamos um código de 6 números para q\*\*\*@empresa\.teste/.test(t) && /vale por mais 1[45] min/.test(t),
      'cadastro: "Confirme seu e-mail", e-mail escondido e prazo', 'cadastro: tela do código: ' + t.slice(0, 400));
    const reenv = await w().$eval('button:has-text("Reenviar código")', (b) => [b.disabled, b.textContent]);
    conferir(reenv[0] && /\(\d+ s\)/.test(reenv[1]), 'cadastro: "Reenviar código" com espera', 'cadastro: reenviar ' + JSON.stringify(reenv));
    const certo = await L.ultimoCodigo(amb, L.emailDe(U));
    const errado = certo === '000000' ? '111111' : '000000';
    await w().fill('form.form-auth [name=codigo]', errado); // o 6º número envia sozinho
    await w().waitForFunction(() => /Código incorreto/.test(document.body.innerText), null, { timeout: 8000 });
    e = await L.erroNaTela(A);
    conferir(/Código incorreto\. Restam \d tentativas?\./.test(e), 'cadastro: código errado → "Código incorreto. Restam N tentativas."', 'cadastro: código errado: ' + e);
    const limpo = await w().$eval('form.form-auth [name=codigo]', (i) => i.value === '' && document.activeElement === i);
    conferir(limpo, 'cadastro: campo do código limpo e com o foco', 'cadastro: campo depois do erro');
    // código certo só pelo teclado: digita e Enter repetido não manda duas vezes
    await w().keyboard.type(certo);
    await w().keyboard.press('Enter');
    await L.esperarFase(A, 'pagamento', 15000);
    conferir((await L.lerToasts(A)).some((x) => /Conta criada/.test(x)), 'cadastro: código certo → conta criada (assinatura)', 'cadastro: sem aviso de conta criada');
    // libera a assinatura pelo admin e entra no app
    await L.admin(amb, 'mais_um_mes', U);
    await L.esperarFase(A, 'perfis', 30000).catch(async () => { await w().click('button:has-text("Já paguei")').catch(() => {}); await L.esperarFase(A, 'perfis', 20000); });
    await L.escolherPerfil(A, 'Dono');
    R.ok('cadastro: assinatura liberada → perfil → app');

    // ---------- 2) Fechar o programa sem "Manter conectado": pede a senha ----------
    await L.fecharJanela(A);
    A = await L.abrir(amb, 'A', { largura: 1024, altura: 560 });
    await L.vigiarToasts(A);
    await w().waitForSelector(`.perfil-circulo[data-usuario="${U}"]`);
    conferir(!(await w().$(`.perfil-circulo[data-usuario="${U}"] .perfil-conectado`)), 'sem "Manter conectado": o círculo não diz "Conectado"', 'círculo "Conectado" sem ter marcado');
    await w().click(`.perfil-circulo[data-usuario="${U}"]`);
    await w().waitForSelector('.modal-login [name=senha]');
    R.ok('sem "Manter conectado": o programa reiniciado pede a senha');
    // ---------- 3) Entrar com "Manter conectado" (teclado: Tab até a caixa, Espaço, Enter) ----------
    await w().fill('.modal-login [name=senha]', SENHA);
    await w().focus('.modal-login [name=manter]');
    await w().keyboard.press('Space');
    const marcado = await w().$eval('.modal-login [name=manter]', (i) => i.checked);
    conferir(marcado, '"Manter conectado": Espaço marca a caixa', '"Manter conectado": Espaço não marcou');
    await w().keyboard.press('Enter');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Dono');
    await L.irConfig(A, 'conta');
    await w().waitForSelector('.manter-linha');
    conferir(/Ligado/.test(await w().textContent('.manter-linha')), 'Configurações → Conta: "Manter conectado" Ligado', 'Conta: manter ' + await w().textContent('.manter-linha'));
    // fecha o programa (X) e abre de novo: abre sem a senha
    await L.fecharJanela(A);
    A = await L.abrir(amb, 'A', { largura: 1024, altura: 560 });
    await L.vigiarToasts(A);
    await w().waitForSelector(`.perfil-circulo[data-usuario="${U}"] .perfil-conectado`);
    await w().click(`.perfil-circulo[data-usuario="${U}"]`);
    await L.esperarFase(A, 'perfis', 20000);
    conferir(!(await w().$('.modal-login')), 'Manter conectado: programa reiniciado abre a conta sem pedir a senha', 'Manter conectado: pediu a senha');
    await L.escolherPerfil(A, 'Dono');

    // ---------- 4) Sem internet ao abrir ----------
    await L.fecharJanela(A);
    await L.pararNuvem(amb);
    A = await L.abrir(amb, 'A', { largura: 1024, altura: 560 });
    await L.vigiarToasts(A);
    await w().waitForSelector(`.perfil-circulo[data-usuario="${U}"]`);
    await w().click(`.perfil-circulo[data-usuario="${U}"]`);
    await w().waitForSelector('.modal', { timeout: 20000 });
    t = await w().textContent('.modal');
    conferir(/Sem internet\. Para abrir a conta é preciso estar conectado\./.test(t) && /Tentar de novo/.test(t), 'sem internet ao abrir: mensagem exata + "Tentar de novo"', 'sem internet: ' + t);
    conferir(await L.fase(A) === 'inicial', 'sem internet: a conta não abre', 'sem internet: abriu a conta');
    await L.iniciarNuvem(amb);
    await w().click('.modal button:has-text("Tentar de novo")');
    await L.esperarFase(A, 'perfis', 20000);
    R.ok('"Tentar de novo" com a internet de volta: abre (Manter conectado)');
    await L.escolherPerfil(A, 'Dono');

    // ---------- 5) "Sair da conta": pergunta, Esc cancela, confirmar desliga o Manter conectado ----------
    await w().click('.barra-perfil');
    await w().click('.menu-perfil .menu-item:has-text("Sair da conta")');
    await w().waitForSelector('.modal');
    t = await w().textContent('.modal');
    conferir(/Manter conectado/.test(t) && /feche o programa/.test(t), 'Sair da conta: a pergunta explica que o "Manter conectado" é desligado', 'Sair: ' + t);
    await w().keyboard.press('Escape');
    await w().waitForSelector('.modal', { state: 'detached' });
    conferir(await L.fase(A) === 'app', 'Sair da conta: Esc cancela', 'Sair: Esc saiu');
    await w().click('.barra-perfil');
    await w().click('.menu-perfil .menu-item:has-text("Sair da conta")');
    await w().click('.modal button:has-text("Sair da conta")');
    await L.esperarFase(A, 'inicial');
    await w().waitForSelector(`.perfil-circulo[data-usuario="${U}"]`);
    conferir(!(await w().$(`.perfil-circulo[data-usuario="${U}"] .perfil-conectado`)), 'Sair da conta: o círculo deixa de dizer "Conectado"', 'Sair: continua conectado');
    await w().click(`.perfil-circulo[data-usuario="${U}"]`);
    await w().waitForSelector('.modal-login [name=senha]');
    R.ok('Sair da conta: pede a senha na próxima vez');
    // entra de novo com Manter conectado e desliga em Configurações → Conta
    await L.marcarManter(w(), '.modal-login', true);
    await w().fill('.modal-login [name=senha]', SENHA);
    await w().keyboard.press('Enter');
    await L.escolherPerfil(A, 'Dono');
    await L.irConfig(A, 'conta');
    await w().click('.manter-linha button:has-text("Desligar")');
    await w().waitForFunction(() => /Desligado/.test(document.querySelector('.manter-linha').textContent));
    R.ok('Configurações → Conta → Desligar: "Manter conectado" desligado');
    await L.fecharJanela(A);
    A = await L.abrir(amb, 'A', { largura: 1024, altura: 560 });
    await L.vigiarToasts(A);
    await w().waitForSelector(`.perfil-circulo[data-usuario="${U}"]`);
    conferir(!(await w().$(`.perfil-circulo[data-usuario="${U}"] .perfil-conectado`)), 'Desligar em Configurações: reiniciado, pede a senha', 'Desligar: continua conectado');

    // ---------- 6) Esqueci minha senha: o outro computador sai da conta ----------
    const B = await L.abrir(amb, 'B');
    await L.vigiarToasts(B);
    await L.entrarUI(B, U, SENHA); // computador novo: "Permitir" no e-mail
    await L.escolherPerfil(B, 'Dono');
    await L.lerToasts(B);
    await w().click(`.perfil-circulo[data-usuario="${U}"]`);
    await w().waitForSelector('.modal-login');
    await w().click('.modal-login button:has-text("Esqueci minha senha")');
    await w().waitForSelector('form.form-auth [name=usuario]');
    const uCampo = await w().$eval('form.form-auth [name=usuario]', (i) => i.value);
    if (!uCampo) await w().fill('form.form-auth [name=usuario]', U);
    const t0 = Date.now() - 2000;
    await w().keyboard.press('Enter');
    await w().waitForSelector('form.form-auth [name=codigo]', { timeout: 15000 });
    t = await texto(A);
    conferir(/Se a conta existir, enviamos um código para q\*\*\*@empresa\.teste/.test(t), 'Esqueci minha senha: "Se a conta existir, enviamos um código para q***@..."', 'Esqueci: ' + t.slice(0, 300));
    await w().fill('form.form-auth [name=nova]', 'novaSenha9');
    await w().fill('form.form-auth [name=nova2]', 'novaSenha9');
    await w().fill('form.form-auth [name=codigo]', await L.ultimoCodigo(amb, L.emailDe(U), { depoisDe: t0 }));
    await w().keyboard.press('Enter');
    await L.esperarFase(A, 'perfis', 20000);
    R.ok('Esqueci minha senha: código + senha nova → entra');
    await L.esperarFase(B, 'inicial', 60000);
    await L.esperar(1500);
    const tb = await L.lerToasts(B);
    conferir(tb.length === 1 && tb[0] === 'A senha foi trocada ou este computador foi removido da conta. Entre de novo.', 'outro computador: sai da conta com UM aviso ("A senha foi trocada ou este computador foi removido da conta. Entre de novo.")', 'outro computador: avisos ' + JSON.stringify(tb));
    // senha antiga não entra mais; a nova entra
    await L.entrarUI(B, U, SENHA);
    await B.w.waitForFunction(() => [...document.querySelectorAll('.msg-erro')].some((x) => !x.hidden && x.textContent.trim()), null, { timeout: 10000 });
    R.ok('senha antiga não abre mais a conta');

    // ---------- 7) 1024×560: nada passa da largura nas telas de entrar ----------
    const lado = await w().evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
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
