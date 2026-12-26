'use strict';
// QA 20 — perfil com PIN: renomear e excluir pelo núcleo pedem a prova (PIN atual ou senha da conta), que a nuvem
// confere. Sem isso, quem estava com a conta aberta excluía "Moacir" (com PIN), criava outro "Moacir" sem PIN e
// gravava os registros com o nome dele.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNuvem } = require('../../nuvem/lib/app');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { pastaTemp, cofreFalso, NUVEM_TESTE, ultimoCodigo } = require('./ajuda');

const SENHA = 'segredo123';

async function montar(t) {
  const dataDir = pastaTemp('cc-qa20-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE, dataDir, adminUsuario: 'admin.qa20', adminSenha: 'senha-admin', adminPadrao: false, asaasWebhookToken: 'tok' });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  t.after(async () => { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${porta}`;
  const nucleo = criarNucleo({
    pastaDados: pastaTemp('cc-qa20-ud-'), pastaDocumentos: pastaTemp('cc-qa20-docs-'), cofre: cofreFalso,
    api: criarApi({ baseUrl: base, timeoutMs: 3000 }),
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'), deviceId: crypto.randomUUID(), deviceNome: 'PC',
    intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000, esperaBackupMs: 20,
  });
  t.after(() => nucleo.encerrar());
  await nucleo.registrar({ nome: 'Empresa QA20', usuario: 'empqa20', senha: SENHA, email: 'dono@qa20.com' });
  await nucleo.confirmarCadastro({ codigo: await ultimoCodigo(base, 'dono@qa20.com') });
  nuvem.ctx.db.prepare("UPDATE contas SET status = 'ativa', pago_ate = '2999-12-31' WHERE usuario = 'empqa20'").run();
  await nucleo.estadoLogin();
  return { nuvem, nucleo };
}
const rejeita = (p, codigo, dados) => assert.rejects(p, (e) => {
  assert.equal(e.codigo, codigo, e.message);
  if (dados) dados(e.dados || {});
  return true;
});

test('perfil com PIN: renomear/excluir sem prova são recusados; com o PIN atual ou a senha funcionam', async (t) => {
  const { nucleo } = await montar(t);
  const moacir = await nucleo.perfis.criar('Moacir', '482913');
  const katia = await nucleo.perfis.criar('Kátia');
  await nucleo.perfis.escolher(katia.id);
  // O ataque: excluir Moacir (com PIN) e criar outro "Moacir" sem PIN.
  await rejeita(nucleo.perfis.excluir(moacir.id), 'PIN_NECESSARIO');
  await rejeita(nucleo.perfis.renomear(moacir.id, 'Moacir velho'), 'PIN_NECESSARIO');
  await rejeita(nucleo.perfis.renomear(moacir.id, 'Moacir velho', { pin_atual: '000000' }), 'PIN_INCORRETO', (d) => assert.equal(d.tentativas_restantes, 4));
  await rejeita(nucleo.perfis.excluir(moacir.id, { senha: 'errada!!' }), 'SENHA_INCORRETA');
  await rejeita(nucleo.perfis.excluir(moacir.id, { pin_atual: '12' }), 'PIN_INVALIDO');
  await rejeita(nucleo.perfis.criar('Moacir'), 'PERFIL_EXISTE');
  assert.deepEqual((await nucleo.perfis.listar()).map((p) => [p.nome, p.tem_pin]), [['Moacir', true], ['Kátia', false]]);
  // Perfil sem PIN: nada muda (sem prova).
  assert.equal((await nucleo.perfis.renomear(katia.id, 'Katia')).nome, 'Katia');
  // Com a prova.
  const ren = await nucleo.perfis.renomear(moacir.id, 'Moacir Souza', { pin_atual: '482913' });
  assert.deepEqual(ren, { id: moacir.id, nome: 'Moacir Souza', tem_pin: true });
  assert.deepEqual(await nucleo.perfis.excluir(moacir.id, { senha: SENHA }), { ok: true });
  assert.deepEqual((await nucleo.perfis.listar()).map((p) => p.nome), ['Katia']);
});
