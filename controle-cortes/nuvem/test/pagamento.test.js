'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');
const fs = require('node:fs');
const path = require('node:path');
const { hojeBrasil, somarDias } = require('../lib/util');
// QA 27 (decisão do dono): cada mensalidade/"+1 mês" = 30 dias exatos.
const mensal = (data, n) => somarDias(data, 30 * n);
const { cpfValido, cnpjValido } = require('../lib/pagamento');
const { verificarLicenca } = require('../lib/licenca');

const CPF = '529.982.247-25';
const CNPJ = '11.222.333/0001-81';

test('CPF e CNPJ', () => {
  assert.ok(cpfValido('52998224725'));
  assert.ok(!cpfValido('52998224724'));
  assert.ok(!cpfValido('11111111111'));
  assert.ok(cnpjValido('11222333000181'));
  assert.ok(!cnpjValido('11222333000182'));
});

test('pagamento em modo teste e webhook do Asaas', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const webhook = (corpo, token = 'token-webhook-teste') =>
    n.chamar('POST', '/v1/webhooks/asaas', { corpo, headers: token ? { 'asaas-access-token': token } : {} });

  await t.test('gera Pix e boleto falsos', async () => {
    const s = await n.registrar();
    let r = await n.chamar('GET', '/v1/pagamento', { token: s.access_token });
    assert.equal(r.dados.status, 'pendente');
    assert.equal(r.dados.valor_centavos, 8990, 'mensalidade padrão R$ 89,90');
    assert.equal(r.dados.cobranca_atual, null);
    assert.equal(r.dados.licenca_ativa, false);
    assert.equal(r.dados.dias_restantes, null);
    assert.equal(r.dados.modo_teste, true);
    assert.deepEqual(r.dados.historico, []);
    r = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } });
    assert.equal(r.status, 200);
    assert.equal(r.dados.modo_teste, true);
    assert.ok(r.dados.pix_copia_cola.includes('MODO-TESTE'));
    r = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'BOLETO', cpf_cnpj: CNPJ, nome: 'Empresa' } });
    assert.ok(r.dados.linha_digitavel);
    r = await n.chamar('GET', '/v1/pagamento', { token: s.access_token });
    assert.equal(r.dados.cobranca_atual.forma, 'BOLETO');
    r = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: '123', nome: 'X' } });
    assert.equal(r.dados.codigo, 'DADOS_INVALIDOS');
    r = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'CARTAO', cpf_cnpj: CPF, nome: 'X' } });
    assert.equal(r.dados.codigo, 'DADOS_INVALIDOS');
  });

  await t.test('webhook recusa sem token ou com token errado', async () => {
    let r = await webhook({ id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_x' } }, null);
    assert.equal(r.status, 401);
    r = await webhook({ id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_x' } }, 'token-errado');
    assert.equal(r.status, 401);
  });

  await t.test('PAYMENT_RECEIVED ativa a conta por 1 mês; idempotente por evento e por pagamento', async () => {
    const s = await n.registrar();
    const cob = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } });
    const pid = cob.dados.cobranca_id;
    let r = await webhook({ id: 'evt_a', event: 'PAYMENT_CONFIRMED', payment: { id: pid } });
    assert.equal(r.status, 200);
    const esperado = mensal(hojeBrasil(), 1);
    let eu = await n.chamar('GET', '/v1/eu', { token: s.access_token });
    assert.equal(eu.dados.conta.status, 'ativa');
    assert.equal(eu.dados.conta.pago_ate, esperado);
    // mesmo evento de novo e o RECEIVED do mesmo pagamento não somam outro mês
    await webhook({ id: 'evt_a', event: 'PAYMENT_CONFIRMED', payment: { id: pid } });
    r = await webhook({ id: 'evt_b', event: 'PAYMENT_RECEIVED', payment: { id: pid } });
    assert.equal(r.dados.repetido, true);
    eu = await n.chamar('GET', '/v1/eu', { token: s.access_token });
    assert.equal(eu.dados.conta.pago_ate, esperado);
    // sync liberado
    assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).status, 200);
    // outro pagamento (por externalReference) soma mais um mês a partir do pago_ate
    await webhook({ id: 'evt_c', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_outro', value: 89.9, externalReference: s.conta.id } });
    eu = await n.chamar('GET', '/v1/eu', { token: s.access_token });
    assert.equal(eu.dados.conta.pago_ate, mensal(esperado, 1));
    // eventos desconhecidos são aceitos e ignorados
    r = await webhook({ id: 'evt_d', event: 'PAYMENT_CREATED', payment: { id: 'pay_z' } });
    assert.equal(r.dados.ignorado, true);
    // histórico de pagamentos recebidos (mais recente primeiro), sem repetidos
    const est = await n.chamar('GET', '/v1/pagamento', { token: s.access_token });
    assert.equal(est.dados.historico.length, 2);
    assert.deepEqual(Object.keys(est.dados.historico[0]).sort(), ['estornado', 'forma', 'pago_em', 'reembolso_parcial', 'referencia', 'valor_centavos']);
    assert.deepEqual(est.dados.historico.map((h) => h.referencia).sort(), [pid, 'pay_outro'].sort());
    assert.equal(est.dados.historico.find((h) => h.referencia === pid).forma, 'PIX');
    assert.equal(est.dados.historico.find((h) => h.referencia === pid).valor_centavos, 8990);
    assert.equal(est.dados.licenca_ativa, true);
    assert.ok(est.dados.dias_restantes >= 56);
    assert.equal(est.dados.cobranca_atual, null, 'cobrança paga deixa de ser a atual');
  });

  await t.test('simular pagamento (modo teste) libera na hora, pelo mesmo caminho do webhook', async () => {
    const s = await n.registrar();
    assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).status, 402);
    const cob = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'BOLETO', cpf_cnpj: CPF, nome: 'Fulano' } });
    let r = await n.chamar('POST', '/v1/pagamento/simular', { token: s.access_token });
    assert.equal(r.status, 200);
    assert.equal(r.dados.pago_ate, mensal(hojeBrasil(), 1));
    // liberado na hora: sync, /v1/eu e licença nova
    assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).status, 200);
    const eu = await n.chamar('GET', '/v1/eu', { token: s.access_token });
    assert.equal(eu.dados.conta.licenca_ativa, true);
    const est = await n.chamar('GET', '/v1/pagamento', { token: s.access_token });
    assert.equal(est.dados.historico.length, 1);
    assert.equal(est.dados.historico[0].referencia, cob.dados.cobranca_id, 'marcou a cobrança atual como paga');
    assert.equal(est.dados.historico[0].forma, 'BOLETO');
    // o webhook "de verdade" chegando depois para a mesma cobrança não soma outro mês (idempotente)
    r = await webhook({ id: 'evt_sim_real', event: 'PAYMENT_RECEIVED', payment: { id: cob.dados.cobranca_id } });
    assert.equal(r.dados.repetido, true);
    // sem cobrança aberta, a simulação cria uma de teste e credita mais um mês
    r = await n.chamar('POST', '/v1/pagamento/simular', { token: s.access_token });
    assert.equal(r.dados.pago_ate, mensal(hojeBrasil(), 2));
    assert.equal((await n.chamar('GET', '/v1/pagamento', { token: s.access_token })).dados.historico.length, 2);
    // sem sessão não simula; admin não paga
    assert.equal((await n.chamar('POST', '/v1/pagamento/simular')).status, 401);
    const adm = await n.entrarAdmin();
    assert.equal((await n.chamar('POST', '/v1/pagamento/simular', { token: adm.access_token })).dados.codigo, 'NAO_PRECISA_PAGAR');
  });

  await t.test('licença sem tolerância: vale até 23:59:59 de pago_ate (Brasília) e vence no dia seguinte', async () => {
    const s = await n.registrar();
    const hoje = hojeBrasil();
    await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: hoje });
    const pub = fs.readFileSync(path.join(n.dataDir, 'licenca-publica.pem'), 'utf8');
    let eu = await n.chamar('GET', '/v1/eu', { token: s.access_token });
    assert.equal(eu.dados.conta.licenca_ativa, true);
    assert.equal(eu.dados.conta.dias_restantes, 0);
    const lic = verificarLicenca(eu.dados.licenca, pub);
    assert.equal(lic.valido_ate, new Date(`${hoje}T23:59:59-03:00`).toISOString());
    assert.equal(lic.perfil_id, null, 'licença é da conta + computador, não de um perfil');
    // pago_ate = ontem → já bloqueado (sem os 3 dias de tolerância da v2)
    await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: somarDias(hoje, -1) });
    eu = await n.chamar('GET', '/v1/eu', { token: s.access_token });
    assert.equal(eu.dados.conta.licenca_ativa, false);
    assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).status, 402);
    assert.ok(Date.parse(verificarLicenca(eu.dados.licenca, pub).valido_ate) <= Date.now(), 'licença nova já vem vencida');
    // e com o relógio da nuvem no dia seguinte a pago_ate a conta também vence
    await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: hoje });
    n.relogio.deslocamentoMs = 86400_000;
    try {
      assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).status, 402);
    } finally { n.relogio.deslocamentoMs = 0; }
  });

  await t.test('admin não paga', async () => {
    const adm = await n.entrarAdmin();
    const r = await n.chamar('POST', '/v1/pagamento', { token: adm.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Adm' } });
    assert.equal(r.dados.codigo, 'NAO_PRECISA_PAGAR');
  });
});

