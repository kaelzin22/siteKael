'use strict';
// QA 27 — decisões do dono (dez/2026):
// 1) cada mensalidade paga (e o "+1 mês" do admin) vale EXATAMENTE 30 dias (pagou dia 31 → não encolhe para o dia 28);
// 2) "Pagar" de novo devolve a MESMA cobrança em aberto (mesmo Pix/boleto) — nova só se não há, venceu, foi apagada,
//    estornada ou paga; dois cliques juntos não criam duas;
// 3) reembolso PARCIAL não trava (o dono devolve parte do valor, ex.: desconto); estorno total e contestação travam.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');
const { MSG_ESTORNADO } = require('../lib/auth');

const CPF = '52998224725';
const em = (dataHora) => Date.parse(dataHora + '-03:00');
const lic = (t) => JSON.parse(Buffer.from(t.split('.')[0], 'base64url').toString());

async function cenario(t, inicio = '2027-01-31T12:00:00') {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const irPara = (dataHora) => { n.relogio.deslocamentoMs = em(dataHora) - Date.now(); };
  irPara(inicio);
  let seq = 0;
  const webhook = (event, pagamentoId) => n.chamar('POST', '/v1/webhooks/asaas', {
    corpo: { id: `evt27d_${++seq}`, event, payment: { id: pagamentoId, value: 89.9 } },
    headers: { 'asaas-access-token': 'token-webhook-teste' },
  });
  const registrar = async () => {
    const device = n.novoDevice();
    const s = await n.registrar({ device_id: device });
    s.device = device;
    return s;
  };
  const token = async (s) => (await n.entrar(s.conta.usuario, 'segredo123', s.device)).dados.access_token;
  const cobrarCru = async (s, forma = 'PIX', tok) => n.chamar('POST', '/v1/pagamento', { token: tok || await token(s), corpo: { forma, cpf_cnpj: CPF, nome: 'Fulano' } });
  const cobrar = async (s, forma) => (await cobrarCru(s, forma)).dados.cobranca_id;
  const pagar = async (s) => { const id = await cobrar(s); await webhook('PAYMENT_RECEIVED', id); return id; };
  const sync = async (s) => n.chamar('GET', '/v1/sync?desde=0', { token: await token(s) });
  const estado = async (s) => (await n.chamar('GET', '/v1/pagamento', { token: await token(s) })).dados;
  const banco = (s) => n.nuvem.ctx.db.prepare('SELECT status, pago_ate, estornado_em FROM contas WHERE id = ?').get(s.conta.id);
  const nCobrancas = (s) => n.nuvem.ctx.db.prepare('SELECT COUNT(*) AS q FROM cobrancas WHERE conta_id = ?').get(s.conta.id).q;
  return { n, irPara, webhook, registrar, token, cobrarCru, cobrar, pagar, sync, estado, banco, nCobrancas };
}

// ---------------- 1) 30 dias ----------------
test('mensalidade = 30 dias exatos: pagou dia 31/01 vale até 02/03 (não 28/02); adiantado soma 30 ao vencimento', async (t) => {
  const { n, irPara, registrar, pagar, banco, token } = await cenario(t);
  const s = await registrar();
  await pagar(s);
  assert.equal(banco(s).pago_ate, '2027-03-02', 'antes: 28/02 (o mês encolhia para fevereiro)');
  const eu = await n.chamar('GET', '/v1/eu', { token: await token(s) });
  assert.equal(lic(eu.dados.licenca).valido_ate, new Date('2027-03-02T23:59:59-03:00').toISOString());
  await pagar(s); // adiantado: +30 a partir do vencimento
  assert.equal(banco(s).pago_ate, '2027-04-01');
  // depois de vencido: 30 dias a partir do dia do pagamento
  irPara('2027-05-10T12:00:00');
  await pagar(s);
  assert.equal(banco(s).pago_ate, '2027-06-09');
});

test('"+1 mês" do admin também soma 30 dias; vencimento já gravado (definido pelo admin) fica como está', async (t) => {
  const { n, registrar, pagar, banco } = await cenario(t);
  const s = await registrar();
  let r = await n.acaoAdmin(s.conta.id, { acao: 'mais_um_mes' });
  assert.equal(r.status, 200);
  assert.equal(banco(s).pago_ate, '2027-03-02');
  r = await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: '2027-02-28' });
  assert.equal(banco(s).pago_ate, '2027-02-28', 'vencimento gravado não é recalculado');
  await pagar(s);
  assert.equal(banco(s).pago_ate, '2027-03-30', '28/02 + 30 dias');
});

