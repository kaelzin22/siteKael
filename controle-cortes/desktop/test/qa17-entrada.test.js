'use strict';
// QA 17 — núcleo do app: cadastro com código no e-mail, computador novo esperando o "Permitir" (evento 'aprovacao'),
// bloqueado, conta antiga sem e-mail, "Manter conectado", sem internet não abre, sessão revogada fecha no primeiro
// contato, "Esqueci minha senha", remover a conta do computador (senha conferida na nuvem).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNuvem } = require('../../nuvem/lib/app');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { pastaTemp, cofreFalso, redeControlavel, esperar, NUVEM_TESTE, ultimoCodigo, ultimoLink, clicarLink, emailsDaNuvem } = require('./ajuda');

const SENHA = 'segredo123';
const MSG_SEM_INTERNET = 'Sem internet. Para abrir a conta é preciso estar conectado.';

async function subir(t, opcoes = {}) {
  const dataDir = pastaTemp('cc-qa17-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa17', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok', ...opcoes });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  t.after(async () => { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  return { nuvem, base: `http://127.0.0.1:${porta}`, chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8') };
}

function computador(t, n, nome, extra = {}) {
  const rede = redeControlavel();
  const eventos = [];
  const pastaDados = extra.pastaDados || pastaTemp('cc-qa17-ud-');
  const deviceId = extra.deviceId || crypto.randomUUID();
  const criar = () => criarNucleo({
    pastaDados, pastaDocumentos: pastaTemp('cc-qa17-docs-'), cofre: cofreFalso,
    api: criarApi({ baseUrl: n.base, fetch: rede.fetch, timeoutMs: 3000 }),
    chavePublicaPem: n.chavePublicaPem, deviceId, deviceNome: nome, deviceSo: 'Windows 11 Pro',
    emitir: (ev, d) => eventos.push([ev, d]), intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000, esperaBackupMs: 20,
    intervaloAprovacaoMs: 50,
  });
  const X = { nome, rede, eventos, pastaDados, deviceId, nucleo: criar() };
  /** Fecha o programa e abre de novo (mesma pasta, mesmo computador). */
  X.reiniciar = async () => { await X.nucleo.encerrar(); X.nucleo = criar(); return X.nucleo; };
  X.ultimo = (ev = 'sync') => [...eventos].reverse().find(([e]) => e === ev)?.[1];
  t.after(() => X.nucleo.encerrar());
  return X;
}
const rejeita = (p, codigo, msg) => assert.rejects(p, (e) => {
  assert.equal(e.codigo, codigo, e.message);
  if (msg) assert.match(e.message, msg);
  return true;
});
const emailDe = (u) => u + '@empresa.teste';

/** Cadastro completo pelo núcleo (código do e-mail). */
async function cadastrar(n, X, usuario, extra = {}) {
  const r = await X.nucleo.registrar({ nome: 'Empresa ' + usuario, usuario, senha: SENHA, email: emailDe(usuario), ...extra });
  assert.equal(r.etapa, 'CODIGO_EMAIL');
  return X.nucleo.confirmarCadastro({ codigo: await ultimoCodigo(n.base, emailDe(usuario)) });
}
/** Computador novo: entra, espera, clica em Permitir no e-mail, recebe o estado pelo evento 'aprovacao'. */
async function entrarAprovado(n, X, usuario, extra = {}) {
  await rejeita(X.nucleo.entrar({ usuario, senha: SENHA, ...extra }), 'APARELHO_AGUARDANDO');
  assert.equal((await clicarLink(n.base, await ultimoLink(n.base, usuario), 'permitir')).status, 200);
  for (let i = 0; i < 100 && X.ultimo('aprovacao')?.situacao !== 'aprovado'; i++) await esperar(20);
  return X.ultimo('aprovacao').estado;
}

