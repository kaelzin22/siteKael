'use strict';
// QA rodada 7: gravação do dados.json/backup (disco quase cheio, arquivo preso no Windows) e gravações
// desnecessárias a cada sincronização.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { gravarAtomico, criarStore } = require('../lib/store');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

test('gravação parcial (disco quase cheio) não substitui o arquivo por um pedaço dele', (t) => {
  const pasta = pastaTemp('cc-qa8-');
  const arquivo = path.join(pasta, 'dados.json');
  const original = fs.writeSync;
  // O sistema grava no máximo 7 bytes por vez (como um write() curto).
  t.mock.method(fs, 'writeSync', (fd, dados, pos, tam) => {
    const b = Buffer.isBuffer(dados) ? dados : Buffer.from(String(dados));
    const ini = Buffer.isBuffer(dados) ? pos ?? 0 : 0;
    const resto = Buffer.isBuffer(dados) ? tam ?? b.length - ini : b.length;
    return original(fd, b, ini, Math.min(resto, 7));
  });
  const conteudo = JSON.stringify({ texto: 'ação '.repeat(50) });
  gravarAtomico(arquivo, conteudo);
  t.mock.restoreAll();
  assert.equal(fs.readFileSync(arquivo, 'utf8'), conteudo);
});

test('renomear por cima de arquivo preso por instantes (antivírus/OneDrive) tenta de novo', (t) => {
  const pasta = pastaTemp('cc-qa8-');
  const arquivo = path.join(pasta, 'backup.json');
  gravarAtomico(arquivo, 'antigo');
  const original = fs.renameSync;
  let falhas = 0;
  t.mock.method(fs, 'renameSync', (de, para) => {
    if (falhas < 2) { falhas++; const e = new Error('EBUSY: resource busy or locked'); e.code = 'EBUSY'; throw e; }
    return original(de, para);
  });
  gravarAtomico(arquivo, 'novo');
  t.mock.restoreAll();
  assert.equal(fs.readFileSync(arquivo, 'utf8'), 'novo');
  assert.deepEqual(fs.readdirSync(pasta), ['backup.json']);
  // Erro que não é "preso" (ex.: disco cheio) não fica tentando.
  let chamadas = 0;
  t.mock.method(fs, 'renameSync', () => { chamadas++; const e = new Error('ENOSPC'); e.code = 'ENOSPC'; throw e; });
  assert.throws(() => gravarAtomico(arquivo, 'outro'), /ENOSPC/);
  t.mock.restoreAll();
  assert.equal(chamadas, 1);
});

test('lançar corte com o disco cheio dá erro e NÃO deixa o corte na fila (lançado de novo não duplica)', (t) => {
  const store = criarStore({ pastaBase: pastaTemp('cc-qa8-'), cofre: cofreFalso });
  const conta = store.criar('qa8disco');
  conta.salvar();
  const campos = { cliente: 'Loja', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01' };
  t.mock.method(fs, 'writeSync', () => { const e = new Error('ENOSPC: no space left on device'); e.code = 'ENOSPC'; throw e; });
  assert.throws(() => conta.criar(campos, 'Ana'), /ENOSPC/);
  assert.throws(() => conta.criar(campos, 'Ana'), /ENOSPC/); // o usuário tenta de novo
  t.mock.restoreAll();
  assert.equal(Object.keys(conta.dados.cortes).length, 0);
  assert.deepEqual(conta.dados.outbox, []);
  conta.criar(campos, 'Ana'); // liberou espaço
  assert.equal(Object.keys(conta.dados.cortes).length, 1);
  assert.equal(conta.dados.outbox.length, 1);
});

test('sincronização sem nada novo grava o dados.json no máximo 2 vezes (não 4)', async (t) => {
  const dataDir = pastaTemp('cc-qa8-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa8', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok' });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  t.after(async () => { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  let agora = Date.now();
  const nucleo = criarNucleoTeste({
    pastaDados: pastaTemp('cc-qa8-ud-'), pastaDocumentos: pastaTemp('cc-qa8-docs-'), cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: 'http://127.0.0.1:' + porta }),
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'),
    deviceId: crypto.randomUUID(), relogio: () => new Date(agora), intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000,
  });
  t.after(() => nucleo.encerrar());
  await nucleo.entrar({ usuario: 'admin.qa8', senha: 'senha-admin' });
  await nucleo.sync.agora();
  const original = fs.renameSync;
  let gravacoes = 0;
  t.mock.method(fs, 'renameSync', (de, para) => { if (String(para).endsWith('dados.json')) gravacoes++; return original(de, para); });
  for (let i = 0; i < 3; i++) {
    agora += 30_000; // uma rodada a cada 30 s
    gravacoes = 0;
    const st = await nucleo.sync.agora();
    assert.equal(st.erro, null);
    assert.equal(st.licencaValida, true);
    assert.ok(gravacoes <= 2, `rodada ${i}: ${gravacoes} gravações do dados.json inteiro`);
  }
  t.mock.restoreAll();
});