test('pagamento com Asaas (fetch falso) monta as chamadas certas', async (t) => {
  const chamadas = [];
  const fetchFalso = async (url, op) => {
    chamadas.push({ url, metodo: op.method, corpo: op.body ? JSON.parse(op.body) : null, chave: op.headers.access_token });
    const responder = (o) => ({ ok: true, status: 200, json: async () => o });
    if (url.endsWith('/customers')) return responder({ id: 'cus_123' });
    if (url.endsWith('/payments')) return responder({ id: 'pay_' + chamadas.length, bankSlipUrl: 'https://boleto' });
    if (url.endsWith('/pixQrCode')) return responder({ payload: 'PIXREAL', encodedImage: 'iVBOR' });
    if (url.endsWith('/identificationField')) return responder({ identificationField: '1234' });
    return { ok: false, status: 404, json: async () => ({ errors: [{ description: 'não achou' }] }) };
  };
  const n = await subirNuvem({ asaasApiKey: 'chave-teste', asaasBaseUrl: 'https://asaas.falso/v3', fetch: fetchFalso });
  t.after(() => n.fechar());
  const s = await n.registrar();
  let r = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: CPF, nome: 'Fulano' } });
  assert.equal(r.status, 200);
  assert.equal(r.dados.modo_teste, false);
  assert.equal(r.dados.pix_copia_cola, 'PIXREAL');
  assert.equal(chamadas[0].url, 'https://asaas.falso/v3/customers');
  assert.equal(chamadas[0].corpo.cpfCnpj, '52998224725');
  assert.equal(chamadas[0].chave, 'chave-teste');
  assert.equal(chamadas[1].corpo.billingType, 'PIX');
  assert.equal(chamadas[1].corpo.value, 89.9);
  assert.equal(chamadas[1].corpo.externalReference, s.conta.id);
  // cliente reaproveitado na 2ª cobrança com o mesmo documento
  r = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'BOLETO', cpf_cnpj: CPF, nome: 'Fulano' } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.linha_digitavel, '1234');
  assert.equal(r.dados.boleto_url, 'https://boleto');
  assert.equal(chamadas.filter((c) => c.url.endsWith('/customers')).length, 1);
});