test('cadastro: código no e-mail cria a conta; quem cria é o principal; nada de conta antes do código', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A');
  await rejeita(A.nucleo.registrar({ nome: 'X', usuario: 'semEmail', senha: SENHA }), 'EMAIL_INVALIDO');
  await rejeita(A.nucleo.registrar({ nome: 'X', usuario: 'emailruim', senha: SENHA, email: 'nao-e-email' }), 'EMAIL_INVALIDO');
  await rejeita(A.nucleo.confirmarCadastro({ codigo: '123456' }), 'SEM_PENDENCIA');
  const r = await A.nucleo.registrar({ nome: 'Lavanderia', usuario: 'lav17', senha: SENHA, email: 'Dono@Lav.com.br', manterConectado: true });
  assert.deepEqual(Object.keys(r).sort(), ['email_mascarado', 'etapa', 'expira_em']);
  assert.equal(r.email_mascarado, 'D***@lav.com.br');
  assert.equal(A.nucleo._ativo(), null, 'a conta ainda não está aberta');
  assert.equal(n.nuvem.ctx.db.prepare("SELECT COUNT(*) AS n FROM contas WHERE usuario = 'lav17'").get().n, 0);
  // E-mail: código, sem a senha
  const [m] = await emailsDaNuvem(n.base, 'dono@lav.com.br');
  assert.match(m.assunto, /^Seu código do BN ESTOQUE: \d{6}$/);
  assert.ok(!m.texto.includes(SENHA) && !(m.html || '').includes(SENHA));
  await rejeita(A.nucleo.confirmarCadastro({ codigo: '12a' }), 'DADOS_INVALIDOS');
  const certo = await ultimoCodigo(n.base, 'dono@lav.com.br');
  await assert.rejects(A.nucleo.confirmarCadastro({ codigo: certo === '000000' ? '000001' : '000000' }), (e) => {
    assert.equal(e.codigo, 'CODIGO_INCORRETO');
    assert.equal(e.dados.tentativas_restantes, 4, 'detalhes da nuvem chegam em erro.dados');
    return true;
  });
  // Reenviar: código novo
  const re = await A.nucleo.reenviarCodigoCadastro();
  assert.equal(re.email_mascarado, 'D***@lav.com.br');
  const est = await A.nucleo.confirmarCadastro({ codigo: await ultimoCodigo(n.base, 'dono@lav.com.br') });
  assert.equal(est.conta.usuario, 'lav17');
  assert.equal(est.conta.email_mascarado, 'D***@lav.com.br');
  assert.equal(est.conta.email_verificado, true);
  assert.equal(est.aparelho.principal, true);
  assert.equal(est.manterConectado, true);
  assert.equal(n.nuvem.ctx.db.prepare("SELECT so FROM aparelhos").get().so, 'Windows 11 Pro');
  await rejeita(A.nucleo.confirmarCadastro({ codigo: '123456' }), 'SEM_PENDENCIA', /cadastro de novo/);
});

test('computador novo: senha certa não basta — espera o "Permitir" (evento aprovacao); o segredo do pedido não vai para a tela', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A'), B = computador(t, n, 'PC-CASA');
  await cadastrar(n, A, 'emp17');
  let erro;
  await assert.rejects(B.nucleo.entrar({ usuario: 'emp17', senha: SENHA }), (e) => { erro = e; return true; });
  assert.equal(erro.codigo, 'APARELHO_AGUARDANDO');
  assert.deepEqual(Object.keys(erro.dados).sort(), ['email_enviado', 'email_mascarado', 'expira_em']);
  assert.equal(erro.dados.email_mascarado, 'e***@empresa.teste');
  assert.equal(B.nucleo._ativo(), null);
  // E-mail com nome e sistema do computador.
  const [m] = await emailsDaNuvem(n.base, emailDe('emp17'));
  assert.equal(m.assunto, 'Um computador novo quer entrar na conta emp17');
  assert.match(m.texto, /PC-CASA \(Windows 11 Pro\)/);
  // Esperando: consultas automáticas, nada acontece com o GET do link.
  const token = await ultimoLink(n.base, 'emp17');
  assert.equal((await fetch(`${n.base}/link/${token}?acao=permitir`)).status, 200);
  await esperar(200);
  assert.equal((await B.nucleo.aprovacao.consultar()).situacao, 'pendente');
  assert.equal(B.ultimo('aprovacao'), undefined);
  // Reenviar o e-mail: link novo
  await B.nucleo.aprovacao.reenviar();
  const token2 = await ultimoLink(n.base, 'emp17');
  assert.notEqual(token2, token);
  assert.equal((await clicarLink(n.base, token, 'permitir')).status, 410, 'o link antigo não vale mais');
  assert.equal((await clicarLink(n.base, token2, 'permitir')).status, 200);
  for (let i = 0; i < 100 && !B.ultimo('aprovacao'); i++) await esperar(20);
  const ev = B.ultimo('aprovacao');
  assert.equal(ev.situacao, 'aprovado');
  assert.equal(ev.estado.conta.usuario, 'emp17');
  assert.equal(ev.estado.aparelho.principal, false);
  assert.ok(B.nucleo._ativo(), 'a conta abriu sozinha');
  assert.equal(B.eventos.filter(([e]) => e === 'aprovacao').length, 1, 'o evento sai uma vez só');
  assert.deepEqual(await B.nucleo.aprovacao.consultar(), { situacao: 'nenhuma' });
  // Aprovado: da próxima vez entra direto.
  await B.nucleo.fecharConta();
  assert.equal((await B.nucleo.entrar({ usuario: 'emp17', senha: SENHA })).conta.usuario, 'emp17');
});

