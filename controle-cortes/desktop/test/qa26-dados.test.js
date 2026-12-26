'use strict';
// QA 26 — integridade dos dados do cliente (nada perdido, duplicado ou ressuscitado) com sessões derrubadas, programa
// morto no meio do envio, retenção x computador parado muito tempo e relógio do Windows errado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { criarStore } = require('../lib/store');
const { criarSincronizador } = require('../lib/sync');
const { criarNuvem } = require('../../nuvem/lib/app');
const { aplicarRetencao } = require('../../nuvem/lib/sync');
const { subirNuvem } = require('../../nuvem/test/ajuda');
const { pastaTemp, cofreFalso, relogioFalso, esperar, criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda');

const DIA = 86_400_000;
const NOVO = { cliente: 'Loja', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-11-01' };

/**
 * Computador "de verdade" (store + sync) que pode MORRER: `morrer = true` faz o próximo envio chegar à nuvem (ela grava)
 * e a resposta nunca ser lida — como fechar o programa / queda de energia com o envio no ar. `reabrir()` lê do disco.
 */
function computador(n, tok, nome, pastas) {
  const pasta = pastaTemp('cc-qa26-pc-');
  pastas.push(pasta);
  const X = { nome, relogio: { ms: Date.now() - 3600_000 }, morrer: false, offline: false };
  const chamar = async (metodo, rota, corpo) => {
    if (X.offline) throw Object.assign(new Error('off'), { codigo: 'SEM_INTERNET' });
    const r = await n.chamar(metodo, rota, { token: tok.t, corpo });
    if (X.morrer && metodo === 'POST') return new Promise(() => {}); // o programa morreu com a resposta a caminho
    if (r.status !== 200) throw Object.assign(new Error(JSON.stringify(r.dados)), { codigo: r.dados.codigo });
    return r.dados;
  };
  X.reabrir = () => {
    if (X.conta) X.conta.removida = true; // o processo antigo não grava mais nada
    const store = criarStore({ pastaBase: pasta, cofre: cofreFalso, relogio: () => new Date(X.relogio.ms + n.relogio.deslocamentoMs) });
    X.conta = store.abrir('qa26' + nome) || store.criar('qa26' + nome);
    X.sync = criarSincronizador({ chamar, conta: X.conta, intervaloMs: 1e9 });
    X.morrer = false;
  };
  X.reabrir();
  return X;
}

async function nuvemPronta(t) {
  const n = await subirNuvem();
  const pastas = [];
  t.after(async () => { await n.fechar(); for (const p of pastas) fs.rmSync(p, { recursive: true, force: true }); });
  const s = await n.registrar({ senha: 'segredo123' });
  await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: '2029-12-31' });
  const tok = { t: s.access_token };
  const deviceId = n.nuvem.ctx.db.prepare('SELECT device_id FROM aparelhos WHERE conta_id = ?').get(s.conta.id).device_id;
  return {
    n, s, tok, pastas,
    daNuvem: async (id) => (await n.chamar('GET', '/v1/sync?desde=0', { token: tok.t })).dados.cortes.find((c) => c.id === id),
    entrarDeNovo: async () => { tok.t = (await n.entrar(s.conta.usuario, 'segredo123', deviceId)).dados.access_token; },
  };
}

test('programa morto com o envio no ar (a nuvem gravou): voltar ao valor anterior depois não se perde', async (t) => {
  const { n, tok, pastas, daNuvem } = await nuvemPronta(t);
  const A = computador(n, tok, 'a', pastas);
  const c = A.conta.criar(NOVO, 'Ana');
  await A.sync.agora();
  A.relogio.ms += 10_000; A.conta.editar(c.id, { referencia: 'R2' }, 'Ana');
  A.morrer = true; A.sync.agora(); await esperar(300); // a nuvem gravou R2; o programa morreu antes da resposta
  assert.equal((await daNuvem(c.id)).referencia, 'R2');
  A.reabrir();
  A.relogio.ms += 10_000; A.conta.editar(c.id, { referencia: 'R1' }, 'Ana'); // digitou errado: volta para R1
  await A.sync.agora();
  assert.equal((await daNuvem(c.id)).referencia, 'R1', 'antes: a nuvem ficava com R2 e a correção sumia');
  assert.equal(A.conta.dados.cortes[c.id].referencia, 'R1');
  assert.equal(A.conta.dados.outbox.length, 0);
  assert.equal(A.conta.dados.cortes[c.id].base, undefined, 'confirmado: nada de base/enviados sobrando');
});

