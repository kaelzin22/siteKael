'use strict';
// QA rodada 6: "um computador = uma sessão" com o encerramento adiado para o primeiro uso da sessão nova.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');

const entrar = (n, usuario, device_id, senha = 'segredo123') =>
  n.chamar('POST', '/v1/entrar', { corpo: { usuario, senha, device_id, device_nome: 'PC' } });

test('pasta clonada: um login extra nunca usado não deixa original e clone online juntos', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const d1 = n.novoDevice();
  const s = await n.registrar({ device_id: d1 });
  await n.liberar(s.conta.id);
  const original = (await entrar(n, s.conta.usuario, d1)).dados;
  assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: original.access_token })).status, 200);
  // Clone entra com a senha (sessão nova, ainda não usada)...
  const clone = (await entrar(n, s.conta.usuario, d1)).dados;
  // ...e um terceiro login no mesmo device_id é feito e jogado fora (só para "tirar" a vez do clone).
  assert.equal((await entrar(n, s.conta.usuario, d1)).status, 200);
  const usoClone = await n.chamar('GET', '/v1/sync?desde=0', { token: clone.access_token });
  const usoOriginal = await n.chamar('GET', '/v1/sync?desde=0', { token: original.access_token });
  assert.ok(!(usoClone.status === 200 && usoOriginal.status === 200),
    `original (${usoOriginal.status}) e clone (${usoClone.status}) não podem usar a conta juntos`);
  // A sessão antiga continua viva (login cuja resposta se perdeu não derruba o programa).
  assert.equal(usoOriginal.status, 200);
});
