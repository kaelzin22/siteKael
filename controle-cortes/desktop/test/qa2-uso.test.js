'use strict';
// QA 2: limite de 3 computadores USANDO a conta ao mesmo tempo (liberação da vaga, trava gravada) e
// outros casos do núcleo. Nuvem real em processo; a rede de cada computador pode cair ou ficar lenta.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso, esperar } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

async function subir(opcoes = {}) {
  const dataDir = pastaTemp('cc-qa2-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE,
      dataDir, adminUsuario: 'admin.qa2', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok',
      limiteEntrar: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6, limitePagamento: 1e6, limiteSenhaAdmin: 1e6,
      limiteEntrarErrosIp: 1e6,
      ...opcoes,
    });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  const base = `http://127.0.0.1:${porta}`;
  const api = criarApiTeste({ baseUrl: base });
  const adm = await api.chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.qa2', senha: 'senha-admin', device_id: crypto.randomUUID() } });
  const acao = (contaId, corpo) => api.chamar('PUT', '/v1/admin/clientes/' + contaId, { token: adm.access_token, corpo: { senha: 'senha-admin', ...corpo } });
  return {
    base, api, dataDir,
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'),
    liberar: (contaId) => acao(contaId, { acao: 'mais_um_mes' }),
    acao,
    async fechar() { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}

/**
 * Rede de um computador: pode cair (`offline`) e pode "segurar" pedidos (`segurar(filtro)` devolve
 * {chegou, soltar}): o pedido só sai para a nuvem depois de `soltar()` — simula rede lenta.
 */
function rede() {
  const r = { offline: false, pedidos: [], travas: [], falsas: [] };
  r.fetch = async (url, init = {}) => {
    const metodo = init.method || 'GET';
    const rota = String(url).replace(/^https?:\/\/[^/]+/, '');
    r.pedidos.push(`${metodo} ${rota}`);
    if (r.offline) throw new TypeError('fetch failed');
    const falsa = r.falsas.find((f) => f.filtro(metodo, rota));
    if (falsa) return new Response(falsa.corpo, { status: falsa.status, headers: { 'Content-Type': falsa.tipo } });
    const trava = r.travas.find((t) => !t.usada && t.filtro(metodo, rota));
    if (trava) { trava.usada = true; trava.avisar(); await trava.porta; }
    if (r.offline) throw new TypeError('fetch failed');
    return globalThis.fetch(url, init);
  };
  /** Responde no lugar da nuvem (ex.: servidor com defeito, proxy respondendo HTML). */
  r.responder = (filtro, status, corpo, tipo = 'application/json') => { const f = { filtro, status, corpo, tipo }; r.falsas.push(f); return () => r.falsas.splice(r.falsas.indexOf(f), 1); };
  r.segurar = (filtro) => {
    const t = { filtro, usada: false };
    t.chegou = new Promise((ok) => { t.avisar = ok; });
    t.porta = new Promise((ok) => { t.soltar = ok; });
    r.travas.push(t);
    return t;
  };
  return r;
}

function computador(nuvem, nome, extra = {}) {
  const net = rede();
  const eventos = [];
  const pastaDados = extra.pastaDados || pastaTemp('cc-qa2-ud-');
  const docs = extra.docs || pastaTemp('cc-qa2-docs-');
  const deviceId = extra.deviceId || crypto.randomUUID();
  const nucleo = criarNucleoTeste({
    pastaDados, pastaDocumentos: docs, cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: nuvem.base, fetch: net.fetch, timeoutMs: 3000 }),
    chavePublicaPem: nuvem.chavePublicaPem, deviceId, deviceNome: nome,
    emitir: (ev, d) => eventos.push([ev, d]), intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000, esperaBackupMs: 20,
    ...(extra.nucleo || {}),
  });
  return { nucleo, rede: net, eventos, pastaDados, docs, deviceId, ultimo: () => [...eventos].reverse().find(([e]) => e === 'sync')?.[1] };
}

