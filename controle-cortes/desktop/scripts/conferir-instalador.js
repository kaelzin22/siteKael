'use strict';
// Conferência antes de gerar o instalador (QA 22). Roda sozinha no `npm run dist:win` / `dist:dir` (gancho beforePack
// do electron-builder) e também à mão: `node scripts/conferir-instalador.js`.
// Sem ela dava para gerar um instalador que não funciona para ninguém (sem a chave pública da licença, ou sem o
// endereço da nuvem de produção — o app instalado ia procurar a nuvem em http://localhost:3000) ou, pior, com um
// segredo dentro (as telas e o código do app instalado podem ser lidos por qualquer um).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { validarEnderecoNuvem } = require('./definir-nuvem');

const DESKTOP = path.join(__dirname, '..');
// Mesmas pastas/arquivos que vão para dentro do instalador (package.json → build.files).
const EMPACOTADOS = ['main.js', 'preload.js', 'package.json', 'lib', 'renderer'];
// Texto que nunca pode ir para dentro do app (chave privada, chave do Asaas, senha de app...).
// (Montados por partes para a conferência de segredos antes de cada commit — `git grep` — não achar este arquivo.)
const PROIBIDOS = [new RegExp('PRIVATE' + ' KEY'), new RegExp('aact' + '_(?:prod|hmlg)_'), new RegExp('\\$aact' + '_[A-Za-z0-9]{24,}'), /EMAIL_SENHA_APP\s*[=:]\s*['"]?[a-z]{4}/i, /SEGREDO_TOKENS\s*[=:]\s*['"]?[0-9a-f]{16}/i];

function arquivos(pasta) {
  const st = fs.statSync(pasta);
  if (!st.isDirectory()) return [pasta];
  return fs.readdirSync(pasta).flatMap((n) => arquivos(path.join(pasta, n)));
}

/** Lista de problemas (vazia = pode gerar). `base`: pasta desktop/ (para testes). */
function conferir(base = DESKTOP) {
  const problemas = [];
  const pem = (() => { try { return fs.readFileSync(path.join(base, 'lib', 'licenca-publica.pem'), 'utf8'); } catch { return null; } })();
  if (!pem) problemas.push('Falta a chave pública da licença em desktop/lib/licenca-publica.pem (npm run copiar-chave https://<endereço da nuvem>).');
  else {
    try {
      const k = crypto.createPublicKey(pem);
      if (k.asymmetricKeyType !== 'ed25519') problemas.push('desktop/lib/licenca-publica.pem não é uma chave Ed25519.');
    } catch { problemas.push('desktop/lib/licenca-publica.pem não é uma chave pública válida.'); }
  }
  let nuvem = null;
  try { nuvem = JSON.parse(fs.readFileSync(path.join(base, 'lib', 'nuvem.json'), 'utf8').replace(/^\uFEFF/, '')); } catch { /* abaixo */ }
  if (!nuvem || typeof nuvem.url !== 'string') problemas.push('Falta o endereço da nuvem de produção em desktop/lib/nuvem.json (npm run definir-nuvem https://...).');
  else {
    try { validarEnderecoNuvem(nuvem.url); } catch (e) { problemas.push('desktop/lib/nuvem.json: ' + e.message); }
  }
  for (const item of EMPACOTADOS) {
    const alvo = path.join(base, item);
    if (!fs.existsSync(alvo)) continue;
    for (const arq of arquivos(alvo)) {
      if (/\.(png|ico|woff2?|ttf)$/i.test(arq)) continue;
      const texto = fs.readFileSync(arq, 'utf8');
      // Comentários de código (avisos do próprio projeto) não contam: só o que parece valor. Só "//" no começo da linha
      // ou depois de espaço (QA 23: antes tudo depois de "https://" era ignorado — `fetch('https://...', {token: '<chave>'})`
      // passava), e só em .js (em HTML/CSS/JSON "//" não é comentário).
      const semComentarios = /\.js$/i.test(arq) ? texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1') : texto;
      const achou = PROIBIDOS.find((re) => re.test(semComentarios));
      if (achou) problemas.push(`Possível segredo em ${path.relative(base, arq)} (${achou}). Nada secreto pode ir no instalador.`);
    }
  }
  return problemas;
}

/**
 * A chave embutida é a MESMA da nuvem do nuvem.json? (QA 24) Chave de outra nuvem (ex.: a de desenvolvimento, de
 * `npm run copiar-chave` sem endereço) gerava um instalador em que a licença de TODOS os clientes era recusada (todos
 * travados em "pagar", mesmo pagos). Precisa de internet; sem conseguir conferir, não gera (fail-closed).
 */
async function conferirNaNuvem(base = DESKTOP, { fetch = globalThis.fetch } = {}) {
  let url;
  let pem;
  try {
    url = JSON.parse(fs.readFileSync(path.join(base, 'lib', 'nuvem.json'), 'utf8').replace(/^\uFEFF/, '')).url;
    pem = fs.readFileSync(path.join(base, 'lib', 'licenca-publica.pem'), 'utf8');
  } catch { return []; } // a falta deles já aparece em conferir()
  const { baixarChave, normalizarChave } = require('./copiar-chave-publica');
  let local;
  try { local = normalizarChave(pem); } catch { return []; } // idem
  try {
    const daNuvem = await baixarChave(url, { fetch });
    if (daNuvem !== local) return [`A chave pública em desktop/lib/licenca-publica.pem NÃO é a da nuvem ${url}: rode npm run copiar-chave ${url}`];
  } catch (e) {
    return [`Não consegui conferir a chave pública com a nuvem: ${e.message}`];
  }
  return [];
}

/**
 * Atualização automática (QA 31): o `publish` do package.json (gera o app-update.yml e diz para onde o `--publish always`
 * manda o instalador) tem de ser o MESMO repositório fixo no código (lib/atualizacao.js ORIGEM), com a tag
 * bn-estoque-v<versão>, release publicado (não rascunho: o programa só vê o "latest" publicado) e sem token.
 * A versão do package.json tem de ser x.y.z (o electron-updater compara as versões).
 */
function conferirAtualizacao(base = DESKTOP) {
  const { ORIGEM, PREFIXO_TAG } = require('../lib/atualizacao');
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8').replace(/^\uFEFF/, '')); } catch { return ['package.json não encontrado ou inválido.']; }
  const problemas = [];
  if (!/^\d+\.\d+\.\d+$/.test(String(pkg.version || ''))) problemas.push(`"version" do package.json ("${pkg.version}") precisa ser no formato 2.0.1.`);
  const lista = pkg.build && pkg.build.publish;
  const pubs = Array.isArray(lista) ? lista : lista ? [lista] : [];
  const p = pubs[0];
  if (pubs.length !== 1 || !p || typeof p !== 'object') problemas.push('build.publish precisa ter exatamente um destino (o GitHub do BN ESTOQUE).');
  else {
    if (p.provider !== ORIGEM.provider || p.owner !== ORIGEM.owner || p.repo !== ORIGEM.repo) {
      problemas.push(`build.publish aponta para ${p.provider}:${p.owner}/${p.repo}; a atualização do programa usa ${ORIGEM.provider}:${ORIGEM.owner}/${ORIGEM.repo} (lib/atualizacao.js).`);
    }
    if (p.private !== false) problemas.push('build.publish precisa de "private": false (repositório público: nenhum token dentro do programa).');
    if (p.token != null) problemas.push('build.publish não pode ter "token" (iria para dentro do programa).');
    if (p.releaseType !== 'release') problemas.push('build.publish precisa de "releaseType": "release" (rascunho não chega aos clientes).');
    if (p.tagNamePrefix !== PREFIXO_TAG) problemas.push(`build.publish precisa de "tagNamePrefix": "${PREFIXO_TAG}" (a mesma tag do GitHub Actions).`);
    if (p.host != null || p.protocol != null || p.channel != null) problemas.push('build.publish não pode mudar host, protocol nem channel.');
  }
  return problemas;
}

function falharSeHouver(problemas) {
  if (!problemas.length) return;
  throw new Error('Instalador NÃO gerado:\n - ' + problemas.join('\n - '));
}

// ---------------- versão de demonstração (QA 31) ----------------
// A demonstração (`npm run dist:demo`, electron-builder-demo.json) leva o renderer/mock-cc.js (contas de exemplo, nada
// salvo) e a marca demo/demonstracao.json. O instalador de verdade NUNCA pode levar nenhum dos dois: seria um programa
// falso que parece o BN ESTOQUE e não grava nada.
const APP_ID_REAL = 'br.com.bnestoque.app';
const DEMO_MOCK = 'renderer/mock-cc.js';
const ehCaminhoDeDemo = (p) => /^demo(\/|$)/.test(p) || p === DEMO_MOCK || p === 'electron-builder-demo.json';

/** Problemas na configuração do electron-builder (`context.packager.config`) do instalador de verdade. */
function conferirSemDemonstracao(config) {
  if (!config || typeof config !== 'object') return ['Configuração do instalador não encontrada.'];
  const problemas = [];
  const extra = config.extraMetadata || {};
  const files = Array.isArray(config.files) ? config.files.map((f) => (typeof f === 'string' ? f : JSON.stringify(f))) : [];
  if (config.appId !== APP_ID_REAL) problemas.push(`appId "${config.appId}" não é o do BN ESTOQUE (${APP_ID_REAL}): isto é a configuração da demonstração? Use npm run dist:demo.`);
  if (extra.bnEstoqueDemonstracao || /demo/i.test(String(extra.main || ''))) problemas.push('A configuração é da versão de DEMONSTRAÇÃO (extraMetadata). O instalador de verdade não pode ser a demonstração.');
  if (!files.includes('!' + DEMO_MOCK)) problemas.push(`build.files precisa de "!${DEMO_MOCK}": o mock (contas de exemplo) não pode ir no instalador.`);
  const comDemo = files.filter((f) => !f.startsWith('!') && /demo/i.test(f));
  if (comDemo.length) problemas.push(`build.files inclui arquivos da demonstração (${comDemo.join(', ')}).`);
  return problemas;
}

/** Lista os arquivos dentro do app.asar gerado (caminhos com "/" e sem a barra do começo). */
function listarAsar(arquivoAsar) {
  const asar = require('@electron/asar');
  return asar.listPackage(arquivoAsar, { isPack: false }).map((p) => p.replace(/\\/g, '/').replace(/^\/+/, ''));
}

/** Pasta resources/ do app empacotado (Windows/Linux; no Mac fica dentro do .app). */
function pastaResources(context) {
  if (context.packager && typeof context.packager.getResourcesDir === 'function') return context.packager.getResourcesDir(context.appOutDir);
  return path.join(context.appOutDir, 'resources');
}

/** Problemas no app.asar já montado do instalador de verdade (mock, marca da demonstração). */
function conferirAsarSemDemonstracao(arquivoAsar) {
  const problemas = [];
  const lista = listarAsar(arquivoAsar);
  for (const p of lista) if (ehCaminhoDeDemo(p)) problemas.push(`O instalador de verdade levaria ${p} (arquivo da demonstração).`);
  try {
    const pkg = JSON.parse(require('@electron/asar').extractFile(arquivoAsar, 'package.json').toString('utf8'));
    if (pkg.bnEstoqueDemonstracao || /demo/i.test(String(pkg.main || ''))) problemas.push('O package.json empacotado é o da demonstração.');
  } catch { problemas.push('package.json não encontrado dentro do app.asar.'); }
  return problemas;
}

// Gancho beforePack do electron-builder.
module.exports = async function beforePack(context) {
  const p = conferir();
  p.push(...conferirAtualizacao());
  // Só pelo electron-builder (`context`: a configuração que vai mesmo ser usada).
  if (context && context.packager) p.push(...conferirSemDemonstracao(context.packager.config));
  falharSeHouver(p.length ? p : await conferirNaNuvem());
};
// Gancho afterPack: o app.asar montado não pode ter nada da demonstração (QA 31).
module.exports.afterPack = async function afterPack(context) {
  falharSeHouver(conferirAsarSemDemonstracao(path.join(pastaResources(context), 'app.asar')));
};
module.exports.conferir = conferir;
module.exports.conferirNaNuvem = conferirNaNuvem;
module.exports.conferirAtualizacao = conferirAtualizacao;
module.exports.conferirSemDemonstracao = conferirSemDemonstracao;
module.exports.conferirAsarSemDemonstracao = conferirAsarSemDemonstracao;
module.exports.listarAsar = listarAsar;
module.exports.pastaResources = pastaResources;
module.exports.PROIBIDOS = PROIBIDOS;

if (require.main === module) {
  (async () => {
    let p = [...conferir(), ...conferirAtualizacao()];
    if (!p.length) p = await conferirNaNuvem();
    if (p.length) { console.error('Instalador NÃO pode ser gerado:\n - ' + p.join('\n - ')); process.exit(1); }
    console.log('OK: chave pública igual à da nuvem, endereço da nuvem conferido, atualização apontando para o GitHub do BN ESTOQUE; nenhum segredo encontrado.');
  })();
}
