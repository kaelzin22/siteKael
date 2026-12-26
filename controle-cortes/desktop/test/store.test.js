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

test('contas no disco (uma pasta por conta), sem senha local; refresh cifrado só com "Manter conectado"', () => {
  const pasta = pastaTemp();
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  assert.deepEqual(store.listarContas(), []);
  const p = store.criar('Maria.Silva');
  p.dados.conta.nome = 'Lavanderia Boa Esperança';
  assert.equal(p.definirSenha, undefined, 'não existe senha guardada no computador (QA 17)');
  // Sem "Manter conectado": o token fica só em memória.
  p.guardarRefresh('a'.repeat(64));
  assert.equal(p.lerRefresh(), 'a'.repeat(64));
  p.salvar();
  const arquivo = path.join(pasta, 'contas', 'maria.silva', 'dados.json');
  assert.ok(fs.existsSync(arquivo));
  assert.equal(JSON.parse(fs.readFileSync(arquivo, 'utf8')).sessao, null);
  // Com "Manter conectado": vai para o disco, cifrado.
  p.definirManterConectado(true);
  p.salvar();
  const bruto = fs.readFileSync(arquivo, 'utf8');
  assert.ok(JSON.parse(bruto).sessao.cifrado);
  assert.ok(!bruto.includes('a'.repeat(64)), 'refresh token não pode ficar em texto puro');
  assert.equal(fs.readdirSync(path.dirname(arquivo)).filter((f) => f.endsWith('.tmp')).length, 0);

  const store2 = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  const p2 = store2.abrir('MARIA.SILVA');
  assert.equal(p2.lerRefresh(), 'a'.repeat(64));
  assert.deepEqual(store2.listarContas(), [{ usuario: 'Maria.Silva', nome: 'Lavanderia Boa Esperança', manterConectado: true, pendentes: 0 }]);
  // Desligar: some do disco (a sessão aberta continua em memória).
  p2.definirManterConectado(false);
  p2.salvar();
  assert.equal(JSON.parse(fs.readFileSync(arquivo, 'utf8')).sessao, null);
  assert.equal(p2.lerRefresh(), 'a'.repeat(64));
  assert.deepEqual(store2.listarContas(), [{ usuario: 'Maria.Silva', nome: 'Lavanderia Boa Esperança', manterConectado: false, pendentes: 0 }]);
  assert.throws(() => store.abrir('../etc'), /Usuário inválido/);
  store.remover('maria.silva');
  assert.deepEqual(store.listarContas(), []);
});

test('sem safeStorage o refresh ("Manter conectado") fica marcado como não cifrado', () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: { disponivel: () => false } });
  const p = store.criar('joao');
  p.dados.manterConectado = true;
  p.guardarRefresh('b'.repeat(64));
  assert.equal(p.dados.sessao.cifrado, false);
  assert.equal(p.lerRefresh(), 'b'.repeat(64));
});

test('cortes: criar, editar, baixa, desfazer, excluir, pesquisa e resumo', () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('ana');
  const c1 = p.criar(base, 'Ana');
  assert.equal(c1.entrada_por, 'Ana');
  assert.equal(c1.alterado_por, 'Ana');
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

  const editado = p.editar(c1.id, { total_pecas: 120, data_saida: '2026-12-31', entrada_por: 'Hacker' }, 'Kátia');
  assert.equal(editado.total_pecas, 120);
  assert.equal(editado.entrada_por, 'Ana', 'quem lançou não muda ao editar');
  assert.equal(editado.alterado_por, 'Kátia');
  assert.equal(editado.data_saida, null, 'editar não dá baixa');
  assert.ok(editado.alterado_em > c1.alterado_em);

  assert.throws(() => p.darBaixa(c2.id, '2026-12-01', 'Bia'), { codigo: 'DADOS_INVALIDOS' });
  const baixado = p.darBaixa(c2.id, '2026-12-10', 'Bia');
  assert.equal(baixado.saida_por, 'Bia');
  assert.equal(baixado.alterado_por, 'Bia');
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

  const desfeito = p.desfazerBaixa(c2.id, 'Moacir');
  assert.equal(desfeito.saida_por, '');
  assert.equal(desfeito.alterado_por, 'Moacir');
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
  // Ainda pendente de envio: fica até subir para a nuvem (senão a baixa nunca chega aos outros PCs).
  assert.equal(p.aplicarRetencao(), 0);
  assert.ok(p.dados.outbox.includes(velho.id));
  p.dados.outbox = []; // a nuvem confirmou o envio
  assert.equal(p.aplicarRetencao(), 1);
  assert.equal(p.pesquisar({}).length, 2);
});

test('pesquisa ordenada do mais recente para o mais antigo (saiu, estoque, todos)', () => {
  let t = Date.parse('2026-12-01T10:00:00Z');
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso, relogio: () => new Date((t += 60_000)) });
  const p = store.criar('ordem');
  const novo = (ref, entrada) => p.criar({ ...base, referencia: ref, data_entrada: entrada }, 'Ana');
  // Estoque (criados fora de ordem de data; E2 e E3 no mesmo dia → desempata pelo criado_em)
  const e1 = novo('E1', '2026-11-10');
  const e3 = novo('E3', '2026-11-20');
  const e2 = novo('E2', '2026-11-20');
  const e0 = novo('E0', '2026-10-01');
  // Saídas (baixas dadas fora de ordem; S2 e S3 saíram no mesmo dia → a baixa mais recente primeiro)
  const s1 = novo('S1', '2026-09-01');
  const s2 = novo('S2', '2026-09-05');
  const s3 = novo('S3', '2026-08-01');
  const s4 = novo('S4', '2026-11-25');
  p.darBaixa(s3.id, '2026-11-15', 'Bia');
  p.darBaixa(s1.id, '2026-10-01', 'Bia');
  p.darBaixa(s2.id, '2026-11-15', 'Bia');
  p.darBaixa(s4.id, '2026-11-26', 'Bia');
  const refs = (status) => p.pesquisar({ status }).map((c) => c.referencia);
  assert.deepEqual(refs('saiu'), ['S4', 'S2', 'S3', 'S1']);
  assert.deepEqual(refs('estoque'), ['E2', 'E3', 'E1', 'E0']);
  // todos: último movimento = max(data_saida, data_entrada); empate → alterado_em mais recente
  // S4 (26/11), E2/E3 (20/11; E2 criado depois), S2/S3 (15/11; S2 baixado depois), E1 (10/11), S1 (01/10), E0 (01/10 criado antes da baixa de S1)
  assert.deepEqual(refs('todos'), ['S4', 'E2', 'E3', 'S2', 'S3', 'E1', 'S1', 'E0']);
  assert.deepEqual(refs(undefined), refs('todos'));
  // a lista do estoque (aba Estoque) segue a mesma ordem
  assert.deepEqual(p.listarEstoque().map((c) => c.referencia), ['E2', 'E3', 'E1', 'E0']);
  assert.ok(e0 && e1 && e2 && e3);
});
