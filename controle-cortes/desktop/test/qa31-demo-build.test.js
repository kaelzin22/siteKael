'use strict';
// QA 31 — versão de DEMONSTRAÇÃO para Windows (`npm run dist:demo`, electron-builder-demo.json).
// O dono quer instalar e clicar em tudo antes de a nuvem existir. A demonstração usa a mesma tela com o mock
// (renderer/mock-cc.js) e um processo principal próprio (demo/main-demo.js): sem nuvem, sem licença, sem IPC, sem
// atualização. Ela NUNCA pode ser confundida com o programa de verdade nem virar ele, e o instalador de verdade
// (`npm run dist:win`) nunca pode levar o mock nem a marca da demonstração (conferir-instalador.js recusa).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const instalador = require('../scripts/conferir-instalador');
const demo = require('../scripts/conferir-demonstracao');
const { pastaTemp } = require('./ajuda');

const DESKTOP = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8'));
const real = pkg.build;
const cfgDemo = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'electron-builder-demo.json'), 'utf8'));
const copia = (o) => JSON.parse(JSON.stringify(o));

test('instalador de verdade: sem o mock, sem a demonstração; conferência antes E depois de empacotar', () => {
  assert.ok(real.files.includes('!renderer/mock-cc.js'));
  assert.ok(!real.files.some((f) => /demo/i.test(f)), 'nada de demo/ no instalador de verdade');
  assert.equal(real.appId, 'br.com.bnestoque.app');
  assert.equal(real.extraMetadata, undefined);
  assert.equal(real.beforePack, 'scripts/conferir-instalador.js');
  assert.equal(real.afterPack, 'scripts/conferir-instalador.js');
  // O electron-builder usa a exportação com o nome do gancho, se existir (senão a padrão).
  assert.equal(typeof instalador, 'function');
  assert.equal(typeof instalador.afterPack, 'function');
  assert.deepEqual(instalador.conferirSemDemonstracao(real), []);
  assert.equal(pkg.scripts['dist:win'], 'electron-builder --win nsis', 'o instalador de verdade continua com o package.json');
  assert.match(pkg.scripts['dist:demo'], /--config electron-builder-demo\.json/);
});

test('conferir-instalador recusa a configuração da demonstração (ou o mock/demo/ enfiado no build de verdade)', () => {
  const p = instalador.conferirSemDemonstracao(cfgDemo).join('\n');
  assert.match(p, /appId/);
  assert.match(p, /DEMONSTRAÇÃO/);
  assert.match(p, /mock-cc/);
  assert.match(p, /demo\/main-demo\.js/);

  const semExclusao = copia(real);
  semExclusao.files = semExclusao.files.filter((f) => f !== '!renderer/mock-cc.js');
  assert.match(instalador.conferirSemDemonstracao(semExclusao).join('\n'), /mock-cc/);
  const comDemo = copia(real);
  comDemo.files.push('demo/**');
  assert.match(instalador.conferirSemDemonstracao(comDemo).join('\n'), /demo\/\*\*/);
  const comMarca = copia(real);
  comMarca.extraMetadata = { main: 'demo/main-demo.js' };
  assert.match(instalador.conferirSemDemonstracao(comMarca).join('\n'), /DEMONSTRAÇÃO/);
  assert.deepEqual(instalador.conferirSemDemonstracao(null).length, 1);
});

test('gancho beforePack do instalador de verdade falha com a configuração da demonstração (sem chegar na nuvem)', async () => {
  // A conferência de chave/nuvem pode faltar aqui (sem nuvem.json); o importante: o motivo "demonstração" aparece.
  await assert.rejects(instalador({ packager: { config: cfgDemo } }), (e) => /DEMONSTRAÇÃO/.test(e.message) && /Instalador NÃO gerado/.test(e.message));
});

