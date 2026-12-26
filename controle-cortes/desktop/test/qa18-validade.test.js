'use strict';
// QA 18: data de validade do produto (opcional; ex.: mercado) no programa do computador: validação, registrar/
// editar/apagar, sincronização entre 2 computadores por uma nuvem de verdade (com mescla campo a campo), programa
// antigo sem o campo, backup (exportar/importar, backup antigo) e os grupos da mescla iguais nos dois lados.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { validarCampos, hojeLocal, somarMeses } = require('../lib/corte');
const { criarStore, GRUPOS_MESCLA, CAMPOS_MESCLA } = require('../lib/store');
const { criarSincronizador } = require('../lib/sync');
const { montarConteudo, lerArquivoBackup } = require('../lib/backup');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { emitirLicenca } = require('../../nuvem/lib/licenca');
const nuvemSync = require('../../nuvem/lib/sync');
const { subirNuvem } = require('../../nuvem/test/ajuda');
const { pastaTemp, cofreFalso } = require('./ajuda');

const hoje = hojeLocal();
const NOVO = { cliente: 'Mercado Bom Preço', referencia: 'LEITE-1L', total_pecas: 12, valor_peca_centavos: 499, data_entrada: hoje };

test('validação: data real entre 2000 e 2100, opcional, pode ser antes da entrada ou já vencida', () => {
  for (const v of ['2000-01-01', '2100-12-31', '2001-03-04', '2028-02-29', somarMeses(hoje, -30)]) assert.equal(validarCampos({ ...NOVO, data_validade: v }).data_validade, v, v);
  for (const v of [undefined, null, '']) assert.equal(validarCampos({ ...NOVO, data_validade: v }).data_validade, null);
  for (const v of ['1999-12-31', '2101-01-01', '2027-02-29', '2026-13-01', '2026-12-32', '31/12/2026', '2026-1-1', 20261231, {}, true]) {
    assert.throws(() => validarCampos({ ...NOVO, data_validade: v }), (e) => e.codigo === 'DADOS_INVALIDOS' && e.message === 'Data de validade inválida.', String(v));
  }
});

test('registrar com e sem validade; editar: colocar, trocar e apagar (null ou ""); editar outro campo mantém; baixa mantém', () => {
  const conta = criarStore({ pastaBase: pastaTemp('cc-qa18-'), cofre: cofreFalso }).criar('qa18a');
  const sem = conta.criar(NOVO, 'Ana');
  assert.equal(sem.data_validade, null);
  const com = conta.criar({ ...NOVO, data_validade: '2026-01-01' }, 'Ana'); // já vencido: pode
  assert.equal(com.data_validade, '2026-01-01');
  assert.equal(conta.editar(sem.id, { data_validade: '2027-05-05' }, 'Bia').data_validade, '2027-05-05');
  assert.equal(conta.editar(sem.id, { data_validade: '2027-06-06' }, 'Bia').data_validade, '2027-06-06');
  assert.equal(conta.editar(sem.id, { observacao: 'gôndola 2' }, 'Bia').data_validade, '2027-06-06', 'não mandar o campo não apaga');
  assert.equal(conta.editar(sem.id, { data_validade: null }, 'Bia').data_validade, null);
  assert.equal(conta.editar(com.id, { data_validade: '' }, 'Bia').data_validade, null);
  conta.editar(com.id, { data_validade: '2027-01-01' }, 'Bia');
  assert.equal(conta.darBaixa(com.id, hoje, 'Bia').data_validade, '2027-01-01');
  assert.equal(conta.desfazerBaixa(com.id, 'Bia').data_validade, '2027-01-01');
  assert.throws(() => conta.editar(com.id, { data_validade: '2026-02-30' }, 'Bia'), /validade/);
  assert.equal(conta.dados.cortes[com.id].data_validade, '2027-01-01', 'validade inválida não muda nada');
  // Na listagem do estoque e na pesquisa a validade vem junto.
  assert.ok(conta.listarEstoque().every((c) => 'data_validade' in c));
});

