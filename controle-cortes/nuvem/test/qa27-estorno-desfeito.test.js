'use strict';
// QA 27 — estorno negado / contestação ganha devolve o pagamento ao LUGAR dele no histórico (como se nunca tivesse sido
// estornado) e o vencimento é refeito com ele. Antes o mês entrava de novo inteiro a partir do dia do "desfeito": mês de
// 29 dias usados, estornado e devolvido no dia seguinte = quase um mês de graça. Conferido contra o modelo independente.
// Datas com a mensalidade de 30 dias (decisão do dono, QA 27): pago em 01/03 vale até 31/03.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { subirNuvem, apagarNoFim } = require('./ajuda');
const { MSG_ESTORNADO } = require('../lib/auth');

const CPF = '52998224725';
const MSG_INATIVA = 'Assinatura inativa. Regularize o pagamento para continuar.';
const em = (dataHora) => Date.parse(dataHora + '-03:00');

async function cenario(t, opcoes) {
  const n = await subirNuvem(opcoes);
  t.after(() => n.fechar());
  const irPara = (dataHora) => { n.relogio.deslocamentoMs = em(dataHora) - Date.now(); };
  irPara('2027-03-01T12:00:00');
  let seq = 0;
  const webhook = (event, pagamentoId) => n.chamar('POST', '/v1/webhooks/asaas', {
    corpo: { id: `evt27_${++seq}`, event, payment: { id: pagamentoId, value: 89.9 } },
    headers: { 'asaas-access-token': 'token-webhook-teste' },
  });
  const registrar = async () => {
    const device = n.novoDevice();
    const s = await n.registrar({ device_id: device });
    s.device = device;
    return s;
  };
  const sync = async (s) => {
    const e = await n.entrar(s.conta.usuario, 'segredo123', s.device);
    return n.chamar('GET', '/v1/sync?desde=0', { token: e.dados.access_token });
  };
  const cobrar = async (s) => {
    const e = await n.entrar(s.conta.usuario, 'segredo123', s.device);
    return (await n.chamar('POST', '/v1/pagamento', { token: e.dados.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } })).dados.cobranca_id;
  };
  const pagar = async (s) => { const id = await cobrar(s); await webhook('PAYMENT_RECEIVED', id); return id; };
  const banco = (s) => n.nuvem.ctx.db.prepare('SELECT status, pago_ate, teste_ate, estornado_em FROM contas WHERE id = ?').get(s.conta.id);
  const admin = async (s, corpo) => assert.equal((await n.acaoAdmin(s.conta.id, corpo)).status, 200);
  return { n, irPara, webhook, registrar, sync, cobrar, pagar, banco, admin };
}

test('mês com 29 dias usados, estornado e devolvido no dia seguinte: volta só até o vencimento original (sem mês de graça)', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco } = await cenario(t);
  for (const [tira, desfaz] of [['PAYMENT_REFUND_IN_PROGRESS', 'PAYMENT_REFUND_DENIED'], ['PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL']]) {
    irPara('2027-03-01T12:00:00');
    const s = await registrar();
    const pid = await pagar(s); // 01/03 → 31/03
    irPara('2027-03-30T12:00:00');
    await webhook(tira, pid);
    assert.equal(banco(s).pago_ate, null);
    assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO, 'o estorno continua bloqueando na hora');
    irPara('2027-03-31T12:00:00');
    await webhook(desfaz, pid);
    await webhook(desfaz, pid); // repetido (outro id): nada muda
    assert.equal(banco(s).pago_ate, '2027-03-31', `${desfaz}: antes 30/04 (quase um mês de graça)`);
    assert.equal(banco(s).status, 'ativa');
    assert.equal(banco(s).estornado_em, null);
    assert.equal((await sync(s)).status, 200);
    irPara('2027-04-02T12:00:00');
    assert.equal((await sync(s)).dados.erro, MSG_INATIVA, 'vence no dia original: precisa pagar');
  }
});

test('estorno desfeito depois que o mês já passou: o acesso fica como está (precisa pagar), sem a mensagem de estorno', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco } = await cenario(t);
  const s = await registrar();
  const pid = await pagar(s); // 01/03 → 31/03
  irPara('2027-03-20T12:00:00');
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', pid);
  assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO);
  irPara('2027-04-10T12:00:00');
  await webhook('PAYMENT_AWAITING_CHARGEBACK_REVERSAL', pid);
  assert.equal(banco(s).pago_ate, '2027-03-31', 'antes: 10/05 (um mês inteiro de graça)');
  assert.equal(banco(s).status, 'atrasada');
  assert.equal(banco(s).estornado_em, null, 'a contestação foi ganha: não é mais "Pagamento estornado"');
  assert.equal((await sync(s)).dados.erro, MSG_INATIVA);
  // contestação ganha é final: aviso de contestação atrasado não muda nada
  await webhook('PAYMENT_CHARGEBACK_DISPUTE', pid);
  assert.equal(banco(s).pago_ate, '2027-03-31');
  assert.equal(banco(s).estornado_em, null);
});

