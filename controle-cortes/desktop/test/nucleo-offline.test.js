'use strict';
// Núcleo sem internet: senha sempre exigida; licença guardada decide se a conta abre
// (validade, aparelho, relógio voltado); perfis em cache; cortes exigem perfil escolhido.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarStore } = require('../lib/store');
const { emitirLicenca } = require('../../nuvem/lib/licenca');
const { pastaTemp, cofreFalso } = require('./ajuda');

const semInternet = () => Promise.reject(new TypeError('fetch failed'));
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' });
const PERFIS = [{ id: crypto.randomUUID(), nome: 'Moacir' }, { id: crypto.randomUUID(), nome: 'Kátia' }];

function prepararConta(pasta, { deviceId, validoAte, superAdmin = false, deviceDaLicenca = deviceId }) {
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  const p = store.criar('lavanderia');
  const contaId = crypto.randomUUID();
  p.dados.conta = { id: contaId, nome: 'Lavanderia Boa Esperança', usuario: 'lavanderia', status: 'ativa', pago_ate: '2026-12-31', super_admin: superAdmin };
  p.dados.perfis = PERFIS;
  p.dados.licenca = emitirLicenca({ conta_id: contaId, perfil_id: null, device_id: deviceDaLicenca, status: 'ativa', valido_ate: validoAte.toISOString(), emitido_em: new Date().toISOString() }, privateKey);
  p.guardarRefresh('c'.repeat(64));
  p.definirSenha('segredo123');
  p.salvar();
}

function nucleo(pasta, deviceId, relogio) {
  return criarNucleo({
    pastaDados: pasta, pastaDocumentos: pastaTemp('cc-docs-'), cofre: cofreFalso,
    api: criarApi({ baseUrl: 'http://127.0.0.1:9', fetch: semInternet }),
    chavePublicaPem: pub, deviceId, relogio, intervaloSyncMs: 3600_000, esperaBackupMs: 10, intervaloPagamentoMs: 3600_000,
  });
}

test('sem internet: senha sempre, perfil escolhido, licença válida abre, vencida não, relógio voltado não', async () => {
  const pasta = pastaTemp();
  const deviceId = crypto.randomUUID();
  const agora = Date.now();
  prepararConta(pasta, { deviceId, validoAte: new Date(agora + 5 * 86400_000) });
  const relogio = { t: agora };
  const n = nucleo(pasta, deviceId, () => new Date(relogio.t));

  assert.deepEqual(await n.contasSalvas(), [{ usuario: 'lavanderia', nome: 'Lavanderia Boa Esperança' }]);
  // não existe abrir sem senha (nem função para isso)
  assert.equal(n.entrarAutomatico, undefined);
  assert.equal(n.definirManterConectado, undefined);
  await assert.rejects(n.entrar({ usuario: 'lavanderia' }), { codigo: 'DADOS_INVALIDOS' });
  await assert.rejects(n.entrar({ usuario: 'lavanderia', senha: '' }), { codigo: 'DADOS_INVALIDOS' });
  await assert.rejects(n.estadoLogin(), { codigo: 'NAO_AUTENTICADO' });

  let est = await n.entrar({ usuario: 'lavanderia', senha: 'segredo123' });
  assert.equal(est.offline, true);
  assert.equal(est.licencaValida, true);
  assert.equal(est.precisaPagar, false);
  assert.equal(est.perfilAtual, null, 'a tela sempre mostra a escolha do perfil');
  assert.deepEqual(est.perfis.map((p) => p.nome), ['Moacir', 'Kátia']);
  assert.deepEqual(Object.keys(est.conta).sort(), ['dias_restantes', 'em_teste', 'nome', 'pago_ate', 'status', 'super_admin', 'teste_acabou', 'teste_ate', 'usuario']);
  assert.equal(est.conta.nome, 'Lavanderia Boa Esperança');

  // cortes exigem um perfil escolhido
  const corte = { cliente: 'X', referencia: 'Y', total_pecas: 1, data_entrada: '2026-12-01' };
  await assert.rejects(n.cortes.criar(corte), { codigo: 'PERFIL_NAO_ESCOLHIDO' });
  await assert.rejects(n.cortes.pesquisar({}), { codigo: 'PERFIL_NAO_ESCOLHIDO' });
  await assert.rejects(n.estoque.resumo(), { codigo: 'PERFIL_NAO_ESCOLHIDO' });
  await assert.rejects(n.perfis.escolher(crypto.randomUUID()), { codigo: 'NAO_ENCONTRADO' });
  await assert.rejects(n.perfis.escolher('../x'), { codigo: 'DADOS_INVALIDOS' });
  est = await n.perfis.escolher(PERFIS[1].id);
  assert.deepEqual(est.perfilAtual, PERFIS[1]);
  assert.deepEqual(await n.perfis.atual(), PERFIS[1]);
  const c = await n.cortes.criar(corte);
  assert.equal(c.entrada_por, 'Kátia');
  assert.equal(c.alterado_por, 'Kátia');
  // perfis: lista em cache funciona offline; criar/renomear/excluir exigem internet
  assert.deepEqual((await n.perfis.listar()).map((p) => p.nome), ['Moacir', 'Kátia']);
  await assert.rejects(n.perfis.criar('Mikael'), { codigo: 'SEM_INTERNET' });
  await assert.rejects(n.perfis.renomear(PERFIS[0].id, 'Outro'), { codigo: 'SEM_INTERNET' });
  await assert.rejects(n.perfis.excluir(PERFIS[0].id), { codigo: 'SEM_INTERNET' });
  await assert.rejects(n.conta.mudarNome('Outro'), { codigo: 'SEM_INTERNET' });
  await n.sairDaConta();
  await assert.rejects(n.cortes.pesquisar({}), { codigo: 'NAO_AUTENTICADO' });

  // reabrir pede a senha de novo e o perfil volta a ser escolhido (lembra só para pré-selecionar)
  est = await n.entrar({ usuario: 'LAVANDERIA', senha: 'segredo123' });
  assert.equal(est.perfilAtual, null);
  assert.equal(est.ultimoPerfilId, PERFIS[1].id);
  await n.sairDaConta();

  // 6 dias depois: venceu
  relogio.t = agora + 6 * 86400_000;
  await assert.rejects(n.entrar({ usuario: 'lavanderia', senha: 'segredo123' }), { codigo: 'SEM_INTERNET' });
  // voltar o relógio para "antes" não adianta: o app lembra o maior horário visto
  relogio.t = agora + 86400_000;
  await assert.rejects(n.entrar({ usuario: 'lavanderia', senha: 'segredo123' }), { codigo: 'SEM_INTERNET' });
  n.encerrar();
});

