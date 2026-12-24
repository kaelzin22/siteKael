'use strict';
// Configuração do app desktop.
//
// URL da nuvem: variável de ambiente CC_NUVEM_URL (padrão http://localhost:3000). No app instalado só https://
// (ou http://localhost) — ver problemaUrlNuvem.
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

/**
 * No app instalado a nuvem tem de ser https:// (só o próprio computador — localhost — pode ser http).
 * Sem HTTPS a senha, os tokens e os cortes trafegam abertos: qualquer um na mesma rede (wi-fi, provedor)
 * leria tudo e poderia apagar os cortes (mandando "excluídos" na sincronização). Retorna a mensagem de
 * erro (o app recusa falar com a nuvem) ou null se o endereço serve.
 */
function problemaUrlNuvem(url, { empacotado = EMPACOTADO } = {}) {
  if (!empacotado) return null;
  let u;
  try { u = new URL(url); } catch { return 'Endereço da nuvem inválido. Fale com o suporte do BN ESTOQUE.'; }
  if (u.protocol === 'https:') return null;
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return null;
  return 'Endereço da nuvem sem HTTPS (conexão insegura). Fale com o suporte do BN ESTOQUE.';
}
if (problemaUrlNuvem(nuvemUrl)) console.warn('AVISO: CC_NUVEM_URL precisa usar https:// no app instalado; o app não vai falar com a nuvem.');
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

module.exports = { nuvemUrl, ARQUIVO_CHAVE, lerChavePublica, problemaUrlNuvem, EMPACOTADO };
