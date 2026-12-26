'use strict';
// QA29 — conta com o arquivo de dados DANIFICADO neste computador, no app REAL (Electron) contra uma nuvem local:
//   1. Conta nova paga, 1 produto enviado à nuvem, "Manter conectado" ligado. Fecha o programa.
//   2. O dados.json é cortado no meio (queda de energia / disco). Abre o programa: a conta CONTINUA na tela inicial (antes
//      sumia), com "Entre para recuperar" e sem "Conectado"; clicar abre a senha com o aviso; a senha certa abre a conta,
//      aparece "Dados deste computador recuperados" e o produto volta da nuvem. Na volta à tela inicial o aviso some.
//   3. Danificado de novo (lixo): "Gerenciar contas" → "Remover deste computador" funciona (a conta sai do computador).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa29-danificada.js
const fs = require('node:fs');
const path = require('node:path');
const L = require('./qa2-lib');
const { lancarUI } = require('./qa21-lib');

const R = L.relatorio();
const U = 'qa29d' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const arquivoDe = (pc) => path.join(pc.ud, 'contas', U.toLowerCase(), 'dados.json');
const circulo = (w) => w.locator(`.perfil-circulo[data-usuario="${U}"]`);

async function sairDaConta(pc) {
  await pc.w.click('.barra-perfil, [aria-haspopup=menu]').catch(() => {});
  const viaMenu = await pc.w.click('.menu-sair', { timeout: 3000 }).then(() => true, () => false);
  if (!viaMenu) await pc.w.evaluate(() => window.UI.app.pedirSairDaConta());
  await L.esperarFase(pc, 'inicial', 20000);
}

(async () => {
  const amb = L.criarAmbiente('qa29-danificada');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    // ---- 1. conta com 1 produto na nuvem ----
    let A = await L.abrir(amb, 'A');
    await L.registrarUI(A, 'Danificada QA29', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Ana');
    const hoje = await A.w.evaluate(() => window.UI.hoje());
    await lancarUI(A.w, { cliente: 'Loja', referencia: 'R29-NUVEM', itens: 4, valor: '2,00', entrada: L.diaAntes(hoje, 1).split('-').reverse().join('/') });
    let enviado = false;
    for (let i = 0; i < 40 && !enviado; i++) {
      await A.w.evaluate(() => window.cc.sync.agora().catch(() => {}));
      enviado = (await A.w.evaluate(() => window.cc.sync.estado().then((s) => s.pendentes))) === 0;
      if (!enviado) await L.esperar(500);
    }
    conferir(enviado, 'produto enviado à nuvem', 'produto não subiu');
    await L.fecharJanela(A);
    amb.apps.splice(amb.apps.indexOf(A), 1);

    // ---- 2. arquivo cortado no meio ----
    const bom = fs.readFileSync(arquivoDe(A), 'utf8');
    fs.writeFileSync(arquivoDe(A), bom.slice(0, Math.floor(bom.length / 2)));
    A = await L.abrir(amb, 'A');
    const w = A.w;
    await w.waitForSelector('.perfil-circulo', { timeout: 10000 }).catch(() => {});
    const n = await circulo(w).count();
    conferir(n === 1, 'conta danificada continua na tela inicial', 'conta danificada sumiu da tela inicial');
    if (n === 1) {
      const txt = (await circulo(w).textContent()).replace(/\s+/g, ' ');
      const titulo = await circulo(w).getAttribute('title');
      conferir(/Entre para recuperar/.test(txt) && !/Conectado/.test(txt), `círculo: "${txt.trim()}"`, `círculo sem o aviso (ou "Conectado"): "${txt.trim()}"`);
      conferir(/danificados\. Entre com a senha: eles voltam da nuvem\./.test(titulo || ''), 'dica ao passar o mouse explica', 'dica sem explicação: ' + titulo);
      await L.foto(amb, A, 'circulo-danificado');
      await circulo(w).click();
      await w.waitForSelector('.modal-login [name=senha]', { timeout: 10000 });
      const aviso = await w.locator('.modal-login .aviso-info').textContent().catch(() => '');
      conferir(/danificados\. Entre com a senha/.test(aviso), 'caixa da senha mostra o aviso', 'caixa da senha sem aviso: ' + aviso);
      await w.fill('.modal-login [name=senha]', SENHA);
      await w.click('.modal-login button[type=submit]');
      await w.waitForSelector('.modal:has-text("Dados deste computador recuperados")', { timeout: 20000 }).then(
        () => R.ok('aviso "Dados deste computador recuperados"'), () => R.bug('sem o aviso de dados recuperados'));
      await L.foto(amb, A, 'recuperados');
      await w.locator('.modal:has-text("Dados deste computador recuperados") button').last().click().catch(() => {});
      await L.escolherPerfil(A, 'Ana');
      let refs = [];
      for (let i = 0; i < 30 && !refs.includes('R29-NUVEM'); i++) {
        await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
        refs = await w.evaluate(() => window.cc.cortes.pesquisar({}).then((l) => l.map((c) => c.referencia)));
        if (!refs.includes('R29-NUVEM')) await L.esperar(500);
      }
      conferir(refs.includes('R29-NUVEM'), 'produto voltou da nuvem', 'produto não voltou: ' + JSON.stringify(refs));
      await sairDaConta(A);
      await w.waitForSelector(`.perfil-circulo[data-usuario="${U}"]`, { timeout: 10000 }).catch(() => {});
      const txt2 = (await circulo(w).textContent().catch(() => '')).replace(/\s+/g, ' ');
      conferir(/Danificada QA29/.test(txt2) && !/Entre para recuperar/.test(txt2), 'recuperada: o aviso some e o nome volta', 'depois de recuperar: "' + txt2 + '"');
    }
    await L.fecharJanela(A);
    amb.apps.splice(amb.apps.indexOf(A), 1);

    // ---- 3. danificada de novo: remover deste computador ----
    fs.writeFileSync(arquivoDe(A), 'lixo');
    A = await L.abrir(amb, 'A');
    await A.w.click('button:has-text("Gerenciar contas")');
    const item = A.w.locator('.gerenciar-item', { hasText: '@' + U });
    await item.waitFor({ timeout: 10000 });
    await item.locator('button:has-text("Remover deste computador")').click();
    await A.w.waitForSelector('.modal [type=password]', { timeout: 10000 });
    await A.w.locator('.modal [type=password]').last().fill(SENHA);
    await A.w.locator('.modal button:has-text("Remover deste computador")').last().click();
    let saiu = false;
    for (let i = 0; i < 30 && !saiu; i++) { saiu = !fs.existsSync(path.dirname(arquivoDe(A))); if (!saiu) await L.esperar(300); }
    const erro = await A.w.locator('.modal .caixa-erro, .modal .erro').allTextContents().catch(() => []);
    conferir(saiu, 'conta danificada removida deste computador', 'remover falhou: ' + JSON.stringify(erro));
    const errosTela = A.erros.filter((e) => !/favicon|DevTools/i.test(e));
    conferir(!errosTela.length, 'sem erros na tela', 'erros na tela: ' + errosTela.slice(0, 3).join(' | '));
  } catch (e) {
    R.bug('falhou: ' + (e && e.stack || e));
  } finally {
    await L.encerrarTudo(amb);
    const b = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n${b} BUG(s)`);
  }
})();
