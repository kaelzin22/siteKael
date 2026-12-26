'use strict';
// QA 24 (dinheiro e poderes do admin): troca do Asaas (modo teste → Sandbox → conta real) com o mesmo banco,
// estorno/contestação tirando o acesso na hora (decisão do dono, dez/2026) e registro das ações do super admin.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { subirNuvem, novoCorte } = require('./ajuda');
const { hojeBrasil, somarDias } = require('../lib/util');
// QA 27 (decisão do dono): cada mensalidade/"+1 mês" = 30 dias exatos.
const mensal = (data, n) => somarDias(data, 30 * n);
const { verificarLicenca } = require('../lib/licenca');

const CPF = '52998224725';
const MSG_ESTORNADO = 'Pagamento estornado. Para continuar usando, faça um novo pagamento.';

/** Asaas falso de um "mundo" (Sandbox ou conta real): só aceita cobrança de cliente criado nele mesmo. */
function asaasFalso(prefixo, chamadas) {
  return async (url, op) => {
    const corpo = op.body ? JSON.parse(op.body) : null;
    chamadas.push({ url, corpo });
    const ok = (o) => ({ ok: true, status: 200, json: async () => o });
    if (url.endsWith('/customers')) return ok({ id: `${prefixo}cus_${chamadas.length}` });
    if (url.endsWith('/payments')) {
      if (!String(corpo.customer).startsWith(prefixo)) return { ok: false, status: 400, json: async () => ({ errors: [{ description: 'Cliente inexistente.' }] }) };
      return ok({ id: `${prefixo}pay_${chamadas.length}` });
    }
    if (url.endsWith('/pixQrCode')) return ok({ payload: prefixo + 'PIX', encodedImage: 'iVBOR' });
    return ok({ identificationField: '123' });
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Troca do Asaas com o mesmo banco
// ---------------------------------------------------------------------------------------------------------------

test('trocar o Asaas (modo teste → Sandbox → conta real) com o mesmo banco: o cliente consegue pagar', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa24-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const gerar = (n, s, forma = 'PIX') => n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma, cpf_cnpj: CPF, nome: 'Fulano' } });
  const estado = async (n, s) => (await n.chamar('GET', '/v1/pagamento', { token: s.access_token })).dados;

  // 1) Servidor ainda sem a chave do Asaas: cobrança falsa e cliente "cus_teste_...".
  let n = await subirNuvem({ dataDir: dir });
  const s = await n.registrar();
  assert.equal((await gerar(n, s)).status, 200);
  assert.equal((await estado(n, s)).cobranca_atual.modo_teste, true);
  await n.fechar();

  // 2) Liga o Sandbox: a cobrança falsa não é mais "a cobrança a pagar" e o cliente é criado no Sandbox.
  const sbx = [];
  n = await subirNuvem({ dataDir: dir, asaasApiKey: '$aact_x', asaasBaseUrl: 'https://sandbox.asaas.falso/v3', fetch: asaasFalso('sbx_', sbx) });
  assert.equal((await estado(n, s)).cobranca_atual, null, 'cobrança falsa do modo teste não pode aparecer para pagar');
  let r = await gerar(n, s);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.match(r.dados.cobranca_id, /^sbx_pay_/);
  assert.equal(sbx.filter((c) => c.url.endsWith('/customers')).length, 1);
  assert.match(sbx.find((c) => c.url.endsWith('/payments')).corpo.customer, /^sbx_cus_/);
  // no mesmo Asaas o cliente continua sendo reaproveitado
  r = await gerar(n, s, 'BOLETO');
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(sbx.filter((c) => c.url.endsWith('/customers')).length, 1);
  assert.match((await estado(n, s)).cobranca_atual.cobranca_id, /^sbx_pay_/);
  await n.fechar();

  // 3) Liga a conta real: nada do Sandbox é reaproveitado; a cobrança real funciona e libera pelo webhook.
  const prd = [];
  n = await subirNuvem({ dataDir: dir, asaasApiKey: '$aact_y', asaasBaseUrl: 'https://api.asaas.falso/v3/', fetch: asaasFalso('prd_', prd) });
  t.after(() => n.fechar());
  assert.equal((await estado(n, s)).cobranca_atual, null, 'cobrança do Sandbox não pode aparecer para pagar na conta real');
  r = await gerar(n, s);
  assert.equal(r.status, 200, 'antes: 502 "Cliente inexistente" para sempre com este CPF — ' + JSON.stringify(r.dados));
  assert.match(prd.find((c) => c.url.endsWith('/payments')).corpo.customer, /^prd_cus_/);
  assert.equal((await estado(n, s)).cobranca_atual.cobranca_id, r.dados.cobranca_id);
  await n.chamar('POST', '/v1/webhooks/asaas', {
    corpo: { id: 'evt_prd_1', event: 'PAYMENT_RECEIVED', payment: { id: r.dados.cobranca_id, value: 89.9 } },
    headers: { 'asaas-access-token': 'token-webhook-teste' },
  });
  assert.equal((await estado(n, s)).pago_ate, mensal(hojeBrasil(), 1));
});

