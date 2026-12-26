'use strict';
// QA 17 — "Esqueci minha senha" (código no e-mail, derruba TODOS os computadores, não revela se o usuário existe) e
// PIN opcional por perfil (scrypt, conferido na nuvem, 5 erros → 15 min travado, "Esqueci meu PIN").
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');

const SENHA = 'segredo123';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

test('esqueci minha senha: mesma resposta para usuário que existe e que não existe; código no e-mail; tudo derrubado', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const a = await n.registrar();
  await n.liberar(a.conta.id);
  const usuario = a.conta.usuario;
  const b = (await n.entrar(usuario, SENHA)).dados;
  const esq = (u) => n.chamarCru('POST', '/v1/senha/esqueci', { corpo: { usuario: u } });
  const r1 = await esq(usuario);
  const r2 = await esq('naoexiste_' + Date.now());
  const r3 = await esq('naoexiste_' + Date.now());
  for (const r of [r1, r2, r3]) {
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.dados).sort(), ['email_mascarado', 'expira_em', 'mensagem', 'ok']);
    assert.equal(r.dados.ok, true);
    assert.equal(r.dados.mensagem, r1.dados.mensagem);
    assert.match(r.dados.email_mascarado, /^[a-z]\*\*\*@[a-z.]+$/);
  }
  assert.equal(r1.dados.email_mascarado, n.emailDe(usuario)[0] + '***@empresa.teste');
  assert.ok(!JSON.stringify(r1.dados).includes(n.emailDe(usuario)), 'o e-mail inteiro nunca aparece');
  // Usuário inexistente: a máscara "de mentira" é sempre a mesma.
  assert.equal((await esq('fantasma_x')).dados.email_mascarado, (await esq('FANTASMA_X')).dados.email_mascarado);
  await esperar(20);
  const codigo = n.ultimoCodigo(n.emailDe(usuario));
  const redef = (u, c, nova = 'senhaNova#1') => n.chamarCru('POST', '/v1/senha/redefinir', { corpo: { usuario: u, codigo: c, nova } });
  // Código errado, usuário inexistente, sem pedido: a MESMA resposta (sem tentativas restantes).
  const errado = codigo === '000000' ? '000001' : '000000';
  const e1 = await redef(usuario, errado);
  const e2 = await redef('naoexiste_y', errado);
  const e3 = await redef(a.conta.usuario + 'z', errado);
  for (const e of [e1, e2, e3]) {
    assert.equal(e.status, 400);
    assert.deepEqual(e.dados, e1.dados);
    assert.equal(e.dados.codigo, 'CODIGO_INCORRETO');
    assert.ok(!('tentativas_restantes' in e.dados));
  }
  assert.equal((await redef(usuario, codigo, '123')).dados.codigo, 'DADOS_INVALIDOS', 'senha nova fraca recusada antes');
  const ok = await redef(usuario, codigo);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.dados, { ok: true });
  // Todos os computadores caem (access e refresh), inclusive os de "manter conectado".
  for (const s of [a, b]) {
    assert.equal((await n.chamarCru('GET', '/v1/eu', { token: s.access_token })).status, 401);
    assert.equal((await n.chamarCru('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: 'x'.repeat(36) } })).status, 401);
  }
  assert.equal((await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: SENHA, device_id: n.novoDevice() } })).dados.codigo, 'SENHA_INCORRETA');
  assert.equal((await n.entrar(usuario, 'senhaNova#1')).status, 200);
  // Código de uso único.
  assert.equal((await redef(usuario, codigo, 'outra-senha-9')).dados.codigo, 'CODIGO_INCORRETO');
  await esperar(20);
  assert.ok(n.emails(n.emailDe(usuario)).some((m) => /senha da sua conta/.test(m.assunto)), 'aviso de senha trocada');
  assert.ok(!n.caixa.some((m) => m.texto.includes('senhaNova#1')), 'nenhum e-mail leva a senha');
});

