'use strict';
// QA rodada 9: a conferência "a chamada veio da tela do app?" (main.js) comparava o TEXTO do endereço com o
// pathToFileURL do Node. O Chromium não codifica "[", "]" e "~" e o Node codifica: com o app instalado numa pasta
// como "D:\Programas [BN]" toda chamada da tela era recusada ("Origem não permitida") — app inutilizável.
// Os endereços abaixo são os que o Chromium do Electron 45 de fato informou (conferido com o app real).
const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { ehArquivoDaTela } = require('../lib/config');

test('pasta com [ ] ~ { } ^ | e acentos: o endereço do Chromium é a tela do app', () => {
  const casos = [
    ['/opt/inst [BN]~x/renderer/index.html', 'file:///opt/inst%20[BN]~x/renderer/index.html'],
    ['/opt/a {b} [c] ^d |e \'f\' ~g/renderer/index.html', "file:///opt/a%20%7Bb%7D%20[c]%20%5Ed%20%7Ce%20'f'%20~g/renderer/index.html"],
    ['/home/João Conceição/renderer/index.html', 'file:///home/Jo%C3%A3o%20Concei%C3%A7%C3%A3o/renderer/index.html'],
    ['/opt/hash #h/renderer/index.html', 'file:///opt/hash%20%23h/renderer/index.html'],
  ];
  // A causa: o texto do Node é outro (a comparação antiga recusava).
  assert.notEqual(pathToFileURL(casos[0][0], { windows: false }).href, casos[0][1]);
  for (const [arquivo, urlChromium] of casos) {
    assert.equal(ehArquivoDaTela(urlChromium, arquivo, false), true, urlChromium);
    assert.equal(ehArquivoDaTela(urlChromium + '#/estoque', arquivo, false), true);
    assert.equal(ehArquivoDaTela(pathToFileURL(arquivo, { windows: false }).href, arquivo, false), true);
  }
});

test('outros endereços continuam recusados', () => {
  const arquivo = '/opt/inst [BN]/renderer/index.html';
  for (const url of [
    'file:///opt/inst%20[BN]/renderer/outra.html',
    'file:///opt/inst%20[BN]/renderer/index.html.bak',
    'file:///opt/inst%20[BN]/renderer%2Findex.html',
    'file:///opt/inst%20[bn]/renderer/index.html', // maiúsculas contam fora do Windows
    'https://opt/inst%20[BN]/renderer/index.html',
    'http://localhost/opt/inst%20[BN]/renderer/index.html',
    'about:blank', '', null, undefined, 42,
  ]) assert.equal(ehArquivoDaTela(url, arquivo, false), false, String(url));
  // Windows não diferencia maiúsculas (letra do disco).
  const arquivoWin = 'C:\\Programas [BN]\\renderer\\index.html';
  assert.equal(ehArquivoDaTela('file:///c:/Programas%20[bn]/renderer/index.html', arquivoWin, true), true);
  assert.equal(ehArquivoDaTela('file:///C:/Programas%20[BN]/renderer/index.html#/estoque', arquivoWin, true), true);
  assert.equal(ehArquivoDaTela('file:///C:/Programas%20[BN]/renderer/outra.html', arquivoWin, true), false);
  assert.equal(ehArquivoDaTela('file:///D:/Programas%20[BN]/renderer/index.html', arquivoWin, true), false);
});

// ---- identificador do computador (aparelho.json) ----
const fs = require('node:fs');
const path = require('node:path');
const { idDoAparelho } = require('../lib/config');
const { pastaTemp } = require('./ajuda');

test('aparelho.json: criado uma vez; estragado vira outro; preso (antivírus) NÃO troca o computador', (t) => {
  const pasta = pastaTemp('cc-aparelho-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const arquivo = path.join(pasta, 'aparelho.json');
  const id = idDoAparelho(pasta);
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(idDoAparelho(pasta), id);
  assert.deepEqual(fs.readdirSync(pasta), ['aparelho.json']); // sem .tmp esquecido

  // Arquivo existe mas está preso: erro (o programa avisa), e o arquivo continua o mesmo.
  const lerOriginal = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (f, ...r) => {
    if (f === arquivo) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return lerOriginal(f, ...r);
  });
  assert.throws(() => idDoAparelho(pasta), (e) => e.code === 'EBUSY');
  t.mock.restoreAll();
  assert.equal(idDoAparelho(pasta), id);

  // Estragado (ex.: vazio depois de queda de energia): só então cria outro.
  fs.writeFileSync(arquivo, '');
  const novo = idDoAparelho(pasta);
  assert.notEqual(novo, id);
  assert.equal(idDoAparelho(pasta), novo);
});
