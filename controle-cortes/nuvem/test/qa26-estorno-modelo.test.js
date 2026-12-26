'use strict';
// QA 26 — estorno comparado com um modelo independente das regras (sequências aleatórias de webhooks, ações do admin e
// saltos de relógio contra a nuvem real). Casos que o modelo achou: o estorno tirava dias que o pagamento estornado já
// não dava mais (mês que já tinha passado, mês apagado pelo admin, dias anteriores ao "+1 mês" do admin, mês devolvido
// depois) — cliente com mês pago ou mês dado pelo admin travado com "Pagamento estornado".
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');
const { MSG_ESTORNADO } = require('../lib/auth');

const CPF = '52998224725';
// Relógio fixo (meio-dia de Brasília) para as contas de mês não dependerem do dia em que o teste roda.
// QA 27 (decisão do dono): cada mês pago / "+1 mês" do admin = 30 dias (01/03 → 31/03); datas abaixo atualizadas.
const em = (dataHora) => Date.parse(dataHora + '-03:00');

async function cenario(t) {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const irPara = (dataHora) => { n.relogio.deslocamentoMs = em(dataHora) - Date.now(); };
  irPara('2027-03-01T12:00:00');
  let seq = 0;
  const webhook = (event, pagamentoId) => n.chamar('POST', '/v1/webhooks/asaas', {
    corpo: { id: `evt26_${++seq}`, event, payment: { id: pagamentoId, value: 89.9 } },
    headers: { 'asaas-access-token': 'token-webhook-teste' },
  });
  const registrar = async () => {
    const device = n.novoDevice();
    const s = await n.registrar({ device_id: device });
    s.device = device;
    return s;
  };
  // Entra de novo (o relógio pulou: o token de 15 min venceu) e sincroniza.
  const sync = async (s) => {
    const e = await n.entrar(s.conta.usuario, 'segredo123', s.device);
    return n.chamar('GET', '/v1/sync?desde=0', { token: e.dados.access_token });
  };
  const pagar = async (s) => {
    const e = await n.entrar(s.conta.usuario, 'segredo123', s.device);
    const id = (await n.chamar('POST', '/v1/pagamento', { token: e.dados.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } })).dados.cobranca_id;
    await webhook('PAYMENT_RECEIVED', id);
    return id;
  };
  const banco = (s) => n.nuvem.ctx.db.prepare('SELECT status, pago_ate, teste_ate, estornado_em FROM contas WHERE id = ?').get(s.conta.id);
  const admin = async (s, corpo) => assert.equal((await n.acaoAdmin(s.conta.id, corpo)).status, 200);
  return { n, irPara, webhook, registrar, sync, pagar, banco, admin };
}

test('contestação de um mês que JÁ PASSOU não tira o mês dado depois pelo admin (+1 mês ou definir vencimento)', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco, admin } = await cenario(t);
  const s = await registrar();
  const pid = await pagar(s); // 01/03 → 31/03
  assert.equal(banco(s).pago_ate, '2027-03-31');
  irPara('2027-04-10T12:00:00'); // venceu
  await admin(s, { acao: 'mais_um_mes' }); // o admin libera: 10/04 → 10/05 (30 dias)
  irPara('2027-04-12T12:00:00');
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', pid); // contestação do mês de março, que já tinha passado
  assert.equal(banco(s).pago_ate, '2027-05-10', 'antes: 09/04 — o mês do admin perdia 31 dias e a conta travava');
  assert.equal(banco(s).estornado_em, null);
  assert.equal((await sync(s)).status, 200);

  irPara('2027-03-01T12:00:00');
  const s2 = await registrar();
  const p2 = await pagar(s2);
  irPara('2027-04-10T12:00:00');
  await admin(s2, { acao: 'definir_vencimento', pago_ate: '2027-05-20' });
  await webhook('PAYMENT_REFUNDED', p2);
  assert.equal(banco(s2).pago_ate, '2027-05-20');
  assert.equal((await sync(s2)).status, 200);
});

test('admin dá +1 mês no fim do mês pago e o pagamento é estornado: o mês do admin conta a partir do dia em que ele deu', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco, admin } = await cenario(t);
  const s = await registrar();
  const pid = await pagar(s); // 01/03 → 31/03
  irPara('2027-03-25T12:00:00');
  await admin(s, { acao: 'mais_um_mes' }); // 31/03 → 30/04
  irPara('2027-03-26T12:00:00');
  await webhook('PAYMENT_REFUNDED', pid);
  // sai o que faltava do mês estornado; o mês do admin fica, contado do dia em que ele deu (25/03 → 24/04)
  assert.equal(banco(s).pago_ate, '2027-04-24', 'antes: 31/03 — tirava também os dias de março que já tinham passado');
  assert.equal((await sync(s)).status, 200);
});

test('admin apagou o mês (vencimento no passado), cliente pagou de novo e chega a contestação do mês apagado: o mês novo fica', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco, admin } = await cenario(t);
  const s = await registrar();
  const antigo = await pagar(s); // 01/03 → 31/03
  await admin(s, { acao: 'definir_vencimento', pago_ate: '2027-02-20' }); // o admin tira o mês
  irPara('2027-03-02T12:00:00');
  await pagar(s); // paga de novo: 02/03 → 01/04
  assert.equal(banco(s).pago_ate, '2027-04-01');
  irPara('2027-03-03T12:00:00');
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', antigo);
  assert.equal(banco(s).pago_ate, '2027-04-01', 'antes: 02/03 — o mês que ele acabou de pagar sumia');
  assert.equal((await sync(s)).status, 200);
});

