'use strict';
// QA de contas, login, perfis e computadores no núcleo do app (nuvem real em processo).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso, redeControlavel, esperar } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

async function subir(opcoes = {}) {
  const dataDir = pastaTemp('cc-qa-contas-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE,
      dataDir, adminUsuario: 'admin.qa', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok',
      limiteEntrar: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6, limitePagamento: 1e6, limiteSenhaAdmin: 1e6,
      ...opcoes,
    });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  const base = `http://127.0.0.1:${porta}`;
  const api = criarApiTeste({ baseUrl: base });
  const adm = await api.chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.qa', senha: 'senha-admin', device_id: crypto.randomUUID() } });
  return {
    base,
    api,
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'),
    liberar: (contaId) => api.chamar('PUT', '/v1/admin/clientes/' + contaId, { token: adm.access_token, corpo: { acao: 'mais_um_mes', senha: 'senha-admin' } }),
    async fechar() { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}

function computador(nuvem, nome, extra = {}) {
  const rede = redeControlavel();
  const eventos = [];
  const pastaDados = extra.pastaDados || pastaTemp('cc-qa-ud-');
  const docs = pastaTemp('cc-qa-docs-');
  const nucleo = criarNucleoTeste({
    pastaDados, pastaDocumentos: docs, cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: nuvem.base, fetch: rede.fetch, timeoutMs: 3000 }),
    chavePublicaPem: nuvem.chavePublicaPem, deviceId: extra.deviceId || crypto.randomUUID(), deviceNome: nome,
    emitir: (ev, d) => eventos.push([ev, d]), intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000, esperaBackupMs: 20,
  });
  return { nucleo, rede, eventos, pastaDados, docs, ultimo: () => [...eventos].reverse().find(([e]) => e === 'sync')?.[1] };
}

