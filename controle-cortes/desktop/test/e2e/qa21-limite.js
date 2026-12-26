'use strict';
// QA21 — 4 computadores no app REAL (nuvem no script): o 4º vê "3 computadores já estão usando a conta" (tela certa,
// sem lista de computadores para quem não é o principal), libera sozinho quando um sai; o principal remove um
// computador (ele volta à tela inicial com a mensagem certa); um computador se remove sozinho ("Remover este
// computador"); os números "N de 5 computadores · N de 3 usando agora" acompanham.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1920x1200x24" node test/e2e/qa21-limite.js
const L = require('./qa2-lib');
const Q = require('./qa21-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa21l' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const texto = (w, sel) => w.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim()).catch(() => '');

(async () => {
  const amb = L.criarAmbiente('qa21-limite');
  console.log('dir:', amb.dir);
  await Q.nuvemLocal(amb);
  try {
    const A = await L.abrir(amb, 'A', { largura: 1100, altura: 700 });
    await L.registrarUI(A, 'Quatro Computadores', U, SENHA);
    await L.esperarFase(A, 'pagamento', 20000);
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Um');
    const pcs = [];
    for (const nome of ['B', 'C']) {
      const P = await L.abrir(amb, nome, { largura: 1100, altura: 700 });
      await L.vigiarToasts(P);
      await L.entrarUI(P, U, SENHA);
      await L.esperarFase(P, 'perfis', 20000);
      await L.escolherPerfil(P, 'Um');
      pcs.push(P);
    }
    const [B, C] = pcs;
    const D = await L.abrir(amb, 'D', { largura: 1024, altura: 560 });
    await L.vigiarToasts(D);
    await L.entrarUI(D, U, SENHA);
    await L.esperarFase(D, 'limite', 25000).then(() => R.ok('D (4º usando): tela "3 computadores já estão usando a conta"'), () => R.bug('D: não mostrou a tela de limite'));
    await D.w.waitForSelector('.limite-uso-lista li', { timeout: 10000 });
    const lista = await texto(D.w, '.limite-uso-lista');
    conferir(/Só o computador principal da conta vê/.test(lista), 'D (não principal): "Só o computador principal da conta vê..."', 'D lista: ' + lista);
    const v = await Q.vazamentos(D.w);
    conferir(!v.length, 'D: tela de limite cabe em 1024×560', 'D 1024×560: ' + v.join(' | '));
    await L.foto(amb, D, 'limite-1024');
    // principal (A): Computadores mostra 4 de 5, 3 de 3 usando
    await L.irConfig(A, 'computadores');
    await A.w.waitForSelector('.config-cartao .contador:has-text("de 5 computadores")', { timeout: 10000 });
    const cont = await texto(A.w, '.config-cartao .contador');
    conferir(cont === '4 de 5 computadores · 3 de 3 usando agora', 'A: ' + cont, 'A contador: ' + cont);
    // "Tentar agora" sem vaga
    await D.w.click('button:has-text("Tentar agora")');
    await L.esperar(2000);
    const tD = await L.lerToasts(D);
    conferir(tD.some((t) => /Ainda não há vaga/.test(t)), 'D: "Tentar agora" sem vaga → "Ainda não há vaga..."', 'D tentar agora: ' + JSON.stringify(tD));
    // C sai da conta → D libera sozinho
    await C.w.click('.barra-perfil');
    await C.w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(C, 'inicial');
    const t0 = Date.now();
    await L.esperarFase(D, 'perfis', 45000).then(() => R.ok(`D: liberou sozinho ${Date.now() - t0} ms depois de C sair`), () => R.bug('D: não liberou depois que C saiu'));
    await L.escolherPerfil(D, 'Um');
    // A remove D
    await A.w.evaluate(() => window.cc.sync.agora());
    await L.esperar(3500);
    await A.w.evaluate(() => window.cc.sync.agora());
    const idD = await L.deviceIdDe(D);
    const linhasA = await A.w.$$eval('.aparelho', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ')));
    R.info('A vê: ' + linhasA.join(' || '));
    await A.w.click(`button[data-chave="remover:${idD}"]`).catch(async () => {
      // o id da lista é o device_id? procura pela ordem (o último entrou por último)
      const bts = await A.w.$$('.aparelho:not(.atual) button:has-text("Remover")');
      await bts[bts.length - 1].click();
    });
    await A.w.click('.modal button:has-text("Remover")');
    await L.esperar(800);
    await D.w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(D, 'inicial', 20000).then(() => R.ok('D removido pelo principal → tela inicial'), () => R.bug('D removido e continuou aberto'));
    await L.esperar(500);
    const tD2 = await L.lerToasts(D);
    conferir(tD2.some((t) => /este computador foi removido da conta/.test(t)), 'D: aviso "Este computador foi removido da conta..."', 'D avisos: ' + JSON.stringify(tD2));
    const contA = await A.w.waitForFunction(() => /^3 de 5 computadores/.test(document.querySelector('.config-cartao .contador').textContent), null, { timeout: 15000 }).then(() => texto(A.w, '.config-cartao .contador'), () => texto(A.w, '.config-cartao .contador'));
    conferir(/^3 de 5 computadores · 2 de 3 usando agora$/.test(contA), 'A depois de remover D: ' + contA, 'A contador depois de remover: ' + contA);
    // B se remove sozinho
    await L.irConfig(B, 'computadores');
    await B.w.waitForSelector('button:has-text("Remover este computador")', { timeout: 10000 });
    await B.w.click('button:has-text("Remover este computador")');
    await B.w.click('.modal button:has-text("Remover este computador")');
    await L.esperarFase(B, 'inicial', 20000).then(() => R.ok('B "Remover este computador" → tela inicial'), () => R.bug('B não saiu depois de se remover'));
    await L.esperar(500);
    const tB = await L.lerToasts(B);
    R.info('B avisos: ' + JSON.stringify(tB));
    conferir(tB.length >= 1 && !tB.some((t) => /erro|Algo deu errado/i.test(t)), 'B: aviso ao sair: ' + tB.join(' | '), 'B avisos: ' + JSON.stringify(tB));

    for (const pc of amb.apps) {
      const e = pc.erros.filter((x) => !/Failed to load resource|net::ERR/.test(x));
      conferir(!e.length, `${pc.nome}: nenhum erro no console`, `${pc.nome}: ${e.length} erro(s): ${e.slice(0, 4).join(' | ')}`);
    }
  } catch (e) {
    R.bug('o roteiro parou: ' + (e && e.stack || e));
  } finally {
    for (const pc of amb.apps) { try { await Promise.race([pc.app.close(), L.esperar(5000)]); } catch { /* */ } L.matar(pc); }
    await amb.nuvemObj.fechar().catch(() => {});
    console.log('\nRESUMO: ' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' BUG(s)');
  }
})();