// QA 27: o mês devolvido volta ao LUGAR dele (01/03 → 31/03), não "do dia em que voltou" (isso dava dias de graça).
test('mês devolvido (estorno negado) e depois estorno do OUTRO pagamento: o mês devolvido fica no lugar dele', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco } = await cenario(t);
  const s = await registrar();
  const p1 = await pagar(s); // 01/03 → 31/03
  const p2 = await pagar(s); // 31/03 → 30/04
  irPara('2027-03-05T12:00:00');
  await webhook('PAYMENT_REFUND_IN_PROGRESS', p1); // recontado: p2 vale 01/03 → 31/03
  assert.equal(banco(s).pago_ate, '2027-03-31');
  await webhook('PAYMENT_REFUND_DENIED', p1); // p1 volta ao lugar dele (01/03 → 31/03) e p2 fica 31/03 → 30/04
  assert.equal(banco(s).pago_ate, '2027-04-30');
  await webhook('PAYMENT_REFUNDED', p2);
  assert.equal(banco(s).pago_ate, '2027-03-31', 'QA 26: 31/03 (perdia dias); QA 26 → 27: 05/04 (5 dias de graça)');
  assert.equal((await sync(s)).status, 200);
});

test('estorno que não tira o acesso não acaba com o teste grátis; estorno de mês que já passou não trava o teste do admin', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco, admin } = await cenario(t);
  const s = await registrar();
  await pagar(s);
  const p2 = await pagar(s); // até 30/04
  irPara('2027-04-29T12:00:00');
  await admin(s, { acao: 'teste_gratis', horas: 72 }); // até 02/05 12h (passa do fim do mês pago)
  const teste = banco(s).teste_ate;
  await webhook('PAYMENT_REFUNDED', p2);
  // sem o 2º mês (31/03 → 30/04) a conta venceu em 31/03: o estorno tirou o acesso pago e o teste em andamento acaba junto
  // (como na QA 24: o estorno não deixa o teste "por baixo" do mês estornado).
  assert.equal(banco(s).pago_ate, '2027-03-31');
  assert.notEqual(banco(s).teste_ate, teste);
  assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO);

  irPara('2027-03-01T12:00:00');
  const s2 = await registrar();
  await pagar(s2);
  const q2 = await pagar(s2); // até 30/04
  irPara('2027-03-31T12:00:00');
  await admin(s2, { acao: 'teste_gratis', horas: 72 });
  const teste2 = banco(s2).teste_ate;
  await webhook('PAYMENT_REFUNDED', q2); // continua pago até 31/03: o teste (até 03/04) fica
  assert.equal(banco(s2).pago_ate, '2027-03-31');
  assert.equal(banco(s2).teste_ate, teste2, 'antes: o teste sumia sem aviso mesmo com dias pagos');
  irPara('2027-04-02T12:00:00');
  assert.equal((await sync(s2)).status, 200, 'dias do teste depois do fim do mês pago');

  irPara('2027-03-01T12:00:00');
  const s3 = await registrar();
  const r1 = await pagar(s3); // 01/03 → 31/03
  irPara('2027-04-10T12:00:00'); // venceu
  await admin(s3, { acao: 'teste_gratis', horas: 48 });
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', r1); // contestação do mês de março, que já tinha passado
  assert.equal(banco(s3).estornado_em, null);
  assert.equal((await sync(s3)).status, 200, 'antes: o teste dado pelo admin acabava na hora');
});

test('contestação ganha chega ANTES de todos os outros avisos do pagamento: o aviso de contestação atrasado não trava quem pagou', async (t) => {
  const { n, webhook, registrar, sync, banco } = await cenario(t);
  for (const ordem of [
    ['PAYMENT_AWAITING_CHARGEBACK_REVERSAL', 'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_RECEIVED'],
    ['PAYMENT_AWAITING_CHARGEBACK_REVERSAL', 'PAYMENT_RECEIVED', 'PAYMENT_CHARGEBACK_DISPUTE'],
  ]) {
    const s = await registrar();
    const e = await n.entrar(s.conta.usuario, 'segredo123', s.device);
    const id = (await n.chamar('POST', '/v1/pagamento', { token: e.dados.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } })).dados.cobranca_id;
    for (const ev of ordem) await webhook(ev, id);
    assert.equal(banco(s).pago_ate, '2027-03-31', ordem.join(' → ') + ': antes ficava travado (nada guardava a vitória)');
    assert.equal((await sync(s)).status, 200);
  }
  // reembolso continua valendo depois da vitória na contestação (o dinheiro voltou ao cliente)
  const s = await registrar();
  const e = await n.entrar(s.conta.usuario, 'segredo123', s.device);
  const id = (await n.chamar('POST', '/v1/pagamento', { token: e.dados.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } })).dados.cobranca_id;
  for (const ev of ['PAYMENT_AWAITING_CHARGEBACK_REVERSAL', 'PAYMENT_REFUNDED', 'PAYMENT_RECEIVED']) await webhook(ev, id);
  assert.equal(banco(s).pago_ate, null);
});

test('histórico que não bate (banco antigo sem o registro do admin): o estorno tira pelo menos o mês que o pagamento deu', async (t) => {
  const { n, irPara, webhook, registrar, pagar, banco } = await cenario(t);
  const s = await registrar();
  const pid = await pagar(s); // 01/03 → 31/03
  // vencimento mudado sem registro (como num banco de antes da QA 24)
  n.nuvem.ctx.db.prepare("UPDATE contas SET pago_ate = '2027-05-01' WHERE id = ?").run(s.conta.id);
  irPara('2027-03-02T12:00:00');
  await webhook('PAYMENT_REFUNDED', pid);
  assert.equal(banco(s).pago_ate, '2027-04-01', 'tira os 30 dias do mês estornado (01/05 − 30 dias), nunca menos');
});
