'use strict';
// QA — sincronização, sem internet, retenção e backup (bugs encontrados nos testes de mesa).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarStore } = require('../lib/store');
const { criarSincronizador } = require('../lib/sync');
const { criarBackup } = require('../lib/backup');
const { hojeLocal, somarMeses } = require('../lib/corte');
const { pastaTemp, cofreFalso, subirNuvemProcesso, redeControlavel, esperar } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

const base = { cliente: 'Cliente', referencia: 'REF', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01' };

// ---------------- unidade ----------------

test('envio: lote de 500 cortes com textos longos não passa de 1 MB (a nuvem recusava e a fila travava para sempre)', async () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('qa.lote');
  const salvar = p.salvar; p.salvar = () => {};
  for (let i = 0; i < 520; i++) {
    p.criar({ ...base, cliente: '€'.repeat(120), referencia: '€'.repeat(60), observacao: '€'.repeat(500) }, '€'.repeat(40));
  }
  p.salvar = salvar;
  let rev = 0;
  const tamanhos = [];
  const chamar = async (metodo, rota, corpo) => {
    if (metodo === 'GET') return { cortes: [], rev_atual: rev, reset: false, mais: false };
    const bytes = Buffer.byteLength(JSON.stringify(corpo));
    tamanhos.push(bytes);
    if (bytes > 1024 * 1024) { const e = new Error('grande'); e.codigo = 'CORPO_GRANDE'; throw e; }
    return { aplicadas: corpo.mudancas.map((c) => ({ id: c.id, rev: ++rev })), rejeitadas: [], rev_atual: rev };
  };
  const s = criarSincronizador({ chamar, conta: p });
  const st = await s.agora();
  assert.equal(st.erro, null);
  assert.equal(st.pendentes, 0);
  assert.ok(tamanhos.every((b) => b <= 1024 * 1024), JSON.stringify(tamanhos));
  assert.equal(rev, 520);
});

test('retenção local não descarta alteração pendente (baixa antiga feita sem internet chega à nuvem)', () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('qa.ret');
  const hoje = hojeLocal();
  const c = p.criar({ ...base, data_entrada: somarMeses(hoje, -20) }, 'Ana');
  p.dados.outbox = []; c.rev = 1; // já estava na nuvem
  p.darBaixa(c.id, somarMeses(hoje, -14), 'Ana'); // baixa antiga, ainda não enviada
  assert.equal(p.aplicarRetencao(), 0);
  assert.deepEqual(p.dados.outbox, [c.id]);
  assert.equal(p.pendentes(10)[0].data_saida, somarMeses(hoje, -14));
});

test('corte que some na nuvem (reset/retenção) conta como mudança recebida: tela e backup se atualizam', async () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('qa.reset');
  const c = p.criar(base, 'Ana');
  p.dados.outbox = []; p.dados.cortes[c.id].rev = 5; p.dados.ultimo_rev = 5;
  const chamar = async (metodo) => (metodo === 'GET' ? { cortes: [], rev_atual: 9, reset: true, mais: false } : { aplicadas: [], rejeitadas: [], rev_atual: 9 });
  const s = criarSincronizador({ chamar, conta: p });
  const st = await s.agora();
  assert.equal(Object.keys(p.dados.cortes).length, 0);
  assert.ok(st.recebidos > 0, 'recebidos deveria ser > 0 quando cortes somem');

  // retenção local também conta
  const p2 = store.criar('qa.reset2');
  const v = p2.criar({ ...base, data_entrada: somarMeses(hojeLocal(), -20) }, 'Ana');
  p2.darBaixa(v.id, somarMeses(hojeLocal(), -14), 'Ana');
  p2.dados.outbox = [];
  const s2 = criarSincronizador({ chamar: async (m) => (m === 'GET' ? { cortes: [], rev_atual: 1, reset: false, mais: false } : {}), conta: p2 });
  assert.ok((await s2.agora()).recebidos > 0);
});