test('esqueci minha senha: 5 erros invalidam o código; vence em 15 min; limites por IP e por usuário', async (t) => {
  const n = await subirNuvem({ limiteEsqueciUsuario: 3, limiteEsqueciIp: 6 });
  t.after(() => n.fechar());
  const a = await n.registrar();
  const usuario = a.conta.usuario;
  await n.chamarCru('POST', '/v1/senha/esqueci', { corpo: { usuario } });
  await esperar(20);
  const codigo = n.ultimoCodigo(n.emailDe(usuario));
  const errado = codigo === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) await n.chamarCru('POST', '/v1/senha/redefinir', { corpo: { usuario, codigo: errado, nova: 'senhaNova#1' } });
  assert.equal((await n.chamarCru('POST', '/v1/senha/redefinir', { corpo: { usuario, codigo, nova: 'senhaNova#1' } })).dados.codigo, 'CODIGO_INCORRETO');
  await n.chamarCru('POST', '/v1/senha/esqueci', { corpo: { usuario } });
  await esperar(20);
  const c2 = n.ultimoCodigo(n.emailDe(usuario));
  n.relogio.deslocamentoMs = 16 * 60_000;
  assert.equal((await n.chamarCru('POST', '/v1/senha/redefinir', { corpo: { usuario, codigo: c2, nova: 'senhaNova#1' } })).dados.codigo, 'CODIGO_INCORRETO');
  n.relogio.deslocamentoMs = 0;
  assert.equal((await n.chamarCru('POST', '/v1/senha/esqueci', { corpo: { usuario } })).status, 200);
  assert.equal((await n.chamarCru('POST', '/v1/senha/esqueci', { corpo: { usuario: usuario.toUpperCase() } })).status, 429, '3 por usuário por hora');
  for (let i = 0; i < 2; i++) await n.chamarCru('POST', '/v1/senha/esqueci', { corpo: { usuario: 'outro' + i } });
  assert.equal((await n.chamarCru('POST', '/v1/senha/esqueci', { corpo: { usuario: 'outro9' } })).status, 429, 'limite por IP');
});

async function contaComPerfis(t, opcoes) {
  const n = await subirNuvem(opcoes);
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  return { n, s };
}

test('PIN: criar perfil com PIN (só scrypt no banco); tem_pin nas listas; conferir certo/errado; 5 erros → travado 15 min', async (t) => {
  const { n, s } = await contaComPerfis(t);
  for (const pin of ['12345', '1234567', 'abcdef', 123456, '12 456']) {
    const r = await n.chamarCru('POST', '/v1/perfis', { token: s.access_token, corpo: { nome: 'Ruim', pin } });
    assert.equal(r.dados.codigo, 'PIN_INVALIDO', String(pin));
  }
  const p = (await n.chamarCru('POST', '/v1/perfis', { token: s.access_token, corpo: { nome: 'Moacir', pin: '482913' } })).dados;
  assert.equal(p.tem_pin, true);
  const sem = (await n.chamarCru('POST', '/v1/perfis', { token: s.access_token, corpo: { nome: 'Kátia' } })).dados;
  assert.equal(sem.tem_pin, false);
  const linha = n.nuvem.ctx.db.prepare('SELECT pin_hash FROM perfis WHERE id = ?').get(p.id);
  assert.match(linha.pin_hash, /^scrypt\$/);
  assert.ok(!linha.pin_hash.includes('482913'));
  const eu = (await n.chamarCru('GET', '/v1/eu', { token: s.access_token })).dados;
  assert.deepEqual(eu.perfis.map((x) => [x.nome, x.tem_pin]), [['Moacir', true], ['Kátia', false]]);
  assert.deepEqual((await n.chamarCru('GET', '/v1/perfis', { token: s.access_token })).dados.map((x) => x.tem_pin), [true, false]);
  const conferir = (id, pin) => n.chamarCru('POST', `/v1/perfis/${id}/pin/conferir`, { token: s.access_token, corpo: { pin } });
  assert.deepEqual((await conferir(sem.id, undefined)).dados, { ok: true, tem_pin: false });
  assert.equal((await conferir(p.id, undefined)).dados.codigo, 'PIN_NECESSARIO');
  assert.deepEqual((await conferir(p.id, '482913')).dados, { ok: true, tem_pin: true });
  for (let i = 4; i >= 1; i--) {
    const r = await conferir(p.id, '000000');
    assert.equal(r.status, 400);
    assert.equal(r.dados.codigo, 'PIN_INCORRETO');
    assert.equal(r.dados.tentativas_restantes, i);
  }
  const trava = await conferir(p.id, '000000');
  assert.equal(trava.status, 423);
  assert.equal(trava.dados.codigo, 'PERFIL_TRAVADO');
  assert.ok(Date.parse(trava.dados.travado_ate) > Date.now() + 14 * 60_000);
  assert.equal((await conferir(p.id, '482913')).dados.codigo, 'PERFIL_TRAVADO', 'nem o PIN certo durante a trava');
  n.relogio.deslocamentoMs = 16 * 60_000;
  assert.equal((await conferir(p.id, '482913')).status, 200, 'destrava sozinho depois de 15 min');
  // Certo zera a contagem.
  for (let i = 0; i < 4; i++) await conferir(p.id, '000000');
  assert.equal((await conferir(p.id, '482913')).status, 200);
  assert.equal((await conferir(p.id, '000000')).dados.tentativas_restantes, 4);
  // Perfil de outra conta: 404.
  const outra = await n.registrar();
  assert.equal((await n.chamarCru('POST', `/v1/perfis/${p.id}/pin/conferir`, { token: outra.access_token, corpo: { pin: '482913' } })).status, 404);
});

