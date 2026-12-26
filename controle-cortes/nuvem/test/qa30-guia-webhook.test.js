'use strict';
// QA 30 — o guia COLOCAR-NO-AR.md (passo 4) mandava marcar no webhook do Asaas só "pagamento recebido/confirmado". O Asaas
// só avisa os eventos marcados: estorno, contestação, reembolso parcial e cobrança apagada nunca chegavam à nuvem e o
// "estorno bloqueia na hora" (decisão do dono) não funcionava em produção. Todo evento que a nuvem trata tem de estar no
// passo 4 do guia.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');
const guia = fs.readFileSync(path.join(RAIZ, 'COLOCAR-NO-AR.md'), 'utf8');
const codigo = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pagamento.js'), 'utf8');
const tratados = [...new Set(codigo.match(/PAYMENT_[A-Z_]+/g))].sort();

function passo4() {
  const ini = guia.indexOf('## Passo 4');
  assert.ok(ini >= 0, 'o guia tem o passo 4 (webhook)');
  const fim = guia.indexOf('\n## ', ini + 5);
  return guia.slice(ini, fim < 0 ? undefined : fim);
}

test('passo 4 do guia lista todos os eventos que a nuvem trata (estornos inclusive)', () => {
  const p4 = passo4();
  assert.ok(tratados.length >= 12, `eventos achados no código: ${tratados.join(', ')}`);
  const faltam = tratados.filter((ev) => !new RegExp('`' + ev + '`').test(p4));
  assert.deepEqual(faltam, [], 'eventos que a nuvem trata e o guia não manda marcar no webhook');
  assert.match(p4, /todos os eventos de Cobrança/);
});

test('cada evento listado no passo 4 é tratado de verdade pela nuvem', () => {
  const doGuia = [...new Set(passo4().match(/PAYMENT_[A-Z_]+/g))];
  for (const ev of doGuia) assert.ok(tratados.includes(ev), `${ev} está no guia mas a nuvem não o trata`);
});

test('cobrança Pix sem código apagada no Asaas: com o aviso PAYMENT_DELETED (agora marcado no guia), o próximo "Gerar" cria outra', async (t) => {
  const { subirNuvem } = require('./ajuda');
  const apagadas = new Set();
  let n = 0, pixFalha = 1;
  const ok = (x) => ({ ok: true, status: 200, json: async () => x });
  const fetch = async (url) => {
    n++;
    if (url.endsWith('/customers')) return ok({ id: `q30_cus_${n}` });
    if (url.endsWith('/payments')) return ok({ id: `q30_pay_${n}` });
    if (url.endsWith('/pixQrCode')) {
      const id = url.split('/').at(-2);
      if (apagadas.has(id)) return { ok: false, status: 404, json: async () => ({ errors: [{ description: 'Cobrança removida.' }] }) };
      if (pixFalha > 0) { pixFalha--; throw new Error('rede caiu'); }
      return ok({ payload: 'PIX-' + id, encodedImage: 'aW1n' });
    }
    return ok({});
  };
  const nv = await subirNuvem({ asaasApiKey: '$aact_x', asaasBaseUrl: 'https://sandbox.asaas.falso/v3', fetch });
  t.after(() => nv.fechar());
  const s = await nv.registrar();
  const gerar = () => nv.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'PIX', cpf_cnpj: '52998224725', nome: 'Fulano' } });
  assert.equal((await gerar()).status, 502);
  const orfa = nv.nuvem.ctx.db.prepare('SELECT id FROM cobrancas WHERE conta_id = ?').get(s.conta.id).id;
  apagadas.add(orfa); // o dono apagou a cobrança no painel do Asaas
  assert.equal((await gerar()).status, 502, 'sem o aviso, a nuvem ainda acha que ela existe');
  const w = await nv.chamar('POST', '/v1/webhooks/asaas', {
    corpo: { id: 'evt30_del', event: 'PAYMENT_DELETED', payment: { id: orfa } }, headers: { 'asaas-access-token': 'token-webhook-teste' },
  });
  assert.equal(w.status, 200);
  const r = await gerar();
  assert.equal(r.status, 200);
  assert.notEqual(r.dados.cobranca_id, orfa);
  assert.equal(r.dados.pix_copia_cola, 'PIX-' + r.dados.cobranca_id);
});
