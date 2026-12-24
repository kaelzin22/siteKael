'use strict';
// QA rodada 2: banco local com contas grandes.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { criarStore } = require('../lib/store');
const { pastaTemp, cofreFalso } = require('./ajuda');

const corte = (extra = {}) => {
  const agora = new Date().toISOString();
  return { id: crypto.randomUUID(), cliente: 'Loja', referencia: 'R', total_pecas: 1, valor_peca_centavos: 0, data_entrada: '2026-11-01',
    data_saida: null, observacao: '', entrada_por: '', saida_por: '', alterado_por: '', criado_em: agora, alterado_em: agora, excluido: 0, rev: null, ...extra };
};

test('restaurar backup grande (60 mil cortes) não trava o programa (fila sem custo quadrático)', () => {
  const conta = criarStore({ pastaBase: pastaTemp('cc-qa3-grande-'), cofre: cofreFalso }).criar('qa3grande');
  const cortes = Array.from({ length: 60_000 }, () => corte());
  const inicio = Date.now();
  const r = conta.importar(cortes);
  assert.equal(r.importados, 60_000);
  assert.equal(conta.dados.outbox.length, 60_000);
  assert.equal(new Set(conta.dados.outbox).size, 60_000, 'sem ids repetidos na fila');
  // A nuvem devolve versões mais novas de metade deles: saem da fila de uma vez.
  const depois = new Date(Date.now() + 1000).toISOString();
  const t2 = Date.now();
  conta.aplicarDoServidor(cortes.slice(0, 30_000).map((c) => ({ ...c, alterado_em: depois, rev: 1 })));
  assert.ok(Date.now() - t2 < 4000, 'aplicar do servidor demorou demais');
  assert.equal(conta.dados.outbox.length, 30_000);
  assert.ok(!conta.dados.outbox.includes(cortes[0].id));
  assert.ok(conta.dados.outbox.includes(cortes[59_999].id));
  assert.ok(Date.now() - inicio < 8000, 'importar + aplicar demorou demais');
});
