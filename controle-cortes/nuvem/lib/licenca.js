'use strict';
// Licenças offline assinadas com Ed25519. A chave PRIVADA fica só na nuvem;
// o app desktop tem apenas a chave PÚBLICA embutida (ver desktop/lib/licenca.js).
// Formato do token: base64url(JSON payload) + '.' + base64url(assinatura Ed25519 sobre a 1ª parte).

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const VERSAO = 1;

function lerPemEnv(txt) {
  // Permite colocar o PEM numa variável de ambiente de uma linha só (com "\n" literais).
  return String(txt).replace(/\\n/g, '\n').trim() + '\n';
}

function garantirEd25519(chave, tipo) {
  if (chave.asymmetricKeyType !== 'ed25519') {
    throw new Error(`A chave ${tipo} da licença precisa ser Ed25519.`);
  }
  return chave;
}

/**
 * Carrega o par de chaves da licença.
 * - Produção: env LICENCA_CHAVE_PRIVADA (PEM PKCS#8).
 * - Desenvolvimento: lê/gera dataDir/licenca-privada.pem (0600) e licenca-publica.pem.
 * Retorna { chavePrivada: KeyObject, chavePublicaPem: string }.
 */
function carregarChaves(dataDir) {
  const env = process.env.LICENCA_CHAVE_PRIVADA;
  if (env && env.trim()) {
    const chavePrivada = garantirEd25519(crypto.createPrivateKey(lerPemEnv(env)), 'privada');
    const chavePublicaPem = crypto.createPublicKey(chavePrivada).export({ type: 'spki', format: 'pem' });
    return { chavePrivada, chavePublicaPem };
  }

  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const arqPriv = path.join(dataDir, 'licenca-privada.pem');
  const arqPub = path.join(dataDir, 'licenca-publica.pem');

  let pemPriv;
  try {
    pemPriv = fs.readFileSync(arqPriv, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    pemPriv = privateKey.export({ type: 'pkcs8', format: 'pem' });
    try {
      fs.writeFileSync(arqPriv, pemPriv, { mode: 0o600, flag: 'wx' });
    } catch (e2) {
      if (e2.code !== 'EEXIST') throw e2;
      pemPriv = fs.readFileSync(arqPriv, 'utf8'); // outro processo criou antes
    }
  }
  const chavePrivada = garantirEd25519(crypto.createPrivateKey(pemPriv), 'privada');
  const chavePublicaPem = crypto.createPublicKey(chavePrivada).export({ type: 'spki', format: 'pem' });
  // A pública é sempre derivada da privada; o arquivo é só para copiar para o app desktop.
  let pubAtual = null;
  try { pubAtual = fs.readFileSync(arqPub, 'utf8'); } catch { /* não existe */ }
  if (pubAtual !== chavePublicaPem) fs.writeFileSync(arqPub, chavePublicaPem, { mode: 0o644 });
  return { chavePrivada, chavePublicaPem };
}

/**
 * Assina uma licença. payload: {conta_id, perfil_id, device_id, status, valido_ate, emitido_em, teste?, estornado?}.
 * Acrescenta `v: 1`. Datas aceitas como Date ou string ISO.
 */
function emitirLicenca(payload, chavePrivada) {
  if (!payload || typeof payload !== 'object') throw new TypeError('Payload da licença inválido.');
  const obrig = ['conta_id', 'device_id', 'status', 'valido_ate'];
  for (const c of obrig) {
    if (payload[c] == null || payload[c] === '') throw new TypeError(`Licença sem o campo ${c}.`);
  }
  const iso = (d) => (d instanceof Date ? d.toISOString() : String(d));
  const corpo = {
    v: VERSAO,
    conta_id: payload.conta_id,
    perfil_id: payload.perfil_id ?? null,
    device_id: String(payload.device_id),
    status: String(payload.status),
    valido_ate: iso(payload.valido_ate),
    emitido_em: iso(payload.emitido_em ?? new Date()),
    // Só quando o acesso vem (ou veio) do teste grátis: o app mostra "Seu teste grátis acabou" sem internet.
    ...(payload.teste === true ? { teste: true } : {}),
    // Travada por estorno/contestação (QA 24): o app mostra a mensagem do estorno sem internet.
    ...(payload.estornado === true ? { estornado: true } : {}),
  };
  if (Number.isNaN(Date.parse(corpo.valido_ate)) || Number.isNaN(Date.parse(corpo.emitido_em))) {
    throw new TypeError('Datas da licença inválidas.');
  }
  const parte1 = Buffer.from(JSON.stringify(corpo), 'utf8').toString('base64url');
  const chave = chavePrivada instanceof crypto.KeyObject ? chavePrivada : crypto.createPrivateKey(chavePrivada);
  const assinatura = crypto.sign(null, Buffer.from(parte1, 'utf8'), chave);
  return parte1 + '.' + assinatura.toString('base64url');
}

/**
 * Verifica só a assinatura e o formato (não confere validade de data — quem chama decide).
 * Retorna o payload ou null.
 */
function verificarLicenca(token, chavePublicaPem) {
  try {
    if (typeof token !== 'string' || token.length > 4096) return null;
    const partes = token.split('.');
    if (partes.length !== 2) return null;
    const [parte1, parte2] = partes;
    if (!/^[A-Za-z0-9_-]+$/.test(parte1) || !/^[A-Za-z0-9_-]+$/.test(parte2)) return null;
    const assinatura = Buffer.from(parte2, 'base64url');
    if (assinatura.length !== 64) return null;
    const chave = chavePublicaPem instanceof crypto.KeyObject ? chavePublicaPem : crypto.createPublicKey(chavePublicaPem);
    if (chave.asymmetricKeyType !== 'ed25519') return null;
    if (!crypto.verify(null, Buffer.from(parte1, 'utf8'), chave, assinatura)) return null;
    const payload = JSON.parse(Buffer.from(parte1, 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    if (payload.v !== VERSAO) return null;
    return payload;
  } catch {
    return null;
  }
}

module.exports = { carregarChaves, emitirLicenca, verificarLicenca, VERSAO };
