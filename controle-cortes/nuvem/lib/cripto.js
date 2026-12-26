'use strict';
// Criptografia da nuvem: senhas (scrypt), access tokens (HMAC-SHA256) e tokens opacos.
// Só usa node:crypto. Dono: agente de segurança (ver SEGURANCA.md).

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// ---------------------------------------------------------------- base64url
function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function deB64url(txt) {
  if (typeof txt !== 'string' || !/^[A-Za-z0-9_-]*$/.test(txt)) return null;
  return Buffer.from(txt, 'base64url');
}

// ---------------------------------------------------------------- comparação
/**
 * Compara duas strings (ou Buffers) em tempo constante. Tamanhos diferentes
 * retornam false sem lançar e sem vazar onde está a diferença.
 */
function iguaisTempoConstante(a, b) {
  if (a == null || b == null) return false;
  const ba = Buffer.isBuffer(a) ? a : Buffer.from(String(a), 'utf8');
  const bb = Buffer.isBuffer(b) ? b : Buffer.from(String(b), 'utf8');
  // Compara os digests SHA-256: mesmo tamanho sempre, então timingSafeEqual não lança
  // e o tempo não depende do tamanho/conteúdo das entradas.
  const ha = crypto.createHash('sha256').update(ba).digest();
  const hb = crypto.createHash('sha256').update(bb).digest();
  return crypto.timingSafeEqual(ha, hb) && ba.length === bb.length;
}

// ---------------------------------------------------------------- senhas
// scrypt N=2^15, r=8, p=1  → ~32 MiB de memória e ~50–100 ms por senha.
const SCRYPT_N = 1 << 15;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_TAM = 32;
const SALT_TAM = 16;
const SENHA_MAX = 1024; // evita gastar CPU com "senhas" gigantes

function maxmem(N, r, p) {
  // scrypt usa ~128*N*r*p bytes; damos folga.
  return 128 * N * r * (p + 1) + 16 * 1024 * 1024;
}

/** Gera hash versionado: `scrypt$N$r$p$saltB64url$hashB64url`. */
function hashSenha(senha) {
  if (typeof senha !== 'string' || senha.length === 0) {
    throw new TypeError('Senha inválida.');
  }
  if (senha.length > SENHA_MAX) throw new TypeError('Senha muito longa.');
  const salt = crypto.randomBytes(SALT_TAM);
  const hash = crypto.scryptSync(senha.normalize('NFC'), salt, SCRYPT_TAM, {
    N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: maxmem(SCRYPT_N, SCRYPT_R, SCRYPT_P),
  });
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, b64url(salt), b64url(hash)].join('$');
}

/**
 * Confere a senha contra um hash gerado por hashSenha. Nunca lança:
 * qualquer entrada malformada retorna false.
 */
function conferirSenha(senha, hashGuardado) {
  try {
    if (typeof senha !== 'string' || typeof hashGuardado !== 'string') return false;
    if (senha.length === 0 || senha.length > SENHA_MAX) return false;
    const partes = hashGuardado.split('$');
    if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
    const [, nTxt, rTxt, pTxt, saltTxt, hashTxt] = partes;
    if (!/^\d{1,8}$/.test(nTxt) || !/^\d{1,3}$/.test(rTxt) || !/^\d{1,3}$/.test(pTxt)) return false;
    const N = Number(nTxt); const r = Number(rTxt); const p = Number(pTxt);
    // Limites para que um hash adulterado no banco não vire DoS de CPU/memória.
    if (N < 2 || N > (1 << 20) || (N & (N - 1)) !== 0) return false;
    if (r < 1 || r > 32 || p < 1 || p > 16) return false;
    const salt = deB64url(saltTxt);
    const esperado = deB64url(hashTxt);
    if (!salt || !esperado || salt.length < 16 || esperado.length < 32 || esperado.length > 64) return false;
    const calculado = crypto.scryptSync(senha.normalize('NFC'), salt, esperado.length, {
      N, r, p, maxmem: maxmem(N, r, p),
    });
    return crypto.timingSafeEqual(calculado, esperado);
  } catch {
    return false;
  }
}

// Versões assíncronas (scrypt roda na threadpool do libuv): o servidor continua atendendo os outros
// pedidos (sincronização a cada 30 s de todos os clientes) enquanto confere uma senha. Com a versão
// síncrona, ~80 ms de event loop travado por login: uma conta grátis + login certo em rajada (300 por IP
// a cada 15 min) deixava o servidor inteiro sem responder. As rotas HTTP usam estas.
const scryptAsync = (senha, salt, tam, op) => new Promise((resolve, reject) => {
  crypto.scrypt(senha, salt, tam, op, (e, r) => (e ? reject(e) : resolve(r)));
});

/** Igual a hashSenha, sem travar o event loop. */
async function hashSenhaAsync(senha) {
  if (typeof senha !== 'string' || senha.length === 0) throw new TypeError('Senha inválida.');
  if (senha.length > SENHA_MAX) throw new TypeError('Senha muito longa.');
  const salt = crypto.randomBytes(SALT_TAM);
  const hash = await scryptAsync(senha.normalize('NFC'), salt, SCRYPT_TAM, {
    N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: maxmem(SCRYPT_N, SCRYPT_R, SCRYPT_P),
  });
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, b64url(salt), b64url(hash)].join('$');
}

