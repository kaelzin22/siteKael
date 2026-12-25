'use strict';
// Rodada 12: auditoria de entradas no app. Argumentos de todo tipo vindos da tela (IPC), respostas estranhas da
// nuvem (com defeito ou falsa) e backups com horários fora do normal: sempre ErroApp com mensagem (nunca
// "Erro inesperado") e nada estragado gravado no dados.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { lerArquivoBackup } = require('../lib/backup');
const { emitirLicenca } = require('../../nuvem/lib/licenca');
const { pastaTemp, cofreFalso, descarregar } = require('./ajuda');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' });

const VALORES = [null, undefined, true, 0, -0, 1, -1, 1.5, NaN, Infinity, 1e309, 2 ** 53, 10_000_000, 100_000_000,
  '', ' ', '10', '1e3', '0x10', ' 10 ', 'abc', 'a'.repeat(3000), '\u202Eabc', 'a\u200bb', '😀', '\uD800', '__proto__', 'constructor',
  '2026-02-30', '9999-12-31', '0000-01-01', '+002026-01-01', '2026-13-01', '2026-01-01T10:00:00+05:00', '2026-12-01', '2026-12-20',
  '0000-01-01T00:00+23:59', 'zzz', [], [1], {}, { a: 1 }, [null], 10n];

function aleatorio(semente) {
  let s = semente;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  return { rnd, pick: (a) => a[Math.floor(rnd() * a.length)] };
}

/**
 * Núcleo ligado a uma "nuvem" falsa: `responder(metodo, rota, corpo)` devolve o JSON (qualquer valor) ou
 * undefined para a resposta padrão (sessão/licença válidas, sync vazio).
 */
function montar(responder = () => undefined) {
  const contaId = crypto.randomUUID();
  const deviceId = crypto.randomUUID();
  const perfil = { id: crypto.randomUUID(), nome: 'Ana' };
  const licenca = () => emitirLicenca({ conta_id: contaId, perfil_id: null, device_id: deviceId, status: 'ativa',
    valido_ate: new Date(Date.now() + 30 * 86400_000).toISOString(), emitido_em: new Date().toISOString() }, privateKey);
  const conta = { id: contaId, nome: 'Empresa', usuario: 'empresa', status: 'ativa', pago_ate: '2999-01-01', super_admin: false };
  const sessao = () => ({ access_token: 'a', refresh_token: 'r'.repeat(64), conta, perfis: [perfil], licenca: licenca() });
  let rev = 0;
  const padrao = (metodo, rota, corpo) => {
    if (['/v1/entrar', '/v1/registrar', '/v1/renovar'].includes(rota)) return sessao();
    if (rota === '/v1/eu') return { conta, perfis: [perfil], licenca: licenca() };
    if (rota.startsWith('/v1/sync') && metodo === 'GET') return { cortes: [], rev_atual: rev, reset: false, mais: false };
    if (rota === '/v1/sync') return { aplicadas: corpo.mudancas.map((c) => ({ id: c.id, rev: ++rev })), rejeitadas: [], rev_atual: rev };
    if (rota === '/v1/perfis' && metodo === 'GET') return [perfil];
    return { ok: true };
  };
  const fetch = async (url, op) => {
    const u = new URL(url);
    const corpo = op.body ? JSON.parse(op.body) : undefined;
    let r = responder(op.method, u.pathname + u.search, corpo);
    if (r === undefined) r = padrao(op.method, u.pathname + u.search, corpo);
    return new Response(JSON.stringify(r), { status: 200 });
  };
  const nucleo = criarNucleo({
    pastaDados: pastaTemp(), pastaDocumentos: pastaTemp('cc-docs-'), cofre: cofreFalso, api: criarApi({ baseUrl: 'http://nuvem.teste', fetch }),
    chavePublicaPem: pub, deviceId, intervaloSyncMs: 3600_000, esperaBackupMs: 5, intervaloPagamentoMs: 3600_000, dialogos: {},
  });
  return { nucleo, perfil, contaId };
}

async function abrir(m) {
  await m.nucleo.entrar({ usuario: 'empresa', senha: 'segredo123' });
  await m.nucleo.perfis.escolher(m.perfil.id);
}

/** Erro "do programa" (sem .codigo) vira "Erro inesperado." na tela. */
const semCodigo = (e) => !e || !e.codigo;

