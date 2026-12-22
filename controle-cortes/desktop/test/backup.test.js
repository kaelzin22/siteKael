'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarStore } = require('../lib/store');
const { criarBackup, lerArquivoBackup } = require('../lib/backup');
const { pastaTemp, cofreFalso, esperar } = require('./ajuda');

const base = { cliente: 'Loja', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-11-01' };

test('backup automático com espera e formato versionado', async () => {
  const docs = pastaTemp('cc-docs-');
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('ana');
  const b = criarBackup({ pastaDocumentos: docs, usuario: 'ana', obterCortes: () => p.todosVivos(), debounceMs: 50 });
  assert.equal(b.arquivo, path.join(docs, 'ControleCortes', 'ana', 'backup-controle-cortes.json'));
  assert.equal(b.info().ultimoSalvo, null);
  const c = p.criar(base, 'Ana');
  p.criar({ ...base, referencia: 'R2' }, 'Ana');
  p.excluir(c.id);
  b.agendar(); b.agendar(); b.agendar();
  assert.ok(!fs.existsSync(b.arquivo), 'espera antes de gravar');
  await esperar(120);
  const obj = JSON.parse(fs.readFileSync(b.arquivo, 'utf8'));
  assert.equal(obj.app, 'controle-cortes');
  assert.equal(obj.versao, 1);
  assert.equal(obj.usuario, 'ana');
  assert.ok(obj.gerado_em);
  assert.deepEqual(obj.cortes.map((x) => x.referencia), ['R2'], 'lápides não vão para o backup');
  assert.ok(b.info().ultimoSalvo);
  const destino = path.join(pastaTemp(), 'copia.json');
  b.exportarPara(destino);
  assert.equal(JSON.parse(fs.readFileSync(destino, 'utf8')).cortes.length, 1);
});

test('carregar backup: valida estrutura, ignora cortes inválidos e mescla pelo mais novo', () => {
  const pasta = pastaTemp();
  const arq = (nome, conteudo) => { const f = path.join(pasta, nome); fs.writeFileSync(f, typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo)); return f; };
  assert.throws(() => lerArquivoBackup(arq('a.json', 'não é json')), { codigo: 'BACKUP_INVALIDO' });
  assert.throws(() => lerArquivoBackup(arq('b.json', { app: 'outro', versao: 1, cortes: [] })), { codigo: 'BACKUP_INVALIDO' });
  assert.throws(() => lerArquivoBackup(arq('c.json', { app: 'controle-cortes', versao: 99, cortes: [] })), { codigo: 'BACKUP_INVALIDO' });
  assert.throws(() => lerArquivoBackup(path.join(pasta, 'nao-existe.json')), { codigo: 'BACKUP_INVALIDO' });

  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('ana');
  const existente = p.criar(base, 'Ana');
  const antigo = new Date(Date.now() - 86400_000).toISOString();
  const novo = new Date(Date.now() + 1000).toISOString();
  const idNovo = crypto.randomUUID();
  const arquivo = arq('ok.json', {
    app: 'controle-cortes', versao: 1, usuario: 'ana', gerado_em: novo,
    cortes: [
      { ...existente, observacao: 'versão antiga', alterado_em: antigo },  // mais antigo: ignorado
      { ...base, id: idNovo, observacao: 'novo', criado_em: novo, alterado_em: novo }, // não existe: entra
      { ...base, id: idNovo, alterado_em: novo }, // repetido: inválido
      { ...base, id: 'xx', alterado_em: novo },    // id inválido
      { ...base, id: crypto.randomUUID(), total_pecas: -5 }, // campo inválido
      { ...base, id: crypto.randomUUID(), cliente: '<script>'.repeat(30) }, // longo demais
    ],
  });
  const lido = lerArquivoBackup(arquivo);
  assert.equal(lido.cortes.length, 2);
  assert.equal(lido.invalidos, 4);
  p.dados.outbox = [];
  const r = p.importar(lido.cortes);
  assert.deepEqual(r, { importados: 1, ignorados: 1 });
  assert.equal(p.dados.cortes[existente.id].observacao, '');
  assert.equal(p.dados.cortes[idNovo].observacao, 'novo');
  assert.deepEqual(p.dados.outbox, [idNovo], 'restaurado entra na fila para subir para a nuvem');
});
