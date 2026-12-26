'use strict';
// QA 24 — estorno/contestação do pagamento no app (núcleo) contra a nuvem REAL em processo: na próxima sincronização o
// app trava com a mensagem "Pagamento estornado. Para continuar usando, faça um novo pagamento." (também sem internet,
// pela licença assinada); pagar de novo libera com os dados.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso, redeControlavel, relogioFalso, esperar } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda');

const MSG = 'Pagamento estornado. Para continuar usando, faça um novo pagamento.';
const T0 = Date.parse('2026-12-26T15:00:00.000Z');
const CORTE = (referencia) => ({ cliente: 'Loja', referencia, total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-26' });
const recusa = (p, codigo, msg) => assert.rejects(p, (e) => {
  assert.equal(e.codigo, codigo, e.message);
  if (msg !== undefined) assert.equal(e.message, msg);
  return true;
});

test('estorno: o app trava na próxima sincronização, com a mensagem do estorno (também sem internet); pagar de novo libera', async (t) => {
  const rel = relogioFalso(T0);
  const dataDir = pastaTemp('cc-qa24-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE,
      dataDir, adminUsuario: 'admin.qa', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok',
      limiteEntrar: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6, limitePagamento: 1e6, limiteSenhaAdmin: 1e6,
      agora: () => new Date(rel.agora),
    });
  } finally { console.log = log; console.warn = aviso; }
  const base = `http://127.0.0.1:${await nuvem.escutar(0)}`;
  const chavePublicaPem = fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8');
  const rede = redeControlavel();
  const nucleo = criarNucleoTeste({
    pastaDados: pastaTemp('cc-qa24-ud-'), pastaDocumentos: pastaTemp('cc-qa24-docs-'), cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: base, fetch: rede.fetch, timeoutMs: 3000 }),
    chavePublicaPem, deviceId: crypto.randomUUID(), deviceNome: 'PC-A',
    relogio: rel.relogio, temporizador: rel.temporizador, emitir: () => {},
    intervaloSyncMs: 1e9, intervaloPagamentoMs: 1e9, esperaBackupMs: 1e9,
  });
  t.after(async () => {
    rede.offline = true;
    await Promise.race([nucleo.encerrar(), esperar(300)]);
    await nuvem.fechar();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  await nucleo.registrar({ nome: 'Loja Estorno', usuario: 'lojaestorno', senha: 'segredo1' });
  await nucleo.sync.agora(); // a rodada que a abertura começou termina
  await rel.avancar(1000); // (relógio falso parado: a licença nova precisa ser emitida depois da guardada)
  await nucleo.pagamento.simular();
  let est = await nucleo.estadoLogin();
  assert.equal(est.precisaPagar, false);
  const p = await nucleo.perfis.criar('Ana');
  await nucleo.perfis.escolher(p.id);
  await nucleo.cortes.criar(CORTE('E-1'));
  assert.equal((await nucleo.sync.agora()).erro, null);

  // o cliente pede o estorno: o Asaas avisa a nuvem
  const { pagamento_id: pid } = nuvem.ctx.db.prepare('SELECT pagamento_id FROM pagamentos').get();
  await rel.avancar(1000);
  const r = await fetch(base + '/v1/webhooks/asaas', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'asaas-access-token': 'tok' },
    body: JSON.stringify({ id: 'evt_estorno', event: 'PAYMENT_REFUNDED', payment: { id: pid, value: 89.9 } }),
  });
  assert.equal(r.status, 200);

  // próxima sincronização (a cada 30 s): 402 → o app busca a licença nova (já vencida) e trava
  assert.equal((await nucleo.sync.agora()).erro, 'ASSINATURA_INATIVA');
  est = await nucleo.estadoLogin();
  assert.equal(est.precisaPagar, true);
  assert.equal(est.conta.estornado, true);
  assert.equal(est.conta.teste_acabou, false);
  await recusa(nucleo.cortes.criar(CORTE('E-2')), 'ASSINATURA_INATIVA', MSG);

  // sem internet: continua travado e com a mesma mensagem (vem da licença assinada)
  rede.offline = true;
  await rel.avancar(60_000);
  est = await nucleo.estadoLogin();
  assert.equal(est.precisaPagar, true);
  assert.equal(est.conta.estornado, true);
  await recusa(nucleo.cortes.pesquisar({}), 'ASSINATURA_INATIVA', MSG);

  // paga de novo: libera, com os dados
  rede.offline = false;
  await rel.avancar(1000);
  await nucleo.pagamento.simular();
  est = await nucleo.estadoLogin();
  assert.equal(est.precisaPagar, false);
  assert.equal(est.conta.estornado, false);
  assert.deepEqual((await nucleo.cortes.pesquisar({})).map((c) => c.referencia), ['E-1']);
});
