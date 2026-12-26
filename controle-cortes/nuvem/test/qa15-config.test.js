'use strict';
// QA 15 — padrões de configuração perigosos se a nuvem for ao ar sem ajustes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { criarNuvem, lerConfig } = require('../lib/app');

/** Roda `fn` com variáveis de ambiente trocadas (undefined = apaga). */
function comEnv(vars, fn) {
  const antes = {};
  for (const [k, v] of Object.entries(vars)) {
    antes[k] = process.env[k];
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  const restaurar = () => { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  try {
    const r = fn();
    if (r && typeof r.then === 'function') return r.finally(restaurar);
    restaurar();
    return r;
  } catch (e) { restaurar(); throw e; }
}
const silencioso = (fn) => {
  const l = console.log, w = console.warn;
  console.log = () => {}; console.warn = () => {};
  try { return fn(); } finally { console.log = l; console.warn = w; }
};

test('atrás de proxy (CONFIAR_PROXY=1) o Node escuta só em 127.0.0.1 (X-Forwarded-For não pode vir de fora)', async () => {
  comEnv({ CONFIAR_PROXY: '1', HOST: undefined }, () => assert.equal(lerConfig().host, '127.0.0.1'));
  comEnv({ CONFIAR_PROXY: '1', HOST: '0.0.0.0' }, () => assert.equal(lerConfig().host, '0.0.0.0')); // proxy em outro contêiner
  comEnv({ CONFIAR_PROXY: undefined, HOST: undefined }, () => assert.equal(lerConfig().host, undefined));

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa15-'));
  const nuvem = await comEnv({ CONFIAR_PROXY: '1', HOST: undefined }, () => silencioso(() => criarNuvem({ dataDir, adminUsuario: 'admin.teste', adminSenha: 'senha-admin', adminPadrao: false })));
  try {
    await nuvem.escutar(0);
    assert.equal(nuvem.server.address().address, '127.0.0.1');
  } finally { await nuvem.fechar(); }
});

test('cobrança de verdade ligada (ASAAS_API_KEY) sem NODE_ENV=production: não sobe com o super admin de senha pública', () => {
  comEnv({ NODE_ENV: undefined, ADMIN_USUARIO: undefined, ADMIN_SENHA: undefined }, () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa15-'));
    assert.throws(() => silencioso(() => criarNuvem({ dataDir, asaasApiKey: '$aact_chave_de_verdade' })), /ADMIN_USUARIO e ADMIN_SENHA/);
  });
});

test('admin criado antes com a senha padrão: com ASAAS_API_KEY a nuvem se recusa a subir (mesmo sem NODE_ENV)', () => {
  comEnv({ NODE_ENV: undefined, ADMIN_USUARIO: undefined, ADMIN_SENHA: undefined }, () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa15-'));
    // 1ª vez: ligado para teste, sem variáveis (cria mickael2254 / mickael2254).
    const teste = silencioso(() => criarNuvem({ dataDir }));
    teste.ctx.db.close();
    // Depois: variáveis definidas e chave do Asaas, mas o admin antigo continua com a senha pública.
    assert.throws(() => silencioso(() => criarNuvem({ dataDir, adminUsuario: 'dono', adminSenha: 'senha-forte-123', adminPadrao: false, asaasApiKey: '$aact_x',
      // (QA 24: o resto da configuração de produção completo — senão a lista de variáveis faltando vem antes)
      asaasWebhookToken: 't', urlPublica: 'https://nuvem.x', emailUsuario: 'a@b.com', emailSenhaApp: 'x' })), /senha padrão/);
  });
});
