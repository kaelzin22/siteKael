'use strict';
// QA 17 — PIN de 6 números por perfil no núcleo (conferido na nuvem; 5 errados travam 15 min, contados lá e aqui;
// "Esqueci meu PIN" pelo e-mail) + detalhes de erro (erro.dados) passando pela ponte e o evento 'aprovacao'.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNuvem } = require('../../nuvem/lib/app');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi, ErroApp } = require('../lib/api');
const { pastaTemp, cofreFalso, redeControlavel, NUVEM_TESTE, ultimoCodigo } = require('./ajuda');

const SENHA = 'segredo123';

async function montar(t) {
  const dataDir = pastaTemp('cc-qa17p-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa17', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok' });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  t.after(async () => { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${porta}`;
  const rede = redeControlavel();
  const relogio = { ms: 0 };
  const nucleo = criarNucleo({
    pastaDados: pastaTemp('cc-qa17p-ud-'), pastaDocumentos: pastaTemp('cc-qa17p-docs-'), cofre: cofreFalso,
    api: criarApi({ baseUrl: base, fetch: rede.fetch, timeoutMs: 3000 }),
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'), deviceId: crypto.randomUUID(), deviceNome: 'PC',
    relogio: () => new Date(Date.now() + relogio.ms), intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000, esperaBackupMs: 20,
  });
  t.after(() => nucleo.encerrar());
  await nucleo.registrar({ nome: 'Empresa PIN', usuario: 'emppin', senha: SENHA, email: 'dono@pin.com' });
  await nucleo.confirmarCadastro({ codigo: await ultimoCodigo(base, 'dono@pin.com') });
  nuvem.ctx.db.prepare("UPDATE contas SET status = 'ativa', pago_ate = '2999-12-31' WHERE usuario = 'emppin'").run();
  await nucleo.estadoLogin();
  return { nuvem, base, rede, relogio, nucleo };
}
const rejeita = (p, codigo, dados) => assert.rejects(p, (e) => {
  assert.equal(e.codigo, codigo, e.message);
  if (dados) dados(e.dados || {});
  return true;
});

test('PIN: criar com PIN, escolher pede o PIN (conferido na nuvem), sem internet não escolhe perfil com PIN', async (t) => {
  const { rede, nucleo } = await montar(t);
  await rejeita(nucleo.perfis.criar('Ruim', '123'), 'PIN_INVALIDO');
  const moacir = await nucleo.perfis.criar('Moacir', '482913');
  assert.deepEqual(moacir, { id: moacir.id, nome: 'Moacir', tem_pin: true });
  const katia = await nucleo.perfis.criar('Kátia');
  assert.equal(katia.tem_pin, false);
  const est = await nucleo.estadoLogin();
  assert.deepEqual(est.perfis.map((p) => [p.nome, p.tem_pin]), [['Moacir', true], ['Kátia', false]]);
  assert.deepEqual((await nucleo.perfis.listar()).map((p) => p.tem_pin), [true, false]);
  await rejeita(nucleo.perfis.escolher(moacir.id), 'PIN_NECESSARIO');
  await rejeita(nucleo.perfis.escolher(moacir.id, '12'), 'PIN_INVALIDO');
  await rejeita(nucleo.perfis.escolher(moacir.id, '000000'), 'PIN_INCORRETO', (d) => assert.equal(d.tentativas_restantes, 4));
  assert.equal((await nucleo.perfis.escolher(moacir.id, '482913')).perfilAtual.nome, 'Moacir');
  // Sem internet: perfil sem PIN escolhe (conta aberta); com PIN não.
  rede.offline = true;
  assert.equal((await nucleo.perfis.escolher(katia.id)).perfilAtual.nome, 'Kátia');
  await rejeita(nucleo.perfis.escolher(moacir.id, '482913'), 'SEM_INTERNET');
  assert.equal((await nucleo.perfis.atual()).nome, 'Kátia', 'continua no perfil anterior');
  rede.offline = false;
  // Nada de PIN (nem hash) guardado no computador.
  const arq = fs.readFileSync(nucleo._ativo().conta.arquivo, 'utf8');
  assert.ok(!arq.includes('482913') && !/pin_hash|scrypt/.test(arq));
});

test('PIN: 5 errados → travado 15 min (na nuvem e aqui); "Esqueci meu PIN" pelo e-mail destrava; trocar/tirar com PIN atual ou senha', async (t) => {
  const { nuvem, base, relogio, nucleo } = await montar(t);
  const p = await nucleo.perfis.criar('Mikael', '111111');
  for (let i = 0; i < 4; i++) await rejeita(nucleo.perfis.escolher(p.id, '999999'), 'PIN_INCORRETO');
  await rejeita(nucleo.perfis.escolher(p.id, '999999'), 'PERFIL_TRAVADO', (d) => assert.ok(Date.parse(d.travado_ate) > Date.now() + 14 * 60_000));
  // Travado aqui também: nem chega à nuvem, nem com o PIN certo.
  await rejeita(nucleo.perfis.escolher(p.id, '111111'), 'PERFIL_TRAVADO');
  // A trava daqui vence em 15 min (relógio deste computador adiantado 16 min); a da nuvem conta pelo relógio dela:
  // ainda travado lá — e o app volta a travar com o horário que a nuvem mandou.
  relogio.ms = 16 * 60_000;
  await rejeita(nucleo.perfis.escolher(p.id, '111111'), 'PERFIL_TRAVADO', (d) => assert.ok(d.travado_ate));
  // Esqueci meu PIN: código no e-mail da empresa e PIN novo (destrava nos dois lados).
  const r = await nucleo.perfis.esqueciPin(p.id);
  assert.equal(r.email_mascarado, 'd***@pin.com');
  await rejeita(nucleo.perfis.redefinirPin(p.id, { codigo: '000000', pin_novo: '222222' }), 'CODIGO_INCORRETO');
  assert.deepEqual(await nucleo.perfis.redefinirPin(p.id, { codigo: await ultimoCodigo(base, 'dono@pin.com'), pin_novo: '222222' }), { ok: true, tem_pin: true });
  assert.equal((await nucleo.perfis.escolher(p.id, '222222')).perfilAtual.nome, 'Mikael');
  // Trocar: exige PIN atual ou a senha da conta.
  await rejeita(nucleo.perfis.definirPin(p.id, { pin_novo: '333333' }), 'PIN_NECESSARIO');
  await rejeita(nucleo.perfis.definirPin(p.id, { pin_novo: '333333', senha: 'errada' }), 'SENHA_INCORRETA');
  assert.deepEqual(await nucleo.perfis.definirPin(p.id, { pin_novo: '333333', pin_atual: '222222' }), { ok: true, tem_pin: true });
  // Tirar o PIN com a senha: escolher não pede mais.
  assert.deepEqual(await nucleo.perfis.definirPin(p.id, { pin_novo: null, senha: SENHA }), { ok: true, tem_pin: false });
  assert.equal((await nucleo.estadoLogin()).perfis.find((x) => x.id === p.id).tem_pin, false);
  assert.equal((await nucleo.perfis.escolher(p.id)).perfilAtual.nome, 'Mikael');
  // Perfil sem PIN: colocar não pede prova.
  assert.deepEqual(await nucleo.perfis.definirPin(p.id, { pin_novo: '444444' }), { ok: true, tem_pin: true });
  void nuvem;
});

test('PIN posto em outro computador: o cache diz "sem PIN", mas a nuvem pede (PIN_NECESSARIO) e o cache se corrige', async (t) => {
  const { nuvem, nucleo } = await montar(t);
  const p = await nucleo.perfis.criar('Ana');
  // Outro computador põe PIN (aqui direto no banco, como se tivesse vindo de outro lugar) — o cache ainda diz false.
  const cripto = require('../../nuvem/lib/cripto');
  nuvem.ctx.db.prepare('UPDATE perfis SET pin_hash = ? WHERE id = ?').run(await cripto.hashSenhaAsync('555555'), p.id);
  // Cache "sem PIN": escolhe aqui sem perguntar (vale até a próxima sincronização, ≤ 30 s com internet).
  assert.equal((await nucleo.perfis.escolher(p.id)).perfilAtual.nome, 'Ana');
  await nucleo.sync.agora();
  assert.equal((await nucleo.estadoLogin()).perfis[0].tem_pin, true, 'a sincronização traz o tem_pin');
  await rejeita(nucleo.perfis.escolher(p.id), 'PIN_NECESSARIO');
  assert.equal((await nucleo.perfis.escolher(p.id, '555555')).perfilAtual.nome, 'Ana');
});

test('erro.dados: a api guarda os detalhes da nuvem; o main repassa só JSON; o preload monta erro.dados e o evento aprovacao', () => {
  const e = new ErroApp('x', 'PIN_INCORRETO', 400, { tentativas_restantes: 3 });
  assert.deepEqual(e.dados, { tentativas_restantes: 3 });
  assert.equal(new ErroApp('x', 'Y', 400, {}).dados, undefined);
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /JSON\.parse\(JSON\.stringify\(e\.dados\)\)/);
  assert.match(main, /deviceSo:/);
  const preload = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  assert.match(preload, /const EVENTOS = \['sync', 'aprovacao', 'atualizacao'\];/);
  assert.match(preload, /erro\.dados = Object\.freeze/);
});

test('api: resposta de erro da nuvem vira ErroApp com dados (sem erro/codigo repetidos)', async () => {
  const api = criarApi({
    baseUrl: 'http://x',
    fetch: async () => new Response(JSON.stringify({ erro: 'Perfil travado.', codigo: 'PERFIL_TRAVADO', travado_ate: '2030-01-01T00:00:00.000Z' }), { status: 423 }),
  });
  await assert.rejects(api.chamar('POST', '/v1/perfis/x/pin/conferir', { corpo: {} }), (e) => {
    assert.equal(e.codigo, 'PERFIL_TRAVADO');
    assert.equal(e.status, 423);
    assert.deepEqual(e.dados, { travado_ate: '2030-01-01T00:00:00.000Z' });
    return true;
  });
});
