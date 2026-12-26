'use strict';
// Regras de data pedidas pelo dono do produto: entrada de no máximo 12 meses atrás (e não depois de hoje); baixa sempre
// no dia do clique; data de saída não se edita. Antes, um ano digitado errado na baixa fazia a retenção apagar o corte
// na hora, em todos os computadores e no backup.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { hojeLocal, somarMeses } = require('../lib/corte');
const { emitirLicenca } = require('../../nuvem/lib/licenca');
const { pastaTemp, cofreFalso } = require('./ajuda');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' });

function montar(responder = () => undefined) {
  const contaId = crypto.randomUUID();
  const deviceId = crypto.randomUUID();
  const perfil = { id: crypto.randomUUID(), nome: 'Ana' };
  const licenca = () => emitirLicenca({ conta_id: contaId, perfil_id: null, device_id: deviceId, status: 'ativa',
    valido_ate: new Date(Date.now() + 30 * 86400_000).toISOString(), emitido_em: new Date().toISOString() }, privateKey);
  const conta = { id: contaId, nome: 'Empresa', usuario: 'empresa', status: 'ativa', pago_ate: '2999-01-01', super_admin: false };
  const sessao = () => ({ access_token: 'a', refresh_token: 'r'.repeat(64), conta, perfis: [perfil], licenca: licenca() });
  let rev = 0;
  const padrao = (metodo, rota, corpo) => {
    if (['/v1/entrar', '/v1/registrar', '/v1/renovar'].includes(rota)) return sessao();
    if (rota === '/v1/eu') return { conta, perfis: [perfil], licenca: licenca() };
    if (rota.startsWith('/v1/sync') && metodo === 'GET') return { cortes: [], rev_atual: rev, reset: false, mais: false };
    if (rota === '/v1/sync') return { aplicadas: corpo.mudancas.map((c) => ({ id: c.id, rev: ++rev })), rejeitadas: [], rev_atual: rev };
    if (rota === '/v1/perfis' && metodo === 'GET') return [perfil];
    return { ok: true };
  };
  const fetch = async (url, op) => {
    const u = new URL(url);
    const corpo = op.body ? JSON.parse(op.body) : undefined;
    let r = responder(op.method, u.pathname + u.search, corpo);
    if (r === undefined) r = padrao(op.method, u.pathname + u.search, corpo);
    return new Response(JSON.stringify(r), { status: 200 });
  };
  const nucleo = criarNucleo({
    pastaDados: pastaTemp(), pastaDocumentos: pastaTemp('cc-docs-'), cofre: cofreFalso, api: criarApi({ baseUrl: 'http://nuvem.teste', fetch }),
    chavePublicaPem: pub, deviceId, intervaloSyncMs: 3600_000, esperaBackupMs: 5, intervaloPagamentoMs: 3600_000, dialogos: {},
  });
  return { nucleo, perfil, contaId };
}

async function abrir(m) {
  await m.nucleo.entrar({ usuario: 'empresa', senha: 'segredo123' });
  await m.nucleo.perfis.escolher(m.perfil.id);
}


const base = { cliente: 'Loja', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100 };

test('entrada: no máximo 12 meses atrás e não depois de hoje', async (t) => {
  const m = montar(); t.after(() => m.nucleo.encerrar()); await abrir(m);
  const n = m.nucleo, hoje = hojeLocal(), limite = somarMeses(hoje, -12);
  assert.equal((await n.cortes.criar({ ...base, data_entrada: limite })).data_entrada, limite);
  assert.equal((await n.cortes.criar({ ...base, data_entrada: hoje })).data_entrada, hoje);
  const antes = new Date(Date.parse(limite + 'T12:00:00Z') - 86400_000).toISOString().slice(0, 10);
  await assert.rejects(n.cortes.criar({ ...base, data_entrada: antes }), { codigo: 'DADOS_INVALIDOS', message: /12 meses/ });
  await assert.rejects(n.cortes.criar({ ...base, data_entrada: '2016-12-25' }), { codigo: 'DADOS_INVALIDOS' });
  const amanha = new Date(Date.parse(hoje + 'T12:00:00Z') + 86400_000).toISOString().slice(0, 10);
  await assert.rejects(n.cortes.criar({ ...base, data_entrada: amanha }), { codigo: 'DADOS_INVALIDOS', message: /depois de hoje/ });
  // Data inválida continua com a mensagem de sempre.
  await assert.rejects(n.cortes.criar({ ...base, data_entrada: 'xx' }), { codigo: 'DADOS_INVALIDOS' });
});

test('editar: mudar a entrada para mais de 12 meses é recusado; corte antigo pode ser editado sem mexer na data', async (t) => {
  const m = montar(); t.after(() => m.nucleo.encerrar()); await abrir(m);
  const n = m.nucleo, hoje = hojeLocal();
  const c = await n.cortes.criar({ ...base, data_entrada: hoje });
  await assert.rejects(n.cortes.editar(c.id, { data_entrada: somarMeses(hoje, -13) }), { codigo: 'DADOS_INVALIDOS' });
  // Corte que já estava no estoque há mais de 12 meses (veio de antes da regra / de outro computador).
  const conta = n._ativo().conta;
  const velho = conta.criar({ ...base, referencia: 'VELHO', data_entrada: somarMeses(hoje, -15) }, 'Ana');
  const e1 = await n.cortes.editar(velho.id, { referencia: 'VELHO-2', data_entrada: velho.data_entrada });
  assert.equal(e1.referencia, 'VELHO-2');
  assert.equal(e1.data_entrada, velho.data_entrada);
});

test('baixa: sempre hoje, qualquer data pedida é ignorada; data de saída não se edita', async (t) => {
  const m = montar(); t.after(() => m.nucleo.encerrar()); await abrir(m);
  const n = m.nucleo, hoje = hojeLocal();
  const c = await n.cortes.criar({ ...base, data_entrada: somarMeses(hoje, -2) });
  const b = await n.cortes.darBaixa(c.id, '2016-01-01');
  assert.equal(b.data_saida, hoje);
  const e = await n.cortes.editar(c.id, { data_saida: '2016-01-01', observacao: 'ok' });
  assert.equal(e.data_saida, hoje, 'a saída não muda pela edição');
  assert.equal(e.observacao, 'ok');
  const lista = await n.cortes.pesquisar({});
  assert.ok(lista.some((x) => x.id === c.id), 'o corte não sumiu pela retenção');
});
