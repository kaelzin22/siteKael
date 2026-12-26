'use strict';
// QA21 — a tela certa depois de cada acontecimento (app REAL, nuvem no script): o administrador bloqueia a conta com o
// cliente no meio do trabalho (modal aberto) → "Sua conta está bloqueada"; desbloqueia → a tela libera sozinha com a
// mensagem certa (não "Pagamento confirmado"); o teste grátis acaba com o PIN sendo digitado na tela de perfis; o
// administrador põe o vencimento no passado → trava; dá teste grátis a uma conta vencida → libera com "Teste grátis
// liberado!"; "Sair da conta" na tela de pagamento.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1920x1200x24" node test/e2e/qa21-eventos.js
const L = require('./qa2-lib');
const Q = require('./qa21-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa21e' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const texto = (w, sel) => w.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim()).catch(() => '');

(async () => {
  const amb = L.criarAmbiente('qa21-eventos');
  console.log('dir:', amb.dir);
  await Q.nuvemLocal(amb);
  try {
    const A = await L.abrir(amb, 'A');
    const w = A.w;
    await L.vigiarToasts(A);
    await L.registrarUI(A, 'Loja Eventos', U, SENHA);
    await L.esperarFase(A, 'pagamento', 20000);
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Moacir');
    await Q.lancarUI(w, { cliente: 'Cliente', referencia: 'E-1', itens: 1, valor: '1,00' });
    await w.waitForSelector('.mov-linha:has-text("E-1")');

    // ---- bloqueada pelo admin com o detalhe aberto
    await w.click('.mov-linha:has-text("E-1")');
    await w.waitForSelector('.modal .detalhe');
    await L.admin(amb, 'bloquear', U);
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(A, 'pagamento', 20000).then(() => R.ok('bloqueada → tela de pagamento'), () => R.bug('bloqueada e continuou no sistema'));
    await w.waitForSelector('.pag-status .selo', { timeout: 10000 });
    await L.esperar(500);
    const h1 = await texto(w, '.pag-h1'), al = await texto(w, '.pag-alerta strong'), sel = await texto(w, '.pag-status .selo');
    const modal = await w.$('.modal');
    conferir(h1 === 'Sua conta está bloqueada' && sel === 'Bloqueada' && !modal, `bloqueada: "${h1}" / "${al}" / situação ${sel}, sem modal por cima`, `bloqueada: "${h1}" / "${al}" / ${sel} modal=${!!modal}`);
    // ---- desbloqueia: libera sozinha
    await L.lerToasts(A);
    await L.admin(amb, 'desbloquear', U);
    await w.waitForSelector('.pag-ok h2', { timeout: 20000 });
    const okH2 = await texto(w, '.pag-ok h2');
    const tD = await L.lerToasts(A);
    conferir(!/Pagamento confirmado/.test(okH2) && !tD.some((t) => /Pagamento confirmado/.test(t)), `desbloqueada: "${okH2}" (não diz que pagou)`, `desbloqueada mostra "${okH2}" / ${JSON.stringify(tD)} — ninguém pagou, o admin só desbloqueou`);
    await L.esperarFase(A, 'app', 15000);
    // ---- bloqueada de novo, mas agora o cliente PAGA: aí é "Pagamento confirmado!"
    await L.admin(amb, 'bloquear', U);
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(A, 'pagamento', 20000);
    await w.waitForSelector('button:has-text("Simular pagamento (teste)")', { timeout: 10000 });
    await w.click('button:has-text("Simular pagamento (teste)")');
    const okPg = await w.waitForSelector('.pag-ok h2', { timeout: 20000 }).then(() => texto(w, '.pag-ok h2'), () => '');
    conferir(okPg === 'Pagamento confirmado!', 'bloqueada + pagou → "Pagamento confirmado!"', 'bloqueada + pagou: "' + okPg + '"');
    await L.esperarFase(A, 'app', 15000);

    // ---- admin põe o vencimento no passado
    const ontem = L.diaAntes(await w.evaluate(() => window.UI.hojeBrasil()), 1);
    await L.admin(amb, 'definir_vencimento', U, { pago_ate: ontem });
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(A, 'pagamento', 20000).then(() => R.ok('vencimento no passado → trava'), () => R.bug('vencimento no passado não travou'));
    await w.waitForSelector('.pag-status .selo');
    const h1b = await texto(w, '.pag-h1');
    conferir(h1b === 'Sua assinatura venceu', 'título "Sua assinatura venceu"', 'título: ' + h1b);
    // ---- teste grátis a uma conta vencida: libera com "Teste grátis liberado!"
    await L.admin(amb, 'teste_gratis', U, { horas: 48 });
    await w.waitForSelector('.pag-ok h2', { timeout: 20000 });
    const okT = await texto(w, '.pag-ok h2');
    conferir(okT === 'Teste grátis liberado!', 'vencida + teste grátis → "Teste grátis liberado!"', 'vencida + teste: ' + okT);
    await L.esperarFase(A, 'app', 15000);
    const faixa = await texto(w, '.faixa');
    conferir(/^Teste grátis: falta 1 dia$|^Teste grátis: faltam 2 dias$/.test(faixa), 'aviso: ' + faixa, 'aviso do teste de 48 h: ' + faixa);

    // ---- teste acaba com o PIN sendo digitado
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Trocar perfil")');
    await L.esperarFase(A, 'perfis');
    await w.click('.perfil-mais');
    await w.fill('.modal [name=nome]', 'Kátia');
    await w.click('.modal button:has-text("Criar PIN")');
    await w.fill('.modal [name=pin_novo]', '135790');
    await w.fill('.modal [name=pin_novo2]', '135790');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-circulo.perfil-com-pin:has-text("Kátia")');
    await w.click('.perfil-circulo:has-text("Kátia")');
    await w.waitForSelector('.modal [name=pin]');
    await w.keyboard.type('135');
    await Q.relogio(amb, 49 * 3600_000);
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(A, 'pagamento', 20000).then(() => R.ok('teste acabou com o PIN aberto → pagamento'), () => R.bug('teste acabou e ficou na tela de perfis'));
    const h1c = await texto(w, '.pag-h1');
    await L.esperar(400); // o modal fechado some depois da animação (160 ms)
    const restoModal = await w.$('.modal');
    conferir(h1c === 'Seu teste grátis acabou' && !restoModal, '"Seu teste grátis acabou" sem o PIN por cima', `teste acabou: "${h1c}" modal=${!!restoModal}`);
    // ---- Sair da conta na tela de pagamento
    await w.click('.pag-topo button:has-text("Sair da conta")');
    await L.esperarFase(A, 'inicial', 10000).then(() => R.ok('Sair da conta na tela de pagamento → tela inicial'), () => R.bug('Sair da conta no pagamento não saiu'));
    await Q.relogio(amb, 0);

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
