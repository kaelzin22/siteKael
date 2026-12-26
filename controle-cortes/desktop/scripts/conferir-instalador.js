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

function falharSeHouver(problemas) {
  if (!problemas.length) return;
  throw new Error('Instalador NÃO gerado:\n - ' + problemas.join('\n - '));
}

// Gancho beforePack do electron-builder.
module.exports = async function beforePack() {
  const p = conferir();
  falharSeHouver(p.length ? p : await conferirNaNuvem());
};
module.exports.conferir = conferir;
module.exports.conferirNaNuvem = conferirNaNuvem;

if (require.main === module) {
  (async () => {
    let p = conferir();
    if (!p.length) p = await conferirNaNuvem();
    if (p.length) { console.error('Instalador NÃO pode ser gerado:\n - ' + p.join('\n - ')); process.exit(1); }
    console.log('OK: chave pública igual à da nuvem, endereço da nuvem conferido; nenhum segredo encontrado.');
  })();
}
