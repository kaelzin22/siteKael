'use strict';
// QA 25 — confirmação do estorno "bloqueia na hora" (QA 24): sequências de eventos do Asaas em qualquer ordem não podem
// dar mês grátis nem travar quem pagou; marca de estorno some quando o admin decide o vencimento/teste; ADMIN_USUARIO
// só de pontos (o programa recusa) não sobe.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { subirNuvem, apagarNoFim } = require('./ajuda');
const { criarNuvem } = require('../lib/app');
const { hojeBrasil, somarDias } = require('../lib/util');
// QA 27 (decisão do dono): cada mensalidade/"+1 mês" = 30 dias exatos.
const mensal = (data, n) => somarDias(data, 30 * n);
const { situacaoAcesso, MSG_ESTORNADO } = require('../lib/auth');

const CPF = '52998224725';

async function cenario(t, opcoes) {
  const n = await subirNuvem(opcoes);
  t.after(() => n.fechar());
  let seq = 0;
  const webhook = (event, pagamentoId) => n.chamar('POST', '/v1/webhooks/asaas', {
    corpo: { id: `evt25_${++seq}`, event, payment: { id: pagamentoId, value: 89.9 } },
    headers: { 'asaas-access-token': 'token-webhook-teste' },
  });
  const cobrar = async (s) => (await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } })).dados.cobranca_id;
  const pagar = async (s) => { const id = await cobrar(s); await webhook('PAYMENT_RECEIVED', id); return id; };
  const banco = (s) => n.nuvem.ctx.db.prepare('SELECT status, pago_ate, teste_ate, estornado_em FROM contas WHERE id = ?').get(s.conta.id);
  const sync = (s) => n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
  return { n, webhook, cobrar, pagar, banco, sync };
}
const mais = (m) => mensal(hojeBrasil(), m);

test('estorno feito + contestação + contestação ganha: NÃO devolve o mês (o dinheiro já voltou ao cliente)', async (t) => {
  const { n, webhook, pagar, banco, sync } = await cenario(t);
  for (const ordem of [
    ['PAYMENT_REFUNDED', 'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL'],
    ['PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_REFUNDED', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL'],
    ['PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_REFUND_IN_PROGRESS', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL'],
    ['PAYMENT_REFUND_IN_PROGRESS', 'PAYMENT_CHARGEBACK_DISPUTE', 'PAYMENT_REFUND_DENIED'], // estorno negado, contestação continua
  ]) {
    const s = await n.registrar();
    const pid = await pagar(s);
    for (const e of ordem) await webhook(e, pid);
    assert.equal(banco(s).pago_ate, null, ordem.join(' → ') + ': antes dava o mês de novo');
    assert.equal((await sync(s)).status, 402, ordem.join(' → '));
  }
  // ...e quando o OUTRO motivo também é desfeito, aí sim volta (uma vez)
  const s = await n.registrar();
  const pid = await pagar(s);
  for (const e of ['PAYMENT_REFUND_IN_PROGRESS', 'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_REFUND_DENIED', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL']) await webhook(e, pid);
  assert.equal(banco(s).pago_ate, mais(1));
  assert.equal((await sync(s)).status, 200);
});

test('contestação ganha e um aviso de contestação atrasado (fora de ordem): quem pagou continua liberado', async (t) => {
  const { n, webhook, pagar, banco, sync } = await cenario(t);
  const s = await n.registrar();
  const pid = await pagar(s);
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', pid);
  await webhook('PAYMENT_AWAITING_CHARGEBACK_REVERSAL', pid);
  await webhook('PAYMENT_CHARGEBACK_DISPUTE', pid); // chegou depois
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', pid);
  assert.equal(banco(s).pago_ate, mais(1), 'antes: travava de novo e nada mais devolvia o mês');
  assert.equal((await sync(s)).status, 200);
  // vitória que chega antes do pedido: o pedido atrasado também não trava
  const s2 = await n.registrar();
  const p2 = await pagar(s2);
  await webhook('PAYMENT_AWAITING_CHARGEBACK_REVERSAL', p2);
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', p2);
  assert.equal(banco(s2).pago_ate, mais(1));
});

test('"recebimento em dinheiro desfeito" e depois a mesma cobrança paga: libera; PAYMENT_RESTORED sozinho não', async (t) => {
  const { n, webhook, pagar, banco, sync } = await cenario(t);
  const s = await n.registrar();
  const pid = await pagar(s);
  await webhook('PAYMENT_RECEIVED_IN_CASH_UNDONE', pid);
  assert.equal((await sync(s)).status, 402);
  await webhook('PAYMENT_RESTORED', pid); // cobrança restaurada = em aberto de novo, não paga
  assert.equal(banco(s).pago_ate, null, 'antes: PAYMENT_RESTORED dava o mês sem pagamento');
  assert.equal((await sync(s)).status, 402);
  await webhook('PAYMENT_RECEIVED', pid); // pagou de verdade (Pix) a mesma cobrança
  assert.equal(banco(s).pago_ate, mais(1), 'antes: "repetido" — pagou e continuava travado');
  assert.equal(banco(s).estornado_em, null);
  assert.equal((await sync(s)).status, 200);
  await webhook('PAYMENT_CONFIRMED', pid); // e não credita duas vezes
  assert.equal(banco(s).pago_ate, mais(1));
  // cartão: estornado e depois chega o "RECEIVED" atrasado do mesmo pagamento — continua travado
  const s2 = await n.registrar();
  const p2 = await n.chamar('POST', '/v1/pagamento', { token: s2.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } });
  await webhook('PAYMENT_CONFIRMED', p2.dados.cobranca_id);
  await webhook('PAYMENT_REFUNDED', p2.dados.cobranca_id);
  await webhook('PAYMENT_RECEIVED', p2.dados.cobranca_id);
  assert.equal(banco(s2).pago_ate, null);
});

test('admin define o vencimento ou dá teste grátis depois de um estorno: a mensagem de estorno não volta ao vencer', async (t) => {
  const { n, webhook, pagar, banco, sync } = await cenario(t);
  const s = await n.registrar();
  await webhook('PAYMENT_REFUNDED', await pagar(s));
  assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO);
  assert.equal((await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: somarDias(hojeBrasil(), 5) })).status, 200);
  assert.equal(banco(s).estornado_em, null);
  const conta = () => n.nuvem.ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(s.conta.id);
  assert.equal(situacaoAcesso(conta(), new Date(Date.now() + 10 * 86400_000)).estornado, false, 'vencer normalmente = "venceu", não "estornado"');

  const s2 = await n.registrar();
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', await pagar(s2));
  assert.equal((await n.acaoAdmin(s2.conta.id, { acao: 'teste_gratis', horas: 48 })).status, 200);
  assert.equal((await sync(s2)).status, 200);
  const c2 = n.nuvem.ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(s2.conta.id);
  const depois = situacaoAcesso(c2, new Date(Date.now() + 49 * 3600_000));
  assert.equal(depois.ativa, false);
  assert.equal(depois.estornado, false);
  assert.equal(depois.testeAcabou, true, 'ao acabar o teste: "Seu teste grátis acabou"');
});

