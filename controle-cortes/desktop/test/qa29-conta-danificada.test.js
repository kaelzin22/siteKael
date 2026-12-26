'use strict';
// QA 29 — conta com o arquivo de dados danificado neste computador: antes ela SUMIA da tela inicial até a pessoa digitar
// o usuário em "Outra conta" (achava que tinha perdido tudo). Agora o círculo continua lá, com o aviso "Entre para
// recuperar"; entrar com a senha guarda a cópia do arquivo e traz os dados da nuvem. "Remover deste computador" também
// funciona com o arquivo danificado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarStore } = require('../lib/store');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso, redeControlavel, esperar, criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda');

const copias = (pasta) => fs.readdirSync(pasta).filter((n) => n.startsWith('dados.json.corrompido-')).sort();
const DANIFICADA = (u) => ({ usuario: u, nome: u, manterConectado: false, pendentes: 0, danificado: true });

function lugar(t) {
  const pasta = pastaTemp('cc-qa29-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  const pastaDe = (u) => { const p = path.join(store.pastaContas, u); fs.mkdirSync(p, { recursive: true }); return p; };
  return { store, pastaDe };
}

test('tela inicial: arquivo danificado (lixo, cortado, EIO, só a cópia) continua aparecendo, com o aviso', (t) => {
  const { store, pastaDe } = lugar(t);
  const bom = JSON.stringify({ versao: 2, conta: { usuario: 'boa.loja', nome: 'Boa Loja' }, perfis: [], cortes: {}, outbox: [1, 2], excluidos: {} });
  fs.writeFileSync(path.join(pastaDe('boa.loja'), 'dados.json'), bom);
  fs.writeFileSync(path.join(pastaDe('lixo.loja'), 'dados.json'), '\u0000\u0000lixo');
  fs.writeFileSync(path.join(pastaDe('cortada'), 'dados.json'), bom.slice(0, 20));
  fs.writeFileSync(path.join(pastaDe('disco.ruim'), 'dados.json'), bom);
  // o programa fechou depois de guardar a cópia e antes de gravar o arquivo novo: só a cópia ficou
  fs.writeFileSync(path.join(pastaDe('so.copia'), 'dados.json.corrompido-2026-12-29_10-00-00'), 'lixo');
  // usuário "con" (nome reservado do Windows): pasta codificada
  fs.writeFileSync(path.join(pastaDe('~636f6e'), 'dados.json'), '{');
  // pasta vazia (sem arquivo e sem cópia) e versão mais nova: como antes
  pastaDe('vazia');
  const ler = fs.readFileSync;
  fs.readFileSync = function (p, ...r) {
    if (String(p).includes(`${path.sep}disco.ruim${path.sep}`)) throw Object.assign(new Error('i/o error'), { code: 'EIO' });
    return ler.call(this, p, ...r);
  };
  let lista;
  try { lista = store.listarContas(); } finally { fs.readFileSync = ler; }
  assert.deepEqual(lista, [
    { usuario: 'boa.loja', nome: 'Boa Loja', manterConectado: false, pendentes: 2 },
    DANIFICADA('con'), DANIFICADA('cortada'), DANIFICADA('disco.ruim'), DANIFICADA('lixo.loja'), DANIFICADA('so.copia'),
  ]);
  // só olhar não mexe em nada
  for (const u of ['lixo.loja', 'cortada', 'disco.ruim']) assert.deepEqual(copias(path.join(store.pastaContas, u)), []);
  assert.equal(fs.readFileSync(path.join(store.pastaContas, 'lixo.loja', 'dados.json'), 'utf8'), '\u0000\u0000lixo');
});

test('programa: a conta danificada aparece, entra com a senha (dados da nuvem) e "Remover deste computador" funciona', async (t) => {
  const dataDir = pastaTemp('cc-qa29-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok',
      limiteEntrar: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6, limitePagamento: 1e6 });
  } finally { console.log = log; console.warn = aviso; }
  const base = `http://127.0.0.1:${await nuvem.escutar(0)}`;
  const chavePublicaPem = fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8');
  const pastaDados = pastaTemp('cc-qa29-ud-');
  const docs = pastaTemp('cc-qa29-docs-');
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
  const usuario = 'qa29_' + crypto.randomBytes(3).toString('hex');
  const senha = 'segredo123';

  const A = computador();
  await A.nucleo.registrar({ nome: 'Loja QA 29', usuario, senha, manterConectado: true });
  await A.nucleo.pagamento.simular();
  const perfil = await A.nucleo.perfis.criar('Ana');
  await A.nucleo.perfis.escolher(perfil.id);
  await A.nucleo.cortes.criar({ cliente: 'Loja', referencia: 'R29', total_pecas: 3, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) });
  assert.equal((await A.nucleo.sync.agora()).pendentes, 0);
  await fechar(A);

  const pastaConta = path.join(pastaDados, 'contas', usuario.toLowerCase());
  const arquivo = path.join(pastaConta, 'dados.json');
  fs.writeFileSync(arquivo, fs.readFileSync(arquivo, 'utf8').slice(0, 40));

  const B = computador();
  assert.deepEqual(await B.nucleo.contasSalvas(), [DANIFICADA(usuario)], 'antes: a lista vinha vazia');
  const est = await B.nucleo.entrar({ usuario, senha });
  assert.equal(est.dadosRecuperados, true);
  await B.nucleo.perfis.escolher(perfil.id);
  await B.nucleo.sync.agora();
  assert.deepEqual((await B.nucleo.cortes.pesquisar({ limite: 50 })).map((c) => c.referencia), ['R29']);
  await B.nucleo.fecharConta();
  assert.deepEqual((await B.nucleo.contasSalvas()).map((c) => [c.nome, !!c.danificado]), [['Loja QA 29', false]], 'recuperada: o aviso some');
  await fechar(B);

  // danificada de novo: "Remover deste computador" confere a senha na nuvem e apaga a pasta (antes: "Conta não encontrada")
  fs.writeFileSync(arquivo, 'lixo');
  const C = computador();
  await assert.rejects(C.nucleo.removerContaDoComputador({ usuario, senha: 'errada123' }), { codigo: 'SENHA_INCORRETA' });
  assert.ok(fs.existsSync(arquivo));
  await assert.rejects(C.nucleo.removerContaDoComputador({ usuario: 'nao.existe', senha }), { codigo: 'NAO_ENCONTRADO' });
  assert.deepEqual(await C.nucleo.removerContaDoComputador({ usuario: usuario.toUpperCase(), senha }), { ok: true });
  assert.ok(!fs.existsSync(pastaConta));
  assert.deepEqual(await C.nucleo.contasSalvas(), []);
  await fechar(C);
});

test('tela e demonstração mostram o aviso no círculo da conta danificada', () => {
  const ler = (...p) => fs.readFileSync(path.join(__dirname, '..', 'renderer', ...p), 'utf8');
  const inicial = ler('js', 'telas', 'inicial.js');
  const mock = ler('mock-cc.js');
  assert.match(inicial, /c\.danificado \? h\('span', \{ class: 'perfil-danificado' \}/);
  assert.match(inicial, /if \(c\.danificado\) \{ caixaSenha\(c, \{ aviso: MSG_DANIFICADA \}\)/);
  assert.match(ler('seguranca.css'), /\.perfil-danificado \{/);
  assert.match(mock, /danificado: true/);
  assert.match(mock, /delete danificadas\[usuario\]/);
});
