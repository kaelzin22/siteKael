'use strict';
// Núcleo e internet (QA 17): abrir a conta é SEMPRE pela nuvem — sem internet não abre, nem com a senha certa nem
// com a licença válida guardada. Com a conta ABERTA, a internet pode cair: a licença guardada decide (validade,
// aparelho, relógio voltado); perfis em cache; cortes exigem perfil escolhido; fila de envio.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { criarStore } = require('../lib/store');
const { emitirLicenca } = require('../../nuvem/lib/licenca');
const { pastaTemp, cofreFalso } = require('./ajuda');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' });
const PERFIS = [{ id: crypto.randomUUID(), nome: 'Moacir' }, { id: crypto.randomUUID(), nome: 'Kátia' }];
const MSG = 'Sem internet. Para abrir a conta é preciso estar conectado.';

/** Nuvem falsa mínima: entrar (senha "segredo123"), /v1/eu, remover este computador; o resto "fora do ar". */
function nuvemFalsa({ deviceId, validoAte, superAdmin = false, deviceDaLicenca = deviceId }) {
  const contaId = crypto.randomUUID();
  const licenca = emitirLicenca({ conta_id: contaId, perfil_id: null, device_id: deviceDaLicenca, status: 'ativa', valido_ate: validoAte.toISOString(), emitido_em: new Date().toISOString() }, privateKey);
  const conta = { id: contaId, nome: 'Lavanderia Boa Esperança', usuario: 'lavanderia', status: 'ativa', pago_ate: '2026-12-31', super_admin: superAdmin, email_mascarado: 'd***@lavanderia.com.br', email_verificado: true };
  const aparelho = { id: crypto.randomUUID(), nome: 'PC', principal: true };
  const nv = { offline: false, chamadas: [] };
  const json = (status, d) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });
  nv.fetch = async (url, op = {}) => {
    if (nv.offline) throw new TypeError('fetch failed');
    const rota = new URL(url).pathname;
    nv.chamadas.push(rota);
    const corpo = op.body ? JSON.parse(op.body) : {};
    if (rota === '/v1/entrar' || rota === '/v1/aparelhos/remover-este') {
      if (String(corpo.usuario).toLowerCase() !== 'lavanderia' || corpo.senha !== 'segredo123') return json(401, { erro: 'Usuário ou senha incorretos.', codigo: 'SENHA_INCORRETA' });
      if (rota === '/v1/aparelhos/remover-este') return json(200, { ok: true });
      return json(200, { access_token: 'a'.repeat(40), refresh_token: 'c'.repeat(64), conta, perfis: PERFIS, aparelho, licenca });
    }
    if (rota === '/v1/eu') return json(200, { conta, perfis: PERFIS, aparelho, licenca });
    if (rota === '/v1/sair' || rota === '/v1/uso') return json(200, { ok: true });
    return json(503, { erro: 'fora do ar' }); // sincronização: como sem internet
  };
  return nv;
}

function nucleo(pasta, deviceId, relogio, fetch) {
  return criarNucleo({
    pastaDados: pasta, pastaDocumentos: pastaTemp('cc-docs-'), cofre: cofreFalso,
    api: criarApi({ baseUrl: 'http://127.0.0.1:9', fetch }),
    chavePublicaPem: pub, deviceId, relogio, intervaloSyncMs: 3600_000, esperaBackupMs: 10, intervaloPagamentoMs: 3600_000,
  });
}
const semInternet = (p) => assert.rejects(p, (e) => { assert.equal(e.codigo, 'SEM_INTERNET'); return true; });

