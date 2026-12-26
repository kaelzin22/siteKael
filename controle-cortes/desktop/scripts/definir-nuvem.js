'use strict';
// Grava o endereço da nuvem de PRODUÇÃO dentro do app (desktop/lib/nuvem.json), antes de gerar o instalador.
// Uso: npm run definir-nuvem https://<endereço da nuvem>
// O app instalado usa SÓ este endereço (a variável CC_NUVEM_URL vale só rodando pelo código-fonte).
// O endereço não é segredo (é o mesmo do URL_PUBLICA da nuvem).
const fs = require('node:fs');
const path = require('node:path');

const DESTINO = path.join(__dirname, '..', 'lib', 'nuvem.json');

/** Endereço normalizado ou lança Error com a explicação. */
function validarEnderecoNuvem(texto) {
  let u;
  try { u = new URL(String(texto || '').trim()); } catch { throw new Error('Endereço inválido. Exemplo: https://bn-estoque.onrender.com'); }
  if (u.protocol !== 'https:') throw new Error('O endereço da nuvem precisa começar com https://');
  if (u.username || u.password) throw new Error('O endereço não pode ter usuário ou senha.');
  if (u.search || u.hash) throw new Error('O endereço não pode ter "?" nem "#".');
  if (['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) throw new Error('O instalador não pode apontar para este computador (localhost).');
  let p = u.pathname;
  while (p.endsWith('/')) p = p.slice(0, -1);
  return u.origin + p;
}

if (require.main === module) {
  try {
    const url = validarEnderecoNuvem(process.argv[2]);
    fs.writeFileSync(DESTINO, JSON.stringify({ url }, null, 2) + '\n');
    console.log(`Endereço da nuvem gravado em ${DESTINO}: ${url}`);
  } catch (e) {
    console.error('ERRO:', e.message);
    process.exit(1);
  }
}

module.exports = { validarEnderecoNuvem, DESTINO };
