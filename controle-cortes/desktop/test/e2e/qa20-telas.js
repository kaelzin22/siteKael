'use strict';
// QA20 — telas de segurança no app REAL (2 computadores, nuvem local):
// campo de código/PIN: colar a linha do e-mail ("Código: 123456") preenche e envia; colar 7 números fica com 6 e NÃO
// envia sozinho (não gasta tentativa); Enter logo depois do 6º número não troca "Código incorreto" por "Digite os 6
// números"; "Criar PIN" com a lista velha (o PIN foi criado em outro computador): aviso e a lista vira "Trocar PIN".
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa20-telas.js
const L = require('./qa2-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa20t' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';

(async () => {
  const amb = L.criarAmbiente('qa20-telas');
  console.log('dir:', amb.dir);
  try {
    await L.iniciarNuvem(amb);
    const A = await L.abrir(amb, 'A');
    const w = A.w;
    await L.vigiarToasts(A);
    await L.registrarUI(A, 'Mercado QA20', U, SENHA, { codigo: false });
    await w.waitForSelector('form.form-auth [name=codigo]');
    const certo = await L.ultimoCodigo(amb, L.emailDe(U));
    const errado = certo === '000000' ? '111111' : '000000';
    const campo = 'form.form-auth [name=codigo]';

    // ---------- 1) colar 7 números: fica com 6 e não envia sozinho ----------
    await w.focus(campo);
    await w.keyboard.insertText(errado + '7'); // como colar (um "input" só)
    await L.esperar(1500);
    const v7 = await w.inputValue(campo);
    const e7 = await L.erroNaTela(A);
    conferir(v7 === errado && !e7 && (await L.fase(A)) === 'inicial', 'código: colar 7 números fica com 6 e não envia sozinho (não gasta tentativa)',
      `código: colar 7 números → valor "${v7}", erro "${e7}"`);

    // ---------- 2) código errado digitado + Enter logo depois: continua "Código incorreto" ----------
    await w.fill(campo, '');
    await w.keyboard.type(errado, { delay: 25 });
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => [...document.querySelectorAll('.msg-erro')].some((e) => !e.hidden && e.textContent.trim()), null, { timeout: 10000 });
    await L.esperar(800);
    const eErr = await L.erroNaTela(A);
    conferir(/Código incorreto/.test(eErr) && /Restam 4 tentativas/.test(eErr), 'código errado + Enter logo depois: "Código incorreto. Restam 4 tentativas." (o 7 colado não gastou tentativa)',
      'código errado + Enter: ' + eErr);

    // ---------- 3) colar a linha do e-mail "Código: 123456": preenche e envia sozinho ----------
    await w.focus(campo);
    await w.keyboard.insertText('Código: ' + certo);
    await L.esperarFase(A, 'pagamento', 20000);
    R.ok('código: colar "Código: 123456" (linha do e-mail) preenche e envia sozinho');
    await L.admin(amb, 'mais_um_mes', U);
    await L.esperarFase(A, 'perfis', 40000);
    await L.escolherPerfil(A, 'Caixa');
    const idCaixa = await w.evaluate(async () => (await window.cc.perfis.listar()).find((p) => p.nome === 'Caixa').id);

    // ---------- 4) "Criar PIN" com a lista velha: o PIN foi criado no outro computador ----------
    const B = await L.abrir(amb, 'B');
    await L.vigiarToasts(B);
    await L.entrarUI(B, U, SENHA);
    await L.escolherPerfil(B, 'Caixa');
    await L.irConfig(B, 'perfis');
    await B.w.waitForSelector('.perfil-linha:has-text("Caixa") button:has-text("Criar PIN")');
    await B.w.click('.perfil-linha:has-text("Caixa") button:has-text("Criar PIN")');
    await B.w.waitForSelector('.modal [name=pin_novo]');
    await w.evaluate((id) => window.cc.perfis.definirPin(id, { pin_novo: '111222' }), idCaixa); // A cria o PIN
    await L.lerToasts(B);
    await B.w.fill('.modal [name=pin_novo]', '333444');
    await B.w.fill('.modal [name=pin_novo2]', '333444');
    await B.w.keyboard.press('Enter');
    const fechou = await B.w.waitForSelector('.modal', { state: 'detached', timeout: 10000 }).then(() => true, () => false);
    const listaOk = await B.w.waitForSelector('.perfil-linha:has-text("Caixa") button:has-text("Trocar PIN")', { timeout: 10000 }).then(() => true, () => false);
    await L.esperar(500);
    const tB = await L.lerToasts(B);
    conferir(fechou && listaOk && tB.some((t) => /já tem PIN \(criado em outro computador\)/.test(t)),
      '"Criar PIN" com a lista velha: aviso "já tem PIN (criado em outro computador)", a janela fecha e a lista mostra "Trocar PIN"',
      `"Criar PIN" com a lista velha: fechou=${fechou} lista=${listaOk} toasts=${JSON.stringify(tB)} erro=${await L.erroNaTela(B, '.modal').catch(() => '')}`);
    const pinFicou = await w.evaluate(async (id) => { try { await window.cc.perfis.escolher(id, '111222'); return true; } catch { return false; } }, idCaixa);
    conferir(pinFicou, '"Criar PIN" com a lista velha: o PIN criado no outro computador continua valendo', 'o PIN do outro computador foi trocado');

    // ---------- 5) PIN do perfil: colar 7 números não entra sozinho; Enter entra ----------
    await B.w.click('.barra-perfil');
    await B.w.click('.menu-perfil .menu-item:has-text("Trocar perfil")');
    await L.esperarFase(B, 'perfis');
    await B.w.click('.perfil-circulo:has-text("Caixa")');
    await B.w.waitForSelector('.modal-pin [name=pin]');
    await B.w.focus('.modal-pin [name=pin]');
    await B.w.keyboard.insertText('1112223');
    await L.esperar(1500);
    const vPin = await B.w.inputValue('.modal-pin [name=pin]');
    conferir(vPin === '111222' && (await L.fase(B)) === 'perfis', 'PIN: colar 7 números fica com 6 e não entra sozinho', `PIN: colar 7 → "${vPin}", fase ${await L.fase(B)}`);
    await B.w.keyboard.press('Enter');
    await L.esperarFase(B, 'app', 10000);
    R.ok('PIN: Enter entra com os 6 números conferidos');

    // ---------- 6) PIN errado digitado + Enter logo depois ----------
    await B.w.click('.barra-perfil');
    await B.w.click('.menu-perfil .menu-item:has-text("Trocar perfil")');
    await L.esperarFase(B, 'perfis');
    await B.w.click('.perfil-circulo:has-text("Caixa")');
    await B.w.waitForSelector('.modal-pin [name=pin]');
    await B.w.keyboard.type('000001', { delay: 25 });
    await B.w.keyboard.press('Enter');
    await B.w.waitForFunction(() => { const x = document.querySelector('.modal-pin .msg-erro'); return x && !x.hidden && x.textContent.trim(); }, null, { timeout: 10000 });
    await L.esperar(800);
    const ePin = await L.erroNaTela(B, '.modal-pin');
    conferir(/PIN incorreto/.test(ePin), 'PIN errado + Enter logo depois: "PIN incorreto. Restam N tentativas."', 'PIN errado + Enter: ' + ePin);

    for (const pc of amb.apps) {
      const reais = pc.erros.filter((x) => !/Autofill|DevTools|net::ERR|Electron Security Warning/.test(x));
      conferir(!reais.length, `${pc.nome}: sem erros no console`, `${pc.nome}: erros ${JSON.stringify(reais.slice(0, 5))}`);
    }
  } catch (err) {
    R.bug('ERRO NO SCRIPT: ' + String(err.stack || err).slice(0, 900));
    for (const pc of amb.apps) await L.foto(amb, pc, 'erro-' + pc.nome);
  } finally {
    await L.encerrarTudo(amb);
    const bugs = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n${R.linhas.length} linhas, ${bugs} BUG`);
    process.exit(bugs ? 1 : 0);
  }
})();
