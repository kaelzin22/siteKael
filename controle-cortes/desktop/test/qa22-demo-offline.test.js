'use strict';
// QA 22: a demonstração (renderer/mock-cc.js) sem internet (?offline=1) não pode "fazer" o que o programa de verdade
// só faz na nuvem. Antes, sem internet, a demonstração criava/renomeava/excluía perfil, trocava o nome e a senha da
// conta e mostrava a assinatura e a aba Clientes; o programa (lib/nucleo.js) responde SEM_INTERNET em todos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const MOCK = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'mock-cc.js'), 'utf8');

function carregarDemo(busca) {
  // Elemento de mentira para o painel Demonstração (não é usado aqui: document.body é null).
  const falso = () => new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : falso()), apply: () => falso(), set: () => true });
  const ctx = { console: { ...console, info() {} }, URLSearchParams, Intl, Date, Math, JSON, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
    crypto: require('node:crypto').webcrypto, Error, Object, Array, String, Number, RegExp, Map, Set };
  ctx.window = ctx;
  ctx.location = { search: busca, hash: '', reload() {} };
  ctx.addEventListener = () => {};
  ctx.document = { body: null, addEventListener() {}, createElement: () => falso() };
  vm.createContext(ctx);
  vm.runInContext(MOCK, ctx, { filename: 'mock-cc.js' });
  return ctx.cc;
}

// Objetos de outro "realm" (vm): compara pelo conteúdo.
const igual = (a, b, msg) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, msg);

async function abrir(cc, usuario, senha) {
  await cc.entrar({ usuario, senha, manterConectado: true });
  const est = await cc.estadoLogin();
  assert.ok(est.conta, 'conta aberta');
  return est;
}

const operacoes = (cc) => ({
  'perfis.criar': () => cc.perfis.criar('Novo Perfil'),
  'perfis.renomear': async () => { const l = await cc.perfis.listar(); return cc.perfis.renomear(l[0].id, 'Outro Nome'); },
  'perfis.excluir': async () => { const l = await cc.perfis.listar(); return cc.perfis.excluir(l[0].id); },
  'conta.mudarNome': () => cc.conta.mudarNome('Outro nome'),
  'conta.mudarSenha': () => cc.conta.mudarSenha({ atual: '123456', nova: 'nova-123' }),
  'pagamento.estado': () => cc.pagamento.estado(),
});

test('demonstração sem internet: perfis, nome/senha da conta e assinatura dão SEM_INTERNET (como o programa)', async () => {
  const cc = carregarDemo('?offline=1');
  const est = await abrir(cc, 'silva', '123456');
  assert.equal(est.offline, true);
  for (const [nome, fn] of Object.entries(operacoes(cc))) {
    await assert.rejects(fn(), (e) => e.codigo === 'SEM_INTERNET', nome);
  }
  // Nada mudou.
  const perfis = await cc.perfis.listar();
  igual(perfis.map((p) => p.nome), ['Ronaldo']);
  assert.equal((await cc.estadoLogin()).conta.nome, 'Confecções Silva');
  // Nome inválido continua dando a mensagem de nome (o programa confere o nome antes de ir à nuvem).
  await assert.rejects(cc.perfis.criar('   '), (e) => e.codigo === 'DADOS_INVALIDOS');
  // O que funciona sem internet continua funcionando: escolher perfil sem PIN e lançar produto.
  await cc.perfis.escolher(perfis[0].id);
  const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const c = await cc.cortes.criar({ cliente: 'Loja', referencia: 'R-1', total_pecas: 2, valor_peca_centavos: 150, data_entrada: hoje });
  assert.equal(c.valor_total_centavos, 300);
});

test('demonstração sem internet: aba Clientes do administrador dá SEM_INTERNET', async () => {
  const cc = carregarDemo('?cenario=admin&offline=1');
  await abrir(cc, 'mickael2254', 'mickael2254');
  await assert.rejects(cc.admin.clientes(), (e) => e.codigo === 'SEM_INTERNET');
  await assert.rejects(cc.admin.aparelhos('c3'), (e) => e.codigo === 'SEM_INTERNET');
  await assert.rejects(cc.admin.acao('c3', { acao: 'observacao', senha: 'x', observacao: 'y' }), (e) => e.codigo === 'SEM_INTERNET');
});

test('demonstração com internet: as mesmas operações funcionam', async () => {
  const cc = carregarDemo('');
  await abrir(cc, 'silva', '123456');
  const p = await cc.perfis.criar('Novo Perfil');
  assert.equal(p.nome, 'Novo Perfil');
  assert.equal((await cc.perfis.renomear(p.id, 'Outro Nome')).nome, 'Outro Nome');
  igual(await cc.perfis.excluir(p.id), { ok: true });
  igual(await cc.conta.mudarNome('Silva Ltda'), { nome: 'Silva Ltda' });
  igual(await cc.conta.mudarSenha({ atual: '123456', nova: 'nova-123' }), { ok: true });
  assert.equal((await cc.pagamento.estado()).valor_centavos, 8990);
});
