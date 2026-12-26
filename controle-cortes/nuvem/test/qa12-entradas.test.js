'use strict';
// Rodada 12: auditoria de entradas. Valores de todo tipo (null, listas, NaN, textos enormes, unicode, "__proto__",
// datas impossíveis, horários com fuso) em todas as rotas: sempre 4xx com mensagem clara, nunca 500, e nada
// estragado gravado. Também: respostas estranhas do Asaas e horário cujo fuso tira o ano de 0000–9999.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');
const { isoValido } = require('../lib/util');

const VALORES = [null, true, false, 0, -0, 1, -1, 1.5, 1e308, 2 ** 53, -(2 ** 53), 1e15, 10_000_001,
  '', ' ', '10', '1e3', '0x10', ' 10 ', 'abc', 'a'.repeat(5000), '\u202Eabc', 'a\u200bb', '😀'.repeat(50), '\uD800', '\uDC00x',
  '__proto__', 'constructor', '2026-02-30', '9999-12-31', '0000-01-01', '+002026-01-01', '2026-13-01',
  '2026-01-01T10:00:00+05:00', '2026-01-01T00:00Z', '0000-01-01T00:00+23:59', '9999-12-31T23:59-23:59',
  [], [1], {}, { a: 1 }, JSON.parse('{"__proto__":{"x":1}}'), [null], '\u0000', 'x\u0000y'];
const CAMPOS = ['id', 'cliente', 'referencia', 'total_pecas', 'valor_peca_centavos', 'data_entrada', 'data_saida', 'observacao',
  'entrada_por', 'saida_por', 'alterado_por', 'criado_em', 'alterado_em', 'excluido', 'rev', 'base'];

function aleatorio(semente) {
  let s = semente;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  return { rnd, pick: (a) => a[Math.floor(rnd() * a.length)] };
}

test('isoValido: fuso que leva o ano para fora de 0000–9999 é inválido', () => {
  assert.equal(isoValido('0000-01-01T00:00+23:59'), false);
  assert.equal(isoValido('9999-12-31T23:59-23:59'), false);
  for (const s of ['0000-01-01T00:00:00Z', '9999-12-31T23:59:59.999Z', '2026-01-01T10:00:00+05:00']) assert.equal(isoValido(s), true, s);
});

test('sincronização: horário que vira ano -1 é recusado (antes gravado e recusado quando voltava do computador)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const c = novoCorte({ alterado_em: '0000-01-01T00:00+23:59' });
  const r = await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [c] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados.rejeitadas.map((x) => x.id), [c.id]);
  // criado_em assim: vale o horário de alteração (como qualquer criado_em inválido).
  const c2 = novoCorte({ criado_em: '0000-01-01T00:00+23:59' });
  await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [c2] } });
  const b = await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
  assert.deepEqual(b.dados.cortes.map((x) => [x.id, x.criado_em]), [[c2.id, new Date(c2.alterado_em).toISOString()]]);
});

test('Asaas respondendo algo estranho (página HTML, "null", lista, sem id): 502 com mensagem, nunca 500', async () => {
  for (const [corpo, status] of [['{}', 200], ['null', 200], ['<html>', 200], ['[]', 200], ['{"id":5}', 200], ['null', 400], ['{"errors":[null]}', 400]]) {
    const n = await subirNuvem({ asaasApiKey: 'chave', fetch: async () => new Response(corpo, { status }) });
    const erroOriginal = console.error;
    let erros = 0;
    console.error = () => { erros++; };
    try {
      const s = await n.registrar();
      const r = await n.chamar('POST', '/v1/pagamento', { token: s.access_token, corpo: { forma: 'BOLETO', cpf_cnpj: '52998224725', nome: 'Fulano' } });
      assert.equal(r.status, 502, `${corpo} ${status}: ${JSON.stringify(r.dados)}`);
      assert.equal(r.dados.codigo, 'ERRO_PAGAMENTO');
      assert.equal(erros, 0);
    } finally {
      console.error = erroOriginal;
      await n.fechar();
    }
  }
});

