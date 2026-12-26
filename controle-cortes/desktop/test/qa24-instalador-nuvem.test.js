'use strict';
// QA 24 — ensaio do COLOCAR-NO-AR.md: a chave pública do instalador vem da nuvem de produção
// (`npm run copiar-chave https://<nuvem>`) e a conferência do instalador recusa uma chave que não é a da nuvem do
// nuvem.json (ex.: a de desenvolvimento): com ela a licença de TODOS os clientes seria recusada.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { baixarChave } = require('../scripts/copiar-chave-publica');
const { conferirNaNuvem } = require('../scripts/conferir-instalador');

const pastas = [];
test.after(() => { for (const d of pastas) fs.rmSync(d, { recursive: true, force: true }); });
const pub = () => crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
const resposta = (status, corpo) => new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });

function desktopFalso(pem, url = 'https://bn-estoque.onrender.com') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa24-'));
  pastas.push(base);
  fs.mkdirSync(path.join(base, 'lib'));
  fs.writeFileSync(path.join(base, 'lib', 'licenca-publica.pem'), pem);
  fs.writeFileSync(path.join(base, 'lib', 'nuvem.json'), JSON.stringify({ url }));
  return base;
}

test('copiar-chave https://<nuvem>: baixa de /v1/licenca/chave-publica e confere que é Ed25519', async () => {
  const chave = pub();
  const pedidos = [];
  const fetch = async (u) => { pedidos.push(u); return resposta(200, { chave_publica: chave }); };
  assert.equal(await baixarChave('https://bn-estoque.onrender.com/', { fetch }), chave);
  assert.deepEqual(pedidos, ['https://bn-estoque.onrender.com/v1/licenca/chave-publica']);
  await assert.rejects(baixarChave('http://bn-estoque.onrender.com', { fetch }), /https:\/\//);
  await assert.rejects(baixarChave('https://localhost:3000', { fetch }), /localhost/);
  // Endereço errado (painel da Render, outro site): resposta que não é a nossa.
  await assert.rejects(baixarChave('https://dashboard.render.com', { fetch: async () => resposta(404, '<html>') }), /não respondeu como a nuvem do BN ESTOQUE/);
  await assert.rejects(baixarChave('https://x.onrender.com', { fetch: async () => resposta(200, { chave_publica: 'lixo' }) }), /chave pública válida/);
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'pem' });
  await assert.rejects(baixarChave('https://x.onrender.com', { fetch: async () => resposta(200, { chave_publica: rsa }) }), /Ed25519/);
  await assert.rejects(baixarChave('https://x.onrender.com', { fetch: async () => { throw new TypeError('fetch failed'); } }), /Não consegui falar/);
});

test('conferência do instalador: chave igual à da nuvem passa; diferente ou nuvem fora do ar não gera', async () => {
  const chave = pub();
  const fetchNuvem = async () => resposta(200, { chave_publica: chave });
  assert.deepEqual(await conferirNaNuvem(desktopFalso(chave), { fetch: fetchNuvem }), []);
  const outra = desktopFalso(pub());
  const p = await conferirNaNuvem(outra, { fetch: fetchNuvem });
  assert.equal(p.length, 1);
  assert.match(p[0], /NÃO é a da nuvem https:\/\/bn-estoque\.onrender\.com: rode npm run copiar-chave https:\/\/bn-estoque\.onrender\.com/);
  const fora = await conferirNaNuvem(desktopFalso(chave), { fetch: async () => { throw new TypeError('fetch failed'); } });
  assert.match(fora.join(), /Não consegui conferir a chave pública com a nuvem/);
});