const CORTE = (referencia) => ({ cliente: 'Loja', referencia, total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-12-01' });
const rejeita = (p, codigo) => assert.rejects(p, (e) => { assert.equal(e.codigo, codigo, e.message); return true; });
async function esperarAte(cond, ms = 5000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { if (await cond()) return; await esperar(20); }
  throw new Error('condição não aconteceu a tempo');
}

/** Registra a conta no computador X, libera o pagamento e cria/escolhe um perfil. */
async function contaPronta(nuvem, X, usuario, senha = 'segredo1', perfil = 'Ana') {
  await X.nucleo.registrar({ nome: 'Conta ' + usuario, usuario, senha });
  await nuvem.liberar(X.nucleo._ativo().conta.dados.conta.id);
  await X.nucleo.estadoLogin();
  const p = await X.nucleo.perfis.criar(perfil);
  await X.nucleo.perfis.escolher(p.id);
  return p;
}

test('computador desconectado por outro: perde o acesso na hora e não abre mais sem internet', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A'), C = computador(nuvem, 'C');
  t.after(() => { A.nucleo.encerrar(); C.nucleo.encerrar(); });
  const p = await contaPronta(nuvem, A, 'contaremovida');
  await C.nucleo.entrar({ usuario: 'contaremovida', senha: 'segredo1' });
  await C.nucleo.perfis.escolher(p.id);
  const lista = await A.nucleo.aparelhos.listar();
  await A.nucleo.aparelhos.remover(lista.find((x) => x.nome === 'C').id);

  await rejeita(C.nucleo.sync.agora(), 'SESSAO_EXPIRADA');
  const ev = C.ultimo();
  assert.equal(ev.sessaoEncerrada, true, 'a tela é avisada para voltar ao início');
  assert.equal(ev.erro, 'SESSAO_EXPIRADA');
  assert.equal(C.nucleo._ativo(), null, 'a conta foi fechada neste computador');
  await rejeita(C.nucleo.cortes.criar(CORTE('C-1')), 'NAO_AUTENTICADO');
  // sem internet não abre mais (a licença local foi apagada); com internet, o limite/senha valem de novo
  C.rede.offline = true;
  await rejeita(C.nucleo.entrar({ usuario: 'contaremovida', senha: 'segredo1' }), 'SEM_INTERNET');
  C.rede.offline = false;
  const est = await C.nucleo.entrar({ usuario: 'contaremovida', senha: 'segredo1' });
  assert.equal(est.precisaPagar, false, 'entrando de novo (com vaga livre) volta a funcionar');
});

test('senha trocada em um computador: o outro é fechado e não abre sem internet com a senha antiga', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A'), B = computador(nuvem, 'B');
  t.after(() => { A.nucleo.encerrar(); B.nucleo.encerrar(); });
  const p = await contaPronta(nuvem, A, 'contasenha');
  await B.nucleo.entrar({ usuario: 'contasenha', senha: 'segredo1' });
  await B.nucleo.perfis.escolher(p.id);
  await rejeita(A.nucleo.conta.mudarSenha({ atual: 'errada1', nova: 'novaSenha1' }), 'SENHA_INCORRETA');
  await A.nucleo.conta.mudarSenha({ atual: 'segredo1', nova: 'novaSenha1' });
  assert.equal((await A.nucleo.sync.agora()).erro, null, 'quem trocou continua conectado');

  await rejeita(B.nucleo.sync.agora(), 'SESSAO_EXPIRADA');
  assert.equal(B.ultimo().sessaoEncerrada, true);
  assert.equal(B.nucleo._ativo(), null);
  B.rede.offline = true;
  await rejeita(B.nucleo.entrar({ usuario: 'contasenha', senha: 'segredo1' }), 'SEM_INTERNET');
  B.rede.offline = false;
  await rejeita(B.nucleo.entrar({ usuario: 'contasenha', senha: 'segredo1' }), 'SENHA_INCORRETA');
  await B.nucleo.entrar({ usuario: 'contasenha', senha: 'novaSenha1' });
  await B.nucleo.sairDaConta();
  // QA 17: sem internet não abre nem com a senha nova (não existe senha guardada no computador).
  B.rede.offline = true;
  await rejeita(B.nucleo.entrar({ usuario: 'contasenha', senha: 'segredo1' }), 'SEM_INTERNET');
  await rejeita(B.nucleo.entrar({ usuario: 'contasenha', senha: 'novaSenha1' }), 'SEM_INTERNET');
  assert.ok(!('senha_hash' in JSON.parse(fs.readFileSync(path.join(B.pastaDados, 'contas', 'contasenha', 'dados.json'), 'utf8'))));
});

test('muitas senhas erradas de outra pessoa não trancam o dono no computador aprovado (a nuvem conta por computador)', async (t) => {
  const nuvem = await subir({ limiteEntrarUsuario: 3 });
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A'), Novo = computador(nuvem, 'Novo');
  t.after(() => { A.nucleo.encerrar(); Novo.nucleo.encerrar(); });
  await contaPronta(nuvem, A, 'contaalvo');
  await A.nucleo.sairDaConta();
  for (let i = 0; i < 4; i++) {
    await nuvem.api.chamar('POST', '/v1/entrar', { corpo: { usuario: 'contaalvo', senha: 'chute' + i, device_id: crypto.randomUUID() } }).catch(() => {});
  }
  await rejeita(A.nucleo.entrar({ usuario: 'contaalvo', senha: 'errada' }), 'SENHA_INCORRETA');
  const est = await A.nucleo.entrar({ usuario: 'contaalvo', senha: 'segredo1' });
  assert.equal(est.precisaPagar, false);
  assert.equal(est.offline, false, 'conferida pela nuvem (não existe mais senha guardada no computador)');
  // num computador onde a conta nunca foi aberta não há como conferir: continua o 429
  await rejeita(Novo.nucleo.entrar({ usuario: 'contaalvo', senha: 'segredo1' }), 'MUITAS_TENTATIVAS');
});