// ---------- núcleo (regras da tela: a validade não segue a regra dos 12 meses da entrada) ----------
const chaves = crypto.generateKeyPairSync('ed25519');
function montarNucleo() {
  const contaId = crypto.randomUUID(), deviceId = crypto.randomUUID();
  const perfil = { id: crypto.randomUUID(), nome: 'Ana' };
  const licenca = () => emitirLicenca({ conta_id: contaId, perfil_id: null, device_id: deviceId, status: 'ativa',
    valido_ate: new Date(Date.now() + 30 * 86400_000).toISOString(), emitido_em: new Date().toISOString() }, chaves.privateKey);
  const conta = { id: contaId, nome: 'Mercado', usuario: 'mercado', status: 'ativa', pago_ate: '2999-01-01', super_admin: false };
  let rev = 0;
  const fetch = async (url, op) => {
    const u = new URL(url); const rota = u.pathname; const corpo = op.body ? JSON.parse(op.body) : undefined;
    let r = { ok: true };
    if (['/v1/entrar', '/v1/registrar', '/v1/renovar'].includes(rota)) r = { access_token: 'a', refresh_token: 'r'.repeat(64), conta, perfis: [perfil], licenca: licenca() };
    else if (rota === '/v1/eu') r = { conta, perfis: [perfil], licenca: licenca() };
    else if (rota === '/v1/sync' && op.method === 'GET') r = { cortes: [], rev_atual: rev, reset: false, mais: false };
    else if (rota === '/v1/sync') r = { aplicadas: corpo.mudancas.map((c) => ({ id: c.id, rev: ++rev })), rejeitadas: [], rev_atual: rev };
    else if (rota === '/v1/perfis') r = [perfil];
    return new Response(JSON.stringify(r), { status: 200 });
  };
  const nucleo = criarNucleo({
    pastaDados: pastaTemp(), pastaDocumentos: pastaTemp('cc-docs-'), cofre: cofreFalso, api: criarApi({ baseUrl: 'http://nuvem.teste', fetch }),
    chavePublicaPem: chaves.publicKey.export({ type: 'spki', format: 'pem' }), deviceId, intervaloSyncMs: 3600_000, esperaBackupMs: 5, intervaloPagamentoMs: 3600_000, dialogos: {},
  });
  return { nucleo, perfil };
}

test('núcleo: validade antiga (mais de 12 meses) ou futura é aceita; a regra dos 12 meses continua só para a entrada', async (t) => {
  const { nucleo, perfil } = montarNucleo();
  t.after(() => nucleo.encerrar());
  await nucleo.entrar({ usuario: 'mercado', senha: 'segredo123' });
  await nucleo.perfis.escolher(perfil.id);
  const velho = await nucleo.cortes.criar({ ...NOVO, data_validade: '2001-01-01' });
  assert.equal(velho.data_validade, '2001-01-01');
  assert.equal((await nucleo.cortes.criar({ ...NOVO, data_validade: '2099-12-31' })).data_validade, '2099-12-31');
  await assert.rejects(nucleo.cortes.criar({ ...NOVO, data_entrada: somarMeses(hoje, -13) }), /12 meses/);
  await assert.rejects(nucleo.cortes.criar({ ...NOVO, data_validade: '1999-01-01' }), (e) => e.codigo === 'DADOS_INVALIDOS' && /validade/.test(e.message));
  const ed = await nucleo.cortes.editar(velho.id, { data_validade: '2030-03-03' });
  assert.equal(ed.data_validade, '2030-03-03');
  assert.equal((await nucleo.cortes.editar(velho.id, { data_validade: null })).data_validade, null);
  const lista = await nucleo.estoque.listar();
  assert.ok(lista.some((c) => c.id === velho.id && c.data_validade === null));
});

