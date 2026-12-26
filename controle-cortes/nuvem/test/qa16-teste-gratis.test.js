'use strict';
// QA16 — teste grátis dado pelo admin (aba Clientes): 24/48/72 h com precisão de hora no relógio da nuvem,
// licença offline que acaba no fim do teste, mensagem própria quando acaba, e nada mais muda (mesmo bloqueio,
// pagamento pela regra de sempre, limite de 3 em uso). Relógio da nuvem FIXO e controlado pelo teste.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');
const { verificarLicenca } = require('../lib/licenca');
const { hojeBrasil, fimDoDiaBrasil, somarDias } = require('../lib/util');
// QA 27 (decisão do dono): cada mensalidade/"+1 mês" = 30 dias exatos.
const mensal = (data, n) => somarDias(data, 30 * n);

const HORA = 3600_000;
const MIN = 60_000;
const MSG = 'Seu teste grátis acabou. Agora assine para continuar usando.';
// Sábado, 26/12/2026 12:00 em Brasília.
const T0 = Date.parse('2026-12-26T15:00:00.000Z');

async function montar(t, extra = {}) {
  const relogio = { t: T0 };
  const n = await subirNuvem({ agora: () => new Date(relogio.t), ...extra });
  t.after(() => n.fechar());
  const adm = await n.entrarAdmin();
  const dar = (contaId, horas, corpo = {}) => n.acaoAdmin(contaId, { acao: 'teste_gratis', horas, ...corpo }, adm);
  const lic = (token) => verificarLicenca(token, n.nuvem.ctx.chaves.chavePublicaPem);
  return { n, relogio, adm, dar, lic };
}
const eu = (n, s) => n.chamar('GET', '/v1/eu', { token: s.access_token });
const usar = (n, s) => n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });

test('24, 48 e 72 horas: cada opção dá exatamente essa janela (1 min antes funciona, 1 min depois trava)', async (t) => {
  const { n, relogio, dar, lic } = await montar(t);
  for (const horas of [24, 48, 72]) {
    relogio.t = T0;
    const s = await n.registrar();
    assert.equal((await usar(n, s)).status, 402, 'conta nova (pendente) não usa');
    const r = await dar(s.conta.id, horas);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const fim = T0 + horas * HORA;
    assert.equal(r.dados.teste_ate, new Date(fim).toISOString(), `${horas} h a partir do relógio da nuvem`);
    assert.equal(r.dados.em_teste, true);
    assert.equal(r.dados.licenca_ativa, true);
    assert.equal(r.dados.status, 'pendente', 'o teste não mexe no status nem no pago_ate');
    assert.equal(r.dados.pago_ate, null);

    let e = await eu(n, s);
    assert.equal(e.dados.conta.licenca_ativa, true);
    assert.equal(e.dados.conta.em_teste, true);
    assert.equal(e.dados.conta.teste_ate, new Date(fim).toISOString());
    let p = lic(e.dados.licenca);
    assert.equal(p.valido_ate, new Date(fim).toISOString(), 'a licença offline acaba no fim do teste (com hora)');
    assert.equal(p.teste, true);
    assert.equal((await usar(n, s)).status, 200);

    relogio.t = fim - MIN;
    assert.equal((await usar(n, s)).status, 200, `${horas} h: 1 min antes do fim ainda funciona`);
    assert.equal((await n.criarPerfil(s, 'P' + horas)).status, 200);

    relogio.t = fim + MIN;
    const r402 = await usar(n, s);
    assert.equal(r402.status, 402, `${horas} h: 1 min depois do fim trava`);
    assert.equal(r402.dados.codigo, 'ASSINATURA_INATIVA', 'mesmo código (mesmo bloqueio) da assinatura vencida');
    assert.equal(r402.dados.erro, MSG);
    assert.equal((await n.criarPerfil(s, 'Q' + horas)).status, 402);
    e = await eu(n, s);
    assert.equal(e.dados.conta.licenca_ativa, false);
    assert.equal(e.dados.conta.em_teste, false);
    assert.equal(e.dados.conta.teste_acabou, true);
    p = lic(e.dados.licenca);
    assert.equal(p.valido_ate, new Date(relogio.t).toISOString(), 'licença nova já vem vencida');
    assert.equal(p.teste, true, 'assinada como "teste acabou" (mensagem também sem internet)');
    const pg = await n.chamar('GET', '/v1/pagamento', { token: s.access_token });
    assert.equal(pg.dados.teste_acabou, true);
    assert.equal(pg.dados.licenca_ativa, false);

    relogio.t = fim; // no instante exato do fim já não vale
    assert.equal((await usar(n, s)).status, 402);
  }
});

