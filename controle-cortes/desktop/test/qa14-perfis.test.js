'use strict';
// QA14 — Configurações → Perfis mostra "Criado em dd/mm/aaaa": perfis.listar devolve o criado_em que a nuvem manda
// (antes só {id, nome}: a tela mostrava "Perfil da conta" em todos). A data fica guardada para abrir sem internet e
// não se perde quando a Sessão / o /v1/eu (que mandam só {id, nome}) atualizam a lista a cada sincronização.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso, redeControlavel } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

test('perfis.listar traz criado_em (criar, renomear, sincronizar e sem internet)', async (t) => {
  const dataDir = pastaTemp('cc-qa14-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok', limiteEntrar: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6 });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  const base = `http://127.0.0.1:${porta}`;
  t.after(async () => { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const rede = redeControlavel();
  const n = criarNucleoTeste({
    pastaDados: pastaTemp('cc-qa14-ud-'), pastaDocumentos: pastaTemp('cc-qa14-docs-'), cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: base, fetch: rede.fetch, timeoutMs: 3000 }),
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'), deviceId: crypto.randomUUID(), deviceNome: 'A',
    intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000, esperaBackupMs: 20,
  });
  t.after(() => n.encerrar());
  const api = criarApiTeste({ baseUrl: base });
  await n.registrar({ nome: 'Conta QA14', usuario: 'qa14perfis', senha: 'segredo1' });
  const adm = await api.chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.qa', senha: 'senha-admin', device_id: crypto.randomUUID() } });
  await api.chamar('PUT', '/v1/admin/clientes/' + n._ativo().conta.dados.conta.id, { token: adm.access_token, corpo: { acao: 'mais_um_mes', senha: 'senha-admin' } });
  await n.estadoLogin();

  const ana = await n.perfis.criar('Ana');
  const bia = await n.perfis.criar('Bia');
  const iso = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v)) && /^\d{4}-\d{2}-\d{2}T/.test(v);
  let l = await n.perfis.listar();
  assert.deepEqual(l.map((p) => p.nome), ['Ana', 'Bia']);
  assert.ok(l.every((p) => iso(p.criado_em)), 'listar traz a data de criação: ' + JSON.stringify(l));
  const datas = Object.fromEntries(l.map((p) => [p.id, p.criado_em]));

  await n.perfis.renomear(bia.id, 'Bia Lima');
  await n.perfis.escolher(ana.id);
  await n.sync.agora(); // /v1/eu manda só {id, nome}
  await n.estadoLogin();
  rede.offline = true; // lista guardada (sem internet)
  l = await n.perfis.listar();
  assert.deepEqual(l.map((p) => p.nome), ['Ana', 'Bia Lima']);
  for (const p of l) assert.equal(p.criado_em, datas[p.id], 'a data continua depois de renomear/sincronizar: ' + p.nome);
  rede.offline = false;

  // A nuvem com uma data estragada não grava lixo: o campo fica de fora.
  const { ultimoPerfilId, ...resto } = n._ativo().conta.dados;
  assert.ok(resto.perfis.every((p) => Object.keys(p).every((k) => ['id', 'nome', 'tem_pin', 'criado_em'].includes(k))));
  assert.equal(typeof ultimoPerfilId, 'string');
});