const CORTE = (referencia) => ({ cliente: 'Loja', referencia, total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01' });
const rejeita = (p, codigo) => assert.rejects(p, (e) => { assert.equal(e.codigo, codigo, e.message); return true; });

async function contaPronta(nuvem, X, usuario, senha = 'segredo1', perfil = 'Ana') {
  await X.nucleo.registrar({ nome: 'Conta ' + usuario, usuario, senha });
  await nuvem.liberar(X.nucleo._ativo().conta.dados.conta.id);
  await X.nucleo.estadoLogin();
  const p = await X.nucleo.perfis.criar(perfil);
  await X.nucleo.perfis.escolher(p.id);
  return p;
}

/** A abre a conta; B e C entram e sincronizam (3 vagas ocupadas); D entra mas fica sem vaga. */
async function quatroComputadores(t, usuario) {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const pcs = ['A', 'B', 'C', 'D'].map((n) => computador(nuvem, n));
  t.after(() => Promise.all(pcs.map((x) => x.nucleo.encerrar())));
  const [A, B, C, D] = pcs;
  const p = await contaPronta(nuvem, A, usuario);
  for (const X of [B, C, D]) { await X.nucleo.entrar({ usuario, senha: 'segredo1' }); await X.nucleo.perfis.escolher(p.id); }
  for (const X of [A, B, C]) assert.equal((await X.nucleo.sync.agora()).erro, null);
  assert.equal((await D.nucleo.sync.agora()).erro, 'LIMITE_EM_USO');
  return { nuvem, A, B, C, D, p };
}

test('sair da conta durante uma sincronização (GET /v1/sync ainda a caminho) libera a vaga de verdade', async (t) => {
  const { C, D } = await quatroComputadores(t, 'qa2corrida1');
  const trava = C.rede.segurar((m, r) => m === 'GET' && r.startsWith('/v1/sync'));
  const rodada = C.nucleo.sync.agora().catch(() => {});
  await trava.chegou;
  const saindo = C.nucleo.sairDaConta();
  await esperar(30);
  trava.soltar(); // o pedido de sincronização chega à nuvem só agora
  await saindo;
  await rodada;
  await esperar(50);
  assert.equal((await D.nucleo.sync.agora()).erro, null, 'a vaga de C foi liberada (o DELETE /v1/uso não pode chegar antes da sincronização em andamento)');
});

test('sair da conta no começo de uma sincronização: a rodada não continua depois de fechar a conta', async (t) => {
  const { C, D } = await quatroComputadores(t, 'qa2corrida2');
  const trava = C.rede.segurar((m, r) => m === 'GET' && r === '/v1/eu');
  const rodada = C.nucleo.sync.agora().catch(() => {});
  await trava.chegou;
  const saindo = C.nucleo.sairDaConta();
  await esperar(30);
  trava.soltar();
  await saindo;
  await rodada;
  await esperar(50);
  // "parei de usar": DELETE /v1/uso ("Manter conectado") ou POST /v1/sair (sem ele, QA 17: encerra a sessão)
  const depois = C.rede.pedidos.slice(Math.max(C.rede.pedidos.lastIndexOf('DELETE /v1/uso'), C.rede.pedidos.lastIndexOf('POST /v1/sair')));
  assert.ok(depois.length > 0 && /\/v1\/(uso|sair)$/.test(depois[0]), 'mandou o "parei de usar"');
  assert.ok(!depois.some((x) => x.includes('/v1/sync')), 'nenhuma sincronização depois de liberar a vaga: ' + depois.join(', '));
  assert.equal((await D.nucleo.sync.agora()).erro, null);
});

test('fechar o programa: não trava sem internet, com a nuvem muda nem com a sessão encerrada (e não deixa rejeição solta)', async (t) => {
  const soltas = [];
  const pegar = (e) => soltas.push(e);
  process.on('unhandledRejection', pegar);
  t.after(() => process.off('unhandledRejection', pegar));
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A'), B = computador(nuvem, 'B');
  t.after(() => Promise.all([A.nucleo.encerrar(), B.nucleo.encerrar()]));
  const p = await contaPronta(nuvem, A, 'qa2fechar');
  await B.nucleo.entrar({ usuario: 'qa2fechar', senha: 'segredo1' });
  await B.nucleo.perfis.escolher(p.id);
  // 1) sem internet: fecha na hora
  A.rede.offline = true;
  let t0 = Date.now();
  await A.nucleo.encerrar();
  assert.ok(Date.now() - t0 < 1000, 'sem internet fecha logo');
  assert.equal(A.nucleo._ativo(), null);
  // 2) nuvem que não responde: no máximo ~2 s
  A.rede.offline = false;
  await A.nucleo.entrar({ usuario: 'qa2fechar', senha: 'segredo1' });
  A.rede.segurar((m, r) => (m === 'DELETE' && r === '/v1/uso') || (m === 'POST' && r === '/v1/sair')); // nunca solta
  t0 = Date.now();
  await A.nucleo.encerrar();
  assert.ok(Date.now() - t0 < 2600, 'com a nuvem muda fecha em até ~2 s');
  // 3) sessão encerrada pela nuvem (o principal A desconectou o B): o B fecha sem erro
  await A.nucleo.entrar({ usuario: 'qa2fechar', senha: 'segredo1' });
  const lista = await A.nucleo.aparelhos.listar();
  await A.nucleo.aparelhos.remover(lista.find((x) => x.nome === 'B').id);
  B.nucleo._ativo().sessao.temAccess(); // (o access de B continua em memória, mas a família foi cortada)
  t0 = Date.now();
  await B.nucleo.encerrar();
  assert.ok(Date.now() - t0 < 2600);
  await B.nucleo.encerrar(); // de novo, sem conta aberta
  await esperar(50);
  assert.deepEqual(soltas, []);
});

test('trava de uso é por conta: outra conta no mesmo computador não fica travada, e a travada continua travada', async (t) => {
  const { nuvem, D, p } = await quatroComputadores(t, 'qa2trava1');
  assert.equal((await D.nucleo.sync.estado()).limiteEmUso, true);
  await D.nucleo.sairDaConta();
  // outra conta, livre, no mesmo computador
  await D.nucleo.registrar({ nome: 'Outra', usuario: 'qa2trava2', senha: 'segredo2' });
  await nuvem.liberar(D.nucleo._ativo().conta.dados.conta.id);
  const est = await D.nucleo.estadoLogin();
  assert.equal(est.limiteEmUso, false);
  const p2 = await D.nucleo.perfis.criar('Bia');
  await D.nucleo.perfis.escolher(p2.id);
  await D.nucleo.cortes.criar(CORTE('Y-1'));
  assert.equal((await D.nucleo.sync.agora()).limiteEmUso, false);
  // trocar direto para a primeira conta (sem "sair"): sem internet não abre (QA 17); com internet continua travada
  D.rede.offline = true;
  await rejeita(D.nucleo.entrar({ usuario: 'qa2trava1', senha: 'segredo1' }), 'SEM_INTERNET');
  D.rede.offline = false;
  const e1 = await D.nucleo.entrar({ usuario: 'qa2trava1', senha: 'segredo1' });
  assert.equal(e1.limiteEmUso, true, 'a trava gravada vale desde a abertura');
  await D.nucleo.perfis.escolher(p.id);
  assert.equal((await D.nucleo.sync.agora()).limiteEmUso, true);
  await rejeita(D.nucleo.cortes.criar(CORTE('X-1')), 'LIMITE_EM_USO');
});

test('trava de uso: outros erros não travam; assinatura vencida não destrava sozinha; pagou e há vaga → destrava', async (t) => {
  const { nuvem, A, B, C, D, p } = await quatroComputadores(t, 'qa2trava3');
  const contaId = A.nucleo._ativo().conta.dados.conta.id;
  // B e C fecham: há vaga, mas antes disso a assinatura vence
  await nuvem.acao(contaId, { acao: 'definir_vencimento', pago_ate: '2020-01-01' });
  await B.nucleo.encerrar(); await C.nucleo.encerrar();
  const st = await D.nucleo.sync.agora();
  assert.equal(st.erro, 'ASSINATURA_INATIVA');
  assert.equal(st.precisaPagar, true);
  assert.equal(st.limiteEmUso, true, 'a vencida não destrava a vaga (só uma sincronização que deu certo)');
  await rejeita(D.nucleo.cortes.criar(CORTE('D-1')), 'ASSINATURA_INATIVA');
  // A (que não estava travado) não fica travado por causa do 402
  const sa = await A.nucleo.sync.agora();
  assert.equal(sa.erro, 'ASSINATURA_INATIVA');
  assert.equal(sa.limiteEmUso, false);
  // pagou → D sincroniza com vaga e destrava
  await nuvem.liberar(contaId);
  await D.nucleo.estadoLogin();
  const st2 = await D.nucleo.sync.agora();
  assert.equal(st2.erro, null);
  assert.equal(st2.limiteEmUso, false);
  await D.nucleo.perfis.escolher(p.id);
  await D.nucleo.cortes.criar(CORTE('D-2'));
});

test('trava de uso: remover a conta do computador e entrar de novo não herda a trava antiga', async (t) => {
  const { A, B, D, p } = await quatroComputadores(t, 'qa2trava4');
  await D.nucleo.removerContaDoComputador({ usuario: 'qa2trava4', senha: 'segredo1' });
  await B.nucleo.encerrar(); // abre vaga
  await esperar(100); // remoção do aparelho na nuvem (melhor esforço, em segundo plano)
  const lista = await A.nucleo.aparelhos.listar();
  assert.ok(!lista.some((x) => x.nome === 'D'), 'o computador D saiu da lista');
  const e = await D.nucleo.entrar({ usuario: 'qa2trava4', senha: 'segredo1' });
  assert.equal(e.limiteEmUso, false);
  await D.nucleo.perfis.escolher(p.id);
  assert.equal((await D.nucleo.sync.agora()).erro, null);
  await D.nucleo.cortes.criar(CORTE('D-1'));
});

test('nuvem com defeito (500) ao entrar: não abre (QA 17: nada de abrir sem a nuvem) e mostra o erro do servidor', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A');
  t.after(() => A.nucleo.encerrar());
  const p = await contaPronta(nuvem, A, 'qa2defeito');
  await A.nucleo.cortes.criar(CORTE('Z-1'));
  await A.nucleo.sync.agora();
  await A.nucleo.sairDaConta();
  const tirar = A.rede.responder((m, r) => r === '/v1/entrar', 500, JSON.stringify({ erro: 'Erro interno no servidor.', codigo: 'ERRO_INTERNO' }));
  await rejeita(A.nucleo.entrar({ usuario: 'qa2defeito', senha: 'segredo1' }), 'ERRO_INTERNO');
  await rejeita(A.nucleo.entrar({ usuario: 'qa2outra', senha: 'segredo1' }), 'ERRO_INTERNO');
  assert.equal(A.nucleo._ativo(), null);
  tirar();
  // a nuvem volta: abre normalmente, com os dados
  const e = await A.nucleo.entrar({ usuario: 'qa2defeito', senha: 'segredo1' });
  assert.equal(e.offline, false);
  await A.nucleo.perfis.escolher(p.id);
  assert.equal((await A.nucleo.cortes.pesquisar({})).length, 1);
});

test('401 que não veio da nuvem (proxy respondendo HTML) não apaga a sessão nem a licença do computador', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A');
  t.after(() => A.nucleo.encerrar());
  const p = await contaPronta(nuvem, A, 'qa2proxy');
  const tirar = A.rede.responder(() => true, 401, '<html>Autenticação do proxy</html>', 'text/html');
  const st = await A.nucleo.sync.agora();
  assert.equal(st.erro, 'RESPOSTA_INVALIDA');
  assert.ok(A.nucleo._ativo(), 'a conta continua aberta');
  assert.ok(A.nucleo._ativo().conta.lerRefresh(), 'a sessão guardada continua');
  assert.equal((await A.nucleo.sync.estado()).licencaValida, true);
  tirar();
  await A.nucleo.perfis.escolher(p.id);
  assert.equal((await A.nucleo.sync.agora()).erro, null, 'com a rede normal volta a sincronizar');
});

