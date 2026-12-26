'use strict';
// QA 28 — cópia de segurança do dados.json estragado (QA 27), casos que faltavam:
// 1) relógio do computador voltou: a cópia que ACABOU de ser guardada tinha o nome "mais velho" e era apagada na hora
//    (o arquivo estragado sumia);
// 2) defeito no disco PASSAGEIRO (EIO só na 1ª leitura): `abrir` dava null e `criar` gravava uma conta VAZIA por cima do
//    arquivo bom — as alterações que ainda não tinham subido se perdiam.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { criarStore } = require('../lib/store');
const { pastaTemp, cofreFalso } = require('./ajuda');

const copias = (pasta) => fs.readdirSync(pasta).filter((n) => n.startsWith('dados.json.corrompido-')).sort();
function lugar(t, relogio) {
  const pasta = pastaTemp('cc-qa28-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso, relogio });
  const arquivo = path.join(store.pastaContas, 'loja.qa28', 'dados.json');
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  return { pasta, store, arquivo, pastaConta: path.dirname(arquivo) };
}

test('relógio do computador voltou: a cópia recém-guardada nunca é a apagada', (t) => {
  let ms = Date.parse('2027-06-01T10:00:00');
  const { store, arquivo, pastaConta } = lugar(t, () => new Date(ms));
  for (let i = 0; i < 3; i++) { fs.writeFileSync(arquivo, 'velho' + i); store.criar('loja.qa28').salvar(); ms += 60_000; }
  ms = Date.parse('2020-01-01T10:00:00');
  fs.writeFileSync(arquivo, 'estragado agora');
  const conta = store.criar('loja.qa28');
  assert.ok(copias(pastaConta).includes(conta.recuperada.copia), 'antes: a cópia de agora era apagada na hora');
  assert.equal(fs.readFileSync(path.join(pastaConta, conta.recuperada.copia), 'utf8'), 'estragado agora');
  // com o relógio certo de novo, volta a ficar com as 3 mais novas
  ms = Date.parse('2027-06-02T10:00:00');
  fs.writeFileSync(arquivo, 'mais um');
  store.criar('loja.qa28');
  assert.equal(copias(pastaConta).length, 3);
});

test('defeito no disco passageiro (EIO só na 1ª leitura): o arquivo bom é usado, nada se perde e nada vira cópia', (t) => {
  const { store, arquivo, pastaConta } = lugar(t);
  const bom = { versao: 2, conta: { usuario: 'loja.qa28', nome: 'Loja' }, perfis: [], cortes: { a: { id: 'a' } }, outbox: ['a'], excluidos: {} };
  fs.writeFileSync(arquivo, JSON.stringify(bom));
  const ler = fs.readFileSync;
  let n = 0;
  fs.readFileSync = function (p, ...r) {
    if (String(p) === arquivo && n++ === 0) throw Object.assign(new Error('i/o error'), { code: 'EIO' });
    return ler.call(this, p, ...r);
  };
  let conta;
  try { conta = store.abrir('loja.qa28') || store.criar('loja.qa28'); } finally { fs.readFileSync = ler; }
  assert.equal(conta.recuperada, undefined);
  assert.deepEqual(copias(pastaConta), []);
  conta.salvar();
  const depois = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  assert.deepEqual(depois.outbox, ['a'], 'antes: a conta vazia gravava por cima (alterações não enviadas perdidas)');
  assert.ok(depois.cortes.a);
});

test('outra conta no mesmo computador não é afetada pela cópia de uma conta estragada', (t) => {
  const { pasta, store, arquivo, pastaConta } = lugar(t);
  const outra = path.join(store.pastaContas, 'outra.loja', 'dados.json');
  fs.mkdirSync(path.dirname(outra), { recursive: true });
  const bom = JSON.stringify({ versao: 2, conta: { usuario: 'outra.loja', nome: 'Outra' }, perfis: [], cortes: {}, outbox: [], excluidos: {} });
  fs.writeFileSync(outra, bom);
  fs.writeFileSync(arquivo, '{"versao":2,"conta":');
  store.criar('loja.qa28').salvar();
  assert.equal(copias(pastaConta).length, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(outra)), ['dados.json']);
  assert.equal(fs.readFileSync(outra, 'utf8'), bom);
  assert.deepEqual(store.listarContas().map((c) => c.usuario).sort(), ['loja.qa28', 'outra.loja']);
  // "Remover deste computador" leva a pasta inteira (cópias junto) e não mexe na outra conta
  store.remover('loja.qa28');
  assert.ok(!fs.existsSync(pastaConta));
  assert.equal(fs.readFileSync(outra, 'utf8'), bom);
  assert.ok(pasta);
});
