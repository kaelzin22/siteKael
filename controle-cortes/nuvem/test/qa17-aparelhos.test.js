'use strict';
// QA 17 — computador novo só entra com "Permitir" no e-mail da empresa; computador principal (lista, remove,
// bloqueia, desbloqueia); troca do principal por e-mail; bloqueado não entra nem com a senha certa.
// Cenário a derrotar: funcionário sabe a senha e tenta usar no PC de casa / mantém um PC antigo depois da troca de senha.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');

const SENHA = 'segredo123';

async function montar(t, opcoes) {
  const n = await subirNuvem(opcoes);
  t.after(() => n.fechar());
  const principal = await n.registrar();
  const usuario = principal.conta.usuario;
  const entrarCru = (deviceId, extra = {}) => n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: SENHA, device_id: deviceId, device_nome: 'PC-CASA', device_so: 'Windows 10', ...extra } });
  const consultar = (aguardando, deviceId) => n.chamarCru('POST', '/v1/aparelhos/pedido', { corpo: { pedido_id: aguardando.pedido_id, pedido_segredo: aguardando.pedido_segredo, device_id: deviceId } });
  return { n, principal, usuario, entrarCru, consultar };
}

test('computador novo: senha certa NÃO basta — e-mail com Permitir/Bloquear; GET do link não aprova; POST aprova uma vez', async (t) => {
  const { n, usuario, entrarCru, consultar } = await montar(t);
  const casa = n.novoDevice();
  const r = await entrarCru(casa);
  assert.equal(r.status, 403);
  assert.equal(r.dados.codigo, 'APARELHO_AGUARDANDO');
  assert.deepEqual(Object.keys(r.dados).sort(), ['codigo', 'email_enviado', 'email_mascarado', 'erro', 'expira_em', 'pedido_id', 'pedido_segredo']);
  assert.equal(r.dados.email_enviado, true);
  assert.ok(!('access_token' in r.dados) && !('refresh_token' in r.dados));
  // E-mail: assunto, nome/sistema do computador, horário de Brasília, os dois links (e nunca a senha).
  const m = n.caixa[n.caixa.length - 1];
  assert.equal(m.para, n.emailDe(usuario));
  assert.equal(m.assunto, 'Um computador novo quer entrar na conta ' + usuario);
  assert.match(m.texto, /PC-CASA \(Windows 10\)/);
  assert.match(m.texto, /horário de Brasília/);
  assert.match(m.texto, /Permitir: https:\/\/nuvem\.teste\/link\/[A-Za-z0-9_-]{43}\?acao=permitir/);
  assert.match(m.texto, /Bloquear: https:\/\/nuvem\.teste\/link\/[A-Za-z0-9_-]{43}\?acao=bloquear/);
  assert.ok(!m.texto.includes(SENHA) && !m.html.includes(SENHA));
  // O token só existe como hash no banco.
  const token = n.ultimoLink(usuario);
  const db = n.nuvem.ctx.db;
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM links_email').all()).includes(token));
  // Esperando.
  let c = await consultar(r.dados, casa);
  assert.equal(c.dados.situacao, 'pendente');
  // Segredo errado / outro computador: não acha o pedido.
  assert.equal((await n.chamarCru('POST', '/v1/aparelhos/pedido', { corpo: { ...r.dados, pedido_segredo: 'x'.repeat(43), device_id: casa } })).dados.codigo, 'PEDIDO_INVALIDO');
  assert.equal((await consultar(r.dados, n.novoDevice())).dados.codigo, 'PEDIDO_INVALIDO');
  // GET (pré-visualização do e-mail, antivírus): mostra a página, não aprova. Várias vezes.
  for (let i = 0; i < 3; i++) {
    const g = await n.getLink(token, 'permitir');
    assert.equal(g.status, 200);
    assert.match(g.html, /PC-CASA \(Windows 10\)/);
    assert.match(g.html, /<form method="post"/);
    assert.equal(g.headers.get('referrer-policy'), 'no-referrer');
    assert.match(g.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(g.headers.get('x-frame-options'), 'DENY');
  }
  assert.equal((await consultar(r.dados, casa)).dados.situacao, 'pendente');
  // POST com ação inválida não gasta o link.
  assert.equal((await n.postLink(token, 'qualquer')).status, 400);
  const p = await n.postLink(token, 'permitir');
  assert.equal(p.status, 200);
  assert.match(p.html, /Computador permitido/);
  // Reuso do link (replay): nada.
  assert.equal((await n.postLink(token, 'permitir')).status, 410);
  assert.equal((await n.postLink(token, 'bloquear')).status, 410);
  assert.equal((await n.getLink(token)).status, 410);
  // O computador que esperava recebe a sessão (uma vez).
  c = await consultar(r.dados, casa);
  assert.equal(c.dados.situacao, 'aprovado');
  assert.ok(c.dados.sessao.access_token);
  assert.equal(c.dados.sessao.aparelho.principal, false);
  assert.equal((await n.chamarCru('GET', '/v1/eu', { token: c.dados.sessao.access_token })).status, 200);
  assert.equal((await consultar(r.dados, casa)).dados.situacao, 'concluido', 'a sessão não é entregue duas vezes');
  // Aprovado uma vez, entra direto para sempre.
  assert.equal((await entrarCru(casa)).status, 200);
});

test('nome do computador vindo de fora é escapado no e-mail (HTML) e na página do link', async (t) => {
  const { n, usuario, entrarCru } = await montar(t);
  const r = await entrarCru(n.novoDevice(), { device_nome: 'PC"><script>alert(1)</script>&', device_so: '<img src=x onerror=1>' });
  assert.equal(r.dados.codigo, 'APARELHO_AGUARDANDO');
  const m = n.caixa[n.caixa.length - 1];
  assert.ok(!/<script|<img/i.test(m.html), m.html);
  const g = await n.getLink(n.ultimoLink(usuario));
  assert.ok(!/<script|<img/i.test(g.html));
});

test('Bloquear pelo e-mail: o computador vai para os bloqueados e não entra nem com a senha certa', async (t) => {
  const { n, principal, usuario, entrarCru, consultar } = await montar(t);
  const casa = n.novoDevice();
  const r = await entrarCru(casa);
  const b = await n.postLink(n.ultimoLink(usuario), 'bloquear');
  assert.equal(b.status, 200);
  assert.match(b.html, /bloqueado/);
  assert.equal((await consultar(r.dados, casa)).dados.situacao, 'bloqueado');
  const e = await entrarCru(casa);
  assert.equal(e.status, 403);
  assert.equal(e.dados.codigo, 'APARELHO_BLOQUEADO');
  const antes = n.caixa.length;
  assert.equal((await entrarCru(casa)).dados.codigo, 'APARELHO_BLOQUEADO');
  assert.equal(n.caixa.length, antes, 'bloqueado não manda mais e-mail para a empresa');
  const bl = await n.chamarCru('GET', '/v1/aparelhos/bloqueados', { token: principal.access_token });
  assert.equal(bl.dados.length, 1);
  assert.equal(bl.dados[0].nome, 'PC-CASA');
  // Desbloquear (só o principal): volta a pedir aprovação.
  assert.equal((await n.chamarCru('DELETE', '/v1/aparelhos/bloqueados/' + bl.dados[0].id, { token: principal.access_token })).status, 200);
  assert.equal((await entrarCru(casa)).dados.codigo, 'APARELHO_AGUARDANDO');
});

test('link de aprovação vence em 30 minutos; pedido vencido não aprova', async (t) => {
  const { n, usuario, entrarCru, consultar } = await montar(t);
  const casa = n.novoDevice();
  const r = await entrarCru(casa);
  const token = n.ultimoLink(usuario);
  n.relogio.deslocamentoMs = 31 * 60_000;
  assert.equal((await n.getLink(token)).status, 410);
  assert.equal((await n.postLink(token, 'permitir')).status, 410);
  assert.equal((await consultar(r.dados, casa)).dados.situacao, 'expirado');
  // Um login novo depois disso faz um pedido novo (e-mail novo).
  const antes = n.caixa.length;
  const r2 = await entrarCru(casa);
  assert.equal(r2.dados.email_enviado, true);
  assert.equal(n.caixa.length, antes + 1);
});

test('pedido ainda valendo é reaproveitado (sem outro e-mail); "reenviar" troca o link; limites por conta e por computador', async (t) => {
  const { n, usuario, entrarCru, consultar } = await montar(t, { limiteAprovacaoConta: 4, limiteAprovacaoAparelho: 2 });
  const casa = n.novoDevice();
  const r1 = await entrarCru(casa);
  const link1 = n.ultimoLink(usuario);
  const r2 = await entrarCru(casa);
  assert.equal(r2.dados.codigo, 'APARELHO_AGUARDANDO');
  assert.equal(r2.dados.email_enviado, false);
  assert.equal(r2.dados.pedido_id, r1.dados.pedido_id);
  assert.equal((await consultar(r1.dados, casa)).dados.codigo, 'PEDIDO_INVALIDO', 'vale o segredo do login mais recente');
  // Reenviar: link novo; o anterior não vale mais.
  const re = await n.chamarCru('POST', '/v1/aparelhos/pedido/reenviar', { corpo: { pedido_id: r2.dados.pedido_id, pedido_segredo: r2.dados.pedido_segredo, device_id: casa } });
  assert.equal(re.status, 200);
  const link2 = n.ultimoLink(usuario);
  assert.notEqual(link1, link2);
  assert.equal((await n.postLink(link1, 'permitir')).status, 410);
  // 3º e-mail para o mesmo computador na hora: 429 (2 por computador).
  const re2 = await n.chamarCru('POST', '/v1/aparelhos/pedido/reenviar', { corpo: { pedido_id: r2.dados.pedido_id, pedido_segredo: r2.dados.pedido_segredo, device_id: casa } });
  assert.equal(re2.status, 429);
  // Por conta: 4 e-mails por hora no total (2 já foram).
  assert.equal((await entrarCru(n.novoDevice())).dados.codigo, 'APARELHO_AGUARDANDO');
  assert.equal((await entrarCru(n.novoDevice())).dados.codigo, 'APARELHO_AGUARDANDO');
  const spam = await entrarCru(n.novoDevice());
  assert.equal(spam.status, 429);
  assert.equal(spam.dados.codigo, 'MUITAS_TENTATIVAS');
  assert.equal(n.emails(n.emailDe(usuario)).filter((m) => /computador novo/.test(m.assunto)).length, 4);
  // Senha errada nunca manda e-mail.
  const antes = n.caixa.length;
  await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: 'errada', device_id: n.novoDevice() } });
  assert.equal(n.caixa.length, antes);
});