test('banco antigo (sem as colunas novas) ganha as colunas e não reaproveita o cliente sem origem', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa24-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let n = await subirNuvem({ dataDir: dir });
  const s = await n.registrar();
  await n.fechar();
  const db = new DatabaseSync(path.join(dir, 'nuvem.db'));
  for (const [tab, col] of [['contas', 'asaas_ambiente'], ['contas', 'estornado_em'], ['cobrancas', 'ambiente'],
    ['pagamentos', 'estornado_em'], ['pagamentos', 'pago_ate_antes'], ['pagamentos', 'recebido']]) db.exec(`ALTER TABLE ${tab} DROP COLUMN ${col}`);
  db.prepare("UPDATE contas SET asaas_cliente_id = 'cus_antigo', asaas_cpf_cnpj = ? WHERE id = ?").run(CPF, s.conta.id);
  db.close();
  const ch = [];
  n = await subirNuvem({ dataDir: dir, asaasApiKey: '$aact_x', asaasBaseUrl: 'https://api.asaas.falso/v3', fetch: asaasFalso('prd_', ch) });
  t.after(() => n.fechar());
  const cols = (tab) => n.nuvem.ctx.db.prepare(`SELECT name FROM pragma_table_info('${tab}')`).all().map((c) => c.name);
  assert.ok(cols('contas').includes('asaas_ambiente') && cols('contas').includes('estornado_em'));
  assert.ok(cols('cobrancas').includes('ambiente'));
  assert.ok(['estornado_em', 'pago_ate_antes', 'recebido'].every((c) => cols('pagamentos').includes(c)));
  const r = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(ch.filter((c) => c.url.endsWith('/customers')).length, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// Webhook: estorno e contestação tiram o acesso na hora
// ---------------------------------------------------------------------------------------------------------------

async function cenario(t) {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  let seq = 0;
  const webhook = (event, pagamentoId, extra = {}) => n.chamar('POST', '/v1/webhooks/asaas', {
    corpo: { id: `evt_${++seq}`, event, payment: { id: pagamentoId, value: 89.9, ...extra } },
    headers: { 'asaas-access-token': 'token-webhook-teste' },
  });
  const cobrar = async (s) => (await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } })).dados.cobranca_id;
  const pagar = async (s) => { const id = await cobrar(s); await webhook('PAYMENT_RECEIVED', id); return id; };
  const conta = async (s) => (await n.chamar('GET', '/v1/eu', { token: s.access_token })).dados;
  const banco = (s) => n.nuvem.ctx.db.prepare('SELECT status, pago_ate, teste_ate, estornado_em FROM contas WHERE id = ?').get(s.conta.id);
  const sync = (s) => n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
  return { n, webhook, cobrar, pagar, conta, banco, sync };
}
const hoje = () => hojeBrasil();
const mais = (m) => mensal(hojeBrasil(), m);

