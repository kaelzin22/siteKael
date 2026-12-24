'use strict';
// QA — sincronização e retenção na nuvem: limites exatos, fuso de Brasília, reenvio após queda/timeout.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');

test('QA sync na nuvem', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());

  const contaAtiva = async () => { const s = await n.registrar(); await n.liberar(s.conta.id); return s.access_token; };
  const contar = (contaId) => n.nuvem.ctx.db.prepare('SELECT COUNT(*) AS n FROM cortes WHERE conta_id = ?').get(contaId).n;

  await t.test('retenção: data exatamente no limite fica; um dia antes some; estoque antigo nunca some (fuso de Brasília)', async () => {
    const s = await n.registrar(); await n.liberar(s.conta.id);
    const tk = s.access_token;
    const noLimite = novoCorte({ data_entrada: '2025-01-01', data_saida: '2025-12-21' });
    const diaAntes = novoCorte({ data_entrada: '2025-01-01', data_saida: '2025-12-20' });
    const estoque = novoCorte({ data_entrada: '2015-01-01' });
    const r0 = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [noLimite, diaAntes, estoque] } });
    assert.equal(r0.status, 200, JSON.stringify(r0.dados));
    // 22/12/2026 às 02:30 UTC = 21/12/2026 23:30 em Brasília → limite = 21/12/2025
    n.relogio.deslocamentoMs = Date.parse('2026-12-22T02:30:00Z') - Date.now();
    try { n.nuvem.rodarRetencao(); } finally { n.relogio.deslocamentoMs = 0; }
    const r = await n.chamar('GET', '/v1/sync?desde=0', { token: tk });
    assert.deepEqual(r.dados.cortes.map((c) => c.id).sort(), [noLimite.id, estoque.id].sort());
    assert.equal(r.dados.reset, false); // desde=0 já baixa tudo (paginado)
    assert.equal(contar(s.conta.id), 2);
  });

  await t.test('reenvio do mesmo lote (resposta perdida por queda/timeout) não duplica nem muda o rev', async () => {
    const s = await n.registrar(); await n.liberar(s.conta.id);
    const tk = s.access_token;
    const lote = Array.from({ length: 300 }, () => novoCorte());
    const r1 = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: lote } });
    const r2 = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: lote } });
    assert.equal(r1.dados.rev_atual, 300);
    assert.equal(r2.dados.rev_atual, 300);
    assert.ok(r2.dados.aplicadas.every((a) => a.ignorada && a.atual));
    assert.equal(contar(s.conta.id), 300);
  });

  await t.test('lote com o mesmo corte repetido e exclusão no meio: exclusão vence, um registro só', async () => {
    const tk = await contaAtiva();
    const c = novoCorte();
    const t0 = Date.parse(c.alterado_em);
    const mudancas = [
      c,
      { ...c, observacao: 'v2', alterado_em: new Date(t0 + 1000).toISOString() },
      { id: c.id, excluido: 1, alterado_em: new Date(t0 + 500).toISOString() },
      { ...c, observacao: 'v3 depois da exclusão', alterado_em: new Date(t0 + 2000).toISOString() },
    ];
    const r = await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas } });
    assert.equal(r.status, 200);
    const g = await n.chamar('GET', '/v1/sync?desde=0', { token: tk });
    const meus = g.dados.cortes.filter((k) => k.id === c.id);
    assert.equal(meus.length, 1);
    assert.equal(meus[0].excluido, 1);
  });

  await t.test('paginação com exatamente 2000 cortes: mais=false; com 2001: duas páginas sem perder nenhum', async () => {
    const tk = await contaAtiva();
    for (let i = 0; i < 4; i++) await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: Array.from({ length: 500 }, () => novoCorte()) } });
    let r = await n.chamar('GET', '/v1/sync?desde=0', { token: tk });
    assert.equal(r.dados.cortes.length, 2000);
    assert.equal(r.dados.mais, false);
    await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [novoCorte()] } });
    r = await n.chamar('GET', '/v1/sync?desde=0', { token: tk });
    assert.equal(r.dados.mais, true);
    const r2 = await n.chamar('GET', '/v1/sync?desde=' + r.dados.rev_atual, { token: tk });
    assert.equal(r2.dados.mais, false);
    assert.equal(new Set([...r.dados.cortes, ...r2.dados.cortes].map((k) => k.id)).size, 2001);
  });
});