test('senha trocada antes do "Permitir": o pedido feito com a senha antiga não vale', async (t) => {
  const { n, principal, usuario, entrarCru, consultar } = await montar(t);
  const casa = n.novoDevice();
  const r = await entrarCru(casa);
  const token = n.ultimoLink(usuario);
  await n.chamarCru('POST', '/v1/conta/senha', { token: principal.access_token, corpo: { atual: SENHA, nova: 'outrasenha1' } });
  assert.equal((await n.postLink(token, 'permitir')).status, 410);
  // QA 20: o pedido também é encerrado (o computador esperando para de esperar à toa: "entre de novo com a senha").
  assert.equal((await consultar(r.dados, casa)).dados.situacao, 'concluido');
  assert.equal((await entrarCru(casa)).dados.codigo, 'SENHA_INCORRETA');
});

test('computador principal: só ele lista, remove, bloqueia e desbloqueia os outros; os outros só veem e removem a si mesmos', async (t) => {
  const { n, principal, usuario } = await montar(t);
  const db = n.nuvem.ctx.db;
  const b = (await n.entrar(usuario, SENHA)).dados;
  const c = (await n.entrar(usuario, SENHA)).dados;
  // Lista: o principal vê os 3; o B vê só ele.
  const lp = (await n.chamarCru('GET', '/v1/aparelhos', { token: principal.access_token })).dados;
  assert.equal(lp.length, 3);
  assert.deepEqual(lp.map((a) => a.principal), [true, false, false]);
  assert.deepEqual(Object.keys(lp[0]).sort(), ['aprovado', 'criado_em', 'em_uso', 'este', 'id', 'nome', 'principal', 'so', 'ultimo_acesso']);
  const lb = (await n.chamarCru('GET', '/v1/aparelhos', { token: b.access_token })).dados;
  assert.equal(lb.length, 1);
  assert.equal(lb[0].id, b.aparelho.id);
  assert.equal(lb[0].este, true);
  // Recusas para quem não é o principal.
  for (const [m, rota] of [['DELETE', '/v1/aparelhos/' + c.aparelho.id], ['POST', `/v1/aparelhos/${c.aparelho.id}/bloquear`], ['GET', '/v1/aparelhos/bloqueados'],
    ['DELETE', '/v1/aparelhos/' + principal.aparelho.id], ['POST', `/v1/aparelhos/${principal.aparelho.id}/bloquear`]]) {
    const r = await n.chamarCru(m, rota, { token: b.access_token });
    assert.equal(r.status, 403, m + ' ' + rota);
    assert.equal(r.dados.codigo, 'SO_PRINCIPAL');
  }
  // O principal não bloqueia a si mesmo.
  assert.equal((await n.chamarCru('POST', `/v1/aparelhos/${principal.aparelho.id}/bloquear`, { token: principal.access_token })).status, 400);
  // Bloquear o C: sessões dele caem NA HORA (access token e refresh), e ele não entra nem com a senha.
  assert.equal((await n.chamarCru('POST', `/v1/aparelhos/${c.aparelho.id}/bloquear`, { token: principal.access_token })).status, 200);
  assert.equal((await n.chamarCru('GET', '/v1/eu', { token: c.access_token })).status, 401);
  const ren = await n.chamarCru('POST', '/v1/renovar', { corpo: { refresh_token: c.refresh_token, device_id: db.prepare('SELECT device_id FROM aparelhos_bloqueados').get().device_id } });
  assert.equal(ren.status, 401);
  assert.equal(ren.dados.codigo, 'APARELHO_BLOQUEADO');
  const devC = db.prepare('SELECT device_id FROM aparelhos_bloqueados').get().device_id;
  assert.equal((await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: SENHA, device_id: devC } })).dados.codigo, 'APARELHO_BLOQUEADO');
  // Bloqueados não contam no limite de 5: com A, B + 1 bloqueado, ainda cabem mais 3.
  for (let i = 0; i < 3; i++) assert.equal((await n.entrar(usuario, SENHA)).status, 200);
  assert.equal((await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: SENHA, device_id: n.novoDevice() } })).dados.codigo, 'LIMITE_APARELHOS');
  // O B remove a si mesmo (sai da conta neste computador).
  assert.equal((await n.chamarCru('DELETE', '/v1/aparelhos/' + b.aparelho.id, { token: b.access_token })).status, 200);
  assert.equal((await n.chamarCru('GET', '/v1/eu', { token: b.access_token })).status, 401);
  // Removido = precisa de aprovação de novo para voltar.
  const devB = n.nuvem.ctx.db.prepare('SELECT device_id FROM pedidos_aparelho WHERE id IN (SELECT ref_id FROM links_email) ORDER BY criado_em LIMIT 1').get().device_id;
  assert.equal((await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: SENHA, device_id: devB } })).dados.codigo, 'APARELHO_AGUARDANDO');
  // O principal remove um outro.
  const outro = (await n.chamarCru('GET', '/v1/aparelhos', { token: principal.access_token })).dados.find((a) => !a.este);
  assert.equal((await n.chamarCru('DELETE', '/v1/aparelhos/' + outro.id, { token: principal.access_token })).status, 200);
  // Desbloquear: só o principal; id de outra conta → 404.
  const bl = (await n.chamarCru('GET', '/v1/aparelhos/bloqueados', { token: principal.access_token })).dados;
  const outraConta = await n.registrar();
  assert.equal((await n.chamarCru('DELETE', '/v1/aparelhos/bloqueados/' + bl[0].id, { token: outraConta.access_token })).status, 404);
  assert.equal((await n.chamarCru('DELETE', '/v1/aparelhos/bloqueados/' + bl[0].id, { token: principal.access_token })).status, 200);
});

