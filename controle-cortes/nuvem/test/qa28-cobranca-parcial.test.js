'use strict';
// QA 28 — conferência das decisões da QA 27:
// 1) "Pagar" de novo reaproveita a cobrança em aberto só do MESMO CPF/CNPJ digitado (antes valia o último CPF da conta:
//    Pix do CPF A, boleto do CPF B e Pix do CPF B devolvia o Pix do CPF A, com o nome de outro pagador);
// 2) muitos cliques juntos, de 2 computadores, com o Asaas lento → 1 cobrança só; erro do Asaas não deixa nada preso;
// 3) "estorno em processamento" que chega DEPOIS do reembolso parcial (fila fora de ordem) não trava para sempre quem pagou.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');
const { MSG_ESTORNADO } = require('../lib/auth');

const CPF = '52998224725', CPF2 = '11144477735';
const em = (d) => Date.parse(d + '-03:00');

function asaasLento(chamadas, op) {
  return async (url, o) => {
    const corpo = o.body ? JSON.parse(o.body) : null;
    chamadas.push({ url, corpo });
    await new Promise((r) => setTimeout(r, 25));
    const ok = (x) => ({ ok: true, status: 200, json: async () => x });
    if (url.endsWith('/customers')) return ok({ id: `q28_cus_${chamadas.length}` });
    if (url.endsWith('/payments')) {
      if (op.falhar > 0) { op.falhar--; return { ok: false, status: 500, json: async () => ({}) }; }
      return ok({ id: `q28_pay_${chamadas.length}` });
    }
    if (url.endsWith('/pixQrCode')) return ok({ payload: 'PIX' + chamadas.length, encodedImage: 'x' });
    return ok({ identificationField: '123' });
  };
}

async function cenario(t, extra = {}) {
  const chamadas = [];
  const op = { falhar: 0 };
  const n = await subirNuvem({ asaasApiKey: '$aact_x', asaasBaseUrl: 'https://sandbox.asaas.falso/v3', fetch: asaasLento(chamadas, op), ...extra });
  t.after(() => n.fechar());
  n.relogio.deslocamentoMs = em('2027-01-31T12:00:00') - Date.now();
  let seq = 0;
  const webhook = (event, id) => n.chamar('POST', '/v1/webhooks/asaas', {
    corpo: { id: `evt28_${++seq}`, event, payment: { id, value: 89.9 } }, headers: { 'asaas-access-token': 'token-webhook-teste' },
  });
  const gerar = (tok, forma = 'PIX', cpf = CPF) => n.chamar('POST', '/v1/pagamento', { token: tok, corpo: { forma, cpf_cnpj: cpf, nome: 'Fulano' } });
  const criadas = () => chamadas.filter((c) => c.url.endsWith('/payments')).length;
  const banco = (s) => n.nuvem.ctx.db.prepare('SELECT status, pago_ate, estornado_em FROM contas WHERE id = ?').get(s.conta.id);
  const sync = (s) => n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
  return { n, op, webhook, gerar, criadas, banco, sync };
}

test('a cobrança reaproveitada é sempre a do MESMO CPF/CNPJ digitado agora', async (t) => {
  const { n, gerar, criadas } = await cenario(t);
  const s = await n.registrar();
  const pixA = (await gerar(s.access_token, 'PIX', CPF)).dados.cobranca_id;
  const bolB = (await gerar(s.access_token, 'BOLETO', CPF2)).dados.cobranca_id;
  const pixB = (await gerar(s.access_token, 'PIX', CPF2)).dados.cobranca_id;
  assert.notEqual(pixB, pixA, 'antes: o Pix do CPF A voltava para quem digitou o CPF B');
  assert.equal(criadas(), 3);
  assert.equal((await gerar(s.access_token, 'BOLETO', CPF2)).dados.cobranca_id, bolB);
  assert.equal((await gerar(s.access_token, 'PIX', CPF2)).dados.cobranca_id, pixB);
  assert.equal((await gerar(s.access_token, 'PIX', CPF)).dados.cobranca_id, pixA, 'o Pix do CPF A continua sendo o do CPF A');
  assert.notEqual((await gerar(s.access_token, 'BOLETO', CPF)).dados.cobranca_id, bolB);
  assert.equal(criadas(), 4);
});