test('Bloquear pelo e-mail: o computador para de esperar e não entra mais; cancelar a espera para as consultas', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A'), B = computador(t, n, 'PC-B'), C = computador(t, n, 'PC-C');
  await cadastrar(n, A, 'emp17b');
  await rejeita(B.nucleo.entrar({ usuario: 'emp17b', senha: SENHA }), 'APARELHO_AGUARDANDO');
  assert.equal((await clicarLink(n.base, await ultimoLink(n.base, 'emp17b'), 'bloquear')).status, 200);
  for (let i = 0; i < 100 && !B.ultimo('aprovacao'); i++) await esperar(20);
  assert.deepEqual(B.ultimo('aprovacao'), { situacao: 'bloqueado' });
  await rejeita(B.nucleo.entrar({ usuario: 'emp17b', senha: SENHA }), 'APARELHO_BLOQUEADO');
  // Cancelar: para de perguntar à nuvem.
  await rejeita(C.nucleo.entrar({ usuario: 'emp17b', senha: SENHA }), 'APARELHO_AGUARDANDO');
  await C.nucleo.aprovacao.cancelar();
  await clicarLink(n.base, await ultimoLink(n.base, 'emp17b'), 'permitir');
  await esperar(200);
  assert.equal(C.ultimo('aprovacao'), undefined);
  assert.equal(C.nucleo._ativo(), null);
  // O principal vê o bloqueado e desbloqueia.
  const bl = await A.nucleo.aparelhos.bloqueados();
  assert.equal(bl.length, 1);
  assert.equal(bl[0].nome, 'PC-B');
  await A.nucleo.aparelhos.desbloquear(bl[0].id);
  await rejeita(B.nucleo.entrar({ usuario: 'emp17b', senha: SENHA }), 'APARELHO_AGUARDANDO');
});

test('sem internet a conta não abre (nem com a senha certa nem com "Manter conectado"); a internet volta e abre', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A');
  await cadastrar(n, A, 'emp17c', { manterConectado: true });
  await A.nucleo.fecharConta();
  A.rede.offline = true;
  await rejeita(A.nucleo.entrar({ usuario: 'emp17c', senha: SENHA }), 'SEM_INTERNET', new RegExp(MSG_SEM_INTERNET.replace('.', '\\.')));
  await rejeita(A.nucleo.entrarAutomatico({ usuario: 'emp17c' }), 'SEM_INTERNET', /Para abrir a conta é preciso estar conectado/);
  await rejeita(A.nucleo.registrar({ nome: 'Y', usuario: 'nova17', senha: SENHA, email: 'a@b.com' }), 'SEM_INTERNET');
  await rejeita(A.nucleo.senha.esqueci({ usuario: 'emp17c' }), 'SEM_INTERNET');
  assert.deepEqual(await A.nucleo.contasSalvas(), [{ usuario: 'emp17c', nome: 'Empresa emp17c', manterConectado: true, pendentes: 0 }], '"Manter conectado" continua ligado');
  A.rede.offline = false;
  const est = await A.nucleo.entrarAutomatico({ usuario: 'emp17c' });
  assert.equal(est.conta.usuario, 'emp17c');
  assert.equal(est.offline, false);
});

