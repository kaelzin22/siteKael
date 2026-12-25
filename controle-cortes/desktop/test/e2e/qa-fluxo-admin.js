'use strict';
// Admin pela interface (mickael2254) com o app do CLIENTE aberto em outra instância: ações com senha errada
// (nada muda) e certa; o app do cliente trava/libera de verdade. Mede os tempos.
const L = require('./qa-fluxo-lib');
const assert = require('node:assert');

const USU = process.env.QA_USU;
const SENHA = process.env.QA_SENHA || 'senha123';
const ok = (t) => console.log('OK  ' + t);
const ontemBr = () => { const d = new Date(Date.now() - 3 * 3600e3 - 86400e3); return d.toISOString().slice(0, 10).split('-').reverse().join('/'); };

async function statusCliente() {
  const l = await L.admin('observacao', USU, { observacao: 'qa' }); // a resposta é o cliente
  return l.corpo;
}

(async () => {
  const C = await L.abrir('jornada-' + USU); // cliente
  const A = await L.abrir('admin');          // admin
  const c = C.w, a = A.w;
  try {
    // cliente entra
    await c.click(`.perfil-circulo[data-usuario="${USU}"]`);
    await c.fill('.modal-login [name=senha]', SENHA); await c.keyboard.press('Enter');
    await L.esperarFase(c, 'perfis'); await c.click('.perfil-circulo >> nth=0'); await L.esperarFase(c, 'app');
    assert.strictEqual(await c.$$eval('.aba[data-aba=clientes]', (l) => l.length), 0, 'cliente não vê Clientes');
    assert.strictEqual(await c.evaluate(() => window.cc.admin.clientes().then(() => 'ok', (e) => e.codigo)), 'PROIBIDO');
    assert.strictEqual(await c.evaluate(() => { window.UI.app.irPara('clientes'); return window.UI.app.estado.aba; }), 'home');
    ok('cliente: sem aba Clientes, cc.admin.clientes() → PROIBIDO, irPara("clientes") cai na Home');

    // admin entra
    const circ = await a.$('.perfil-circulo[data-usuario="mickael2254"]');
    if (circ) { await circ.click(); await a.fill('.modal-login [name=senha]', 'mickael2254'); }
    else { await a.click('.opcao:has-text("Entrar")'); await a.fill('[name=usuario]', 'mickael2254'); await a.fill('[name=senha]', 'mickael2254'); }
    await a.keyboard.press('Enter');
    await L.esperarFase(a, 'perfis'); await a.click('.perfil-circulo >> nth=0'); await L.esperarFase(a, 'app');
    await a.click('.aba[data-aba=clientes]');
    await a.fill('.busca-admin input', USU);
    const linha = `.tabela-linha:has-text("@${USU}")`;
    await a.waitForSelector(linha);
    await L.foto(a, 'a01-clientes');
    console.log('   layout clientes 1366:', await L.problemasLayout(a));
    ok('admin: aba Clientes visível, busca encontra o cliente');

    // senha errada → nada muda
    const antes = await statusCliente();
    await a.click(`${linha} button:has-text("Bloquear")`);
    await a.fill('.modal [name=senha_admin]', 'errada');
    await a.keyboard.press('Enter');
    await a.waitForSelector('.modal .msg-erro:has-text("Nada foi alterado")');
    const depois = await statusCliente();
    assert.strictEqual(depois.status, antes.status); assert.strictEqual(depois.pago_ate, antes.pago_ate);
    // senha vazia
    await a.fill('.modal [name=senha_admin]', '');
    await a.keyboard.press('Enter');
    await a.waitForSelector('.modal .msg-erro:has-text("Digite sua senha")');
    ok('ação com senha errada/vazia: erro no modal e a conta não muda');

    // bloquear com a senha certa → cliente trava
    await a.fill('.modal [name=senha_admin]', 'mickael2254');
    let t0 = Date.now();
    await a.keyboard.press('Enter');
    await L.esperarToast(a, 'bloqueada');
    await L.esperarFase(c, 'pagamento', 45000);
    const tBloq = Date.now() - t0;
    await c.waitForSelector('.pag-status');
    console.log('   cliente travado mostra:', (await c.textContent('.pag-status')).replace(/\s+/g, ' '));
    await L.foto(c, 'a02-cliente-bloqueado');
    ok(`bloquear (senha certa) → app do cliente travou em ${tBloq} ms`);

    // desbloquear → cliente libera sozinho
    await a.waitForSelector(`${linha} button:has-text("Desbloquear")`);
    await a.click(`${linha} button:has-text("Desbloquear")`);
    await a.fill('.modal [name=senha_admin]', 'mickael2254');
    t0 = Date.now();
    await a.keyboard.press('Enter');
    await L.esperarFase(c, 'app', 20000);
    ok(`desbloquear → app do cliente liberou sozinho em ${Date.now() - t0} ms`);

    // definir vencimento (ontem) pela interface → trava
    await a.waitForSelector(`${linha} button:has-text("Bloquear")`);
    await a.click(`${linha} .btn-icone`);
    await a.click('.modal .opcao:has-text("Definir vencimento")');
    await a.fill('.modal .data-txt', '');
    await a.type('.modal .data-txt', ontemBr().replace(/\//g, ''));
    await a.fill('.modal [name=senha_admin]', 'mickael2254');
    t0 = Date.now();
    await a.keyboard.press('Enter');
    // 10 s (5 s às vezes não bastava com a nuvem ocupada pelas sincronizações do cliente); se falhar, diz o que o modal mostra.
    await L.esperarToast(a, 'Vencimento atualizado', 10000).catch(async (e) => {
      const diag = await a.evaluate(() => ({ modal: (document.querySelector('.modal') || {}).innerText, toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent) })).catch(() => null);
      await L.foto(a, 'falha-definir-vencimento').catch(() => {});
      console.log('DIAG definir vencimento: ' + JSON.stringify(diag).slice(0, 600));
      throw e;
    });
    await L.esperarFase(c, 'pagamento', 45000);
    ok(`definir vencimento ontem (dd/mm/aaaa) → cliente travou em ${Date.now() - t0} ms`);
    await a.waitForSelector(`${linha}:has-text("venceu ontem")`);

    // +1 mês → libera
    await a.click(`${linha} button:has-text("+1 mês")`);
    await a.fill('.modal [name=senha_admin]', 'mickael2254');
    t0 = Date.now();
    await a.keyboard.press('Enter');
    await L.esperarFase(c, 'app', 20000);
    ok(`+1 mês → cliente liberou em ${Date.now() - t0} ms`);

    // observação
    await a.click(`${linha} .btn-icone`);
    await a.click('.modal .opcao:has-text("Observação")');
    await a.fill('.modal [name=observacao]', 'Combinou pagar dia 10 — teste de observação bem comprida para ver se quebra o layout da linha da tabela de clientes do admin');
    await a.fill('.modal [name=senha_admin]', 'mickael2254');
    await a.keyboard.press('Enter');
    await L.esperarToast(a, 'Observação salva');
    await a.waitForSelector(`${linha} .conta-obs`);
    await L.foto(a, 'a03-observacao');
    await L.tamanho(A.app, 1024, 768);
    await a.waitForTimeout(400);
    console.log('   layout clientes 1024:', await L.problemasLayout(a));
    await L.foto(a, 'a04-clientes-1024');
    // filtros
    for (const f of ['ativa', 'vencida', 'pendente', 'bloqueada', 'todos']) { await a.click(`.seg-btn[data-v=${f}]`); await a.waitForTimeout(100); }
    // assinatura do admin
    await a.click('.aba-config'); await a.click('.config-item[data-secao=assinatura]');
    await a.waitForSelector('text=Não há mensalidade');
    ok('observação, filtros, Assinatura do admin = sem mensalidade');
    console.log('ERROS cliente:', c.erros, '| admin:', a.erros);
    assert.deepStrictEqual([...c.erros, ...a.erros], []);
  } catch (e) {
    await L.foto(a, 'a99-falha-admin').catch(() => {});
    await L.foto(c, 'a99-falha-cliente').catch(() => {});
    console.error('FALHOU:', e);
    console.log('ERROS cliente:', c.erros, '| admin:', a.erros);
    process.exitCode = 1;
  } finally {
    await C.app.close(); await A.app.close();
  }
})();
