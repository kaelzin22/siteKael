'use strict';
// Pagou em OUTRO computador (ou o admin deu +1 mês) com este app aberto e a faixa "vence hoje" visível:
// a faixa some sozinha? E "Pagar agora" depois disso NÃO pode mostrar "Pagamento confirmado" sem pagar.
const L = require('./qa-fluxo-lib');
const assert = require('node:assert');

const USU = process.env.QA_USU;
const SENHA = process.env.QA_SENHA || 'senha123';
const hojeBr = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

(async () => {
  await L.admin('definir_vencimento', USU, { pago_ate: hojeBr() });
  const { app, w } = await L.abrir('jornada-' + USU);
  let falhas = 0;
  try {
    await w.click(`.perfil-circulo[data-usuario="${USU}"]`);
    await w.fill('.modal-login [name=senha]', SENHA); await w.keyboard.press('Enter');
    await L.esperarFase(w, 'perfis'); await w.click('.perfil-circulo >> nth=0'); await L.esperarFase(w, 'app');
    await w.waitForSelector('.faixa:not([hidden])');
    console.log('   faixa:', await w.textContent('.faixa'));
    // admin dá +1 mês (equivale a pagar em outro PC)
    await L.admin('mais_um_mes', USU);
    await w.evaluate(() => window.cc.sync.agora());
    await w.waitForTimeout(1500);
    const faixaVisivel = await w.evaluate(() => !document.querySelector('.faixa').hidden);
    console.log(faixaVisivel ? 'BUG faixa "vence hoje" continua depois de pago em outro lugar' : 'OK  faixa sumiu sozinha');
    if (faixaVisivel) falhas++;
    // Configurações → Assinatura → Pagar agora: espera 7 s sem pagar
    await w.click('.aba-config'); await w.click('.config-item[data-secao=assinatura]');
    await w.click('button:has-text("Pagar agora")');
    await L.esperarFase(w, 'pagamento');
    await w.waitForTimeout(7000);
    const falso = await w.$$eval('text=Pagamento confirmado', (l) => l.length);
    await L.foto(w, 'p01-pagar-agora-sem-pagar');
    console.log(falso ? 'BUG "Pagamento confirmado" apareceu sem nenhum pagamento' : 'OK  não confirmou sem pagar');
    if (falso) falhas++;
    console.log('ERROS DE CONSOLE:', w.erros);
    assert.strictEqual(falhas, 0);
  } catch (e) {
    console.error('FALHOU:', e.message);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
})();
