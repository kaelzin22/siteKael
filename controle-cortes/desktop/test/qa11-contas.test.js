'use strict';
// Rodada 11: conta de nome "reservado" no Windows (pasta codificada) com o arquivo travado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { criarStore, nomePasta } = require('../lib/store');
const { pastaTemp, cofreFalso } = require('./ajuda');

test('arquivo travado de conta com pasta codificada ("con", "ana."): o círculo mostra o usuário de verdade', () => {
  const pastaBase = pastaTemp('cc-qa11-lista-');
  const st = criarStore({ pastaBase, cofre: cofreFalso });
  const arquivos = new Set();
  for (const u of ['con', 'Ana.', 'lojanormal']) { const c = st.criar(u); c.salvar(); arquivos.add(c.arquivo); }
  assert.ok(nomePasta('con').startsWith('~'));
  const original = fs.readFileSync;
  fs.readFileSync = (f, ...r) => { if (arquivos.has(f)) { const e = new Error('EBUSY'); e.code = 'EBUSY'; throw e; } return original(f, ...r); };
  try {
    const st2 = criarStore({ pastaBase, cofre: cofreFalso });
    const lista = st2.listarContas().map((x) => x.usuario).sort();
    assert.deepEqual(lista, ['ana.', 'con', 'lojanormal']);
    // Entrar pelo círculo chega ao arquivo certo (aviso de arquivo em uso, não "Usuário inválido").
    for (const u of lista) assert.throws(() => st2.abrir(u), (e) => e.codigo === 'ARQUIVO_OCUPADO');
  } finally { fs.readFileSync = original; }
});

test('erro de programação na sincronização (sem .codigo) vira "ERRO" na tela e vai para o log', async () => {
  const { criarSincronizador } = require('../lib/sync');
  const st = criarStore({ pastaBase: pastaTemp('cc-qa11-sync-'), cofre: cofreFalso });
  const conta = st.criar('lojasync');
  const logs = [];
  const original = console.error;
  console.error = (...a) => logs.push(a);
  try {
    const s = criarSincronizador({
      conta, chamar: async () => ({}),
      antesDeSincronizar: async () => { throw new TypeError('x is not a function'); },
      aoMudar: () => { throw new TypeError('y is undefined'); },
    });
    const r = await s.agora();
    assert.equal(r.erro, 'ERRO');
  } finally { console.error = original; }
  assert.ok(logs.some((a) => a[0] === 'Falha na sincronização:' && a[1] instanceof TypeError), JSON.stringify(logs));
  assert.ok(logs.some((a) => a[0] === 'Falha ao avisar a tela:' && a[1] instanceof TypeError));
});

test('data com mês/dia impossível ("2026-13-01"): recusada com mensagem clara (antes RangeError → "Erro inesperado")', () => {
  const st = criarStore({ pastaBase: pastaTemp('cc-qa11-datas-'), cofre: cofreFalso });
  const conta = st.criar('lojadatas');
  const base = { cliente: 'Loja', referencia: 'R-1', total_pecas: 1, valor_peca_centavos: 1 };
  assert.throws(() => conta.criar({ ...base, data_entrada: '2026-13-01' }, 'Ana'), (e) => e.codigo === 'DADOS_INVALIDOS' && /entrada/.test(e.message));
  const c = conta.criar({ ...base, data_entrada: '2026-12-01' }, 'Ana');
  assert.throws(() => conta.darBaixa(c.id, '2026-12-32', 'Ana'), (e) => e.codigo === 'DADOS_INVALIDOS');
  assert.throws(() => conta.editar(c.id, { ...base, data_entrada: '2026-00-10' }, 'Ana'), (e) => e.codigo === 'DADOS_INVALIDOS');
});
