'use strict';
// Configuração do app desktop.
//
// URL da nuvem: rodando pelo código-fonte, variável de ambiente CC_NUVEM_URL (padrão http://localhost:3000). No app
// INSTALADO (QA 22) vale SÓ o endereço embutido em desktop/lib/nuvem.json (`npm run definir-nuvem https://...` antes de
// gerar o instalador); CC_NUVEM_URL é ignorada. Só https:// (ou http://localhost) — ver problemaUrlNuvem.
//
// Chave PÚBLICA da licença (Ed25519). Ordem de busca:
//   1. arquivo apontado por CC_LICENCA_PUBLICA (caminho de um .pem)
//   2. desktop/lib/licenca-publica.pem  ← em produção, copie para cá a chave da nuvem e gere o instalador
//   3. ../nuvem/dados/licenca-publica.pem (só em desenvolvimento, nuvem rodando na mesma pasta)
// Para o instalador: `npm run copiar-chave https://<nuvem>` (baixa da nuvem de produção); sem nada, lê a de desenvolvimento.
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

const ARQUIVO_NUVEM = path.join(__dirname, 'nuvem.json');
const semBarraNoFim = (s) => { let t = String(s).trim(); while (t.endsWith('/')) t = t.slice(0, -1); return t; };

/** Endereço da nuvem embutido no instalador ({"url": "https://..."}); '' se não há (ou está estragado). */
function lerNuvemEmbutida(arquivo = ARQUIVO_NUVEM) {
  try {
    // Sem o BOM que o Bloco de Notas do Windows pode pôr no início (JSON.parse recusaria).
    const d = JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, ''));
    return d && typeof d.url === 'string' ? semBarraNoFim(d.url) : '';
  } catch {
    return '';
  }
}

/**
 * SEGURANÇA (QA 22): no app instalado o endereço vem SÓ de dentro do instalador. Antes o app instalado obedecia
 * CC_NUVEM_URL (uma variável de ambiente qualquer o mandava para outra "nuvem", com a senha junto) e, sem ela, ia para
 * http://localhost:3000 — o instalador gerado nunca falava com a nuvem de produção.
 */
function escolherNuvemUrl({ empacotado = EMPACOTADO, env = process.env, arquivo = ARQUIVO_NUVEM } = {}) {
  if (empacotado) return lerNuvemEmbutida(arquivo);
  return semBarraNoFim(env.CC_NUVEM_URL || 'http://localhost:3000');
}

/**
 * Variáveis de ambiente que desligam a conferência do certificado HTTPS (QA 22). NODE_TLS_REJECT_UNAUTHORIZED=0 —
 * às vezes posta "no Windows inteiro" para outro programa funcionar atrás de um proxy — fazia o app instalado aceitar
 * qualquer certificado: num wi-fi público alguém no meio leria a senha e os tokens. No app instalado ela é apagada
 * antes de qualquer conexão (o Node a lê a cada conexão).
 */
function protegerAmbiente({ empacotado = EMPACOTADO, env = process.env } = {}) {
  if (!empacotado) return;
  delete env.NODE_TLS_REJECT_UNAUTHORIZED;
}
protegerAmbiente();

const nuvemUrl = escolherNuvemUrl();

/**
 * No app instalado a nuvem tem de ser https:// (só o próprio computador — localhost — pode ser http).
 * Sem HTTPS a senha, os tokens e os cortes trafegam abertos: qualquer um na mesma rede (wi-fi, provedor)
 * leria tudo e poderia apagar os cortes (mandando "excluídos" na sincronização). Retorna a mensagem de
 * erro (o app recusa falar com a nuvem) ou null se o endereço serve.
 */
function problemaUrlNuvem(url, { empacotado = EMPACOTADO } = {}) {
  if (!empacotado) return null;
  if (!url) return 'Este programa foi instalado sem o endereço da nuvem. Fale com o suporte do BN ESTOQUE.';
  let u;
  try { u = new URL(url); } catch { return 'Endereço da nuvem inválido. Fale com o suporte do BN ESTOQUE.'; }
  if (u.protocol === 'https:') return null;
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return null;
  return 'Endereço da nuvem sem HTTPS (conexão insegura). Fale com o suporte do BN ESTOQUE.';
}
if (problemaUrlNuvem(nuvemUrl)) console.warn('AVISO: o app instalado precisa do endereço https:// da nuvem em lib/nuvem.json (npm run definir-nuvem); o app não vai falar com a nuvem.');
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
  // { windows }: o endereço é lido como no Windows (C:\...) ou não, conforme o parâmetro — e não conforme o computador que
  // roda os testes (QA 31: os testes rodam também no Windows, pelo GitHub).
  try { caminho = fileURLToPath(url.split('#')[0].split('?')[0], { windows }); } catch { return false; }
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

module.exports = { nuvemUrl, ARQUIVO_NUVEM, lerNuvemEmbutida, escolherNuvemUrl, protegerAmbiente, ARQUIVO_CHAVE, lerChavePublica, problemaUrlNuvem, ehArquivoDaTela, idDoAparelho, EMPACOTADO, estaEmpacotado };