test('abrir é sempre pela nuvem; aberta, sem internet: perfil escolhido, cortes, licença vence, relógio voltado não ajuda', async () => {
  const pasta = pastaTemp();
  const deviceId = crypto.randomUUID();
  const agora = Date.now();
  const nv = nuvemFalsa({ deviceId, validoAte: new Date(agora + 5 * 86400_000) });
  const relogio = { t: agora };
  const n = nucleo(pasta, deviceId, () => new Date(relogio.t), nv.fetch);

  assert.deepEqual(await n.contasSalvas(), []);
  await assert.rejects(n.entrar({ usuario: 'lavanderia' }), { codigo: 'DADOS_INVALIDOS' });
  await assert.rejects(n.entrar({ usuario: 'lavanderia', senha: '' }), { codigo: 'DADOS_INVALIDOS' });
  await assert.rejects(n.estadoLogin(), { codigo: 'NAO_AUTENTICADO' });
  nv.offline = true;
  await assert.rejects(n.entrar({ usuario: 'lavanderia', senha: 'segredo123' }), { codigo: 'SEM_INTERNET', message: MSG });
  nv.offline = false;

  let est = await n.entrar({ usuario: 'lavanderia', senha: 'segredo123' });
  assert.equal(est.offline, false);
  assert.equal(est.licencaValida, true);
  assert.equal(est.precisaPagar, false);
  assert.equal(est.perfilAtual, null, 'a tela sempre mostra a escolha do perfil');
  assert.deepEqual(est.perfis.map((p) => p.nome), ['Moacir', 'Kátia']);
  assert.deepEqual(Object.keys(est.conta).sort(), ['dias_restantes', 'em_teste', 'email_mascarado', 'email_verificado', 'estornado', 'nome', 'pago_ate', 'status', 'super_admin', 'teste_acabou', 'teste_ate', 'usuario']);
  assert.equal(est.conta.email_mascarado, 'd***@lavanderia.com.br');
  assert.equal(est.aparelho.principal, true);
  assert.equal(est.manterConectado, false);
  // nada de senha guardada no computador
  const arquivo = n._ativo().conta.arquivo;
  assert.ok(!fs.readFileSync(arquivo, 'utf8').includes('senha'), 'sem senha (nem hash) no arquivo');
  assert.equal(JSON.parse(fs.readFileSync(arquivo, 'utf8')).sessao, null, 'sem "Manter conectado" o token não vai para o disco');

  // A internet cai com a conta aberta: o trabalho continua.
  nv.offline = true;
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
  assert.deepEqual((await n.perfis.listar()).map((p) => p.nome), ['Moacir', 'Kátia']);
  await assert.rejects(n.perfis.criar('Mikael'), { codigo: 'SEM_INTERNET' });
  await assert.rejects(n.perfis.renomear(PERFIS[0].id, 'Outro'), { codigo: 'SEM_INTERNET' });
  await assert.rejects(n.perfis.excluir(PERFIS[0].id), { codigo: 'SEM_INTERNET' });
  await assert.rejects(n.conta.mudarNome('Outro'), { codigo: 'SEM_INTERNET' });
  await n.fecharConta();
  await assert.rejects(n.cortes.pesquisar({}), { codigo: 'NAO_AUTENTICADO' });
  // Fechou: sem internet não abre de novo (a licença válida guardada não basta).
  await assert.rejects(n.entrar({ usuario: 'LAVANDERIA', senha: 'segredo123' }), { codigo: 'SEM_INTERNET', message: MSG });
  await assert.rejects(n.entrarAutomatico({ usuario: 'lavanderia' }), { codigo: 'PRECISA_SENHA' });

  // Com internet: abre; o perfil volta a ser escolhido (lembra só para pré-selecionar).
  nv.offline = false;
  est = await n.entrar({ usuario: 'LAVANDERIA', senha: 'segredo123' });
  assert.equal(est.perfilAtual, null);
  assert.equal(est.ultimoPerfilId, PERFIS[1].id);
  await n.perfis.escolher(PERFIS[1].id);
  nv.offline = true;

  // 6 dias depois, ainda aberta e sem internet: a licença venceu → trava.
  relogio.t = agora + 6 * 86400_000;
  assert.equal((await n.estadoLogin()).precisaPagar, true);
  await assert.rejects(n.cortes.pesquisar({}), { codigo: 'ASSINATURA_INATIVA' });
  // voltar o relógio para "antes" não adianta: o app lembra o maior horário visto
  relogio.t = agora + 86400_000;
  assert.equal((await n.estadoLogin()).precisaPagar, true);
  await assert.rejects(n.cortes.pesquisar({}), { codigo: 'ASSINATURA_INATIVA' });
  await n.encerrar();
});

