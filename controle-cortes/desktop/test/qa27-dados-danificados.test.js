'use strict';
// QA 27 — arquivo da conta estragado neste computador (defeito no disco, arquivo cortado, lixo): ANTES de gravar a cópia
// nova (que vem da nuvem) o programa guarda o arquivo como "dados.json.corrompido-<data-hora>" na mesma pasta (só as 3
// mais novas ficam) e a tela avisa. "Versão mais nova" e "arquivo em uso" não são estragados: nada é mexido.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarStore } = require('../lib/store');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso, redeControlavel, esperar, criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda');

const RE_COPIA = /^dados\.json\.corrompido-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?$/;
const copias = (pasta) => fs.readdirSync(pasta).filter((n) => n.startsWith('dados.json.corrompido-')).sort();

function lugar(t, relogio) {
  const pasta = pastaTemp('cc-qa27-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso, relogio });
  const arquivo = path.join(store.pastaContas, 'loja.qa27', 'dados.json');
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  return { store, arquivo, pastaConta: path.dirname(arquivo) };
}

test('arquivo estragado (lixo, cortado, vazio, formato errado): a cópia é guardada ANTES da conta nova gravar', (t) => {
  for (const ruim of ['\u0000\u0000\u0000lixo', '{"versao":2,"conta":{', '', 'null', '[1,2]', '{"versao":1,"conta":{"usuario":"loja.qa27"}}', '{"versao":2,"conta":{}}']) {
    const { store, arquivo, pastaConta } = lugar(t);
    fs.writeFileSync(arquivo, ruim);
    assert.equal(store.abrir('loja.qa27'), null, JSON.stringify(ruim));
    // QA 29: a conta continua na tela inicial, com o aviso (antes sumia até alguém digitar o usuário)
    assert.deepEqual(store.listarContas(), [{ usuario: 'loja.qa27', nome: 'loja.qa27', manterConectado: false, pendentes: 0, danificado: true }]);
    assert.deepEqual(copias(pastaConta), [], 'só olhar (tela inicial) não mexe no arquivo');
    const conta = store.criar('loja.qa27');
    const [copia] = copias(pastaConta);
    assert.match(copia, RE_COPIA);
    assert.equal(fs.readFileSync(path.join(pastaConta, copia), 'utf8'), ruim, 'cópia byte a byte');
    assert.deepEqual(conta.recuperada, { copia });
    conta.salvar();
    assert.equal(JSON.parse(fs.readFileSync(arquivo, 'utf8')).conta.usuario, 'loja.qa27');
    assert.equal(fs.readFileSync(path.join(pastaConta, copia), 'utf8'), ruim, 'a gravação nova não mexe na cópia');
    // abrir de novo: arquivo bom, nada de cópia nova nem aviso
    assert.ok(store.abrir('loja.qa27'));
    assert.equal(store.criar('loja.qa27').recuperada, undefined);
    assert.equal(copias(pastaConta).length, 1);
  }
});

test('só as 3 cópias mais novas ficam; duas no mesmo segundo não se sobrescrevem', (t) => {
  let ms = Date.parse('2026-12-29T10:00:00');
  const { store, arquivo, pastaConta } = lugar(t, () => new Date(ms));
  const feitas = [];
  for (let i = 0; i < 5; i++) {
    fs.writeFileSync(arquivo, 'estragado ' + i);
    const conta = store.criar('loja.qa27');
    feitas.push(conta.recuperada.copia);
    conta.salvar();
    if (i !== 2) ms += 61_000; // a 3ª e a 4ª no mesmo segundo
  }
  assert.equal(new Set(feitas).size, 5);
  const ficaram = copias(pastaConta);
  assert.deepEqual(ficaram, feitas.slice(2).sort());
  assert.deepEqual(ficaram.map((n) => fs.readFileSync(path.join(pastaConta, n), 'utf8')).sort(), ['estragado 2', 'estragado 3', 'estragado 4']);
  assert.ok(ficaram.some((n) => /-2$/.test(n)), 'a do mesmo segundo ganhou "-2"');
});

test('versão mais nova e arquivo em uso NÃO são "estragados": nenhuma cópia, nada mexido', (t) => {
  const { store, arquivo, pastaConta } = lugar(t);
  const futuro = JSON.stringify({ versao: 99, conta: { usuario: 'loja.qa27' }, cortes: { a: { id: 'a' } }, outbox: ['a'] });
  fs.writeFileSync(arquivo, futuro);
  assert.throws(() => store.abrir('loja.qa27'), { codigo: 'VERSAO_NOVA' });
  assert.equal(store.listarContas().length, 1);
  store.criar('loja.qa27'); // mesmo se alguém chamar criar: não vira cópia "corrompido"
  assert.deepEqual(copias(pastaConta), []);
  assert.equal(fs.readFileSync(arquivo, 'utf8'), futuro);

  const l2 = lugar(t);
  fs.mkdirSync(l2.arquivo); // não dá para ler como arquivo (EISDIR): "em uso / sem permissão"
  assert.throws(() => l2.store.abrir('loja.qa27'), { codigo: 'ARQUIVO_OCUPADO' });
  assert.deepEqual(copias(l2.pastaConta), []);
});

test('defeito no disco (EIO ao ler) vira "estragado"; sem conseguir guardar a cópia, nada novo é gravado', (t) => {
  const { store, arquivo, pastaConta } = lugar(t);
  fs.writeFileSync(arquivo, '{"versao":2}');
  const ler = fs.readFileSync;
  fs.readFileSync = function (p, ...r) {
    if (String(p) === arquivo) throw Object.assign(new Error('i/o error'), { code: 'EIO' });
    return ler.call(this, p, ...r);
  };
  try {
    assert.equal(store.abrir('loja.qa27'), null, 'antes: "arquivo em uso" para sempre');
    const conta = store.criar('loja.qa27');
    assert.ok(conta.recuperada);
    assert.equal(copias(pastaConta).length, 1);
  } finally { fs.readFileSync = ler; }

  // renomear e copiar falham (arquivo preso): erro, e o arquivo estragado continua lá intacto
  const l2 = lugar(t);
  fs.writeFileSync(l2.arquivo, 'lixo');
  const ren = fs.renameSync, cp = fs.copyFileSync;
  fs.renameSync = () => { throw Object.assign(new Error('preso'), { code: 'EBUSY' }); };
  fs.copyFileSync = () => { throw Object.assign(new Error('preso'), { code: 'EBUSY' }); };
  try {
    assert.throws(() => l2.store.criar('loja.qa27'), (e) => e.codigo === 'ARQUIVO_OCUPADO' && /danificados/.test(e.message));
  } finally { fs.renameSync = ren; fs.copyFileSync = cp; }
  assert.equal(fs.readFileSync(l2.arquivo, 'utf8'), 'lixo');
  assert.deepEqual(copias(l2.pastaConta), []);
});

test('programa: entrar com o arquivo estragado guarda a cópia, avisa a tela uma vez e os dados voltam da nuvem', async (t) => {
  const dataDir = pastaTemp('cc-qa27-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok',
      limiteEntrar: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6, limitePagamento: 1e6 });
  } finally { console.log = log; console.warn = aviso; }
  const base = `http://127.0.0.1:${await nuvem.escutar(0)}`;
  const chavePublicaPem = fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8');
  const pastaDados = pastaTemp('cc-qa27-ud-');
  const docs = pastaTemp('cc-qa27-docs-');
  const deviceId = crypto.randomUUID();
  const abertos = [];
  t.after(async () => {
    for (const x of abertos) { x.rede.offline = true; await Promise.race([x.nucleo.encerrar(), esperar(300)]); }
    await nuvem.fechar();
    for (const p of [dataDir, pastaDados, docs]) fs.rmSync(p, { recursive: true, force: true });
  });
  const computador = () => {
    const rede = redeControlavel();
    const nucleo = criarNucleoTeste({
      pastaDados, pastaDocumentos: docs, cofre: cofreFalso, api: criarApiTeste({ baseUrl: base, fetch: rede.fetch, timeoutMs: 5000 }),
      chavePublicaPem, deviceId, deviceNome: 'PC', intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000, esperaBackupMs: 20,
    });
    const x = { nucleo, rede };
    abertos.push(x);
    return x;
  };
  const fechar = async (x) => { await x.nucleo.encerrar(); abertos.splice(abertos.indexOf(x), 1); };
  const usuario = 'qa27_' + crypto.randomBytes(3).toString('hex');
  const senha = 'segredo123';

  const A = computador();
  const est0 = await A.nucleo.registrar({ nome: 'Loja QA 27', usuario, senha });
  assert.equal(est0.dadosRecuperados, undefined);
  await A.nucleo.pagamento.simular();
  const perfil = await A.nucleo.perfis.criar('Ana');
  await A.nucleo.perfis.escolher(perfil.id);
  await A.nucleo.cortes.criar({ cliente: 'Loja', referencia: 'R27', total_pecas: 3, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) });
  assert.equal((await A.nucleo.sync.agora()).pendentes, 0);
  await fechar(A);

  const pastaConta = path.join(pastaDados, 'contas', usuario.toLowerCase());
  const arquivo = path.join(pastaConta, 'dados.json');
  const bom = fs.readFileSync(arquivo, 'utf8');
  const ruim = bom.slice(0, Math.floor(bom.length / 2)); // cortado no meio (queda de energia / disco)
  fs.writeFileSync(arquivo, ruim);

  const B = computador();
  assert.deepEqual(await B.nucleo.contasSalvas(), [{ usuario, nome: usuario, manterConectado: false, pendentes: 0, danificado: true }]); // QA 29
  assert.deepEqual(copias(pastaConta), [], 'a tela inicial não mexe no arquivo');
  const est = await B.nucleo.entrar({ usuario, senha });
  assert.equal(est.dadosRecuperados, true, 'a tela recebe o aviso');
  const [copia] = copias(pastaConta);
  assert.match(copia, RE_COPIA);
  assert.equal(fs.readFileSync(path.join(pastaConta, copia), 'utf8'), ruim);
  await B.nucleo.perfis.escolher(perfil.id);
  await B.nucleo.sync.agora();
  assert.deepEqual((await B.nucleo.cortes.pesquisar({ limite: 50 })).map((c) => c.referencia), ['R27'], 'os dados voltaram da nuvem');
  await fechar(B);

  const C = computador();
  const est2 = await C.nucleo.entrar({ usuario, senha });
  assert.equal(est2.dadosRecuperados, undefined, 'o aviso aparece uma vez só');
  assert.equal(copias(pastaConta).length, 1);
  await fechar(C);

  // Versão mais nova: entrar recusa e nada vira cópia (o arquivo fica intacto).
  const futuro = JSON.stringify({ ...JSON.parse(fs.readFileSync(arquivo, 'utf8')), versao: 99 });
  fs.writeFileSync(arquivo, futuro);
  const D = computador();
  await assert.rejects(D.nucleo.entrar({ usuario, senha }), { codigo: 'VERSAO_NOVA' });
  assert.equal(fs.readFileSync(arquivo, 'utf8'), futuro);
  assert.equal(copias(pastaConta).length, 1);
});

test('demonstração (mock-cc.js) e tela mostram o mesmo aviso', () => {
  const mock = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'mock-cc.js'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'app.js'), 'utf8');
  assert.match(mock, /dadosRecuperados: true/);
  assert.match(mock, /Próximo login: dados deste computador danificados/);
  assert.match(app, /if \(est\.dadosRecuperados\) UI\.avisoModal/);
  assert.match(app, /estavam danificados\. Guardamos uma cópia/);
});