function asarFalso(t, arquivos, pacote) {
  const pasta = pastaTemp('cc-qa31-asar-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const fonte = path.join(pasta, 'app');
  for (const [nome, texto] of Object.entries({ 'package.json': JSON.stringify(pacote), ...arquivos })) {
    fs.mkdirSync(path.dirname(path.join(fonte, nome)), { recursive: true });
    fs.writeFileSync(path.join(fonte, nome), texto);
  }
  const destino = path.join(pasta, 'resources', 'app.asar');
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  return require('@electron/asar').createPackage(fonte, destino).then(() => ({ asar: destino, appOutDir: pasta }));
}

test('afterPack do instalador de verdade: o app.asar montado não pode ter o mock nem a marca da demonstração', async (t) => {
  const bom = await asarFalso(t, { 'main.js': '', 'preload.js': '', 'renderer/index.html': '<html>', 'lib/nucleo.js': '' }, { main: 'main.js' });
  assert.deepEqual(instalador.conferirAsarSemDemonstracao(bom.asar), []);
  await instalador.afterPack({ appOutDir: bom.appOutDir }); // não lança

  const comMock = await asarFalso(t, { 'main.js': '', 'renderer/index.html': '<html>', 'renderer/mock-cc.js': '//' }, { main: 'main.js' });
  assert.match(instalador.conferirAsarSemDemonstracao(comMock.asar).join('\n'), /renderer\/mock-cc\.js/);
  await assert.rejects(instalador.afterPack({ appOutDir: comMock.appOutDir }), /Instalador NÃO gerado/);

  const comMarca = await asarFalso(t, { 'demo/demonstracao.json': '{"demonstracao":true}', 'demo/main-demo.js': '' }, { main: 'demo/main-demo.js', bnEstoqueDemonstracao: true });
  const p = instalador.conferirAsarSemDemonstracao(comMarca.asar).join('\n');
  assert.match(p, /demo\/demonstracao\.json/);
  assert.match(p, /package\.json empacotado é o da demonstração/);
});

test('configuração da demonstração: outro programa (nome, appId, atalho), sem atualização, mesmos fuses, sem o programa de verdade', () => {
  assert.equal(cfgDemo.appId, 'br.com.bnestoque.demo');
  assert.notEqual(cfgDemo.appId, real.appId);
  assert.equal(cfgDemo.productName, 'BN ESTOQUE Demonstração');
  assert.equal(cfgDemo.nsis.shortcutName, 'BN ESTOQUE Demonstração');
  assert.notEqual(cfgDemo.nsis.shortcutName, real.nsis.shortcutName);
  assert.match(cfgDemo.nsis.artifactName, /^BN-ESTOQUE-Demonstracao-Setup-\$\{version\}\.\$\{ext\}$/);
  assert.equal(cfgDemo.publish, null, 'sem publish: o electron-builder não gera app-update.yml (sem atualização)');
  assert.equal(cfgDemo.extraMetadata.main, 'demo/main-demo.js');
  assert.equal(cfgDemo.extraMetadata.bnEstoqueDemonstracao, true);
  assert.deepEqual(cfgDemo.electronFuses, real.electronFuses);
  assert.equal(cfgDemo.asar, undefined);
  assert.equal(cfgDemo.directories.output, 'dist-demo', 'saída separada do instalador de verdade (dist/)');
  for (const f of ['main.js', 'preload.js', 'lib/**']) assert.ok(!cfgDemo.files.includes(f), f);
  assert.ok(cfgDemo.files.includes('!node_modules/**'), 'sem node_modules (nada de electron-updater)');
  assert.ok(!cfgDemo.files.includes('!renderer/mock-cc.js'));
  assert.equal(cfgDemo.beforePack, 'scripts/conferir-demonstracao.js');
  assert.equal(cfgDemo.afterPack, 'scripts/conferir-demonstracao.js');
  assert.equal(typeof demo, 'function');
  assert.equal(typeof demo.afterPack, 'function');
  assert.deepEqual(demo.conferirConfigDemo(cfgDemo, real), []);
  assert.deepEqual(demo.conferirArquivosDemo(DESKTOP), [], 'demonstração sem segredo e com mock + marca');
  // A demonstração não precisa de nuvem.json nem da chave da licença.
  const p = demo.conferirConfigDemo(cfgDemo, real).concat(demo.conferirArquivosDemo(DESKTOP)).join('\n');
  assert.doesNotMatch(p, /nuvem|chave/i);
  // E recusa uma configuração "meio real".
  const ruim = copia(cfgDemo);
  ruim.appId = real.appId; ruim.publish = { provider: 'github' }; ruim.files.push('lib/**', '!renderer/mock-cc.js'); ruim.electronFuses = {};
  const q = demo.conferirConfigDemo(ruim, real).join('\n');
  for (const re of [/appId/, /publish/, /lib\/\*\*/, /mock-cc/, /fuses/]) assert.match(q, re);
});

test('afterPack da demonstração: tem o mock e a marca; nada do programa de verdade (núcleo, chave, nuvem.json, testes)', async (t) => {
  const pacote = { main: 'demo/main-demo.js', bnEstoqueDemonstracao: true };
  const base = { 'demo/main-demo.js': '', 'demo/demonstracao.json': '{"demonstracao":true}', 'renderer/index.html': '<html>', 'renderer/mock-cc.js': '//' };
  const bom = await asarFalso(t, base, pacote);
  assert.deepEqual(demo.conferirAsarDemo(bom.asar), []);
  await demo.afterPack({ appOutDir: bom.appOutDir });
  const ruim = await asarFalso(t, { ...base, 'lib/nuvem.json': '{}', 'lib/licenca-publica.pem': 'x', 'main.js': '', 'test/a.test.js': '' }, pacote);
  const p = demo.conferirAsarDemo(ruim.asar).join('\n');
  for (const re of [/lib\/nuvem\.json/, /licenca-publica\.pem/, /main\.js/, /test\/a\.test\.js/]) assert.match(p, re);
  await assert.rejects(demo.afterPack({ appOutDir: ruim.appOutDir }), /Demonstração NÃO gerada/);
  const semMock = await asarFalso(t, { 'demo/main-demo.js': '', 'demo/demonstracao.json': '{}', 'renderer/index.html': '' }, { main: 'main.js' });
  const r = demo.conferirAsarDemo(semMock.asar).join('\n');
  assert.match(r, /Falta renderer\/mock-cc\.js/);
  assert.match(r, /não é o da demonstração/);
});

test('demo/main-demo.js: sem preload/IPC/núcleo/atualização, mesma blindagem, DevTools desligadas, título DEMONSTRAÇÃO', () => {
  const src = fs.readFileSync(path.join(DESKTOP, 'demo', 'main-demo.js'), 'utf8');
  const codigo = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  for (const proibido of [/preload\s*:/, /ipcMain/, /require\(['"]\.\.\/lib\//, /electron-updater/, /autoUpdater/, /shell\.openExternal/, /exposeInMainWorld/]) {
    assert.doesNotMatch(codigo, proibido, String(proibido));
  }
  for (const exigido of [/contextIsolation: true/, /nodeIntegration: false/, /sandbox: true/, /webSecurity: true/, /devTools: false/,
    /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/, /will-attach-webview/, /will-navigate/, /setPermissionRequestHandler/,
    /onBeforeRequest/, /page-title-updated/, /requestSingleInstanceLock/, /setSpellCheckerLanguages\(\[\]\)/, /BN ESTOQUE Demonstracao/]) {
    assert.match(codigo, exigido, String(exigido));
  }
  assert.match(codigo, /const TITULO = 'BN ESTOQUE — DEMONSTRAÇÃO'/);
  assert.match(codigo, /ehDemonstracao\(\)/);
  const marca = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'demo', 'demonstracao.json'), 'utf8'));
  assert.equal(marca.demonstracao, true);
  // A tela continua com a CSP sem 'unsafe-inline' e carrega o mock antes de tudo (ele só age sem window.cc).
  const html = fs.readFileSync(path.join(DESKTOP, 'renderer', 'index.html'), 'utf8');
  assert.match(html, /Content-Security-Policy" content="default-src 'self'/);
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
  assert.match(fs.readFileSync(path.join(DESKTOP, 'renderer', 'mock-cc.js'), 'utf8'), /if \(window\.cc\) return;/);
});

test('git: a saída da demonstração e o arquivo entregue nunca vão para o GitHub', () => {
  const ignorar = fs.readFileSync(path.join(DESKTOP, '..', '.gitignore'), 'utf8').split(/\r?\n/);
  for (const p of ['dist/', 'dist-demo/', 'entregas/']) assert.ok(ignorar.includes(p), p);
});