test('backup: cópia local nova não apaga o backup que tinha cortes que nunca subiram (guarda "anterior")', () => {
  const docs = pastaTemp('cc-qa-docs-');
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const corte = (id) => ({ id, ...base, data_saida: null, observacao: '', criado_em: new Date().toISOString(), alterado_em: new Date().toISOString() });
  const antigo = criarBackup({ pastaDocumentos: docs, usuario: 'qa.bk', obterCortes: () => ids.map(corte) });
  antigo.salvarAgora();
  const pasta = antigo.pasta;
  // abertura normal (já sincronizou antes): sobrescreve sem cópia
  criarBackup({ pastaDocumentos: docs, usuario: 'qa.bk', obterCortes: () => ids.map(corte) }).salvarAgora();
  assert.deepEqual(fs.readdirSync(pasta), ['backup-bn-estoque.json']);
  // cópia local nova (dados.json perdido) com menos cortes: o backup antigo é preservado
  const novo = criarBackup({ pastaDocumentos: docs, usuario: 'qa.bk', obterCortes: () => [corte(ids[0])], copiaNova: true });
  novo.salvarAgora();
  const anteriores = fs.readdirSync(pasta).filter((f) => f.startsWith('backup-bn-estoque-anterior-'));
  assert.equal(anteriores.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(pasta, anteriores[0]), 'utf8')).cortes.length, 3);
  assert.equal(JSON.parse(fs.readFileSync(novo.arquivo, 'utf8')).cortes.length, 1);
  novo.salvarAgora(); // só na 1ª gravação
  assert.equal(fs.readdirSync(pasta).length, 2);
});

test('store: uma cópia em memória por conta (sincronização antiga não grava por cima da nova abertura)', () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('qa.copia');
  p.salvar();
  assert.equal(store.abrir('QA.COPIA'), p);
  const novo = store.criar('qa.copia'); // arquivo corrompido → cópia nova
  assert.equal(p.removida, true);
  p.dados.cortes.x = { id: 'x' }; p.salvar(); // a antiga não grava mais
  novo.salvar();
  assert.equal(store.abrir('qa.copia'), novo);
  store.remover('qa.copia');
  novo.salvar();
  assert.equal(fs.existsSync(path.join(store.pastaContas, 'qa.copia')), false, 'conta removida não pode reaparecer');
});

test('fila com ids sem corte (arquivo editado/estragado) não apaga as alterações válidas que vêm depois', async () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('qa.fila');
  const validos = Array.from({ length: 3 }, (_, i) => p.criar({ ...base, cliente: 'V' + i }, 'Ana').id);
  p.dados.outbox = [...Array.from({ length: 600 }, () => crypto.randomUUID()), ...validos];
  const enviados = [];
  const chamar = async (metodo, rota, corpo) => {
    if (metodo === 'GET') return { cortes: [], rev_atual: 3, reset: false, mais: false };
    enviados.push(...corpo.mudancas.map((c) => c.id));
    return { aplicadas: corpo.mudancas.map((c, i) => ({ id: c.id, rev: i + 1 })), rejeitadas: [], rev_atual: 3 };
  };
  const st = await criarSincronizador({ chamar, conta: p }).agora();
  assert.deepEqual(enviados.sort(), [...validos].sort());
  assert.equal(st.pendentes, 0);
});

// ---------------- integração (nuvem real) ----------------