test('mês devolvido volta ao lugar dele e empurra o que veio depois (pagamento e "+1 mês" do admin): nada se perde, nada sobra', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco, admin } = await cenario(t);
  const s = await registrar();
  const p1 = await pagar(s); // 01/03 → 31/03
  irPara('2027-03-05T12:00:00');
  await webhook('PAYMENT_REFUNDED', p1);
  irPara('2027-03-06T12:00:00');
  await pagar(s); // 06/03 → 05/04
  irPara('2027-03-10T12:00:00');
  await webhook('PAYMENT_REFUND_DENIED', p1);
  // p1: 01/03 → 31/03; p2: do fim de p1 → 30/04 (2 mensalidades = 60 dias a partir de 01/03)
  assert.equal(banco(s).pago_ate, '2027-04-30', 'antes: 05/05 (5 dias de graça)');
  assert.equal((await sync(s)).status, 200);

  irPara('2027-03-01T12:00:00');
  const s2 = await registrar();
  const q = await pagar(s2); // 01/03 → 31/03
  irPara('2027-03-10T12:00:00');
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', q);
  irPara('2027-03-11T12:00:00');
  await admin(s2, { acao: 'mais_um_mes' }); // 11/03 → 10/04
  irPara('2027-03-15T12:00:00');
  await webhook('PAYMENT_AWAITING_CHARGEBACK_REVERSAL', q);
  // o mês do admin fica (inteiro, depois do mês pago): 31/03 → 30/04
  assert.equal(banco(s2).pago_ate, '2027-04-30', 'antes: 10/05');
  assert.equal((await sync(s2)).status, 200);
});

test('mês devolvido que já passou não tira a mensagem de estorno de OUTRO pagamento que travou a conta', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco } = await cenario(t);
  const s = await registrar();
  const p1 = await pagar(s); // 01/03 → 31/03
  irPara('2027-04-10T12:00:00');
  const p2 = await pagar(s); // 10/04 → 10/05
  irPara('2027-04-15T12:00:00');
  await webhook('PAYMENT_REFUNDED', p2); // trava a conta
  await webhook('PAYMENT_REFUNDED', p1); // mês de março, já tinha passado
  assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO);
  irPara('2027-04-16T12:00:00');
  await webhook('PAYMENT_REFUND_DENIED', p1);
  assert.equal(banco(s).pago_ate, '2027-03-31', 'antes: 16/05');
  assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO, 'quem travou foi o estorno do p2, que continua');
  await webhook('PAYMENT_REFUND_DENIED', p2); // agora o p2 volta: 10/04 → 10/05
  assert.equal(banco(s).pago_ate, '2027-05-10');
  assert.equal((await sync(s)).status, 200);
});

test('estorno desfeito não desbloqueia conta bloqueada pelo admin nem devolve o teste grátis que o estorno acabou', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco, admin } = await cenario(t);
  const s = await registrar();
  const pid = await pagar(s);
  irPara('2027-03-10T12:00:00');
  await webhook('PAYMENT_REFUNDED', pid);
  await admin(s, { acao: 'bloquear' });
  await webhook('PAYMENT_REFUND_DENIED', pid);
  assert.equal(banco(s).pago_ate, '2027-03-31');
  assert.equal(banco(s).status, 'cancelada', 'bloqueio do admin continua');
  assert.equal((await sync(s)).status, 402);
  await admin(s, { acao: 'desbloquear' });
  assert.equal((await sync(s)).status, 200);

  irPara('2027-03-01T12:00:00');
  const s2 = await registrar();
  await admin(s2, { acao: 'teste_gratis', horas: 72 });
  const p2 = await pagar(s2);
  irPara('2027-03-02T12:00:00');
  await webhook('PAYMENT_CHARGEBACK_DISPUTE', p2);
  const fimTeste = banco(s2).teste_ate;
  assert.ok(Date.parse(fimTeste) < em('2027-03-02T12:01:00'), 'o estorno acabou o teste');
  await webhook('PAYMENT_AWAITING_CHARGEBACK_REVERSAL', p2);
  assert.equal(banco(s2).pago_ate, '2027-03-31');
  assert.equal(banco(s2).teste_ate, fimTeste);
  assert.equal((await sync(s2)).status, 200);
});

