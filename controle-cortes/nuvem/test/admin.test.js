'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');
const { hojeBrasil, somarDias } = require('../lib/util');
// QA 27 (decisão do dono): cada mensalidade/"+1 mês" = 30 dias exatos.
const mensal = (data, n) => somarDias(data, 30 * n);

test('painel do super admin (aba Clientes)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar({ nome: 'Confecção Maria' });
  const adm = await n.entrarAdmin();
  const hoje = hojeBrasil();
  const acao = (corpo, contaId = s.conta.id) => n.acaoAdmin(contaId, corpo, adm);
  const situacao = async () => (await n.chamar('GET', '/v1/admin/clientes', { token: adm.access_token })).dados.find((c) => c.conta_id === s.conta.id);

  await t.test('lista as contas com os campos v3 (sem a conta do admin)', async () => {
    let r = await n.chamar('GET', '/v1/admin/clientes', { token: s.access_token });
    assert.equal(r.status, 403);
    r = await n.chamar('GET', '/v1/admin/clientes', { token: adm.access_token });
    assert.equal(r.status, 200);
    assert.equal(r.dados.length, 1);
    const c = r.dados[0];
    assert.deepEqual(Object.keys(c).sort(), ['aparelhos', 'aparelhos_em_uso', 'conta_id', 'cortes', 'criado_em', 'dias_restantes', 'em_teste', 'email', 'email_verificado', 'estornado', 'licenca_ativa', 'nome',
      'observacao', 'pago_ate', 'perfis', 'status', 'teste_acabou', 'teste_ate', 'ultimo_acesso', 'ultimo_pagamento', 'usuario'].sort());
    assert.equal(c.nome, 'Confecção Maria');
    assert.equal(c.usuario, s.conta.usuario);
    assert.equal(c.status, 'pendente');
    assert.equal(c.aparelhos, 1);
    assert.equal(c.cortes, 0);
    assert.deepEqual(c.perfis, []);
    assert.equal(c.ultimo_pagamento, null);
  });

  await t.test('toda ação exige a senha do admin; senha errada não muda nada', async () => {
    const antes = await situacao();
    for (const corpo of [{ acao: 'mais_um_mes' }, { acao: 'mais_um_mes', senha: '' }, { acao: 'mais_um_mes', senha: 'errada' },
      { acao: 'bloquear', senha: 'segredo123' /* senha do cliente não serve */ }, { acao: 'definir_vencimento', pago_ate: '2099-01-01', senha: 'x' }]) {
      const r = await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: adm.access_token, corpo });
      assert.equal(r.status, 400, JSON.stringify(corpo));
      assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
    }
    assert.deepEqual(await situacao(), antes);
    // ação inválida
    assert.equal((await acao({ acao: 'apagar_tudo' })).dados.codigo, 'DADOS_INVALIDOS');
    assert.equal((await acao({ status: 'ativa' })).dados.codigo, 'DADOS_INVALIDOS', 'formato antigo (v2) não vale');
    // cliente comum não usa a rota nem com a senha do admin
    const r = await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: s.access_token, corpo: { acao: 'mais_um_mes', senha: 'senha-admin' } });
    assert.equal(r.status, 403);
    assert.equal((await acao({ acao: 'mais_um_mes' }, '00000000-0000-0000-0000-000000000000')).status, 404);
  });

  await t.test('mais um mês, bloquear, desbloquear, vencimento e observação', async () => {
    let r = await acao({ acao: 'mais_um_mes' });
    assert.equal(r.status, 200);
    assert.equal(r.dados.status, 'ativa');
    assert.equal(r.dados.pago_ate, mensal(hoje, 1));
    assert.equal(r.dados.licenca_ativa, true);
    assert.ok(r.dados.dias_restantes >= 28);
    r = await acao({ acao: 'mais_um_mes' });
    assert.equal(r.dados.pago_ate, mensal(hoje, 2), 'soma a partir do pago_ate quando ainda está em dia');

    await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [novoCorte()] } });
    await n.criarPerfil(s, 'Maria');
    r = await acao({ acao: 'observacao', observacao: 'pagou em dinheiro' });
    assert.equal(r.dados.observacao, 'pagou em dinheiro');
    assert.equal(r.dados.cortes, 1);
    assert.deepEqual(r.dados.perfis, ['Maria']);

    r = await acao({ acao: 'bloquear' });
    assert.equal(r.dados.status, 'cancelada');
    assert.equal(r.dados.licenca_ativa, false);
    assert.equal((await n.chamar('GET', '/v1/sync', { token: s.access_token })).status, 402, 'bloqueio vale na hora');
    r = await acao({ acao: 'desbloquear' });
    assert.equal(r.dados.status, 'ativa');
    assert.equal((await n.chamar('GET', '/v1/sync', { token: s.access_token })).status, 200);

    r = await acao({ acao: 'definir_vencimento', pago_ate: '31/05/2027' });
    assert.equal(r.status, 400);
    r = await acao({ acao: 'definir_vencimento', pago_ate: '2027-05-31' });
    assert.equal(r.dados.pago_ate, '2027-05-31');
    // vencimento no passado: fica atrasada (bloqueada) até pagar
    r = await acao({ acao: 'definir_vencimento', pago_ate: somarDias(hoje, -1) });
    assert.equal(r.dados.status, 'atrasada');
    assert.equal(r.dados.licenca_ativa, false);
    // desbloquear com vencimento no passado continua bloqueado
    r = await acao({ acao: 'desbloquear' });
    assert.equal(r.dados.licenca_ativa, false);
    // bloqueada + definir vencimento futuro continua bloqueada
    await acao({ acao: 'bloquear' });
    r = await acao({ acao: 'definir_vencimento', pago_ate: mensal(hoje, 1) });
    assert.equal(r.dados.status, 'cancelada');
    r = await acao({ acao: 'desbloquear' });
    assert.equal(r.dados.status, 'ativa');
    // o cliente não consegue mudar o próprio status pela rota da conta
    await n.chamar('PUT', '/v1/conta', { token: s.access_token, corpo: { nome: 'X', status: 'ativa', pago_ate: '2099-01-01', super_admin: 1 } });
    assert.equal((await situacao()).pago_ate, mensal(hoje, 1));
  });

  await t.test('rotina periódica: conta ativa com pago_ate < hoje vira "atrasada" (sem tolerância)', async () => {
    await acao({ acao: 'definir_vencimento', pago_ate: hoje });
    assert.equal((await situacao()).licenca_ativa, true, 'vence no fim do dia pago_ate');
    n.nuvem.ctx.db.prepare(`UPDATE contas SET pago_ate = ?, status = 'ativa' WHERE id = ?`).run(somarDias(hoje, -1), s.conta.id);
    n.nuvem.rodarRetencao();
    const st = n.nuvem.ctx.db.prepare('SELECT status FROM contas WHERE id = ?').get(s.conta.id).status;
    assert.equal(st, 'atrasada');
    assert.equal((await situacao()).licenca_ativa, false);
    assert.equal((await n.chamar('GET', '/v1/sync', { token: s.access_token })).status, 402);
  });
});

test('senha do admin: tentativas erradas são limitadas', async (t) => {
  const n = await subirNuvem({ limiteSenhaAdmin: 3 });
  t.after(() => n.fechar());
  const s = await n.registrar();
  const adm = await n.entrarAdmin();
  for (let i = 0; i < 3; i++) assert.equal((await n.acaoAdmin(s.conta.id, { acao: 'mais_um_mes', senha: 'errada' }, adm)).dados.codigo, 'SENHA_INCORRETA');
  const r = await n.acaoAdmin(s.conta.id, { acao: 'mais_um_mes' }, adm);
  assert.equal(r.status, 429, 'depois do limite nem a senha certa passa (até a janela acabar)');
  assert.equal(n.nuvem.ctx.db.prepare('SELECT status FROM contas WHERE id = ?').get(s.conta.id).status, 'pendente');
});

test('rotas desconhecidas e método errado', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  assert.equal((await n.chamar('GET', '/v1/nada')).dados.codigo, 'NAO_ENCONTRADO');
  assert.equal((await n.chamar('GET', '/v1/entrar')).status, 405);
  assert.equal((await n.chamar('GET', '/v1/eu')).status, 401);
});