test('restaurar backup antigo não traz de volta cortes que saíram há mais de 12 meses (retenção)', () => {
  const { criarStore } = require('../lib/store');
  const { somarMeses, hojeLocal } = require('../lib/corte');
  const store = criarStore({ pastaBase: pastaTemp('cc-qa2-ret-'), cofre: cofreFalso });
  const conta = store.criar('qa2ret');
  const hoje = hojeLocal();
  const velho = somarMeses(hoje, -13);
  const recente = somarMeses(hoje, -11);
  const c = (data_saida) => ({ id: crypto.randomUUID(), cliente: 'Loja', referencia: 'R', total_pecas: 1, valor_peca_centavos: 0,
    data_entrada: somarMeses(hoje, -14), data_saida, observacao: '', entrada_por: '', saida_por: '', alterado_por: '',
    criado_em: new Date().toISOString(), alterado_em: new Date().toISOString(), excluido: 0, rev: null });
  const antigo = c(velho), ok = c(recente), estoque = c(null);
  const r = conta.importar([antigo, ok, estoque]);
  assert.deepEqual(r, { importados: 2, ignorados: 1 });
  assert.equal(conta.dados.cortes[antigo.id], undefined);
  assert.ok(!conta.dados.outbox.includes(antigo.id), 'não sobe para a nuvem (nem desce para os outros computadores)');
});

