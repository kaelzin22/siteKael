'use strict';
// QA rodada 6: a sincronização de uma conta grande (reset de ~19 MB com 50 mil cortes, envio de 512 KB) leva mais
// que os 8 s das outras rotas em internet comum. Com o mesmo limite ela estourava sempre e nunca voltava.
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarApi } = require('../lib/api');

// "Rede" que entrega a resposta depois de `ms`, respeitando o cancelamento por tempo.
const lenta = (ms) => (url, op) => new Promise((ok, erro) => {
  const t = setTimeout(() => ok(new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } })), ms);
  op.signal.addEventListener('abort', () => { clearTimeout(t); erro(op.signal.reason); });
});

test('rotas de sincronização têm prazo maior que as outras (resposta grande não estoura sempre)', async () => {
  const api = criarApi({ baseUrl: 'http://nuvem.exemplo', fetch: lenta(150), timeoutMs: 50, timeoutSyncMs: 1000 });
  assert.deepEqual(await api.chamar('GET', '/v1/sync?desde=0', { token: 'x' }), { ok: true });
  assert.deepEqual(await api.chamar('POST', '/v1/sync', { token: 'x', corpo: { mudancas: [] } }), { ok: true });
  await assert.rejects(api.chamar('GET', '/v1/eu', { token: 'x' }), (e) => e.codigo === 'SEM_INTERNET');
});