test('simular pagamento NÃO existe fora do modo teste', async (t) => {
  await t.test('com ASAAS_API_KEY: 404', async () => {
    const n = await subirNuvem({ asaasApiKey: 'chave-real' });
    try {
      const s = await n.registrar();
      const r = await n.chamar('POST', '/v1/pagamento/simular', { token: s.access_token });
      assert.equal(r.status, 404);
      assert.equal(r.dados.codigo, 'NAO_ENCONTRADO');
      assert.equal((await n.chamar('GET', '/v1/pagamento', { token: s.access_token })).dados.modo_teste, false);
      assert.equal((await n.chamar('GET', '/v1/eu', { token: s.access_token })).dados.conta.status, 'pendente');
    } finally { await n.fechar(); }
  });
  await t.test('com NODE_ENV=production (mesmo sem chave do Asaas): 404', async () => {
    const antes = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    let n;
    try {
      n = await subirNuvem();
      const s = await n.registrar();
      const r = await n.chamar('POST', '/v1/pagamento/simular', { token: s.access_token });
      assert.equal(r.status, 404);
      assert.equal((await n.chamar('GET', '/v1/pagamento', { token: s.access_token })).dados.modo_teste, false);
      assert.equal((await n.chamar('GET', '/v1/eu', { token: s.access_token })).dados.conta.licenca_ativa, false);
    } finally {
      if (antes === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = antes;
      if (n) await n.fechar();
    }
  });
});
