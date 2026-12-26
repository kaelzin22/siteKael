'use strict';
// QA — Home (registro), Pesquisa, Detalhe do corte e Estoque.
// Camada lib (store) + funções da tela que não dependem de DOM (util.js / telas/corte.js num vm).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { criarStore } = require('../lib/store');
const { pastaTemp } = require('./ajuda');

function contaNova() {
  let t = Date.parse('2026-12-20T10:00:00Z');
  const store = criarStore({ pastaBase: pastaTemp('cc-qa-cortes-'), relogio: () => new Date((t += 1000)) });
  return store.criar('qa.cortes');
}
const base = { cliente: 'Ana', referencia: 'R1', total_pecas: 3, valor_peca_centavos: 10, data_entrada: '2026-12-01' };

test('editar a data de saída de um corte que já saiu (antes era ignorada em silêncio)', () => {
  const p = contaNova();
  const c = p.criar(base, 'Moacir');
  p.darBaixa(c.id, '2026-12-05', 'Kátia');
  const e = p.editar(c.id, { ...base, data_saida: '2026-12-18' }, 'Mikael');
  assert.equal(e.data_saida, '2026-12-18');
  assert.equal(e.saida_por, 'Kátia', 'quem deu baixa continua o mesmo');
  assert.equal(e.alterado_por, 'Mikael');
  assert.equal(p.pesquisar({ status: 'saiu' })[0].data_saida, '2026-12-18');
  assert.throws(() => p.editar(c.id, { data_saida: '2026-11-30' }, 'Mikael'), { codigo: 'DADOS_INVALIDOS' });
  assert.throws(() => p.editar(c.id, { data_saida: '2026-02-30' }, 'Mikael'), { codigo: 'DADOS_INVALIDOS' });
  // Sem data_saida (ou vazia) na edição, a baixa fica como está.
  assert.equal(p.editar(c.id, { cliente: 'Ana Maria', data_saida: null }, 'Mikael').data_saida, '2026-12-18');
  // Em corte em estoque, editar não dá baixa (isso é com darBaixa).
  const d = p.criar(base, 'Moacir');
  assert.equal(p.editar(d.id, { data_saida: '2026-12-10' }, 'Mikael').data_saida, null);
});

test('dar baixa num corte que já saiu é recusado (tela desatualizada não sobrescreve a baixa)', () => {
  const p = contaNova();
  const c = p.criar(base, 'Moacir');
  p.darBaixa(c.id, '2026-12-05', 'Kátia');
  assert.throws(() => p.darBaixa(c.id, '2026-12-20', 'Mikael'), { codigo: 'JA_SAIU' });
  const atual = p.pesquisar({})[0];
  assert.equal(atual.data_saida, '2026-12-05');
  assert.equal(atual.saida_por, 'Kátia');
  p.desfazerBaixa(c.id, 'Mikael');
  assert.equal(p.darBaixa(c.id, '2026-12-20', 'Mikael').saida_por, 'Mikael');
});

test('ordens da pesquisa, do estoque e da Home com empates e datas retroativas', () => {
  const p = contaNova();
  const mk = (ref, de) => p.criar({ ...base, referencia: ref, data_entrada: de }, 'Moacir').id;
  const id = { a: mk('a', '2026-12-01'), b: mk('b', '2026-12-10'), c: mk('c', '2026-11-05'), d: mk('d', '2026-12-10'), e: mk('e', '2026-10-01'), f: mk('f', '2026-12-15') };
  p.darBaixa(id.c, '2026-12-20', 'K');
  p.darBaixa(id.e, '2026-10-02', 'K');
  p.darBaixa(id.a, '2026-12-20', 'K');
  const refs = (l) => l.map((c) => c.referencia).join('');
  assert.equal(refs(p.pesquisar({ status: 'saiu' })), 'ace');
  assert.equal(refs(p.pesquisar({ status: 'estoque' })), 'fdb');
  assert.equal(refs(p.pesquisar({ status: 'todos' })), 'acfdbe');
  assert.equal(refs(p.listarEstoque()), 'fdb');
  assert.equal(p.ultimosMovimentos({ limite: 50 }).map((m) => m.corte.referencia + (m.tipo === 'saida' ? '-' : '+')).join(''),
    'a-c-f+d+b+a+c+e-e+');
});

test('pesquisa: sem acento, maiúsculas, parcial e caracteres especiais literais', () => {
  const p = contaNova();
  p.criar({ ...base, cliente: 'José da Silva', referencia: 'A-100%' });
  p.criar({ ...base, cliente: 'JOSE DA  SILVA', referencia: 'B_200' });
  p.criar({ ...base, cliente: 'Maria', referencia: 'C\\300' });
  const n = (f) => p.pesquisar(f).length;
  assert.equal(n({ cliente: 'jose' }), 2);
  assert.equal(n({ cliente: 'JOSÉ da silva' }), 2);
  assert.equal(n({ referencia: '%' }), 1);
  assert.equal(n({ referencia: '_' }), 1);
  assert.equal(n({ referencia: '\\' }), 1);
  assert.equal(n({ cliente: '.*' }), 0);
});