test('travado sem vaga: a sincronização de 30 s continua tentando e a tela libera sozinha quando abre vaga', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const [A, B, C] = ['A', 'B', 'C'].map((n) => computador(nuvem, n));
  const D = computador(nuvem, 'D', { nucleo: { intervaloSyncMs: 150 } });
  t.after(() => Promise.all([A, B, C, D].map((x) => x.nucleo.encerrar())));
  const p = await contaPronta(nuvem, A, 'qa2intervalo');
  for (const X of [B, C]) { await X.nucleo.entrar({ usuario: 'qa2intervalo', senha: 'segredo1' }); await X.nucleo.sync.agora(); }
  await D.nucleo.entrar({ usuario: 'qa2intervalo', senha: 'segredo1' });
  await D.nucleo.perfis.escolher(p.id);
  const ate = async (cond) => { for (let i = 0; i < 100 && !cond(); i++) await esperar(30); assert.ok(cond()); };
  await ate(() => D.ultimo()?.limiteEmUso === true);
  await esperar(400);
  assert.equal(D.ultimo().limiteEmUso, true, 'continua travado enquanto não há vaga');
  await C.nucleo.sairDaConta();
  await ate(() => D.ultimo()?.limiteEmUso === false);
  await D.nucleo.cortes.criar(CORTE('D-1'));
});