test('troca do principal: senha + link no e-mail (GET não troca; uso único); o antigo perde os poderes', async (t) => {
  const { n, principal, usuario } = await montar(t);
  const b = (await n.entrar(usuario, SENHA)).dados;
  let r = await n.chamarCru('POST', '/v1/aparelhos/principal', { token: principal.access_token, corpo: { senha: SENHA } });
  assert.equal(r.dados.codigo, 'JA_PRINCIPAL');
  r = await n.chamarCru('POST', '/v1/aparelhos/principal', { token: b.access_token, corpo: { senha: 'errada' } });
  assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
  r = await n.chamarCru('POST', '/v1/aparelhos/principal', { token: b.access_token, corpo: { senha: SENHA } });
  assert.equal(r.status, 200);
  assert.match(r.dados.email_mascarado, /\*\*\*@/);
  const token = n.ultimoLink(usuario, 'principal');
  const g = await n.getLink(token);
  assert.equal(g.status, 200);
  assert.match(g.html, /Trocar o computador principal/);
  // GET não trocou.
  assert.equal((await n.chamarCru('GET', '/v1/aparelhos', { token: b.access_token })).dados.length, 1);
  assert.equal((await n.postLink(token, 'permitir')).status, 400);
  assert.equal((await n.postLink(token, 'confirmar')).status, 200);
  assert.equal((await n.postLink(token, 'confirmar')).status, 410);
  const lb = (await n.chamarCru('GET', '/v1/aparelhos', { token: b.access_token })).dados;
  assert.equal(lb.length, 2);
  assert.equal(lb.find((a) => a.este).principal, true);
  assert.equal((await n.chamarCru('GET', '/v1/eu', { token: b.access_token })).dados.aparelho.principal, true);
  // O antigo principal agora é um computador comum.
  assert.equal((await n.chamarCru('GET', '/v1/aparelhos/bloqueados', { token: principal.access_token })).dados.codigo, 'SO_PRINCIPAL');
  assert.equal((await n.chamarCru('POST', `/v1/aparelhos/${b.aparelho.id}/bloquear`, { token: principal.access_token })).status, 403);
  // Link de troca vence em 30 min.
  const r2 = await n.chamarCru('POST', '/v1/aparelhos/principal', { token: principal.access_token, corpo: { senha: SENHA } });
  assert.equal(r2.status, 200);
  n.relogio.deslocamentoMs = 31 * 60_000;
  assert.equal((await n.postLink(n.ultimoLink(usuario, 'principal'), 'confirmar')).status, 410);
});

