'use strict';
// QA 29 — conferência da QA 28 e cobrança sem o código Pix:
// 1) o Asaas cria a cobrança mas o pedido do código Pix falha: a cobrança é guardada e o próximo "Gerar" (mesma forma
//    e mesmo CPF/CNPJ) reaproveita ESSA cobrança e só busca o código de novo. Antes ela ficava perdida no Asaas e cada
//    tentativa criava outra (o cliente podia acabar com vários Pix em aberto);
// 2) CPF/CNPJ digitado com pontos, traço, barra ou espaços = o mesmo CPF/CNPJ (a mesma cobrança);
// 3) banco antigo, sem `cobrancas.cpf_cnpj`: a coluna é criada, a cobrança antiga não é reaproveitada, as novas são.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { subirNuvem } = require('./ajuda');

const CPF = '52998224725', CPF2 = '11144477735', CNPJ = '11222333000181';

function asaasFalso(op) {
  const chamadas = [];
  const fetch = async (url, o) => {
    chamadas.push({ url, metodo: o.method });
    const ok = (x) => ({ ok: true, status: 200, json: async () => x });
    if (url.endsWith('/customers')) return ok({ id: `q29_cus_${chamadas.length}` });
    if (url.endsWith('/payments')) return ok({ id: `q29_pay_${chamadas.length}` });
    if (url.endsWith('/pixQrCode')) {
      if (op.pixFalha > 0) { op.pixFalha--; throw new Error('rede caiu'); }
      if (op.pixVazio > 0) { op.pixVazio--; return ok({}); }
      return ok({ payload: 'PIX-' + url.split('/').at(-2), encodedImage: 'aW1n' });
    }
    return ok({ identificationField: '123' });
  };
  return { chamadas, fetch };
}

async function cenario(t, extra = {}) {
  const op = { pixFalha: 0, pixVazio: 0 };
  const a = asaasFalso(op);
  const n = await subirNuvem({ asaasApiKey: '$aact_x', asaasBaseUrl: 'https://sandbox.asaas.falso/v3', fetch: a.fetch, ...extra });
  t.after(() => n.fechar());
  const gerar = (tok, forma = 'PIX', cpf = CPF) => n.chamar('POST', '/v1/pagamento', { token: tok, corpo: { forma, cpf_cnpj: cpf, nome: 'Fulano' } });
  const criadas = () => a.chamadas.filter((c) => c.url.endsWith('/payments')).length;
  const pedidosPix = () => a.chamadas.filter((c) => c.url.endsWith('/pixQrCode')).length;
  return { n, op, gerar, criadas, pedidosPix };
}

test('código Pix falhou: a cobrança fica guardada e o próximo "Gerar" reaproveita ela (só busca o código)', async (t) => {
  const { n, op, gerar, criadas, pedidosPix } = await cenario(t);
  const s = await n.registrar();
  op.pixFalha = 1;
  const r1 = await gerar(s.access_token);
  assert.equal(r1.status, 502);
  assert.equal(r1.dados.codigo, 'ERRO_PAGAMENTO');
  assert.equal(criadas(), 1);
  const guardada = n.nuvem.ctx.db.prepare('SELECT id, cpf_cnpj FROM cobrancas WHERE conta_id = ?').all(s.conta.id);
  assert.equal(guardada.length, 1, 'antes: a cobrança criada no Asaas não ficava guardada');
  assert.equal(guardada[0].cpf_cnpj, CPF);
  // a tela não mostra uma cobrança sem código: mostra o formulário
  assert.equal((await n.chamar('GET', '/v1/pagamento', { token: s.access_token })).dados.cobranca_atual, null);

  // o código falha de novo (resposta sem o código): continua a MESMA cobrança, nada novo no Asaas
  op.pixVazio = 1;
  const r2 = await gerar(s.access_token, 'PIX', '529.982.247-25');
  assert.equal(r2.status, 502);
  assert.equal(criadas(), 1, 'antes: cada tentativa criava outra cobrança no Asaas');

  const r3 = await gerar(s.access_token, 'PIX', '529.982.247-25');
  assert.equal(r3.status, 200);
  assert.equal(r3.dados.cobranca_id, guardada[0].id);
  assert.equal(r3.dados.pix_copia_cola, 'PIX-' + guardada[0].id);
  assert.equal(r3.dados.pix_qrcode_base64, 'aW1n');
  assert.equal(criadas(), 1);
  // agora completa: a tela mostra, e clicar de novo não pede o código outra vez
  assert.equal((await n.chamar('GET', '/v1/pagamento', { token: s.access_token })).dados.cobranca_atual.pix_copia_cola, 'PIX-' + guardada[0].id);
  const antes = pedidosPix();
  assert.equal((await gerar(s.access_token)).dados.cobranca_id, guardada[0].id);
  assert.equal(pedidosPix(), antes);

  // outro CPF não pega a cobrança guardada (mesma regra do reaproveitamento)
  const r4 = await gerar(s.access_token, 'PIX', CPF2);
  assert.notEqual(r4.dados.cobranca_id, guardada[0].id);
  assert.equal(criadas(), 2);

  // e paga pelo webhook normalmente
  const w = await n.chamar('POST', '/v1/webhooks/asaas', {
    corpo: { id: 'evt29_1', event: 'PAYMENT_RECEIVED', payment: { id: guardada[0].id, value: 89.9 } }, headers: { 'asaas-access-token': 'token-webhook-teste' },
  });
  assert.equal(w.status, 200);
  assert.ok(n.nuvem.ctx.db.prepare('SELECT pago_ate FROM contas WHERE id = ?').get(s.conta.id).pago_ate);
});