test('estorno do único pagamento: trava na hora (sync 402, licença vencida, mensagem de estorno, admin vê "estornado")', async (t) => {
  const { n, webhook, pagar, conta, sync } = await cenario(t);
  const s = await n.registrar();
  const pid = await pagar(s);
  assert.equal((await sync(s)).status, 200);
  const r = await webhook('PAYMENT_REFUNDED', pid);
  assert.equal(r.status, 200);
  assert.equal(r.dados.estornado, true);

  const sy = await sync(s);
  assert.equal(sy.status, 402);
  assert.equal(sy.dados.codigo, 'ASSINATURA_INATIVA');
  assert.equal(sy.dados.erro, MSG_ESTORNADO);
  const eu = await conta(s);
  assert.equal(eu.conta.licenca_ativa, false);
  assert.equal(eu.conta.estornado, true);
  assert.equal(eu.conta.pago_ate, null);
  assert.equal(eu.conta.status, 'pendente');
  const lic = verificarLicenca(eu.licenca, n.nuvem.ctx.chaves.chavePublicaPem);
  assert.ok(Date.parse(lic.valido_ate) <= Date.now(), 'licença nova já vem vencida');
  assert.equal(lic.estornado, true);
  // perfis também travam (mesma regra)
  assert.equal((await n.criarPerfil(s, 'Ana')).dados.erro, MSG_ESTORNADO);

  const est = (await n.chamar('GET', '/v1/pagamento', { token: s.access_token })).dados;
  assert.equal(est.estornado, true);
  assert.equal(est.historico.length, 1);
  assert.equal(est.historico[0].estornado, true);

  const adm = await n.entrarAdmin();
  const cli = (await n.chamar('GET', '/v1/admin/clientes', { token: adm.access_token })).dados.find((c) => c.conta_id === s.conta.id);
  assert.equal(cli.estornado, true);
  assert.equal(cli.licenca_ativa, false);
  assert.equal(cli.ultimo_pagamento, null, 'pagamento estornado não conta como último pagamento');

  // pagar de novo libera normalmente (e some a mensagem de estorno)
  await pagar(s);
  const depois = await conta(s);
  assert.equal(depois.conta.licenca_ativa, true);
  assert.equal(depois.conta.estornado, false);
  assert.equal(depois.conta.pago_ate, mais(1));
  assert.equal((await sync(s)).status, 200);
});

test('todos os eventos de estorno/contestação tiram o acesso; repetidos ou fora de ordem não tiram nem dão duas vezes', async (t) => {
  const { n, webhook, pagar, banco } = await cenario(t);
  // QA 27 (decisão do dono): PAYMENT_PARTIALLY_REFUNDED saiu da lista — reembolso parcial não trava (qa27-decisoes).
  for (const ev of ['PAYMENT_REFUNDED', 'PAYMENT_REFUND_IN_PROGRESS', 'PAYMENT_CHARGEBACK_REQUESTED',
    'PAYMENT_CHARGEBACK_DISPUTE', 'PAYMENT_RECEIVED_IN_CASH_UNDONE']) {
    const s = await n.registrar();
    const pid = await pagar(s);
    assert.equal(banco(s).pago_ate, mais(1));
    await webhook(ev, pid);
    assert.equal(banco(s).pago_ate, null, ev);
    assert.equal(banco(s).status, 'pendente', ev);
  }
  // em andamento → estornado; contestação → disputa: tira uma vez só; RECEIVED repetido depois não devolve o mês
  const s = await n.registrar();
  const p1 = await pagar(s);
  const p2 = await pagar(s); // adiantado: até +2 meses
  assert.equal(banco(s).pago_ate, mais(2));
  await webhook('PAYMENT_REFUND_IN_PROGRESS', p2);
  await webhook('PAYMENT_REFUNDED', p2);
  await webhook('PAYMENT_REFUNDED', p2);
  assert.equal(banco(s).pago_ate, mais(1), 'tira só o mês deste pagamento, uma vez');
  await webhook('PAYMENT_RECEIVED', p2);
  await webhook('PAYMENT_CONFIRMED', p2);
  assert.equal(banco(s).pago_ate, mais(1), 'aviso de pagamento repetido não devolve o mês estornado');
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', p1);
  await webhook('PAYMENT_CHARGEBACK_DISPUTE', p1);
  assert.equal(banco(s).pago_ate, null);
});

test('estorno de um pagamento que NÃO é o último: tira só o mês dele', async (t) => {
  const { n, webhook, pagar, banco, sync } = await cenario(t);
  const s = await n.registrar();
  const p1 = await pagar(s);
  const p2 = await pagar(s);
  const p3 = await pagar(s);
  assert.equal(banco(s).pago_ate, mais(3));
  await webhook('PAYMENT_REFUNDED', p1); // o primeiro
  assert.equal(banco(s).pago_ate, mais(2));
  assert.equal(banco(s).status, 'ativa');
  assert.equal(banco(s).estornado_em, null, 'ainda tem dias pagos: sem mensagem de estorno');
  assert.equal((await sync(s)).status, 200);
  await webhook('PAYMENT_REFUNDED', p3); // o último
  assert.equal(banco(s).pago_ate, mais(1));
  await webhook('PAYMENT_REFUNDED', p2); // o que sobrou: acabou o acesso
  assert.equal(banco(s).pago_ate, null);
  assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO);
});

