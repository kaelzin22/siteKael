'use strict';
// QA 15 — segurança do app desktop como superfície de ataque (Electron, arquivos, licença local).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('../lib/config');
const { criarNucleo } = require('../lib/nucleo');

test('exe renomeado para electron.exe (ou app.asar aberto com o Electron baixado) continua sendo o app instalado', () => {
  // app.isPackaged só olha o nome do executável: renomeado, ele diz false.
  const renomeado = { app: { isPackaged: false } };
  const noAsarWin = 'C:\\Program Files\\BN ESTOQUE\\resources\\app.asar\\lib';
  const noAsarMac = '/Applications/BN ESTOQUE.app/Contents/Resources/app.asar/lib';
  assert.equal(config.estaEmpacotado({ electron: renomeado, dirname: noAsarWin }), true);
  assert.equal(config.estaEmpacotado({ electron: renomeado, dirname: noAsarMac }), true);
  // Pelo código-fonte (desenvolvimento) continua valendo a chave de desenvolvimento / CC_LICENCA_PUBLICA.
  assert.equal(config.estaEmpacotado({ electron: renomeado, dirname: path.join(__dirname, '..', 'lib') }), false);
  assert.equal(config.estaEmpacotado({ electron: { app: { isPackaged: true } }, dirname: '/src/desktop/lib' }), true);
  // Pasta com ".asar" só no meio do nome não engana.
  assert.equal(config.estaEmpacotado({ electron: renomeado, dirname: '/home/x/meu.asarquivo/lib' }), false);

  // E com isso a chave pública do cliente (CC_LICENCA_PUBLICA) é ignorada.
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa15-'));
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  const falsa = path.join(pasta, 'falsa.pem');
  fs.writeFileSync(falsa, publicKey.export({ type: 'spki', format: 'pem' }));
  const antes = process.env.CC_LICENCA_PUBLICA;
  process.env.CC_LICENCA_PUBLICA = falsa;
  try {
    const pem = config.lerChavePublica({ empacotado: config.estaEmpacotado({ electron: renomeado, dirname: noAsarWin }) });
    assert.notEqual(pem, fs.readFileSync(falsa, 'utf8'));
  } finally {
    if (antes === undefined) delete process.env.CC_LICENCA_PUBLICA; else process.env.CC_LICENCA_PUBLICA = antes;
  }
});

test('CSP da tela: sem plugins, sem frames, sem <base> e sem envio de formulário', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const dir = Object.fromEntries(csp.split(';').map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));
  assert.equal(dir['default-src'], "'self'");
  assert.equal(dir['script-src'], "'self'");
  assert.equal(dir['object-src'], "'none'");
  assert.equal(dir['frame-src'], "'none'");
  assert.equal(dir['base-uri'], "'none'"); // default-src não cobre base-uri nem form-action
  assert.equal(dir['form-action'], "'none'");
  assert.ok(!/unsafe-(inline|eval)|https?:|\*/.test(csp), csp);
});

test('IPC: o main aceita exatamente as funções do preload (nada escondido, nada interno)', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa15-'));
  const nucleo = criarNucleo({ pastaDados: pasta, pastaDocumentos: pasta, api: { chamar: async () => ({}) }, chavePublicaPem: null, deviceId: crypto.randomUUID() });
  // Mesma regra do main.js.
  const doMain = ['abrirExterno', 'atualizacao.estado', 'atualizacao.instalar']; // as duas da atualização (QA 31) vêm do main.js
  for (const [k, v] of Object.entries(nucleo)) {
    if (k.startsWith('_') || k === 'encerrar') continue;
    if (typeof v === 'function') doMain.push(k);
    else if (v && typeof v === 'object') for (const [s, f] of Object.entries(v)) if (typeof f === 'function') doMain.push(`${k}.${s}`);
  }
  const src = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  const doPreload = [.../const FUNCOES = \[([\s\S]*?)\];/.exec(src)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...doMain].sort(), [...doPreload].sort());
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /startsWith\('_'\) \|\| chave === 'encerrar'/);
  assert.match(main, /FUNCOES\.set\('atualizacao\.estado'/);
  assert.match(main, /FUNCOES\.set\('atualizacao\.instalar'/);
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
  assert.match(main, /will-attach-webview/);
  assert.match(main, /setPermissionRequestHandler\(\(_wc, _perm, responder\) => responder\(false\)\)/);
});