test('remover a conta do computador: senha obrigatória, apaga os dados locais e libera a vaga do computador', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A'), B = computador(nuvem, 'B'), C = computador(nuvem, 'C'), D = computador(nuvem, 'D');
  const E = computador(nuvem, 'E'), F = computador(nuvem, 'F');
  t.after(() => [A, B, C, D, E, F].forEach((x) => x.nucleo.encerrar()));
  await contaPronta(nuvem, A, 'contavaga');
  for (const X of [B, C, E, F]) await X.nucleo.entrar({ usuario: 'contavaga', senha: 'segredo1' });
  await rejeita(D.nucleo.entrar({ usuario: 'contavaga', senha: 'segredo1' }), 'LIMITE_APARELHOS');
  await B.nucleo.sairDaConta();
  await rejeita(B.nucleo.removerContaDoComputador({ usuario: 'contavaga', senha: 'errada1' }), 'SENHA_INCORRETA');
  await rejeita(B.nucleo.removerContaDoComputador({ usuario: 'contavaga' }), 'SENHA_INCORRETA');
  assert.equal((await B.nucleo.contasSalvas()).length, 1);
  assert.deepEqual(await B.nucleo.removerContaDoComputador({ usuario: 'contavaga', senha: 'segredo1' }), { ok: true });
  assert.deepEqual(await B.nucleo.contasSalvas(), []);
  assert.deepEqual(fs.readdirSync(path.join(B.pastaDados, 'contas')), []);
  await esperarAte(async () => (await A.nucleo.aparelhos.listar()).length === 4);
  await D.nucleo.entrar({ usuario: 'contavaga', senha: 'segredo1' }); // a vaga de B ficou livre

  // C foi desconectado por A e depois a senha foi trocada: remover em C com a senha nova funciona e não
  // ocupa vaga de novo (antes: LIMITE_APARELHOS, ou o computador voltava para a lista da conta).
  await C.nucleo.sairDaConta();
  await A.nucleo.aparelhos.remover((await A.nucleo.aparelhos.listar()).find((x) => x.nome === 'C').id);
  await B.nucleo.entrar({ usuario: 'contavaga', senha: 'segredo1' }); // conta cheia de novo: A, D, E, F, B
  await A.nucleo.conta.mudarSenha({ atual: 'segredo1', nova: 'novaSenha1' });
  assert.deepEqual(await C.nucleo.removerContaDoComputador({ usuario: 'contavaga', senha: 'novaSenha1' }), { ok: true });
  assert.deepEqual(await C.nucleo.contasSalvas(), []);
  await esperar(200);
  assert.deepEqual((await A.nucleo.aparelhos.listar()).map((x) => x.nome).sort(), ['A', 'B', 'D', 'E', 'F']);
});

test('várias contas no mesmo computador: nada da conta A aparece na conta B', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const X = computador(nuvem, 'X');
  t.after(() => X.nucleo.encerrar());
  const pA = await contaPronta(nuvem, X, 'empresaA', 'segredoA', 'Moacir');
  await X.nucleo.cortes.criar({ ...CORTE('A-1'), cliente: 'Cliente Secreto A' });
  await X.nucleo.sync.agora();
  await X.nucleo.sairDaConta();
  await rejeita(X.nucleo.cortes.pesquisar({}), 'NAO_AUTENTICADO');
  await rejeita(X.nucleo.perfis.atual(), 'NAO_AUTENTICADO');

  const estB = await X.nucleo.registrar({ nome: 'Empresa B', usuario: 'empresaB', senha: 'segredoB' });
  assert.deepEqual(estB.perfis, []);
  assert.equal(estB.perfilAtual, null);
  assert.equal(estB.ultimoPerfilId, null);
  await nuvem.liberar(X.nucleo._ativo().conta.dados.conta.id);
  await X.nucleo.estadoLogin();
  await rejeita(X.nucleo.perfis.escolher(pA.id), 'NAO_ENCONTRADO');
  const pB = await X.nucleo.perfis.criar('Moacir'); // mesmo nome em outra conta pode
  await X.nucleo.perfis.escolher(pB.id);
  await X.nucleo.sync.agora();
  assert.deepEqual(await X.nucleo.cortes.pesquisar({ situacao: 'todos' }), []);
  assert.deepEqual(await X.nucleo.clientes(), []);
  assert.equal((await X.nucleo.estoque.resumo()).cortes, 0);
  assert.match((await X.nucleo.backup.info()).pasta, /empresaB$/);
  // volta para A com a senha de A (a senha de B não abre A)
  await X.nucleo.sairDaConta();
  await rejeita(X.nucleo.entrar({ usuario: 'empresaA', senha: 'segredoB' }), 'SENHA_INCORRETA');
  const estA = await X.nucleo.entrar({ usuario: 'EMPRESAA', senha: 'segredoA' });
  assert.equal(estA.ultimoPerfilId, pA.id, 'o último perfil usado em A continua lembrado');
  assert.equal(estA.perfilAtual, null);
  await X.nucleo.perfis.escolher(pA.id);
  assert.deepEqual((await X.nucleo.cortes.pesquisar({ situacao: 'todos' })).map((c) => [c.referencia, c.entrada_por]), [['A-1', 'Moacir']]);
  assert.deepEqual((await X.nucleo.contasSalvas()).map((c) => c.usuario).sort(), ['empresaA', 'empresaB']);
});

