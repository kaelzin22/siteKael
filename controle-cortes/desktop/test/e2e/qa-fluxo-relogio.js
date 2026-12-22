'use strict';
// Vencimento NATURAL (licença local expira em valido_ate) no app real, online e OFFLINE, adiantando o relógio
// do processo main (Date) do Electron. Também: abrir o app com a conta já vencida (online e offline).
// A nuvem é acessada por um proxy TCP local (porta 4151) que o teste derruba para simular "sem internet".
const net = require('node:net');
const L = require('./qa-fluxo-lib');
const assert = require('node:assert');

const USU = process.env.QA_USU;
const SENHA = process.env.QA_SENHA || 'senha123';
const PORTA_PROXY = 4151;
const ontem = () => new Date(Date.now() - 3 * 3600e3 - 86400e3).toISOString().slice(0, 10);

let servidor = null; const conexoes = new Set();
function ligarProxy() {
  servidor = net.createServer((c) => {
    const s = net.connect(L.URL_NUVEM.split(':').pop() * 1, '127.0.0.1');
    conexoes.add(c); conexoes.add(s);
    c.pipe(s); s.pipe(c);
    const fim = () => { c.destroy(); s.destroy(); conexoes.delete(c); conexoes.delete(s); };
    c.on('error', fim); s.on('error', fim); c.on('close', fim); s.on('close', fim);
  });
  return new Promise((r) => servidor.listen(PORTA_PROXY, '127.0.0.1', r));
}
function desligarProxy() { for (const c of conexoes) c.destroy(); return new Promise((r) => servidor.close(() => r())); }

/** Adianta (ou volta) o relógio do processo main em `deslocMs`. */
const mudarRelogio = (app, deslocMs) => app.evaluate((_e, d) => {
  if (!globalThis.__DateReal) globalThis.__DateReal = Date;
  const Real = globalThis.__DateReal;
  if (!d) { globalThis.Date = Real; return; }
  class Falso extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + d); } static now() { return Real.now() + d; } }
  globalThis.Date = Falso;
}, deslocMs);

async function entrarPelaTela(w) {
  const circ = await w.$(`.perfil-circulo[data-usuario="${USU}"]`);
  if (circ) {
    await circ.click();
    await w.fill('.modal-login [name=senha]', SENHA);
  } else {
    await w.click('.opcao:has-text("Entrar")');
    await w.fill('[name=usuario]', USU);
    await w.fill('[name=senha]', SENHA);
  }
  await w.keyboard.press('Enter');
}

(async () => {
  await ligarProxy();
  let { app, w } = await L.abrir('relogio-' + USU, { env: { CC_NUVEM_URL: 'http://localhost:' + PORTA_PROXY } });
  try {
    await entrarPelaTela(w);
    await L.esperarFase(w, 'perfis');
    await w.click('.perfil-circulo >> nth=0');
    await L.esperarFase(w, 'app');
    const pagoAte = await w.evaluate(() => window.UI.app.estado.login.conta.pago_ate);
    const validoAte = Date.parse(pagoAte + 'T23:59:59.999-03:00');
    console.log('pago_ate', pagoAte);

    // ---- A) online: relógio a 10 s do vencimento → o timer do núcleo trava na hora
    await mudarRelogio(app, validoAte - Date.now() - 10_000);
    const t0 = Date.now();
    await w.evaluate(() => window.cc.sync.agora().catch(() => {})); // reavalia → reagenda o timer com o relógio novo
    const ms = await L.esperarFase(w, 'pagamento', 40_000);
    const atraso = Date.now() - t0 - 10_000;
    console.log(`OK  A) online: travou ${atraso} ms depois do instante do vencimento`);
    assert.ok(atraso < 2000, 'travou perto do instante do vencimento: ' + atraso);
    await L.foto(w, 'r01-venceu-online');

    // relógio volta ao normal → a consulta de 5 s vê que está pago e libera sozinho
    let t1 = Date.now();
    await mudarRelogio(app, 0);
    await L.esperarFase(w, 'app', 20_000);
    console.log(`OK  relógio corrigido → liberou sozinho em ${Date.now() - t1} ms`);

    // ---- B) offline: sem internet, a licença local vence no instante de valido_ate
    await desligarProxy();
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await w.waitForSelector('.sync-off', { timeout: 15_000 });
    await mudarRelogio(app, validoAte - Date.now() - 8_000);
    const t2 = Date.now();
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(w, 'pagamento', 40_000);
    const atrasoOff = Date.now() - t2 - 8_000;
    console.log(`OK  B) offline: travou ${atrasoOff} ms depois do instante do vencimento`);
    assert.ok(atrasoOff < 2000);
    await w.waitForTimeout(1500);
    await L.foto(w, 'r02-venceu-offline');
    // tenta usar pela ponte: recusa
    assert.strictEqual(await w.evaluate(() => window.cc.cortes.criar({ cliente: 'x', referencia: 'y', total_pecas: 1 }).then(() => 'ok', (e) => e.codigo)), 'ASSINATURA_INATIVA');
    // internet volta e relógio certo → libera sozinho
    await mudarRelogio(app, 0);
    t1 = Date.now();
    await ligarProxy();
    await L.esperarFase(w, 'app', 25_000);
    console.log(`OK  internet voltou → liberou sozinho em ${Date.now() - t1} ms`);

    // ---- C) abrir o app com a conta já vencida (online)
    await app.close();
    assert.strictEqual((await L.admin('definir_vencimento', USU, { pago_ate: ontem() })).status, 200);
    ({ app, w } = await L.abrir('relogio-' + USU, { env: { CC_NUVEM_URL: 'http://localhost:' + PORTA_PROXY } }));
    await entrarPelaTela(w);
    await L.esperarFase(w, 'pagamento');
    await w.waitForSelector('.pag-status');
    console.log('OK  C) abrir já vencida → pagamento:', (await w.textContent('.pag-status')).replace(/\s+/g, ' '));
    await L.foto(w, 'r03-abrir-vencida');

    // ---- D) abrir já vencida e SEM internet: não abre (licença local vencida)
    await w.click('button:has-text("Sair da conta")');
    await L.esperarFase(w, 'inicial');
    await desligarProxy();
    await entrarPelaTela(w);
    await w.waitForSelector('.modal-login .msg-erro:not([hidden])');
    console.log('OK  D) offline + vencida →', await w.textContent('.modal-login .msg-erro'));
    await w.keyboard.press('Escape');
    await ligarProxy();

    // paga (simular) para deixar a conta em dia
    await entrarPelaTela(w);
    await L.esperarFase(w, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(w, 'perfis', 15_000);
    console.log('OK  simular na tela → escolha de perfil');
    console.log('ERROS DE CONSOLE:', w.erros);
    assert.deepStrictEqual(w.erros, []);
  } catch (e) {
    await L.foto(w, 'r99-falha').catch(() => {});
    console.error('FALHOU:', e);
    console.log('ERROS DE CONSOLE:', w.erros);
    process.exitCode = 1;
  } finally {
    await app.close().catch(() => {});
    await desligarProxy().catch(() => {});
  }
})();
