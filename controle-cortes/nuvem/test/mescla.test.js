'use strict';
// Dois computadores mexendo no mesmo corte: a nuvem mescla campo a campo (3 vias) usando a `base`
// (versão da nuvem que o computador tinha antes de alterar).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { subirNuvem } = require('./ajuda');

const CAMPOS = ['cliente', 'referencia', 'total_pecas', 'valor_peca_centavos', 'data_entrada', 'data_saida', 'saida_por', 'observacao', 'entrada_por'];
const baseDe = (c) => Object.fromEntries(CAMPOS.map((k) => [k, c[k] ?? null]));
const t0 = Date.parse('2026-12-10T12:00:00Z');
const quando = (min) => new Date(t0 + min * 60_000).toISOString();

async function preparar(n) {
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const id = crypto.randomUUID();
  const original = { id, cliente: 'Loja', referencia: 'REF-1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01', data_saida: null, observacao: '', entrada_por: 'Ana', saida_por: '', alterado_por: 'Ana', criado_em: quando(0), alterado_em: quando(0), excluido: 0 };
  const enviar = (mudancas) => n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas } });
  const ler = async () => (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes.find((c) => c.id === id);
  assert.equal((await enviar([original])).status, 200);
  return { s, id, original, enviar, ler };
}

test('cópia desatualizada editando depois NÃO desfaz a baixa dada no outro computador', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const { original, enviar, ler } = await preparar(n);
  // B dá baixa às 12:10
  const r1 = await enviar([{ ...original, data_saida: '2026-12-10', saida_por: 'Bia', alterado_por: 'Bia', alterado_em: quando(10), base: baseDe(original) }]);
  assert.equal(r1.dados.aplicadas[0].mesclada, true);
  // A (sem internet desde antes da baixa) muda a referência às 12:20 com a cópia antiga
  const r2 = await enviar([{ ...original, referencia: 'REF-1A', alterado_por: 'Ana', alterado_em: quando(20), base: baseDe(original) }]);
  const ap = r2.dados.aplicadas[0];
  assert.equal(ap.mesclada, true);
  assert.equal(ap.atual.referencia, 'REF-1A');
  assert.equal(ap.atual.data_saida, '2026-12-10', 'a baixa continua');
  const c = await ler();
  assert.equal(c.referencia, 'REF-1A');
  assert.equal(c.data_saida, '2026-12-10');
  assert.equal(c.saida_por, 'Bia');
  assert.equal(c.alterado_por, 'Ana');
});

test('alteração feita ANTES da baixa (mas enviada depois) também não se perde', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const { original, enviar, ler } = await preparar(n);
  await enviar([{ ...original, data_saida: '2026-12-10', saida_por: 'Bia', alterado_por: 'Bia', alterado_em: quando(30), base: baseDe(original) }]);
  // A mudou a observação às 12:05 (sem internet) e só conseguiu enviar agora
  const r = await enviar([{ ...original, observacao: 'faltou 1 peça', alterado_em: quando(5), base: baseDe(original) }]);
  assert.equal(r.dados.aplicadas[0].mesclada, true);
  const c = await ler();
  assert.equal(c.observacao, 'faltou 1 peça');
  assert.equal(c.data_saida, '2026-12-10');
  assert.equal(c.alterado_por, 'Bia', 'quem alterou por último continua sendo quem fez a alteração mais nova');
  assert.ok(c.alterado_em > quando(30), 'a mescla fica depois da versão que já estava na nuvem');
});

test('os dois mudaram o MESMO campo: vale o mais novo; nada a mudar = ignorada', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const { original, enviar, ler } = await preparar(n);
  await enviar([{ ...original, total_pecas: 12, alterado_em: quando(10), base: baseDe(original) }]);
  let r = await enviar([{ ...original, total_pecas: 15, alterado_em: quando(5), base: baseDe(original) }]); // mais antigo
  assert.equal(r.dados.aplicadas[0].ignorada, true);
  assert.equal((await ler()).total_pecas, 12);
  r = await enviar([{ ...original, total_pecas: 20, alterado_em: quando(15), base: baseDe(original) }]); // mais novo
  assert.equal((await ler()).total_pecas, 20);
  // desfazer baixa vista (base com a baixa) funciona
  const comBaixa = await ler();
  await enviar([{ ...comBaixa, data_saida: '2026-12-10', saida_por: 'Bia', alterado_em: quando(20), base: baseDe(comBaixa) }]);
  const agora = await ler();
  r = await enviar([{ ...agora, data_saida: null, saida_por: '', alterado_em: quando(25), base: baseDe(agora) }]);
  assert.equal((await ler()).data_saida, null);
});

test('sem base (app antigo) continua a regra antiga; exclusão sempre vence; base inválida é ignorada', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const { original, enviar, ler } = await preparar(n);
  await enviar([{ ...original, data_saida: '2026-12-10', saida_por: 'Bia', alterado_em: quando(10), base: baseDe(original) }]);
  await enviar([{ ...original, referencia: 'X', alterado_em: quando(20) }]); // sem base: última escrita vence inteira
  assert.equal((await ler()).data_saida, null);
  const atual = await ler();
  await enviar([{ ...atual, referencia: 'Y', alterado_em: quando(30), base: { cliente: 5, data_entrada: 'lixo' } }]);
  assert.equal((await ler()).referencia, 'Y');
  await enviar([{ id: original.id, excluido: 1, criado_em: quando(0), alterado_em: quando(1) }]);
  const r = await enviar([{ ...atual, referencia: 'Z', alterado_em: quando(40), base: baseDe(atual) }]);
  assert.equal(r.dados.aplicadas[0].ignorada, true);
  assert.equal((await ler()).excluido, 1);
});

test('mescla impossível (entrada depois da baixa feita no outro) fica com a versão mais nova inteira', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const { original, enviar, ler } = await preparar(n);
  await enviar([{ ...original, data_saida: '2026-12-03', saida_por: 'Bia', alterado_em: quando(10), base: baseDe(original) }]);
  await enviar([{ ...original, data_entrada: '2026-12-05', alterado_em: quando(20), base: baseDe(original) }]);
  const c = await ler();
  assert.equal(c.data_entrada, '2026-12-05');
  assert.equal(c.data_saida, null);
});