test('fuzz: valores de todo tipo em todas as rotas nunca dão 500 e não gravam corte estragado', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const erroOriginal = console.error, avisoOriginal = console.warn, logOriginal = console.log;
  const erros = [];
  console.error = (...a) => erros.push(a.map(String).join(' '));
  console.warn = () => {}; console.log = () => {};
  t.after(() => { console.error = erroOriginal; console.warn = avisoOriginal; console.log = logOriginal; });
  const { rnd, pick } = aleatorio(12);
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const adm = await n.entrarAdmin();
  const tok = s.access_token;
  const perfil = (await n.criarPerfil(s, 'Ana')).dados;
  const ruins = [];
  const conferir = (r, desc) => { if (r.status >= 500) ruins.push(`${r.status} ${desc}`); };
  const rotas = [['POST', '/v1/registrar'], ['POST', '/v1/entrar'], ['POST', '/v1/renovar'], ['POST', '/v1/sair'], ['PUT', '/v1/conta', tok],
    ['POST', '/v1/conta/senha', tok], ['POST', '/v1/perfis', tok], ['PUT', '/v1/perfis/' + perfil.id, tok], ['POST', '/v1/sync', tok],
    ['POST', '/v1/pagamento', tok], ['POST', '/v1/webhooks/asaas', null, { 'asaas-access-token': 'token-webhook-teste' }],
    ['PUT', '/v1/admin/clientes/' + s.conta.id, adm.access_token]];
  // Corpo inteiro de cada tipo.
  for (const v of VALORES) {
    const bruto = JSON.stringify(v);
    for (const [m, r, token, headers] of rotas) conferir(await n.chamar(m, r, { token, headers, bruto }), `${m} ${r} ${bruto.slice(0, 40)}`);
  }
  // Campos aleatórios.
  const chaves = ['nome', 'usuario', 'senha', 'device_id', 'device_nome', 'refresh_token', 'atual', 'nova', 'forma', 'cpf_cnpj',
    'acao', 'pago_ate', 'observacao', 'event', 'payment', 'id', 'mudancas'];
  for (let i = 0; i < 600; i++) {
    const [m, r, token, headers] = pick(rotas);
    const corpo = {};
    for (let k = Math.floor(rnd() * 6); k > 0; k--) corpo[pick(chaves)] = pick(VALORES);
    if (r.startsWith('/v1/admin')) { corpo.senha = 'senha-admin'; corpo.acao = pick(['definir_vencimento', 'observacao', corpo.acao]); }
    if (r.includes('webhooks')) corpo.payment = { id: pick(VALORES), value: pick(VALORES), externalReference: pick([s.conta.id, ...VALORES]) };
    if (r === '/v1/sync') {
      corpo.mudancas = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => {
        const c = novoCorte();
        for (let k = 1 + Math.floor(rnd() * 4); k > 0; k--) c[pick(CAMPOS)] = pick(VALORES);
        if (rnd() < 0.3) { c.base = novoCorte(); c.base[pick(CAMPOS)] = pick(VALORES); }
        return c;
      });
    }
    conferir(await n.chamar(m, r, { token, headers, corpo }), `${m} ${r} ${JSON.stringify(corpo).slice(0, 300)}`);
  }
  for (const q of ['desde=', 'desde=-1', 'desde=1e3', 'desde=0x10', 'desde=%00', 'desde=1&desde=2', 'desde=' + '9'.repeat(16)]) {
    conferir(await n.chamar('GET', '/v1/sync?' + q, { token: tok }), q);
  }
  assert.deepEqual(ruins, []);
  assert.deepEqual(erros, []);
  // O que ficou gravado está no formato que a própria nuvem aceita de volta.
  await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: '2999-01-01' });
  const b = await n.chamar('GET', '/v1/sync?desde=0', { token: tok });
  assert.equal(b.status, 200, JSON.stringify(b.dados));
  assert.ok(b.dados.cortes.length > 5, String(b.dados.cortes.length));
  for (const c of b.dados.cortes) {
    assert.ok(isoValido(c.alterado_em) && isoValido(c.criado_em), JSON.stringify(c));
    if (c.excluido) continue;
    assert.match(c.data_entrada, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(Number.isSafeInteger(c.total_pecas) && Number.isSafeInteger(c.valor_peca_centavos));
    assert.ok(typeof c.cliente === 'string' && c.cliente && typeof c.referencia === 'string' && c.referencia);
  }
});

test('nome de conta e de perfil só com caracteres invisíveis é recusado', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const r = await n.chamar('POST', '/v1/registrar', { corpo: { nome: '\u200b\u200c', usuario: 'invisivel1', senha: 'segredo123', device_id: n.novoDevice(), device_nome: 'PC' } });
  assert.equal(r.status, 400);
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const p = await n.chamar('POST', '/v1/perfis', { token: s.access_token, corpo: { nome: '\u200e\ufeff' } });
  assert.equal(p.status, 400);
});