test('só o super admin, com a senha dele: cliente e senha errada são recusados (nada muda)', async (t) => {
  const { n, adm } = await montar(t);
  const s = await n.registrar();
  const outro = await n.registrar();
  // cliente tentando dar teste para si mesmo ou para outra conta
  for (const alvo of [s.conta.id, outro.conta.id]) {
    const r = await n.chamar('PUT', '/v1/admin/clientes/' + alvo, { token: s.access_token, corpo: { acao: 'teste_gratis', horas: 72, senha: 'segredo123' } });
    assert.equal(r.status, 403);
    assert.equal(r.dados.codigo, 'PROIBIDO');
  }
  // admin com senha errada / sem senha
  for (const senha of ['errada', '', undefined]) {
    const r = await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: adm.access_token, corpo: { acao: 'teste_gratis', horas: 24, senha } });
    assert.equal(r.status, 400);
    assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
  }
  // sem login
  assert.equal((await n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { corpo: { acao: 'teste_gratis', horas: 24, senha: 'senha-admin' } })).status, 401);
  const e = await eu(n, s);
  assert.equal(e.dados.conta.teste_ate, null);
  assert.equal(e.dados.conta.licenca_ativa, false);
  assert.equal((await usar(n, s)).status, 402);
});

test('opção inválida e conta bloqueada são recusadas; bloquear durante o teste trava na hora', async (t) => {
  const { n, relogio, dar } = await montar(t);
  const s = await n.registrar();
  for (const horas of [0, 1, 12, 23, 25, 36, 96, 168, -24, 24.5, '24', '72', null, [24], { h: 24 }, undefined]) {
    const r = await dar(s.conta.id, horas);
    assert.equal(r.status, 400, 'horas=' + JSON.stringify(horas));
    assert.equal(r.dados.codigo, 'DADOS_INVALIDOS');
    assert.match(r.dados.erro, /24, 48 ou 72/);
  }
  assert.equal((await eu(n, s)).dados.conta.teste_ate, null, 'nada gravado');

  // conta bloqueada: recusa com mensagem clara
  assert.equal((await n.acaoAdmin(s.conta.id, { acao: 'bloquear' })).status, 200);
  const r = await dar(s.conta.id, 72);
  assert.equal(r.status, 409);
  assert.equal(r.dados.codigo, 'CONTA_BLOQUEADA');
  assert.match(r.dados.erro, /bloqueada.*Desbloqueie/);
  assert.equal((await eu(n, s)).dados.conta.teste_ate, null);
  assert.equal((await usar(n, s)).status, 402);

  // desbloqueada (nunca pagou → pendente): o teste pode ser dado
  assert.equal((await n.acaoAdmin(s.conta.id, { acao: 'desbloquear' })).status, 200);
  assert.equal((await dar(s.conta.id, 48)).status, 200);
  assert.equal((await usar(n, s)).status, 200);
  // bloquear durante o teste: trava na hora, com a mensagem normal (não é "teste acabou")
  assert.equal((await n.acaoAdmin(s.conta.id, { acao: 'bloquear' })).status, 200);
  const b = await usar(n, s);
  assert.equal(b.status, 402);
  assert.notEqual(b.dados.erro, MSG);
  let e = await eu(n, s);
  assert.equal(e.dados.conta.licenca_ativa, false);
  assert.equal(e.dados.conta.teste_acabou, false);
  assert.equal(e.dados.conta.em_teste, false);
  // desbloquear antes do fim: o teste volta a valer até o mesmo horário
  relogio.t = T0 + 10 * HORA;
  assert.equal((await n.acaoAdmin(s.conta.id, { acao: 'desbloquear' })).status, 200);
  e = await eu(n, s);
  assert.equal(e.dados.conta.em_teste, true);
  assert.equal(e.dados.conta.teste_ate, new Date(T0 + 48 * HORA).toISOString());
});