test('estorno de um mês antigo (já usado) não tira o mês pago depois de a conta ter vencido', async (t) => {
  const { n, webhook, pagar, banco, sync } = await cenario(t);
  const s = await n.registrar();
  const p1 = await pagar(s);                     // hoje → +1 mês
  n.relogio.deslocamentoMs = 40 * 86400_000;     // venceu; paga de novo 40 dias depois
  const p2 = await pagar(s);
  const fim2 = banco(s).pago_ate;
  assert.equal(fim2, mensal(hojeBrasil(new Date(Date.now() + 40 * 86400_000)), 1));
  await webhook('PAYMENT_REFUNDED', p1);
  assert.equal(banco(s).pago_ate, fim2, 'o mês do 2º pagamento continua');
  assert.equal((await sync(s)).status, 200);
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', p2);
  assert.equal(banco(s).pago_ate, null);
  assert.equal((await sync(s)).status, 402);
});

test('mês dado pelo admin continua quando o pagamento é estornado', async (t) => {
  const { n, webhook, pagar, banco } = await cenario(t);
  const s = await n.registrar();
  const pid = await pagar(s);
  await n.acaoAdmin(s.conta.id, { acao: 'mais_um_mes' });
  assert.equal(banco(s).pago_ate, mais(2));
  await webhook('PAYMENT_REFUNDED', pid);
  const fim = banco(s).pago_ate;
  assert.ok(fim >= mensal(hoje(), 1) || fim >= hoje(), fim);
  assert.equal(banco(s).status, 'ativa');
});

test('contestação ganha / estorno negado devolvem o acesso (uma vez só)', async (t) => {
  const { n, webhook, pagar, banco, sync } = await cenario(t);
  // QA 25: cada "desfeito" desfaz só o próprio motivo; PAYMENT_RESTORED (cobrança apagada restaurada) não devolve nada.
  for (const [tira, desfaz] of [['PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL'], ['PAYMENT_REFUND_IN_PROGRESS', 'PAYMENT_REFUND_DENIED']]) {
    const s = await n.registrar();
    const pid = await pagar(s);
    await webhook(tira, pid);
    await webhook('PAYMENT_RESTORED', pid);
    assert.equal((await sync(s)).status, 402, 'PAYMENT_RESTORED não devolve o mês');
    assert.equal((await sync(s)).status, 402);
    await webhook(desfaz, pid);
    await webhook(desfaz, pid);
    assert.equal(banco(s).pago_ate, mais(1), desfaz);
    assert.equal(banco(s).estornado_em, null);
    assert.equal((await sync(s)).status, 200, desfaz);
  }
  // "desfazer" sem estorno antes não dá nada
  const s = await n.registrar();
  const pid = await pagar(s);
  await webhook('PAYMENT_AWAITING_CHARGEBACK_REVERSAL', pid);
  await webhook('PAYMENT_RESTORED', pid);
  assert.equal(banco(s).pago_ate, mais(1));
});

test('estorno que chega ANTES do aviso de pagamento: o pagamento não credita quando chegar', async (t) => {
  const { n, webhook, cobrar, banco, sync } = await cenario(t);
  const s = await n.registrar();
  const pid = await cobrar(s);
  await webhook('PAYMENT_REFUNDED', pid);
  await webhook('PAYMENT_RECEIVED', pid);
  await webhook('PAYMENT_CONFIRMED', pid);
  assert.equal(banco(s).pago_ate, null);
  assert.equal((await sync(s)).status, 402);
  // estorno desfeito depois: aí sim vale
  await webhook('PAYMENT_REFUND_DENIED', pid);
  assert.equal(banco(s).pago_ate, mais(1));
  // estorno desfeito antes do aviso de pagamento: credita quando o aviso chegar
  const s2 = await n.registrar();
  const pid2 = await cobrar(s2);
  await webhook('PAYMENT_CHARGEBACK_REQUESTED', pid2);
  await webhook('PAYMENT_AWAITING_CHARGEBACK_REVERSAL', pid2);
  assert.equal(banco(s2).pago_ate, null);
  await webhook('PAYMENT_RECEIVED', pid2);
  assert.equal(banco(s2).pago_ate, mais(1));
});