test('banco antigo ganha a coluna estorno_motivos; estorno anotado antes dela ainda pode ser desfeito', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa25-'));
  apagarNoFim(dir); // depois de fechar o banco (Windows)
  let n = await subirNuvem({ dataDir: dir });
  let seq = 0;
  const webhook = (nv, event, id) => nv.chamar('POST', '/v1/webhooks/asaas', { corpo: { id: `v${++seq}`, event, payment: { id, value: 89.9 } }, headers: { 'asaas-access-token': 'token-webhook-teste' } });
  const s = await n.registrar();
  const pid = (await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } })).dados.cobranca_id;
  await webhook(n, 'PAYMENT_RECEIVED', pid);
  await webhook(n, 'PAYMENT_CHARGEBACK_REQUESTED', pid);
  await n.nuvem.fechar();
  const db = new DatabaseSync(path.join(dir, 'nuvem.db'));
  db.exec('ALTER TABLE pagamentos DROP COLUMN estorno_motivos'); // como estava na QA 24
  db.close();
  n = await subirNuvem({ dataDir: dir });
  t.after(() => n.nuvem.fechar());
  const cols = n.nuvem.ctx.db.prepare("SELECT name FROM pragma_table_info('pagamentos')").all().map((c) => c.name);
  assert.ok(cols.includes('estorno_motivos'));
  await webhook(n, 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL', pid);
  assert.equal(n.nuvem.ctx.db.prepare('SELECT pago_ate FROM contas WHERE id = ?').get(s.conta.id).pago_ate, mais(1));
});

test('ADMIN_USUARIO só de pontos (o programa recusa esse usuário) não sobe; "bn.admin" sobe', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa25-'));
  const silencioso = (fn) => { const l = console.log, w = console.warn; console.log = () => {}; console.warn = () => {}; try { return fn(); } finally { console.log = l; console.warn = w; } };
  try {
    assert.throws(() => silencioso(() => criarNuvem({ dataDir: path.join(pasta, 'a'), adminUsuario: '...', adminSenha: 'senha-forte-123', adminPadrao: false })), /ADMIN_USUARIO="\.\.\." não serve/);
    const n = silencioso(() => criarNuvem({ dataDir: path.join(pasta, 'b'), adminUsuario: 'bn.admin', adminSenha: 'senha-forte-123', adminPadrao: false }));
    return n.fechar();
  } finally { fs.rmSync(pasta, { recursive: true, force: true }); }
});