test('trocar de conta direto (sem "sair") e remover a conta do computador também liberam a vaga', async (t) => {
  const { nuvem, B, C, D } = await quatroComputadores(t, 'qa2troca1');
  // C entra em outra conta sem sair da primeira
  const outro = computador(nuvem, 'Outro');
  t.after(() => outro.nucleo.encerrar());
  await outro.nucleo.registrar({ nome: 'Outra', usuario: 'qa2troca2', senha: 'segredo9' });
  await C.nucleo.entrar({ usuario: 'qa2troca2', senha: 'segredo9' });
  await esperar(100);
  assert.equal((await D.nucleo.sync.agora()).erro, null, 'a vaga de C na primeira conta foi liberada');
  // B remove a conta do computador: D já usa; um 4º (C de volta) consegue a vaga de B
  await B.nucleo.removerContaDoComputador({ usuario: 'qa2troca1', senha: 'segredo1' });
  await esperar(100);
  await C.nucleo.entrar({ usuario: 'qa2troca1', senha: 'segredo1' });
  assert.equal((await C.nucleo.sync.agora()).erro, null, 'a vaga de B foi liberada');
});

test('entrar de novo na mesma conta com uma sincronização a caminho: o "parei de usar" antigo não solta a vaga nova', async (t) => {
  const { C, D } = await quatroComputadores(t, 'qa2reentrar');
  const trava = C.rede.segurar((m, r) => m === 'GET' && r.startsWith('/v1/sync'));
  const rodada = C.nucleo.sync.agora().catch(() => {});
  await trava.chegou;
  const entrando = C.nucleo.entrar({ usuario: 'qa2reentrar', senha: 'segredo1' });
  await esperar(150);
  trava.soltar();
  await entrando;
  await rodada;
  await esperar(300); // a sincronização da nova abertura (e o "parei de usar" da antiga) chegam à nuvem
  assert.equal((await D.nucleo.sync.agora()).erro, 'LIMITE_EM_USO', 'C continua usando: D não pode pegar a vaga dele');
  assert.equal((await C.nucleo.sync.agora()).erro, null, 'C continua com a vaga');
});

