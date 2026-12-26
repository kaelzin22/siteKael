'use strict';
// QA rodada 5: nuvem restaurada de um backup que perdeu uma exclusão já confirmada. O corte voltava "vivo" para
// todos os computadores (a memória de exclusões só barrava o "Carregar backup"); agora a exclusão sobe de novo.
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


test('nuvem restaurada perdeu a exclusão confirmada: o corte não volta, a exclusão sobe de novo', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A');
  const B = computador(nuvem, 'B');
  t.after(() => Promise.all([A.nucleo.encerrar(), B.nucleo.encerrar()]));
  await A.nucleo.registrar({ nome: 'Conta', usuario: 'qa6exclui', senha: 'segredo1' });
  const contaId = A.nucleo._ativo().conta.dados.conta.id;
  await nuvem.liberar(contaId);
  await A.nucleo.estadoLogin();
  const p = await A.nucleo.perfis.criar('Ana');
  await A.nucleo.perfis.escolher(p.id);
  const x = await A.nucleo.cortes.criar(CORTE('X'));
  await A.nucleo.sync.agora();
  // "backup" da nuvem tirado aqui: X vivo
  const foto = nuvem.db.prepare('SELECT * FROM cortes WHERE id = ?').get(x.id);
  const revFoto = nuvem.db.prepare('SELECT rev_atual FROM contas WHERE id = ?').get(contaId).rev_atual;
  // B (outro computador) edita X depois (horário mais novo) e A exclui: a exclusão vence.
  await B.nucleo.entrar({ usuario: 'qa6exclui', senha: 'segredo1' });
  await B.nucleo.perfis.escolher(p.id);
  await B.nucleo.sync.agora();
  await A.nucleo.cortes.excluir(x.id);
  await A.nucleo.sync.agora();
  await B.nucleo.sync.agora();
  assert.equal(nuvem.db.prepare('SELECT excluido FROM cortes WHERE id = ?').get(x.id).excluido, 1);
  assert.deepEqual(await B.nucleo.cortes.pesquisar({}), []);

  // Restauração: a nuvem volta ao backup (X vivo, com horário até mais novo que a exclusão).
  nuvem.db.prepare(`UPDATE cortes SET excluido = 0, cliente = ?, referencia = ?, total_pecas = ?, valor_peca_centavos = ?,
    data_entrada = ?, alterado_em = ?, rev = ? WHERE id = ?`)
    .run(foto.cliente, foto.referencia, foto.total_pecas, foto.valor_peca_centavos, foto.data_entrada, '2099-01-01T00:00:00.000Z', foto.rev, x.id);
  nuvem.db.prepare('UPDATE contas SET rev_atual = ? WHERE id = ?').run(revFoto, contaId);

  await B.nucleo.sync.agora(); // reset: X chega "vivo"
  assert.deepEqual(await B.nucleo.cortes.pesquisar({}), [], 'excluído não reaparece');
  await B.nucleo.sync.agora(); // a exclusão sobe de novo
  await A.nucleo.sync.agora();
  assert.deepEqual(await A.nucleo.cortes.pesquisar({}), []);
  assert.equal(nuvem.db.prepare('SELECT excluido FROM cortes WHERE id = ?').get(x.id).excluido, 1, 'nuvem com a exclusão de novo');
  assert.equal(B.nucleo._ativo().conta.dados.outbox.length, 0);
  assert.equal(A.nucleo._ativo().conta.dados.outbox.length, 0);
});
