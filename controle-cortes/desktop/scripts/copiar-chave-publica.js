'use strict';
// Copia a chave PÚBLICA da licença da nuvem para desktop/lib/licenca-publica.pem (embutida no app).
// Uso: npm run copiar-chave [caminho/do/licenca-publica.pem]
// Padrão: ../nuvem/dados/licenca-publica.pem (gerada na 1ª execução da nuvem).
// Em produção, com LICENCA_CHAVE_PRIVADA definida, gere a pública com:
//   node -e "const c=require('crypto');console.log(c.createPublicKey(process.env.LICENCA_CHAVE_PRIVADA.replace(/\\\\n/g,'\\n')).export({type:'spki',format:'pem'}))"
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const origem = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', 'nuvem', 'dados', 'licenca-publica.pem'));
const destino = path.join(__dirname, '..', 'lib', 'licenca-publica.pem');
const pem = fs.readFileSync(origem, 'utf8');
const chave = crypto.createPublicKey(pem);
if (chave.asymmetricKeyType !== 'ed25519') throw new Error('A chave precisa ser Ed25519.');
fs.writeFileSync(destino, chave.export({ type: 'spki', format: 'pem' }));
console.log(`Chave pública copiada de ${origem} para ${destino}`);
