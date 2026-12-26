'use strict';
// QA19 — computadores no app REAL: computador novo esperando o "Permitir" (texto, Reenviar com espera, Cancelar,
// Permitir pela página do link → a tela continua sozinha), "Bloquear" pelo e-mail, o principal bloqueia/desbloqueia/
// remove outro computador (o bloqueado sai com UM aviso), a visão de quem não é o principal, "Tornar este computador
// o principal" (senha + "Confirmar" no e-mail → as duas telas mudam), "Remover este computador".
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa19-aparelhos.js
const L = require('./qa2-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa19a' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const texto = (pc) => pc.w.evaluate(() => document.querySelector('#raiz').innerText.replace(/\s+/g, ' '));
const linhasPc = (pc) => pc.w.$$eval('.config-conteudo .aparelho', (l) => l.map((a) => a.innerText.replace(/\s+/g, ' ')));

(async () => {
  const amb = L.criarAmbiente('qa19-aparelhos');
  console.log('dir:', amb.dir);
  try {
    await L.iniciarNuvem(amb);
    // A cria a conta (vira o principal)
    const A = await L.abrir(amb, 'A');
    await L.vigiarToasts(A);
    await L.registrarUI(A, 'Loja QA19', U, SENHA);
    await L.esperarFase(A, 'pagamento', 20000);
    await L.admin(amb, 'mais_um_mes', U);
    await L.esperarFase(A, 'perfis', 40000);
    await L.escolherPerfil(A, 'Ana');

    // ---------- 1) B: computador novo esperando ----------
    const B = await L.abrir(amb, 'B');
    await L.vigiarToasts(B);
    await L.entrarUI(B, U, SENHA, { aprovar: false });
    await B.w.waitForSelector('.aguardando', { timeout: 15000 });
    let t = await texto(B);
    conferir(/Este computador precisa ser autorizado\. Enviamos um e-mail para q\*\*\*@empresa\.teste\. Abra o e-mail e clique em Permitir\./.test(t),
      'computador novo: "Este computador precisa ser autorizado. Enviamos um e-mail para q***@... Abra o e-mail e clique em Permitir."', 'espera: ' + t.slice(0, 400));
    conferir(/O pedido vale por mais 30 min/.test(t), 'computador novo: contagem do prazo (30 min)', 'espera: prazo ' + t.slice(0, 400));
    const rb = await B.w.$eval('.aguardando button:has-text("Reenviar e-mail")', (b) => [b.disabled, b.textContent]);
    conferir(rb[0] && /\(\d+ s\)/.test(rb[1]), 'computador novo: "Reenviar e-mail" espera antes de liberar', 'espera: reenviar ' + JSON.stringify(rb));
    const temPulso = await B.w.$('.aguardando .pulso');
    conferir(!!temPulso, 'computador novo: indicador de espera', 'espera: sem indicador');
    // Cancelar volta; entrar de novo manda outro e-mail
    await B.w.click('.aguardando button:has-text("Cancelar")');
    await B.w.waitForSelector('form.form-auth [name=senha], .perfil-circulo', { timeout: 8000 });
    R.ok('computador novo: "Cancelar" volta para entrar');
    await L.entrarUI(B, U, SENHA, { aprovar: false });
    await B.w.waitForSelector('.aguardando', { timeout: 15000 });
    // Permitir pela página do link (POST, como o botão da página)
    const tok = await L.ultimoLink(amb, U);
    const pag = await fetch(`${amb.url}/link/${tok}`).then((r) => r.text());
    conferir(/Permitir/.test(pag) && /Bloquear/.test(pag), 'página do link: mostra Permitir e Bloquear', 'página do link: ' + pag.slice(0, 200));
    const r1 = await L.clicarLink(amb, tok, 'permitir');
    conferir(r1.status === 200, 'Permitir na página do link: 200', 'Permitir: ' + r1.status);
    await L.esperarFase(B, 'perfis', 20000);
    conferir((await L.lerToasts(B)).some((x) => /Computador autorizado/.test(x)), 'B: a tela de espera continua sozinha ("Computador autorizado.")', 'B: sem aviso de autorizado');
    const r2 = await L.clicarLink(amb, tok, 'permitir');
    conferir(r2.status !== 200 || /não vale|usado|expirad/i.test(r2.html), 'link já usado não vale de novo', 'link usado: ' + r2.status);
    await L.escolherPerfil(B, 'Ana');

    // ---------- 2) B não é o principal: vê só a si mesmo ----------
    await L.irConfig(B, 'computadores');
    await B.w.waitForSelector('.config-conteudo .aparelho');
    let lb = await linhasPc(B);
    t = await texto(B);
    conferir(lb.length === 1 && /Este computador/.test(lb[0]) && /Só o computador principal pode ver e bloquear os outros computadores\./.test(t),
      'B (não principal): vê só este computador + "Só o computador principal pode ver e bloquear os outros computadores."', 'B: ' + JSON.stringify(lb) + ' ' + t.slice(0, 200));
    conferir(!!(await B.w.$('button:has-text("Tornar este computador o principal")')) && !!(await B.w.$('button:has-text("Remover este computador")')),
      'B: botões "Tornar este computador o principal" e "Remover este computador"', 'B: faltam botões');
    await L.irConfig(B, 'conta');
    await B.w.waitForSelector('.email-txt');
    conferir(!(await B.w.$('button:has-text("Trocar e-mail")')) && /Só o computador principal pode trocar o e-mail/.test(await texto(B)),
      'B: Conta sem "Trocar e-mail" (só o principal)', 'B: Trocar e-mail aparece');

    // ---------- 3) A (principal) vê todos e bloqueia B: B sai com UM aviso ----------
    await L.irConfig(A, 'computadores');
    await A.w.waitForFunction(() => document.querySelectorAll('.config-conteudo .aparelhos')[0] && document.querySelectorAll('.config-conteudo .aparelhos')[0].querySelectorAll('.aparelho').length === 2, null, { timeout: 15000 });
    let la = await linhasPc(A);
    conferir(/Principal/.test(la[0] + la[1]) && la.some((x) => /Este computador/.test(x) && /Principal/.test(x)), 'A (principal): vê os 2, com "Principal" em si mesmo', 'A: ' + JSON.stringify(la));
    conferir(/2 de 5 computadores/.test(await A.w.textContent('.config-conteudo .contador')), 'A: contador "2 de 5 computadores"', 'A: contador');
    await L.lerToasts(B);
    await A.w.click('.aparelho:not(.atual) button:has-text("Bloquear")');
    t = await A.w.textContent('.modal');
    conferir(/nem com a senha certa/.test(t), 'Bloquear: a confirmação explica', 'Bloquear: ' + t);
    await A.w.click('.modal button:has-text("Bloquear")');
    await A.w.waitForSelector('.aparelho.bloqueado', { timeout: 10000 });
    conferir((await L.lerToasts(A)).some((x) => /Computador bloqueado/.test(x)), 'A: "Computador bloqueado." e ele vai para "Computadores bloqueados"', 'A: sem aviso de bloqueio');
    await L.esperarFase(B, 'inicial', 60000);
    await L.esperar(1500);
    const tb = await L.lerToasts(B);
    conferir(tb.length === 1 && tb[0] === 'Este computador foi bloqueado pelo computador principal da conta.', 'B bloqueado: volta ao início com UM aviso (mensagem certa)', 'B bloqueado: avisos ' + JSON.stringify(tb));
    await L.entrarUI(B, U, SENHA, { aprovar: false });
    await B.w.waitForFunction(() => /bloqueado pelo computador principal/.test(document.body.innerText), null, { timeout: 15000 });
    R.ok('B bloqueado: nem a senha certa abre ("Este computador foi bloqueado pelo computador principal da conta.")');
    // desbloquear → B pede autorização de novo
    await A.w.click('.aparelho.bloqueado button:has-text("Desbloquear")');
    await A.w.click('.modal button:has-text("Desbloquear")');
    await A.w.waitForSelector('.aparelho.bloqueado', { state: 'detached', timeout: 10000 });
    R.ok('A: Desbloquear tira da lista de bloqueados');
    await B.w.keyboard.press('Escape').catch(() => {});
    await B.w.evaluate(() => window.UI.app.mostrarInicial());
    await L.entrarUI(B, U, SENHA); // pede autorização de novo: "Permitir"
    await L.esperarFase(B, 'perfis', 20000);
    R.ok('B desbloqueado: entra de novo depois de autorizado pelo e-mail');
    await L.escolherPerfil(B, 'Ana');

    // ---------- 4) "Tornar este computador o principal" (B) ----------
    await L.irConfig(B, 'computadores');
    await B.w.click('button:has-text("Tornar este computador o principal")');
    await B.w.fill('.modal [name=senha]', 'errada99');
    await B.w.keyboard.press('Enter');
    await B.w.waitForFunction(() => /senha da conta está incorreta/i.test(document.querySelector('.modal').textContent), null, { timeout: 8000 });
    await B.w.fill('.modal [name=senha]', SENHA);
    await B.w.keyboard.press('Enter');
    await B.w.waitForSelector('.aviso-espera:not([hidden])', { timeout: 10000 });
    R.ok('B: senha errada avisa; senha certa → "Enviamos um e-mail… clique em Confirmar"');
    await L.lerToasts(B);
    await L.irConfig(A, 'computadores');
    const tp = await L.ultimoLink(amb, U, 'principal');
    const rc = await L.clicarLink(amb, tp, 'confirmar');
    conferir(rc.status === 200, '"Confirmar" no e-mail: 200', 'Confirmar: ' + rc.status);
    await B.w.waitForFunction(() => /Principal/.test([...document.querySelectorAll('.aparelho.atual')].map((a) => a.innerText).join('')) && document.querySelectorAll('.config-conteudo .aparelhos')[0].querySelectorAll('.aparelho').length === 2, null, { timeout: 60000 });
    conferir((await L.lerToasts(B)).some((x) => /agora é o principal/.test(x)), 'B: vira o principal sozinho (vê os 2, aviso)', 'B: sem aviso de principal');
    await A.w.waitForFunction(() => /Só o computador principal pode ver e bloquear/.test(document.body.innerText), null, { timeout: 60000 });
    R.ok('A: deixa de ser o principal e a tela muda sozinha');

    // ---------- 5) "Remover este computador" (A, que não é mais o principal) ----------
    await L.lerToasts(A);
    await A.w.click('button:has-text("Remover este computador")');
    t = await A.w.textContent('.modal');
    conferir(/A conta fecha neste computador/.test(t), 'Remover este computador: a confirmação explica', 'Remover este: ' + t);
    await A.w.click('.modal button:has-text("Remover este computador")');
    await L.esperarFase(A, 'inicial', 15000);
    await L.esperar(1200);
    const ta = await L.lerToasts(A);
    conferir(ta.length === 1 && /saiu da conta/.test(ta[0]), 'A: sai da conta com UM aviso', 'A: avisos ' + JSON.stringify(ta));
    await B.w.waitForFunction(() => document.querySelectorAll('.config-conteudo .aparelhos')[0].querySelectorAll('.aparelho').length === 1, null, { timeout: 30000 });
    R.ok('B (principal): a lista acompanha (A saiu)');

    for (const pc of amb.apps) {
      const erros = pc.erros.filter((x) => !/Autofill|DevTools|ERR_INTERNET_DISCONNECTED|net::/.test(x));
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