function computador(nuvem, nome, extra = {}) {
  const rede = redeControlavel();
  const atraso = { getSync: 0 };
  const fetchLento = async (url, op) => {
    if (atraso.getSync && op.method === 'GET' && String(url).includes('/v1/sync')) await esperar(atraso.getSync);
    return rede.fetch(url, op);
  };
  const pastaDados = extra.pastaDados || pastaTemp('cc-qa-ud-');
  const docs = extra.docs || pastaTemp('cc-qa-docs-');
  const deviceId = extra.deviceId || crypto.randomUUID();
  const dialogos = extra.dialogos || {};
  const nucleo = criarNucleoTeste({
    pastaDados, pastaDocumentos: docs, cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: nuvem.base, fetch: fetchLento, timeoutMs: 5000 }),
    chavePublicaPem: nuvem.chavePublicaPem, deviceId, deviceNome: nome,
    intervaloSyncMs: 3600_000, intervaloPagamentoMs: 100, esperaBackupMs: 20,
    dialogos,
  });
  return { nucleo, rede, atraso, pastaDados, docs, deviceId, dialogos };
}

test('integração: sincronização, sem internet, retenção e backup', async (t) => {
  const nuvem = await subirNuvemProcesso();
  t.after(() => nuvem.parar());
  const usuario = 'qa_sync_' + crypto.randomBytes(3).toString('hex');
  const senha = 'segredo123';
  const A = computador(nuvem, 'A');
  const B = computador(nuvem, 'B');
  const abertos = [A, B];
  t.after(() => abertos.forEach((x) => x.nucleo.encerrar()));
  await A.nucleo.registrar({ nome: 'Lavanderia QA', usuario, senha });
  await A.nucleo.pagamento.simular();
  const perfil = await A.nucleo.perfis.criar('Moacir');
  await A.nucleo.perfis.escolher(perfil.id);
  await B.nucleo.entrar({ usuario, senha });
  await B.nucleo.perfis.escolher(perfil.id);
  const arquivoDados = (X) => path.join(X.pastaDados, 'contas', usuario.toLowerCase(), 'dados.json');
  const reabrir = async (X, nome, offline = false) => {
    X.nucleo.encerrar();
    const Y = computador(nuvem, nome, { pastaDados: X.pastaDados, docs: X.docs, deviceId: X.deviceId, dialogos: X.dialogos });
    abertos.push(Y);
    // QA 17: abrir a conta é sempre pela nuvem. "offline" aqui = a sincronização não chega à nuvem (fica presa).
    Y.rede.travarSync = offline;
    await Y.nucleo.entrar({ usuario, senha });
    await Y.nucleo.perfis.escolher(perfil.id);
    return Y;
  };

  await t.test('baixa antiga feita sem internet + fechar o app: ao reabrir sobe e chega no outro computador', async () => {
    const hoje = hojeLocal();
    // Datas antigas não entram mais pela tela (entrada ≤ 12 meses, baixa = hoje); aqui o corte antigo é posto direto
    // na conta local, como se viesse de uma versão anterior do programa.
    const contaA = A.nucleo._ativo().conta;
    const c = contaA.criar({ ...base, cliente: 'Antigo', data_entrada: somarMeses(hoje, -20) }, 'Moacir');
    await A.nucleo.sync.agora(); await B.nucleo.sync.agora();
    A.rede.offline = true;
    for (let i = 0; i < 100; i++) await A.nucleo.cortes.criar({ ...base, cliente: 'Offline ' + i });
    contaA.darBaixa(c.id, somarMeses(hoje, -14), 'Moacir');
    fs.writeFileSync(arquivoDados(A) + '.123.abc.tmp', '{"lixo'); // .tmp sobrando de um crash
    const A2 = await reabrir(A, 'A', true);
    assert.equal(A2.nucleo._ativo().conta.dados.outbox.length, 101);
    A2.rede.travarSync = false;
    A2.rede.soltar();
    await esperar(50);
    const st = await A2.nucleo.sync.agora();
    assert.equal(st.pendentes, 0);
    await A2.nucleo.sync.agora(); // de novo: nada duplica
    await B.nucleo.sync.agora();
    const cortesB = B.nucleo._ativo().conta.dados.cortes;
    assert.equal(cortesB[c.id], undefined, 'o corte antigo saiu (e sumiu pela retenção) também no B');
    assert.equal(Object.values(cortesB).filter((x) => /^Offline/.test(x.cliente)).length, 100);
    Object.assign(A, A2);
  });

  await t.test('dados.json corrompido: volta da nuvem e o backup com cortes que não subiram é preservado', async () => {
    A.rede.offline = true;
    for (let i = 0; i < 3; i++) await A.nucleo.cortes.criar({ ...base, cliente: 'Só local ' + i });
    await esperar(100);
    const pastaBk = A.nucleo._ativo().backup.pasta;
    A.nucleo.encerrar();
    fs.writeFileSync(arquivoDados(A), '{"versao":2,"conta":{'); // truncado
    const A2 = await reabrir(A, 'A');
    await A2.nucleo.sync.agora();
    assert.equal((await A2.nucleo.cortes.pesquisar({ limite: 5000 })).length, 100, 'tudo que estava na nuvem voltou');
    await esperar(100);
    const anterior = fs.readdirSync(pastaBk).find((f) => f.startsWith('backup-bn-estoque-anterior-'));
    assert.ok(anterior, 'backup anterior preservado');
    const conteudo = fs.readFileSync(path.join(pastaBk, anterior), 'utf8');
    assert.equal(JSON.parse(conteudo).cortes.filter((x) => /^Só local/.test(x.cliente)).length, 3);
    assert.ok(!/segredo123|refresh|token|scrypt|licenca/i.test(conteudo), 'backup sem senha nem token');
    // restaurar o "anterior" devolve os 3 e sobe sem duplicar
    A2.dialogos.abrir = async () => path.join(pastaBk, anterior);
    const r = await A2.nucleo.backup.carregar();
    assert.equal(r.importados, 3);
    await A2.nucleo.sync.agora();
    await B.nucleo.sync.agora();
    assert.equal((await B.nucleo.cortes.pesquisar({ limite: 5000 })).length, 103);
    Object.assign(A, A2);
  });

  await t.test('backup de outra conta é recusado (não mistura os registros de duas empresas)', async () => {
    const arq = path.join(pastaTemp('cc-qa-outra-'), 'backup.json');
    fs.writeFileSync(arq, JSON.stringify({ app: 'controle-cortes', versao: 1, usuario: 'outra.empresa', gerado_em: new Date().toISOString(), cortes: [
      { id: crypto.randomUUID(), ...base, cliente: 'DA OUTRA', criado_em: new Date().toISOString(), alterado_em: new Date().toISOString() },
    ] }));
    A.dialogos.abrir = async () => arq;
    await assert.rejects(A.nucleo.backup.carregar(), (e) => e.codigo === 'BACKUP_INVALIDO' && /outra\.empresa/.test(e.message));
    assert.equal((await A.nucleo.cortes.pesquisar({ cliente: 'DA OUTRA' })).length, 0);
  });

  await t.test('sair e entrar de novo com a rede lenta: a sincronização antiga não apaga o que foi feito depois', async () => {
    await A.nucleo.sync.agora();
    A.atraso.getSync = 1200;
    await A.nucleo.cortes.criar({ ...base, cliente: 'antes de sair' });
    const antiga = A.nucleo.sync.agora().catch(() => {}); // rejeita: a conta foi fechada no meio
    await esperar(150);
    await A.nucleo.sairDaConta();
    A.atraso.getSync = 0;
    await A.nucleo.entrar({ usuario, senha });
    await A.nucleo.perfis.escolher(perfil.id);
    A.rede.offline = true;
    await A.nucleo.cortes.criar({ ...base, cliente: 'depois de reabrir' });
    await antiga;
    await esperar(1300);
    const noDisco = Object.values(JSON.parse(fs.readFileSync(arquivoDados(A), 'utf8')).cortes).map((c) => c.cliente);
    assert.ok(noDisco.includes('depois de reabrir'), 'o corte novo tem que estar gravado no disco');
    A.rede.offline = false;
  });
});