test('tela mandando null em vez do objeto: erro com mensagem (antes TypeError = "Erro inesperado")', async (t) => {
  const m = montar();
  t.after(() => m.nucleo.encerrar());
  const n = m.nucleo;
  await assert.rejects(n.entrar(null), { codigo: 'DADOS_INVALIDOS' });
  await assert.rejects(n.registrar(null), { codigo: 'DADOS_INVALIDOS' });
  await assert.rejects(n.removerContaDoComputador(null), { codigo: 'DADOS_INVALIDOS' });
  await abrir(m);
  await assert.rejects(n.admin.acao(m.contaId, null), { codigo: 'DADOS_INVALIDOS' });
  // Com a conta aberta, sem dados: chega à nuvem, que recusa com mensagem (aqui, a nuvem falsa aceita).
  await n.conta.mudarSenha(null).catch((e) => assert.ok(!semCodigo(e), String(e)));
  await n.pagamento.gerar(null).catch((e) => assert.ok(!semCodigo(e), String(e)));
});

test('nuvem respondendo "null", número ou texto: RESPOSTA_INVALIDA (antes TypeError em quem lia a resposta)', async () => {
  for (const lixo of [null, 5, 'texto', true]) {
    const api = criarApi({ baseUrl: 'http://x', fetch: async () => new Response(JSON.stringify(lixo), { status: 200 }) });
    await assert.rejects(api.chamar('GET', '/v1/eu'), { codigo: 'RESPOSTA_INVALIDA' });
  }
  const lista = criarApi({ baseUrl: 'http://x', fetch: async () => new Response('[]', { status: 200 }) });
  assert.deepEqual(await lista.chamar('GET', '/v1/perfis'), []);
});

test('entrar: sessão sem conta (ou de outro usuário) é recusada sem criar/abrir pasta de conta', async (t) => {
  for (const resposta of [{}, { conta: 'x' }, { conta: { id: crypto.randomUUID() } }, { conta: { id: crypto.randomUUID(), usuario: 'outra' } }]) {
    const m = montar((metodo, rota) => (rota === '/v1/entrar' ? resposta : undefined));
    t.after(() => m.nucleo.encerrar());
    await assert.rejects(m.nucleo.entrar({ usuario: 'empresa', senha: 'segredo123' }), { codigo: 'RESPOSTA_INVALIDA' }, JSON.stringify(resposta));
    assert.deepEqual(await m.nucleo.contasSalvas(), []);
  }
});

test('/v1/eu com "conta" estragada não apaga a cópia local (antes passava por "outra conta" e apagava tudo)', async (t) => {
  let estragar = false;
  const m = montar((metodo, rota) => (estragar && rota === '/v1/eu' ? { conta: 'x' } : undefined));
  t.after(() => m.nucleo.encerrar());
  await abrir(m);
  await m.nucleo.cortes.criar({ cliente: 'Loja', referencia: 'R1', total_pecas: 3, data_entrada: '2026-12-01' });
  estragar = true;
  await m.nucleo.estadoLogin();
  assert.equal((await m.nucleo.cortes.pesquisar({})).length, 1);
  assert.equal(m.nucleo._ativo().conta.dados.conta.id, m.contaId);
});

test('sincronização: corte estragado vindo da nuvem é ignorado; Estoque, Pesquisa, Resumo e editar seguem funcionando', async (t) => {
  const bom = () => ({ id: crypto.randomUUID(), cliente: 'Loja', referencia: 'R', total_pecas: 5, valor_peca_centavos: 100,
    data_entrada: '2026-12-01', data_saida: null, observacao: '', entrada_por: 'Ana', saida_por: '', alterado_por: 'Ana',
    criado_em: new Date().toISOString(), alterado_em: new Date().toISOString(), excluido: 0, rev: 1 });
  const estragados = [{ data_entrada: null }, { cliente: 5 }, { data_entrada: '2026-13-01' }, { total_pecas: 0 }, { total_pecas: 1.5 }, { criado_em: null },
    { alterado_em: 'zzz' }, { referencia: ['x'] }, { entrada_por: {} }, { data_saida: '2026-11-01' }, { valor_peca_centavos: 1e20 }]
    .map((x) => ({ ...bom(), ...x }));
  const valido = bom();
  let cortes = [...estragados, valido];
  const m = montar((metodo, rota) => (metodo === 'GET' && rota.startsWith('/v1/sync') ? { cortes, rev_atual: 1, reset: false, mais: false } : undefined));
  t.after(() => m.nucleo.encerrar());
  await abrir(m);
  await m.nucleo.sync.agora();
  const n = m.nucleo;
  assert.deepEqual((await n.cortes.pesquisar({})).map((c) => c.id), [valido.id]);
  await n.estoque.listar({});
  await n.cortes.ultimosMovimentos({});
  await n.clientes();
  assert.equal((await n.estoque.resumo()).pecas, 5);
  // Um corte que já existe aqui não é trocado por uma versão estragada.
  const local = await n.cortes.criar({ cliente: 'Minha', referencia: 'M', total_pecas: 2, data_entrada: '2026-12-02' });
  await n.sync.agora();
  cortes = [{ ...bom(), id: local.id, alterado_em: 'zzz', rev: 2 }, { ...bom(), id: local.id, cliente: null, alterado_em: new Date(Date.now() + 60_000).toISOString(), rev: 3 }];
  await n.sync.agora();
  await n.cortes.editar(local.id, { observacao: 'ok' });
  await n.cortes.darBaixa(local.id, '2026-12-03');
  assert.equal((await n.cortes.pesquisar({ cliente: 'Minha' }))[0].cliente, 'Minha');
});

