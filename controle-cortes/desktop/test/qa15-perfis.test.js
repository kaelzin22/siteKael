'use strict';
// QA15 — o evento `sync` traz a lista de perfis: perfil criado/renomeado/excluído em OUTRO computador chega à tela
// pela sincronização ("Quem está usando?" e Configurações → Perfis acompanham; antes ficavam com a lista velha e o
// clique num perfil já excluído só dava "Perfil não encontrado").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

test('evento sync traz os perfis mudados em outro computador', async (t) => {
  const dataDir = pastaTemp('cc-qa15-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok', limiteEntrar: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6 });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  const base = `http://127.0.0.1:${porta}`;
  t.after(async () => { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const eventos = [];
  const n = criarNucleoTeste({
    pastaDados: pastaTemp('cc-qa15-ud-'), pastaDocumentos: pastaTemp('cc-qa15-docs-'), cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: base, timeoutMs: 3000 }),
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'), deviceId: crypto.randomUUID(), deviceNome: 'A',
    intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000, esperaBackupMs: 20,
    emitir: (nome, dados) => { if (nome === 'sync') eventos.push(dados); },
  });
  t.after(() => n.encerrar());
  const api = criarApiTeste({ baseUrl: base });
  await n.registrar({ nome: 'Conta QA15', usuario: 'qa15perfis', senha: 'segredo1' });
  const adm = await api.chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.qa', senha: 'senha-admin', device_id: crypto.randomUUID() } });
  await api.chamar('PUT', '/v1/admin/clientes/' + n._ativo().conta.dados.conta.id, { token: adm.access_token, corpo: { acao: 'mais_um_mes', senha: 'senha-admin' } });
  await n.estadoLogin();
  const ana = await n.perfis.criar('Ana');
  const bia = await n.perfis.criar('Bia');
  await n.perfis.escolher(ana.id);
  const ultimo = () => eventos.filter((e) => !e.sincronizando).at(-1);
  assert.deepEqual(ultimo().perfis, [{ id: ana.id, nome: 'Ana', tem_pin: false }, { id: bia.id, nome: 'Bia', tem_pin: false }]);

  // Outro computador: renomeia a Bia e cria a Caio.
  const outro = await api.chamar('POST', '/v1/entrar', { corpo: { usuario: 'qa15perfis', senha: 'segredo1', device_id: crypto.randomUUID(), device_nome: 'B' } });
  await api.chamar('PUT', '/v1/perfis/' + bia.id, { token: outro.access_token, corpo: { nome: 'Bia Lima' } });
  const caio = await api.chamar('POST', '/v1/perfis', { token: outro.access_token, corpo: { nome: 'Caio' } });
  eventos.length = 0;
  await n.sync.agora();
  assert.deepEqual(ultimo().perfis, [{ id: ana.id, nome: 'Ana', tem_pin: false }, { id: bia.id, nome: 'Bia Lima', tem_pin: false }, { id: caio.id, nome: 'Caio', tem_pin: false }]);

  // Outro computador exclui a Caio: o próximo evento já não a traz (só id, nome e tem_pin: nada mais vai para a tela).
  await api.chamar('DELETE', '/v1/perfis/' + caio.id, { token: outro.access_token });
  eventos.length = 0;
  await n.sync.agora();
  const p = ultimo().perfis;
  assert.deepEqual(p, [{ id: ana.id, nome: 'Ana', tem_pin: false }, { id: bia.id, nome: 'Bia Lima', tem_pin: false }]);
  assert.ok(p.every((x) => Object.keys(x).join() === 'id,nome,tem_pin'));
  // QA 17: PIN posto em outro computador chega pela sincronização (escolher o perfil passa a pedir o PIN).
  await api.chamar('PUT', `/v1/perfis/${bia.id}/pin`, { token: outro.access_token, corpo: { pin_novo: '135790' } });
  eventos.length = 0;
  await n.sync.agora();
  assert.deepEqual(ultimo().perfis.map((x) => x.tem_pin), [false, true]);
  // A lista do evento é uma cópia: mexer nela não muda a conta.
  p[0].nome = 'X';
  assert.equal(n._ativo().conta.dados.perfis[0].nome, 'Ana');
});
