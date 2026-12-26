'use strict';
// QA16 — teste grátis no app (núcleo) contra a nuvem REAL em processo, com o MESMO relógio falso nos dois:
// a licença do teste acaba no instante de teste_ate (online e sem internet), a mensagem "Seu teste grátis acabou"
// (mesmo código e mesmo bloqueio da assinatura vencida), a proteção contra voltar o relógio, pagar e continuar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso, redeControlavel, relogioFalso, esperar } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

const HORA = 3600_000;
const MIN = 60_000;
const MSG = 'Seu teste grátis acabou. Agora assine para continuar usando.';
const T0 = Date.parse('2026-12-26T15:00:00.000Z'); // sábado 12:00 em Brasília

async function montar(t) {
  const rel = relogioFalso(T0);
  const dataDir = pastaTemp('cc-qa16-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE,
      dataDir, adminUsuario: 'admin.qa', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok',
      limiteEntrar: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6, limitePagamento: 1e6, limiteSenhaAdmin: 1e6,
      agora: () => new Date(rel.agora),
    });
  } finally { console.log = log; console.warn = aviso; }
  const base = `http://127.0.0.1:${await nuvem.escutar(0)}`;
  const chavePublicaPem = fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8');
  const pcs = [];
  function computador(nome) {
    const rede = redeControlavel();
    const eventos = [];
    const nucleo = criarNucleoTeste({
      pastaDados: pastaTemp('cc-qa16-ud-'), pastaDocumentos: pastaTemp('cc-qa16-docs-'), cofre: cofreFalso,
      api: criarApiTeste({ baseUrl: base, fetch: rede.fetch, timeoutMs: 3000 }),
      chavePublicaPem, deviceId: crypto.randomUUID(), deviceNome: nome,
      relogio: rel.relogio, temporizador: rel.temporizador,
      emitir: (ev, d) => { if (ev === 'sync') eventos.push({ ...d, em: rel.agora }); },
      intervaloSyncMs: 1e9, intervaloPagamentoMs: 1e9, esperaBackupMs: 1e9,
    });
    const pc = { nucleo, rede, eventos, ultimo: () => eventos[eventos.length - 1] };
    pcs.push(pc);
    return pc;
  }
  t.after(async () => {
    for (const p of pcs) { p.rede.offline = true; await Promise.race([p.nucleo.encerrar(), esperar(300)]); }
    await nuvem.fechar();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const adm = computador('PC-ADMIN');
  await adm.nucleo.entrar({ usuario: 'admin.qa', senha: 'senha-admin' });
  const idDe = async (usuario) => (await adm.nucleo.admin.clientes()).find((c) => c.usuario === usuario).conta_id;
  const darTeste = async (usuario, horas) => adm.nucleo.admin.acao(await idDe(usuario), { acao: 'teste_gratis', horas, senha: 'senha-admin' });
  return { rel, computador, adm, idDe, darTeste };
}
const CORTE = (referencia) => ({ cliente: 'Loja', referencia, total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-26' });
const recusa = (p, codigo, msg) => assert.rejects(p, (e) => {
  assert.equal(e.codigo, codigo, e.message);
  if (msg !== undefined) assert.equal(e.message, msg);
  return true;
});

/** Conta nova (pendente) aberta no computador X; o admin dá `horas` de teste; X atualiza e escolhe um perfil. */
async function contaEmTeste(m, X, usuario, horas) {
  const est = await X.nucleo.registrar({ nome: 'Empresa ' + usuario, usuario, senha: 'segredo1' });
  assert.equal(est.precisaPagar, true, 'conta nova precisa pagar');
  assert.equal(est.conta.teste_acabou, false);
  const cli = await m.darTeste(usuario, horas);
  assert.equal(cli.em_teste, true);
  const ate = new Date(m.rel.agora + horas * HORA).toISOString();
  await m.rel.avancar(1000); // (a licença nova só substitui a guardada se for emitida depois dela)
  const depois = await X.nucleo.estadoLogin(); // a tela consulta: a licença nova (do teste) chega
  assert.equal(depois.precisaPagar, false);
  assert.equal(depois.conta.em_teste, true);
  assert.equal(depois.conta.teste_ate, ate);
  const p = await X.nucleo.perfis.criar('Moacir');
  await X.nucleo.perfis.escolher(p.id);
  return p;
}

test('online: o app trava no instante exato do fim do teste, com a mensagem do teste; paga e continua com os dados', async (t) => {
  const m = await montar(t);
  const A = m.computador('PC-A');
  await contaEmTeste(m, A, 'lojateste', 24);
  const n0 = A.eventos.length;
  const fim = T0 + 24 * HORA;
  assert.ok(m.rel.esperas.includes(fim - m.rel.agora), 'timer agendado para o fim do teste (licença válida até teste_ate)');
  await A.nucleo.cortes.criar(CORTE('T-1'));

  await m.rel.avancar(fim - MIN - m.rel.agora);
  await A.nucleo.cortes.criar(CORTE('T-2')); // 1 min antes: tudo normal
  assert.ok(!A.eventos.slice(n0).some((e) => e.precisaPagar), 'ainda não travou');
  await m.rel.avancar(MIN); // no instante do fim o timer dispara
  const ev = A.ultimo();
  assert.equal(ev.precisaPagar, true);
  assert.equal(ev.em, fim);
  assert.equal(ev.conta.teste_acabou, true);
  assert.equal(ev.conta.em_teste, false);
  await recusa(A.nucleo.cortes.criar(CORTE('T-3')), 'ASSINATURA_INATIVA', MSG);
  await recusa(A.nucleo.cortes.pesquisar({}), 'ASSINATURA_INATIVA', MSG);
  await m.rel.avancar(MIN);
  const est = await A.nucleo.estadoLogin();
  assert.equal(est.precisaPagar, true);
  assert.equal(est.conta.teste_acabou, true);

  // paga (modo teste) e continua com tudo
  await A.nucleo.sync.agora();
  await m.rel.avancar(1000); // (relógio falso parado: a licença nova precisa ser emitida depois da guardada)
  const r = await A.nucleo.pagamento.simular();
  assert.equal(r.pago_ate, '2027-01-26', '30 dias contados do dia do pagamento (27/12), sem somar o teste');
  const liberado = await A.nucleo.estadoLogin();
  assert.equal(liberado.precisaPagar, false);
  assert.equal(liberado.conta.teste_acabou, false);
  assert.equal(liberado.conta.em_teste, false);
  assert.equal((await A.nucleo.sync.agora()).erro, null);
  assert.deepEqual((await A.nucleo.cortes.pesquisar({})).map((c) => c.referencia).sort(), ['T-1', 'T-2']);
  await A.nucleo.cortes.criar(CORTE('T-4'));
});

test('sem internet: a licença do teste vale até teste_ate e depois trava (mensagem do teste também sem internet)', async (t) => {
  const m = await montar(t);
  const A = m.computador('PC-A');
  await contaEmTeste(m, A, 'semnet', 48);
  const fim = T0 + 48 * HORA;
  // QA 17: abrir é sempre pela nuvem — fechada e sem internet não abre; ABERTA, a internet cai e a licença do teste vale.
  await A.nucleo.fecharConta();
  A.rede.offline = true;
  await recusa(A.nucleo.entrar({ usuario: 'semnet', senha: 'segredo1' }), 'SEM_INTERNET', 'Sem internet. Para abrir a conta é preciso estar conectado.');
  A.rede.offline = false;
  let est = await A.nucleo.entrar({ usuario: 'semnet', senha: 'segredo1' });
  A.rede.offline = true;
  await m.rel.avancar(30 * HORA);
  est = await A.nucleo.estadoLogin();
  assert.equal(est.offline, true);
  assert.equal(est.precisaPagar, false);
  assert.equal(est.conta.em_teste, true);
  await A.nucleo.perfis.escolher(est.perfis[0].id);
  await A.nucleo.cortes.criar(CORTE('OFF-1'));
  await m.rel.avancar(fim - MIN - m.rel.agora);
  await A.nucleo.cortes.criar(CORTE('OFF-2'));
  await m.rel.avancar(2 * MIN);
  assert.equal(A.ultimo().precisaPagar, true);
  assert.equal(A.ultimo().conta.teste_acabou, true);
  await recusa(A.nucleo.cortes.criar(CORTE('OFF-3')), 'ASSINATURA_INATIVA', MSG);
  await A.nucleo.sairDaConta();
  await recusa(A.nucleo.entrar({ usuario: 'semnet', senha: 'segredo1' }), 'SEM_INTERNET', 'Sem internet. Para abrir a conta é preciso estar conectado.');
  // a internet volta: abre, vai para o pagamento (mesmo bloqueio), paga e o que foi feito sem internet sobe
  A.rede.offline = false;
  est = await A.nucleo.entrar({ usuario: 'semnet', senha: 'segredo1' });
  assert.equal(est.precisaPagar, true);
  assert.equal(est.conta.teste_acabou, true);
  await A.nucleo.sync.agora(); // a rodada que a abertura começou termina (relógio falso parado: mesma hora da licença)
  await m.rel.avancar(1000);
  const pg = await A.nucleo.pagamento.simular();
  est = await A.nucleo.estadoLogin();
  assert.equal(est.precisaPagar, false);
  assert.equal(pg.pago_ate, '2027-01-27'); // 28/12 + 30 dias
  await A.nucleo.perfis.escolher(est.perfis[0].id);
  assert.equal((await A.nucleo.sync.agora()).erro, null);
  const B = m.computador('PC-B');
  const estB = await B.nucleo.entrar({ usuario: 'semnet', senha: 'segredo1' });
  await B.nucleo.perfis.escolher(estB.perfis[0].id);
  await B.nucleo.sync.agora();
  assert.deepEqual((await B.nucleo.cortes.pesquisar({})).map((c) => c.referencia).sort(), ['OFF-1', 'OFF-2']);
});

test('voltar o relógio não estica o teste (proteção da licença continua valendo)', async (t) => {
  const m = await montar(t);
  const A = m.computador('PC-A');
  await contaEmTeste(m, A, 'relogio', 24);
  const fim = T0 + 24 * HORA;
  A.rede.offline = true;
  // passou do fim sem internet…
  await m.rel.avancar(fim + HORA - m.rel.agora);
  await recusa(A.nucleo.cortes.criar(CORTE('R-1')), 'ASSINATURA_INATIVA', MSG);
  // …e a pessoa volta o relógio do computador para antes do fim: continua travado
  m.rel.agora = fim - 2 * HORA;
  await assert.rejects(A.nucleo.cortes.criar(CORTE('R-2')), { codigo: 'ASSINATURA_INATIVA' });
  await A.nucleo.sairDaConta();
  await assert.rejects(A.nucleo.entrar({ usuario: 'relogio', senha: 'segredo1' }), { codigo: 'SEM_INTERNET' });
  // relógio voltado DURANTE o teste (mais de 10 min) também trava, como numa licença paga
  const B = m.computador('PC-B');
  m.rel.agora = T0;
  await contaEmTeste(m, B, 'relogio2', 72);
  await m.rel.avancar(20 * HORA);
  await B.nucleo.cortes.criar(CORTE('R-3'));
  B.rede.offline = true;
  m.rel.agora = T0 + 2 * HORA;
  await assert.rejects(B.nucleo.cortes.criar(CORTE('R-4')), { codigo: 'ASSINATURA_INATIVA' });
});

test('admin pelo app: opção inválida, senha errada, conta bloqueada e cliente comum são recusados; 2º teste substitui', async (t) => {
  const m = await montar(t);
  const A = m.computador('PC-A');
  await A.nucleo.registrar({ nome: 'Empresa X', usuario: 'contax', senha: 'segredo1' });
  const id = await m.idDe('contax');
  for (const horas of [12, 96, '24', undefined]) {
    await recusa(m.adm.nucleo.admin.acao(id, { acao: 'teste_gratis', horas, senha: 'senha-admin' }), 'DADOS_INVALIDOS');
  }
  await recusa(m.adm.nucleo.admin.acao(id, { acao: 'teste_gratis', horas: 24, senha: 'errada' }), 'SENHA_INCORRETA');
  await recusa(m.adm.nucleo.admin.acao(id, { acao: 'teste_gratis', horas: 24 }), 'SENHA_INCORRETA');
  await recusa(A.nucleo.admin.acao(id, { acao: 'teste_gratis', horas: 24, senha: 'segredo1' }), 'PROIBIDO');
  await m.adm.nucleo.admin.acao(id, { acao: 'bloquear', senha: 'senha-admin' });
  await recusa(m.adm.nucleo.admin.acao(id, { acao: 'teste_gratis', horas: 72, senha: 'senha-admin' }), 'CONTA_BLOQUEADA');
  assert.equal((await A.nucleo.estadoLogin()).precisaPagar, true);
  await m.adm.nucleo.admin.acao(id, { acao: 'desbloquear', senha: 'senha-admin' });
  let c = await m.adm.nucleo.admin.acao(id, { acao: 'teste_gratis', horas: 72, senha: 'senha-admin' });
  assert.equal(c.teste_ate, new Date(T0 + 72 * HORA).toISOString());
  await m.rel.avancar(5 * HORA);
  c = await m.adm.nucleo.admin.acao(id, { acao: 'teste_gratis', horas: 24, senha: 'senha-admin' });
  assert.equal(c.teste_ate, new Date(T0 + 29 * HORA).toISOString(), 'substitui (agora + 24 h), não soma');
  const est = await A.nucleo.estadoLogin();
  assert.equal(est.conta.teste_ate, c.teste_ate);
  assert.equal(est.precisaPagar, false);
});

test('durante o teste, só 3 computadores usam a conta ao mesmo tempo', async (t) => {
  const m = await montar(t);
  const A = m.computador('PC-A');
  const p = await contaEmTeste(m, A, 'tresuso', 48);
  const outros = [m.computador('PC-B'), m.computador('PC-C'), m.computador('PC-D')];
  for (const X of [A, ...outros]) {
    if (X !== A) { await X.nucleo.entrar({ usuario: 'tresuso', senha: 'segredo1' }); await X.nucleo.perfis.escolher(p.id); }
  }
  for (const X of [A, outros[0], outros[1]]) assert.equal((await X.nucleo.sync.agora()).erro, null);
  const st = await outros[2].nucleo.sync.agora();
  assert.equal(st.erro, 'LIMITE_EM_USO');
  await recusa(outros[2].nucleo.cortes.criar(CORTE('X')), 'LIMITE_EM_USO');
  await outros[0].nucleo.sairDaConta(); // fecha um: libera a vaga
  assert.equal((await outros[2].nucleo.sync.agora()).erro, null);
  await outros[2].nucleo.cortes.criar(CORTE('Y'));
});