test('produto novo com o programa morto no envio: a baixa dada aqui depois não apaga a observação de outro computador', async (t) => {
  const { n, tok, pastas, daNuvem } = await nuvemPronta(t);
  const A = computador(n, tok, 'a', pastas), B = computador(n, tok, 'b', pastas);
  const c = A.conta.criar(NOVO, 'Ana');
  A.morrer = true; A.sync.agora(); await esperar(300); // chegou; A morreu sem saber (continua sem rev)
  A.reabrir();
  A.relogio.ms += 10_000; A.conta.darBaixa(c.id, '2026-12-03', 'Ana');
  A.offline = true;
  B.relogio.ms += 30_000; await B.sync.agora(); B.conta.editar(c.id, { observacao: 'conferido' }, 'Bia'); await B.sync.agora();
  A.offline = false; await A.sync.agora(); await B.sync.agora();
  const nuvem = await daNuvem(c.id);
  assert.equal(nuvem.data_saida, '2026-12-03');
  assert.equal(nuvem.observacao, 'conferido', 'antes: a versão inteira de A (última escrita) apagava a observação de B');
  assert.equal(A.conta.dados.cortes[c.id].observacao, 'conferido');
});

test('computador parado mais de 13 meses com alteração antiga na fila: o excluído não volta (nuvem e computadores)', async (t) => {
  const { n, tok, pastas, daNuvem, entrarDeNovo } = await nuvemPronta(t);
  const A = computador(n, tok, 'a', pastas), B = computador(n, tok, 'b', pastas);
  const c = A.conta.criar(NOVO, 'Ana');
  const c2 = A.conta.criar({ ...NOVO, referencia: 'R2' }, 'Ana');
  await A.sync.agora(); await B.sync.agora();
  B.offline = true; // B fica parado com alterações na fila
  B.conta.editar(c.id, { observacao: 'conferido' }, 'Bia');
  B.conta.editar(c2.id, { observacao: 'ok' }, 'Bia');
  A.conta.excluir(c.id); await A.sync.agora();
  n.relogio.deslocamentoMs = 425 * DIA; // 14 meses: a lápide some na retenção
  aplicarRetencao(n.nuvem.ctx);
  await entrarDeNovo();
  B.offline = false;
  assert.equal((await B.sync.agora()).erro, null);
  await A.sync.agora();
  assert.equal(await daNuvem(c.id), undefined, 'antes: o produto excluído voltava para a nuvem');
  assert.equal(B.conta.dados.cortes[c.id], undefined, 'e sumia também do computador parado');
  assert.equal(A.conta.dados.cortes[c.id], undefined);
  assert.equal((await daNuvem(c2.id)).observacao, 'ok', 'a alteração antiga de um produto que existe continua subindo');
  assert.equal(B.conta.dados.outbox.length, 0);
});

