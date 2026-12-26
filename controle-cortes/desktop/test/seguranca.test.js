'use strict';
// Testes de segurança do app desktop (auditoria): servidor falso, arquivo local adulterado,
// chave pública trocada e nomes de pasta perigosos.
// Rodar: node --no-warnings --test desktop/test/seguranca.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { nomeSeguro, nomePasta } = require('../lib/store');
const { criarBackup } = require('../lib/backup');
const config = require('../lib/config');
const { pastaTemp, cofreFalso } = require('./ajuda');

const chavesReais = crypto.generateKeyPairSync('ed25519');
const PUB_REAL = chavesReais.publicKey.export({ type: 'spki', format: 'pem' });

function assinar(payload, chave) {
  const p1 = Buffer.from(JSON.stringify({ v: 1, ...payload })).toString('base64url');
  return p1 + '.' + crypto.sign(null, Buffer.from(p1), chave).toString('base64url');
}

/** Servidor FALSO (ex.: CC_NUVEM_URL apontando para um servidor do próprio cliente). */
function fetchServidorFalso({ deviceId, chaveLicenca, licencaFixa }) {
  return async (url) => {
    const rota = new URL(url).pathname;
    let corpo = { erro: 'não', codigo: 'X' };
    let status = 404;
    if (rota === '/v1/entrar' || rota === '/v1/registrar' || rota === '/v1/eu' || rota === '/v1/renovar') {
      status = 200;
      corpo = {
        access_token: 'falso', refresh_token: 'a'.repeat(64),
        conta: { id: 'c1', nome: 'Hacker', usuario: 'hacker', status: 'ativa', pago_ate: '2099-12-31', dias_restantes: 9999, licenca_ativa: true, super_admin: true },
        perfis: [{ id: PERFIL_ID, nome: 'Hacker' }],
        licenca: licencaFixa || assinar({
          conta_id: 'c1', perfil_id: 'p1', device_id: deviceId, status: 'ativa',
          emitido_em: new Date().toISOString(), valido_ate: '2099-12-31T00:00:00.000Z',
        }, chaveLicenca),
      };
    }
    return new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });
  };
}

function nucleoCom(fetch, deviceId, extra = {}) {
  return criarNucleo({
    pastaDados: pastaTemp(), pastaDocumentos: pastaTemp(), cofre: cofreFalso,
    api: criarApi({ baseUrl: 'http://servidor-falso.invalid', fetch }),
    chavePublicaPem: PUB_REAL, deviceId, intervaloSyncMs: 3600_000, esperaBackupMs: 10_000,
    ...extra,
  });
}

const corteOk = { cliente: 'X', referencia: 'Y', total_pecas: 1, data_entrada: '2026-12-01' };
const PERFIL_ID = '11111111-2222-4333-8444-555555555555';

test('servidor falso dizendo super_admin/ativa com licença de outra chave NÃO libera o app', async () => {
  const deviceId = crypto.randomUUID();
  const outra = crypto.generateKeyPairSync('ed25519').privateKey;
  const nucleo = nucleoCom(fetchServidorFalso({ deviceId, chaveLicenca: outra }), deviceId);
  try {
    const est = await nucleo.entrar({ usuario: 'hacker', senha: 'qualquer1' });
    assert.equal(est.licencaValida, false);
    assert.equal(est.precisaPagar, true, 'super_admin vindo do servidor não pode dispensar a licença');
    await assert.rejects(nucleo.perfis.escolher(PERFIL_ID), (e) => e.codigo === 'ASSINATURA_INATIVA');
    await assert.rejects(nucleo.cortes.criar(corteOk), (e) => e.codigo === 'ASSINATURA_INATIVA');
    await assert.rejects(nucleo.cortes.pesquisar({}), (e) => e.codigo === 'ASSINATURA_INATIVA');
    await assert.rejects(nucleo.estoque.resumo(), (e) => e.codigo === 'ASSINATURA_INATIVA');
  } finally {
    nucleo.encerrar();
  }
});

test('editar o arquivo local (super_admin, conta ativa) não libera o app', async () => {
  const deviceId = crypto.randomUUID();
  const outra = crypto.generateKeyPairSync('ed25519').privateKey;
  const pastaDados = pastaTemp();
  const fetchFalso = fetchServidorFalso({ deviceId, chaveLicenca: outra });
  const n1 = nucleoCom(fetchFalso, deviceId, { pastaDados });
  await n1.entrar({ usuario: 'hacker', senha: 'qualquer1' });
  n1.encerrar();
  const arquivo = path.join(pastaDados, 'contas', 'hacker', 'dados.json');
  const d = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  d.conta.super_admin = true;
  d.conta.status = 'ativa';
  d.conta.pago_ate = '2099-12-31';
  fs.writeFileSync(arquivo, JSON.stringify(d));
  // Sem internet: entra só com a senha local e a licença guardada.
  const semRede = async () => { throw new TypeError('fetch failed'); };
  const n2 = nucleoCom(semRede, deviceId, { pastaDados });
  try {
    await assert.rejects(n2.entrar({ usuario: 'hacker', senha: 'qualquer1' }), (e) => e.codigo === 'SEM_INTERNET');
    // e sem a senha não abre de jeito nenhum ("Manter conectado" não estava ligado; e ele também passa pela nuvem)
    await assert.rejects(n2.entrar({ usuario: 'hacker' }), (e) => e.codigo === 'DADOS_INVALIDOS');
    await assert.rejects(n2.entrarAutomatico({ usuario: 'hacker' }), (e) => e.codigo === 'PRECISA_SENHA');
    // QA 17: sem internet nem a senha é conferida aqui (não existe senha guardada): sempre SEM_INTERNET
    await assert.rejects(n2.entrar({ usuario: 'hacker', senha: 'errada' }), (e) => e.codigo === 'SEM_INTERNET');
  } finally {
    n2.encerrar();
  }
});

