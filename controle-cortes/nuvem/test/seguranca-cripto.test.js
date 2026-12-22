'use strict';
// Testes de segurança das primitivas criptográficas da nuvem.
// Rodar: node --no-warnings --test nuvem/test/seguranca-cripto.test.js

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const cripto = require('../lib/cripto.js');
const licenca = require('../lib/licenca.js');

function dirTemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cc-seg-'));
}

// Troca a 1ª parte de um token "a.b" mantendo a assinatura original.
function adulterarPayload(token, mudar) {
  const [p1, p2] = token.split('.');
  const obj = JSON.parse(Buffer.from(p1, 'base64url').toString('utf8'));
  mudar(obj);
  return Buffer.from(JSON.stringify(obj)).toString('base64url') + '.' + p2;
}

describe('senhas (scrypt)', () => {
  const hash = cripto.hashSenha('Senha forte 123!');

  test('formato versionado scrypt$N$r$p$salt$hash', () => {
    const partes = hash.split('$');
    assert.equal(partes.length, 6);
    assert.equal(partes[0], 'scrypt');
    assert.ok(Number(partes[1]) >= 1 << 15, 'N deve ser pelo menos 2^15');
    assert.equal(Buffer.from(partes[4], 'base64url').length, 16, 'salt de 16 bytes');
  });

  test('confere a senha certa e recusa a errada', () => {
    assert.equal(cripto.conferirSenha('Senha forte 123!', hash), true);
    assert.equal(cripto.conferirSenha('senha forte 123!', hash), false);
    assert.equal(cripto.conferirSenha('Senha forte 123', hash), false);
    assert.equal(cripto.conferirSenha('', hash), false);
  });

  test('salt aleatório: mesma senha gera hashes diferentes', () => {
    assert.notEqual(cripto.hashSenha('abc12345'), cripto.hashSenha('abc12345'));
  });

  test('hash malformado nunca lança, só retorna false', () => {
    const ruins = [
      null, undefined, 123, {}, '', 'x', 'scrypt', 'scrypt$$$$$',
      'bcrypt$32768$8$1$AAAA$BBBB',
      'scrypt$abc$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'scrypt$32767$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', // N não potência de 2
      'scrypt$1073741824$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', // N gigante (DoS)
      'scrypt$32768$999$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'scrypt$32768$8$1$!!!$AAAA',
      'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$',
      hash + '$extra',
      hash.slice(0, -4),
    ];
    for (const h of ruins) {
      assert.doesNotThrow(() => cripto.conferirSenha('Senha forte 123!', h));
      assert.equal(cripto.conferirSenha('Senha forte 123!', h), false, `deveria recusar: ${String(h).slice(0, 40)}`);
    }
    assert.equal(cripto.conferirSenha(null, hash), false);
    assert.equal(cripto.conferirSenha({}, hash), false);
  });

  test('senha não-string ou vazia no hashSenha lança erro claro', () => {
    assert.throws(() => cripto.hashSenha(''));
    assert.throws(() => cripto.hashSenha(null));
    assert.throws(() => cripto.hashSenha('a'.repeat(5000)));
  });

  test('custo razoável (entre 5 ms e 3 s por hash)', () => {
    const t0 = process.hrtime.bigint();
    cripto.conferirSenha('qualquer', hash);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(ms > 5, `scrypt rápido demais (${ms} ms) — parâmetros fracos?`);
    assert.ok(ms < 3000, `scrypt lento demais (${ms} ms)`);
  });
});

