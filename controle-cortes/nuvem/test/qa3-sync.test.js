'use strict';
// QA rodada 2: sincronização na nuvem.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');

test('reset avisa "reenviar" só quando o app está À FRENTE (nuvem restaurada), nunca no reset por retenção', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const tk = s.access_token;
  await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [novoCorte(), novoCorte()] } });
  let r = await n.chamar('GET', '/v1/sync?desde=99', { token: tk });
  assert.equal(r.dados.reset, true);
  assert.equal(r.dados.reenviar, true);
  // app atrás do rev_minimo (lápides/cortes apagados pela retenção): reset sem reenviar
  n.nuvem.ctx.db.prepare('UPDATE contas SET rev_minimo = 2 WHERE id = ?').run(s.conta.id);
  r = await n.chamar('GET', '/v1/sync?desde=1', { token: tk });
  assert.equal(r.dados.reset, true);
  assert.equal(r.dados.reenviar, undefined);
  r = await n.chamar('GET', '/v1/sync?desde=2', { token: tk });
  assert.equal(r.dados.reset, false);
  assert.equal(r.dados.reenviar, undefined);
});

test('computador novo (desde=0) em conta com retenção já aplicada baixa paginado, não numa resposta gigante', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const tk = s.access_token;
  const ids = [];
  for (let lote = 0; lote < 5; lote++) {
    const mudancas = Array.from({ length: 500 }, () => novoCorte());
    ids.push(...mudancas.map((c) => c.id));
    await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas } });
  }
  // A retenção já apagou algo nesta conta (rev_minimo > 0).
  n.nuvem.ctx.db.prepare('UPDATE contas SET rev_minimo = 10 WHERE id = ?').run(s.conta.id);
  let r = await n.chamar('GET', '/v1/sync?desde=0', { token: tk });
  assert.equal(r.dados.reset, false);
  assert.equal(r.dados.mais, true);
  assert.equal(r.dados.cortes.length, 2000);
  const recebidos = r.dados.cortes.map((c) => c.id);
  r = await n.chamar('GET', '/v1/sync?desde=' + r.dados.rev_atual, { token: tk });
  assert.equal(r.dados.reset, false);
  assert.equal(r.dados.mais, false);
  recebidos.push(...r.dados.cortes.map((c) => c.id));
  assert.deepEqual(recebidos.sort(), ids.sort());
  // Quem estava para trás (desde > 0 e < rev_minimo) continua recebendo reset completo.
  r = await n.chamar('GET', '/v1/sync?desde=5', { token: tk });
  assert.equal(r.dados.reset, true);
  assert.equal(r.dados.cortes.length, 2500);
});