test('servidor falso não consegue fazer o app abrir a conta sem senha', async () => {
  const deviceId = crypto.randomUUID();
  const nucleo = nucleoCom(fetchServidorFalso({ deviceId, chaveLicenca: chavesReais.privateKey }), deviceId);
  try {
    for (const senha of [undefined, null, '', 123, {}]) {
      await assert.rejects(nucleo.entrar({ usuario: 'hacker', senha }), (e) => e.codigo === 'DADOS_INVALIDOS');
    }
    await assert.rejects(nucleo.registrar({ nome: 'X', usuario: 'hacker' }), (e) => e.codigo === 'DADOS_INVALIDOS');
    await assert.rejects(nucleo.estadoLogin(), (e) => e.codigo === 'NAO_AUTENTICADO');
  } finally {
    nucleo.encerrar();
  }
});

test('licença verdadeira de outro computador não serve neste', async () => {
  const deviceId = crypto.randomUUID();
  const nucleo = nucleoCom(fetchServidorFalso({ deviceId: crypto.randomUUID(), chaveLicenca: chavesReais.privateKey }), deviceId);
  try {
    const est = await nucleo.entrar({ usuario: 'hacker', senha: 'qualquer1' });
    assert.equal(est.licencaValida, false);
  } finally {
    nucleo.encerrar();
  }
});

test('app instalado ignora CC_LICENCA_PUBLICA (não dá para trocar a chave pública)', () => {
  const dir = pastaTemp();
  const falsa = path.join(dir, 'falsa.pem');
  fs.writeFileSync(falsa, crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }));
  const antes = process.env.CC_LICENCA_PUBLICA;
  process.env.CC_LICENCA_PUBLICA = falsa;
  try {
    assert.equal(config.lerChavePublica({ empacotado: false }), fs.readFileSync(falsa, 'utf8'));
    const emp = config.lerChavePublica({ empacotado: true });
    assert.notEqual(emp, fs.readFileSync(falsa, 'utf8'));
    // Empacotado só aceita a chave embutida em desktop/lib/licenca-publica.pem.
    const embutida = fs.existsSync(config.ARQUIVO_CHAVE) ? fs.readFileSync(config.ARQUIVO_CHAVE, 'utf8') : null;
    assert.equal(emp, embutida && embutida.includes('BEGIN PUBLIC KEY') ? embutida : null);
  } finally {
    if (antes === undefined) delete process.env.CC_LICENCA_PUBLICA; else process.env.CC_LICENCA_PUBLICA = antes;
  }
});

test('nomes de pasta: sem path traversal e sem colisão no Windows', () => {
  for (const ruim of ['../x', '..\\x', '..', '...', 'a/b', 'a\\b', 'C:x', '', 'ab', 'a'.repeat(41), null, 'açúcar']) {
    assert.throws(() => nomeSeguro(ruim), (e) => e.codigo === 'DADOS_INVALIDOS', String(ruim));
  }
  assert.equal(nomeSeguro('Ana.Silva'), 'Ana.Silva');
  assert.equal(nomePasta('Ana.Silva'), 'ana.silva');
  // "ana." e "ana" seriam a mesma pasta no Windows; "con"/"nul.x" são proibidos.
  for (const especial of ['ana.', '.ana', 'con', 'NUL', 'com1', 'lpt9', 'aux.txt']) {
    const n = nomeSeguro(especial);
    assert.match(n, /^~[0-9a-f]+$/, especial);
  }
  assert.notEqual(nomePasta('ana.'), nomePasta('ana'));
});

test('backup recusa usuário com caminho perigoso', () => {
  const docs = pastaTemp();
  assert.throws(() => criarBackup({ pastaDocumentos: docs, usuario: '../../Windows', obterCortes: () => [] }));
  const b = criarBackup({ pastaDocumentos: docs, usuario: 'con', obterCortes: () => [] });
  assert.ok(b.pasta.startsWith(path.join(docs, 'BN Estoque') + path.sep));
  assert.ok(!/[\\/]con$/i.test(b.pasta));
});

test('servidor falso reapresentando licença antiga (verdadeira) não zera a proteção do relógio', async () => {
  const deviceId = crypto.randomUUID();
  const relogio = { agora: new Date('2030-01-02T12:00:00Z') };
  const antiga = assinar({
    conta_id: 'c1', perfil_id: 'p1', device_id: deviceId, status: 'ativa',
    emitido_em: '2030-01-02T00:00:00.000Z', valido_ate: '2030-02-04T00:00:00.000Z',
  }, chavesReais.privateKey);
  const nucleo = nucleoCom(fetchServidorFalso({ deviceId, licencaFixa: antiga }), deviceId, { relogio: () => relogio.agora });
  try {
    let est = await nucleo.entrar({ usuario: 'hacker', senha: 'qualquer1' });
    assert.equal(est.licencaValida, true);
    await nucleo.perfis.escolher(PERFIL_ID);
    // O app é usado em março (licença já vencida)...
    relogio.agora = new Date('2030-03-01T12:00:00Z');
    assert.equal((await nucleo.sync.estado()).licencaValida, false);
    // ...e o usuário volta o relógio para janeiro e "renova" com o servidor falso.
    relogio.agora = new Date('2030-01-20T12:00:00Z');
    est = await nucleo.estadoLogin();
    assert.equal(est.licencaValida, false);
    assert.equal(est.precisaPagar, true);
    await assert.rejects(nucleo.cortes.pesquisar({}), (e) => e.codigo === 'ASSINATURA_INATIVA');
  } finally {
    nucleo.encerrar();
  }
});
