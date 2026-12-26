'use strict';
// Verificação OFFLINE da licença no processo main do Electron. Só usa node:crypto.
// A licença é assinada pela nuvem com Ed25519; aqui só existe a chave PÚBLICA,
// então o app consegue conferir mas não consegue fabricar uma licença.
// Formato: base64url(JSON payload) + '.' + base64url(assinatura Ed25519 sobre a 1ª parte).

const crypto = require('node:crypto');

const VERSAO = 1;
const TOLERANCIA_RELOGIO_MS = 10 * 60 * 1000;     // 10 minutos
const TOLERANCIA_EMISSAO_MS = 24 * 60 * 60 * 1000; // relógio 1 dia antes da emissão = atrasado

function resultado(valida, motivo, payload, maiorHorarioVisto) {
  return { valida, motivo, payload, maiorHorarioVisto };
}

/**
 * Verifica a licença.
 * @param {string} token
 * @param {string|crypto.KeyObject} chavePublicaPem  chave pública Ed25519 EMBUTIDA no app
 * @param {{agora?: Date|number, maiorHorarioVisto?: number|null, deviceId?: string}} opcoes
 * @returns {{valida: boolean, motivo: null|'FORMATO'|'ASSINATURA_INVALIDA'|'APARELHO_DIFERENTE'|'RELOGIO_ATRASADO'|'EXPIRADA',
 *            payload: object|null, maiorHorarioVisto: number}}
 *   `maiorHorarioVisto` (ms Unix) deve ser guardado pelo chamador e repassado na próxima chamada.
 */
function verificarLicenca(token, chavePublicaPem, opcoes = {}) {
  const agoraMs = opcoes.agora instanceof Date ? opcoes.agora.getTime()
    : Number.isFinite(opcoes.agora) ? Number(opcoes.agora) : Date.now();
  const anterior = Number.isFinite(opcoes.maiorHorarioVisto) ? Number(opcoes.maiorHorarioVisto) : null;
  // Nunca diminui: se o relógio voltou, o maior horário visto continua o antigo.
  const maior = anterior == null ? agoraMs : Math.max(anterior, agoraMs);

  // ---- formato
  if (typeof token !== 'string' || token.length === 0 || token.length > 4096) {
    return resultado(false, 'FORMATO', null, maior);
  }
  const partes = token.split('.');
  if (partes.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(partes[0]) || !/^[A-Za-z0-9_-]+$/.test(partes[1])) {
    return resultado(false, 'FORMATO', null, maior);
  }
  const assinatura = Buffer.from(partes[1], 'base64url');
  if (assinatura.length !== 64) return resultado(false, 'FORMATO', null, maior);

  // ---- assinatura
  let ok = false;
  try {
    const chave = chavePublicaPem instanceof crypto.KeyObject ? chavePublicaPem : crypto.createPublicKey(chavePublicaPem);
    ok = chave.asymmetricKeyType === 'ed25519'
      && crypto.verify(null, Buffer.from(partes[0], 'utf8'), chave, assinatura);
  } catch {
    ok = false;
  }
  if (!ok) return resultado(false, 'ASSINATURA_INVALIDA', null, maior);

  // ---- conteúdo (só depois de a assinatura ser válida)
  let payload;
  try {
    payload = JSON.parse(Buffer.from(partes[0], 'base64url').toString('utf8'));
  } catch {
    return resultado(false, 'FORMATO', null, maior);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.v !== VERSAO) {
    return resultado(false, 'FORMATO', null, maior);
  }
  const validoAte = Date.parse(payload.valido_ate);
  const emitidoEm = Date.parse(payload.emitido_em);
  if (typeof payload.valido_ate !== 'string' || Number.isNaN(validoAte)
      || typeof payload.emitido_em !== 'string' || Number.isNaN(emitidoEm)) {
    return resultado(false, 'FORMATO', payload, maior);
  }

  // ---- aparelho (licença de outro computador não serve aqui)
  if (opcoes.deviceId != null && payload.device_id !== opcoes.deviceId) {
    return resultado(false, 'APARELHO_DIFERENTE', payload, maior);
  }

  // ---- relógio atrasado de propósito
  if (anterior != null && agoraMs < anterior - TOLERANCIA_RELOGIO_MS) {
    return resultado(false, 'RELOGIO_ATRASADO', payload, maior);
  }
  if (agoraMs < emitidoEm - TOLERANCIA_EMISSAO_MS) {
    return resultado(false, 'RELOGIO_ATRASADO', payload, maior);
  }

  // ---- validade
  if (agoraMs >= validoAte) return resultado(false, 'EXPIRADA', payload, maior);

  return resultado(true, null, payload, maior);
}

module.exports = { verificarLicenca, TOLERANCIA_RELOGIO_MS, VERSAO };