test('fora de ordem: estorno antes do aviso de pagamento e depois negado — o mês conta do dia em que o pagamento chegou', async (t) => {
  const { irPara, webhook, registrar, sync, cobrar, banco } = await cenario(t);
  const s = await registrar();
  const pid = await cobrar(s);
  await webhook('PAYMENT_REFUND_IN_PROGRESS', pid);
  irPara('2027-03-03T12:00:00');
  await webhook('PAYMENT_RECEIVED', pid); // chegou, mas não credita (estornado)
  await webhook('PAYMENT_CONFIRMED', pid);
  assert.equal(banco(s).pago_ate, null);
  irPara('2027-03-20T12:00:00');
  await webhook('PAYMENT_REFUND_DENIED', pid);
  assert.equal(banco(s).pago_ate, '2027-04-02', 'antes: 20/04');
  assert.equal((await sync(s)).status, 200);
  await webhook('PAYMENT_RESTORED', pid); // não dá nada
  await webhook('PAYMENT_RECEIVED', pid);
  assert.equal(banco(s).pago_ate, '2027-04-02');
});

test('"recebimento em dinheiro desfeito" e a mesma cobrança paga de novo: dinheiro novo = mês a partir do novo pagamento (como antes)', async (t) => {
  const { irPara, webhook, registrar, sync, pagar, banco } = await cenario(t);
  const s = await registrar();
  const pid = await pagar(s); // 01/03 → 31/03
  irPara('2027-03-20T12:00:00');
  await webhook('PAYMENT_RECEIVED_IN_CASH_UNDONE', pid);
  assert.equal(banco(s).pago_ate, null);
  irPara('2027-03-25T12:00:00');
  await webhook('PAYMENT_RECEIVED', pid);
  assert.equal(banco(s).pago_ate, '2027-04-24');
  // estornado de novo e negado: volta ao lugar do NOVO pagamento (25/03)
  irPara('2027-03-28T12:00:00');
  await webhook('PAYMENT_REFUNDED', pid);
  await webhook('PAYMENT_REFUND_DENIED', pid);
  assert.equal(banco(s).pago_ate, '2027-04-24');
  assert.equal((await sync(s)).status, 200);
});

test('histórico que não bate (banco antigo): o estorno desfeito devolve só os dias que o estorno tirou', async (t) => {
  const { n, irPara, webhook, registrar, pagar, banco } = await cenario(t);
  const s = await registrar();
  const pid = await pagar(s); // 01/03 → 31/03
  n.nuvem.ctx.db.prepare("UPDATE contas SET pago_ate = '2027-04-11' WHERE id = ?").run(s.conta.id); // mudado sem registro
  irPara('2027-03-05T12:00:00');
  await webhook('PAYMENT_REFUNDED', pid);
  assert.equal(banco(s).pago_ate, '2027-03-12');
  irPara('2027-03-06T12:00:00');
  await webhook('PAYMENT_REFUND_DENIED', pid);
  assert.equal(banco(s).pago_ate, '2027-04-11', 'volta ao que era (devolve os 30 dias que o estorno tirou), não 06/03 + 30 dias');
});

test('banco de antes da QA 27 (sem contas.estornado_por): a coluna é criada e a mensagem de estorno sai pelo horário do estorno', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa27-'));
  apagarNoFim(dir); // depois de fechar o banco (Windows)
  const c1 = await cenario({ after: () => {} }, { dataDir: dir });
  const s = await c1.registrar();
  const pid = await c1.pagar(s); // 01/03 → 31/03
  c1.irPara('2027-03-20T12:00:00');
  await c1.webhook('PAYMENT_REFUNDED', pid);
  await c1.n.fechar();
  const db = new DatabaseSync(path.join(dir, 'nuvem.db'));
  db.exec('ALTER TABLE contas DROP COLUMN estornado_por'); // como estava na QA 26
  db.close();
  const c2 = await cenario(t, { dataDir: dir });
  const cols = c2.n.nuvem.ctx.db.prepare("SELECT name FROM pragma_table_info('contas')").all().map((c) => c.name);
  assert.ok(cols.includes('estornado_por'));
  assert.ok(c2.banco(s).estornado_em);
  c2.irPara('2027-04-10T12:00:00');
  // outro id de evento (o seq do cenário novo recomeça): ids diferentes dos do 1º cenário
  await c2.n.chamar('POST', '/v1/webhooks/asaas', { corpo: { id: 'evt27_mig_1', event: 'PAYMENT_REFUND_DENIED', payment: { id: pid, value: 89.9 } }, headers: { 'asaas-access-token': 'token-webhook-teste' } });
  assert.equal(c2.banco(s).pago_ate, '2027-03-31');
  assert.equal(c2.banco(s).estornado_em, null);
});
