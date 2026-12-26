'use strict';
// QA rodada 3: 3 computadores fazendo operações aleatórias (sem internet, alterando enquanto sobe/baixa):
// no fim, com todos online, os três e a nuvem têm exatamente os mesmos cortes e nada fica na fila.
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarStore } = require('../lib/store');
const { criarSincronizador } = require('../lib/sync');
const { subirNuvem } = require('../../nuvem/test/ajuda');
const { pastaTemp, cofreFalso } = require('./ajuda');

async function rodada(semente) {
  let seed = semente;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const n = await subirNuvem();
  try {
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const base = Date.now() - 3 * 3600_000;
  const comps = ['a', 'b', 'c'].map((nome, i) => {
    const relogio = { ms: base + i * 7000 };
    const conta = criarStore({ pastaBase: pastaTemp('cc-fz-'), cofre: cofreFalso, relogio: () => new Date(relogio.ms) }).criar('fz' + nome);
    const X = { nome, conta, relogio, offline: false, emVoo: null };
    const chamar = async (metodo, rota, corpo) => {
      if (X.offline) { const e = new Error('off'); e.codigo = 'SEM_INTERNET'; throw e; }
      const r = await n.chamar(metodo, rota, { token: s.access_token, corpo });
      if (r.status !== 200) { const e = new Error(JSON.stringify(r.dados)); e.codigo = r.dados.codigo; throw e; }
      if (X.emVoo && rnd() < 0.5) { const g = X.emVoo; X.emVoo = null; g(); }
      return r.dados;
    };
    X.sync = criarSincronizador({ chamar, conta, intervaloMs: 3600_000 });
    return X;
  });
  const op = (X) => {
    X.relogio.ms += Math.floor(rnd() * 120_000) - 20_000;
    const vivos = X.conta.pesquisar({ limite: 5000 });
    const r = rnd();
    try {
      if (!vivos.length || r < 0.1) X.conta.criar({ cliente: 'C' + Math.floor(rnd() * 3), referencia: 'R' + Math.floor(rnd() * 100), total_pecas: 1 + Math.floor(rnd() * 50), valor_peca_centavos: 100, data_entrada: '2026-11-' + String(1 + Math.floor(rnd() * 20)).padStart(2, '0') }, X.nome);
      else {
        const c = pick(vivos);
        if (r < 0.4) X.conta.editar(c.id, pick([{ cliente: 'C' + Math.floor(rnd() * 5) }, { observacao: 'o' + Math.floor(rnd() * 99) }, { total_pecas: 1 + Math.floor(rnd() * 50) }, { referencia: 'X' + Math.floor(rnd() * 9) }, { data_entrada: '2026-11-' + String(1 + Math.floor(rnd() * 28)).padStart(2, '0') }]), X.nome);
        else if (r < 0.6) c.data_saida ? X.conta.desfazerBaixa(c.id, X.nome) : X.conta.darBaixa(c.id, '2026-12-' + String(1 + Math.floor(rnd() * 9)).padStart(2, '0'), X.nome);
        else if (r < 0.63) X.conta.excluir(c.id);
      }
    } catch (e) { if (!e.codigo) throw e; }
  };
  for (let passo = 0; passo < 400; passo++) {
    const X = pick(comps);
    const r = rnd();
    if (r < 0.5) op(X);
    else if (r < 0.6) X.offline = !X.offline;
    else if (r < 0.7) { X.emVoo = () => op(X); await X.sync.agora(); }
    else await X.sync.agora();
  }
  for (const X of comps) { X.offline = false; X.emVoo = null; }
  for (let i = 0; i < 3; i++) for (const X of comps) await X.sync.agora();
  const nuvem = (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes.filter((c) => !c.excluido);
  const norm = (l) => l.map(({ id, cliente, referencia, total_pecas, data_entrada, data_saida, saida_por, observacao }) => ({ id, cliente, referencia, total_pecas, data_entrada, data_saida, saida_por, observacao })).sort((a, b) => a.id.localeCompare(b.id));
  for (const X of comps) {
    assert.equal(X.conta.dados.outbox.length, 0, X.nome + ' outbox');
    assert.deepEqual(norm(X.conta.pesquisar({ limite: 5000 })), norm(nuvem), 'diverge ' + X.nome);
  }
  } finally { await n.fechar(); }
}

for (const semente of [3, 17, 29]) {
  test('convergência com 3 computadores (semente ' + semente + ')', () => rodada(semente));
}