// ---------- dois computadores pela nuvem de verdade ----------
const off = () => Object.assign(new Error('off'), { codigo: 'SEM_INTERNET' });
function computador(n, sessao, nome, inicioMs) {
  const relogio = { ms: inicioMs };
  const conta = criarStore({ pastaBase: pastaTemp('cc-qa18-'), cofre: cofreFalso, relogio: () => new Date(relogio.ms) }).criar('qa18' + nome);
  const X = { conta, relogio, offline: false };
  const chamar = async (metodo, rota, corpo) => {
    if (X.offline) throw off();
    const r = await n.chamar(metodo, rota, { token: sessao.access_token, corpo });
    if (r.status !== 200) throw Object.assign(new Error(JSON.stringify(r.dados)), { codigo: r.dados.codigo });
    return r.dados;
  };
  X.sync = criarSincronizador({ chamar, conta, intervaloMs: 3600_000 });
  return X;
}
async function nuvemPronta(t) {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  return { n, s, daNuvem: async (id) => (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes.find((c) => c.id === id) };
}

test('sincroniza entre 2 computadores: registrar com validade, trocar e apagar chegam no outro', async (t) => {
  const { n, s, daNuvem } = await nuvemPronta(t);
  const inicio = Date.now() - 3600_000;
  const A = computador(n, s, 'a', inicio), B = computador(n, s, 'b', inicio);
  const c = A.conta.criar({ ...NOVO, data_validade: '2027-01-15' }, 'Ana');
  await A.sync.agora(); await B.sync.agora();
  assert.equal(B.conta.dados.cortes[c.id].data_validade, '2027-01-15');
  B.relogio.ms += 10_000; B.conta.editar(c.id, { data_validade: '2027-02-01' }, 'Bia'); await B.sync.agora(); await A.sync.agora();
  assert.equal(A.conta.dados.cortes[c.id].data_validade, '2027-02-01');
  A.relogio.ms += 20_000; A.conta.editar(c.id, { data_validade: null }, 'Ana'); await A.sync.agora(); await B.sync.agora();
  assert.equal(B.conta.dados.cortes[c.id].data_validade, null);
  assert.equal((await daNuvem(c.id)).data_validade, null);
});

test('mescla: A muda a validade sem internet enquanto B muda a observação e dá baixa → tudo fica', async (t) => {
  const { n, s, daNuvem } = await nuvemPronta(t);
  const inicio = Date.now() - 3600_000;
  const A = computador(n, s, 'a', inicio), B = computador(n, s, 'b', inicio);
  const c = A.conta.criar({ ...NOVO, data_validade: '2027-01-15' }, 'Ana');
  await A.sync.agora(); await B.sync.agora();
  A.offline = true;
  A.relogio.ms += 10_000; A.conta.editar(c.id, { data_validade: '2027-03-01' }, 'Ana');
  B.relogio.ms += 30_000; B.conta.editar(c.id, { observacao: 'conferido' }, 'Bia'); B.conta.darBaixa(c.id, hoje, 'Bia'); await B.sync.agora();
  A.offline = false; await A.sync.agora(); await B.sync.agora();
  const nuvem = await daNuvem(c.id);
  assert.equal(nuvem.data_validade, '2027-03-01', 'só A mexeu na validade (e antes): fica a dele');
  assert.equal(nuvem.observacao, 'conferido');
  assert.equal(nuvem.data_saida, hoje);
  for (const X of [A, B]) {
    assert.equal(X.conta.dados.cortes[c.id].data_validade, '2027-03-01');
    assert.equal(X.conta.dados.cortes[c.id].observacao, 'conferido');
    assert.equal(X.conta.dados.cortes[c.id].data_saida, hoje);
    assert.equal(X.conta.dados.outbox.length, 0);
  }
  // E o contrário: B muda a validade, A (sem internet) muda a referência depois.
  A.offline = true;
  B.relogio.ms += 10_000; B.conta.editar(c.id, { data_validade: '2027-04-04' }, 'Bia'); await B.sync.agora();
  A.relogio.ms += 60_000; A.conta.editar(c.id, { referencia: 'LEITE-2L' }, 'Ana');
  A.offline = false; await A.sync.agora(); await B.sync.agora();
  assert.equal((await daNuvem(c.id)).data_validade, '2027-04-04');
  assert.equal(A.conta.dados.cortes[c.id].data_validade, '2027-04-04');
  assert.equal(B.conta.dados.cortes[c.id].referencia, 'LEITE-2L');
});

test('computador com o programa ANTIGO (não manda a validade) não apaga a validade do programa novo', async (t) => {
  const { n, s, daNuvem } = await nuvemPronta(t);
  const inicio = Date.now() - 3600_000;
  const A = computador(n, s, 'a', inicio);
  const c = A.conta.criar({ ...NOVO, data_validade: '2027-01-15' }, 'Ana');
  await A.sync.agora();
  const naNuvem = await daNuvem(c.id);
  // O programa antigo guardava só os campos que conhecia e mandava a base sem a validade.
  const ANTIGOS = ['cliente', 'referencia', 'total_pecas', 'valor_peca_centavos', 'data_entrada', 'data_saida', 'saida_por', 'observacao', 'entrada_por'];
  const { data_validade: _v, ...antigo } = naNuvem;
  const r = await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [{
    ...antigo, observacao: 'do programa antigo', alterado_em: new Date().toISOString(), base: Object.fromEntries(ANTIGOS.map((k) => [k, naNuvem[k] ?? null])) }] } });
  assert.equal(r.status, 200);
  const depois = await daNuvem(c.id);
  assert.equal(depois.observacao, 'do programa antigo');
  assert.equal(depois.data_validade, '2027-01-15');
  await A.sync.agora();
  assert.equal(A.conta.dados.cortes[c.id].observacao, 'do programa antigo');
  assert.equal(A.conta.dados.cortes[c.id].data_validade, '2027-01-15');
});

