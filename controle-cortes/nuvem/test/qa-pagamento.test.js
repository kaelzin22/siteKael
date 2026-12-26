'use strict';
// QA (pagamento, assinatura, admin e tentativas de burla): regressões dos bugs achados nos testes de mesa.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');
const { hojeBrasil, somarDias } = require('../lib/util');
// QA 27 (decisão do dono): cada mensalidade/"+1 mês" = 30 dias exatos.
const mensal = (data, n) => somarDias(data, 30 * n);

const CPF = '52998224725';

test('QA pagamento: webhook não credita com valor inválido nem pagamento avulso barato', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const webhook = (corpo) => n.chamar('POST', '/v1/webhooks/asaas', { corpo, headers: { 'asaas-access-token': 'token-webhook-teste' } });
  const status = async (s) => (await n.chamar('GET', '/v1/eu', { token: s.access_token })).dados.conta;

  await t.test('valor como texto ("9.99") ou null não paga a cobrança', async () => {
    const s = await n.registrar();
    const cob = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } });
    const pid = cob.dados.cobranca_id;
    for (const [i, value] of [['s', '9.99'], ['n', null], ['o', { v: 89.9 }]]) {
      const r = await webhook({ id: 'evt_txt_' + i, event: 'PAYMENT_RECEIVED', payment: { id: pid, value } });
      assert.equal(r.status, 200);
      assert.equal(r.dados.ignorado, true, `valor ${JSON.stringify(value)} deveria ser ignorado`);
    }
    assert.equal((await status(s)).status, 'pendente');
    // o pagamento certo continua funcionando depois
    await webhook({ id: 'evt_txt_ok', event: 'PAYMENT_RECEIVED', payment: { id: pid, value: 89.9 } });
    assert.equal((await status(s)).pago_ate, mensal(hojeBrasil(), 1));
  });

  await t.test('pagamento sem cobrança nossa (só externalReference) precisa ter o valor da mensalidade', async () => {
    const s = await n.registrar();
    let r = await webhook({ id: 'evt_av_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_avulso_1', value: 0.01, externalReference: s.conta.id } });
    assert.equal(r.dados.ignorado, true);
    r = await webhook({ id: 'evt_av_2', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_avulso_2', externalReference: s.conta.id } });
    assert.equal(r.dados.ignorado, true, 'sem valor e sem cobrança nossa não credita');
    assert.equal((await status(s)).status, 'pendente');
    r = await webhook({ id: 'evt_av_3', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_avulso_3', value: 89.9, externalReference: s.conta.id } });
    assert.equal((await status(s)).status, 'ativa');
  });

  await t.test('cobrança de uma conta com externalReference de outra credita só o dono da cobrança', async () => {
    const a = await n.registrar();
    const b = await n.registrar();
    const cob = await n.chamar('POST', '/v1/pagamento', { token: b.access_token, corpo: { forma: 'BOLETO', cpf_cnpj: CPF, nome: 'Fulano' } });
    await webhook({ id: 'evt_cruz', event: 'PAYMENT_RECEIVED', payment: { id: cob.dados.cobranca_id, value: 89.9, externalReference: a.conta.id } });
    assert.equal((await status(a)).status, 'pendente');
    assert.equal((await status(b)).status, 'ativa');
  });

  await t.test('header asaas-access-token duplicado não autentica', async () => {
    const s = await n.registrar();
    const cob = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } });
    const resp = await fetch(n.base + '/v1/webhooks/asaas', {
      method: 'POST',
      headers: [['content-type', 'application/json'], ['asaas-access-token', 'token-webhook-teste'], ['asaas-access-token', 'token-webhook-teste']],
      body: JSON.stringify({ id: 'evt_dup', event: 'PAYMENT_RECEIVED', payment: { id: cob.dados.cobranca_id, value: 89.9 } }),
    });
    assert.equal(resp.status, 401);
    assert.equal((await status(s)).status, 'pendente');
  });
});

test('QA admin: senha de outra conta não vale e usuário parecido com o do admin não registra', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const cliente = await n.registrar();
  const adm = await n.entrarAdmin();
  const r = await n.chamar('PUT', '/v1/admin/clientes/' + cliente.conta.id, { token: adm.access_token, corpo: { acao: 'mais_um_mes', senha: 'segredo123' } });
  assert.equal(r.status, 400);
  assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
  // a conta comum com a própria senha também não consegue
  const r2 = await n.chamar('PUT', '/v1/admin/clientes/' + cliente.conta.id, { token: cliente.access_token, corpo: { acao: 'mais_um_mes', senha: 'segredo123' } });
  assert.equal(r2.status, 403);
  for (const usuario of ['ADMIN.TESTE', 'Admin.Teste', ' admin.teste', 'admin.teste ', 'аdmin.teste', 'admin.teste\u200b', 'ａdmin.teste']) {
    const rr = await n.chamar('POST', '/v1/registrar', { corpo: { nome: 'X', usuario, senha: 'segredo123', device_id: n.novoDevice() } });
    assert.ok(rr.status === 409 || rr.status === 400, `"${usuario}" não pode ser registrado (${rr.status})`);
  }
  const lista = await n.chamar('GET', '/v1/admin/clientes', { token: adm.access_token });
  assert.ok(!lista.dados.some((c) => c.usuario.toLowerCase() === 'admin.teste'));
  assert.equal((await n.chamar('GET', '/v1/eu', { token: cliente.access_token })).dados.conta.status, 'pendente');
});
