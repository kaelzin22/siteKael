'use strict';
// QA rodada 5 (auditoria final de segurança) no app: endereço da nuvem sem HTTPS no app instalado e
// pasta do app copiada para outro PC (mesmo device_id) — um derruba o outro.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('../lib/config');
const { criarApi } = require('../lib/api');
const { criarNucleo } = require('../lib/nucleo');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

test('app instalado: nuvem só por https:// (ou localhost); rodando pelo código-fonte, qualquer endereço', () => {
  const p = (url, empacotado) => config.problemaUrlNuvem(url, { empacotado });
  assert.equal(p('https://nuvem.bnestoque.com.br', true), null);
  assert.equal(p('http://localhost:3000', true), null);
  assert.equal(p('http://127.0.0.1:3000', true), null);
  assert.match(p('http://nuvem.bnestoque.com.br', true), /HTTPS/);
  assert.match(p('http://192.168.0.10:3000', true), /HTTPS/);
  assert.match(p('ftp://x', true), /HTTPS/);
  assert.match(p('não é url', true), /inválido/);
  assert.equal(p('http://nuvem.bnestoque.com.br', false), null);
});

test('api com endereço recusado não manda nada (nem a senha) e avisa com código próprio', async () => {
  let chamadas = 0;
  const api = criarApiTeste({ baseUrl: 'http://nuvem.exemplo', fetch: async () => { chamadas++; return new Response('{}'); }, recusar: 'Endereço da nuvem sem HTTPS.' });
  await assert.rejects(api.chamar('POST', '/v1/entrar', { corpo: { usuario: 'a', senha: 'segredo' } }),
    (e) => e.codigo === 'NUVEM_INSEGURA' && /HTTPS/.test(e.message));
  assert.equal(chamadas, 0);
  const ok = criarApiTeste({ baseUrl: 'http://x', fetch: async () => { chamadas++; return new Response('{"ok":true}'); } });
  assert.deepEqual(await ok.chamar('GET', '/v1'), { ok: true });
  assert.equal(chamadas, 1);
});

test('pasta do app copiada para outro PC: entrar no clone fecha a conta no original (não usam juntos)', async (t) => {
  const dataDir = pastaTemp('cc-qa5-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa5', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok' });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  t.after(async () => { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${porta}`;
  const chavePublicaPem = fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8');
  const deviceId = crypto.randomUUID(); // o mesmo aparelho.json nos dois PCs
  const pc = (nome) => {
    const eventos = [];
    const nucleo = criarNucleoTeste({
      pastaDados: pastaTemp('cc-qa5-ud-'), pastaDocumentos: pastaTemp('cc-qa5-docs-'), cofre: cofreFalso,
      api: criarApiTeste({ baseUrl: base }), chavePublicaPem, deviceId, deviceNome: nome, emitir: (ev, d) => eventos.push([ev, d]),
      intervaloSyncMs: 60 * 60_000, esperaBackupMs: 10,
    });
    t.after(() => nucleo.encerrar());
    return { nucleo, eventos };
  };
  const A = pc('PC-A');
  const B = pc('PC-B (clone)');
  const usuario = 'clone_' + crypto.randomBytes(3).toString('hex');
  await A.nucleo.registrar({ nome: 'Empresa Clone', usuario, senha: 'segredo123' });
  const api = criarApiTeste({ baseUrl: base });
  const adm = await api.chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.qa5', senha: 'senha-admin', device_id: crypto.randomUUID() } });
  const cliente = (await api.chamar('GET', '/v1/admin/clientes', { token: adm.access_token })).find((c) => c.usuario === usuario);
  await api.chamar('PUT', '/v1/admin/clientes/' + cliente.conta_id, { token: adm.access_token, corpo: { senha: 'senha-admin', acao: 'mais_um_mes' } });
  await A.nucleo.estadoLogin();
  assert.equal((await A.nucleo.sync.agora()).online, true);

  const est = await B.nucleo.entrar({ usuario, senha: 'segredo123' });
  assert.equal(est.licencaValida, true);
  // Na próxima sincronização do original a nuvem diz que a sessão acabou: a conta fecha nele.
  await assert.rejects(A.nucleo.sync.agora(), (e) => e.codigo === 'SESSAO_EXPIRADA');
  assert.ok(A.eventos.some(([ev, d]) => ev === 'sync' && d.sessaoEncerrada));
  await assert.rejects(A.nucleo.estadoLogin(), (e) => e.codigo === 'NAO_AUTENTICADO');
  // O clone segue funcionando; a conta tem 1 computador cadastrado.
  assert.equal((await B.nucleo.sync.agora()).online, true);
  assert.equal((await B.nucleo.aparelhos.listar()).length, 1);
});
