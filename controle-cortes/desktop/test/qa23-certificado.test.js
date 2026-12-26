'use strict';
// QA 23: certificado HTTPS recusado com a conta JÁ aberta (wi-fi de hotel/empresa, relógio errado). A nuvem não foi
// alcançada: a sincronização fica "sem conexão" (NUVEM_INSEGURA) e a lista de perfis vem do cache, como sem internet
// (antes "Configurações → Perfis" mostrava "Não foi possível carregar").
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { emitirLicenca } = require('../../nuvem/lib/licenca');
const { pastaTemp, cofreFalso } = require('./ajuda');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' });
const PERFIS = [{ id: crypto.randomUUID(), nome: 'Moacir' }, { id: crypto.randomUUID(), nome: 'Kátia' }];

function nuvemFalsa(deviceId) {
  const contaId = crypto.randomUUID();
  const licenca = emitirLicenca({ conta_id: contaId, perfil_id: null, device_id: deviceId, status: 'ativa', valido_ate: new Date(Date.now() + 5 * 86400_000).toISOString(), emitido_em: new Date().toISOString() }, privateKey);
  const conta = { id: contaId, nome: 'Lavanderia', usuario: 'lavanderia', status: 'ativa', pago_ate: '2027-12-31', super_admin: false, email_mascarado: 'd***@x.com.br', email_verificado: true };
  const aparelho = { id: crypto.randomUUID(), nome: 'PC', principal: true };
  const nv = { certificadoRuim: false };
  const json = (status, d) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });
  nv.fetch = async (url) => {
    if (nv.certificadoRuim) {
      // Como o fetch do Node: TypeError('fetch failed') com a causa do TLS.
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }) });
    }
    const rota = new URL(url).pathname;
    if (rota === '/v1/entrar') return json(200, { access_token: 'a'.repeat(40), refresh_token: 'c'.repeat(64), conta, perfis: PERFIS, aparelho, licenca });
    if (rota === '/v1/eu') return json(200, { conta, perfis: PERFIS, aparelho, licenca });
    if (rota === '/v1/perfis') return json(200, PERFIS);
    if (rota === '/v1/sync') return json(200, { cortes: [], rev_atual: 0, mais: false, aplicados: [] });
    return json(200, { ok: true });
  };
  return nv;
}

test('conta aberta + certificado recusado: sync "sem conexão" (NUVEM_INSEGURA) e perfis do cache', async () => {
  const deviceId = crypto.randomUUID();
  const nv = nuvemFalsa(deviceId);
  const n = criarNucleo({
    pastaDados: pastaTemp(), pastaDocumentos: pastaTemp('cc-docs-'), cofre: cofreFalso,
    api: criarApi({ baseUrl: 'https://127.0.0.1:9', fetch: nv.fetch }),
    chavePublicaPem: pub, deviceId, intervaloSyncMs: 3600_000, esperaBackupMs: 10, intervaloPagamentoMs: 3600_000,
  });
  try {
    await n.entrar({ usuario: 'lavanderia', senha: 'segredo123' });
    await n.perfis.escolher(PERFIS[0].id);
    nv.certificadoRuim = true;
    assert.deepEqual((await n.perfis.listar()).map((p) => p.nome), ['Moacir', 'Kátia'], 'lista do cache');
    const s = await n.sync.agora();
    assert.equal(s.erro, 'NUVEM_INSEGURA');
    assert.equal(s.online, false);
    // Criar perfil precisa da nuvem: a mensagem é a do certificado (não "Sem internet").
    await assert.rejects(n.perfis.criar('Novo'), (e) => e.codigo === 'NUVEM_INSEGURA' && /certificado/.test(e.message));
    // Escolher perfil sem PIN continua (como sem internet).
    assert.equal((await n.perfis.escolher(PERFIS[1].id)).perfilAtual.nome, 'Kátia');
  } finally {
    await n.fecharConta().catch(() => {});
  }
});