test('principal removido: o próximo computador aprovado pelo e-mail vira o principal', async (t) => {
  const { n, principal, usuario } = await montar(t);
  assert.equal((await n.chamarCru('DELETE', '/v1/aparelhos/' + principal.aparelho.id, { token: principal.access_token })).status, 200);
  const novo = (await n.entrar(usuario, SENHA)).dados;
  assert.equal(novo.aparelho.principal, true);
});

test('limite de 5 cadastrados e 3 em uso continuam valendo; o 6º recebe LIMITE_APARELHOS antes de qualquer e-mail', async (t) => {
  const { n, principal, usuario } = await montar(t);
  await n.liberar(principal.conta.id);
  const sessoes = [principal];
  for (let i = 0; i < 4; i++) sessoes.push((await n.entrar(usuario, SENHA)).dados);
  const antes = n.caixa.length;
  const r = await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: SENHA, device_id: n.novoDevice() } });
  assert.equal(r.status, 403);
  assert.equal(r.dados.codigo, 'LIMITE_APARELHOS');
  assert.equal(n.caixa.length, antes);
  const usar = (s) => n.chamarCru('GET', '/v1/sync?desde=0', { token: s.access_token });
  for (const s of sessoes.slice(0, 3)) assert.equal((await usar(s)).status, 200);
  const quarto = await usar(sessoes[3]);
  assert.equal(quarto.status, 409);
  assert.equal(quarto.dados.codigo, 'LIMITE_EM_USO');
});