/** Igual a conferirSenha (nunca rejeita: entrada malformada = false), sem travar o event loop. */
async function conferirSenhaAsync(senha, hashGuardado) {
  try {
    if (typeof senha !== 'string' || typeof hashGuardado !== 'string') return false;
    if (senha.length === 0 || senha.length > SENHA_MAX) return false;
    const partes = hashGuardado.split('$');
    if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
    const [, nTxt, rTxt, pTxt, saltTxt, hashTxt] = partes;
    if (!/^\d{1,8}$/.test(nTxt) || !/^\d{1,3}$/.test(rTxt) || !/^\d{1,3}$/.test(pTxt)) return false;
    const N = Number(nTxt); const r = Number(rTxt); const p = Number(pTxt);
    if (N < 2 || N > (1 << 20) || (N & (N - 1)) !== 0) return false;
    if (r < 1 || r > 32 || p < 1 || p > 16) return false;
    const salt = deB64url(saltTxt);
    const esperado = deB64url(hashTxt);
    if (!salt || !esperado || salt.length < 16 || esperado.length < 32 || esperado.length > 64) return false;
    const calculado = await scryptAsync(senha.normalize('NFC'), salt, esperado.length, { N, r, p, maxmem: maxmem(N, r, p) });
    return crypto.timingSafeEqual(calculado, esperado);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- access token
function chaveHmac(segredo) {
  if (Buffer.isBuffer(segredo)) return segredo;
  if (typeof segredo === 'string' && segredo.length > 0) return Buffer.from(segredo, 'utf8');
  throw new TypeError('Segredo de tokens ausente.');
}

/**
 * Gera access token `base64url(JSON payload).base64url(HMAC-SHA256)`.
 * Acrescenta `iat` e `exp` (segundos Unix) e `typ: 'access'`.
 */
function gerarAccessToken(payloadObj, segredo, ttlSegundos) {
  if (!payloadObj || typeof payloadObj !== 'object') throw new TypeError('Payload inválido.');
  const ttl = Number(ttlSegundos);
  if (!Number.isFinite(ttl) || ttl <= 0) throw new TypeError('TTL inválido.');
  const agora = Math.floor(Date.now() / 1000);
  const corpo = b64url(JSON.stringify({ ...payloadObj, typ: 'access', iat: agora, exp: agora + Math.floor(ttl) }));
  const assinatura = crypto.createHmac('sha256', chaveHmac(segredo)).update(corpo).digest();
  return corpo + '.' + b64url(assinatura);
}

/** Verifica assinatura (tempo constante) e validade. Retorna o payload ou null. */
function verificarAccessToken(token, segredo) {
  try {
    if (typeof token !== 'string' || token.length > 4096) return null;
    const partes = token.split('.');
    if (partes.length !== 2) return null;
    const [corpo, assTxt] = partes;
    const ass = deB64url(assTxt);
    if (!ass || ass.length !== 32 || !deB64url(corpo)) return null;
    const esperado = crypto.createHmac('sha256', chaveHmac(segredo)).update(corpo).digest();
    if (!crypto.timingSafeEqual(esperado, ass)) return null;
    const payload = JSON.parse(deB64url(corpo).toString('utf8'));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    if (payload.typ !== 'access') return null;
    const agora = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(payload.exp) || payload.exp <= agora) return null;
    if (!Number.isFinite(payload.iat) || payload.iat > agora + 300) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- tokens opacos
/** Token aleatório de 32 bytes em hex (refresh token, ids secretos). */
function gerarTokenOpaco() {
  return crypto.randomBytes(32).toString('hex');
}

/** SHA-256 hex — é isso que se guarda no banco, nunca o token em si. */
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

// ---------------------------------------------------------------- segredo HMAC
/**
 * Lê SEGREDO_TOKENS (hex ou base64, mínimo 32 bytes) ou gera um segredo de 32 bytes
 * e guarda em dataDir/segredo-tokens.key com permissão 0600.
 */
function carregarSegredo(dataDir) {
  const env = process.env.SEGREDO_TOKENS;
  if (env && env.trim()) {
    const txt = env.trim();
    const buf = /^[0-9a-fA-F]+$/.test(txt) && txt.length % 2 === 0
      ? Buffer.from(txt, 'hex')
      : Buffer.from(txt, 'base64');
    if (buf.length < 32) throw new Error('SEGREDO_TOKENS precisa ter pelo menos 32 bytes (64 caracteres hex).');
    return buf;
  }
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const arquivo = path.join(dataDir, 'segredo-tokens.key');
  try {
    const buf = Buffer.from(fs.readFileSync(arquivo, 'utf8').trim(), 'hex');
    if (buf.length >= 32) return buf;
    throw new Error('Arquivo de segredo corrompido: ' + arquivo);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const novo = crypto.randomBytes(32);
  try {
    fs.writeFileSync(arquivo, novo.toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') return carregarSegredo(dataDir); // outro processo criou antes
    throw e;
  }
  return novo;
}

module.exports = {
  hashSenha,
  conferirSenha,
  hashSenhaAsync,
  conferirSenhaAsync,
  gerarAccessToken,
  verificarAccessToken,
  gerarTokenOpaco,
  hashToken,
  iguaisTempoConstante,
  carregarSegredo,
  // utilitários
  b64url,
  deB64url,
};
