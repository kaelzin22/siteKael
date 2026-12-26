'use strict';
// QA rodada 3: mescla campo a campo com o banco local de verdade (store + sincronizador + nuvem em processo).
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarStore } = require('../lib/store');
const { criarSincronizador } = require('../lib/sync');
const { subirNuvem } = require('../../nuvem/test/ajuda');
const { pastaTemp, cofreFalso } = require('./ajuda');

/** Um "computador": banco local com relógio próprio + sincronizador falando com a nuvem. */
function computador(n, sessao, nome) {
  const relogio = { ms: Date.now() };
  const conta = criarStore({ pastaBase: pastaTemp('cc-qa4-' + nome + '-'), cofre: cofreFalso, relogio: () => new Date(relogio.ms) }).criar('qa4' + nome);
  const ganchos = { depoisDoPost: null, depoisDoGet: null };
  const chamar = async (metodo, rota, corpo) => {
    const r = await n.chamar(metodo, rota, { token: sessao.access_token, corpo });
    if (r.status !== 200) { const e = new Error(r.dados.erro); e.codigo = r.dados.codigo; throw e; }
    const nome = metodo === 'POST' ? 'depoisDoPost' : 'depoisDoGet';
    if (ganchos[nome]) { const g = ganchos[nome]; ganchos[nome] = null; g(); }
    return r.dados;
  };
  const sync = criarSincronizador({ chamar, conta, intervaloMs: 3600_000 });
  return { conta, sync, relogio, ganchos, sessao };
}

async function preparar(t) {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  return { n, A: computador(n, s, 'a'), B: computador(n, s, 'b') };
}

test('alteração feita enquanto a mescla subia não ressuscita o campo que perdeu para o outro computador', async (t) => {
  const { A, B } = await preparar(t);
  const agora = Date.now();
  A.relogio.ms = agora - 20 * 60_000;
  const c = A.conta.criar({ cliente: 'Loja', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01' }, 'Ana');
  await A.sync.agora();
  await B.sync.agora();
  // A (sem internet) muda o cliente às -10 min; B muda o cliente às -5 min e sobe antes.
  A.relogio.ms = agora - 10 * 60_000;
  A.conta.editar(c.id, { cliente: 'Loja do A' }, 'Ana');
  B.relogio.ms = agora - 5 * 60_000;
  B.conta.editar(c.id, { cliente: 'Loja do B' }, 'Bia');
  await B.sync.agora();
  // A sobe; enquanto a resposta (mesclada: cliente do B, mais novo) não chega, A muda a observação.
  A.relogio.ms = agora - 60_000;
  A.ganchos.depoisDoPost = () => A.conta.editar(c.id, { observacao: 'conferido' }, 'Ana');
  await A.sync.agora();
  await A.sync.agora();
  await B.sync.agora();
  for (const X of [A, B]) {
    const [v] = X.conta.pesquisar({});
    assert.equal(v.cliente, 'Loja do B', 'a alteração mais nova (do B) não pode ser desfeita');
    assert.equal(v.observacao, 'conferido', 'a alteração feita durante o envio não se perde');
  }
  assert.equal(A.conta.dados.outbox.length, 0);
});

test('alteração local feita enquanto o GET baixava a versão mais nova do outro computador não se perde', async (t) => {
  const { A, B } = await preparar(t);
  const agora = Date.now();
  A.relogio.ms = agora - 20 * 60_000;
  const c = A.conta.criar({ cliente: 'Loja', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01' }, 'Ana');
  await A.sync.agora();
  await B.sync.agora();
  B.relogio.ms = agora - 2 * 60_000; // relógio do B um pouco adiantado em relação ao do A
  B.conta.darBaixa(c.id, '2026-12-05', 'Bia');
  await B.sync.agora();
  // A muda a observação (relógio dele: -5 min) enquanto o GET traz a baixa do B (-2 min).
  A.relogio.ms = agora - 5 * 60_000;
  A.ganchos.depoisDoGet = () => A.conta.editar(c.id, { observacao: 'conferido' }, 'Ana');
  await A.sync.agora();
  await A.sync.agora();
  await B.sync.agora();
  for (const X of [A, B]) {
    const [v] = X.conta.pesquisar({});
    assert.equal(v.data_saida, '2026-12-05', 'a baixa do B continua');
    assert.equal(v.observacao, 'conferido', 'a observação do A não se perde');
  }
  assert.equal(A.conta.dados.outbox.length, 0);
});

test('nuvem restaurada de um backup: a base que ela não conhece não desfaz o que já tinha subido', async (t) => {
  const { n, A } = await preparar(t);
  const agora = Date.now();
  A.relogio.ms = agora - 20 * 60_000;
  const c = A.conta.criar({ cliente: 'Loja', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01' }, 'Ana');
  await A.sync.agora();
  // A sobe "Loja Nova" no rev 999 e a nuvem volta para um backup de antes disso (simulado no banco local).
  A.relogio.ms = agora - 10 * 60_000;
  A.conta.editar(c.id, { cliente: 'Loja Nova' }, 'Ana');
  const local = A.conta.dados.cortes[c.id];
  delete local.base; local.rev = 999; A.conta.dados.outbox = []; A.conta.dados.ultimo_rev = 999;
  // Depois A muda a observação (fica pendente com a base "Loja Nova", que a nuvem não tem mais).
  A.relogio.ms = agora - 5 * 60_000;
  A.conta.editar(c.id, { observacao: 'conferido' }, 'Ana');
  await A.sync.agora();
  await A.sync.agora();
  const r = await n.chamar('GET', '/v1/sync?desde=0', { token: (await A.sessao).access_token });
  const v = r.dados.cortes.find((x) => x.id === c.id);
  assert.equal(v.cliente, 'Loja Nova', 'o que a nuvem perdeu no backup volta');
  assert.equal(v.observacao, 'conferido');
  assert.equal(A.conta.pesquisar({})[0].cliente, 'Loja Nova');
});
