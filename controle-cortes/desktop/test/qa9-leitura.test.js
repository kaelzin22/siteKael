'use strict';
// dados.json que existe mas não pode ser lido (travado/sem permissão) não pode virar "conta nova" vazia por cima.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { criarStore } = require('../lib/store');
const { pastaTemp, cofreFalso } = require('./ajuda');

test('arquivo da conta ilegível: abrir dá erro claro e não apaga nada; arquivo inexistente continua "conta nova"', () => {
  const pastaBase = pastaTemp('cc-qa9-leitura-');
  const st = criarStore({ pastaBase, cofre: cofreFalso });
  const c = st.criar('lojaleitura');
  c.criar({ cliente: 'Loja', referencia: 'R-1', total_pecas: 1, valor_peca_centavos: 1, data_entrada: '2026-12-01' }, 'Ana');
  const arquivo = c.arquivo;
  const antes = fs.readFileSync(arquivo, 'utf8');
  const st2 = criarStore({ pastaBase, cofre: cofreFalso });
  const original = fs.readFileSync;
  fs.readFileSync = (f, ...r) => { if (f === arquivo) { const e = new Error('EBUSY'); e.code = 'EBUSY'; throw e; } return original(f, ...r); };
  try {
    assert.throws(() => st2.abrir('lojaleitura'), (e) => e.codigo === 'ARQUIVO_OCUPADO');
  } finally { fs.readFileSync = original; }
  assert.equal(fs.readFileSync(arquivo, 'utf8'), antes);
  assert.equal(st2.abrir('lojaleitura').todosVivos().length, 1);
  assert.equal(st2.abrir('naoexiste'), null);
  assert.ok(path.isAbsolute(arquivo));
});

test('conta com arquivo travado continua na lista da tela inicial', () => {
  const pastaBase = pastaTemp('cc-qa9-lista-');
  const st = criarStore({ pastaBase, cofre: cofreFalso });
  const c = st.criar('lojalista');
  c.salvar();
  const original = fs.readFileSync;
  fs.readFileSync = (f, ...r) => { if (f === c.arquivo) { const e = new Error('EBUSY'); e.code = 'EBUSY'; throw e; } return original(f, ...r); };
  try {
    assert.deepEqual(criarStore({ pastaBase, cofre: cofreFalso }).listarContas().map((x) => x.usuario), ['lojalista']);
  } finally { fs.readFileSync = original; }
});
