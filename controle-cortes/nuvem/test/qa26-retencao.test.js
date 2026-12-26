'use strict';
// QA 26 — retenção x computador muito tempo parado. A nuvem apaga a lápide de um produto excluído depois de 13 meses.
// Um computador que ficou parado esse tempo com uma alteração antiga desse produto na fila mandava a alteração e a
// nuvem, sem a lápide, gravava o produto de novo: o EXCLUÍDO VOLTAVA em todos os computadores. Agora: o computador já
// tinha recebido o produto (rev dele) e o rev está na faixa apagada pela retenção → fica valendo a exclusão.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');
const { aplicarRetencao } = require('../lib/sync');

const DIA = 86_400_000;

async function preparar(t) {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar({ usuario: 'retencao26', senha: 'segredo123' });
  await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: '2029-12-31' });
  const deviceId = n.nuvem.ctx.db.prepare('SELECT device_id FROM aparelhos WHERE conta_id = ?').get(s.conta.id).device_id;
  const tok = { t: s.access_token };
  const enviar = (mudancas) => n.chamar('POST', '/v1/sync', { token: tok.t, corpo: { mudancas } });
  const todos = async () => (await n.chamar('GET', '/v1/sync?desde=0', { token: tok.t })).dados.cortes;
  /** Avança o relógio da nuvem, roda a rotina de retenção e entra de novo (o token de 15 min venceu). */
  const passarDias = async (dias) => {
    n.relogio.deslocamentoMs += dias * DIA;
    aplicarRetencao(n.nuvem.ctx);
    tok.t = (await n.entrar('retencao26', 'segredo123', deviceId)).dados.access_token;
  };
  return { n, s, enviar, todos, passarDias };
}

test('alteração antiga de um produto excluído há mais de 13 meses (lápide já apagada) não traz o produto de volta', async (t) => {
  const { enviar, todos, passarDias } = await preparar(t);
  const c = novoCorte({ data_entrada: '2026-11-01' });
  const r1 = await enviar([c]);
  const rev = r1.dados.aplicadas[0].rev;
  // O computador parado guarda uma alteração (feita com a cópia que tinha: rev + base).
  const base = { ...c };
  const alterado = { ...c, observacao: 'conferido', alterado_em: new Date(Date.now() + 1000).toISOString(), rev, base };
  // Outro computador exclui.
  assert.equal((await enviar([{ id: c.id, excluido: 1, criado_em: c.criado_em, alterado_em: new Date(Date.now() + 2000).toISOString() }])).status, 200);
  await passarDias(425); // 14 meses: a lápide some na retenção
  assert.equal((await todos()).some((x) => x.id === c.id), false, 'lápide apagada pela retenção');

  const r = await enviar([alterado]);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.aplicadas.length, 1);
  assert.equal(r.dados.aplicadas[0].ignorada, true);
  assert.equal(r.dados.aplicadas[0].atual.excluido, 1, 'responde como excluído (o app apaga a cópia dele)');
  assert.equal((await todos()).some((x) => x.id === c.id), false, 'o excluído não voltou');
});

test('produto que saiu há mais de 12 meses (apagado pela retenção) também não volta por alteração antiga', async (t) => {
  const { enviar, todos, passarDias } = await preparar(t);
  const c = novoCorte({ data_entrada: '2026-11-01', data_saida: '2026-12-01', saida_por: 'Ana' });
  const rev = (await enviar([c])).dados.aplicadas[0].rev;
  await passarDias(400);
  assert.equal((await todos()).some((x) => x.id === c.id), false);
  const r = await enviar([{ ...c, observacao: 'x', alterado_em: new Date(Date.now() + 1000).toISOString(), rev, base: { ...c } }]);
  assert.equal(r.dados.aplicadas[0].ignorada, true);
  assert.equal((await todos()).some((x) => x.id === c.id), false);
});

test('o que continua entrando: produto novo (sem rev), mesmo antigo, e o reenviado depois da nuvem voltar para um backup', async (t) => {
  const { n, s, enviar, todos, passarDias } = await preparar(t);
  // Algo apagado pela retenção para a conta ter rev_minimo > 0.
  await enviar([novoCorte({ data_entrada: '2026-11-01', data_saida: '2026-12-01', saida_por: 'Ana' })]);
  await passarDias(400);
  const db = n.nuvem.ctx.db;
  const { rev_minimo: revMinimo, rev_atual: revAtual } = db.prepare('SELECT rev_minimo, rev_atual FROM contas WHERE id = ?').get(s.conta.id);
  assert.ok(revMinimo > 0);
  // Produto lançado sem internet há muito tempo (nunca subiu: sem rev).
  const novo = novoCorte({ data_entrada: '2026-11-15', criado_em: '2026-11-15T10:00:00.000Z', alterado_em: '2026-11-15T10:00:00.000Z' });
  // Reenviado depois de a nuvem voltar para um backup: rev MAIOR que tudo que a nuvem tem.
  const reenviado = { ...novoCorte({ data_entrada: '2026-11-20' }), rev: revAtual + 50 };
  const r = await enviar([novo, reenviado]);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.deepEqual(r.dados.aplicadas.map((a) => !!a.ignorada), [false, false]);
  const ids = (await todos()).filter((x) => !x.excluido).map((x) => x.id);
  assert.ok(ids.includes(novo.id) && ids.includes(reenviado.id));
});