test('backup: horário cujo fuso tira o ano de 0000–9999 vira "agora" (antes entrava e a nuvem recusava o corte para sempre)', () => {
  const arq = path.join(pastaTemp(), 'b.json');
  const id = crypto.randomUUID();
  fs.writeFileSync(arq, JSON.stringify({ app: 'controle-cortes', versao: 1, cortes: [{ id, cliente: 'L', referencia: 'R', total_pecas: 1,
    data_entrada: '2026-12-01', criado_em: '0000-01-01T00:00+23:59', alterado_em: '0000-01-01T00:00+23:59' }] }));
  const agora = new Date('2026-12-25T12:00:00Z');
  const { cortes } = lerArquivoBackup(arq, agora);
  assert.equal(cortes[0].alterado_em, agora.toISOString());
  assert.equal(cortes[0].criado_em, agora.toISOString());
});

test('fuzz: argumentos de todo tipo nas funções da tela, com a nuvem às vezes respondendo lixo — nunca "Erro inesperado"', async (t) => {
  const { rnd, pick } = aleatorio(12);
  let lixo = false;
  const corteAleatorio = () => {
    const c = { id: crypto.randomUUID(), cliente: 'Loja', referencia: 'R', total_pecas: 5, valor_peca_centavos: 100, data_entrada: '2026-12-01',
      data_saida: null, observacao: '', entrada_por: 'Ana', saida_por: '', alterado_por: 'Ana', criado_em: new Date().toISOString(),
      alterado_em: new Date().toISOString(), excluido: 0, rev: 1 };
    for (let k = Math.floor(rnd() * 3); k > 0; k--) c[pick(Object.keys(c))] = pick(VALORES.filter((v) => typeof v !== 'bigint'));
    return c;
  };
  const m = montar((metodo, rota) => {
    if (['/v1/entrar', '/v1/registrar', '/v1/renovar'].includes(rota)) return undefined;
    if (metodo === 'GET' && rota.startsWith('/v1/sync')) return { cortes: [corteAleatorio(), corteAleatorio()], rev_atual: 1, reset: false, mais: false };
    if (!lixo || rnd() < 0.5) return undefined;
    return pick([null, 5, 'x', [], {}, [null], { conta: pick(VALORES) }, { aplicadas: 'x', rejeitadas: 5 }, { cortes: [null, 1, {}] }, { id: 5, nome: [] }]);
  });
  t.after(() => m.nucleo.encerrar());
  const erroOriginal = console.error;
  console.error = () => {};
  t.after(() => { console.error = erroOriginal; });
  await abrir(m);
  const n = m.nucleo;
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push((await n.cortes.criar({ cliente: 'C' + i, referencia: 'R', total_pecas: 3, data_entrada: '2026-12-01' })).id);
  const v = () => pick(VALORES);
  const id = () => pick([...ids, ...ids, ...VALORES]);
  const FUNCOES = [
    ['cortes.criar', () => [pick([{ cliente: v(), referencia: v(), total_pecas: v(), valor_peca_centavos: v(), data_entrada: v(), observacao: v() },
      { cliente: 'X', referencia: 'Y', total_pecas: v(), data_entrada: '2026-12-01' }, v()])]],
    ['cortes.editar', () => [id(), pick([{ [pick(['cliente', 'total_pecas', 'data_entrada', 'data_saida', 'valor_peca_centavos'])]: v() }, v()])]],
    ['cortes.darBaixa', () => [id(), v()]], ['cortes.desfazerBaixa', () => [id()]], ['cortes.excluir', () => [pick([...VALORES, ids[3]])]],
    ['cortes.pesquisar', () => [pick([{ cliente: v(), referencia: v(), status: pick(['todos', 'saiu', 'estoque', v()]), limite: v() }, v()])]],
    ['cortes.ultimosMovimentos', () => [pick([{ limite: v() }, v()])]], ['estoque.resumo', () => []], ['estoque.listar', () => [pick([{ cliente: v() }, v()])]],
    ['clientes', () => []], ['perfis.listar', () => []], ['perfis.criar', () => [v()]], ['perfis.renomear', () => [pick([m.perfil.id, v()]), v()]],
    ['perfis.escolher', () => [pick([m.perfil.id, m.perfil.id, v()])]], ['conta.mudarNome', () => [v()]],
    ['conta.mudarSenha', () => [pick([{ atual: v(), nova: v() }, v()])]], ['sync.estado', () => []], ['sync.agora', () => []],
    ['pagamento.estado', () => []], ['pagamento.gerar', () => [pick([{ forma: v() }, v()])]], ['aparelhos.listar', () => []],
    ['aparelhos.remover', () => [v()]], ['admin.clientes', () => []], ['admin.acao', () => [pick([m.contaId, v()]), pick([{ acao: pick(['observacao', v()]), senha: pick(['x', v()]) }, v()])]],
    ['estadoLogin', () => []], ['contasSalvas', () => []], ['backup.info', () => []],
    ['entrar', () => [pick([{ usuario: pick(['empresa', v()]), senha: pick(['segredo123', v()]) }, v()])]],
    ['removerContaDoComputador', () => [pick([{ usuario: pick(['outra', v()]), senha: v() }, v()])]],
  ];
  const fn = (nome) => nome.split('.').reduce((o, k) => o[k], n);
  const ruins = [];
  for (let i = 0; i < 1500; i++) {
    lixo = i > 700 && rnd() < 0.5;
    const [nome, gerar] = pick(FUNCOES);
    const args = gerar();
    try { await fn(nome)(...args); } catch (e) { if (semCodigo(e)) ruins.push(`${nome}: ${e && e.stack ? e.stack.split('\n').slice(0, 2).join(' ') : e}`); }
    if (!n._ativo()) await n.entrar({ usuario: 'empresa', senha: 'segredo123' });
    if (!n._ativo().perfilAtual) await n.perfis.escolher(m.perfil.id).catch(() => {});
    await descarregar(2);
  }
  assert.deepEqual([...new Set(ruins)], []);
  // Nada estragado gravado: todo corte vivo passa nas regras do app e as listas funcionam.
  const dados = JSON.parse(fs.readFileSync(n._ativo().conta.arquivo, 'utf8'));
  for (const c of Object.values(dados.cortes)) {
    if (c.excluido) continue;
    assert.match(c.data_entrada, /^\d{4}-\d{2}-\d{2}$/, JSON.stringify(c));
    assert.ok(typeof c.cliente === 'string' && c.cliente && Number.isSafeInteger(c.total_pecas) && Number.isSafeInteger(c.valor_peca_centavos), JSON.stringify(c));
    assert.ok(!Number.isNaN(Date.parse(c.alterado_em)) && !Number.isNaN(Date.parse(c.criado_em)), JSON.stringify(c));
  }
  lixo = false;
  await n.estoque.resumo();
  await n.cortes.pesquisar({});
});

test('cliente/referência só com caracteres invisíveis contam como vazios (núcleo)', () => {
  const { validarCampos } = require('../lib/corte');
  const base = { cliente: 'Loja', referencia: 'R1', total_pecas: 1, valor_peca_centavos: 1, data_entrada: '2026-12-01' };
  for (const invisivel of ['\u200b\u200b', '\u200e', '\ufeff', '\u00a0\u2003']) {
    assert.throws(() => validarCampos({ ...base, cliente: invisivel }), /Informe/);
    assert.throws(() => validarCampos({ ...base, referencia: invisivel }), /Informe/);
  }
  assert.equal(validarCampos({ ...base, cliente: 'Zé 😀' }).cliente, 'Zé 😀');
});