// ---------- núcleo de verdade + nuvem em processo ----------
async function ambienteNucleo(t, prefixo) {
  const rel = relogioFalso(Date.parse('2026-12-26T15:00:00.000Z'));
  const dataDir = pastaTemp('cc-qa26-nuvem-');
  const pastas = [dataDir];
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok',
      limiteEntrar: 1e6, limiteEntrarErrosIp: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6, limitePagamento: 1e6,
      limiteSenhaAdmin: 1e6, limiteSenhaConta: 1e6, agora: () => new Date(rel.agora) });
  } finally { console.log = log; console.warn = aviso; }
  const base = `http://127.0.0.1:${await nuvem.escutar(0)}`;
  const chavePublicaPem = fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8');
  const nucleos = [];
  /** Um computador: `off` = quanto o relógio dele está adiantado (ms). `novo()` = abrir o programa de novo. */
  const pc = (nome) => {
    const X = { off: 0, offline: false, pastaDados: pastaTemp(prefixo + 'ud-'), pastaDocumentos: pastaTemp(prefixo + 'docs-'), deviceId: crypto.randomUUID() };
    pastas.push(X.pastaDados, X.pastaDocumentos);
    const fetchX = (url, op) => (X.offline ? Promise.reject(new TypeError('fetch failed')) : globalThis.fetch(url, op));
    X.novo = () => {
      X.nucleo = criarNucleoTeste({ pastaDados: X.pastaDados, pastaDocumentos: X.pastaDocumentos, cofre: cofreFalso,
        api: criarApiTeste({ baseUrl: base, fetch: fetchX, timeoutMs: 5000 }), chavePublicaPem, deviceId: X.deviceId, deviceNome: nome,
        relogio: () => new Date(rel.agora + X.off), temporizador: rel.temporizador, emitir: () => {},
        intervaloSyncMs: 1e9, intervaloPagamentoMs: 1e9, esperaBackupMs: 1e9 });
      nucleos.push(X.nucleo);
      return X.nucleo;
    };
    X.novo();
    return X;
  };
  t.after(async () => {
    await Promise.race([Promise.all(nucleos.map((x) => x.encerrar().catch(() => {}))), esperar(500)]);
    await nuvem.fechar();
    for (const p of pastas) fs.rmSync(p, { recursive: true, force: true });
  });
  return { rel, nuvem, base, pc };
}

test('relógio do Windows anos adiantado: abrir a conta não apaga daqui o histórico (e a retenção normal continua)', async (t) => {
  const { rel, pc } = await ambienteNucleo(t, 'cc-qa26-rel-');
  const A = pc('PC-A');
  let n = A.nucleo;
  await n.registrar({ nome: 'Loja', usuario: 'lojarel26', senha: 'segredo1' });
  await n.sync.agora(); await rel.avancar(1000); await n.pagamento.simular();
  const p = await n.perfis.criar('Ana'); await n.perfis.escolher(p.id);
  for (let i = 0; i < 3; i++) { const c = await n.cortes.criar({ ...NOVO, referencia: 'S' + i, data_entrada: '2026-12-01' }); await n.cortes.darBaixa(c.id); }
  await n.cortes.criar({ ...NOVO, referencia: 'EST', data_entrada: '2026-12-01' });
  // Saiu há quase 12 meses (vai passar dos 12 daqui a 2 dias): a retenção normal tem de continuar apagando.
  n._ativo().conta.importar([{ id: crypto.randomUUID(), ...NOVO, referencia: 'VELHO', data_entrada: '2025-12-01', data_saida: '2025-12-27',
    data_validade: null, observacao: '', entrada_por: 'Ana', saida_por: 'Ana', alterado_por: 'Ana', criado_em: '2025-12-01T12:00:00.000Z', alterado_em: '2025-12-27T12:00:00.000Z', excluido: 0, rev: null }]);
  assert.equal((await n.sync.agora()).erro, null);
  await n.encerrar();
  const arquivo = path.join(A.pastaDados, 'contas', 'lojarel26', 'dados.json');
  const noDisco = () => Object.values(JSON.parse(fs.readFileSync(arquivo, 'utf8')).cortes).map((c) => c.referencia).sort();
  assert.deepEqual(noDisco(), ['EST', 'S0', 'S1', 'S2', 'VELHO']);

  // Relógio 2 anos adiantado: o programa mostra "assinatura vencida", mas não pode apagar nada daqui.
  await rel.avancar(1000);
  A.off = 2 * 365 * DIA; n = A.novo();
  const est = await n.entrar({ usuario: 'lojarel26', senha: 'segredo1' });
  assert.equal(est.precisaPagar, true);
  await n.sync.agora();
  assert.deepEqual(noDisco(), ['EST', 'S0', 'S1', 'S2', 'VELHO'], 'antes: só abrir apagava os 4 que já saíram, para sempre');
  await n.encerrar();

  // Relógio certo de novo, 2 dias depois: só o que saiu há mais de 12 meses some.
  await rel.avancar(2 * DIA);
  A.off = 0; n = A.novo();
  await n.entrar({ usuario: 'lojarel26', senha: 'segredo1' });
  await n.perfis.escolher(p.id);
  assert.equal((await n.sync.agora()).erro, null);
  assert.deepEqual((await n.cortes.pesquisar({})).map((c) => c.referencia).sort(), ['EST', 'S0', 'S1', 'S2']);
  assert.deepEqual(noDisco(), ['EST', 'S0', 'S1', 'S2']);
});

