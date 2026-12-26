'use strict';
// Até 5 computadores com a conta, mas no máximo 3 USANDO ao mesmo tempo (sincronizando).
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');

async function contaCom5(n) {
  const s1 = await n.registrar({ device_nome: 'PC 1' });
  await n.liberar(s1.conta.id);
  const sessoes = [s1];
  for (let i = 2; i <= 5; i++) {
    const r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: s1.conta.usuario, senha: 'segredo123', device_id: n.novoDevice(), device_nome: 'PC ' + i } });
    assert.equal(r.status, 200);
    sessoes.push(r.dados);
  }
  return sessoes;
}
const usar = (n, s) => n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });

test('3 usando ao mesmo tempo: o 4º espera; fechar o programa libera a vaga na hora', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const [a, b, c, d, e] = await contaCom5(n);
  for (const s of [a, b, c]) assert.equal((await usar(n, s)).status, 200);
  const r = await usar(n, d);
  assert.equal(r.status, 409);
  assert.equal(r.dados.codigo, 'LIMITE_EM_USO');
  assert.match(r.dados.erro, /3 computadores/);
  // enviar alterações também é "usar"
  const env = await n.chamar('POST', '/v1/sync', { token: e.access_token, corpo: { mudancas: [] } });
  assert.equal(env.status, 409);
  // quem já está usando continua (renova a vaga)
  for (let i = 0; i < 3; i++) assert.equal((await usar(n, a)).status, 200);
  // a lista mostra quem está usando agora
  const lista = (await n.chamar('GET', '/v1/aparelhos', { token: a.access_token })).dados;
  assert.equal(lista.length, 5);
  assert.equal(lista.filter((x) => x.em_uso).length, 3);
  assert.equal(lista.find((x) => x.este).em_uso, true);
  assert.ok(lista.every((x) => !('em_uso_ate' in x)));
  // B fecha o programa → D entra na hora
  assert.equal((await n.chamar('DELETE', '/v1/uso', { token: b.access_token })).status, 200);
  assert.equal((await usar(n, d)).status, 200);
  assert.equal((await usar(n, e)).status, 409);
  // B abre de novo: agora é ele quem espera
  assert.equal((await usar(n, b)).status, 409);
  // o 4º pode continuar logado e vendo a conta (só não sincroniza cortes)
  assert.equal((await n.chamar('GET', '/v1/eu', { token: e.access_token })).status, 200);
});

test('computador que some (desligou/sem internet) libera a vaga sozinho depois de 3 minutos', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const [a, b, c, d] = await contaCom5(n);
  for (const s of [a, b, c]) assert.equal((await usar(n, s)).status, 200);
  assert.equal((await usar(n, d)).status, 409);
  n.relogio.deslocamentoMs = 2 * 60_000;
  assert.equal((await usar(n, a)).status, 200); // A continua sincronizando; B e C pararam
  assert.equal((await usar(n, d)).status, 409, 'antes de 3 minutos a vaga continua ocupada');
  n.relogio.deslocamentoMs = 3 * 60_000 + 1000;
  assert.equal((await usar(n, d)).status, 200, 'B/C pararam de sincronizar há mais de 3 min');
  assert.equal((await usar(n, a)).status, 200, 'A renovou e continua dentro');
  assert.equal((await usar(n, b)).status, 200, 'sobrou uma vaga (C também sumiu)');
  assert.equal((await usar(n, c)).status, 409);
});

test('sair da conta libera a vaga; remover o computador também', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const [a, b, c, d, e] = await contaCom5(n);
  for (const s of [a, b, c]) assert.equal((await usar(n, s)).status, 200);
  assert.equal((await n.chamar('POST', '/v1/sair', { token: c.access_token, corpo: {} })).status, 200);
  assert.equal((await usar(n, d)).status, 200);
  // sair só com o refresh token (access vencido) também libera
  assert.equal((await n.chamar('POST', '/v1/sair', { corpo: { refresh_token: d.refresh_token } })).status, 200);
  assert.equal((await usar(n, e)).status, 200);
  // remover um computador que está usando libera a vaga dele
  const lista = (await n.chamar('GET', '/v1/aparelhos', { token: a.access_token })).dados;
  const pcB = lista.find((x) => x.nome === 'PC 2');
  assert.equal(pcB.em_uso, true);
  assert.equal((await n.chamar('DELETE', '/v1/aparelhos/' + pcB.id, { token: a.access_token })).status, 200);
  assert.equal((await usar(n, b)).status, 401, 'computador removido perde o acesso');
  const s6 = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: a.conta.usuario, senha: 'segredo123', device_id: n.novoDevice(), device_nome: 'PC 6' } });
  assert.equal(s6.status, 200, 'a vaga de cadastro foi liberada');
  assert.equal((await usar(n, s6.dados)).status, 200, 'e a vaga de uso também');
});

