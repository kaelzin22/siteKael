'use strict';
// Testes de segurança da API (auditoria): bypass de pagamento, isolamento entre contas, limites.
// Rodar: node --no-warnings --test nuvem/test/seguranca-api.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');

test('isolamento entre contas e bypass de pagamento', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());

  await t.test('id de corte de outra conta não sobrescreve nem vaza dados', async () => {
    const a = await n.registrar();
    const b = await n.registrar();
    await n.liberar(a.conta.id);
    await n.liberar(b.conta.id);
    const corteA = novoCorte({ cliente: 'Segredo da A' });
    let r = await n.chamar('POST', '/v1/sync', { token: a.access_token, corpo: { mudancas: [corteA] } });
    assert.equal(r.status, 200);
    // B tenta "editar" e excluir o corte da A usando o mesmo UUID, com alterado_em mais novo.
    const depois = new Date(Date.now() + 60_000).toISOString();
    r = await n.chamar('POST', '/v1/sync', {
      token: b.access_token,
      corpo: { mudancas: [{ ...corteA, cliente: 'Hacker', alterado_em: depois }, { id: corteA.id.toUpperCase(), excluido: 1, alterado_em: depois }] },
    });
    assert.equal(r.status, 200);
    r = await n.chamar('GET', '/v1/sync?desde=0', { token: a.access_token });
    const visto = r.dados.cortes.find((c) => c.id === corteA.id);
    assert.equal(visto.cliente, 'Segredo da A');
    assert.equal(visto.excluido, 0);
    // E B nunca recebe o corte original da A.
    r = await n.chamar('GET', '/v1/sync?desde=0', { token: b.access_token });
    assert.ok(!r.dados.cortes.some((c) => c.cliente === 'Segredo da A'));
  });

  await t.test('cliente não consegue mudar o próprio status/pago_ate', async () => {
    const s = await n.registrar();
    let r = await n.chamar('PUT', '/v1/conta', { token: s.access_token, corpo: { nome: 'X', status: 'ativa', pago_ate: '2099-01-01', super_admin: 1 } });
    assert.equal(r.status, 200);
    r = await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: s.access_token, corpo: { status: 'ativa', pago_ate: '2099-01-01' } });
    assert.equal(r.status, 403);
    r = await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: s.access_token, corpo: { acao: 'mais_um_mes', senha: 'segredo123' } });
    assert.equal(r.status, 403);
    // criar perfil com campos de admin não vira admin
    r = await n.chamar('POST', '/v1/perfis', { token: s.access_token, corpo: { nome: 'X', super_admin: 1 } });
    assert.equal(r.status, 402);
    r = await n.chamar('GET', '/v1/admin/clientes', { token: s.access_token });
    assert.equal(r.status, 403);
    r = await n.chamar('GET', '/v1/eu', { token: s.access_token });
    assert.equal(r.dados.conta.status, 'pendente');
    assert.equal(r.dados.conta.super_admin, false);
    assert.equal(r.dados.conta.pago_ate, null);
    r = await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
    assert.equal(r.status, 402);
  });

  await t.test('sem token / token de sessão encerrada não acessa nada', async () => {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    for (const [m, rota] of [['GET', '/v1/sync?desde=0'], ['GET', '/v1/eu'], ['GET', '/v1/aparelhos'], ['GET', '/v1/pagamento'],
      ['GET', '/v1/perfis'], ['POST', '/v1/perfis'], ['PUT', '/v1/conta'], ['POST', '/v1/conta/senha'], ['POST', '/v1/pagamento/simular'],
      ['GET', '/v1/admin/clientes']]) {
      const r = await n.chamar(m, rota);
      assert.equal(r.status, 401, rota);
    }
    await n.chamar('POST', '/v1/sair', { token: s.access_token });
    const r = await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
    assert.equal(r.status, 401);
  });

  await t.test('aparelho de outra conta não pode ser removido', async () => {
    const a = await n.registrar();
    const b = await n.registrar();
    const lista = await n.chamar('GET', '/v1/aparelhos', { token: a.access_token });
    const idA = lista.dados[0].id;
    const r = await n.chamar('DELETE', '/v1/aparelhos/' + idA, { token: b.access_token });
    assert.equal(r.status, 404);
    assert.equal((await n.chamar('GET', '/v1/aparelhos', { token: a.access_token })).dados.length, 1);
  });

  await t.test('webhook: valor menor que o cobrado não libera; token vazio não autentica', async () => {
    const s = await n.registrar();
    const cob = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: '529.982.247-25', nome: 'Fulano' } });
    assert.equal(cob.status, 200);
    const pid = cob.dados.cobranca_id;
    let r = await n.chamar('POST', '/v1/webhooks/asaas', {
      headers: { 'asaas-access-token': 'token-webhook-teste' },
      corpo: { id: 'evt_barato', event: 'PAYMENT_RECEIVED', payment: { id: pid, value: 0.01 } },
    });
    assert.equal(r.status, 200);
    assert.equal((await n.chamar('GET', '/v1/eu', { token: s.access_token })).dados.conta.status, 'pendente');
    r = await n.chamar('POST', '/v1/webhooks/asaas', {
      headers: { 'asaas-access-token': '' },
      corpo: { id: 'evt_vazio', event: 'PAYMENT_RECEIVED', payment: { id: pid } },
    });
    assert.equal(r.status, 401);
    r = await n.chamar('POST', '/v1/webhooks/asaas', {
      headers: { 'asaas-access-token': 'token-webhook-teste' },
      corpo: { id: 'evt_certo', event: 'PAYMENT_RECEIVED', payment: { id: pid, value: 99.9 } },
    });
    assert.equal((await n.chamar('GET', '/v1/eu', { token: s.access_token })).dados.conta.status, 'ativa');
  });
});