test('sessão antiga encerrada pela nuvem depois de entrar de novo não apaga a sessão nova nem fecha a conta', async () => {
  const { criarSessao } = require('../lib/nucleo');
  const { ErroApp } = require('../lib/api');
  let soltar;
  const api = {
    chamar: (metodo, rota) => {
      if (rota === '/v1/renovar') return new Promise((_, falhar) => { soltar = () => falhar(new ErroApp('Sessão encerrada.', 'SESSAO_INVALIDA', 401)); });
      return Promise.resolve({ ok: true });
    },
  };
  const conta = { dados: { licenca: 'LIC-NOVA' }, refresh: 'r-antigo', lerRefresh() { return this.refresh; }, guardarRefresh(t) { this.refresh = t; }, salvar() {} };
  let encerrou = 0;
  const antiga = criarSessao({ api, conta, deviceId: 'd', aoAtualizar: () => {}, aoEncerrar: () => { encerrou++; } });
  const pedido = antiga.chamar('DELETE', '/v1/uso').catch((e) => e);
  await new Promise((r) => setImmediate(r));
  conta.refresh = 'r-novo'; // entrou de novo com a senha: sessão nova guardada
  soltar();
  const e = await pedido;
  assert.equal(e.status, 401);
  assert.equal(conta.refresh, 'r-novo', 'a sessão nova continua guardada');
  assert.equal(conta.dados.licenca, 'LIC-NOVA', 'a licença continua');
  assert.equal(encerrou, 0, 'a conta aberta não é fechada');
  // sem troca no meio: encerra de verdade
  const sozinha = criarSessao({ api, conta, deviceId: 'd', aoAtualizar: () => {}, aoEncerrar: () => { encerrou++; } });
  const p2 = sozinha.chamar('GET', '/v1/eu').catch((x) => x);
  await new Promise((r) => setImmediate(r));
  soltar();
  assert.equal((await p2).codigo, 'SESSAO_EXPIRADA');
  assert.equal(conta.refresh, null);
  assert.equal(encerrou, 1);
});

test('sincronização lenta (mais de 2 s) ao sair e entrar de novo: o "parei de usar" atrasado não solta a vaga da nova abertura', async (t) => {
  const { C, D } = await quatroComputadores(t, 'qa2lenta');
  const trava = C.rede.segurar((m, r) => m === 'GET' && r.startsWith('/v1/sync'));
  const rodada = C.nucleo.sync.agora().catch(() => {});
  await trava.chegou;
  await C.nucleo.sairDaConta(); // desiste de esperar depois de ~2 s
  await C.nucleo.entrar({ usuario: 'qa2lenta', senha: 'segredo1' });
  await esperar(200);
  trava.soltar(); // a rodada antiga termina agora (o DELETE antigo sairia só agora)
  await rodada;
  await esperar(200);
  assert.equal((await D.nucleo.sync.agora()).erro, 'LIMITE_EM_USO', 'C continua usando: a vaga é dele');
});

