'use strict';
// QA rodada 13: alteração "perdida em silêncio" quando a resposta de um envio se perde.
// O computador A manda uma alteração, a nuvem grava, a resposta não chega; A corrige de novo o MESMO campo; depois
// disso outro computador muda OUTRO campo do mesmo corte. Na mescla, a nuvem via o valor que o próprio A tinha
// mandado como "mudado na nuvem" e, como a alteração do outro era mais nova, ficava a versão antiga de A — a
// correção sumia em todos os computadores, mesmo ninguém mais tendo mexido naquele campo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarStore } = require('../lib/store');
const { criarSincronizador } = require('../lib/sync');
const { subirNuvem } = require('../../nuvem/test/ajuda');
const { pastaTemp, cofreFalso } = require('./ajuda');

const off = () => { const e = new Error('off'); e.codigo = 'SEM_INTERNET'; return e; };

/** Computador com relógio próprio; `perder` = a próxima resposta de envio se perde (a nuvem grava). */
function computador(n, sessao, nome, inicioMs, rnd = null) {
  const relogio = { ms: inicioMs };
  const conta = criarStore({ pastaBase: pastaTemp('cc-qa13-'), cofre: cofreFalso, relogio: () => new Date(relogio.ms) }).criar('qa13' + nome);
  const X = { nome, conta, relogio, perder: false, offline: false, semPerdas: false };
  const chamar = async (metodo, rota, corpo) => {
    if (X.offline) throw off();
    if (rnd && metodo === 'POST' && !X.semPerdas && rnd() < 0.1) throw off(); // não chegou
    const r = await n.chamar(metodo, rota, { token: sessao.access_token, corpo });
    if (r.status !== 200) { const e = new Error(JSON.stringify(r.dados)); e.codigo = r.dados.codigo; throw e; }
    if (metodo === 'POST' && (X.perder || (rnd && !X.semPerdas && rnd() < 0.15))) { X.perder = false; throw off(); } // gravou, resposta perdida
    return r.dados;
  };
  X.sync = criarSincronizador({ chamar, conta, intervaloMs: 3600_000 });
  return X;
}