test('"Manter conectado": ligado abre sem senha depois de reiniciar (validado na nuvem); desligado pede a senha; "Sair da conta" desliga', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A');
  await cadastrar(n, A, 'emp17d');
  // Cadastro sem manterConectado: nada no disco.
  const arquivo = path.join(A.pastaDados, 'contas', 'emp17d', 'dados.json');
  assert.equal(JSON.parse(fs.readFileSync(arquivo, 'utf8')).sessao, null);
  await A.reiniciar();
  await rejeita(A.nucleo.entrarAutomatico({ usuario: 'emp17d' }), 'PRECISA_SENHA');
  // Entrar com manterConectado: token cifrado no disco; reinicia e abre sem senha.
  await A.nucleo.entrar({ usuario: 'emp17d', senha: SENHA, manterConectado: true });
  const d = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  assert.equal(d.manterConectado, true);
  assert.equal(d.sessao.cifrado, true);
  assert.ok(!('senha_hash' in d));
  await A.reiniciar();
  assert.deepEqual(await A.nucleo.contasSalvas(), [{ usuario: 'emp17d', nome: 'Empresa emp17d', manterConectado: true, pendentes: 0 }]);
  let est = await A.nucleo.entrarAutomatico({ usuario: 'EMP17D' });
  assert.equal(est.manterConectado, true);
  assert.equal(est.conta.usuario, 'emp17d');
  // fecharConta mantém; sairDaConta desliga e encerra a sessão na nuvem.
  await A.nucleo.fecharConta();
  est = await A.nucleo.entrarAutomatico({ usuario: 'emp17d' });
  const familias = () => n.nuvem.ctx.db.prepare("SELECT COUNT(DISTINCT familia) AS n FROM sessoes WHERE revogado = 0").get().n;
  assert.equal(familias(), 1);
  await A.nucleo.sairDaConta();
  await esperar(50);
  assert.equal(familias(), 0, 'sair encerrou a sessão na nuvem');
  assert.equal(JSON.parse(fs.readFileSync(arquivo, 'utf8')).sessao, null);
  await rejeita(A.nucleo.entrarAutomatico({ usuario: 'emp17d' }), 'PRECISA_SENHA');
  // Sem "Manter conectado", fechar o programa encerra a sessão na nuvem.
  await A.nucleo.entrar({ usuario: 'emp17d', senha: SENHA });
  await A.reiniciar();
  await esperar(50);
  assert.equal(familias(), 0, 'fechar sem "Manter conectado" encerrou a sessão');
  // desligarManterConectado (tela inicial): apaga o token e encerra a sessão guardada.
  await A.nucleo.entrar({ usuario: 'emp17d', senha: SENHA, manterConectado: true });
  await A.reiniciar();
  await A.nucleo.desligarManterConectado({ usuario: 'emp17d' });
  await esperar(50);
  assert.equal(familias(), 0);
  await rejeita(A.nucleo.entrarAutomatico({ usuario: 'emp17d' }), 'PRECISA_SENHA');
});

test('senha trocada: os outros computadores fecham no primeiro contato (também "Manter conectado" e quem estava sem internet)', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A'), B = computador(t, n, 'PC-B'), C = computador(t, n, 'PC-C');
  await cadastrar(n, A, 'emp17e');
  await entrarAprovado(n, B, 'emp17e', { manterConectado: true });
  await entrarAprovado(n, C, 'emp17e', { manterConectado: true });
  await C.reiniciar(); // C fechou o programa com "Manter conectado"
  B.rede.offline = true; // B está aberto, sem internet
  await A.nucleo.conta.mudarSenha({ atual: SENHA, nova: 'senhaNova#9' });
  // B volta: no primeiro contato a conta fecha (nada de 24 horas).
  B.rede.offline = false;
  await rejeita(B.nucleo.sync.agora(), 'SESSAO_EXPIRADA');
  assert.equal(B.nucleo._ativo(), null);
  assert.equal(B.ultimo().sessaoEncerrada, true);
  assert.equal((await B.nucleo.contasSalvas())[0].manterConectado, false, '"Manter conectado" desligado');
  // C (manter conectado): ao abrir, pede a senha.
  await rejeita(C.nucleo.entrarAutomatico({ usuario: 'emp17e' }), 'PRECISA_SENHA');
  await rejeita(C.nucleo.entrar({ usuario: 'emp17e', senha: SENHA }), 'SENHA_INCORRETA');
  assert.equal((await C.nucleo.entrar({ usuario: 'emp17e', senha: 'senhaNova#9' })).conta.usuario, 'emp17e');
  // A (quem trocou) continua aberto.
  await A.nucleo.sync.agora();
  assert.ok(A.nucleo._ativo());
});