test('estorno durante o teste grátis: o teste acaba junto (não volta a valer)', async (t) => {
  const { n, webhook, pagar, banco, conta, sync } = await cenario(t);
  const s = await n.registrar();
  await n.acaoAdmin(s.conta.id, { acao: 'teste_gratis', horas: 72 });
  const pid = await pagar(s);
  await webhook('PAYMENT_REFUNDED', pid);
  assert.ok(Date.parse(banco(s).teste_ate) <= Date.now());
  const eu = await conta(s);
  assert.equal(eu.conta.licenca_ativa, false);
  assert.equal(eu.conta.em_teste, false);
  assert.equal(eu.conta.estornado, true);
  assert.equal(eu.conta.teste_acabou, false, 'mensagem é a do estorno, não "teste acabou"');
  assert.equal((await sync(s)).dados.erro, MSG_ESTORNADO);
  // sync com corte também não passa
  assert.equal((await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [novoCorte()] } })).status, 402);
});

test('webhook: outros eventos e pagamento desconhecido não mexem na conta', async (t) => {
  const { n, webhook, cobrar, banco } = await cenario(t);
  const s = await n.registrar();
  const pid = await cobrar(s);
  for (const ev of ['PAYMENT_CREATED', 'PAYMENT_UPDATED', 'PAYMENT_OVERDUE', 'PAYMENT_DELETED', 'PAYMENT_ANTICIPATED',
    'PAYMENT_DUNNING_RECEIVED', 'payment_received', ' PAYMENT_RECEIVED']) {
    const r = await webhook(ev, pid);
    assert.equal(r.dados.ignorado, true, ev);
  }
  assert.equal((await webhook('PAYMENT_RECEIVED', 'pay_de_outro_sistema', { value: 500 })).dados.ignorado, true);
  assert.equal((await webhook('PAYMENT_REFUNDED', 'pay_de_outro_sistema')).dados.ignorado, true);
  assert.equal(banco(s).pago_ate, null);
  assert.equal(banco(s).status, 'pendente');
});

// ---------------------------------------------------------------------------------------------------------------
// Registro das ações do admin
// ---------------------------------------------------------------------------------------------------------------

test('ações do super admin ficam registradas (quem, quando, conta, antes/depois); senha errada e ação recusada não', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  const adm = await n.entrarAdmin();
  const registros = () => n.nuvem.ctx.db.prepare('SELECT * FROM acoes_admin WHERE conta_id = ? ORDER BY id').all(s.conta.id);

  let r = await n.acaoAdmin(s.conta.id, { acao: 'mais_um_mes', senha: 'errada' }, adm);
  assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
  assert.equal(registros().length, 0);

  for (const corpo of [{ acao: 'mais_um_mes' }, { acao: 'teste_gratis', horas: 48 }, { acao: 'bloquear' }]) {
    r = await n.acaoAdmin(s.conta.id, corpo, adm);
    assert.equal(r.status, 200);
  }
  r = await n.acaoAdmin(s.conta.id, { acao: 'teste_gratis', horas: 24 }, adm); // conta bloqueada: 409, nada registrado
  assert.equal(r.dados.codigo, 'CONTA_BLOQUEADA');
  for (const corpo of [{ acao: 'definir_vencimento', pago_ate: '2027-05-10' }, { acao: 'desbloquear' }, { acao: 'observacao', observacao: 'combinou pagar dia 10' }]) {
    r = await n.acaoAdmin(s.conta.id, corpo, adm);
    assert.equal(r.status, 200);
  }

  const l = registros();
  assert.deepEqual(l.map((x) => x.acao), ['mais_um_mes', 'teste_gratis', 'bloquear', 'definir_vencimento', 'desbloquear', 'observacao']);
  for (const x of l) {
    assert.equal(x.admin_usuario, 'admin.teste');
    assert.equal(x.conta_usuario, s.conta.usuario);
    assert.ok(!Number.isNaN(Date.parse(x.em)));
    assert.ok(!JSON.stringify(x).includes('senha-admin'), 'a senha nunca vai para o registro');
  }
  const [mes, teste, bloq, venc] = l.map((x) => ({ antes: JSON.parse(x.antes), depois: JSON.parse(x.depois) }));
  assert.deepEqual(mes.antes, { status: 'pendente', pago_ate: null, teste_ate: null });
  assert.deepEqual(mes.depois, { status: 'ativa', pago_ate: mais(1), teste_ate: null });
  assert.equal(teste.depois.horas, 48);
  assert.ok(teste.depois.teste_ate);
  assert.equal(bloq.depois.status, 'cancelada');
  assert.equal(venc.depois.pago_ate, '2027-05-10');
  assert.equal(JSON.parse(l[5].depois).observacao, 'combinou pagar dia 10');
});