async function nuvemPronta(t) {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  return { n, s, daNuvem: async (id) => (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes.find((c) => c.id === id) };
}

const NOVO = { cliente: 'Loja', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-11-01' };

test('resposta perdida + outro computador muda outro campo depois: a correção feita aqui não some', async (t) => {
  const { n, s, daNuvem } = await nuvemPronta(t);
  const inicio = Date.now() - 3600_000;
  const A = computador(n, s, 'a', inicio), B = computador(n, s, 'b', inicio);
  const c = A.conta.criar(NOVO, 'Ana');
  await A.sync.agora(); await B.sync.agora();
  A.relogio.ms += 10_000; A.conta.editar(c.id, { referencia: 'R2' }, 'Ana');
  A.perder = true; await A.sync.agora(); // a nuvem gravou R2, A não ficou sabendo
  A.offline = true;
  A.relogio.ms += 10_000; A.conta.editar(c.id, { referencia: 'R3' }, 'Ana'); // A corrige
  B.relogio.ms += 30_000; await B.sync.agora(); B.conta.editar(c.id, { observacao: 'conferido' }, 'Bia'); await B.sync.agora();
  A.offline = false; await A.sync.agora(); await B.sync.agora();
  const nuvem = await daNuvem(c.id);
  assert.equal(nuvem.observacao, 'conferido');
  assert.equal(nuvem.referencia, 'R3', 'só A mexeu na referência: vale a última edição dele');
  assert.equal(A.conta.dados.cortes[c.id].referencia, 'R3');
  assert.equal(B.conta.dados.cortes[c.id].referencia, 'R3');
  assert.equal(B.conta.dados.cortes[c.id].observacao, 'conferido');
  assert.equal(A.conta.dados.outbox.length, 0);
});

test('corte novo com a resposta do envio perdida: a correção feita aqui não perde para outro campo mudado depois', async (t) => {
  const { n, s, daNuvem } = await nuvemPronta(t);
  const inicio = Date.now() - 3600_000;
  const A = computador(n, s, 'a', inicio), B = computador(n, s, 'b', inicio);
  const c = A.conta.criar(NOVO, 'Ana');
  A.perder = true; await A.sync.agora(); // chegou na nuvem; A não sabe (continua sem rev)
  A.relogio.ms += 10_000; A.conta.darBaixa(c.id, '2026-12-03', 'Ana');
  A.offline = true;
  B.relogio.ms += 30_000; await B.sync.agora(); B.conta.editar(c.id, { observacao: 'conferido' }, 'Bia'); await B.sync.agora();
  A.offline = false; await A.sync.agora(); await B.sync.agora();
  const nuvem = await daNuvem(c.id);
  assert.equal(nuvem.data_saida, '2026-12-03', 'a baixa dada em A (só A mexeu na saída) não pode sumir');
  assert.equal(nuvem.observacao, 'conferido');
  assert.equal(B.conta.dados.cortes[c.id].data_saida, '2026-12-03');
  assert.equal(A.conta.dados.cortes[c.id].observacao, 'conferido');
});

test('envio sem resposta não guarda nada que vá para a tela ou para o backup', async (t) => {
  const { n, s } = await nuvemPronta(t);
  const A = computador(n, s, 'a', Date.now() - 60_000);
  const c = A.conta.criar(NOVO, 'Ana');
  await A.sync.agora();
  A.conta.editar(c.id, { referencia: 'R2' }, 'Ana');
  A.perder = true; await A.sync.agora();
  const [daTela] = A.conta.pesquisar({});
  assert.equal(daTela.base, undefined);
  assert.equal(A.conta.todosVivos()[0].base, undefined);
  assert.equal(A.conta.dados.cortes[c.id].base.enviados.length, 1);
  await A.sync.agora(); // agora com resposta: a base (e as versões enviadas) somem
  assert.equal(A.conta.dados.cortes[c.id].base, undefined);
  assert.equal(A.conta.dados.outbox.length, 0);
});

/**
 * Aleatório: 3 computadores, cada um "dono" de alguns campos (só ele mexe neles), com internet caindo, envios que não
 * chegam e respostas perdidas. Regra documentada: o que só um lado mudou fica — então, no fim, cada campo tem a
 * última edição do seu dono (a não ser que o corte tenha sido excluído), e todos convergem.
 */
async function rodada(semente, criarNoMeio) {
  let seed = semente;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const n = await subirNuvem();
  try {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    const inicio = Date.now() - 2 * 3600_000;
    const comps = ['a', 'b', 'c'].map((nome, i) => computador(n, s, nome, inicio + i * 7000, rnd));
    const DONO = { a: ['cliente', 'referencia'], b: ['observacao', 'total_pecas'], c: ['data_saida', 'data_entrada'] };
    const ultimo = new Map(); // id:campo → último valor dado pelo dono
    const excluidos = new Set();
    const dia = (mes, max) => `2026-${mes}-` + String(1 + Math.floor(rnd() * max)).padStart(2, '0');
    const criar = (X) => X.conta.criar({ cliente: 'C' + Math.floor(rnd() * 3), referencia: 'R' + Math.floor(rnd() * 100), total_pecas: 1 + Math.floor(rnd() * 50), valor_peca_centavos: 100, data_entrada: dia(11, 20) }, X.nome);
    if (!criarNoMeio) {
      comps[0].semPerdas = true;
      for (let i = 0; i < 2; i++) criar(comps[0]);
      await comps[0].sync.agora();
      comps[0].semPerdas = false;
      for (const X of comps) await X.sync.agora();
    }
    const op = (X) => {
      X.relogio.ms += Math.floor(rnd() * 20_000);
      const vivos = X.conta.pesquisar({ limite: 5000 });
      const r = rnd();
      if (!vivos.length || (criarNoMeio && r < 0.1)) { criar(X); return; }
      const c = pick(vivos);
      if (r < 0.03) { X.conta.excluir(c.id); excluidos.add(c.id); return; }
      const g = pick(DONO[X.nome]);
      let v;
      if (g === 'data_saida') {
        if (c.data_saida) { X.conta.desfazerBaixa(c.id, X.nome); v = null; } else { v = dia(12, 9); X.conta.darBaixa(c.id, v, X.nome); }
      } else {
        v = g === 'cliente' ? 'C' + Math.floor(rnd() * 50) : g === 'referencia' ? 'X' + Math.floor(rnd() * 99)
          : g === 'total_pecas' ? 1 + Math.floor(rnd() * 500) : g === 'observacao' ? 'o' + Math.floor(rnd() * 999) : dia(11, 28);
        X.conta.editar(c.id, { [g]: v }, X.nome);
      }
      ultimo.set(c.id + ':' + g, v);
    };
    for (let passo = 0; passo < 400; passo++) {
      const X = pick(comps);
      const r = rnd();
      if (r < 0.5) op(X);
      else if (r < 0.58) X.offline = !X.offline;
      else await X.sync.agora();
    }
    for (const X of comps) { X.semPerdas = true; X.offline = false; }
    for (let i = 0; i < 3; i++) for (const X of comps) await X.sync.agora();
    const nuvem = (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes.filter((c) => !c.excluido);
    for (const c of nuvem) {
      assert.ok(!excluidos.has(c.id), 'corte excluído voltou: ' + c.id);
      for (const [nome, campos] of Object.entries(DONO)) {
        for (const g of campos) {
          const k = c.id + ':' + g;
          if (ultimo.has(k)) assert.equal(c[g] ?? null, ultimo.get(k), `${g} de ${c.id.slice(0, 8)}: só ${nome} mexeu, vale a última edição dele`);
        }
      }
    }
    const norm = (l) => l.map(({ id, cliente, referencia, total_pecas, data_entrada, data_saida, observacao }) => ({ id, cliente, referencia, total_pecas, data_entrada, data_saida, observacao })).sort((a, b) => a.id.localeCompare(b.id));
    for (const X of comps) {
      assert.equal(X.conta.dados.outbox.length, 0, X.nome + ' outbox');
      assert.deepEqual(norm(X.conta.pesquisar({ limite: 5000 })), norm(nuvem), 'diverge ' + X.nome);
    }
  } finally { await n.fechar(); }
}

// Sem a correção falhavam 9 de 22 sementes (entre elas todas estas). Rodadas 1–100 passam com ela.
const SEMENTES = process.env.QA13_SEMENTES ? process.env.QA13_SEMENTES.split(',').map(Number) : [3, 4, 6, 10, 12, 55];
for (const semente of SEMENTES) {
  test('aleatório: cada campo fica com a última edição do único computador que mexe nele (semente ' + semente + ')', async () => {
    await rodada(semente, false);
    await rodada(semente, true);
  });
}
