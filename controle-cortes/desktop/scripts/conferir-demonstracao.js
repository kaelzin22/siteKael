'use strict';
// Conferência da VERSÃO DE DEMONSTRAÇÃO (QA 31): `npm run dist:demo` (electron-builder-demo.json).
// beforePack: a configuração é mesmo a da demonstração (nome, appId, atalho, sem atualização, mesmos fuses do
// instalador de verdade) e nenhum segredo nos arquivos que vão junto. A demonstração não precisa de lib/nuvem.json nem
// da chave da licença (não fala com a nuvem). afterPack: o app.asar montado tem o mock e a marca, e NADA do programa de
// verdade (núcleo, nuvem.json, chave, testes, scripts, node_modules).
const fs = require('node:fs');
const path = require('node:path');
const { PROIBIDOS, listarAsar, pastaResources } = require('./conferir-instalador');

const DESKTOP = path.join(__dirname, '..');
const APP_ID_DEMO = 'br.com.bnestoque.demo';
const MAIN_DEMO = 'demo/main-demo.js';
const MARCA = 'demo/demonstracao.json';
const MOCK = 'renderer/mock-cc.js';
// O que vai dentro da demonstração (electron-builder-demo.json → files).
const EMPACOTADOS = ['demo', 'renderer', 'package.json'];

function arquivos(pasta) {
  if (!fs.statSync(pasta).isDirectory()) return [pasta];
  return fs.readdirSync(pasta).flatMap((n) => arquivos(path.join(pasta, n)));
}

/** Problemas na configuração do electron-builder da demonstração. `pkgBuild`: build do package.json (fuses de referência). */
function conferirConfigDemo(config, pkgBuild) {
  const problemas = [];
  if (!config || typeof config !== 'object') return ['Configuração da demonstração não encontrada.'];
  const extra = config.extraMetadata || {};
  const files = Array.isArray(config.files) ? config.files : [];
  if (config.appId !== APP_ID_DEMO) problemas.push(`appId da demonstração tem de ser ${APP_ID_DEMO} (outro programa no Windows, nunca o BN ESTOQUE de verdade).`);
  if (!/Demonstra/.test(String(config.productName)) || !/Demonstra/.test(String(extra.productName))) problemas.push('O nome da demonstração tem de ter "Demonstração".');
  if (extra.main !== MAIN_DEMO || extra.bnEstoqueDemonstracao !== true) problemas.push(`extraMetadata precisa de main "${MAIN_DEMO}" e bnEstoqueDemonstracao: true.`);
  if (config.publish !== null) problemas.push('A demonstração não se atualiza: "publish" tem de ser null.');
  const atalho = config.nsis && config.nsis.shortcutName;
  if (!/Demonstra/.test(String(atalho))) problemas.push('O atalho da demonstração tem de ter "Demonstração" no nome.');
  if (files.includes('!' + MOCK)) problemas.push('A demonstração precisa do renderer/mock-cc.js.');
  for (const proibido of ['main.js', 'preload.js', 'lib/**']) if (files.includes(proibido)) problemas.push(`A demonstração não pode levar ${proibido} (programa de verdade).`);
  if (pkgBuild && JSON.stringify(config.electronFuses) !== JSON.stringify(pkgBuild.electronFuses)) problemas.push('Os fuses da demonstração têm de ser os mesmos do instalador de verdade.');
  return problemas;
}

/** Problemas nos arquivos que vão na demonstração (marca, mock, segredos). */
function conferirArquivosDemo(base = DESKTOP) {
  const problemas = [];
  for (const f of [MAIN_DEMO, MARCA, MOCK]) if (!fs.existsSync(path.join(base, f))) problemas.push(`Falta ${f}.`);
  try {
    if (JSON.parse(fs.readFileSync(path.join(base, MARCA), 'utf8')).demonstracao !== true) problemas.push(`${MARCA} sem "demonstracao": true.`);
  } catch { /* falta: acima */ }
  for (const item of EMPACOTADOS) {
    const alvo = path.join(base, item);
    if (!fs.existsSync(alvo)) continue;
    for (const arq of arquivos(alvo)) {
      if (/\.(png|ico|woff2?|ttf)$/i.test(arq)) continue;
      const texto = fs.readFileSync(arq, 'utf8');
      const semComentarios = /\.js$/i.test(arq) ? texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1') : texto;
      const achou = PROIBIDOS.find((re) => re.test(semComentarios));
      if (achou) problemas.push(`Possível segredo em ${path.relative(base, arq)} (${achou}).`);
    }
  }
  return problemas;
}

/** Problemas no app.asar montado da demonstração. */
function conferirAsarDemo(arquivoAsar) {
  const problemas = [];
  const lista = listarAsar(arquivoAsar);
  for (const f of [MAIN_DEMO, MARCA, MOCK, 'renderer/index.html', 'package.json']) if (!lista.includes(f)) problemas.push(`Falta ${f} dentro da demonstração.`);
  for (const p of lista) {
    if (/^(lib|test|scripts|node_modules|dados|dist)(\/|$)/.test(p) || ['main.js', 'preload.js'].includes(p)) problemas.push(`A demonstração não pode levar ${p}.`);
    if (/\.(pem|key|env)$|nuvem\.json$/i.test(p)) problemas.push(`A demonstração não pode levar ${p} (chave/endereço da nuvem).`);
  }
  try {
    const pkg = JSON.parse(require('@electron/asar').extractFile(arquivoAsar, 'package.json').toString('utf8'));
    if (pkg.main !== MAIN_DEMO || pkg.bnEstoqueDemonstracao !== true) problemas.push('O package.json empacotado não é o da demonstração.');
  } catch { problemas.push('package.json não encontrado dentro do app.asar.'); }
  return problemas;
}

function falharSeHouver(problemas) {
  if (!problemas.length) return;
  throw new Error('Demonstração NÃO gerada:\n - ' + problemas.join('\n - '));
}

const lerBuildReal = () => JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8')).build;

// Gancho beforePack do electron-builder (electron-builder-demo.json).
module.exports = async function beforePack(context) {
  falharSeHouver([...conferirConfigDemo(context && context.packager && context.packager.config, lerBuildReal()), ...conferirArquivosDemo()]);
};
// Gancho afterPack.
module.exports.afterPack = async function afterPack(context) {
  falharSeHouver(conferirAsarDemo(path.join(pastaResources(context), 'app.asar')));
};
module.exports.conferirConfigDemo = conferirConfigDemo;
module.exports.conferirArquivosDemo = conferirArquivosDemo;
module.exports.conferirAsarDemo = conferirAsarDemo;
