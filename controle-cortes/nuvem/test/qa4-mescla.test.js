'use strict';
// QA rodada 3: mescla com a nuvem restaurada de um backup.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { subirNuvem } = require('./ajuda');

const CAMPOS = ['cliente', 'referencia', 'total_pecas', 'valor_peca_centavos', 'data_entrada', 'data_saida', 'saida_por', 'observacao', 'entrada_por'];
const baseDe = (c) => Object.fromEntries(CAMPOS.map((k) => [k, c[k] ?? null]));
const quando = (min) => new Date(Date.now() - 60 * 60_000 + min * 60_000).toISOString();

test('base com rev que a nuvem não emitiu para o corte (banco restaurado): vale a última escrita, não a mescla', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const enviar = (mudancas) => n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas } });
  const id = crypto.randomUUID();
  // A nuvem (restaurada) só tem a versão "Loja"; o computador tinha subido "Loja Nova" no rev 999 (perdido).
  const v1 = { id, cliente: 'Loja', referencia: 'R', total_pecas: 1, valor_peca_centavos: 0, data_entrada: '2026-12-01', data_saida: null, observacao: '', entrada_por: 'Ana', saida_por: '', alterado_por: 'Ana', criado_em: quando(0), alterado_em: quando(0), excluido: 0 };
  const r1 = await enviar([v1]);
  const revV1 = r1.dados.aplicadas[0].rev;
  const v2 = { ...v1, cliente: 'Loja Nova', alterado_em: quando(10) };
  const r = await enviar([{ ...v2, observacao: 'conferido', alterado_em: quando(20), rev: 999, base: baseDe(v2) }]);
  assert.equal(r.status, 200);
  assert.ok(!r.dados.aplicadas[0].ignorada);
  const c = (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes.find((x) => x.id === id);
  assert.equal(c.cliente, 'Loja Nova');
  assert.equal(c.observacao, 'conferido');
  // Com o rev que a nuvem conhece, a mescla continua valendo (o que só a nuvem mudou fica).
  const atual = { ...c };
  await enviar([{ ...atual, referencia: 'R2', alterado_em: quando(30), base: baseDe(atual) }]); // outro computador
  const r3 = await enviar([{ ...atual, observacao: 'ok', alterado_em: quando(25), rev: atual.rev, base: baseDe(atual) }]);
  assert.equal(r3.dados.aplicadas[0].mesclada, true);
  assert.equal(r3.dados.aplicadas[0].atual.referencia, 'R2');
  assert.equal(r3.dados.aplicadas[0].atual.observacao, 'ok');
  assert.ok(revV1 < atual.rev);
});
