'use strict';
// QA de segurança (rodada de ataques): cada teste prova a correção de um defeito encontrado.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const http = require('node:http');
const { subirNuvem, novoCorte } = require('./ajuda');

/** Pedido HTTP cru (para mandar URLs que o fetch não deixa). Devolve a linha de status. */
function pedidoCru(porta, texto) {
  return new Promise((ok, erro) => {
    const s = net.connect(porta, '127.0.0.1', () => s.write(texto));
    let dados = '';
    s.on('data', (b) => { dados += b; });
    s.on('end', () => ok(dados));
    s.on('error', erro);
  });
}

async function contaPaga(n, extra) {
  const s = await n.registrar(extra);
  await n.liberar(s.conta.id);
  return s;
}
const entrarDe = (n, s, device = n.novoDevice()) =>
  n.chamar('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha: 'segredo123', device_id: device } });

test('URL malformada no pedido responde 400 (não 500 nem erro no log)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const errosOriginal = console.error;
  let erros = 0;
  console.error = () => { erros++; };
  t.after(() => { console.error = errosOriginal; });
  for (const alvo of ['http://[', 'http://a:b@/v1']) {
    const r = await pedidoCru(n.porta, `GET ${alvo} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
    assert.match(r, /^HTTP\/1\.1 400 /, alvo);
    assert.match(r, /DADOS_INVALIDOS/);
  }
  assert.equal(erros, 0);
});

test('sync: app À FRENTE da nuvem (banco restaurado de backup) recebe reset e não perde alterações', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await contaPaga(n);
  const tk = s.access_token;
  const c1 = novoCorte();
  await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [c1] } });
  // o app guardou rev 50 (a nuvem voltou para um backup com rev_atual = 1)
  let r = await n.chamar('GET', '/v1/sync?desde=50', { token: tk });
  assert.equal(r.status, 200);
  assert.equal(r.dados.reset, true);
  assert.equal(r.dados.rev_atual, 1);
  assert.deepEqual(r.dados.cortes.map((c) => c.id), [c1.id]);
  // outro computador grava algo novo (rev 2): quem seguiu o reset recebe
  const c2 = novoCorte();
  await n.chamar('POST', '/v1/sync', { token: tk, corpo: { mudancas: [c2] } });
  r = await n.chamar('GET', '/v1/sync?desde=' + r.dados.rev_atual, { token: tk });
  assert.equal(r.dados.reset, false);
  assert.deepEqual(r.dados.cortes.map((c) => c.id), [c2.id]);
  // desde = rev_atual continua sem reset
  r = await n.chamar('GET', '/v1/sync?desde=' + r.dados.rev_atual, { token: tk });
  assert.equal(r.dados.reset, false);
  assert.equal(r.dados.cortes.length, 0);
});

test('admin: vencimento muito distante é recusado (senão +1 mês gera data inválida e trava a conta paga)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  const adm = await n.entrarAdmin();
  let r = await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: '9999-12-31' }, adm);
  assert.equal(r.status, 400);
  assert.equal(r.dados.codigo, 'DADOS_INVALIDOS');
  r = await n.acaoAdmin(s.conta.id, { acao: 'definir_vencimento', pago_ate: '2999-12-31' }, adm);
  assert.equal(r.status, 200);
  r = await n.acaoAdmin(s.conta.id, { acao: 'mais_um_mes' }, adm);
  assert.equal(r.status, 200);
  assert.equal(r.dados.pago_ate, '3000-01-30'); // +30 dias (QA 27)
  assert.equal(r.dados.licenca_ativa, true);
  assert.equal(r.dados.status, 'ativa');
});

test('trocar senha: senha atual errada tem limite por sessão (sem brute force com token roubado)', async (t) => {
  const n = await subirNuvem({ limiteSenhaConta: 3 });
  t.after(() => n.fechar());
  const dono = await n.registrar();
  const ladrao = (await entrarDe(n, dono)).dados; // sessão roubada
  for (let i = 0; i < 3; i++) {
    const r = await n.chamar('POST', '/v1/conta/senha', { token: ladrao.access_token, corpo: { atual: 'chute' + i, nova: 'novasenha1' } });
    assert.equal(r.status, 400);
    assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
  }
  let r = await n.chamar('POST', '/v1/conta/senha', { token: ladrao.access_token, corpo: { atual: 'segredo123', nova: 'novasenha1' } });
  assert.equal(r.status, 429, 'nem a senha certa passa depois do limite');
  // o dono, na sessão dele, não fica trancado e derruba o ladrão
  r = await n.chamar('POST', '/v1/conta/senha', { token: dono.access_token, corpo: { atual: 'segredo123', nova: 'novasenha1' } });
  assert.equal(r.status, 200);
  assert.equal((await n.chamar('GET', '/v1/eu', { token: ladrao.access_token })).status, 401);
  // senha certa não conta como erro
  for (let i = 0; i < 5; i++) {
    const de = i % 2 ? 'novasenha2' : 'novasenha1';
    const para = i % 2 ? 'novasenha1' : 'novasenha2';
    r = await n.chamar('POST', '/v1/conta/senha', { token: dono.access_token, corpo: { atual: de, nova: para } });
    assert.equal(r.status, 200);
  }
});

test('trocar senha derruba os outros computadores E libera as vagas de uso deles na hora', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const a = await contaPaga(n);
  const outros = [];
  for (let i = 0; i < 3; i++) outros.push((await entrarDe(n, a)).dados);
  const usar = (s) => n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
  for (const s of outros) assert.equal((await usar(s)).status, 200);
  assert.equal((await usar(a)).status, 409);
  const r = await n.chamar('POST', '/v1/conta/senha', { token: a.access_token, corpo: { atual: 'segredo123', nova: 'trocada99' } });
  assert.equal(r.status, 200);
  for (const s of outros) assert.equal((await usar(s)).status, 401);
  assert.equal((await usar(a)).status, 200, 'quem trocou a senha não espera 3 minutos');
});

/** Começa um pedido com corpo JSON e só termina de mandar quando `terminar()` for chamado. */
function pedidoLento(n, metodo, rota, token, corpo) {
  const texto = JSON.stringify(corpo);
  const req = http.request(n.base + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'Content-Length': Buffer.byteLength(texto) },
  });
  const resposta = new Promise((ok, erro) => {
    req.on('response', (res) => {
      let d = '';
      res.on('data', (b) => { d += b; });
      res.on('end', () => ok({ status: res.statusCode, dados: JSON.parse(d) }));
    });
    req.on('error', erro);
  });
  req.write(texto.slice(0, 5));
  return { terminar: () => { req.end(texto.slice(5)); return resposta; } };
}
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

test('computador removido no meio de um envio lento não grava nada', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const a = await contaPaga(n);
  const b = (await entrarDe(n, a)).dados;
  const corte = novoCorte({ excluido: 1 });
  const envio = pedidoLento(n, 'POST', '/v1/sync', b.access_token, { mudancas: [corte] });
  await esperar(50);
  const lista = (await n.chamar('GET', '/v1/aparelhos', { token: a.access_token })).dados;
  const pcB = lista.find((x) => !x.este);
  assert.equal((await n.chamar('DELETE', '/v1/aparelhos/' + pcB.id, { token: a.access_token })).status, 200);
  const r = await envio.terminar();
  assert.equal(r.status, 401);
  const baixado = await n.chamar('GET', '/v1/sync?desde=0', { token: a.access_token });
  assert.equal(baixado.dados.cortes.length, 0, 'nada foi gravado depois de o computador ser removido');
});

test('sessão derrubada no meio do pedido não troca a senha com a senha antiga', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const dono = await n.registrar();
  const ladrao = (await entrarDe(n, dono)).dados; // sabe a senha antiga
  const golpe = pedidoLento(n, 'POST', '/v1/conta/senha', ladrao.access_token, { atual: 'segredo123', nova: 'do-ladrao1' });
  await esperar(50);
  let r = await n.chamar('POST', '/v1/conta/senha', { token: dono.access_token, corpo: { atual: 'segredo123', nova: 'do-dono-1' } });
  assert.equal(r.status, 200);
  r = await golpe.terminar();
  assert.equal(r.status, 401);
  assert.equal((await n.chamar('GET', '/v1/eu', { token: dono.access_token })).status, 200, 'o dono continua conectado');
  r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: dono.conta.usuario, senha: 'do-dono-1', device_id: n.novoDevice() } });
  assert.equal(r.status, 200, 'a senha continua a do dono');
});

test('admin: sessão derrubada (senha do admin trocada) no meio do pedido não executa a ação', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const cliente = await n.registrar();
  const admDono = await n.entrarAdmin();
  const admLadrao = await n.entrarAdmin(); // sabe a senha antiga do admin
  const golpe = pedidoLento(n, 'PUT', '/v1/admin/clientes/' + cliente.conta.id, admLadrao.access_token, { acao: 'mais_um_mes', senha: 'senha-admin' });
  await esperar(50);
  let r = await n.chamar('POST', '/v1/conta/senha', { token: admDono.access_token, corpo: { atual: 'senha-admin', nova: 'nova-senha-admin' } });
  assert.equal(r.status, 200);
  r = await golpe.terminar();
  assert.equal(r.status, 401);
  const lista = (await n.chamar('GET', '/v1/admin/clientes', { token: admDono.access_token })).dados;
  assert.equal(lista.find((x) => x.conta_id === cliente.conta.id).licenca_ativa, false, 'o cliente não ganhou mês');
});