describe('access token (HMAC-SHA256)', () => {
  const segredo = crypto.randomBytes(32);

  test('ida e volta com iat/exp', () => {
    const t = cripto.gerarAccessToken({ perfil_id: 7, conta_id: 3 }, segredo, 900);
    const p = cripto.verificarAccessToken(t, segredo);
    assert.ok(p);
    assert.equal(p.perfil_id, 7);
    assert.equal(p.conta_id, 3);
    assert.equal(p.exp - p.iat, 900);
  });

  test('payload adulterado (trocar conta_id / super_admin) é recusado', () => {
    const t = cripto.gerarAccessToken({ perfil_id: 7, conta_id: 3, super_admin: 0 }, segredo, 900);
    assert.equal(cripto.verificarAccessToken(adulterarPayload(t, (o) => { o.conta_id = 4; }), segredo), null);
    assert.equal(cripto.verificarAccessToken(adulterarPayload(t, (o) => { o.super_admin = 1; }), segredo), null);
    assert.equal(cripto.verificarAccessToken(adulterarPayload(t, (o) => { o.exp += 99999; }), segredo), null);
  });

  test('assinatura trocada, segredo errado, alg none e lixo são recusados', () => {
    const t1 = cripto.gerarAccessToken({ perfil_id: 1 }, segredo, 900);
    const t2 = cripto.gerarAccessToken({ perfil_id: 2 }, segredo, 900);
    const misturado = t1.split('.')[0] + '.' + t2.split('.')[1];
    assert.equal(cripto.verificarAccessToken(misturado, segredo), null);
    assert.equal(cripto.verificarAccessToken(t1, crypto.randomBytes(32)), null);
    assert.equal(cripto.verificarAccessToken(t1.split('.')[0] + '.', segredo), null);
    assert.equal(cripto.verificarAccessToken(t1.split('.')[0], segredo), null);
    assert.equal(cripto.verificarAccessToken(t1 + '.x', segredo), null);
    for (const lixo of [null, undefined, 42, '', '..', 'a.b', '%%%.%%%', 'x'.repeat(10000)]) {
      assert.equal(cripto.verificarAccessToken(lixo, segredo), null);
    }
  });

  test('token expirado é recusado', (t) => {
    const tok = cripto.gerarAccessToken({ perfil_id: 1 }, segredo, 60);
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61_000 });
    assert.equal(cripto.verificarAccessToken(tok, segredo), null);
    t.mock.timers.reset();
  });

  test('token emitido "no futuro" (iat adiante) é recusado', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3600_000 });
    const tok = cripto.gerarAccessToken({ perfil_id: 1 }, segredo, 7200);
    t.mock.timers.reset();
    assert.equal(cripto.verificarAccessToken(tok, segredo), null);
  });

  test('segredo como string também funciona; TTL inválido lança', () => {
    const tok = cripto.gerarAccessToken({ a: 1 }, 'segredo-de-teste', 60);
    assert.ok(cripto.verificarAccessToken(tok, 'segredo-de-teste'));
    assert.throws(() => cripto.gerarAccessToken({ a: 1 }, segredo, 0));
    assert.throws(() => cripto.gerarAccessToken({ a: 1 }, segredo, 'x'));
  });
});

describe('tokens opacos e comparação', () => {
  test('gerarTokenOpaco: 64 hex, únicos', () => {
    const a = cripto.gerarTokenOpaco();
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.notEqual(a, cripto.gerarTokenOpaco());
  });

  test('hashToken: sha256 hex determinístico', () => {
    assert.equal(cripto.hashToken('abc'), crypto.createHash('sha256').update('abc').digest('hex'));
    assert.match(cripto.hashToken(cripto.gerarTokenOpaco()), /^[0-9a-f]{64}$/);
  });

  test('iguaisTempoConstante: tamanhos diferentes não lançam', () => {
    assert.equal(cripto.iguaisTempoConstante('abc', 'abc'), true);
    assert.equal(cripto.iguaisTempoConstante('abc', 'abd'), false);
    assert.equal(cripto.iguaisTempoConstante('abc', 'abcd'), false);
    assert.equal(cripto.iguaisTempoConstante('', ''), true);
    assert.equal(cripto.iguaisTempoConstante('abc', ''), false);
    assert.equal(cripto.iguaisTempoConstante(null, 'abc'), false);
    assert.equal(cripto.iguaisTempoConstante(undefined, undefined), false);
    assert.equal(cripto.iguaisTempoConstante('ç', 'ç'), true);
  });
});

describe('carregarSegredo', () => {
  test('gera, persiste com 0600 e reaproveita', () => {
    const dir = dirTemp();
    const antes = process.env.SEGREDO_TOKENS;
    delete process.env.SEGREDO_TOKENS;
    try {
      const s1 = cripto.carregarSegredo(dir);
      const s2 = cripto.carregarSegredo(dir);
      assert.equal(s1.length, 32);
      assert.ok(s1.equals(s2));
      if (process.platform !== 'win32') {
        assert.equal(fs.statSync(path.join(dir, 'segredo-tokens.key')).mode & 0o777, 0o600);
      }
    } finally {
      if (antes !== undefined) process.env.SEGREDO_TOKENS = antes;
    }
  });

  test('usa SEGREDO_TOKENS (hex) e recusa segredo curto', () => {
    const antes = process.env.SEGREDO_TOKENS;
    try {
      const hex = crypto.randomBytes(32).toString('hex');
      process.env.SEGREDO_TOKENS = hex;
      assert.equal(cripto.carregarSegredo(dirTemp()).toString('hex'), hex);
      process.env.SEGREDO_TOKENS = 'abcd';
      assert.throws(() => cripto.carregarSegredo(dirTemp()));
    } finally {
      if (antes === undefined) delete process.env.SEGREDO_TOKENS; else process.env.SEGREDO_TOKENS = antes;
    }
  });
});