test('perfis no app: limite, excluir o perfil em uso, nome continua nos cortes, conta vencida e sem internet', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A');
  t.after(() => A.nucleo.encerrar());
  await A.nucleo.registrar({ nome: 'Conta Perfis', usuario: 'contaperfis', senha: 'segredo1' });
  await rejeita(A.nucleo.perfis.criar('Moacir'), 'ASSINATURA_INATIVA'); // ainda não pagou
  await nuvem.liberar(A.nucleo._ativo().conta.dados.conta.id);
  await A.nucleo.estadoLogin();
  const kat = await A.nucleo.perfis.criar('Kátia');
  await rejeita(A.nucleo.perfis.criar(' KATIA '), 'PERFIL_EXISTE');
  await rejeita(A.nucleo.perfis.criar('x'.repeat(41)), 'DADOS_INVALIDOS');
  await rejeita(A.nucleo.perfis.criar('   '), 'DADOS_INVALIDOS');
  const moa = await A.nucleo.perfis.criar('Moacir');
  await A.nucleo.perfis.criar('Mikael');
  await rejeita(A.nucleo.perfis.criar('Quarto'), 'LIMITE_PERFIS');
  await rejeita(A.nucleo.cortes.criar(CORTE('sem-perfil')), 'PERFIL_NAO_ESCOLHIDO');
  await A.nucleo.perfis.escolher(kat.id);
  const c = await A.nucleo.cortes.criar(CORTE('K-1'));
  assert.equal(c.entrada_por, 'Kátia');
  await A.nucleo.perfis.excluir(kat.id); // o próprio perfil em uso
  assert.equal(await A.nucleo.perfis.atual(), null);
  await rejeita(A.nucleo.cortes.criar(CORTE('K-2')), 'PERFIL_NAO_ESCOLHIDO');
  await rejeita(A.nucleo.perfis.escolher(kat.id), 'NAO_ENCONTRADO');
  await A.nucleo.perfis.escolher(moa.id);
  await A.nucleo.sync.agora();
  const [k1] = await A.nucleo.cortes.pesquisar({ situacao: 'todos' });
  assert.equal(k1.entrada_por, 'Kátia', 'o nome do perfil excluído continua no corte');
  // sem internet: criar/renomear/excluir → SEM_INTERNET; listar usa o cache
  A.rede.offline = true;
  await rejeita(A.nucleo.perfis.criar('Novo'), 'SEM_INTERNET');
  await rejeita(A.nucleo.perfis.renomear(moa.id, 'Moa'), 'SEM_INTERNET');
  assert.deepEqual((await A.nucleo.perfis.listar()).map((p) => p.nome), ['Moacir', 'Mikael']);
  A.rede.offline = false;
});