test('computador bloqueado pelo principal: fecha na hora (APARELHO_BLOQUEADO) e não volta nem com a senha', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A'), B = computador(t, n, 'PC-B');
  await cadastrar(n, A, 'emp17f');
  const estB = await entrarAprovado(n, B, 'emp17f', { manterConectado: true });
  // B não é principal: não lista os outros nem bloqueia.
  assert.equal((await B.nucleo.aparelhos.listar()).length, 1);
  await rejeita(B.nucleo.aparelhos.bloquear((await A.nucleo.aparelhos.listar()).find((x) => x.atual).id), 'SO_PRINCIPAL');
  await rejeita(B.nucleo.aparelhos.bloqueados(), 'SO_PRINCIPAL');
  await A.nucleo.aparelhos.bloquear(estB.aparelho.id);
  await rejeita(B.nucleo.sync.agora(), 'APARELHO_BLOQUEADO');
  assert.equal(B.nucleo._ativo(), null);
  assert.equal(B.ultimo().erro, 'APARELHO_BLOQUEADO');
  assert.equal(B.ultimo().sessaoEncerrada, true);
  await rejeita(B.nucleo.entrarAutomatico({ usuario: 'emp17f' }), 'PRECISA_SENHA');
  await rejeita(B.nucleo.entrar({ usuario: 'emp17f', senha: SENHA }), 'APARELHO_BLOQUEADO');
  // Remover a si mesmo (não principal): fecha a conta aqui na hora.
  const C = computador(t, n, 'PC-C');
  const estC = await entrarAprovado(n, C, 'emp17f');
  assert.deepEqual(await C.nucleo.aparelhos.remover(estC.aparelho.id), { ok: true, saiu: true });
  assert.equal(C.nucleo._ativo(), null);
  assert.equal(C.ultimo().erro, 'APARELHO_REMOVIDO');
  await rejeita(C.nucleo.entrar({ usuario: 'emp17f', senha: SENHA }), 'APARELHO_AGUARDANDO', /e-mail/);
});

test('troca do computador principal: senha + link no e-mail', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A'), B = computador(t, n, 'PC-B');
  await cadastrar(n, A, 'emp17g');
  await entrarAprovado(n, B, 'emp17g');
  await rejeita(A.nucleo.aparelhos.pedirPrincipal({ senha: SENHA }), 'JA_PRINCIPAL');
  await rejeita(B.nucleo.aparelhos.pedirPrincipal({ senha: 'errada' }), 'SENHA_INCORRETA');
  const r = await B.nucleo.aparelhos.pedirPrincipal({ senha: SENHA });
  assert.match(r.email_mascarado, /\*\*\*@/);
  assert.equal((await clicarLink(n.base, await ultimoLink(n.base, 'emp17g', 'principal'), 'confirmar')).status, 200);
  assert.equal((await B.nucleo.estadoLogin()).aparelho.principal, true);
  assert.equal((await A.nucleo.estadoLogin()).aparelho.principal, false);
  assert.equal((await B.nucleo.aparelhos.listar()).length, 2);
});

test('conta antiga sem e-mail: EMAIL_PENDENTE → informar e confirmar o e-mail abre a conta (este computador vira o principal)', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A');
  await cadastrar(n, A, 'emp17h');
  await A.nucleo.fecharConta();
  const db = n.nuvem.ctx.db;
  db.prepare("UPDATE contas SET email = NULL, email_verificado_em = NULL WHERE usuario = 'emp17h'").run();
  db.prepare('UPDATE aparelhos SET aprovado_em = NULL, principal = 0').run();
  let erro;
  await assert.rejects(A.nucleo.entrar({ usuario: 'emp17h', senha: SENHA }), (e) => { erro = e; return true; });
  assert.equal(erro.codigo, 'EMAIL_PENDENTE');
  assert.ok(!('token_email' in (erro.dados || {})), 'o token fica no núcleo');
  await rejeita(A.nucleo.email.informarPendente({ email: '' }), 'EMAIL_INVALIDO');
  const r = await A.nucleo.email.informarPendente({ email: 'novo@empresa.com' });
  assert.equal(r.email_mascarado, 'n***@empresa.com');
  const est = await A.nucleo.email.confirmarPendente({ codigo: await ultimoCodigo(n.base, 'novo@empresa.com') });
  assert.equal(est.conta.email_verificado, true);
  assert.equal(est.aparelho.principal, true);
  // Trocar o e-mail (principal): senha + código no novo.
  const t1 = await A.nucleo.conta.mudarEmail({ senha: SENHA, email: 'outro@empresa.com' });
  assert.equal(t1.email_mascarado, 'o***@empresa.com');
  const c = await A.nucleo.conta.confirmarEmail({ codigo: await ultimoCodigo(n.base, 'outro@empresa.com') });
  assert.equal(c.conta.email_mascarado, 'o***@empresa.com');
  assert.equal((await A.nucleo.estadoLogin()).conta.email_mascarado, 'o***@empresa.com');
});