describe('licença Ed25519 (nuvem)', () => {
  const dir = dirTemp();
  const antes = process.env.LICENCA_CHAVE_PRIVADA;
  delete process.env.LICENCA_CHAVE_PRIVADA;
  const { chavePrivada, chavePublicaPem } = licenca.carregarChaves(dir);
  if (antes !== undefined) process.env.LICENCA_CHAVE_PRIVADA = antes;

  const base = {
    conta_id: 3, perfil_id: 7, device_id: 'dev-1', status: 'ativa',
    valido_ate: '2030-01-04T00:00:00.000Z', emitido_em: '2029-12-01T00:00:00.000Z',
  };

  test('chaves persistidas (privada 0600) e recarregadas iguais', () => {
    assert.ok(fs.existsSync(path.join(dir, 'licenca-privada.pem')));
    assert.equal(fs.readFileSync(path.join(dir, 'licenca-publica.pem'), 'utf8'), chavePublicaPem);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(path.join(dir, 'licenca-privada.pem')).mode & 0o777, 0o600);
    }
    const de2 = licenca.carregarChaves(dir);
    assert.equal(de2.chavePublicaPem, chavePublicaPem);
    assert.equal(chavePrivada.asymmetricKeyType, 'ed25519');
  });

  test('LICENCA_CHAVE_PRIVADA (PEM, inclusive com \\n literais) tem prioridade', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const salvo = process.env.LICENCA_CHAVE_PRIVADA;
    try {
      process.env.LICENCA_CHAVE_PRIVADA = pem.replace(/\n/g, '\\n');
      const ch = licenca.carregarChaves(dirTemp());
      assert.equal(ch.chavePublicaPem, publicKey.export({ type: 'spki', format: 'pem' }));
      const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
      process.env.LICENCA_CHAVE_PRIVADA = rsa.export({ type: 'pkcs8', format: 'pem' });
      assert.throws(() => licenca.carregarChaves(dirTemp()), /Ed25519/);
    } finally {
      if (salvo === undefined) delete process.env.LICENCA_CHAVE_PRIVADA; else process.env.LICENCA_CHAVE_PRIVADA = salvo;
    }
  });

  test('emitir e verificar; inclui v:1', () => {
    const tok = licenca.emitirLicenca(base, chavePrivada);
    const p = licenca.verificarLicenca(tok, chavePublicaPem);
    assert.ok(p);
    assert.equal(p.v, 1);
    assert.equal(p.conta_id, 3);
    assert.equal(p.device_id, 'dev-1');
    assert.equal(p.valido_ate, base.valido_ate);
  });

  test('aceita Date nas datas', () => {
    const tok = licenca.emitirLicenca({ ...base, valido_ate: new Date('2031-02-03T00:00:00Z'), emitido_em: new Date() }, chavePrivada);
    assert.equal(licenca.verificarLicenca(tok, chavePublicaPem).valido_ate, '2031-02-03T00:00:00.000Z');
  });

  test('payload adulterado (valido_ate, status, device) é recusado', () => {
    const tok = licenca.emitirLicenca({ ...base, status: 'pendente' }, chavePrivada);
    assert.equal(licenca.verificarLicenca(adulterarPayload(tok, (o) => { o.valido_ate = '2099-01-01T00:00:00.000Z'; }), chavePublicaPem), null);
    assert.equal(licenca.verificarLicenca(adulterarPayload(tok, (o) => { o.status = 'ativa'; }), chavePublicaPem), null);
    assert.equal(licenca.verificarLicenca(adulterarPayload(tok, (o) => { o.device_id = 'outro'; }), chavePublicaPem), null);
  });

  test('assinatura trocada / de outra chave / lixo é recusada', () => {
    const t1 = licenca.emitirLicenca(base, chavePrivada);
    const t2 = licenca.emitirLicenca({ ...base, conta_id: 9 }, chavePrivada);
    assert.equal(licenca.verificarLicenca(t2.split('.')[0] + '.' + t1.split('.')[1], chavePublicaPem), null);
    const outra = crypto.generateKeyPairSync('ed25519');
    const falsa = licenca.emitirLicenca(base, outra.privateKey);
    assert.equal(licenca.verificarLicenca(falsa, chavePublicaPem), null);
    for (const lixo of [null, '', 'a.b', t1 + '.x', t1.split('.')[0], 'x'.repeat(9000)]) {
      assert.equal(licenca.verificarLicenca(lixo, chavePublicaPem), null);
    }
    assert.equal(licenca.verificarLicenca(t1, 'não é uma chave'), null);
  });

  test('campos obrigatórios e datas inválidas lançam na emissão', () => {
    assert.throws(() => licenca.emitirLicenca({ ...base, conta_id: undefined }, chavePrivada));
    assert.throws(() => licenca.emitirLicenca({ ...base, valido_ate: 'amanhã' }, chavePrivada));
  });

  test('licença emitida aqui é aceita pelo verificador do desktop', () => {
    const desktop = require('../../desktop/lib/licenca.js');
    const tok = licenca.emitirLicenca(base, chavePrivada);
    const r = desktop.verificarLicenca(tok, chavePublicaPem, { agora: new Date('2030-01-01T00:00:00Z'), deviceId: 'dev-1' });
    assert.equal(r.valida, true, r.motivo);
  });
});
