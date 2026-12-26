'use strict';
// QA 18: data de validade do produto (opcional; ex.: mercado). Na nuvem: validação, coluna nova (com migração de banco
// antigo), mescla de 3 vias com grupo próprio, e um computador com o programa ANTIGO (que não conhece o campo) não
// pode apagar a validade dada por um computador com o programa novo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { subirNuvem } = require('./ajuda');
const { abrirBanco } = require('../lib/db');
const { validarCorte, mesclar, GRUPOS_MESCLA } = require('../lib/sync');

const CAMPOS_ANTIGOS = ['cliente', 'referencia', 'total_pecas', 'valor_peca_centavos', 'data_entrada', 'data_saida', 'saida_por', 'observacao', 'entrada_por'];
const CAMPOS = [...CAMPOS_ANTIGOS, 'data_validade'];
const baseDe = (c, campos = CAMPOS) => Object.fromEntries(campos.map((k) => [k, c[k] ?? null]));
const t0 = Date.parse('2026-12-10T12:00:00Z');
const quando = (min) => new Date(t0 + min * 60_000).toISOString();
const agora = new Date(t0 + 3600_000);

async function preparar(t, extra = {}) {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const id = crypto.randomUUID();
  const original = { id, cliente: 'Mercado Bom Preço', referencia: 'IOGURTE-1', total_pecas: 24, valor_peca_centavos: 350, data_entrada: '2026-12-01',
    data_saida: null, observacao: '', entrada_por: 'Ana', saida_por: '', alterado_por: 'Ana', criado_em: quando(0), alterado_em: quando(0), excluido: 0,
    data_validade: '2026-12-20', ...extra };
  const enviar = (mudancas) => n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas } });
  const ler = async () => (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes.find((c) => c.id === id);
  const r = await enviar([original]);
  assert.equal(r.status, 200);
  assert.equal(r.dados.rejeitadas.length, 0);
  return { n, s, id, original, enviar, ler };
}

/** Como o programa antigo manda: sem o campo data_validade (nem no corte nem na base). */
const semValidade = ({ data_validade: _v, ...c }) => c;

test('validação: data real entre 2000-01-01 e 2100-12-31; vazio/null = sem validade; pode ser antes da entrada ou vencida', () => {
  const ok = { id: crypto.randomUUID(), cliente: 'M', referencia: 'R', total_pecas: 1, valor_peca_centavos: 0, data_entrada: '2026-12-01', alterado_em: quando(0) };
  for (const v of ['2000-01-01', '2100-12-31', '2026-11-30', '2001-06-15', '2028-02-29']) assert.equal(validarCorte({ ...ok, data_validade: v }, agora).data_validade, v, v);
  for (const v of [null, '']) assert.equal(validarCorte({ ...ok, data_validade: v }, agora).data_validade, null);
  assert.equal(validarCorte(ok, agora).data_validade, undefined, 'ausente (programa antigo) fica ausente');
  for (const v of ['1999-12-31', '2101-01-01', '2026-02-29', '2026-13-01', '2026-12-32', '31/12/2026', '2026-1-5', 20261231, true, {}, ['2026-12-31'], ' 2026-12-31']) {
    assert.throws(() => validarCorte({ ...ok, data_validade: v }, agora), (e) => e.codigo === 'DADOS_INVALIDOS' && /validade/.test(e.message), String(v));
  }
});

