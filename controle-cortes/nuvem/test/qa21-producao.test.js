'use strict';
// QA 21 — colocar no ar na Render: o Node precisa escutar em 0.0.0.0, o IP do cliente vem de um cabeçalho do proxy
// (o último item do X-Forwarded-For é o do proxy: todos os clientes dividiam os limites por IP), e a nuvem não sobe
// sem DATA_DIR (dados apagados a cada atualização) nem com cobrança de verdade sem o token do webhook.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { criarNuvem, lerConfig } = require('../lib/app');
const { subirNuvem } = require('./ajuda');

function comEnv(vars, fn) {
  const antes = {};
  for (const [k, v] of Object.entries(vars)) { antes[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const restaurar = () => { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  try { const r = fn(); if (r && typeof r.then === 'function') return r.finally(restaurar); restaurar(); return r; } catch (e) { restaurar(); throw e; }
}
const silencioso = (fn) => { const l = console.log, w = console.warn; console.log = () => {}; console.warn = () => {}; try { return fn(); } finally { console.log = l; console.warn = w; } };
const pastas = [];
const pasta = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa21-')); pastas.push(d); return d; };
test.after(() => { for (const d of pastas) fs.rmSync(d, { recursive: true, force: true }); });

test('Render (RENDER=true): escuta em 0.0.0.0 mesmo com CONFIAR_PROXY=1; HOST continua mandando', () => {
  comEnv({ RENDER: 'true', CONFIAR_PROXY: '1', HOST: undefined }, () => assert.equal(lerConfig().host, '0.0.0.0'));
  comEnv({ RENDER: 'true', CONFIAR_PROXY: '1', HOST: '127.0.0.1' }, () => assert.equal(lerConfig().host, '127.0.0.1'));
  comEnv({ RENDER: undefined, CONFIAR_PROXY: '1', HOST: undefined }, () => assert.equal(lerConfig().host, '127.0.0.1'));
  comEnv({ CABECALHO_IP: ' True-Client-IP ' }, () => assert.equal(lerConfig().cabecalhoIp, 'true-client-ip'));
});

test('CABECALHO_IP: cada cliente tem o próprio limite mesmo com o mesmo X-Forwarded-For final (IP do proxy)', async (t) => {
  const n = await subirNuvem({ confiarProxy: true, cabecalhoIp: 'true-client-ip', limiteEntrarErrosIp: 3 });
  t.after(() => n.fechar());
  const errar = (cliente, xff = '1.2.3.4, 10.0.0.9') => n.chamarCru('POST', '/v1/entrar', {
    corpo: { usuario: 'ninguem', senha: 'errada123', device_id: n.novoDevice() },
    headers: { 'X-Forwarded-For': xff, ...(cliente ? { 'True-Client-IP': cliente } : {}) },
  });
  // Cliente A erra 3 vezes: travado.
  for (let i = 0; i < 3; i++) assert.equal((await errar('200.1.1.1')).dados.codigo, 'SENHA_INCORRETA');
  assert.equal((await errar('200.1.1.1')).dados.codigo, 'MUITAS_TENTATIVAS');
  // Cliente B (mesmo proxy no fim do X-Forwarded-For) não é afetado.
  assert.equal((await errar('200.2.2.2')).dados.codigo, 'SENHA_INCORRETA');
  // Forjar o X-Forwarded-For não muda nada quando o cabeçalho do proxy vem.
  assert.equal((await errar('200.1.1.1', '9.9.9.9')).dados.codigo, 'MUITAS_TENTATIVAS');
  // Sem o cabeçalho: volta ao último item do X-Forwarded-For.
  for (let i = 0; i < 3; i++) await errar(null, '5.5.5.5, 10.0.0.7');
  assert.equal((await errar(null, '6.6.6.6, 10.0.0.7')).dados.codigo, 'MUITAS_TENTATIVAS');
  // Sem CONFIAR_PROXY o cabeçalho é ignorado (qualquer um forjaria).
  const n2 = await subirNuvem({ confiarProxy: false, cabecalhoIp: 'true-client-ip', limiteEntrarErrosIp: 2 });
  t.after(() => n2.fechar());
  for (const ipf of ['1.1.1.1', '2.2.2.2']) await n2.chamarCru('POST', '/v1/entrar', { corpo: { usuario: 'ninguem', senha: 'x1234567', device_id: n2.novoDevice() }, headers: { 'True-Client-IP': ipf } });
  const r = await n2.chamarCru('POST', '/v1/entrar', { corpo: { usuario: 'ninguem', senha: 'x1234567', device_id: n2.novoDevice() }, headers: { 'True-Client-IP': '3.3.3.3' } });
  assert.equal(r.dados.codigo, 'MUITAS_TENTATIVAS');
});

test('produção sem DATA_DIR não sobe (e não cria nada na pasta do programa); com DATA_DIR sobe', () => {
  const prod = { adminUsuario: 'dono', adminSenha: 'senha-forte-123', adminPadrao: false, urlPublica: 'https://nuvem.x', emailUsuario: 'a@b.com', emailSenhaApp: 'x' };
  comEnv({ NODE_ENV: 'production', DATA_DIR: undefined }, () => {
    const { dataDir: _d, ...semPasta } = { ...prod };
    assert.throws(() => silencioso(() => criarNuvem(semPasta)), /DATA_DIR/);
  });
  const dir = pasta();
  comEnv({ NODE_ENV: 'production', DATA_DIR: dir }, () => {
    const n = silencioso(() => criarNuvem(prod));
    assert.equal(n.ctx.config.dataDir, dir);
    n.ctx.db.close();
  });
});

test('cobrança de verdade sem ASAAS_WEBHOOK_TOKEN, ou chave de produção com o endereço do Sandbox: não sobe', () => {
  const base = { dataDir: pasta(), adminUsuario: 'dono', adminSenha: 'senha-forte-123', adminPadrao: false, urlPublica: 'https://nuvem.x', email: { enviar: async () => {} } };
  assert.throws(() => silencioso(() => criarNuvem({ ...base, asaasApiKey: '$aact_x', asaasWebhookToken: '' })), /ASAAS_WEBHOOK_TOKEN/);
  assert.throws(() => silencioso(() => criarNuvem({ ...base, dataDir: pasta(), asaasApiKey: '$aact_prod_x', asaasWebhookToken: 't' })), /ASAAS_BASE_URL/);
  assert.throws(() => silencioso(() => criarNuvem({ ...base, dataDir: pasta(), asaasApiKey: '$aact_hmlg_x', asaasWebhookToken: 't', asaasBaseUrl: 'https://api.asaas.com/v3' })), /Sandbox/);
  const ok = silencioso(() => criarNuvem({ ...base, dataDir: pasta(), asaasApiKey: '$aact_prod_x', asaasWebhookToken: 't', asaasBaseUrl: 'https://api.asaas.com/v3' }));
  ok.ctx.db.close();
});