test('licença de outro computador não vale aqui; super admin também depende da licença assinada', async () => {
  const deviceId = crypto.randomUUID();
  const outro = nuvemFalsa({ deviceId, deviceDaLicenca: crypto.randomUUID(), validoAte: new Date(Date.now() + 86400_000) });
  const n1 = nucleo(pastaTemp(), deviceId, () => new Date(), outro.fetch);
  assert.equal((await n1.entrar({ usuario: 'lavanderia', senha: 'segredo123' })).precisaPagar, true);
  await n1.encerrar();

  // O "super_admin" que vem na resposta não vale sem licença assinada válida.
  const vencida = nuvemFalsa({ deviceId, superAdmin: true, validoAte: new Date(Date.now() - 86400_000) });
  const n2 = nucleo(pastaTemp(), deviceId, () => new Date(), vencida.fetch);
  assert.equal((await n2.entrar({ usuario: 'lavanderia', senha: 'segredo123' })).precisaPagar, true);
  await n2.encerrar();
  const boa = nuvemFalsa({ deviceId, superAdmin: true, validoAte: new Date(Date.now() + 20 * 86400_000) });
  const adm = nucleo(pastaTemp(), deviceId, () => new Date(), boa.fetch);
  const est = await adm.entrar({ usuario: 'lavanderia', senha: 'segredo123' });
  assert.equal(est.precisaPagar, false);
  assert.equal(est.conta.super_admin, true);
  await adm.perfis.escolher(PERFIS[0].id);
  assert.ok(Array.isArray(await adm.cortes.pesquisar({})));
  await adm.encerrar();
});

test('senha errada, conta desconhecida e remover a conta do computador (senha conferida na nuvem)', async () => {
  const pasta = pastaTemp();
  const deviceId = crypto.randomUUID();
  const nv = nuvemFalsa({ deviceId, validoAte: new Date(Date.now() + 86400_000) });
  const n = nucleo(pasta, deviceId, () => new Date(), nv.fetch);
  await n.entrar({ usuario: 'lavanderia', senha: 'segredo123' });
  await n.sairDaConta();
  await assert.rejects(n.entrar({ usuario: 'lavanderia', senha: 'errada' }), { codigo: 'SENHA_INCORRETA' });
  nv.offline = true;
  await semInternet(n.entrar({ usuario: 'outra', senha: 'segredo123' }));
  await assert.rejects(n.entrar({ usuario: '../x', senha: 'segredo123' }), { codigo: 'DADOS_INVALIDOS' });
  // remover: sem internet não dá (não existe senha guardada para conferir aqui)
  await semInternet(n.removerContaDoComputador({ usuario: 'lavanderia', senha: 'segredo123' }));
  nv.offline = false;
  await assert.rejects(n.removerContaDoComputador({ usuario: 'lavanderia', senha: 'errada' }), { codigo: 'SENHA_INCORRETA' });
  await assert.rejects(n.removerContaDoComputador({ usuario: 'lavanderia' }), { codigo: 'SENHA_INCORRETA' });
  assert.equal((await n.contasSalvas()).length, 1);
  await n.removerContaDoComputador({ usuario: 'lavanderia', senha: 'segredo123' });
  assert.deepEqual(await n.contasSalvas(), []);
  assert.ok(nv.chamadas.includes('/v1/aparelhos/remover-este'));
});

test('arquivo de versão antiga: a senha guardada e a sessão sem "Manter conectado" são apagadas; sem internet não abre', async () => {
  const pasta = pastaTemp();
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  const p = store.criar('lavanderia');
  p.dados.conta = { id: crypto.randomUUID(), nome: 'Lavanderia', usuario: 'lavanderia', status: 'ativa', pago_ate: '2026-12-31', super_admin: false };
  p.dados.senha_hash = 'scrypt$32768$c2Fs$aGFzaA';
  p.dados.sessao = { cifrado: false, valor: 'c'.repeat(64) };
  delete p.dados.manterConectado;
  p.salvar();
  const nv = nuvemFalsa({ deviceId: crypto.randomUUID(), validoAte: new Date(Date.now() + 86400_000) });
  nv.offline = true;
  const n = nucleo(pasta, crypto.randomUUID(), () => new Date(), nv.fetch);
  assert.deepEqual(await n.contasSalvas(), [{ usuario: 'lavanderia', nome: 'Lavanderia', manterConectado: false, pendentes: 0 }]);
  const gravado = JSON.parse(fs.readFileSync(p.arquivo, 'utf8'));
  assert.ok(!('senha_hash' in gravado));
  assert.equal(gravado.sessao, null);
  await semInternet(n.entrar({ usuario: 'lavanderia', senha: 'segredo123' }));
  await assert.rejects(n.entrarAutomatico({ usuario: 'lavanderia' }), { codigo: 'PRECISA_SENHA' });
});