test('id de corte "__proto__"/"constructor" vindo da tela é recusado (não polui Object.prototype no processo main)', () => {
  const { criarStore } = require('../lib/store');
  const conta = criarStore({ pastaBase: pastaTemp('cc-qa2-proto-'), cofre: cofreFalso }).criar('qa2proto');
  const campos = { cliente: 'X', referencia: 'R', total_pecas: 1, data_entrada: '2026-01-01' };
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '__PROTO__']) {
    assert.throws(() => conta.editar(id, campos, 'Ana'), { codigo: 'NAO_ENCONTRADO' });
    assert.throws(() => conta.darBaixa(id, '2026-01-02', 'Ana'), { codigo: 'NAO_ENCONTRADO' });
    assert.throws(() => conta.desfazerBaixa(id, 'Ana'), { codigo: 'NAO_ENCONTRADO' });
    assert.throws(() => conta.excluir(id), { codigo: 'NAO_ENCONTRADO' });
  }
  assert.equal(({}).cliente, undefined);
  assert.equal(({}).alterado_por, undefined);
  assert.equal(({}).data_saida, undefined);
  assert.deepEqual(conta.dados.outbox, []);
});

test('travado sem vaga: não altera perfis nem o nome da conta; o que serve para sair da espera continua funcionando', async (t) => {
  const { A, D, p } = await quatroComputadores(t, 'qa2travaperfis');
  const outro = await A.nucleo.perfis.criar('Bia');
  await rejeita(D.nucleo.perfis.criar('Caio'), 'LIMITE_EM_USO');
  await rejeita(D.nucleo.perfis.renomear(outro.id, 'Bianca'), 'LIMITE_EM_USO');
  await rejeita(D.nucleo.perfis.excluir(outro.id), 'LIMITE_EM_USO');
  await rejeita(D.nucleo.conta.mudarNome('Nome novo'), 'LIMITE_EM_USO');
  assert.deepEqual((await A.nucleo.perfis.listar()).map((x) => x.nome), ['Ana', 'Bia'], 'nada mudou na nuvem');
  assert.equal((await A.nucleo.estadoLogin()).conta.nome, 'Conta qa2travaperfis');
  // continuam funcionando
  assert.equal((await D.nucleo.perfis.listar()).length, 2);
  await D.nucleo.perfis.escolher(p.id);
  assert.equal((await D.nucleo.aparelhos.listar()).length, 1, 'não é o principal: vê só a si mesmo');
  assert.ok(await D.nucleo.pagamento.estado());
  assert.equal((await D.nucleo.sync.agora()).limiteEmUso, true);
  await D.nucleo.conta.mudarSenha({ atual: 'segredo1', nova: 'segredo2' });
  await D.nucleo.sairDaConta();
});

test('fechar o programa com uma sincronização presa (rede lenta) manda o "parei de usar" assim mesmo, em até ~2 s', async (t) => {
  const { C, D } = await quatroComputadores(t, 'qa2presa');
  const trava = C.rede.segurar((m, r) => m === 'GET' && r.startsWith('/v1/sync')); // nunca solta
  C.nucleo.sync.agora().catch(() => {});
  await trava.chegou;
  const t0 = Date.now();
  await C.nucleo.encerrar();
  const levou = Date.now() - t0;
  assert.ok(levou < 2600, 'fechou em ' + levou + ' ms');
  // sem "Manter conectado" o "parei de usar" é o POST /v1/sair (encerra a sessão e libera a vaga)
  assert.ok(C.rede.pedidos.includes('POST /v1/sair'), 'o "parei de usar" foi mandado');
  await esperar(100);
  assert.equal((await D.nucleo.sync.agora()).erro, null, 'a vaga de C foi liberada na hora');
  trava.soltar();
});