test('sessão encerrada pela nuvem com alterações na fila: ficam guardadas, aparecem como pendentes e sobem ao entrar de novo', async (t) => {
  const { rel, pc, nuvem } = await ambienteNucleo(t, 'cc-qa26-ses-');
  const A = pc('PC-A'), B = pc('PC-B');
  await A.nucleo.registrar({ nome: 'Loja', usuario: 'lojases26', senha: 'segredo1' });
  await A.nucleo.sync.agora(); await rel.avancar(1000); await A.nucleo.pagamento.simular();
  const p = await A.nucleo.perfis.criar('Ana'); await A.nucleo.perfis.escolher(p.id);
  await B.nucleo.entrar({ usuario: 'lojases26', senha: 'segredo1' }); await B.nucleo.perfis.escolher(p.id);
  // B sem internet trabalha; enquanto isso a senha é trocada em A (derruba os outros computadores).
  B.offline = true;
  const c1 = await B.nucleo.cortes.criar({ ...NOVO, referencia: 'OFF-1', data_entrada: '2026-12-20', data_validade: '2027-03-01' });
  const c2 = await B.nucleo.cortes.criar({ ...NOVO, referencia: 'OFF-2', data_entrada: '2026-12-21' });
  await B.nucleo.cortes.darBaixa(c2.id);
  await A.nucleo.conta.mudarSenha({ atual: 'segredo1', nova: 'segredo2' });
  B.offline = false;
  await assert.rejects(B.nucleo.sync.agora(), (e) => e.codigo === 'SESSAO_EXPIRADA');
  assert.equal(B.nucleo._ativo(), null, 'a conta fechou em B');
  const [salva] = await B.nucleo.contasSalvas();
  assert.equal(salva.pendentes, 2, 'a tela inicial sabe que há alterações que não subiram');
  const ids = () => nuvem.ctx.db.prepare('SELECT id FROM cortes WHERE excluido = 0').all().map((x) => x.id);
  assert.ok(!ids().includes(c1.id));
  // Entrar de novo (senha nova): sobe tudo, com a validade e a baixa.
  await B.nucleo.entrar({ usuario: 'lojases26', senha: 'segredo2' });
  assert.equal((await B.nucleo.sync.agora()).erro, null);
  const linha = (id) => nuvem.ctx.db.prepare('SELECT * FROM cortes WHERE id = ?').get(id);
  assert.equal(linha(c1.id).data_validade, '2027-03-01');
  assert.ok(linha(c2.id).data_saida);
  assert.equal((await B.nucleo.contasSalvas())[0].pendentes, 0);
});

