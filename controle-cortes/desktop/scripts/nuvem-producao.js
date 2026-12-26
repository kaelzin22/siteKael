'use strict';
// Lê o endereço da nuvem de PRODUÇÃO de desktop/nuvem-producao.txt (QA 31). Usado pelo GitHub Actions para gerar o
// instalador (`.github/workflows/bn-estoque.yml`): `node scripts/nuvem-producao.js` escreve o endereço ou sai com erro.
// O arquivo não é segredo (é o mesmo endereço do URL_PUBLICA da nuvem); linhas começando com # são comentários.
const fs = require('node:fs');
const path = require('node:path');
const { validarEnderecoNuvem } = require('./definir-nuvem');

const ARQUIVO = path.join(__dirname, '..', 'nuvem-producao.txt');

/** Endereço https:// normalizado, ou lança Error com a explicação (arquivo vazio, exemplo não trocado, http...). */
function lerNuvemProducao(arquivo = ARQUIVO) {
  let texto;
  try { texto = fs.readFileSync(arquivo, 'utf8'); } catch { throw new Error(`Não achei ${path.basename(arquivo)}. Crie o arquivo com o endereço da nuvem (ex.: https://bn-estoque.onrender.com).`); }
  const linhas = texto.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!linhas.length) throw new Error(`${path.basename(arquivo)} está vazio: coloque nele o endereço https:// da nuvem de produção (o mesmo do URL_PUBLICA na Render) antes de gerar o instalador.`);
  if (linhas.length > 1) throw new Error(`${path.basename(arquivo)} tem mais de um endereço: deixe só um (o da nuvem de produção).`);
  return validarEnderecoNuvem(linhas[0]);
}

if (require.main === module) {
  try {
    process.stdout.write(lerNuvemProducao(process.argv[2] ? path.resolve(process.argv[2]) : ARQUIVO) + '\n');
  } catch (e) {
    console.error('ERRO: ' + e.message);
    process.exit(1);
  }
}

module.exports = { lerNuvemProducao, ARQUIVO };
