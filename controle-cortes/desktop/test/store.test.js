'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarStore } = require('../lib/store');
const { hojeLocal, somarMeses } = require('../lib/corte');
const { pastaTemp, cofreFalso } = require('./ajuda');

const base = { cliente: 'Ateliê São João', referencia: 'REF-10', total_pecas: 100, valor_peca_centavos: 150, data_entrada: '2026-12-01', observacao: '' };

test('perfis no disco, senha local e refresh cifrado', () => {
  const pasta = pastaTemp();
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  assert.deepEqual(store.listarPerfis(), []);
  const p = store.criar('Maria.Silva');
  p.dados.perfil.nome = 'Maria';
  p.definirSenha('segredo123');
  p.guardarRefresh('a'.repeat(64));
  p.salvar();
  const arquivo = path.join(pasta, 'perfis', 'maria.silva', 'dados.json');
  assert.ok(fs.existsSync(arquivo));
  const bruto = fs.readFileSync(arquivo, 'utf8');
  assert.ok(!bruto.includes('a'.repeat(64)), 'refresh token não pode ficar em texto puro');
  assert.ok(!bruto.includes('segredo123'));
  assert.equal(fs.readdirSync(path.dirname(arquivo)).filter((f) => f.endsWith('.tmp')).length, 0);

  const p2 = store.abrir('MARIA.SILVA');
  assert.ok(p2.conferirSenha('segredo123'));
  assert.ok(!p2.conferirSenha('outra'));
  assert.equal(p2.lerRefresh(), 'a'.repeat(64));
  assert.deepEqual(store.listarPerfis(), [{ usuario: 'Maria.Silva', nome: 'Maria', manterConectado: false }]);
  assert.throws(() => store.abrir('../etc'), /Usuário inválido/);
  store.remover('maria.silva');
  assert.deepEqual(store.listarPerfis(), []);
});

test('sem safeStorage o refresh fica marcado como não cifrado', () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: { disponivel: () => false } });
  const p = store.criar('joao');
  p.guardarRefresh('b'.repeat(64));
  assert.equal(p.dados.sessao.cifrado, false);
  assert.equal(p.lerRefresh(), 'b'.repeat(64));
});

test('cortes: criar, editar, baixa, desfazer, excluir, pesquisa e resumo', () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('ana');
  const c1 = p.criar(base, 'Ana');
  assert.equal(c1.entrada_por, 'Ana');
  assert.equal(c1.valor_total_centavos, 15000);
  assert.equal(p.dados.outbox.length, 1);
  const c2 = p.criar({ ...base, cliente: 'Loja Bela', referencia: 'X-2', total_pecas: 50, data_entrada: '2026-12-05' }, 'Ana');
  assert.throws(() => p.criar({ ...base, total_pecas: 0 }, 'Ana'), { codigo: 'DADOS_INVALIDOS' });
  assert.throws(() => p.criar({ ...base, cliente: '  ' }, 'Ana'), { codigo: 'DADOS_INVALIDOS' });
  assert.throws(() => p.criar({ ...base, data_entrada: '01/12/2026' }, 'Ana'), { codigo: 'DADOS_INVALIDOS' });

  // pesquisa sem acento e sem diferenciar maiúsculas
  assert.equal(p.pesquisar({ cliente: 'sao joao' }).length, 1);
  assert.equal(p.pesquisar({ cliente: 'ATELIE', referencia: 'ref-1' }).length, 1);
  assert.equal(p.pesquisar({}).length, 2);

  const editado = p.editar(c1.id, { total_pecas: 120, data_saida: '2026-12-31' }, 'Ana');
  assert.equal(editado.total_pecas, 120);
  assert.equal(editado.data_saida, null, 'editar não dá baixa');
  assert.ok(editado.alterado_em > c1.alterado_em);

  assert.throws(() => p.darBaixa(c2.id, '2026-12-01', 'Bia'), { codigo: 'DADOS_INVALIDOS' });
  const baixado = p.darBaixa(c2.id, '2026-12-10', 'Bia');
  assert.equal(baixado.saida_por, 'Bia');
  assert.equal(p.pesquisar({ status: 'saiu' }).length, 1);
  assert.equal(p.pesquisar({ status: 'estoque' }).length, 1);

  const r = p.resumo();
  assert.equal(r.cortes, 1);
  assert.equal(r.pecas, 120);
  assert.equal(r.valor_centavos, 120 * 150);
  assert.deepEqual(r.porCliente.map((x) => x.cliente), ['Ateliê São João']);
  assert.equal(p.listarEstoque({ cliente: 'ateliê são joão' }).length, 1);
  assert.deepEqual(p.clientes(), ['Ateliê São João', 'Loja Bela']);

  const mov = p.ultimosMovimentos({ limite: 10 });
  assert.deepEqual(mov.map((m) => [m.tipo, m.data]), [['saida', '2026-12-10'], ['entrada', '2026-12-05'], ['entrada', '2026-12-01']]);

  p.desfazerBaixa(c2.id);
  assert.equal(p.resumo().cortes, 2);
  p.excluir(c2.id);
  assert.equal(p.pesquisar({}).length, 1);
  assert.equal(p.dados.cortes[c2.id].excluido, 1);
  assert.equal(p.dados.cortes[c2.id].cliente, undefined, 'lápide não guarda dados');
  assert.throws(() => p.editar(c2.id, {}, 'Ana'), { codigo: 'NAO_ENCONTRADO' });
  assert.equal(p.dados.outbox.length, 2);
});