test('senha errada repetida de fora não tranca o computador aprovado da empresa', async (t) => {
  const { n, principal, usuario } = await montar(t, { limiteEntrarUsuario: 3 });
  const devPrincipal = n.nuvem.ctx.db.prepare('SELECT device_id FROM aparelhos WHERE id = ?').get(principal.aparelho.id).device_id;
  for (let i = 0; i < 3; i++) await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: 'chute' + i, device_id: n.novoDevice() } });
  assert.equal((await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: SENHA, device_id: n.novoDevice() } })).status, 429, 'de fora: travado');
  const r = await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: SENHA, device_id: devPrincipal } });
  assert.equal(r.status, 200, 'no computador aprovado continua entrando');
});

test('admin: vê os computadores (aprovados, principal, bloqueados) de um cliente; cliente não vê', async (t) => {
  const { n, principal, usuario } = await montar(t);
  await n.entrar(usuario, SENHA);
  const adm = await n.entrarAdmin();
  const r = await n.chamarCru('GET', `/v1/admin/clientes/${principal.conta.id}/aparelhos`, { token: adm.access_token });
  assert.equal(r.status, 200);
  assert.equal(r.dados.aparelhos.length, 2);
  assert.equal(r.dados.aparelhos.filter((a) => a.principal).length, 1);
  assert.deepEqual(r.dados.bloqueados, []);
  assert.equal((await n.chamarCru('GET', `/v1/admin/clientes/${principal.conta.id}/aparelhos`, { token: principal.access_token })).status, 403);
  // O admin também precisa aprovar computador novo pelo e-mail dele.
  const a = await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario: 'admin.teste', senha: 'senha-admin', device_id: n.novoDevice() } });
  assert.equal(a.dados.codigo, 'APARELHO_AGUARDANDO');
  assert.equal(n.caixa[n.caixa.length - 1].para, 'admin@teste.local');
});

