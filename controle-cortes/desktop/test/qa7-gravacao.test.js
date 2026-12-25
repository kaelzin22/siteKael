'use strict';
// QA rodada 6: gravação atômica que falha (disco cheio, arquivo preso pelo antivírus/OneDrive no Windows)
// não pode deixar o arquivo temporário para trás — o backup tenta de novo a cada alteração e cada .tmp
// esquecido ocupa o tamanho do backup inteiro (MBs numa conta grande), piorando o disco cheio.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { gravarAtomico } = require('../lib/store');
const { pastaTemp } = require('./ajuda');

test('gravarAtomico que falha ao renomear ou escrever apaga o temporário e mantém o arquivo antigo', (t) => {
  const pasta = pastaTemp('cc-grav-');
  const arquivo = path.join(pasta, 'backup.json');
  gravarAtomico(arquivo, 'antigo');
  const ren = t.mock.method(fs, 'renameSync', () => { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; });
  assert.throws(() => gravarAtomico(arquivo, 'novo'), /EPERM/);
  ren.mock.restore();
  const esc = t.mock.method(fs, 'writeSync', () => { const e = new Error('ENOSPC'); e.code = 'ENOSPC'; throw e; });
  assert.throws(() => gravarAtomico(arquivo, 'novo'), /ENOSPC/);
  esc.mock.restore();
  assert.deepEqual(fs.readdirSync(pasta), ['backup.json'], 'nenhum .tmp sobrando');
  assert.equal(fs.readFileSync(arquivo, 'utf8'), 'antigo');
});