test('PIN: 6 tentativas ao mesmo tempo não passam de 5 conferências', async (t) => {
  const { n, s } = await contaComPerfis(t);
  const p = (await n.chamarCru('POST', '/v1/perfis', { token: s.access_token, corpo: { nome: 'Ana', pin: '111111' } })).dados;
  const rs = await Promise.all(Array.from({ length: 8 }, () => n.chamarCru('POST', `/v1/perfis/${p.id}/pin/conferir`, { token: s.access_token, corpo: { pin: '999999' } })));
  assert.ok(rs.filter((r) => r.dados.codigo === 'PIN_INCORRETO').length <= 4);
  assert.ok(rs.some((r) => r.dados.codigo === 'PERFIL_TRAVADO'));
});

test('PIN: colocar, trocar e tirar (com PIN atual OU senha da conta); "Esqueci meu PIN" pelo e-mail destrava', async (t) => {
  const { n, s } = await contaComPerfis(t);
  const p = (await n.chamarCru('POST', '/v1/perfis', { token: s.access_token, corpo: { nome: 'Mikael' } })).dados;
  const definir = (corpo) => n.chamarCru('PUT', `/v1/perfis/${p.id}/pin`, { token: s.access_token, corpo });
  // Sem PIN: coloca direto.
  assert.deepEqual((await definir({ pin_novo: '135790' })).dados, { ok: true, tem_pin: true });
  // Com PIN: trocar exige PIN atual ou senha.
  assert.equal((await definir({ pin_novo: '246800' })).dados.codigo, 'PIN_NECESSARIO');
  assert.equal((await definir({ pin_novo: '246800', pin_atual: '000000' })).dados.codigo, 'PIN_INCORRETO');
  assert.equal((await definir({ pin_novo: '246800', senha: 'errada' })).dados.codigo, 'SENHA_INCORRETA');
  assert.equal((await definir({ pin_novo: '246800', pin_atual: '135790' })).status, 200);
  assert.equal((await definir({ pin_novo: '112233', senha: SENHA })).status, 200);
  // Tirar o PIN (null) com a senha.
  assert.deepEqual((await definir({ pin_novo: null, senha: SENHA })).dados, { ok: true, tem_pin: false });
  assert.equal((await n.chamarCru('GET', '/v1/perfis', { token: s.access_token })).dados[0].tem_pin, false);
  await definir({ pin_novo: '777777' });
  // Trava com 5 errados e usa "Esqueci meu PIN".
  for (let i = 0; i < 5; i++) await n.chamarCru('POST', `/v1/perfis/${p.id}/pin/conferir`, { token: s.access_token, corpo: { pin: '000000' } });
  const esq = await n.chamarCru('POST', `/v1/perfis/${p.id}/pin/esqueci`, { token: s.access_token });
  assert.equal(esq.status, 200);
  assert.match(esq.dados.email_mascarado, /\*\*\*@empresa\.teste$/);
  const m = n.caixa[n.caixa.length - 1];
  assert.match(m.texto, /perfil "Mikael"/);
  const codigo = n.ultimoCodigo(n.emailDe(s.conta.usuario));
  const errado = codigo === '000000' ? '000001' : '000000';
  let r = await n.chamarCru('POST', `/v1/perfis/${p.id}/pin/redefinir`, { token: s.access_token, corpo: { codigo: errado, pin_novo: '808080' } });
  assert.equal(r.dados.codigo, 'CODIGO_INCORRETO');
  assert.equal(r.dados.tentativas_restantes, 4);
  r = await n.chamarCru('POST', `/v1/perfis/${p.id}/pin/redefinir`, { token: s.access_token, corpo: { codigo, pin_novo: '808080' } });
  assert.equal(r.status, 200);
  assert.equal((await n.chamarCru('POST', `/v1/perfis/${p.id}/pin/conferir`, { token: s.access_token, corpo: { pin: '808080' } })).status, 200, 'destravado com o PIN novo');
  // Código de um perfil não serve para outro.
  const q = (await n.chamarCru('POST', '/v1/perfis', { token: s.access_token, corpo: { nome: 'Outro', pin: '121212' } })).dados;
  await n.chamarCru('POST', `/v1/perfis/${p.id}/pin/esqueci`, { token: s.access_token });
  const c2 = n.ultimoCodigo(n.emailDe(s.conta.usuario));
  assert.equal((await n.chamarCru('POST', `/v1/perfis/${q.id}/pin/redefinir`, { token: s.access_token, corpo: { codigo: c2, pin_novo: '343434' } })).dados.codigo, 'CODIGO_INCORRETO');
  // Assinatura vencida: não mexe no PIN (como renomear perfil); conferir continua (para escolher o perfil e pagar).
  n.nuvem.ctx.db.prepare("UPDATE contas SET status = 'atrasada', pago_ate = '2000-01-01' WHERE id = ?").run(s.conta.id);
  assert.equal((await definir({ pin_novo: '999999', senha: SENHA })).status, 402);
});