test('mescla com a nuvem: pendente mais novo é preservado, confirmação tira da fila', () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('ana');
  const c = p.criar(base, 'Ana');
  const enviado = p.pendentes();
  // enquanto subia, o usuário editou de novo
  p.editar(c.id, { observacao: 'mudou' }, 'Ana');
  p.confirmarEnvio({ aplicadas: [{ id: c.id, rev: 1 }], rejeitadas: [] }, enviado);
  assert.equal(p.dados.outbox.length, 1, 'continua pendente');
  // a nuvem devolve a versão antiga: não pode sobrescrever a local
  p.aplicarDoServidor([{ ...enviado[0], rev: 1 }]);
  assert.equal(p.dados.cortes[c.id].observacao, 'mudou');
  // agora confirma a versão nova
  const enviado2 = p.pendentes();
  p.confirmarEnvio({ aplicadas: [{ id: c.id, rev: 2 }] }, enviado2);
  assert.equal(p.dados.outbox.length, 0);
  assert.equal(p.dados.cortes[c.id].rev, 2);
  // nuvem manda versão mais nova de outro computador e uma lápide
  const outro = { ...p.dados.cortes[c.id], observacao: 'do outro PC', alterado_em: new Date(Date.now() + 5000).toISOString(), rev: 3 };
  const novoId = crypto.randomUUID();
  p.aplicarDoServidor([outro, { ...outro, id: novoId, rev: 4 }]);
  assert.equal(p.pesquisar({}).length, 2);
  p.aplicarDoServidor([{ id: novoId, excluido: 1, alterado_em: new Date().toISOString(), rev: 5 }]);
  assert.equal(p.pesquisar({}).length, 1);
  assert.equal(p.dados.cortes[c.id].observacao, 'do outro PC');
  // ignorada pela nuvem => fica a versão da nuvem
  p.editar(c.id, { observacao: 'local perdeu' }, 'Ana');
  const env3 = p.pendentes();
  p.confirmarEnvio({ aplicadas: [{ id: c.id, rev: 3, ignorada: true, atual: outro }] }, env3);
  assert.equal(p.dados.cortes[c.id].observacao, 'do outro PC');
  // reset apaga o que não está pendente
  p.criar({ ...base, referencia: 'PENDENTE' }, 'Ana');
  p.aplicarDoServidor([], { reset: true });
  assert.deepEqual(p.pesquisar({}).map((x) => x.referencia), ['PENDENTE']);
});

test('retenção local de 12 meses', () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('ana');
  const hoje = hojeLocal();
  const velho = p.criar({ ...base, data_entrada: somarMeses(hoje, -15) }, 'Ana');
  p.darBaixa(velho.id, somarMeses(hoje, -13), 'Ana');
  const recente = p.criar({ ...base, data_entrada: somarMeses(hoje, -15) }, 'Ana');
  p.darBaixa(recente.id, somarMeses(hoje, -11), 'Ana');
  p.criar({ ...base, data_entrada: somarMeses(hoje, -30) }, 'Ana');
  assert.equal(p.aplicarRetencao(), 1);
  assert.equal(p.pesquisar({}).length, 2);
  assert.ok(!p.dados.outbox.includes(velho.id));
});
