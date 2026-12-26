'use strict';
// QA 27 — a demonstração (renderer/mock-cc.js) segue as decisões do dono como o programa/nuvem: mensalidade de 30 dias
// e "Pagar" de novo devolve a mesma cobrança em aberto. A tela do admin mostra a data do "+1 mês" com 30 dias.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const MOCK = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'mock-cc.js'), 'utf8');
function carregarDemo(busca) {
  const falso = () => new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : falso()), apply: () => falso(), set: () => true });
  const ctx = { console: { ...console, info() {} }, URLSearchParams, Intl, Date, Math, JSON, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
    crypto: require('node:crypto').webcrypto, Error, Object, Array, String, Number, RegExp, Map, Set };
  ctx.window = ctx;
  ctx.location = { search: busca, hash: '', reload() {} };
  ctx.addEventListener = () => {};
  ctx.document = { body: null, addEventListener() {}, createElement: () => falso() };
  vm.createContext(ctx);
  vm.runInContext(MOCK, ctx, { filename: 'mock-cc.js' });
  return ctx.cc;
}
const hojeBr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const mais30 = (d) => new Date(Date.parse(d + 'T00:00:00Z') + 30 * 86400_000).toISOString().slice(0, 10);

test('demonstração: "Pagar" de novo devolve a mesma cobrança; pagar soma 30 dias', async () => {
  const cc = carregarDemo('');
  await cc.entrar({ usuario: 'silva', senha: '123456', manterConectado: false });
  const a = await cc.pagamento.gerar({ forma: 'PIX', cpf_cnpj: '52998224725', nome: 'Fulano' });
  const b = await cc.pagamento.gerar({ forma: 'PIX', cpf_cnpj: '529.982.247-25', nome: 'Fulano' });
  assert.equal(b.cobranca_id, a.cobranca_id);
  assert.equal(b.pix_copia_cola, a.pix_copia_cola);
  const bol = await cc.pagamento.gerar({ forma: 'BOLETO', cpf_cnpj: '52998224725', nome: 'Fulano' });
  assert.notEqual(bol.cobranca_id, a.cobranca_id, 'outra forma: outra cobrança');
  const antes = (await cc.pagamento.estado()).pago_ate;
  const base = antes && antes > hojeBr() ? antes : hojeBr();
  const r = await cc.pagamento.simular();
  assert.equal(r.pago_ate, mais30(base));
  const depois = await cc.pagamento.gerar({ forma: 'PIX', cpf_cnpj: '52998224725', nome: 'Fulano' });
  assert.notEqual(depois.cobranca_id, a.cobranca_id, 'depois de pago: cobrança nova');
});

test('tela do admin: "+1 mês" mostra a data com 30 dias (como a nuvem)', () => {
  const tela = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'telas', 'clientes.js'), 'utf8');
  assert.match(tela, /const novo = somarDias\(base, DIAS_MENSALIDADE\)/);
  assert.doesNotMatch(tela, /somarMeses\(base, 1\)/);
  const util = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'util.js'), 'utf8');
  assert.match(util, /const DIAS_MENSALIDADE = 30;/);
});
