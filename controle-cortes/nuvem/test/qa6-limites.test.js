'use strict';
// QA rodada 5: "conta antes, devolve depois" do limite de senhas erradas. Uma tentativa contada no fim de
// uma janela e terminada (login certo) já na janela seguinte não pode descontar uma senha errada da janela nova.
// E o "entrar encerra a sessão anterior do computador" não pode varrer a tabela de sessões a cada login.
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarLimitador } = require('../lib/util');

test('devolver não desconta da janela seguinte (virada da janela com logins em andamento)', (t) => {
  let agora = 1_000_000;
  t.mock.method(Date, 'now', () => agora);
  const lim = criarLimitador({ maximo: 3, janelaMs: 1000 });
  // Fim da janela 1: 3 logins CERTOS começam (contados antes da conferência assíncrona).
  const fichas = [lim('x'), lim('x'), lim('x')];
  agora += 1500; // virou a janela enquanto o scrypt rodava
  // Janela 2: o atacante erra 3 senhas (o máximo)...
  lim('x'); lim('x'); lim('x');
  // ...e os 3 logins certos terminam e "devolvem".
  for (const f of fichas) lim.devolver('x', f);
  assert.throws(() => lim.conferir('x'), (e) => e.codigo === 'MUITAS_TENTATIVAS', 'a 4ª senha errada da janela 2 é barrada');
});

test('devolver na mesma janela continua descontando', (t) => {
  let agora = 5_000_000;
  t.mock.method(Date, 'now', () => agora);
  const lim = criarLimitador({ maximo: 2, janelaMs: 1000 });
  const f1 = lim('y'); const f2 = lim('y');
  assert.throws(() => lim.conferir('y'));
  agora += 10;
  lim.devolver('y', f1); lim.devolver('y', f2);
  lim.conferir('y'); // não lança
});

test('entrar de novo encerra as sessões do computador pelo índice (sem varrer a tabela de sessões)', async () => {
  const { subirNuvem } = require('./ajuda');
  const n = await subirNuvem();
  try {
    const plano = n.nuvem.ctx.db.prepare('EXPLAIN QUERY PLAN UPDATE sessoes SET revogado = 1 WHERE aparelho_id = ? AND familia <> ? AND revogado = 0').all('x', 'y');
    assert.ok(plano.some((l) => /idx_sessoes_aparelho/.test(l.detail)), JSON.stringify(plano));
  } finally { await n.fechar(); }
});
