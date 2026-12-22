'use strict';
// Núcleo sem internet: licença guardada decide se o app abre (validade, aparelho, relógio voltado).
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

function prepararPerfil(pasta, { deviceId, validoAte, superAdmin = false, deviceDaLicenca = deviceId }) {
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  const p = store.criar('ana');
  const contaId = crypto.randomUUID(); const perfilId = crypto.randomUUID();
  p.dados.perfil = { id: perfilId, nome: 'Ana', usuario: 'ana', dono: true, super_admin: superAdmin };
  p.dados.conta = { id: contaId, status: 'ativa', pago_ate: '2026-12-31' };
  p.dados.licenca = emitirLicenca({ conta_id: contaId, perfil_id: perfilId, device_id: deviceDaLicenca, status: 'ativa', valido_ate: validoAte.toISOString(), emitido_em: new Date().toISOString() }, privateKey);
  p.dados.manterConectado = true;
  p.guardarRefresh('c'.repeat(64));
  p.definirSenha('segredo123');
  p.salvar();
}

function nucleo(pasta, deviceId, relogio) {
  return criarNucleo({
    pastaDados: pasta, pastaDocumentos: pastaTemp('cc-docs-'), cofre: cofreFalso,
    api: criarApi({ baseUrl: 'http://127.0.0.1:9', fetch: semInternet }),
    chavePublicaPem: pub, deviceId, relogio, intervaloSyncMs: 3600_000, esperaBackupMs: 10,
  });
}

test('sem internet: licença válida abre, vencida não, relógio voltado não', async () => {
  const pasta = pastaTemp();
  const deviceId = crypto.randomUUID();
  const agora = Date.now();
  prepararPerfil(pasta, { deviceId, validoAte: new Date(agora + 5 * 86400_000) });
  const relogio = { t: agora };
  const n = nucleo(pasta, deviceId, () => new Date(relogio.t));

  let est = await n.entrar({ usuario: 'ana', senha: 'segredo123' });
  assert.equal(est.offline, true);
  assert.equal(est.licencaValida, true);
  const c = await n.cortes.criar({ cliente: 'X', referencia: 'Y', total_pecas: 1, data_entrada: '2026-12-01' });
  assert.ok(c.id);
  await n.sair();

  // entrar automático também funciona offline
  est = await n.entrarAutomatico('ana');
  assert.equal(est.offline, true);
  await n.sair();

  // 6 dias depois: venceu
  relogio.t = agora + 6 * 86400_000;
  await assert.rejects(n.entrar({ usuario: 'ana', senha: 'segredo123' }), { codigo: 'SEM_INTERNET' });
  // voltar o relógio para "antes" não adianta: o app lembra o maior horário visto
  relogio.t = agora + 86400_000;
  await assert.rejects(n.entrar({ usuario: 'ana', senha: 'segredo123' }), { codigo: 'SEM_INTERNET' });
  n.encerrar();
});

test('licença de outro computador não vale aqui; super admin também depende da licença assinada', async () => {
  const pasta = pastaTemp();
  const deviceId = crypto.randomUUID();
  prepararPerfil(pasta, { deviceId, deviceDaLicenca: crypto.randomUUID(), validoAte: new Date(Date.now() + 86400_000) });
  const n = nucleo(pasta, deviceId, () => new Date());
  await assert.rejects(n.entrar({ usuario: 'ana', senha: 'segredo123' }), { codigo: 'SEM_INTERNET' });

  // O "super_admin" do arquivo local é editável: não vale sem licença assinada válida
  // (online o admin sempre recebe licença de 30 dias, então nunca vê a tela de pagamento).
  const pasta2 = pastaTemp();
  prepararPerfil(pasta2, { deviceId, superAdmin: true, validoAte: new Date(Date.now() - 86400_000) });
  await assert.rejects(nucleo(pasta2, deviceId, () => new Date()).entrar({ usuario: 'ana', senha: 'segredo123' }), { codigo: 'SEM_INTERNET' });
  const pasta3 = pastaTemp();
  prepararPerfil(pasta3, { deviceId, superAdmin: true, validoAte: new Date(Date.now() + 20 * 86400_000) });
  const adm = nucleo(pasta3, deviceId, () => new Date());
  const est = await adm.entrar({ usuario: 'ana', senha: 'segredo123' });
  assert.equal(est.precisaPagar, false);
  assert.ok(Array.isArray(await adm.cortes.pesquisar({})));
  adm.encerrar();
});

test('senha errada offline e perfil desconhecido', async () => {
  const pasta = pastaTemp();
  const deviceId = crypto.randomUUID();
  prepararPerfil(pasta, { deviceId, validoAte: new Date(Date.now() + 86400_000) });
  const n = nucleo(pasta, deviceId, () => new Date());
  await assert.rejects(n.entrar({ usuario: 'ana', senha: 'errada' }), { codigo: 'SENHA_INCORRETA' });
  await assert.rejects(n.entrar({ usuario: 'outro', senha: 'segredo123' }), { codigo: 'SEM_INTERNET' });
  await assert.rejects(n.entrar({ usuario: '../x', senha: 'segredo123' }), { codigo: 'DADOS_INVALIDOS' });
  await n.definirManterConectado({ usuario: 'ana', valor: false });
  await assert.rejects(n.entrarAutomatico('ana'), { codigo: 'PRECISA_SENHA' });
  // remover perfil offline com a senha local
  await assert.rejects(n.removerPerfilDoComputador({ usuario: 'ana', senha: 'errada' }), { codigo: 'SENHA_INCORRETA' });
  await n.removerPerfilDoComputador({ usuario: 'ana', senha: 'segredo123' });
  assert.deepEqual(await n.perfisSalvos(), []);
});
