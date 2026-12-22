'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');
const { somarMeses, hojeBrasil } = require('../lib/util');

test('sincronização de cortes', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());

  await t.test('conta pendente recebe 402 ASSINATURA_INATIVA; liberada passa', async () => {
    const s = await n.registrar();
    let r = await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
    assert.equal(r.status, 402);
    assert.equal(r.dados.codigo, 'ASSINATURA_INATIVA');
    r = await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [novoCorte()] } });
    assert.equal(r.status, 402);
    await n.liberar(s.conta.id);
    r = await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.dados.cortes, []);
    // admin bloqueia => volta a 402 na hora, mesmo com pago_ate no futuro
    const adm = await n.entrarAdmin();
    await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: adm.access_token, corpo: { status: 'cancelada' } });
    r = await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
    assert.equal(r.status, 402);
  });

  await t.test('envio, recebimento incremental, última escrita vence, lápide', async () => {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    const tk = s.access_token;
    const c1 = novoCorte({ cliente: 'Ateliê Ação' });
    const c2 = novoCorte({ referencia: 'REF-2' });
    let r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [c1, c2] } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.dados.aplicadas.map((a) => a.rev), [1, 2]);
    assert.equal(r.dados.rev_atual, 2);

    r = await n.chamar('GET', '/v1/sync?desde=0', { token: tk });
    assert.equal(r.dados.cortes.length, 2);
    assert.equal(r.dados.cortes[0].cliente, 'Ateliê Ação');
    assert.equal(r.dados.reset, false);
    r = await n.chamar('GET', '/v1/sync?desde=2', { token: tk });
    assert.equal(r.dados.cortes.length, 0);

    // alteração mais antiga perde
    const velho = { ...c1, observacao: 'antiga', alterado_em: new Date(Date.parse(c1.alterado_em) - 60_000).toISOString() };
    r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [velho] } });
    assert.equal(r.dados.aplicadas[0].ignorada, true);
    // mais nova vence
    const baixa = { ...c1, data_saida: '2026-12-10', saida_por: 'Bia', alterado_em: new Date(Date.now() + 1000).toISOString() };
    r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [baixa] } });
    assert.equal(r.dados.aplicadas[0].rev, 3);
    r = await n.chamar('GET', '/v1/sync?desde=2', { token: tk });
    assert.equal(r.dados.cortes.length, 1);
    assert.equal(r.dados.cortes[0].data_saida, '2026-12-10');

    // exclusão (lápide) apaga os dados e não "ressuscita" com edição posterior
    const lapide = { id: c2.id, excluido: 1, alterado_em: new Date(Date.now() + 2000).toISOString() };
    r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [lapide] } });
    assert.equal(r.dados.rejeitadas.length, 0);
    r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [{ ...c2, alterado_em: new Date(Date.now() + 3000).toISOString() }] } });
    assert.equal(r.dados.aplicadas[0].ignorada, true);
    r = await n.chamar('GET', '/v1/sync?desde=3', { token: tk });
    assert.equal(r.dados.cortes[0].excluido, 1);
    assert.equal(r.dados.cortes[0].cliente, '');
  });

  await t.test('exclusão sempre vence, mesmo com carimbo mais antigo que a última edição', async () => {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    const tk = s.access_token;
    const c = novoCorte();
    const editado = { ...c, observacao: 'editado depois', alterado_em: new Date(Date.now() + 2000).toISOString() };
    await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [c, editado] } });
    const r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [{ id: c.id, excluido: 1, alterado_em: c.alterado_em }] } });
    assert.ok(!r.dados.aplicadas[0].ignorada);
    const g = await n.chamar('GET', '/v1/sync?desde=0', { token: tk });
    assert.equal(g.dados.cortes[0].excluido, 1);
    // edição que chega depois da exclusão é ignorada e devolve a versão que vale (lápide)
    const r2 = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [{ ...editado, alterado_em: new Date(Date.now() + 9000).toISOString() }] } });
    assert.equal(r2.dados.aplicadas[0].ignorada, true);
    assert.equal(r2.dados.aplicadas[0].atual.excluido, 1);
  });

  await t.test('isolamento: uma conta nunca vê cortes de outra (nem com o mesmo id)', async () => {
    const a = await n.registrar();
    const b = await n.registrar();
    await n.liberar(a.conta.id);
    await n.liberar(b.conta.id);
    const c = novoCorte({ cliente: 'Segredo da A' });
    await n.chamar('POST', '/v1/sync', { token: a.access_token, corpo: { mudancas: [c] } });
    await n.chamar('POST', '/v1/sync', { token: b.access_token, corpo: { mudancas: [{ ...c, cliente: 'Da B', alterado_em: new Date(Date.now() + 5000).toISOString() }] } });
    const ra = await n.chamar('GET', '/v1/sync?desde=0', { token: a.access_token });
    const rb = await n.chamar('GET', '/v1/sync?desde=0', { token: b.access_token });
    assert.equal(ra.dados.cortes.length, 1);
    assert.equal(ra.dados.cortes[0].cliente, 'Segredo da A');
    assert.equal(rb.dados.cortes[0].cliente, 'Da B');
    // super admin não vê cortes de clientes misturados
    const adm = await n.entrarAdmin();
    const radm = await n.chamar('GET', '/v1/sync?desde=0', { token: adm.access_token });
    assert.equal(radm.status, 200);
    assert.ok(radm.dados.cortes.every((k) => k.cliente !== 'Segredo da A' && k.cliente !== 'Da B'));
  });

  await t.test('validação: itens inválidos vão para "rejeitadas", limites de quantidade e tamanho', async () => {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    const tk = s.access_token;
    const ruins = [
      novoCorte({ id: 'nao-e-uuid' }),
      novoCorte({ total_pecas: 0 }),
      novoCorte({ total_pecas: 1.5 }),
      novoCorte({ data_entrada: '2026-02-30' }),
      novoCorte({ cliente: '' }),
      novoCorte({ cliente: 'x'.repeat(121) }),
      novoCorte({ data_saida: '2020-01-01' }),
      novoCorte({ valor_peca_centavos: -1 }),
      novoCorte({ alterado_em: 'ontem' }),
    ];
    const boa = novoCorte();
    let r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [...ruins, boa] } });
    assert.equal(r.status, 200);
    assert.equal(r.dados.rejeitadas.length, ruins.length);
    assert.equal(r.dados.aplicadas.length, 1);
    r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: Array.from({ length: 501 }, () => novoCorte()) } });
    assert.equal(r.status, 400);
    r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: Array.from({ length: 300 }, () => novoCorte({ observacao: 'x'.repeat(500) })) } });
    assert.equal(r.status, 200);
    r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: Array.from({ length: 500 }, () => novoCorte({ observacao: 'x'.repeat(2000) })) } });
    assert.equal(r.status, 413);
    r = await n.chamar('GET', '/v1/sync?desde=-1', { token: tk });
    assert.equal(r.status, 400);
    // relógio adiantado do computador é limitado ao horário do servidor
    const futuro = novoCorte({ alterado_em: '2099-01-01T00:00:00.000Z' });
    await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [futuro] } });
    r = await n.chamar('GET', '/v1/sync?desde=0', { token: tk });
    const salvo = r.dados.cortes.find((k) => k.id === futuro.id);
    assert.ok(Date.parse(salvo.alterado_em) < Date.now() + 10 * 60_000);
  });

  await t.test('retenção: cortes que saíram há mais de 12 meses somem e quem ficou para trás recebe reset', async () => {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    const tk = s.access_token;
    const hoje = hojeBrasil();
    const antigo = novoCorte({ data_entrada: somarMeses(hoje, -14), data_saida: somarMeses(hoje, -13) });
    const recente = novoCorte({ data_entrada: somarMeses(hoje, -3), data_saida: somarMeses(hoje, -2) });
    const estoque = novoCorte({ data_entrada: somarMeses(hoje, -20) });
    await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [estoque, recente, antigo] } });
    // revs: estoque=1, recente=2, antigo=3
    n.nuvem.rodarRetencao();
    let r = await n.chamar('GET', '/v1/sync?desde=0', { token: tk });
    assert.deepEqual(r.dados.cortes.map((k) => k.id).sort(), [estoque.id, recente.id].sort());
    assert.equal(r.dados.reset, true); // desde=0 < rev_minimo=3
    r = await n.chamar('GET', '/v1/sync?desde=2', { token: tk });
    assert.equal(r.dados.reset, true);
    r = await n.chamar('GET', '/v1/sync?desde=3', { token: tk });
    assert.equal(r.dados.reset, false);
    assert.equal(r.dados.cortes.length, 0);
  });

  await t.test('lápides com mais de 13 meses são removidas', async () => {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    const tk = s.access_token;
    const c = novoCorte();
    await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [{ id: c.id, excluido: 1, alterado_em: c.alterado_em }] } });
    n.nuvem.rodarRetencao();
    assert.equal(n.nuvem.ctx.db.prepare('SELECT COUNT(*) AS n FROM cortes WHERE conta_id = ?').get(s.conta.id).n, 1);
    n.relogio.deslocamentoMs = 400 * 86400_000;
    n.nuvem.rodarRetencao();
    n.relogio.deslocamentoMs = 0;
    assert.equal(n.nuvem.ctx.db.prepare('SELECT COUNT(*) AS n FROM cortes WHERE conta_id = ?').get(s.conta.id).n, 0);
  });

  await t.test('paginação do GET /v1/sync', async () => {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    const tk = s.access_token;
    for (let i = 0; i < 5; i++) {
      await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: Array.from({ length: 500 }, () => novoCorte()) } });
    }
    let r = await n.chamar('GET', '/v1/sync?desde=0', { token: tk });
    assert.equal(r.dados.cortes.length, 2000);
    assert.equal(r.dados.mais, true);
    r = await n.chamar('GET', '/v1/sync?desde=' + r.dados.rev_atual, { token: tk });
    assert.equal(r.dados.cortes.length, 500);
    assert.equal(r.dados.mais, false);
    assert.equal(r.dados.rev_atual, 2500);
  });
});