test('estoque: totais em centavos e por cliente (sem diferenciar maiúsculas/acentos)', () => {
  const p = contaNova();
  p.criar({ ...base, cliente: 'Ana', total_pecas: 3, valor_peca_centavos: 10 });
  p.criar({ ...base, cliente: 'ANA', total_pecas: 5, valor_peca_centavos: 199 });
  p.criar({ ...base, cliente: 'Bia', total_pecas: 7, valor_peca_centavos: 333 });
  const saiu = p.criar({ ...base, cliente: 'Bia', total_pecas: 1, valor_peca_centavos: 1 });
  p.darBaixa(saiu.id, '2026-12-04', 'K');
  const r = p.resumo();
  assert.deepEqual({ cortes: r.cortes, pecas: r.pecas, valor: r.valor_centavos }, { cortes: 3, pecas: 15, valor: 30 + 995 + 2331 });
  assert.deepEqual(r.porCliente.map((x) => [x.cortes, x.pecas, x.valor_centavos]), [[2, 8, 1025], [1, 7, 2331]]);
  assert.equal(p.listarEstoque({ cliente: 'ana' }).length, 2);
});

// ---------- Tela: funções puras de util.js e telas/corte.js ----------
function carregarTela() {
  const ctx = { console, Intl, Date, Number, Math, String, RegExp, Promise, setTimeout, clearTimeout };
  ctx.window = ctx;
  ctx.UI = { icone: () => ({}), telas: {} };
  ctx.document = { addEventListener() {} };
  vm.createContext(ctx);
  const dir = path.join(__dirname, '..', 'renderer', 'js');
  for (const f of ['util.js', 'telas/corte.js']) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
  return ctx.UI;
}

test('tela: valor por peça aceita formatos brasileiros e recusa letras/sinal', () => {
  const UI = carregarTela();
  const casos = {
    '1.234,56': 123456, 'R$ 5': 500, '12.50': 1250, '1.234': 123400, '1.234.567': 123456700, ',50': 50, '0,10': 10, '0': 0,
    '1e3': NaN, '0x1F': NaN, 'abc': NaN, '-3': NaN, '': NaN, '1,2,3': NaN, 'Infinity': NaN, '12a': NaN,
  };
  for (const [txt, esperado] of Object.entries(casos)) assert.ok(Object.is(UI.paraCentavos(txt), esperado), `${txt} → ${UI.paraCentavos(txt)} (esperado ${esperado})`);
  assert.equal(3 * UI.paraCentavos('0,10'), 30);
});

test('tela: entrada no futuro ou com mais de 12 meses é recusada; saída não se edita no formulário', () => {
  const UI = carregarTela();
  const hoje = UI.hoje();
  const dia = (n) => new Date(Date.parse(hoje + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const amanha = dia(1), d0 = dia(-22), d1 = dia(-21), d2 = dia(-20);
  const form = (campos) => Object.fromEntries(Object.entries({ cliente: 'Ana', referencia: 'R1', total_pecas: '3', valor_peca: '0,10', data_entrada: hoje, observacao: '', ...campos })
    .map(([k, v]) => [k, v === undefined ? undefined : { value: v }]));
  assert.deepEqual(UI.corte.lerCorte(form({})).dados.valor_peca_centavos, 10);
  assert.equal(UI.corte.lerCorte(form({ data_entrada: amanha })).campo, 'data_entrada');
  assert.equal(UI.corte.lerCorte(form({ data_entrada: '2099-01-01' })).campo, 'data_entrada');
  // A saída é o dia da baixa: o formulário não a lê (nem com um campo data_saida presente).
  assert.equal(UI.corte.lerCorte(form({ data_entrada: d1, data_saida: d0 })).dados.data_saida, undefined);
  assert.equal(UI.corte.lerCorte(form({ data_entrada: d2 })).dados.data_entrada, d2);
  // 12 meses: o limite vale; um dia antes, não; na edição, a data antiga do próprio corte continua valendo.
  const limite = UI.corte.minEntrada();
  assert.equal(UI.corte.lerCorte(form({ data_entrada: limite })).dados.data_entrada, limite);
  const antes = new Date(Date.parse(limite + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
  assert.equal(UI.corte.lerCorte(form({ data_entrada: antes })).campo, 'data_entrada');
  assert.equal(UI.corte.lerCorte(form({ data_entrada: '2016-05-01' })).campo, 'data_entrada');
  assert.equal(UI.corte.lerCorte(form({ data_entrada: antes }), { data_entrada: antes }).dados.data_entrada, antes);
  assert.equal(UI.corte.lerCorte(form({ data_entrada: '2016-05-01' }), { data_entrada: antes }).campo, 'data_entrada');
  assert.equal(UI.corte.lerCorte(form({ valor_peca: '1e3' })).campo, 'valor_peca');
  assert.equal(UI.corte.lerCorte(form({ total_pecas: '0' })).campo, 'total_pecas');
});
