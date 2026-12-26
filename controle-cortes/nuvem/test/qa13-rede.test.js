'use strict';
// QA rodada 13: ataques pela rede (pedido interrompido) e a mescla com versões enviadas sem resposta (`base.enviados`).
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const crypto = require('node:crypto');
const { subirNuvem, novoCorte } = require('./ajuda');

test('pedido interrompido no meio do corpo (qualquer um, sem login) não vai para o log como "Erro interno"', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const logs = [];
  const original = console.error;
  console.error = (...a) => logs.push(a.map(String).join(' '));
  t.after(() => { console.error = original; });
  const interromper = (cabecalhos, inicio) => new Promise((resolve) => {
    const sock = net.connect(n.porta, '127.0.0.1', () => {
      sock.write(cabecalhos + '\r\n\r\n' + inicio);
      setTimeout(() => sock.destroy(), 100);
    });
    sock.on('error', () => {});
    sock.on('close', resolve);
  });
  await interromper('POST /v1/entrar HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 500', '{"usuario":"a');
  await interromper(`POST /v1/sync HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${s.access_token}\r\nContent-Length: 5000`, '{"mudancas":[');
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(logs, []);
  // O servidor segue respondendo normalmente.
  assert.equal((await n.chamar('GET', '/v1/eu', { token: s.access_token })).status, 200);
});

const CAMPOS = ['cliente', 'referencia', 'total_pecas', 'valor_peca_centavos', 'data_entrada', 'data_saida', 'saida_por', 'observacao', 'entrada_por'];
const versao = (c) => Object.fromEntries(CAMPOS.map((k) => [k, c[k] ?? null]));

test('mescla: o que a nuvem tem igual a uma versão que ESTE computador mandou (resposta perdida) não conta como mudança do outro lado', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const enviar = async (mudancas) => (await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas } })).dados;
  const quando = (min) => new Date(Date.now() - 3600_000 + min * 60_000).toISOString();
  const v1 = novoCorte({ referencia: 'R1', alterado_em: quando(0), criado_em: quando(0) });
  const r1 = await enviar([v1]);
  const base = { ...versao(v1) };
  // A (com a base R1) manda R2: a nuvem grava, a resposta se perde.
  const tentativa = { ...v1, referencia: 'R2', alterado_em: quando(10), rev: r1.aplicadas[0].rev, base };
  await enviar([tentativa]);
  // B muda só a observação, depois.
  const atual = (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes[0];
  await enviar([{ ...atual, observacao: 'conferido', alterado_em: quando(30), base: versao(atual) }]);
  // A corrigiu de novo (R3, antes da observação de B) e manda com a base antiga + a versão que já tinha mandado.
  const r = await enviar([{ ...v1, referencia: 'R3', alterado_em: quando(20), rev: r1.aplicadas[0].rev, base: { ...base, enviados: [versao(tentativa)] } }]);
  assert.equal(r.aplicadas[0].atual.referencia, 'R3', 'só A mexeu na referência: vale a última edição dele');
  assert.equal(r.aplicadas[0].atual.observacao, 'conferido');
  // Voltou ao valor da base depois da tentativa perdida: a volta também vale.
  const r4 = await enviar([{ ...v1, referencia: 'R1', alterado_em: quando(25), rev: r1.aplicadas[0].rev, base: { ...base, enviados: [versao(tentativa), versao({ ...tentativa, referencia: 'R3' })] } }]);
  assert.equal(r4.aplicadas[0].atual.referencia, 'R1');
  // Sem `enviados` (app antigo) continua a regra de antes: os dois lados mudaram, vence o mais novo (a nuvem).
  const v5 = novoCorte({ referencia: 'R1', alterado_em: quando(0), criado_em: quando(0) });
  const r5 = await enviar([v5]);
  await enviar([{ ...v5, referencia: 'R2', alterado_em: quando(10), rev: r5.aplicadas[0].rev, base: versao(v5) }]);
  const a5 = (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes.find((c) => c.id === v5.id);
  await enviar([{ ...a5, observacao: 'x', alterado_em: quando(30), base: versao(a5) }]);
  const r6 = await enviar([{ ...v5, referencia: 'R3', alterado_em: quando(20), rev: r5.aplicadas[0].rev, base: versao(v5) }]);
  assert.equal(r6.aplicadas[0].atual.referencia, 'R2');
});

test('mescla: `base.enviados` estragado (tipos errados, lixo, lista enorme) é ignorado sem erro', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const enviar = async (mudancas) => n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas } });
  const v = novoCorte();
  const r0 = await enviar([v]);
  for (const enviados of ['x', 1, null, {}, [null, 1, 'x', [], { cliente: 'a' }, { __proto__: { cliente: 'b' } }], Array.from({ length: 400 }, () => versao(v))]) {
    const r = await enviar([{ ...v, id: v.id, observacao: crypto.randomUUID(), alterado_em: new Date().toISOString(), rev: r0.dados.aplicadas[0].rev, base: { ...versao(v), enviados } }]);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(r.dados.rejeitadas.length, 0);
  }
});