// ---------------- 2) mesma cobrança ----------------
test('"Pagar" de novo devolve a mesma cobrança em aberto (mesmo Pix); dois cliques juntos criam uma só', async (t) => {
  const { irPara, webhook, registrar, token, cobrarCru, cobrar, banco, estado, nCobrancas } = await cenario(t);
  const s = await registrar();
  const tok = await token(s);
  const [a, b] = await Promise.all([cobrarCru(s, 'PIX', tok), cobrarCru(s, 'PIX', tok)]);
  assert.equal(a.status, 200);
  assert.equal(a.dados.cobranca_id, b.dados.cobranca_id, 'dois cliques ao mesmo tempo');
  assert.equal(a.dados.pix_copia_cola, b.dados.pix_copia_cola);
  assert.equal(nCobrancas(s), 1);
  const c = await cobrarCru(s, 'PIX', tok);
  assert.deepEqual(c.dados, a.dados, 'mesmo código Pix e mesmo link');
  assert.equal(nCobrancas(s), 1);
  assert.equal((await estado(s)).cobranca_atual.cobranca_id, a.dados.cobranca_id);

  // Boleto é outra forma: cria a dele (e reaproveita depois)
  const bol = await cobrar(s, 'BOLETO');
  assert.notEqual(bol, a.dados.cobranca_id);
  assert.equal(await cobrar(s, 'BOLETO'), bol);
  assert.equal(nCobrancas(s), 2);

  // paga: a próxima é nova
  await webhook('PAYMENT_RECEIVED', a.dados.cobranca_id);
  assert.equal(banco(s).pago_ate, '2027-03-02');
  const nova = await cobrar(s, 'PIX');
  assert.notEqual(nova, a.dados.cobranca_id);
  // apagada no Asaas: nova; restaurada (em aberto de novo): volta a ser reaproveitada
  await webhook('PAYMENT_DELETED', nova);
  const outra = await cobrar(s, 'PIX');
  assert.notEqual(outra, nova);
  // estornada antes de chegar o pagamento: nova
  await webhook('PAYMENT_REFUNDED', outra);
  const mais = await cobrar(s, 'PIX');
  assert.notEqual(mais, outra);
  // venceu (Pix vence no dia seguinte): nova
  irPara('2027-02-03T12:00:00');
  const depois = await cobrar(s, 'PIX');
  assert.notEqual(depois, mais);
  assert.equal(await cobrar(s, 'PIX'), depois);
});

test('cobrança apagada e restaurada volta a ser a do "Pagar"; outro CPF/CNPJ gera outra cobrança', async (t) => {
  const { n, webhook, registrar, token, cobrar } = await cenario(t);
  const s = await registrar();
  const id = await cobrar(s);
  await webhook('PAYMENT_DELETED', id);
  await webhook('PAYMENT_RESTORED', id);
  assert.equal(await cobrar(s), id);
  const outroDoc = await n.chamar('POST', '/v1/pagamento', { token: await token(s), corpo: { forma: 'PIX', cpf_cnpj: '11144477735', nome: 'Outro' } });
  assert.notEqual(outroDoc.dados.cobranca_id, id);
});

// ---------------- 3) reembolso parcial ----------------
test('reembolso PARCIAL não trava (fica no histórico); estorno total e contestação continuam travando na hora', async (t) => {
  const { webhook, registrar, pagar, banco, sync, estado } = await cenario(t);
  const s = await registrar();
  const pid = await pagar(s);
  await webhook('PAYMENT_PARTIALLY_REFUNDED', pid);
  assert.equal(banco(s).pago_ate, '2027-03-02');
  assert.equal(banco(s).estornado_em, null);
  assert.equal((await sync(s)).status, 200);
  const h = (await estado(s)).historico[0];
  assert.equal(h.reembolso_parcial, true);
  assert.equal(h.estornado, false);
  await webhook('PAYMENT_REFUNDED', pid); // depois o resto (total): trava
  assert.equal(banco(s).pago_ate, null);
  assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO);

  const s2 = await registrar();
  const p2 = await pagar(s2);
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', p2);
  assert.equal((await sync(s2)).dados.erro, MSG_ESTORNADO);
});

test('"estorno em processamento" que termina como reembolso PARCIAL: o acesso volta (no lugar dele); total continua travado', async (t) => {
  const { irPara, webhook, registrar, pagar, banco, sync } = await cenario(t);
  const s = await registrar();
  const pid = await pagar(s); // 31/01 → 02/03
  irPara('2027-02-05T12:00:00');
  await webhook('PAYMENT_REFUND_IN_PROGRESS', pid);
  assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO, 'em processamento: trava na hora (pode ser total)');
  await webhook('PAYMENT_PARTIALLY_REFUNDED', pid);
  assert.equal(banco(s).pago_ate, '2027-03-02');
  assert.equal(banco(s).estornado_em, null);
  assert.equal((await sync(s)).status, 200);

  irPara('2027-01-31T12:00:00');
  const s2 = await registrar();
  const p2 = await pagar(s2);
  for (const ev of ['PAYMENT_REFUND_IN_PROGRESS', 'PAYMENT_REFUNDED', 'PAYMENT_PARTIALLY_REFUNDED']) await webhook(ev, p2);
  assert.equal(banco(s2).pago_ate, null, 'estorno total feito: o parcial não devolve nada');
  // negado depois de tudo: desfaz o reembolso inteiro
  await webhook('PAYMENT_REFUND_DENIED', p2);
  assert.equal(banco(s2).pago_ate, '2027-03-02');
});

test('reembolso parcial que chega antes do aviso de pagamento: o pagamento credita normalmente e o histórico mostra o parcial', async (t) => {
  const { n, webhook, registrar, cobrar, banco, estado } = await cenario(t);
  const s = await registrar();
  const pid = await cobrar(s);
  await webhook('PAYMENT_PARTIALLY_REFUNDED', pid);
  assert.equal(banco(s).pago_ate, null);
  await webhook('PAYMENT_RECEIVED', pid);
  assert.equal(banco(s).pago_ate, '2027-03-02');
  assert.equal((await estado(s)).historico[0].reembolso_parcial, true);
  // estorno antigo (sem motivo anotado, antes da QA 25): o parcial não o desfaz (podia ser total)
  const s2 = await registrar();
  const p2 = await cobrar(s2);
  await webhook('PAYMENT_RECEIVED', p2);
  await webhook('PAYMENT_REFUNDED', p2);
  n.nuvem.ctx.db.prepare('UPDATE pagamentos SET estorno_motivos = NULL WHERE pagamento_id = ?').run(p2);
  await webhook('PAYMENT_PARTIALLY_REFUNDED', p2);
  assert.equal(banco(s2).pago_ate, null);
});