test('3 computadores usando ao mesmo tempo: o 4º trava, fica travado mesmo sem internet e libera quando outro fecha', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const [A, B, C, D] = ['A', 'B', 'C', 'D'].map((n) => computador(nuvem, n));
  t.after(() => [A, B, C, D].forEach((x) => x.nucleo.encerrar()));
  const p = await contaPronta(nuvem, A, 'contauso');
  for (const X of [B, C, D]) { await X.nucleo.entrar({ usuario: 'contauso', senha: 'segredo1' }); await X.nucleo.perfis.escolher(p.id); }
  for (const X of [A, B, C]) { await X.nucleo.sync.agora(); assert.equal((await X.nucleo.sync.estado()).limiteEmUso, false); }
  const st = await D.nucleo.sync.agora();
  assert.equal(st.erro, 'LIMITE_EM_USO');
  assert.equal(st.limiteEmUso, true);
  assert.equal(D.ultimo().limiteEmUso, true, 'a tela é avisada');
  assert.equal((await D.nucleo.estadoLogin()).limiteEmUso, true);
  await rejeita(D.nucleo.cortes.criar(CORTE('D-1')), 'LIMITE_EM_USO');
  await rejeita(D.nucleo.cortes.pesquisar({}), 'LIMITE_EM_USO');
  // os 3 que estão usando continuam normalmente
  await A.nucleo.cortes.criar(CORTE('A-1'));
  assert.equal((await A.nucleo.sync.agora()).erro, null);
  // a lista de computadores mostra quem está usando
  const lista = await A.nucleo.aparelhos.listar();
  assert.deepEqual(lista.filter((x) => x.em_uso).map((x) => x.nome).sort(), ['A', 'B', 'C']);
  // D fecha: sem internet não abre mais (QA 17: abrir a conta é sempre pela nuvem); com internet continua sem vaga
  await D.nucleo.sairDaConta();
  D.rede.offline = true;
  await rejeita(D.nucleo.entrar({ usuario: 'contauso', senha: 'segredo1' }), 'SEM_INTERNET');
  D.rede.offline = false;
  await D.nucleo.entrar({ usuario: 'contauso', senha: 'segredo1' });
  await D.nucleo.perfis.escolher(p.id);
  assert.equal((await D.nucleo.sync.agora()).limiteEmUso, true);
  D.rede.offline = true; // com a conta aberta, sem internet: continua travado (a última palavra da nuvem foi "sem vaga")
  await rejeita(D.nucleo.cortes.criar(CORTE('D-2')), 'LIMITE_EM_USO');
  D.rede.offline = false;
  // B fecha o programa (libera a vaga na nuvem) → D consegue na próxima sincronização
  await B.nucleo.encerrar();
  const st2 = await D.nucleo.sync.agora();
  assert.equal(st2.erro, null);
  assert.equal(st2.limiteEmUso, false);
  assert.equal(D.ultimo().limiteEmUso, false);
  await D.nucleo.cortes.criar(CORTE('D-3'));
  assert.ok((await D.nucleo.cortes.pesquisar({})).length >= 2, 'D recebeu o corte de A');
});

test('sair da conta libera a vaga de uso na hora', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const [A, B, C, D] = ['A', 'B', 'C', 'D'].map((n) => computador(nuvem, n));
  t.after(() => [A, B, C, D].forEach((x) => x.nucleo.encerrar()));
  const p = await contaPronta(nuvem, A, 'contasair');
  for (const X of [B, C, D]) { await X.nucleo.entrar({ usuario: 'contasair', senha: 'segredo1' }); await X.nucleo.perfis.escolher(p.id); }
  for (const X of [A, B, C]) await X.nucleo.sync.agora();
  assert.equal((await D.nucleo.sync.agora()).erro, 'LIMITE_EM_USO');
  await C.nucleo.sairDaConta();
  assert.equal((await D.nucleo.sync.agora()).erro, null);
  // C volta: agora quem espera é ele
  await C.nucleo.entrar({ usuario: 'contasair', senha: 'segredo1' });
  assert.equal((await C.nucleo.sync.agora()).erro, 'LIMITE_EM_USO');
});

