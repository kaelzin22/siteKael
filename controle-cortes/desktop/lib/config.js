'use strict';
// Configuração do app desktop.
//
// URL da nuvem: variável de ambiente CC_NUVEM_URL (padrão http://localhost:3000).
//
// Chave PÚBLICA da licença (Ed25519). Ordem de busca:
//   1. arquivo apontado por CC_LICENCA_PUBLICA (caminho de um .pem)
//   2. desktop/lib/licenca-publica.pem  ← em produção, copie para cá a chave da nuvem e gere o instalador
//   3. ../nuvem/dados/licenca-publica.pem (só em desenvolvimento, nuvem rodando na mesma pasta)
// Para copiar: `npm run copiar-chave` (lê ../nuvem/dados/licenca-publica.pem ou o caminho passado).
// A chave pública não é segredo; a PRIVADA nunca sai da nuvem.

const fs = require('node:fs');
const path = require('node:path');

// SEGURANÇA: no app instalado (empacotado) a chave pública vem SÓ de dentro do instalador.
// Se CC_LICENCA_PUBLICA ou a pasta de desenvolvimento valessem também em produção, qualquer cliente
// poderia gerar o próprio par de chaves, assinar uma licença falsa e usar o app sem pagar.
function estaEmpacotado() {
  try {
    const electron = require('electron');
    return !!(electron && typeof electron === 'object' && electron.app && electron.app.isPackaged);
  } catch {
    return false;
  }
}
const EMPACOTADO = estaEmpacotado();

const nuvemUrl = (process.env.CC_NUVEM_URL || 'http://localhost:3000').replace(/\/+$/, '');
if (EMPACOTADO && !/^https:\/\//i.test(nuvemUrl)) {
  // Sem HTTPS a senha e os tokens trafegam abertos na rede.
  console.warn('AVISO: CC_NUVEM_URL deveria usar https:// no app instalado.');
}
const ARQUIVO_CHAVE = path.join(__dirname, 'licenca-publica.pem');
const CHAVE_DEV = path.join(__dirname, '..', '..', 'nuvem', 'dados', 'licenca-publica.pem');

function lerChavePublica({ empacotado = EMPACOTADO } = {}) {
  const candidatos = empacotado ? [ARQUIVO_CHAVE] : [process.env.CC_LICENCA_PUBLICA, ARQUIVO_CHAVE, CHAVE_DEV].filter(Boolean);
  for (const arquivo of candidatos) {
    try {
      const pem = fs.readFileSync(arquivo, 'utf8');
      if (pem.includes('BEGIN PUBLIC KEY')) return pem;
    } catch { /* tenta o próximo */ }
  }
  return null;
}

module.exports = { nuvemUrl, ARQUIVO_CHAVE, lerChavePublica, EMPACOTADO };