test('tela inicial e demonstração: "Remover deste computador" avisa quando há alterações que não subiram', async () => {
  const tela = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'telas', 'inicial.js'), 'utf8');
  assert.match(tela, /c\.pendentes/);
  assert.match(tela, /ainda não foram enviadas/);
  // Demonstração sem internet: lança um produto, fecha a conta → a lista de contas mostra o pendente.
  const MOCK = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'mock-cc.js'), 'utf8');
  const falso = () => new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : falso()), apply: () => falso(), set: () => true });
  const ctx = { console: { ...console, info() {} }, URLSearchParams, Intl, Date, Math, JSON, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
    crypto: require('node:crypto').webcrypto, Error, Object, Array, String, Number, RegExp, Map, Set };
  ctx.window = ctx;
  ctx.location = { search: '?offline=1', hash: '', reload() {} };
  ctx.addEventListener = () => {};
  ctx.document = { body: null, addEventListener() {}, createElement: () => falso() };
  vm.createContext(ctx);
  vm.runInContext(MOCK, ctx, { filename: 'mock-cc.js' });
  const cc = ctx.cc;
  await cc.entrar({ usuario: 'silva', senha: '123456', manterConectado: true });
  const [perfil] = await cc.perfis.listar();
  await cc.perfis.escolher(perfil.id);
  await cc.cortes.criar({ ...NOVO, data_entrada: new Date().toISOString().slice(0, 10) });
  await cc.fecharConta();
  const silva = (await cc.contasSalvas()).find((c) => c.usuario === 'silva');
  assert.ok(silva.pendentes > 0, JSON.stringify(silva));
  // QA 27: a contagem é da conta (como o dados.json de cada uma): abrir e fechar a outra sem mexer não a muda, e a
  // outra não herda as alterações da Silva.
  const outraAntes = (await cc.contasSalvas()).find((c) => c.usuario === 'boaesperanca').pendentes;
  await cc.entrar({ usuario: 'boaesperanca', senha: '123456' });
  await cc.fecharConta();
  const depois = await cc.contasSalvas();
  assert.equal(depois.find((c) => c.usuario === 'boaesperanca').pendentes, outraAntes);
  assert.equal(depois.find((c) => c.usuario === 'silva').pendentes, silva.pendentes);
});

// ---------- aleatório: 3 computadores, sessões derrubadas, 402, vencimento, programa morto ----------
/**
 * Cada grupo de campos tem um "dono" (só ele mexe); qualquer um cria e (raramente) exclui. Ao longo: internet caindo,
 * respostas perdidas, computador bloqueado/removido pelo principal, senha trocada pelo "esqueci minha senha", estorno
 * (402), assinatura vencida, programa morto (abre de novo do disco) e entrar de novo. No fim (rede boa, desbloqueado,
 * pago, todos entram): nuvem e computadores iguais, filas vazias, cada campo com a última edição do dono, nenhum
 * produto criado sumiu e nenhum excluído voltou.
 */