test('dois computadores no mesmo corte: o que estava sem internet não desfaz a baixa do outro', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A'), B = computador(nuvem, 'B');
  t.after(() => [A, B].forEach((x) => x.nucleo.encerrar()));
  const p = await contaPronta(nuvem, A, 'contamescla');
  await B.nucleo.entrar({ usuario: 'contamescla', senha: 'segredo1' });
  await B.nucleo.perfis.escolher(p.id);
  const c = await A.nucleo.cortes.criar(CORTE('REF-M'));
  await A.nucleo.sync.agora(); await B.nucleo.sync.agora();
  // A fica sem internet e corrige a referência (com a cópia antiga, sem a baixa)
  A.rede.offline = true;
  await esperar(5);
  // B dá baixa e sincroniza
  const baixa = await B.nucleo.cortes.darBaixa(c.id, '2020-01-01'); // a data pedida é ignorada: baixa é sempre hoje
  assert.equal((await B.nucleo.sync.agora()).erro, null);
  await esperar(5);
  await A.nucleo.cortes.editar(c.id, { referencia: 'REF-M2' });
  // A volta: as duas alterações ficam
  A.rede.offline = false;
  assert.equal((await A.nucleo.sync.agora()).erro, null);
  const emA = (await A.nucleo.cortes.pesquisar({ referencia: 'REF-M' }))[0];
  assert.equal(emA.referencia, 'REF-M2');
  assert.equal(emA.data_saida, baixa.data_saida, 'a baixa dada em B continua em A');
  assert.equal(emA.base, undefined, 'campo interno não vai para a tela');
  await B.nucleo.sync.agora();
  const emB = (await B.nucleo.cortes.pesquisar({ referencia: 'REF-M' }))[0];
  assert.equal(emB.referencia, 'REF-M2');
  assert.equal(emB.data_saida, baixa.data_saida);
  assert.equal(A.nucleo._ativo().conta.dados.cortes[c.id].base, undefined, 'base some depois de confirmada');
  assert.equal(A.nucleo._ativo().conta.dados.outbox.length, 0);
});

test('backup antigo não traz de volta corte excluído (aqui ou em computador novo); backup gravado no computador novo', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A'), B = computador(nuvem, 'B');
  t.after(() => [A, B].forEach((x) => x.nucleo.encerrar()));
  const p = await contaPronta(nuvem, A, 'contabk');
  const c1 = await A.nucleo.cortes.criar(CORTE('BK-1'));
  const c2 = await A.nucleo.cortes.criar(CORTE('BK-2'));
  await A.nucleo.sync.agora();
  const antigo = A.nucleo._ativo().conta.todosVivos(); // "backup antigo"
  await A.nucleo.cortes.excluir(c2.id);
  await A.nucleo.sync.agora();
  assert.equal(A.nucleo._ativo().conta.dados.cortes[c2.id], undefined);
  let r = A.nucleo._ativo().conta.importar(antigo);
  assert.equal(r.importados, 0);
  assert.equal((await A.nucleo.cortes.pesquisar({ referencia: 'BK-2' })).length, 0);
  // computador novo
  await B.nucleo.entrar({ usuario: 'contabk', senha: 'segredo1' });
  await B.nucleo.perfis.escolher(p.id);
  await B.nucleo.sync.agora();
  r = B.nucleo._ativo().conta.importar(antigo);
  assert.equal(r.importados, 0);
  assert.equal((await B.nucleo.cortes.pesquisar({ referencia: 'BK' })).length, 1);
  assert.ok(c1.id);
  await esperar(50);
  assert.ok((await B.nucleo.backup.info()).ultimoSalvo, 'computador novo já grava o backup com o que veio da nuvem');
});

test('"Sincronizar agora" lento + sair e abrir a conta de novo: o resultado atrasado não derruba a conta reaberta', async (t) => {
  const nuvem = await subir();
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A');
  t.after(() => A.nucleo.encerrar());
  const p = await contaPronta(nuvem, A, 'contalenta');
  A.rede.travarSync = true;
  const lenta = A.nucleo.sync.agora();
  await esperar(20);
  await A.nucleo.sairDaConta();
  await A.nucleo.entrar({ usuario: 'contalenta', senha: 'segredo1' });
  await A.nucleo.perfis.escolher(p.id);
  A.rede.travarSync = false;
  A.rede.soltar();
  const r = await lenta;
  assert.equal(typeof r, 'object');
  assert.ok(A.nucleo._ativo(), 'a conta reaberta continua aberta');
  assert.equal((await A.nucleo.sync.agora()).erro, null);
});