test('limite de páginas de link por IP', async (t) => {
  const { n } = await montar(t, { limiteLinkIp: 3 });
  for (let i = 0; i < 3; i++) assert.equal((await n.getLink('x'.repeat(43))).status, 410);
  const r = await fetch(`${n.base}/link/${'x'.repeat(43)}`);
  assert.equal(r.status, 429);
});

test('remover este computador (sem sessão): confere a senha na nuvem, tira o computador da conta e derruba a sessão dele', async (t) => {
  const { n, usuario } = await montar(t, { limiteEntrarUsuario: 3 });
  const dev = n.novoDevice();
  const s = (await n.entrar(usuario, SENHA, dev)).dados;
  const remover = (senha, device = dev) => n.chamarCru('POST', '/v1/aparelhos/remover-este', { corpo: { usuario, senha, device_id: device } });
  assert.equal((await remover('errada')).dados.codigo, 'SENHA_INCORRETA');
  assert.equal((await n.chamarCru('POST', '/v1/aparelhos/remover-este', { corpo: { usuario: 'nao_existe', senha: SENHA, device_id: dev } })).dados.codigo, 'SENHA_INCORRETA');
  assert.deepEqual((await remover(SENHA)).dados, { ok: true });
  assert.equal((await n.chamarCru('GET', '/v1/eu', { token: s.access_token })).status, 401);
  assert.deepEqual((await remover(SENHA)).dados, { ok: true }, 'já fora da conta: ok');
  assert.equal((await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: SENHA, device_id: dev } })).dados.codigo, 'APARELHO_AGUARDANDO', 'para voltar: aprovação de novo');
  // Limite de senhas erradas, como no login.
  for (let i = 0; i < 3; i++) await remover('chute' + i, n.novoDevice());
  assert.equal((await remover(SENHA, n.novoDevice())).status, 429);
});
