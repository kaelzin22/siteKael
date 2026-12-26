'use strict';
// Rodada 11: data com mês/dia fora do intervalo ("2026-13-01", "2026-12-32") passa no formato AAAA-MM-DD mas é
// "Invalid Date" — toISOString() lançava RangeError (500 "Erro interno") em vez de recusar o campo (400).
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');
const { dataValida } = require('../lib/util');

test('dataValida: mês/dia fora do intervalo é inválida (não lança)', () => {
  for (const s of ['2026-13-01', '2026-00-10', '2026-12-32', '0000-00-00', '9999-99-99', '2026-02-30']) assert.equal(dataValida(s), false, s);
  for (const s of ['2026-02-28', '2024-02-29', '2026-12-31']) assert.equal(dataValida(s), true, s);
});

test('sincronização: corte com data impossível é recusado sozinho; os outros do lote entram (antes: 500 no lote inteiro)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const erroOriginal = console.error;
  let erros = 0;
  console.error = () => { erros++; };
  t.after(() => { console.error = erroOriginal; });
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const ruim = novoCorte({ data_entrada: '2026-13-01' });
  const ruimSaida = novoCorte({ data_saida: '2026-12-32' });
  const boa = novoCorte();
  const r = await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [ruim, ruimSaida, boa] } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.deepEqual(r.dados.rejeitadas.map((x) => x.id).sort(), [ruim.id, ruimSaida.id].sort());
  assert.deepEqual(r.dados.aplicadas.map((x) => x.id), [boa.id]);
  // Base (versão anterior) com data impossível é só ignorada.
  const comBase = { ...novoCorte(), base: { ...novoCorte(), data_entrada: '2026-00-10' } };
  const r2 = await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [comBase] } });
  assert.equal(r2.status, 200, JSON.stringify(r2.dados));
  // Admin: vencimento impossível é 400, não 500.
  const r3 = await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: '2026-13-01' });
  assert.equal(r3.status, 400);
  assert.equal(r3.dados.codigo, 'DADOS_INVALIDOS');
  assert.equal(erros, 0);
});