test('cliques juntos com o código Pix falhando: uma cobrança só no Asaas', async (t) => {
  const { n, op, gerar, criadas } = await cenario(t);
  const s = await n.registrar();
  op.pixFalha = 2;
  const rs = await Promise.all(Array.from({ length: 4 }, () => gerar(s.access_token)));
  assert.deepEqual(rs.map((r) => r.status), [502, 502, 200, 200]);
  assert.equal(new Set(rs.slice(2).map((r) => r.dados.cobranca_id)).size, 1);
  assert.equal(criadas(), 1);
  assert.equal(n.nuvem.ctx.cobrancasEmAndamento.size, 0);
});

test('CPF/CNPJ com pontos, traço, barra ou espaços = a mesma cobrança', async (t) => {
  const { n, gerar, criadas } = await cenario(t);
  const s = await n.registrar();
  const pix = (await gerar(s.access_token, 'PIX', CPF)).dados.cobranca_id;
  for (const v of ['529.982.247-25', ' 529 982 247 25 ', '529982247-25', 'CPF: 529.982.247/25']) {
    assert.equal((await gerar(s.access_token, 'PIX', v)).dados.cobranca_id, pix, v);
  }
  const bol = (await gerar(s.access_token, 'BOLETO', '11.222.333/0001-81')).dados.cobranca_id;
  for (const v of [CNPJ, '11 222 333 0001 81', 'CNPJ 11.222.333/0001-81']) {
    assert.equal((await gerar(s.access_token, 'BOLETO', v)).dados.cobranca_id, bol, v);
  }
  assert.deepEqual(n.nuvem.ctx.db.prepare('SELECT cpf_cnpj FROM cobrancas ORDER BY cpf_cnpj').all().map((x) => x.cpf_cnpj), [CNPJ, CPF]);
  assert.equal(criadas(), 2);
});

test('banco antigo sem cobrancas.cpf_cnpj: migra; a cobrança antiga não é reaproveitada, as novas são', async (t) => {
  const op = { pixFalha: 0, pixVazio: 0 };
  const a = asaasFalso(op);
  const opc = (extra = {}) => ({ asaasApiKey: '$aact_x', asaasBaseUrl: 'https://sandbox.asaas.falso/v3', fetch: a.fetch, ...extra });
  let n = await subirNuvem(opc());
  const pasta = n.dataDir;
  const s = await n.registrar();
  const gerar = (cpf) => n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: cpf, nome: 'Fulano' } });
  const velha = (await gerar(CPF)).dados.cobranca_id;
  await n.nuvem.fechar(); // sem apagar a pasta
  const db = new DatabaseSync(path.join(pasta, 'nuvem.db'));
  db.exec('ALTER TABLE cobrancas DROP COLUMN cpf_cnpj');
  db.close();
  for (let vez = 0; vez < 2; vez++) {
    if (vez) await n.nuvem.fechar();
    n = await subirNuvem(opc({ dataDir: pasta }));
    t.after(((m) => () => m.fechar())(n)); // fecha e apaga só a pasta vazia que ela criou (a do banco é `pasta`)
    assert.ok(n.nuvem.ctx.db.prepare("SELECT name FROM pragma_table_info('cobrancas')").all().some((c) => c.name === 'cpf_cnpj'));
    if (vez === 0) {
      assert.equal((await n.chamar('GET', '/v1/pagamento', { token: s.access_token })).dados.cobranca_atual.cobranca_id, velha);
      const nova = (await gerar('529.982.247-25')).dados.cobranca_id;
      assert.notEqual(nova, velha, 'a antiga (sem o CPF/CNPJ dela) não é reaproveitada');
      assert.equal((await gerar(CPF)).dados.cobranca_id, nova);
    } else {
      assert.equal(n.nuvem.ctx.db.prepare('SELECT COUNT(*) AS q FROM cobrancas').get().q, 2);
    }
  }
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
});