test('depois do teste: mensagem própria, mesmo bloqueio; paga e continua com todos os dados', async (t) => {
  const { n, relogio, dar, lic } = await montar(t);
  const s = await n.registrar();
  assert.equal((await dar(s.conta.id, 24)).status, 200);
  const perfil = (await n.criarPerfil(s, 'Moacir')).dados;
  const corte = novoCorte({ referencia: 'TESTE-1', data_entrada: '2026-12-26' });
  const env = await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [corte] } });
  assert.equal(env.status, 200);

  relogio.t = T0 + 25 * HORA;
  for (const [m, rota, corpo] of [['GET', '/v1/sync?desde=0'], ['POST', '/v1/sync', { mudancas: [] }], ['POST', '/v1/perfis', { nome: 'Kátia' }],
    ['PUT', '/v1/perfis/' + perfil.id, { nome: 'Outro' }], ['DELETE', '/v1/perfis/' + perfil.id]]) {
    const r = await n.chamar(m, rota, { token: s.access_token, corpo });
    assert.equal(r.status, 402, `${m} ${rota}`);
    assert.equal(r.dados.codigo, 'ASSINATURA_INATIVA');
    assert.equal(r.dados.erro, MSG);
  }
  // o que continua liberado para quem precisa pagar (igual à assinatura vencida)
  assert.equal((await n.chamar('GET', '/v1/perfis', { token: s.access_token })).status, 200);
  assert.equal((await n.chamar('GET', '/v1/pagamento', { token: s.access_token })).status, 200);

  // paga (modo teste: mesmo caminho do webhook)
  const pg = await n.chamar('POST', '/v1/pagamento/simular', { token: s.access_token });
  assert.equal(pg.status, 200, JSON.stringify(pg.dados));
  const hoje = hojeBrasil(new Date(relogio.t));
  assert.equal(pg.dados.pago_ate, mensal(hoje, 1));
  const e = await eu(n, s);
  assert.equal(e.dados.conta.licenca_ativa, true);
  assert.equal(e.dados.conta.teste_acabou, false);
  assert.equal(e.dados.conta.em_teste, false);
  assert.equal(e.dados.conta.status, 'ativa');
  const p = lic(e.dados.licenca);
  assert.equal(p.valido_ate, fimDoDiaBrasil(mensal(hoje, 1)).toISOString());
  assert.equal(p.teste, undefined, 'licença paga não é do teste');
  const baixa = await usar(n, s);
  assert.equal(baixa.status, 200);
  assert.deepEqual(baixa.dados.cortes.map((c) => c.referencia), ['TESTE-1'], 'os dados do teste continuam');
  assert.deepEqual((await n.chamar('GET', '/v1/perfis', { token: s.access_token })).dados.map((x) => x.nome), ['Moacir']);

  // muito depois, quando o mês pago vence, a mensagem é a normal (pagou depois do teste)
  relogio.t = fimDoDiaBrasil(mensal(hoje, 1)).getTime() + HORA;
  const v = await usar(n, s);
  assert.equal(v.status, 402);
  assert.notEqual(v.dados.erro, MSG);
  assert.equal((await eu(n, s)).dados.conta.teste_acabou, false);
});

test('pagar durante o teste não soma as horas do teste; conta já paga recebe o teste sem mudar nada', async (t) => {
  const { n, relogio, dar, lic } = await montar(t);
  // paga logo no início de um teste de 72 h
  const a = await n.registrar();
  assert.equal((await dar(a.conta.id, 72)).status, 200);
  let pg = await n.chamar('POST', '/v1/pagamento/simular', { token: a.access_token });
  assert.equal(pg.dados.pago_ate, '2027-01-25', '30 dias contados de hoje (26/12), não do fim do teste (29/12)');
  let e = await eu(n, a);
  assert.equal(e.dados.conta.em_teste, false, 'o acesso agora vem do pagamento');
  assert.equal(lic(e.dados.licenca).valido_ate, fimDoDiaBrasil('2027-01-25').toISOString());

  // paga quase no fim de um teste de 72 h (dia 29/12): 30 dias a partir de 29/12
  const b = await n.registrar();
  assert.equal((await dar(b.conta.id, 72)).status, 200);
  relogio.t = T0 + 70 * HORA; // 29/12 10:00 de Brasília
  pg = await n.chamar('POST', '/v1/pagamento/simular', { token: b.access_token });
  assert.equal(pg.dados.pago_ate, '2027-01-28');

  // conta já paga (até 25/01) recebe 24 h de teste: nada muda
  relogio.t = T0;
  const c = await n.registrar();
  await n.liberar(c.conta.id);
  const antes = await eu(n, c);
  const r = await dar(c.conta.id, 24);
  assert.equal(r.status, 200);
  assert.equal(r.dados.em_teste, false);
  assert.equal(r.dados.pago_ate, antes.dados.conta.pago_ate);
  e = await eu(n, c);
  assert.equal(lic(e.dados.licenca).valido_ate, fimDoDiaBrasil(antes.dados.conta.pago_ate).toISOString());
  assert.equal(lic(e.dados.licenca).teste, undefined);
  relogio.t = T0 + 25 * HORA; // depois do teste: continua pago
  assert.equal((await usar(n, c)).status, 200);
  assert.equal((await eu(n, c)).dados.conta.teste_acabou, false);
});