test('internet lenta: lote grande que nunca chega a tempo vai diminuindo e a fila anda', async () => {
  const { criarSincronizador } = require('../lib/sync');
  const store = criarStore({ pastaBase: pastaTemp('cc-qa8-'), cofre: cofreFalso });
  const conta = store.criar('qa8lento');
  const salvar = conta.salvar; conta.salvar = () => {};
  for (let i = 0; i < 600; i++) {
    conta.criar({ cliente: 'Cliente ' + i, referencia: 'R' + i, total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01', observacao: 'x'.repeat(500) }, 'Ana');
  }
  conta.salvar = salvar;
  let rev = 0;
  // Subida de ~100 kbps: a nuvem só espera ~30 s pelo corpo inteiro → mais de ~100 KB nunca chega.
  const chamar = async (metodo, rota, corpo) => {
    if (metodo === 'GET') return { cortes: [], rev_atual: rev, reset: false, mais: false };
    if (Buffer.byteLength(JSON.stringify(corpo)) > 100 * 1024) { const e = new Error('Sem conexão'); e.codigo = 'SEM_INTERNET'; throw e; }
    return { aplicadas: corpo.mudancas.map((c) => ({ id: c.id, rev: ++rev })), rejeitadas: [], rev_atual: rev };
  };
  const s = criarSincronizador({ chamar, conta });
  let st;
  for (let i = 0; i < 6; i++) st = await s.agora(); // uma rodada a cada 30 s
  assert.equal(st.erro, null);
  assert.equal(st.pendentes, 0);
  assert.equal(rev, 600);
});

test('backup: cópia local nova cuja cópia do backup antigo falha não sobrescreve o antigo na gravação seguinte', (t) => {
  const { criarBackup } = require('../lib/backup');
  const docs = pastaTemp('cc-qa8-docs-');
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const agora = new Date().toISOString();
  const corte = (id) => ({ id, cliente: 'C', referencia: 'R', total_pecas: 1, valor_peca_centavos: 1, data_entrada: '2026-12-01', data_saida: null, criado_em: agora, alterado_em: agora });
  criarBackup({ pastaDocumentos: docs, usuario: 'qa8.bk', obterCortes: () => ids.map(corte) }).salvarAgora();
  const erros = [];
  const novo = criarBackup({ pastaDocumentos: docs, usuario: 'qa8.bk', obterCortes: () => [corte(ids[0])], copiaNova: true, aoErro: (e) => erros.push(e) });
  t.mock.method(fs, 'copyFileSync', () => { const e = new Error('ENOSPC'); e.code = 'ENOSPC'; throw e; });
  novo.salvarAgora(); // disco cheio: não copia, não grava
  t.mock.restoreAll();
  assert.equal(erros.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(novo.arquivo, 'utf8')).cortes.length, 3, 'backup antigo intacto');
  novo.salvarAgora(); // liberou espaço: agora guarda a cópia antes de sobrescrever
  const anteriores = fs.readdirSync(novo.pasta).filter((f) => f.startsWith('backup-bn-estoque-anterior-'));
  assert.equal(anteriores.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(novo.pasta, anteriores[0]), 'utf8')).cortes.length, 3);
});