test('webhook desligado quando ASAAS_WEBHOOK_TOKEN não está definido', async (t) => {
  const n = await subirNuvem({ asaasWebhookToken: '' });
  t.after(() => n.fechar());
  for (const token of ['', 'qualquer']) {
    const r = await n.chamar('POST', '/v1/webhooks/asaas', {
      headers: { 'asaas-access-token': token }, corpo: { id: 'e' + token, event: 'PAYMENT_RECEIVED', payment: { id: 'p' } },
    });
    assert.equal(r.status, 401);
  }
});

test('limites de tentativas: por usuário, por conta (cobranças) e IP atrás de proxy', async (t) => {
  const n = await subirNuvem({ limiteEntrarUsuario: 3, limitePagamento: 2, limiteEntrarErrosIp: 4, confiarProxy: true });
  t.after(() => n.fechar());
  const s = await n.registrar();
  const usuario = (await n.chamar('GET', '/v1/eu', { token: s.access_token })).dados.conta.usuario;

  await t.test('mesmo usuário vindo de IPs diferentes é limitado', async () => {
    let ultimo;
    for (let i = 0; i < 4; i++) {
      ultimo = await n.chamar('POST', '/v1/entrar', {
        headers: { 'X-Forwarded-For': '10.0.0.' + i },
        corpo: { usuario: usuario.toUpperCase(), senha: 'errada' + i, device_id: n.novoDevice() },
      });
    }
    assert.equal(ultimo.status, 429);
  });

  await t.test('com proxy confiável, o limite por IP usa o último X-Forwarded-For', async () => {
    const tentar = (xff) => n.chamar('POST', '/v1/entrar', {
      headers: { 'X-Forwarded-For': xff }, corpo: { usuario: 'ninguem' + Math.random(), senha: 'x', device_id: n.novoDevice() },
    });
    for (let i = 0; i < 4; i++) assert.equal((await tentar(`1.1.1.${i}, 203.0.113.9`)).status, 401);
    // Forjar o começo da lista não ajuda: o IP real (último) é o mesmo.
    assert.equal((await tentar('9.9.9.9, 203.0.113.9')).status, 429);
    // Outro IP real segue livre.
    assert.equal((await tentar('203.0.113.10')).status, 401);
  });

  await t.test('gerar cobrança tem limite por conta', async () => {
    const corpo = { forma: 'PIX', cpf_cnpj: '52998224725', nome: 'Fulano' };
    assert.equal((await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo })).status, 200);
    assert.equal((await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo })).status, 200);
    assert.equal((await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo })).status, 429);
  });
});

test('produção sem ADMIN_USUARIO/ADMIN_SENHA não sobe', async () => {
  const antes = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(() => subirNuvem({ adminPadrao: true }), /ADMIN_USUARIO/);
  } finally {
    if (antes === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = antes;
  }
});
