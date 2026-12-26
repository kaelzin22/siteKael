'use strict';
// Testes da verificação offline da licença (desktop).
// Rodar: node --no-warnings --test desktop/test/licenca.test.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { verificarLicenca } = require('../lib/licenca.js');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' });

// Emissor local idêntico ao da nuvem (não importa nuvem/ para o desktop poder ser testado sozinho).
function emitir(payload, chave = privateKey) {
  const p1 = Buffer.from(JSON.stringify({ v: 1, ...payload })).toString('base64url');
  return p1 + '.' + crypto.sign(null, Buffer.from(p1), chave).toString('base64url');
}

function adulterar(token, mudar) {
  const [p1, p2] = token.split('.');
  const obj = JSON.parse(Buffer.from(p1, 'base64url').toString('utf8'));
  mudar(obj);
  return Buffer.from(JSON.stringify(obj)).toString('base64url') + '.' + p2;
}

const BASE = {
  conta_id: 3, perfil_id: 7, device_id: 'dev-1', status: 'ativa',
  emitido_em: '2030-01-01T00:00:00.000Z', valido_ate: '2030-02-04T00:00:00.000Z',
};
const DENTRO = new Date('2030-01-20T12:00:00Z');
const tok = emitir(BASE);

test('licença válida dentro do prazo', () => {
  const r = verificarLicenca(tok, PUB, { agora: DENTRO, maiorHorarioVisto: null, deviceId: 'dev-1' });
  assert.equal(r.valida, true);
  assert.equal(r.motivo, null);
  assert.equal(r.payload.conta_id, 3);
  assert.equal(r.maiorHorarioVisto, DENTRO.getTime());
});

test('aceita a chave pública como KeyObject e agora como número', () => {
  const r = verificarLicenca(tok, publicKey, { agora: DENTRO.getTime() });
  assert.equal(r.valida, true);
});

test('payload adulterado → ASSINATURA_INVALIDA', () => {
  for (const mudar of [
    (o) => { o.valido_ate = '2099-01-01T00:00:00.000Z'; },
    (o) => { o.status = 'ativa'; o.conta_id = 4; },
    (o) => { o.device_id = 'meu-pc'; },
  ]) {
    const r = verificarLicenca(adulterar(tok, mudar), PUB, { agora: DENTRO });
    assert.equal(r.valida, false);
    assert.equal(r.motivo, 'ASSINATURA_INVALIDA');
    assert.equal(r.payload, null, 'payload não confiável não deve ser devolvido');
  }
});

test('assinatura trocada ou de outra chave → ASSINATURA_INVALIDA', () => {
  const outro = emitir({ ...BASE, conta_id: 99 });
  const misturado = outro.split('.')[0] + '.' + tok.split('.')[1];
  assert.equal(verificarLicenca(misturado, PUB, { agora: DENTRO }).motivo, 'ASSINATURA_INVALIDA');
  const falsa = emitir(BASE, crypto.generateKeyPairSync('ed25519').privateKey);
  assert.equal(verificarLicenca(falsa, PUB, { agora: DENTRO }).motivo, 'ASSINATURA_INVALIDA');
  assert.equal(verificarLicenca(tok, 'chave inválida', { agora: DENTRO }).motivo, 'ASSINATURA_INVALIDA');
  const rsaPub = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' });
  assert.equal(verificarLicenca(tok, rsaPub, { agora: DENTRO }).motivo, 'ASSINATURA_INVALIDA');
});

test('formato inválido → FORMATO', () => {
  for (const lixo of [null, undefined, 42, '', 'abc', 'a.b.c', 'a.b', '%%.%%', tok + '.', 'x'.repeat(5000)]) {
    const r = verificarLicenca(lixo, PUB, { agora: DENTRO });
    assert.equal(r.valida, false);
    assert.equal(r.motivo, 'FORMATO', String(lixo).slice(0, 20));
  }
  // assinado corretamente mas sem datas válidas / sem versão
  assert.equal(verificarLicenca(emitir({ ...BASE, valido_ate: 'nunca' }), PUB, { agora: DENTRO }).motivo, 'FORMATO');
  const semVersao = (() => {
    const p1 = Buffer.from(JSON.stringify(BASE)).toString('base64url');
    return p1 + '.' + crypto.sign(null, Buffer.from(p1), privateKey).toString('base64url');
  })();
  assert.equal(verificarLicenca(semVersao, PUB, { agora: DENTRO }).motivo, 'FORMATO');
});

test('expirada → EXPIRADA (inclusive no instante exato)', () => {
  assert.equal(verificarLicenca(tok, PUB, { agora: new Date('2030-02-04T00:00:00Z') }).motivo, 'EXPIRADA');
  assert.equal(verificarLicenca(tok, PUB, { agora: new Date('2030-03-01T00:00:00Z') }).motivo, 'EXPIRADA');
  assert.equal(verificarLicenca(tok, PUB, { agora: new Date('2030-02-03T23:59:59Z') }).valida, true);
});

test('relógio atrasado de propósito → RELOGIO_ATRASADO', () => {
  // O app já viu 1º de março (licença vencida); usuário volta o relógio para 20 de janeiro.
  const visto = new Date('2030-03-01T00:00:00Z').getTime();
  const r = verificarLicenca(tok, PUB, { agora: DENTRO, maiorHorarioVisto: visto });
  assert.equal(r.valida, false);
  assert.equal(r.motivo, 'RELOGIO_ATRASADO');
  assert.equal(r.maiorHorarioVisto, visto, 'maior horário visto nunca diminui');
});

test('relógio antes da própria emissão da licença → RELOGIO_ATRASADO', () => {
  const r = verificarLicenca(tok, PUB, { agora: new Date('2029-12-01T00:00:00Z') });
  assert.equal(r.motivo, 'RELOGIO_ATRASADO');
});

test('tolerância de 10 minutos para pequenos ajustes de relógio', () => {
  const agora = DENTRO.getTime();
  const r1 = verificarLicenca(tok, PUB, { agora: new Date(agora), maiorHorarioVisto: agora + 9 * 60_000 });
  assert.equal(r1.valida, true);
  assert.equal(r1.maiorHorarioVisto, agora + 9 * 60_000);
  const r2 = verificarLicenca(tok, PUB, { agora: new Date(agora), maiorHorarioVisto: agora + 11 * 60_000 });
  assert.equal(r2.motivo, 'RELOGIO_ATRASADO');
});

test('maiorHorarioVisto avança com o tempo e é devolvido mesmo em falhas', () => {
  const r1 = verificarLicenca(tok, PUB, { agora: DENTRO, maiorHorarioVisto: DENTRO.getTime() - 1000 });
  assert.equal(r1.maiorHorarioVisto, DENTRO.getTime());
  const r2 = verificarLicenca('lixo', PUB, { agora: DENTRO, maiorHorarioVisto: 5 });
  assert.equal(r2.maiorHorarioVisto, DENTRO.getTime());
});

test('licença de outro computador → APARELHO_DIFERENTE', () => {
  const r = verificarLicenca(tok, PUB, { agora: DENTRO, deviceId: 'dev-2' });
  assert.equal(r.valida, false);
  assert.equal(r.motivo, 'APARELHO_DIFERENTE');
});

test('conta pendente recebe licença já expirada e não abre offline', () => {
  const pend = emitir({ ...BASE, status: 'pendente', valido_ate: BASE.emitido_em });
  assert.equal(verificarLicenca(pend, PUB, { agora: new Date('2030-01-01T00:00:01Z') }).motivo, 'EXPIRADA');
});