async function rodada(t, semente, passos) {
  let seed = semente;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const rel = relogioFalso(Date.parse('2026-12-26T15:00:00.000Z'));
  const dataDir = pastaTemp('cc-qa26-fz-');
  const pastas = [dataDir];
  const log = console.log, aviso = console.warn, erro = console.error;
  const errosConsole = [];
  console.log = () => {}; console.warn = () => {}; console.error = (...a) => { errosConsole.push(a.map(String).join(' ')); };
  const vivosNucleos = [];
  let nuvem;
  t.after(async () => {
    await Promise.race([Promise.all(vivosNucleos.map((x) => x.encerrar().catch(() => {}))), esperar(500)]);
    if (nuvem) await nuvem.fechar();
    console.log = log; console.warn = aviso; console.error = erro;
    for (const p of pastas) fs.rmSync(p, { recursive: true, force: true });
  });
  nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok',
    limiteEntrar: 1e6, limiteEntrarErrosIp: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6, limitePagamento: 1e6,
    limiteSenhaAdmin: 1e6, limiteSenhaConta: 1e6, agora: () => new Date(rel.agora) });
  const base = `http://127.0.0.1:${await nuvem.escutar(0)}`;
  const chavePublicaPem = fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8');
  const db = nuvem.ctx.db;
  const usuario = 'fz' + semente;
  let senha = 'segredo1';

  function novoPC(nome, off) {
    const X = { nome, off, offline: false, perder: 0, aberto: false, perfil: false, pastaDados: pastaTemp('cc-qa26-fzud-'), pastaDocs: pastaTemp('cc-qa26-fzdocs-'), deviceId: crypto.randomUUID() };
    pastas.push(X.pastaDados, X.pastaDocs);
    X.criarNucleo = () => {
      const geracao = {};
      X.geracao = geracao;
      const fetchX = async (url, op) => {
        if (geracao.morto) return new Promise(() => {});
        if (X.offline) throw new TypeError('fetch failed');
        const r = await globalThis.fetch(url, op);
        if (geracao.morto) return new Promise(() => {}); // morreu com o pedido no ar (a nuvem já gravou)
        if (X.perder && op && op.method === 'POST' && String(url).includes('/v1/sync') && rnd() < X.perder) throw new TypeError('fetch failed');
        return r;
      };
      X.nucleo = criarNucleoTeste({
        pastaDados: X.pastaDados, pastaDocumentos: X.pastaDocs, cofre: cofreFalso,
        api: criarApiTeste({ baseUrl: base, fetch: fetchX, timeoutMs: 5000 }), chavePublicaPem, deviceId: X.deviceId, deviceNome: 'PC-' + nome,
        relogio: () => new Date(rel.agora + X.off),
        // Processo morto não roda mais nada.
        temporizador: { setTimeout: (fn, ms) => rel.temporizador.setTimeout(() => { if (!geracao.morto) fn(); }, ms), clearTimeout: (id) => rel.temporizador.clearTimeout(id) },
        emitir: (ev, d) => { if (!geracao.morto && ev === 'sync' && d.sessaoEncerrada) { X.aberto = false; X.perfil = false; } },
        intervaloSyncMs: 1e9, intervaloPagamentoMs: 1e9, esperaBackupMs: 1e9,
      });
      vivosNucleos.push(X.nucleo);
    };
    X.criarNucleo();
    return X;
  }
  const A = novoPC('a', 0), B = novoPC('b', 40_000), C = novoPC('c', -30_000);
  const comps = [A, B, C];
  const tolera = (e) => { if (!e || !e.codigo) throw e; };

  await A.nucleo.registrar({ nome: 'Loja', usuario, senha });
  A.aberto = true;
  await A.nucleo.sync.agora(); await rel.avancar(1000); await A.nucleo.pagamento.simular();
  const perfil = await A.nucleo.perfis.criar('Ana');
  for (const X of comps) {
    if (X !== A) { await X.nucleo.entrar({ usuario, senha }); X.aberto = true; }
    await X.nucleo.perfis.escolher(perfil.id); X.perfil = true;
  }
  const contaId = db.prepare('SELECT id FROM contas WHERE usuario = ?').get(usuario).id;

  const DONO = { a: ['cliente', 'referencia', 'data_validade'], b: ['observacao', 'total_pecas', 'valor_peca_centavos'], c: ['data_saida', 'data_entrada'] };
  const ultimo = new Map(), criados = new Set(), excluidos = new Set();
  const estat = { ops: 0, mortes: 0, derrubadas: 0, entradas: 0 };
  const diaRecente = (X) => { const d = new Date(rel.agora + X.off - Math.floor(rnd() * 200) * DIA); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

  async function op(X) {
    if (!X.aberto || !X.perfil) return;
    const n = X.nucleo;
    let vivos;
    try { vivos = await n.cortes.pesquisar({ limite: 5000 }); } catch (e) { tolera(e); return; }
    const r = rnd();
    try {
      if (!vivos.length || r < 0.12) {
        const campos = { cliente: 'C' + Math.floor(rnd() * 3), referencia: 'R' + Math.floor(rnd() * 100), total_pecas: 1 + Math.floor(rnd() * 50), valor_peca_centavos: 100, data_entrada: diaRecente(X) };
        if (rnd() < 0.5) campos.data_validade = '2027-0' + (1 + Math.floor(rnd() * 9)) + '-1' + Math.floor(rnd() * 9);
        criados.add((await n.cortes.criar(campos)).id); estat.ops++;
        return;
      }
      const c = pick(vivos);
      if (r < 0.15) { await n.cortes.excluir(c.id); excluidos.add(c.id); estat.ops++; return; }
      const g = pick(DONO[X.nome]);
      let v;
      if (g === 'data_saida') {
        if (c.data_saida) { await n.cortes.desfazerBaixa(c.id); v = null; } else v = (await n.cortes.darBaixa(c.id)).data_saida;
      } else {
        v = g === 'cliente' ? 'C' + Math.floor(rnd() * 50) : g === 'referencia' ? 'X' + Math.floor(rnd() * 99)
          : g === 'total_pecas' ? 1 + Math.floor(rnd() * 500) : g === 'valor_peca_centavos' ? Math.floor(rnd() * 900)
            : g === 'observacao' ? 'o' + Math.floor(rnd() * 999)
              : g === 'data_validade' ? (rnd() < 0.3 ? null : '2027-0' + (1 + Math.floor(rnd() * 9)) + '-2' + Math.floor(rnd() * 9))
                : diaRecente(X);
        if (g === 'data_entrada' && c.data_saida && v > c.data_saida) v = c.data_saida;
        await n.cortes.editar(c.id, { [g]: v });
      }
      ultimo.set(c.id + ':' + g, v); estat.ops++;
    } catch (e) { tolera(e); }
  }
  async function entrar(X) {
    if (!X.aberto) {
      try { await X.nucleo.entrar({ usuario, senha }); X.aberto = true; estat.entradas++; } catch (e) { tolera(e); return; }
    }
    if (!X.perfil) { try { await X.nucleo.perfis.escolher(perfil.id); X.perfil = true; } catch (e) { tolera(e); } }
  }
  async function pagar() {
    const X = comps.find((Y) => Y.aberto);
    if (!X) return;
    try { await rel.avancar(1000); await X.nucleo.pagamento.simular(); } catch (e) { tolera(e); }
  }
  async function derrubar(tipo) {
    estat.derrubadas++;
    if (tipo === 'bloquear' || tipo === 'remover' || tipo === 'desbloquear') {
      await entrar(A); // o principal age sobre os outros
      if (!A.aberto) return;
      try {
        if (tipo === 'desbloquear') { for (const b of await A.nucleo.aparelhos.bloqueados()) await A.nucleo.aparelhos.desbloquear(b.id); return; }
        const ap = db.prepare('SELECT id FROM aparelhos WHERE conta_id = ? AND device_id = ?').get(contaId, pick([B, C]).deviceId);
        if (ap) await (tipo === 'bloquear' ? A.nucleo.aparelhos.bloquear(ap.id) : A.nucleo.aparelhos.remover(ap.id));
      } catch (e) { tolera(e); }
    } else if (tipo === 'senha') {
      // "Esqueci minha senha" (código lido direto do banco de teste não existe: usa o e-mail da nuvem de teste).
      const api = criarApiTeste({ baseUrl: base });
      await api.chamar('POST', '/v1/senha/esqueci', { corpo: { usuario } });
      const { ultimoCodigo, emailDe } = require('./ajuda');
      const nova = 'segredo' + Math.floor(rnd() * 1e6);
      try { await api.chamar('POST', '/v1/senha/redefinir', { corpo: { usuario, codigo: await ultimoCodigo(base, emailDe(usuario)), nova } }); senha = nova; }
      catch (e) { if (e.codigo !== 'CODIGO_INCORRETO') throw e; }
    } else if (tipo === 'estorno') {
      const p = db.prepare('SELECT pagamento_id FROM pagamentos WHERE conta_id = ? AND estornado_em IS NULL ORDER BY rowid DESC LIMIT 1').get(contaId);
      if (!p) return;
      const r = await fetch(base + '/v1/webhooks/asaas', { method: 'POST', headers: { 'Content-Type': 'application/json', 'asaas-access-token': 'tok' },
        body: JSON.stringify({ id: 'evt_' + crypto.randomUUID(), event: 'PAYMENT_REFUNDED', payment: { id: p.pagamento_id, value: 89.9 } }) });
      assert.equal(r.status, 200);
    } else if (tipo === 'vencer') await rel.avancar(35 * DIA);
  }
  async function morrer(X) {
    // O programa morre (sem fechar a conta): o que estava no ar fica no ar; abre de novo do disco.
    estat.mortes++;
    X.geracao.morto = true;
    const velho = X.nucleo._ativo();
    if (velho) velho.conta.removida = true;
    X.aberto = false; X.perfil = false;
    X.criarNucleo();
    await entrar(X);
  }

  for (let passo = 0; passo < passos; passo++) {
    const X = pick(comps);
    const r = rnd();
    await rel.avancar(Math.floor(rnd() * 20_000));
    if (r < 0.55) await op(X);
    else if (r < 0.61) X.offline = !X.offline;
    else if (r < 0.65) X.perder = X.perder ? 0 : 0.3;
    else if (r < 0.658) await derrubar('bloquear');
    else if (r < 0.67) await derrubar('desbloquear');
    else if (r < 0.676) await derrubar('remover');
    else if (r < 0.684) await derrubar('senha');
    else if (r < 0.696) await derrubar('estorno');
    else if (r < 0.703) await derrubar('vencer');
    else if (r < 0.73) await pagar();
    else if (r < 0.75) await morrer(X);
    else if (r < 0.82) await entrar(X);
    else if (X.aberto) { try { await X.nucleo.sync.agora(); } catch (e) { tolera(e); } }
  }

  // Fim: rede boa, desbloqueia, paga e todos entram e sincronizam.
  for (const X of comps) { X.offline = false; X.perder = 0; }
  const pago = () => { const c = db.prepare('SELECT status, pago_ate FROM contas WHERE id = ?').get(contaId); return c.status === 'ativa' && c.pago_ate >= new Date(rel.agora - 3 * 3600_000).toISOString().slice(0, 10); };
  const errosFim = {};
  for (let i = 0; i < 6; i++) {
    if (!pago()) await pagar();
    await derrubar('desbloquear');
    for (const X of comps) {
      await entrar(X);
      if (X.aberto) { try { errosFim[X.nome] = (await X.nucleo.sync.agora()).erro; } catch (e) { tolera(e); errosFim[X.nome] = e.codigo; } }
    }
    await esperar(450); // sincronizações agendadas depois de cada alteração (400 ms, relógio de verdade)
  }
  assert.deepEqual(errosFim, { a: null, b: null, c: null }, 'todos sincronizam no fim');

  const linhas = db.prepare('SELECT * FROM cortes WHERE conta_id = ?').all(contaId);
  const vivosNuvem = linhas.filter((c) => !c.excluido);
  for (const c of vivosNuvem) {
    assert.ok(!excluidos.has(c.id), 'excluído voltou: ' + c.id);
    for (const campos of Object.values(DONO)) for (const g of campos) {
      const k = c.id + ':' + g;
      if (ultimo.has(k)) assert.equal(c[g] ?? null, ultimo.get(k), `${g} de ${c.id.slice(0, 8)}: vale a última edição do dono`);
    }
  }
  const ids = new Set(vivosNuvem.map((c) => c.id));
  for (const id of criados) if (!excluidos.has(id)) assert.ok(ids.has(id), 'produto criado sumiu: ' + id);
  const norm = (l) => JSON.stringify(l.map(({ id, cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, data_saida, data_validade, observacao }) =>
    ({ id, cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, data_saida, data_validade: data_validade ?? null, observacao })).sort((a, b) => a.id.localeCompare(b.id)));
  for (const X of comps) {
    const conta = X.nucleo._ativo().conta;
    assert.equal(conta.dados.outbox.length, 0, X.nome + ' fila vazia');
    assert.equal(norm(Object.values(conta.dados.cortes).filter((c) => !c.excluido)), norm(vivosNuvem), X.nome + ' igual à nuvem');
    assert.deepEqual(JSON.parse(fs.readFileSync(conta.arquivo, 'utf8')).cortes, JSON.parse(JSON.stringify(conta.dados.cortes)), X.nome + ' disco = memória');
  }
  assert.deepEqual(errosConsole, [], 'nenhum erro inesperado no log');
  assert.ok(estat.ops > 10 && estat.derrubadas > 3, JSON.stringify(estat));
}

// 200 sementes (as de 1 a 60 e 100 a 355) passaram com 250 passos na rodada; aqui algumas, mais curtas.
const SEMENTES = process.env.QA26_SEMENTES ? process.env.QA26_SEMENTES.split(',').map(Number) : [2, 38, 147];
for (const semente of SEMENTES) {
  test('aleatório: 3 computadores com sessões derrubadas, 402, vencimento e programa morto (semente ' + semente + ')', (t) => rodada(t, semente, 200));
}