test('segundo teste substitui o primeiro (não soma, não fica com o maior)', async (t) => {
  const { n, relogio, dar, lic } = await montar(t);
  const s = await n.registrar();
  assert.equal((await dar(s.conta.id, 72)).status, 200);
  relogio.t = T0 + 10 * HORA;
  let r = await dar(s.conta.id, 24);
  assert.equal(r.dados.teste_ate, new Date(T0 + 34 * HORA).toISOString(), 'agora + 24 h, menor que o anterior (T0 + 72 h)');
  assert.equal(lic((await eu(n, s)).dados.licenca).valido_ate, new Date(T0 + 34 * HORA).toISOString());
  relogio.t = T0 + 34 * HORA + MIN;
  assert.equal((await usar(n, s)).status, 402, 'o primeiro teste (72 h) não vale mais');
  // depois de acabar, o admin pode dar outro
  r = await dar(s.conta.id, 48);
  assert.equal(r.dados.teste_ate, new Date(relogio.t + 48 * HORA).toISOString());
  assert.equal((await usar(n, s)).status, 200);
  assert.equal((await eu(n, s)).dados.conta.teste_acabou, false);
});

test('durante o teste o limite de 3 computadores em uso continua valendo (e o de 5 cadastrados)', async (t) => {
  const { n, dar } = await montar(t);
  const s1 = await n.registrar({ device_nome: 'PC 1' });
  assert.equal((await dar(s1.conta.id, 48)).status, 200);
  const ss = [s1];
  for (let i = 2; i <= 5; i++) {
    const r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: s1.conta.usuario, senha: 'segredo123', device_id: n.novoDevice(), device_nome: 'PC ' + i } });
    assert.equal(r.status, 200);
    ss.push(r.dados);
  }
  const sexto = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: s1.conta.usuario, senha: 'segredo123', device_id: n.novoDevice() } });
  assert.equal(sexto.dados.codigo, 'LIMITE_APARELHOS');
  for (const s of ss.slice(0, 3)) assert.equal((await usar(n, s)).status, 200);
  const r = await usar(n, ss[3]);
  assert.equal(r.status, 409);
  assert.equal(r.dados.codigo, 'LIMITE_EM_USO');
  assert.equal((await n.chamar('DELETE', '/v1/uso', { token: ss[0].access_token })).status, 200);
  assert.equal((await usar(n, ss[3])).status, 200, 'vaga liberada');
});

test('migração: banco antigo sem a coluna teste_ate ganha a coluna ao abrir', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const { abrirBanco } = require('../lib/db');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-mig16-'));
  try {
    const velho = new DatabaseSync(path.join(dir, 'nuvem.db'));
    velho.exec(`CREATE TABLE contas (id TEXT PRIMARY KEY, nome TEXT NOT NULL, usuario TEXT NOT NULL UNIQUE COLLATE NOCASE,
      senha_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pendente', pago_ate TEXT, observacao TEXT NOT NULL DEFAULT '',
      super_admin INTEGER NOT NULL DEFAULT 0, asaas_cliente_id TEXT, asaas_cpf_cnpj TEXT, rev_atual INTEGER NOT NULL DEFAULT 0,
      rev_minimo INTEGER NOT NULL DEFAULT 0, criado_em TEXT NOT NULL, ultimo_acesso TEXT)`);
    velho.prepare("INSERT INTO contas (id, nome, usuario, senha_hash, criado_em) VALUES ('c1', 'Velha', 'velha', 'x', '2026-01-01')").run();
    velho.close();
    const db = abrirBanco(dir);
    const cols = db.prepare("SELECT name FROM pragma_table_info('contas')").all().map((c) => c.name);
    assert.ok(cols.includes('teste_ate'));
    assert.equal(db.prepare('SELECT teste_ate FROM contas WHERE id = ?').get('c1').teste_ate, null, 'contas antigas: sem teste');
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
