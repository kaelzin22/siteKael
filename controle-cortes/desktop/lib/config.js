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
const crypto = require('node:crypto');
const { gravarAtomico } = require('./store');
const { fileURLToPath } = require('node:url');

// SEGURANÇA: no app instalado (empacotado) a chave pública vem SÓ de dentro do instalador.
// Se CC_LICENCA_PUBLICA ou a pasta de desenvolvimento valessem também em produção, qualquer cliente
// poderia gerar o próprio par de chaves, assinar uma licença falsa e usar o app sem pagar.
// `app.isPackaged` só olha o NOME do executável (≠ "electron.exe"): renomear o "BN ESTOQUE.exe" instalado para
// "electron.exe" (ou abrir o app.asar com o Electron baixado da internet) fazia o app instalado, sem mudar uma linha,
// aceitar CC_LICENCA_PUBLICA — e uma licença assinada pela chave do próprio cliente. Código rodando de dentro de um
// .asar é sempre o do instalador (pelo código-fonte nunca há .asar no caminho).
function estaEmpacotado({ electron, dirname = __dirname } = {}) {
  if (/\.asar(?:[\\/]|$)/i.test(dirname)) return true;
  try {
    if (electron === undefined) electron = require('electron');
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

/**
 * O endereço (file://) é o `arquivo` da tela do app? Compara o CAMINHO, não o texto do endereço: o Chromium e o
 * pathToFileURL do Node não codificam igual alguns caracteres ("[", "]", "~"). Com o app instalado numa pasta
 * assim (ex.: "D:\Programas [BN]" ou "C:\BN~ESTOQUE") toda chamada da tela era recusada ("Origem não permitida").
 * Windows não diferencia maiúsculas (letra do disco "c:" x "C:").
 */
function ehArquivoDaTela(url, arquivo, windows = process.platform === 'win32') {
  if (typeof url !== 'string' || !/^file:/i.test(url)) return false;
  let caminho;
  try { caminho = fileURLToPath(url.split('#')[0].split('?')[0]); } catch { return false; }
  return windows ? caminho.toLowerCase() === arquivo.toLowerCase() : caminho === arquivo;
}

/**
 * Identificador deste computador (UUID criado na 1ª execução, em <userData>/aparelho.json). Só cria outro se o
 * arquivo não existe (ou está estragado). Arquivo que existe mas não pôde ser lido (preso pelo antivírus, sem
 * permissão) é erro: antes virava "outro computador" na hora — a licença deste computador deixava de valer (não
 * abria mais sem internet) e ele ocupava mais uma das vagas de computadores da conta.
 */
function idDoAparelho(pasta) {
  const arquivo = path.join(pasta, 'aparelho.json');
  let texto = null;
  try {
    texto = fs.readFileSync(arquivo, 'utf8');
  } catch (e) {
    if (!e || e.code !== 'ENOENT') throw e;
  }
  try {
    const d = texto === null ? null : JSON.parse(texto);
    if (d && typeof d.device_id === 'string' && /^[0-9a-f-]{36}$/.test(d.device_id)) return d.device_id;
  } catch { /* estragado: cria outro */ }
  const deviceId = crypto.randomUUID();
  // Atômico: queda de energia no meio não deixa o arquivo vazio (seria outro computador na próxima abertura).
  gravarAtomico(arquivo, JSON.stringify({ device_id: deviceId, criado_em: new Date().toISOString() }));
  return deviceId;
}

module.exports = { nuvemUrl, ARQUIVO_CHAVE, lerChavePublica, problemaUrlNuvem, ehArquivoDaTela, idDoAparelho, EMPACOTADO, estaEmpacotado };
