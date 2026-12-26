'use strict';
// QA 21 — computador novo aprovado pelo e-mail: se abrir a conta falhar depois que a nuvem entregou a sessão (que só é
// entregue uma vez), a tela recebe o fim da espera ("concluido": entre de novo com a senha) em vez de ficar no
// "Autorize este computador" para sempre.
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarNucleo } = require('../lib/nucleo');
const { ErroApp } = require('../lib/api');
const { pastaTemp, relogioFalso } = require('./ajuda');

test('aprovado, mas abrir a conta falhou: evento "aprovacao" com situacao concluido (a tela sai da espera)', async () => {
  const r = relogioFalso();
  const eventos = [];
  const chamadas = [];
  const api = {
    baseUrl: 'http://nuvem.falsa',
    async chamar(metodo, rota) {
      chamadas.push(rota);
      if (rota === '/v1/entrar') {
        throw new ErroApp('Aguardando', 'APARELHO_AGUARDANDO', 403, { pedido_id: 'p1', pedido_segredo: 's1', email_mascarado: 'd***@x.com', expira_em: new Date(r.agora + 1800e3).toISOString() });
      }
      // Sessão estragada (conta de outro usuário): abrir a conta aqui falha (RESPOSTA_INVALIDA).
      if (rota === '/v1/aparelhos/pedido') return { situacao: 'aprovado', sessao: { conta: { id: 'c1', usuario: 'outra.conta' } } };
      throw new ErroApp('?', 'ERRO');
    },
  };
  const n = criarNucleo({
    pastaDados: pastaTemp(), pastaDocumentos: pastaTemp(), api, chavePublicaPem: null, deviceId: 'dev-qa21-0001',
    relogio: r.relogio, temporizador: r.temporizador, intervaloAprovacaoMs: 3000, emitir: (ev, d) => eventos.push([ev, d]),
  });
  await assert.rejects(n.entrar({ usuario: 'loja.qa21', senha: 'segredo123' }), (e) => e.codigo === 'APARELHO_AGUARDANDO');
  await r.avancar(3000);
  const fim = eventos.filter(([ev]) => ev === 'aprovacao');
  assert.equal(fim.length, 1, JSON.stringify(eventos));
  assert.equal(fim[0][1].situacao, 'concluido');
  assert.equal(n._ativo(), null);
  // Não continua consultando o pedido.
  const antes = chamadas.length;
  await r.avancar(30_000);
  assert.equal(chamadas.length, antes);
  assert.deepEqual(await n.aprovacao.consultar(), { situacao: 'nenhuma' });
});