test('liberar a vaga de um computador não mexe na de outro; não dá para liberar sem login', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const [a, b, c, d] = await contaCom5(n);
  const [x] = await contaCom5(n); // outra conta
  for (const s of [a, b, c]) assert.equal((await usar(n, s)).status, 200);
  assert.equal((await n.chamar('DELETE', '/v1/uso')).status, 401);
  assert.equal((await n.chamar('DELETE', '/v1/uso', { token: x.access_token })).status, 200);
  assert.equal((await usar(n, d)).status, 409, 'outra conta liberando a própria vaga não abre vaga aqui');
  // DELETE repetido é inofensivo
  assert.equal((await n.chamar('DELETE', '/v1/uso', { token: a.access_token })).status, 200);
  assert.equal((await n.chamar('DELETE', '/v1/uso', { token: a.access_token })).status, 200);
  assert.equal((await usar(n, d)).status, 200);
});

test('várias tentativas ao mesmo tempo nunca passam de 3 em uso', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const ss = await contaCom5(n);
  const rs = await Promise.all(ss.map((s) => usar(n, s)));
  assert.equal(rs.filter((r) => r.status === 200).length, 3);
  assert.equal(rs.filter((r) => r.status === 409).length, 2);
});

test('assinatura vencida não ocupa vaga; super admin não tem limite', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s1 = await n.registrar(); // sem pagar
  const r = await usar(n, s1);
  assert.equal(r.status, 402);
  const lista = (await n.chamar('GET', '/v1/aparelhos', { token: s1.access_token })).dados;
  assert.equal(lista[0].em_uso, false);
  const adms = [];
  for (let i = 0; i < 6; i++) adms.push(await n.entrarAdmin());
  for (const s of adms) assert.equal((await usar(n, s)).status, 200);
});

test('painel do admin mostra quantos computadores estão usando agora', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const [a, b] = await contaCom5(n);
  await usar(n, a); await usar(n, b);
  const adm = await n.entrarAdmin();
  const lista = (await n.chamar('GET', '/v1/admin/clientes', { token: adm.access_token })).dados;
  const c = lista.find((x) => x.conta_id === a.conta.id);
  assert.equal(c.aparelhos, 5);
  assert.equal(c.aparelhos_em_uso, 2);
});

test('o 4º computador (sem vaga) não muda o nome da conta nem os perfis; listar continua', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const [a, b, c, d] = await contaCom5(n);
  for (const s of [a, b, c]) assert.equal((await usar(n, s)).status, 200);
  const tk = { token: d.access_token };
  let r = await n.chamar('POST', '/v1/perfis', { ...tk, corpo: { nome: 'Intruso' } });
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'LIMITE_EM_USO');
  r = await n.chamar('PUT', '/v1/conta', { ...tk, corpo: { nome: 'Outro nome' } });
  assert.equal(r.status, 409);
  assert.equal((await n.chamar('GET', '/v1/perfis', tk)).status, 200);
  assert.equal((await n.chamar('GET', '/v1/aparelhos', tk)).status, 200);
  // quem está usando continua podendo
  r = await n.chamar('POST', '/v1/perfis', { token: a.access_token, corpo: { nome: 'Ana' } });
  assert.equal(r.status, 200);
  assert.equal((await n.chamar('PUT', '/v1/perfis/' + r.dados.id, { ...tk, corpo: { nome: 'X' } })).status, 409);
  assert.equal((await n.chamar('DELETE', '/v1/perfis/' + r.dados.id, tk)).status, 409);
});
