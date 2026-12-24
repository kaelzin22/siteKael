'use strict';
// QA rodada 2: sessão com a nuvem no app (criarSessao).
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarSessao } = require('../lib/nucleo');
const { ErroApp } = require('../lib/api');

function contaFalsa() {
  return { dados: { licenca: 'LIC' }, refresh: 'r1', lerRefresh() { return this.refresh; }, guardarRefresh(t) { this.refresh = t; }, salvar() {} };
}

test('401 em JSON sem os códigos da nuvem (proxy) não apaga a sessão nem a licença', async () => {
  const api = { chamar: async () => { throw new ErroApp('Unauthorized', 'ERRO', 401); } };
  const conta = contaFalsa();
  let encerrou = 0;
  const s = criarSessao({ api, conta, deviceId: 'd', aoAtualizar: () => {}, aoEncerrar: () => { encerrou++; } });
  const e = await s.chamar('GET', '/v1/eu').catch((x) => x);
  assert.equal(e.status, 401);
  assert.equal(conta.refresh, 'r1', 'a sessão guardada continua');
  assert.equal(conta.dados.licenca, 'LIC', 'a licença continua');
  assert.equal(encerrou, 0);
});

for (const codigo of ['SESSAO_INVALIDA', 'SESSAO_REVOGADA']) {
  test(`401 ${codigo} da nuvem encerra a sessão e apaga a licença`, async () => {
    const api = { chamar: async () => { throw new ErroApp('Sessão encerrada.', codigo, 401); } };
    const conta = contaFalsa();
    let encerrou = 0;
    const s = criarSessao({ api, conta, deviceId: 'd', aoAtualizar: () => {}, aoEncerrar: () => { encerrou++; } });
    const e = await s.chamar('GET', '/v1/eu').catch((x) => x);
    assert.equal(e.codigo, 'SESSAO_EXPIRADA');
    assert.equal(conta.refresh, null);
    assert.equal(conta.dados.licenca, null);
    assert.equal(encerrou, 1);
  });
}