test('GET /v1/sync devolve a validade; null quando não tem; validade inválida vai para "rejeitadas"', async (t) => {
  const { n, s, original, enviar, ler } = await preparar(t);
  assert.equal((await ler()).data_validade, '2026-12-20');
  const outro = { ...original, id: crypto.randomUUID(), data_validade: undefined };
  delete outro.data_validade;
  await enviar([outro]);
  const doOutro = (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes.find((c) => c.id === outro.id);
  assert.equal(doOutro.data_validade, null, 'sem o campo = sem validade');
  const r = await enviar([{ ...original, id: crypto.randomUUID(), data_validade: '2026-02-30' }]);
  assert.equal(r.dados.rejeitadas.length, 1);
  assert.match(r.dados.rejeitadas[0].erro, /validade/);
});

test('editar, trocar e apagar (null) a validade; exclusão limpa a validade', async (t) => {
  const { original, enviar, ler } = await preparar(t);
  await enviar([{ ...original, data_validade: '2027-01-05', alterado_em: quando(1), base: baseDe(original), rev: 1 }]);
  assert.equal((await ler()).data_validade, '2027-01-05');
  const atual = await ler();
  await enviar([{ ...atual, data_validade: null, alterado_em: quando(2), base: baseDe(atual) }]);
  assert.equal((await ler()).data_validade, null);
  await enviar([{ ...atual, data_validade: '2027-02-01', alterado_em: quando(3) }]); // sem base: última escrita vence
  assert.equal((await ler()).data_validade, '2027-02-01');
  await enviar([{ id: original.id, excluido: 1, alterado_em: quando(4) }]);
  const lapide = await ler();
  assert.equal(lapide.excluido, 1);
  assert.equal(lapide.data_validade, null);
});

test('mescla: um computador muda a validade e o outro muda outro campo (ou dá baixa) → as duas alterações ficam', async (t) => {
  const { original, enviar, ler } = await preparar(t);
  // B (cópia original) muda a observação às 12:10; A (cópia original) muda a validade às 12:05 mas só sobe depois.
  await enviar([{ ...original, observacao: 'gôndola 3', alterado_por: 'Bia', alterado_em: quando(10), base: baseDe(original) }]);
  const r = await enviar([{ ...original, data_validade: '2026-12-24', alterado_por: 'Ana', alterado_em: quando(5), base: baseDe(original) }]);
  assert.equal(r.dados.aplicadas[0].mesclada, true);
  let c = await ler();
  assert.equal(c.observacao, 'gôndola 3');
  assert.equal(c.data_validade, '2026-12-24', 'só A mexeu na validade: fica a dele, mesmo sendo mais antiga');
  // Agora B dá baixa e A (cópia de antes da baixa) troca a validade: a baixa continua e a validade nova também.
  const antes = c;
  await enviar([{ ...antes, data_saida: '2026-12-10', saida_por: 'Bia', alterado_por: 'Bia', alterado_em: quando(20), base: baseDe(antes) }]);
  await enviar([{ ...antes, data_validade: '2026-12-31', alterado_por: 'Ana', alterado_em: quando(25), base: baseDe(antes) }]);
  c = await ler();
  assert.equal(c.data_saida, '2026-12-10');
  assert.equal(c.data_validade, '2026-12-31');
  // Os dois mudaram a validade: vence a alteração mais nova.
  const b2 = c;
  await enviar([{ ...b2, data_validade: '2027-01-10', alterado_em: quando(40), base: baseDe(b2) }]);
  await enviar([{ ...b2, data_validade: '2027-01-02', alterado_em: quando(35), base: baseDe(b2) }]);
  assert.equal((await ler()).data_validade, '2027-01-10');
});

test('programa ANTIGO (sem o campo) não apaga a validade: com base (mescla) e sem base (última escrita vence)', async (t) => {
  const { original, enviar, ler } = await preparar(t);
  // Programa antigo edita a referência com a base dele (que também não tem a validade).
  const r1 = await enviar([semValidade({ ...original, referencia: 'IOGURTE-2', alterado_em: quando(5), base: baseDe(original, CAMPOS_ANTIGOS) })]);
  assert.equal(r1.status, 200);
  let c = await ler();
  assert.equal(c.referencia, 'IOGURTE-2');
  assert.equal(c.data_validade, '2026-12-20');
  // Sem base (ex.: restaurou um backup antigo): a alteração mais nova vale inteira, mas a validade fica.
  await enviar([semValidade({ ...c, observacao: 'do programa antigo', alterado_em: quando(10) })]);
  c = await ler();
  assert.equal(c.observacao, 'do programa antigo');
  assert.equal(c.data_validade, '2026-12-20');
  // Programa antigo com base e uma combinação impossível (entrada depois da saída): versão mais nova inteira, validade fica.
  await enviar([{ ...c, data_saida: '2026-12-02', saida_por: 'Bia', alterado_em: quando(20), base: baseDe(c) }]);
  c = await ler();
  await enviar([semValidade({ ...c, data_saida: null, data_entrada: '2026-12-05', alterado_em: quando(30), base: { ...baseDe(c, CAMPOS_ANTIGOS), data_saida: null, saida_por: '' } })]);
  c = await ler();
  assert.equal(c.data_validade, '2026-12-20');
  // O programa novo apagando de propósito (null) apaga.
  await enviar([{ ...c, data_validade: null, alterado_em: quando(40), base: baseDe(c) }]);
  assert.equal((await ler()).data_validade, null);
});

test('mescla (unidade): grupo próprio da validade e regras de ausente/igual', () => {
  assert.ok(GRUPOS_MESCLA.some((g) => g.length === 1 && g[0] === 'data_validade'), 'validade é um grupo só dela');
  assert.deepEqual(GRUPOS_MESCLA.flat().sort(), [...CAMPOS].sort());
  const atual = { cliente: 'M', referencia: 'R', total_pecas: 1, valor_peca_centavos: 0, data_entrada: '2026-12-01', data_saida: null, saida_por: '', observacao: 'x', entrada_por: 'A', alterado_por: 'B', alterado_em: quando(10), data_validade: '2027-01-01' };
  const base = { ...baseDe(atual), observacao: '', data_validade: null, enviados: [] };
  // Cliente (mais antigo) só mudou a validade; a nuvem mudou a observação depois.
  const m = mesclar(atual, { ...atual, observacao: '', data_validade: '2027-03-03', alterado_em: quando(5), base: { ...base, data_validade: '2027-01-01' } });
  assert.equal(m.data_validade, '2027-03-03');
  assert.equal(m.observacao, 'x');
  // Ausente no envio = não mexeu.
  const m2 = mesclar(atual, { ...semValidade(atual), referencia: 'R2', alterado_em: quando(20), base });
  assert.equal(m2.data_validade, '2027-01-01');
  assert.equal(m2.referencia, 'R2');
  // Nada mudou → null (não grava de novo).
  assert.equal(mesclar(atual, { ...atual, alterado_em: quando(20), base: { ...baseDe(atual), enviados: [] } }), null);
});

test('banco antigo (sem a coluna data_validade) ganha a coluna ao subir, e os produtos ficam sem validade', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa18-db-'));
  try {
    let db = abrirBanco(dir);
    db.prepare("INSERT INTO contas (id, nome, usuario, senha_hash, status, criado_em) VALUES ('c1', 'M', 'mercado', 'x', 'ativa', '2026-01-01')").run();
    db.exec('ALTER TABLE cortes DROP COLUMN data_validade');
    db.prepare("INSERT INTO cortes (conta_id, id, cliente, criado_em, alterado_em, rev) VALUES ('c1', 'p1', 'Loja', '2026-01-01', '2026-01-01', 1)").run();
    db.close();
    db = abrirBanco(dir);
    const colunas = db.prepare("SELECT name FROM pragma_table_info('cortes')").all().map((c) => c.name);
    assert.ok(colunas.includes('data_validade'));
    assert.equal(db.prepare("SELECT data_validade FROM cortes WHERE id = 'p1'").get().data_validade, null);
    db.close();
    // Abrir de novo não falha (migração só uma vez).
    abrirBanco(dir).close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
