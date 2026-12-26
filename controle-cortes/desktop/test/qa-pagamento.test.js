'use strict';
// QA (pagamento/assinatura/burla): núcleo do app + nuvem real (na mesma execução, porta livre).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNuvem } = require('../../nuvem/lib/app');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { pastaTemp, cofreFalso, esperar } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

async function montar(t) {
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  const nuvem = criarNuvem({ ...NUVEM_TESTE,
    dataDir: pastaTemp('cc-qa-nuvem-'), adminUsuario: 'admin.qa', adminSenha: 'senha-admin-qa', adminPadrao: false,
    asaasWebhookToken: 'tok-qa', limitePagamento: 1000, limiteRegistrar: 1000,
  });
  const porta = await nuvem.escutar(0);
  t.after(async () => { await nuvem.fechar(); console.log = log; console.warn = aviso; });
  const base = `http://127.0.0.1:${porta}`;
  const deviceId = crypto.randomUUID();
  const pastaDados = pastaTemp();
  const eventos = [];
  const nucleo = (baseUrl = base) => {
    const n = criarNucleoTeste({
      pastaDados, pastaDocumentos: pastaTemp(), cofre: cofreFalso,
      api: criarApiTeste({ baseUrl, timeoutMs: 1000 }), chavePublicaPem: nuvem.ctx.chaves.chavePublicaPem, deviceId,
      intervaloSyncMs: 3600_000, esperaBackupMs: 60_000, intervaloPagamentoMs: 50,
      emitir: (ev, d) => { if (ev === 'sync') eventos.push(d.precisaPagar); },
    });
    t.after(() => n.encerrar());
    return n;
  };
  const json = async (metodo, rota, corpo, token, headers = {}) => {
    const r = await fetch(base + rota, {
      method: metodo, body: corpo ? JSON.stringify(corpo) : undefined,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers },
    });
    return r.json();
  };
  return { nuvem, base, pastaDados, eventos, nucleo, json };
}

const corte = { cliente: 'Loja', referencia: 'R1', total_pecas: 5, data_entrada: '2026-12-01' };

test('QA: pagou (webhook) → o app libera sozinho; admin bloqueia → trava na próxima rodada; desbloqueia → libera', async (t) => {
  const { nuvem, base, eventos, nucleo, json } = await montar(t);
  const n = nucleo();
  let est = await n.registrar({ nome: 'Lavanderia Boa Esperança', usuario: 'boaesperanca', senha: 'segredo123' });
  assert.equal(est.precisaPagar, true);
  await assert.rejects(n.perfis.criar('Moacir'), (e) => e.codigo === 'ASSINATURA_INATIVA');
  const cob = await n.pagamento.gerar({ forma: 'PIX', cpf_cnpj: '529.982.247-25', nome: 'Moacir' });
  assert.equal(cob.valor_centavos, 8990);
  // pagamento com valor errado não libera
  await json('POST', '/v1/webhooks/asaas', { id: 'e0', event: 'PAYMENT_RECEIVED', payment: { id: cob.cobranca_id, value: '89.90' } }, null, { 'asaas-access-token': 'tok-qa' });
  await esperar(200);
  assert.equal((await n.estadoLogin()).precisaPagar, true);
  await json('POST', '/v1/webhooks/asaas', { id: 'e1', event: 'PAYMENT_RECEIVED', payment: { id: cob.cobranca_id, value: 89.9 } }, null, { 'asaas-access-token': 'tok-qa' });
  for (let i = 0; i < 40 && eventos[eventos.length - 1] !== false; i++) await esperar(25);
  assert.equal(eventos[eventos.length - 1], false, 'liberou sozinho, sem a pessoa fazer nada');
  const p = await n.perfis.criar('Moacir');
  await n.perfis.escolher(p.id);
  await n.cortes.criar(corte);

  // QA 17: computador novo do admin só entra com "Permitir" no e-mail (criarApiTeste clica sozinho).
  const adm = await criarApiTeste({ baseUrl: base }).chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.qa', senha: 'senha-admin-qa', device_id: crypto.randomUUID() } });
  const contaId = nuvem.ctx.db.prepare("SELECT id FROM contas WHERE usuario = 'boaesperanca'").get().id;
  const r = await json('PUT', '/v1/admin/clientes/' + contaId, { acao: 'bloquear', senha: 'senha-admin-qa' }, adm.access_token);
  assert.equal(r.status, 'cancelada');
  await n.sync.agora();
  assert.equal((await n.sync.estado()).precisaPagar, true, 'bloqueio do admin trava o app');
  await assert.rejects(n.cortes.criar(corte), (e) => e.codigo === 'ASSINATURA_INATIVA');
  await json('PUT', '/v1/admin/clientes/' + contaId, { acao: 'desbloquear', senha: 'senha-admin-qa' }, adm.access_token);
  for (let i = 0; i < 40 && eventos[eventos.length - 1] !== false; i++) await esperar(25);
  est = await n.estadoLogin();
  assert.equal(est.precisaPagar, false);
});

test('QA: licença de outra conta copiada no arquivo local não abre (nem offline nem online)', async (t) => {
  const { pastaDados, nucleo } = await montar(t);
  const n = nucleo();
  await n.registrar({ nome: 'Paga', usuario: 'contapaga', senha: 'segredo123' });
  await n.pagamento.simular();
  assert.equal((await n.estadoLogin()).precisaPagar, false);
  await n.registrar({ nome: 'Caloteiro', usuario: 'caloteiro', senha: 'segredo123' });
  n.encerrar();
  const ler = (u) => JSON.parse(fs.readFileSync(path.join(pastaDados, 'contas', u, 'dados.json'), 'utf8'));
  const dB = ler('caloteiro');
  dB.licenca = ler('contapaga').licenca;
  dB.maiorHorarioVisto = null;
  dB.conta.status = 'ativa'; dB.conta.pago_ate = '2099-12-31'; dB.conta.super_admin = true;
  fs.writeFileSync(path.join(pastaDados, 'contas', 'caloteiro', 'dados.json'), JSON.stringify(dB));

  const off = nucleo('http://127.0.0.1:1');
  await assert.rejects(off.entrar({ usuario: 'caloteiro', senha: 'segredo123' }), (e) => e.codigo === 'SEM_INTERNET');
  off.encerrar();
  const on = nucleo();
  const est = await on.entrar({ usuario: 'caloteiro', senha: 'segredo123' });
  assert.equal(est.precisaPagar, true);
  assert.equal(est.conta.super_admin, false, 'a nuvem corrige o super_admin do arquivo');
  await assert.rejects(on.perfis.listar(), (e) => e.codigo === 'ASSINATURA_INATIVA');
});