test('backup: exporta e importa a validade; backup antigo (sem o campo) importa sem validade; inválida conta como inválido', () => {
  const pasta = pastaTemp('cc-qa18-bk-');
  const conta = criarStore({ pastaBase: pastaTemp('cc-qa18-'), cofre: cofreFalso }).criar('qa18bk');
  const com = conta.criar({ ...NOVO, data_validade: '2027-08-08' }, 'Ana');
  const sem = conta.criar({ ...NOVO, referencia: 'PAO' }, 'Ana');
  const json = JSON.parse(montarConteudo('qa18bk', conta.todosVivos()));
  assert.equal(json.cortes.find((c) => c.id === com.id).data_validade, '2027-08-08');
  assert.equal(json.cortes.find((c) => c.id === sem.id).data_validade, null);
  const arq = path.join(pasta, 'b.json');
  fs.writeFileSync(arq, JSON.stringify(json));
  const lido = lerArquivoBackup(arq);
  assert.equal(lido.cortes.find((c) => c.id === com.id).data_validade, '2027-08-08');
  // Importar numa conta nova mantém.
  const outra = criarStore({ pastaBase: pastaTemp('cc-qa18-'), cofre: cofreFalso }).criar('qa18bk');
  outra.importar(lido.cortes);
  assert.equal(outra.dados.cortes[com.id].data_validade, '2027-08-08');
  // Backup de antes desta versão: sem o campo.
  const antigo = { ...json, cortes: json.cortes.map(({ data_validade: _x, ...c }) => c) };
  fs.writeFileSync(arq, JSON.stringify(antigo));
  const lidoAntigo = lerArquivoBackup(arq);
  assert.equal(lidoAntigo.invalidos, 0);
  assert.ok(lidoAntigo.cortes.every((c) => c.data_validade === null));
  // Validade estragada no arquivo: aquele produto não entra (o resto sim).
  const ruim = { ...json, cortes: json.cortes.map((c) => (c.id === com.id ? { ...c, data_validade: '2027-02-30' } : c)) };
  fs.writeFileSync(arq, JSON.stringify(ruim));
  const lidoRuim = lerArquivoBackup(arq);
  assert.equal(lidoRuim.invalidos, 1);
  assert.equal(lidoRuim.cortes.length, 1);
});

test('mescla de 3 vias: os mesmos grupos no computador e na nuvem, com a validade num grupo só dela', () => {
  assert.deepEqual(GRUPOS_MESCLA, nuvemSync.GRUPOS_MESCLA);
  assert.deepEqual([...CAMPOS_MESCLA].sort(), GRUPOS_MESCLA.flat().sort());
  assert.ok(GRUPOS_MESCLA.some((g) => g.length === 1 && g[0] === 'data_validade'));
});