test('10 cliques juntos de 2 computadores (Asaas lento) → 1 cobrança; outra conta ao mesmo tempo tem a dela', async (t) => {
  const { n, gerar, criadas } = await cenario(t);
  const s = await n.registrar();
  const outroPc = (await n.entrar(s.conta.usuario, 'segredo123')).dados.access_token;
  const b = await n.registrar();
  const toks = [s.access_token, outroPc];
  const rs = await Promise.all([...Array.from({ length: 10 }, (_, i) => gerar(toks[i % 2])), gerar(b.access_token), gerar(b.access_token)]);
  assert.ok(rs.every((r) => r.status === 200));
  const daA = new Set(rs.slice(0, 10).map((r) => r.dados.cobranca_id));
  assert.equal(daA.size, 1);
  assert.equal(rs[10].dados.cobranca_id, rs[11].dados.cobranca_id);
  assert.ok(!daA.has(rs[10].dados.cobranca_id), 'conta A nunca recebe a cobrança da conta B');
  assert.equal(criadas(), 2);
  const mix = await Promise.all(['BOLETO', 'BOLETO', 'BOLETO'].map((f, i) => gerar(toks[i % 2], f)));
  assert.equal(new Set(mix.map((r) => r.dados.cobranca_id)).size, 1);
  assert.equal(criadas(), 3);
});

test('erro do Asaas no 1º clique: os que esperavam criam UMA cobrança e nada fica preso', async (t) => {
  const { n, op, gerar, criadas } = await cenario(t);
  const s = await n.registrar();
  op.falhar = 1;
  const rs = await Promise.all([gerar(s.access_token), gerar(s.access_token), gerar(s.access_token)]);
  assert.equal(rs[0].status, 502);
  assert.equal(rs[0].dados.codigo, 'ERRO_PAGAMENTO');
  assert.equal(new Set(rs.slice(1).map((r) => r.dados.cobranca_id)).size, 1);
  assert.equal(n.nuvem.ctx.db.prepare('SELECT COUNT(*) AS q FROM cobrancas WHERE conta_id = ?').get(s.conta.id).q, 1);
  assert.equal(criadas(), 2, 'a que falhou + a criada');
  assert.equal(n.nuvem.ctx.cobrancasEmAndamento.size, 0, 'a fila esvazia');
});

test('o limite de cobranças por hora continua contando cada clique', async (t) => {
  const { n, gerar, criadas } = await cenario(t, { limitePagamento: 3 });
  const s = await n.registrar();
  const rs = await Promise.all(Array.from({ length: 5 }, () => gerar(s.access_token)));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 200, 200, 429, 429]);
  assert.equal(criadas(), 1);
});

test('"estorno em processamento" que chega DEPOIS do reembolso parcial não trava quem pagou; estorno total depois trava', async (t) => {
  const { n, webhook, gerar, banco, sync } = await cenario(t);
  // pago → parcial → "em processamento" atrasado
  const s = await n.registrar();
  const p = (await gerar(s.access_token)).dados.cobranca_id;
  await webhook('PAYMENT_RECEIVED', p);
  await webhook('PAYMENT_PARTIALLY_REFUNDED', p);
  await webhook('PAYMENT_REFUND_IN_PROGRESS', p);
  assert.equal(banco(s).pago_ate, '2027-03-02', 'antes: travado para sempre (nada destravava)');
  assert.equal((await sync(s)).status, 200);
  // depois o resto (estorno total): trava na hora
  await webhook('PAYMENT_REFUNDED', p);
  assert.equal(banco(s).pago_ate, null);
  assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO);

  // parcial e "em processamento" ANTES do aviso de pagamento: o pagamento credita quando chega
  const s2 = await n.registrar();
  const p2 = (await gerar(s2.access_token)).dados.cobranca_id;
  await webhook('PAYMENT_PARTIALLY_REFUNDED', p2);
  await webhook('PAYMENT_REFUND_IN_PROGRESS', p2);
  await webhook('PAYMENT_RECEIVED', p2);
  assert.equal(banco(s2).pago_ate, '2027-03-02', 'antes: o pagamento nunca creditava');

  // parcial → contestação: trava; contestação ganha: volta
  const s3 = await n.registrar();
  const p3 = (await gerar(s3.access_token)).dados.cobranca_id;
  await webhook('PAYMENT_RECEIVED', p3);
  await webhook('PAYMENT_PARTIALLY_REFUNDED', p3);
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', p3);
  assert.equal((await sync(s3)).dados.erro, MSG_ESTORNADO);
  await webhook('PAYMENT_REFUND_IN_PROGRESS', p3); // atrasado do parcial: não pode prender a conta depois da vitória
  await webhook('PAYMENT_AWAITING_CHARGEBACK_REVERSAL', p3);
  assert.equal(banco(s3).pago_ate, '2027-03-02');
  assert.equal((await sync(s3)).status, 200);

  // na ordem certa continua igual: "em processamento" trava, o parcial destrava
  const s4 = await n.registrar();
  const p4 = (await gerar(s4.access_token)).dados.cobranca_id;
  await webhook('PAYMENT_RECEIVED', p4);
  await webhook('PAYMENT_REFUND_IN_PROGRESS', p4);
  assert.equal((await sync(s4)).dados.erro, MSG_ESTORNADO);
  await webhook('PAYMENT_PARTIALLY_REFUNDED', p4);
  assert.equal((await sync(s4)).status, 200);
});