test('licença de outro computador não vale aqui; super admin também depende da licença assinada', async () => {
  const pasta = pastaTemp();
  const deviceId = crypto.randomUUID();
  prepararConta(pasta, { deviceId, deviceDaLicenca: crypto.randomUUID(), validoAte: new Date(Date.now() + 86400_000) });
  const n = nucleo(pasta, deviceId, () => new Date());
  await assert.rejects(n.entrar({ usuario: 'lavanderia', senha: 'segredo123' }), { codigo: 'SEM_INTERNET' });

  // O "super_admin" do arquivo local é editável: não vale sem licença assinada válida
  // (online o admin sempre recebe licença de 30 dias, então nunca vê a tela de pagamento).
  const pasta2 = pastaTemp();
  prepararConta(pasta2, { deviceId, superAdmin: true, validoAte: new Date(Date.now() - 86400_000) });
  await assert.rejects(nucleo(pasta2, deviceId, () => new Date()).entrar({ usuario: 'lavanderia', senha: 'segredo123' }), { codigo: 'SEM_INTERNET' });
  const pasta3 = pastaTemp();
  prepararConta(pasta3, { deviceId, superAdmin: true, validoAte: new Date(Date.now() + 20 * 86400_000) });
  const adm = nucleo(pasta3, deviceId, () => new Date());
  const est = await adm.entrar({ usuario: 'lavanderia', senha: 'segredo123' });
  assert.equal(est.precisaPagar, false);
  assert.equal(est.conta.super_admin, true);
  await adm.perfis.escolher(PERFIS[0].id);
  assert.ok(Array.isArray(await adm.cortes.pesquisar({})));
  adm.encerrar();
});

test('senha errada offline, conta desconhecida e remover a conta do computador', async () => {
  const pasta = pastaTemp();
  const deviceId = crypto.randomUUID();
  prepararConta(pasta, { deviceId, validoAte: new Date(Date.now() + 86400_000) });
  const n = nucleo(pasta, deviceId, () => new Date());
  await assert.rejects(n.entrar({ usuario: 'lavanderia', senha: 'errada' }), { codigo: 'SENHA_INCORRETA' });
  await assert.rejects(n.entrar({ usuario: 'outra', senha: 'segredo123' }), { codigo: 'SEM_INTERNET' });
  await assert.rejects(n.entrar({ usuario: '../x', senha: 'segredo123' }), { codigo: 'DADOS_INVALIDOS' });
  // remover a conta do computador offline com a senha local
  await assert.rejects(n.removerContaDoComputador({ usuario: 'lavanderia', senha: 'errada' }), { codigo: 'SENHA_INCORRETA' });
  await assert.rejects(n.removerContaDoComputador({ usuario: 'lavanderia' }), { codigo: 'SENHA_INCORRETA' });
  await n.removerContaDoComputador({ usuario: 'lavanderia', senha: 'segredo123' });
  assert.deepEqual(await n.contasSalvas(), []);
});
