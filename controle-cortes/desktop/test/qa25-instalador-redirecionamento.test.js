'use strict';
// QA 25 — `npm run copiar-chave https://...` e a conferência do instalador: endereço que REDIRECIONA não passa (o
// programa instalado usa esse endereço e o "entrar" — POST — vira GET no redirecionamento 301/302: ninguém entraria);
// certificado recusado tem mensagem própria; nuvem fora do ar não gera o instalador.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { baixarChave } = require('../scripts/copiar-chave-publica');
const { conferir, conferirNaNuvem } = require('../scripts/conferir-instalador');

const pub = () => crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });

test('copiar-chave: redirecionamento é recusado (sem seguir), com o endereço final na mensagem', async () => {
  const opcoes = [];
  const fetch = async (u, op) => { opcoes.push(op); return new Response(null, { status: 301, headers: { Location: 'https://www.bnestoque.com.br/v1/licenca/chave-publica' } }); };
  await assert.rejects(baixarChave('https://bnestoque.com.br', { fetch }), /redireciona para https:\/\/www\.bnestoque\.com\.br.*endereço FINAL/);
  assert.equal(opcoes[0].redirect, 'manual', 'não pode seguir o redirecionamento (nem para http://)');
});

test('copiar-chave: certificado recusado tem mensagem própria; sem internet, a de sempre', async () => {
  const comCodigo = (code) => async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code }) }); };
  await assert.rejects(baixarChave('https://x.onrender.com', { fetch: comCodigo('CERT_HAS_EXPIRED') }), /certificado https de https:\/\/x\.onrender\.com foi recusado/);
  await assert.rejects(baixarChave('https://x.onrender.com', { fetch: comCodigo('ERR_TLS_CERT_ALTNAME_INVALID') }), /certificado/);
  await assert.rejects(baixarChave('https://x.onrender.com', { fetch: comCodigo('ENOTFOUND') }), /Não consegui falar com/);
});

test('conferência do instalador: nuvem que redireciona não gera; a dica da chave aponta para o endereço da nuvem', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa25-'));
  try {
    fs.mkdirSync(path.join(base, 'lib'));
    const p0 = conferir(base);
    assert.match(p0.join('\n'), /npm run copiar-chave https:\/\/<endereço da nuvem>/);
    fs.writeFileSync(path.join(base, 'lib', 'licenca-publica.pem'), pub());
    fs.writeFileSync(path.join(base, 'lib', 'nuvem.json'), JSON.stringify({ url: 'https://bnestoque.com.br' }));
    const p = await conferirNaNuvem(base, { fetch: async () => new Response(null, { status: 302, headers: { Location: 'https://www.bnestoque.com.br/' } }) });
    assert.equal(p.length, 1);
    assert.match(p[0], /Não consegui conferir.*redireciona/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