test('esqueci minha senha: código no e-mail, senha nova e TODOS os computadores fecham (inclusive "Manter conectado")', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A'), B = computador(t, n, 'PC-B');
  await cadastrar(n, A, 'emp17i', { manterConectado: true });
  await entrarAprovado(n, B, 'emp17i');
  await A.reiniciar(); // A fechou o programa com "Manter conectado"
  const X = computador(t, n, 'PC-X');
  const r1 = await X.nucleo.senha.esqueci({ usuario: 'emp17i' });
  const r2 = await X.nucleo.senha.esqueci({ usuario: 'nao_existe_17' });
  assert.deepEqual(Object.keys(r1).sort(), Object.keys(r2).sort());
  assert.equal(r1.mensagem, r2.mensagem);
  await esperar(50);
  await rejeita(X.nucleo.senha.redefinir({ usuario: 'emp17i', codigo: '000000', nova: 'outraSenha#1' }), 'CODIGO_INCORRETO');
  await X.nucleo.senha.redefinir({ usuario: 'emp17i', codigo: await ultimoCodigo(n.base, emailDe('emp17i')), nova: 'outraSenha#1' });
  await rejeita(B.nucleo.sync.agora(), 'SESSAO_EXPIRADA');
  await rejeita(A.nucleo.entrarAutomatico({ usuario: 'emp17i' }), 'PRECISA_SENHA');
  assert.equal((await A.nucleo.entrar({ usuario: 'emp17i', senha: 'outraSenha#1' })).conta.usuario, 'emp17i');
});

test('remover a conta do computador: senha conferida na nuvem (sem internet não remove), o computador sai da conta', async (t) => {
  const n = await subir(t);
  const A = computador(t, n, 'PC-A'), B = computador(t, n, 'PC-B');
  await cadastrar(n, A, 'emp17j');
  await entrarAprovado(n, B, 'emp17j');
  await B.nucleo.fecharConta();
  B.rede.offline = true;
  await rejeita(B.nucleo.removerContaDoComputador({ usuario: 'emp17j', senha: SENHA }), 'SEM_INTERNET', /conectado/);
  B.rede.offline = false;
  await rejeita(B.nucleo.removerContaDoComputador({ usuario: 'emp17j', senha: 'errada' }), 'SENHA_INCORRETA');
  assert.deepEqual(await B.nucleo.removerContaDoComputador({ usuario: 'emp17j', senha: SENHA }), { ok: true });
  assert.deepEqual(await B.nucleo.contasSalvas(), []);
  assert.equal((await A.nucleo.aparelhos.listar()).length, 1, 'o computador saiu da conta');
  await rejeita(B.nucleo.entrar({ usuario: 'emp17j', senha: SENHA }), 'APARELHO_AGUARDANDO');
});

test('limites de 5 computadores e 3 em uso continuam valendo com a aprovação por e-mail', async (t) => {
  const n = await subir(t);
  const pcs = [computador(t, n, 'PC-1')];
  await cadastrar(n, pcs[0], 'emp17k');
  n.nuvem.ctx.db.prepare("UPDATE contas SET status = 'ativa', pago_ate = '2999-12-31' WHERE usuario = 'emp17k'").run();
  await pcs[0].nucleo.estadoLogin();
  const p = await pcs[0].nucleo.perfis.criar('Ana');
  for (let i = 2; i <= 5; i++) { const X = computador(t, n, 'PC-' + i); pcs.push(X); await entrarAprovado(n, X, 'emp17k'); }
  const sexto = computador(t, n, 'PC-6');
  await rejeita(sexto.nucleo.entrar({ usuario: 'emp17k', senha: SENHA }), 'LIMITE_APARELHOS');
  for (const X of pcs.slice(0, 4)) await X.nucleo.perfis.escolher(p.id);
  for (const X of pcs.slice(0, 3)) assert.equal((await X.nucleo.sync.agora()).erro, null);
  assert.equal((await pcs[3].nucleo.sync.agora()).erro, 'LIMITE_EM_USO');
});
