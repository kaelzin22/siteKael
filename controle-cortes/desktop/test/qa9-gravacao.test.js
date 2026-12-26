'use strict';
// QA rodada 8: alteração que não consegue gravar (disco cheio, arquivo preso) não pode continuar valendo em
// memória; backup antigo que não dá para ler (OneDrive sem internet) não é sobrescrito sem a cópia "anterior".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarStore } = require('../lib/store');
const { criarBackup } = require('../lib/backup');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

const discoCheio = () => { const e = new Error('ENOSPC: no space left on device'); e.code = 'ENOSPC'; throw e; };

function contaComCorte() {
  const store = criarStore({ pastaBase: pastaTemp('cc-qa9-'), cofre: cofreFalso });
  const conta = store.criar('qa9disco');
  const c = conta.criar({ cliente: 'Loja', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01' }, 'Ana');
  // Já confirmado pela nuvem (fora da fila, com rev): o caso comum.
  conta.dados.cortes[c.id].rev = 7;
  conta.dados.outbox = [];
  conta.salvar();
  return { conta, id: c.id };
}

test('baixa/edição/desfazer/exclusão que não gravam dão erro e NÃO ficam valendo (nem vão para a fila)', (t) => {
  const { conta, id } = contaComCorte();
  const antes = JSON.stringify(conta.dados.cortes[id]);
  t.mock.method(fs, 'writeSync', discoCheio);
  assert.throws(() => conta.darBaixa(id, '2026-12-05', 'Ana'), /ENOSPC/);
  assert.throws(() => conta.editar(id, { cliente: 'Outra' }, 'Ana'), /ENOSPC/);
  assert.throws(() => conta.excluir(id), /ENOSPC/);
  t.mock.restoreAll();
  assert.equal(JSON.stringify(conta.dados.cortes[id]), antes, 'corte igual ao gravado');
  assert.deepEqual(conta.dados.outbox, []);
  // Liberou espaço: tentar de novo funciona (antes: "Este corte já saiu" / "Corte não encontrado").
  assert.equal(conta.darBaixa(id, '2026-12-05', 'Ana').data_saida, '2026-12-05');
  assert.deepEqual(conta.dados.outbox, [id]);
  // Desfazer a baixa que não grava: continua com a baixa e continua na fila (pendência anterior mantida).
  t.mock.method(fs, 'writeSync', discoCheio);
  assert.throws(() => conta.desfazerBaixa(id, 'Ana'), /ENOSPC/);
  t.mock.restoreAll();
  assert.equal(conta.dados.cortes[id].data_saida, '2026-12-05');
  assert.deepEqual(conta.dados.outbox, [id]);
  // O que está em memória é o que está no arquivo.
  assert.deepEqual(JSON.parse(fs.readFileSync(conta.arquivo, 'utf8')).cortes[id], conta.dados.cortes[id]);
  conta.excluir(id);
  assert.equal(conta.dados.cortes[id].excluido, 1);
});

test('restaurar backup que não grava não deixa os cortes importados em memória (tentar de novo importa)', (t) => {
  const { conta, id } = contaComCorte();
  const agora = new Date(Date.now() + 60_000).toISOString();
  const novo = crypto.randomUUID();
  const doBackup = [
    { ...conta.dados.cortes[id], cliente: 'Do backup', alterado_em: agora, rev: null },
    { id: novo, cliente: 'Novo', referencia: 'R2', total_pecas: 1, valor_peca_centavos: 1, data_entrada: '2026-12-01', data_saida: null, criado_em: agora, alterado_em: agora, excluido: 0, rev: null },
  ];
  const antes = JSON.stringify(conta.dados.cortes);
  t.mock.method(fs, 'writeSync', discoCheio);
  assert.throws(() => conta.importar(doBackup), /ENOSPC/);
  t.mock.restoreAll();
  assert.equal(JSON.stringify(conta.dados.cortes), antes);
  assert.deepEqual(conta.dados.outbox, []);
  assert.deepEqual(conta.importar(doBackup), { importados: 2, ignorados: 0 });
  assert.equal(conta.dados.cortes[id].cliente, 'Do backup');
  assert.equal(conta.dados.cortes[id].rev, 7);
  assert.ok(conta.dados.cortes[id].base, 'base da nuvem guardada para a mescla');
});

test('backup: cópia local nova com o backup antigo ilegível por instantes (OneDrive offline) não o sobrescreve', (t) => {
  const docs = pastaTemp('cc-qa9-docs-');
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const agora = new Date().toISOString();
  const corte = (id) => ({ id, cliente: 'C', referencia: 'R', total_pecas: 1, valor_peca_centavos: 1, data_entrada: '2026-12-01', data_saida: null, criado_em: agora, alterado_em: agora });
  criarBackup({ pastaDocumentos: docs, usuario: 'qa9.bk', obterCortes: () => ids.map(corte) }).salvarAgora();
  const erros = [];
  const novo = criarBackup({ pastaDocumentos: docs, usuario: 'qa9.bk', obterCortes: () => [corte(ids[0])], copiaNova: true, aoErro: (e) => erros.push(e) });
  const ler = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (arq, ...resto) => {
    if (arq === novo.arquivo) { const e = new Error('EIO: i/o error, read'); e.code = 'EIO'; throw e; }
    return ler(arq, ...resto);
  });
  novo.salvarAgora();
  t.mock.restoreAll();
  assert.equal(erros.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(novo.arquivo, 'utf8')).cortes.length, 3, 'backup antigo intacto');
  novo.salvarAgora(); // voltou: guarda a cópia antes de sobrescrever
  const anteriores = fs.readdirSync(novo.pasta).filter((f) => f.startsWith('backup-bn-estoque-anterior-'));
  assert.equal(anteriores.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(novo.pasta, anteriores[0]), 'utf8')).cortes.length, 3);
  assert.equal(JSON.parse(fs.readFileSync(novo.arquivo, 'utf8')).cortes.length, 1);
});

test('trocar a senha com o disco cheio: a nuvem trocou, então o app não diz que falhou', async (t) => {
  const dataDir = pastaTemp('cc-qa9-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa9', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok' });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  t.after(async () => { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const nucleo = criarNucleoTeste({
    pastaDados: pastaTemp('cc-qa9-ud-'), pastaDocumentos: pastaTemp('cc-qa9-docs-'), cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: 'http://127.0.0.1:' + porta }),
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'),
    deviceId: crypto.randomUUID(), intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000,
  });
  t.after(() => nucleo.encerrar());
  await nucleo.entrar({ usuario: 'admin.qa9', senha: 'senha-admin' });
  await nucleo.sync.agora();
  t.mock.method(fs, 'writeSync', discoCheio);
  assert.deepEqual(await nucleo.conta.mudarSenha({ atual: 'senha-admin', nova: 'senha-nova-1' }), { ok: true });
  t.mock.restoreAll();
  // QA 17: não existe senha guardada no computador — nada a gravar; a conta continua aberta e sincronizando.
  assert.equal((await nucleo.sync.agora()).erro, null);
  assert.ok(!fs.readFileSync(nucleo._ativo().conta.arquivo, 'utf8').includes('senha'));
});
