'use strict';
// QA 24 — ensaio do COLOCAR-NO-AR.md (Render): a nuvem que não sobe mostra TODOS os problemas de configuração de uma
// vez, em português e sem "stack", antes de criar qualquer coisa no disco; SMTP_PORTA=587 (STARTTLS, não suportado) não
// passa calado; chave/token do Asaas colados com espaço no fim funcionam; a chave pública sai por GET
// /v1/licenca/chave-publica (para `npm run copiar-chave https://...`); aviso quando DATA_DIR não está num disco montado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { criarNuvem, lerConfig, pastaEmDiscoSeparado } = require('../lib/app');
const { emitirLicenca, verificarLicenca } = require('../lib/licenca');
const { subirNuvem } = require('./ajuda');

const pastas = [];
const pasta = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa24-')); pastas.push(d); return d; };
test.after(() => { for (const d of pastas) fs.rmSync(d, { recursive: true, force: true }); });
const silencioso = (fn) => { const l = console.log, w = console.warn; console.log = () => {}; console.warn = () => {}; try { return fn(); } finally { console.log = l; console.warn = w; } };
function comEnv(vars, fn) {
  const antes = {};
  for (const [k, v] of Object.entries(vars)) { antes[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return fn(); } finally { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
const ADM = { adminUsuario: 'dono', adminSenha: 'senha-forte-123', adminPadrao: false };
const EMAIL = { emailUsuario: 'sistema@x.com', emailSenhaApp: 'abcdefghijklmnop', urlPublica: 'https://nuvem.x' };

test('vários problemas de configuração: TODOS na mesma mensagem e nada criado no DATA_DIR', () => {
  const dataDir = path.join(pasta(), 'dados');
  let erro;
  comEnv({ NODE_ENV: 'production' }, () => {
    try { silencioso(() => criarNuvem({ dataDir, adminPadrao: true, asaasApiKey: '$aact_prod_x', asaasWebhookToken: '', urlPublica: '', emailUsuario: '', emailSenhaApp: '' })); } catch (e) { erro = e; }
  });
  assert.ok(erro, 'não pode subir');
  for (const re of [/ADMIN_USUARIO e ADMIN_SENHA/, /ASAAS_BASE_URL/, /ASAAS_WEBHOOK_TOKEN/, /URL_PUBLICA/, /EMAIL_USUARIO e EMAIL_SENHA_APP/]) assert.match(erro.message, re);
  assert.equal(erro.problemasConfig.length, 5);
  assert.equal(fs.existsSync(dataDir), false, 'nem a pasta foi criada (antes o banco e o super admin nasciam antes do erro de e-mail)');
});

test('SMTP_PORTA=587 ou 25 (STARTTLS) em produção não sobe; 465 sobe', () => {
  for (const porta of [587, 25]) {
    comEnv({ NODE_ENV: 'production' }, () => assert.throws(() => silencioso(() => criarNuvem({ dataDir: pasta(), ...ADM, ...EMAIL, smtpPorta: porta })), new RegExp(`SMTP_PORTA=${porta} não funciona.*465`)));
  }
  const n = comEnv({ NODE_ENV: 'production' }, () => silencioso(() => criarNuvem({ dataDir: pasta(), ...ADM, ...EMAIL, smtpPorta: 465 })));
  return n.fechar();
});

test('ASAAS_API_KEY, ASAAS_WEBHOOK_TOKEN e ASAAS_BASE_URL colados com espaço/quebra de linha no fim', () => {
  comEnv({ ASAAS_API_KEY: ' $aact_hmlg_falsa \n', ASAAS_WEBHOOK_TOKEN: 'token-falso-com-mais-de-32-caracteres-xyz\n', ASAAS_BASE_URL: ' https://api.asaas.com/v3 ' }, () => {
    const c = lerConfig();
    assert.equal(c.asaasApiKey, '$aact_hmlg_falsa');
    assert.equal(c.asaasWebhookToken, 'token-falso-com-mais-de-32-caracteres-xyz');
    assert.equal(c.asaasBaseUrl, 'https://api.asaas.com/v3');
  });
  comEnv({ ASAAS_BASE_URL: '  ' }, () => assert.equal(lerConfig().asaasBaseUrl, 'https://api-sandbox.asaas.com/v3', 'em branco = Sandbox'));
});

test('webhook do Asaas: cabeçalho asaas-access-token (o que o Asaas manda) confere com o token', async (t) => {
  const n = await subirNuvem({ asaasWebhookToken: 'token-falso-com-mais-de-32-caracteres-xyz' });
  t.after(() => n.fechar());
  const evento = { id: 'evt_qa24', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_inexistente', value: 89.9 } };
  assert.equal((await n.chamarCru('POST', '/v1/webhooks/asaas', { corpo: evento, headers: { 'asaas-access-token': 'token-falso-com-mais-de-32-caracteres-xyz' } })).status, 200);
  assert.equal((await n.chamarCru('POST', '/v1/webhooks/asaas', { corpo: { ...evento, id: 'evt_2' }, headers: { 'access_token': 'token-falso-com-mais-de-32-caracteres-xyz' } })).status, 401);
});

test('GET /v1/licenca/chave-publica: a mesma chave que assina as licenças (sem login, sem nada secreto)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const r = await n.chamarCru('GET', '/v1/licenca/chave-publica');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.dados), ['chave_publica']);
  assert.match(r.dados.chave_publica, /^-----BEGIN PUBLIC KEY-----/);
  assert.doesNotMatch(JSON.stringify(r.dados), /PRIVATE/);
  assert.equal(r.dados.chave_publica, fs.readFileSync(path.join(n.dataDir, 'licenca-publica.pem'), 'utf8'));
  const token = emitirLicenca({ conta_id: crypto.randomUUID(), perfil_id: null, device_id: 'd', status: 'ativa', valido_ate: new Date(Date.now() + 86400e3).toISOString(), emitido_em: new Date().toISOString() }, n.nuvem.ctx.chaves.chavePrivada);
  assert.ok(verificarLicenca(token, r.dados.chave_publica));
});

test('DATA_DIR fora de um disco montado: pastaEmDiscoSeparado', () => {
  const mi = '22 1 0:20 / / rw - overlay overlay rw\n30 22 8:1 / /var/data rw,relatime - ext4 /dev/sdb rw\n31 22 8:2 / /var/data2 rw - ext4 /dev/sdc rw';
  assert.equal(pastaEmDiscoSeparado('/var/data', mi), true);
  assert.equal(pastaEmDiscoSeparado('/var/data/sub', mi), true);
  assert.equal(pastaEmDiscoSeparado('/data', mi), false, 'disco em /var/data e DATA_DIR=/data: dados somem no deploy');
  assert.equal(pastaEmDiscoSeparado('/var/database', mi), false, 'só o prefixo do nome não conta');
  assert.equal(pastaEmDiscoSeparado('/var/data', null), null, 'sem /proc: não sabe, não avisa');
});

test('server.js com configuração errada: lista em português, sem "stack", sai com código 1', () => {
  const dataDir = path.join(pasta(), 'dados');
  const env = { PATH: process.env.PATH, RENDER: 'true', NODE_ENV: 'production', DATA_DIR: dataDir, PORT: '0' };
  const r = spawnSync(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server.js')], { env, encoding: 'utf8', timeout: 15_000 });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /a nuvem do BN ESTOQUE NÃO subiu\. Corrija estes \d+ pontos:/);
  for (const re of [/ - .*ADMIN_USUARIO/, /CONFIAR_PROXY=1 e CABECALHO_IP/, /EMAIL_USUARIO/, /URL_PUBLICA/, /COLOCAR-NO-AR\.md/]) assert.match(r.stderr, re);
  assert.doesNotMatch(r.stderr, /\n\s+at /, 'sem stack trace');
  assert.equal(fs.existsSync(dataDir), false);
});

test('ADMIN_USUARIO que o programa não aceita, senha curta, ADMIN_EMAIL/EMAIL_USUARIO incompletos: não sobe (o admin nasceria inútil)', () => {
  const erro = (extra) => { try { comEnv({ NODE_ENV: 'production' }, () => silencioso(() => criarNuvem({ dataDir: pasta(), ...ADM, ...EMAIL, ...extra }))); } catch (e) { return e.message; } assert.fail('subiu'); };
  assert.match(erro({ adminUsuario: 'dono@gmail.com' }), /ADMIN_USUARIO="dono@gmail.com" não serve/);
  assert.match(erro({ adminUsuario: 'Dono Mickael' }), /ADMIN_USUARIO=.*não serve/);
  assert.match(erro({ adminSenha: '12345' }), /ADMIN_SENHA precisa ter de 6 a 200/);
  assert.doesNotMatch(erro({ adminSenha: '12345' }), /12345/, 'a senha nunca aparece na mensagem');
  assert.match(erro({ adminEmail: 'dono' }), /ADMIN_EMAIL não é um e-mail válido/);
  assert.match(erro({ emailUsuario: 'bnestoque.sistema' }), /EMAIL_USUARIO tem de ser o endereço completo/);
  const n = comEnv({ NODE_ENV: 'production' }, () => silencioso(() => criarNuvem({ dataDir: pasta(), ...ADM, ...EMAIL, adminUsuario: 'bn.admin', adminEmail: 'dono@gmail.com' })));
  return n.fechar();
});
