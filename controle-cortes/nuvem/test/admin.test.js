'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');
const { hojeBrasil, somarMeses } = require('../lib/util');

test('painel do super admin', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar({ nome: 'Confecção Maria' });
  const adm = await n.entrarAdmin();

  let r = await n.chamar('GET', '/v1/admin/clientes', { token: s.access_token });
  assert.equal(r.status, 403);
  r = await n.chamar('GET', '/v1/admin/clientes', { token: adm.access_token });
  assert.equal(r.status, 200);
  assert.equal(r.dados.length, 1); // a conta interna do admin não aparece
  const c = r.dados[0];
  assert.equal(c.nome, 'Confecção Maria');
  assert.equal(c.status, 'pendente');
  assert.equal(c.aparelhos, 1);
  assert.equal(c.cortes, 0);
  assert.equal(c.usuarios.length, 1);

  r = await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: adm.access_token, corpo: { status: 'ativa', observacao: 'pagou em dinheiro' } });
  assert.equal(r.dados.status, 'ativa');
  assert.equal(r.dados.pago_ate, somarMeses(hojeBrasil(), 1));
  assert.equal(r.dados.observacao, 'pagou em dinheiro');
  await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [novoCorte()] } });
  r = await n.chamar('GET', '/v1/admin/clientes', { token: adm.access_token });
  assert.equal(r.dados[0].cortes, 1);

  r = await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: adm.access_token, corpo: { pago_ate: '2027-05-31' } });
  assert.equal(r.dados.pago_ate, '2027-05-31');
  r = await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: adm.access_token, corpo: { status: 'invalido' } });
  assert.equal(r.status, 400);
  r = await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: adm.access_token, corpo: { pago_ate: '31/05/2027' } });
  assert.equal(r.status, 400);
  r = await n.chamar('PUT', '/v1/admin/clientes/00000000-0000-0000-0000-000000000000', { token: adm.access_token, corpo: { status: 'ativa' } });
  assert.equal(r.status, 404);

  // conta vencida vira "atrasada" na rotina periódica, e continua usando por 3 dias de tolerância
  await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: adm.access_token, corpo: { pago_ate: somarMeses(hojeBrasil(), -1) } });
  n.nuvem.rodarRetencao();
  r = await n.chamar('GET', '/v1/admin/clientes', { token: adm.access_token });
  assert.equal(r.dados[0].status, 'atrasada');
  assert.equal(r.dados[0].licenca_ativa, false);
  assert.equal((await n.chamar('GET', '/v1/sync', { token: s.access_token })).status, 402);
});

test('rotas desconhecidas e método errado', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  assert.equal((await n.chamar('GET', '/v1/nada')).dados.codigo, 'NAO_ENCONTRADO');
  assert.equal((await n.chamar('GET', '/v1/entrar')).status, 405);
  assert.equal((await n.chamar('GET', '/v1/eu')).status, 401);
});
