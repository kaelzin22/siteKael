'use strict';
// Vencimento AO VIVO no app real: com o app aberto (cada aba, modal aberto digitando), o admin faz a conta
// vencer (definir_vencimento ontem / bloquear) → o app trava e vai para o pagamento; pagar → libera na hora.
// Uso: QA_USU=<conta já paga, com perfis, aberta antes em ud-jornada-<QA_USU>> xvfb-run -a node test/e2e/qa-fluxo-vencimento.js
const L = require('./qa-fluxo-lib');
const assert = require('node:assert');

const USU = process.env.QA_USU;
const SENHA = process.env.QA_SENHA || 'senha123';
const ontem = () => { const d = new Date(Date.now() - 3 * 3600e3 - 86400e3); return d.toISOString().slice(0, 10); };
const tempos = [];

(async () => {
  const { app, w } = await L.abrir('jornada-' + USU);
  try {
    await w.click(`.perfil-circulo[data-usuario="${USU}"]`);
    await w.fill('.modal-login [name=senha]', SENHA);
    await w.keyboard.press('Enter');
    await L.esperarFase(w, 'perfis');
    await w.click('.perfil-circulo >> nth=0');
    await L.esperarFase(w, 'app');

    const cenarios = [
      ['home', async () => { await w.click('.aba[data-aba=home]'); await w.fill('[name=cliente]', 'digitando...'); }],
      ['pesquisa', async () => { await w.click('.aba[data-aba=pesquisa]'); }],
      ['estoque', async () => { await w.click('.aba[data-aba=estoque]'); }],
      ['configuracoes/assinatura', async () => { await w.click('.aba-config'); await w.click('.config-item[data-secao=assinatura]'); }],
      ['modal perfil aberto digitando', async () => { await w.click('.aba-config'); await w.click('.config-item[data-secao=perfis]'); await w.click('.perfil-linha button:has-text("Renomear") >> nth=0'); await w.fill('.modal [name=nome]', 'Nome pela metade'); }],
    ];
    for (const [nome, preparar] of cenarios.filter(([n]) => !process.env.QA_CENARIO || n.includes(process.env.QA_CENARIO))) {
      await preparar();
      await w.waitForTimeout(300);
      const acao = nome.includes('modal') ? 'bloquear' : 'definir_vencimento';
      const r = await L.admin(acao, USU, acao === 'definir_vencimento' ? { pago_ate: ontem() } : {});
      assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
      const tTrava = await L.esperarFase(w, 'pagamento', 45000);
      await w.waitForTimeout(400);
      assert.strictEqual(await w.evaluate(() => document.querySelectorAll('.modal-fundo').length), 0, 'nenhum modal aberto por cima do pagamento');
      await w.waitForSelector('.pag-alerta:has-text("travado")');
      await w.waitForSelector('.pag-status');
      console.log('   título da tela:', await w.textContent('.pag-titulo h1'));
      if (nome === 'home') await L.foto(w, 'v01-travado');
      // as funções do núcleo recusam
      const recusa = await w.evaluate(() => window.cc.cortes.pesquisar({}).then(() => 'aceitou', (e) => e.codigo));
      assert.strictEqual(recusa, 'ASSINATURA_INATIVA');
      // pagar (bloqueada precisa desbloquear: admin "mais um mês"; senão simular pelo botão)
      let tLib;
      if (acao === 'bloquear') {
        const t0 = Date.now();
        await L.admin('desbloquear', USU);
        await L.admin('mais_um_mes', USU);
        await L.esperarFase(w, 'app', 20000); tLib = Date.now() - t0;
      } else {
        await w.waitForSelector('button:has-text("Simular pagamento (teste)")');
        const t0 = Date.now();
        await w.click('button:has-text("Simular pagamento (teste)")');
        await w.waitForSelector('text=Pagamento confirmado', { timeout: 10000 });
        const tConf = Date.now() - t0;
        await L.esperarFase(w, 'app', 10000); tLib = `${tConf} (confirmado) / ${Date.now() - t0} (de volta ao app)`;
      }
      tempos.push({ cenario: nome, acao, travou_ms: tTrava, liberou_ms: tLib });
      console.log('OK ', nome, '| travou em', tTrava, 'ms | liberou em', tLib, 'ms');
      assert.ok(await w.evaluate(() => !!document.querySelector('.barra-perfil-nome')), 'voltou ao app com o perfil');
    }
    console.log(JSON.stringify(tempos, null, 1));
    console.log('ERROS DE CONSOLE:', w.erros);
    assert.deepStrictEqual(w.erros, []);
  } catch (e) {
    await L.foto(w, 'v99-falha').catch(() => {});
    console.error('FALHOU:', e);
    console.log('ERROS DE CONSOLE:', w.erros);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
})();
