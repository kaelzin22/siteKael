'use strict';
// QA rodada 2: nuvem restaurada de um backup (voltou no tempo). O app À FRENTE recebe reset, mas não pode
// apagar o que já tinha enviado e a nuvem perdeu: sobe de novo. Reset por retenção continua apagando.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

async function subir() {
  const dataDir = pastaTemp('cc-qa3-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE,
      dataDir, adminUsuario: 'admin.qa3', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok',
      limiteEntrar: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6, limitePagamento: 1e6,
      limiteSenhaAdmin: 1e6, limiteEntrarErrosIp: 1e6,
    });
  } finally { console.log = log; console.warn = aviso; }
  const base = `http://127.0.0.1:${await nuvem.escutar(0)}`;
  const api = criarApiTeste({ baseUrl: base });
  const adm = await api.chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.qa3', senha: 'senha-admin', device_id: crypto.randomUUID() } });
  return {
    base, db: nuvem.ctx.db,
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'),
    liberar: (contaId) => api.chamar('PUT', '/v1/admin/clientes/' + contaId, { token: adm.access_token, corpo: { acao: 'mais_um_mes', senha: 'senha-admin' } }),
    async fechar() { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}

function computador(nuvem, nome) {
  const nucleo = criarNucleoTeste({
    pastaDados: pastaTemp('cc-qa3-ud-'), pastaDocumentos: pastaTemp('cc-qa3-docs-'), cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: nuvem.base, timeoutMs: 3000 }),
    chavePublicaPem: nuvem.chavePublicaPem, deviceId: crypto.randomUUID(), deviceNome: nome,
    intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000, esperaBackupMs: 20,
  });
  return { nucleo };
}

const CORTE = (referencia) => ({ cliente: 'Loja', referencia, total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01' });

test('nuvem restaurada de backup antigo: o computador à frente sobe de novo o que ela perdeu (não apaga)', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A');
  const B = computador(nuvem, 'B');
  t.after(() => Promise.all([A.nucleo.encerrar(), B.nucleo.encerrar()]));
  await A.nucleo.registrar({ nome: 'Conta', usuario: 'qa3restaura', senha: 'segredo1' });
  const contaId = A.nucleo._ativo().conta.dados.conta.id;
  await nuvem.liberar(contaId);
  await A.nucleo.estadoLogin();
  const p = await A.nucleo.perfis.criar('Ana');
  await A.nucleo.perfis.escolher(p.id);

  const x = await A.nucleo.cortes.criar(CORTE('X'));
  await A.nucleo.sync.agora();
  // "backup" da nuvem tirado aqui: só X (rev 1)
  const y = await A.nucleo.cortes.criar(CORTE('Y'));
  await A.nucleo.cortes.editar(x.id, { observacao: 'editado depois do backup' });
  await A.nucleo.sync.agora();
  assert.equal(A.nucleo._ativo().conta.dados.outbox.length, 0);

  // Restauração: a nuvem volta ao estado do backup (sem Y, X sem a edição, rev 1).
  nuvem.db.prepare('DELETE FROM cortes WHERE conta_id = ? AND id = ?').run(contaId, y.id);
  nuvem.db.prepare("UPDATE cortes SET observacao = '', alterado_em = criado_em, rev = 1 WHERE conta_id = ? AND id = ?").run(contaId, x.id);
  nuvem.db.prepare('UPDATE contas SET rev_atual = 1 WHERE id = ?').run(contaId);

  await A.nucleo.sync.agora(); // recebe reset: Y e a edição de X voltam para a fila em vez de sumirem
  let lista = await A.nucleo.cortes.pesquisar({});
  assert.deepEqual(lista.map((c) => c.referencia).sort(), ['X', 'Y'], 'nada sumiu do computador');
  assert.equal(lista.find((c) => c.id === x.id).observacao, 'editado depois do backup');
  await A.nucleo.sync.agora(); // sobe de novo
  assert.equal(A.nucleo._ativo().conta.dados.outbox.length, 0);

  // Outro computador recebe tudo da nuvem.
  await B.nucleo.entrar({ usuario: 'qa3restaura', senha: 'segredo1' });
  await B.nucleo.perfis.escolher(p.id);
  await B.nucleo.sync.agora();
  lista = await B.nucleo.cortes.pesquisar({});
  assert.deepEqual(lista.map((c) => c.referencia).sort(), ['X', 'Y']);
  assert.equal(lista.find((c) => c.id === x.id).observacao, 'editado depois do backup');
});

test('reset por retenção (app atrás) continua tirando o que a nuvem apagou', () => {
  const { criarStore } = require('../lib/store');
  const conta = criarStore({ pastaBase: pastaTemp('cc-qa3-ret-'), cofre: cofreFalso }).criar('qa3ret');
  const agora = new Date().toISOString();
  const c = { id: crypto.randomUUID(), cliente: 'L', referencia: 'R', total_pecas: 1, valor_peca_centavos: 0, data_entrada: '2026-01-01',
    data_saida: null, observacao: '', entrada_por: '', saida_por: '', alterado_por: '', criado_em: agora, alterado_em: agora, excluido: 0, rev: 5 };
  conta.dados.cortes[c.id] = c;
  conta.aplicarDoServidor([], { reset: true });
  assert.equal(conta.dados.cortes[c.id], undefined);
  assert.equal(conta.dados.outbox.length, 0);
});
