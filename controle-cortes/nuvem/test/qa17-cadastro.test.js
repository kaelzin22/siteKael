'use strict';
// QA 17 — e-mail da empresa: cadastro só com o código do e-mail, contas antigas sem e-mail (EMAIL_PENDENTE) e troca
// do e-mail (só no principal, senha + código no e-mail novo, aviso no antigo).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { subirNuvem } = require('./ajuda');

const corpoCadastro = (n, extra = {}) => ({
  nome: 'Lavanderia', usuario: 'lav_' + crypto.randomBytes(3).toString('hex'), senha: 'segredo123', email: 'dono@lavanderia.com.br',
  device_id: n.novoDevice(), device_nome: 'PC-ESCRITORIO', device_so: 'Windows 11', ...extra,
});

test('cadastro: exige e-mail; a conta só existe depois do código; o 1º computador é o principal', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const c = corpoCadastro(n);
  for (const email of [undefined, '', 'sem-arroba', 'a@b', 'a b@c.com', 'x@y.com\r\nBcc: z@w.com', 'x'.repeat(250) + '@a.com']) {
    const r = await n.chamarCru('POST', '/v1/registrar', { corpo: { ...c, email } });
    assert.equal(r.status, 400, String(email));
    assert.equal(r.dados.codigo, 'EMAIL_INVALIDO');
  }
  const r = await n.chamarCru('POST', '/v1/registrar', { corpo: c });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.dados).sort(), ['cadastro_id', 'email_mascarado', 'expira_em']);
  assert.equal(r.dados.email_mascarado, 'd***@lavanderia.com.br');
  assert.ok(!JSON.stringify(r.dados).includes('dono@'), 'resposta não mostra o e-mail inteiro');
  assert.equal(n.nuvem.ctx.db.prepare('SELECT COUNT(*) AS n FROM contas WHERE usuario = ?').get(c.usuario).n, 0, 'conta ainda não existe');
  // Nada de código em texto no banco (só HMAC).
  const pend = n.nuvem.ctx.db.prepare('SELECT * FROM cadastros_pendentes WHERE id = ?').get(r.dados.cadastro_id);
  const codigo = n.ultimoCodigo('dono@lavanderia.com.br');
  assert.ok(!JSON.stringify(pend).includes(codigo));
  assert.match(pend.codigo_hash, /^[0-9a-f]{64}$/);
  // Entrar antes de confirmar: a conta não existe.
  assert.equal((await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario: c.usuario, senha: c.senha, device_id: c.device_id } })).dados.codigo, 'SENHA_INCORRETA');
  // Outro computador não confirma o cadastro deste.
  let x = await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r.dados.cadastro_id, codigo, device_id: n.novoDevice() } });
  assert.equal(x.status, 404);
  assert.equal(x.dados.codigo, 'CADASTRO_INVALIDO');
  x = await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r.dados.cadastro_id, codigo: '12345', device_id: c.device_id } });
  assert.equal(x.dados.codigo, 'DADOS_INVALIDOS');
  const s = await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r.dados.cadastro_id, codigo, device_id: c.device_id } });
  assert.equal(s.status, 200);
  assert.equal(s.dados.conta.usuario, c.usuario);
  assert.equal(s.dados.conta.email_mascarado, 'd***@lavanderia.com.br');
  assert.equal(s.dados.conta.email_verificado, true);
  assert.deepEqual(s.dados.aparelho, { id: s.dados.aparelho.id, nome: 'PC-ESCRITORIO', principal: true });
  // Reusar o código / o cadastro: não existe mais.
  x = await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r.dados.cadastro_id, codigo, device_id: c.device_id } });
  assert.equal(x.dados.codigo, 'CADASTRO_INVALIDO');
  // O 1º computador entra direto, sem aprovação.
  const e = await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario: c.usuario, senha: c.senha, device_id: c.device_id } });
  assert.equal(e.status, 200);
  assert.equal(e.dados.aparelho.principal, true);
  const lista = await n.chamarCru('GET', '/v1/aparelhos', { token: e.dados.access_token });
  assert.equal(lista.dados[0].so, 'Windows 11');
});

test('cadastro: 5 códigos errados invalidam; código vence em 15 min; reenviar troca o código; usuário existente', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const c = corpoCadastro(n, { email: 'a1@x.com.br' });
  const r = (await n.chamarCru('POST', '/v1/registrar', { corpo: c })).dados;
  const certo = n.ultimoCodigo('a1@x.com.br');
  const errado = certo === '000000' ? '111111' : '000000';
  const confirmar = (codigo, id = r.cadastro_id) => n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: id, codigo, device_id: c.device_id } });
  for (let i = 4; i >= 1; i--) {
    const x = await confirmar(errado);
    assert.equal(x.status, 400);
    assert.equal(x.dados.codigo, 'CODIGO_INCORRETO');
    assert.equal(x.dados.tentativas_restantes, i);
  }
  let x = await confirmar(errado);
  assert.equal(x.dados.tentativas_restantes, 0);
  x = await confirmar(certo);
  assert.equal(x.dados.codigo, 'CADASTRO_INVALIDO', 'depois de 5 erros nem o código certo vale');

  // Vencido (relógio da nuvem +16 min).
  const c2 = corpoCadastro(n, { email: 'a2@x.com.br' });
  const r2 = (await n.chamarCru('POST', '/v1/registrar', { corpo: c2 })).dados;
  const cod2 = n.ultimoCodigo('a2@x.com.br');
  n.relogio.deslocamentoMs = 16 * 60_000;
  x = await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r2.cadastro_id, codigo: cod2, device_id: c2.device_id } });
  assert.equal(x.dados.codigo, 'CODIGO_EXPIRADO');
  n.relogio.deslocamentoMs = 0;

  // Reenviar: o código antigo para de valer, o novo vale.
  const c3 = corpoCadastro(n, { email: 'a3@x.com.br' });
  const r3 = (await n.chamarCru('POST', '/v1/registrar', { corpo: c3 })).dados;
  const velho = n.ultimoCodigo('a3@x.com.br');
  x = await n.chamarCru('POST', '/v1/registrar/reenviar', { corpo: { cadastro_id: r3.cadastro_id, device_id: n.novoDevice() } });
  assert.equal(x.dados.codigo, 'CADASTRO_INVALIDO', 'outro computador não pede reenvio');
  x = await n.chamarCru('POST', '/v1/registrar/reenviar', { corpo: { cadastro_id: r3.cadastro_id, device_id: c3.device_id } });
  assert.equal(x.status, 200);
  assert.equal(n.emails('a3@x.com.br').length, 2);
  const novo = n.ultimoCodigo('a3@x.com.br');
  if (novo !== velho) {
    x = await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r3.cadastro_id, codigo: velho, device_id: c3.device_id } });
    assert.equal(x.dados.codigo, 'CODIGO_INCORRETO');
  }
  x = await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r3.cadastro_id, codigo: novo, device_id: c3.device_id } });
  assert.equal(x.status, 200);
  // Limite de reenvios do mesmo cadastro.
  const c4 = corpoCadastro(n, { email: 'a4@x.com.br' });
  const r4 = (await n.chamarCru('POST', '/v1/registrar', { corpo: c4 })).dados;
  for (let i = 0; i < 4; i++) assert.equal((await n.chamarCru('POST', '/v1/registrar/reenviar', { corpo: { cadastro_id: r4.cadastro_id, device_id: c4.device_id } })).status, 200);
  x = await n.chamarCru('POST', '/v1/registrar/reenviar', { corpo: { cadastro_id: r4.cadastro_id, device_id: c4.device_id } });
  assert.equal(x.status, 429);

  // Usuário já existente: recusado na hora, sem mandar e-mail.
  const antes = n.caixa.length;
  x = await n.chamarCru('POST', '/v1/registrar', { corpo: { ...corpoCadastro(n), usuario: c3.usuario.toUpperCase() } });
  assert.equal(x.dados.codigo, 'USUARIO_EXISTE');
  assert.equal(n.caixa.length, antes);
  // Dois cadastros pendentes do mesmo usuário: quem confirmar primeiro fica com ele.
  const d1 = corpoCadastro(n, { usuario: 'disputa', email: 'p1@x.com.br' });
  const d2 = corpoCadastro(n, { usuario: 'disputa', email: 'p2@x.com.br' });
  const p1 = (await n.chamarCru('POST', '/v1/registrar', { corpo: d1 })).dados;
  const p2 = (await n.chamarCru('POST', '/v1/registrar', { corpo: d2 })).dados;
  assert.equal((await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: p2.cadastro_id, codigo: n.ultimoCodigo('p2@x.com.br'), device_id: d2.device_id } })).status, 200);
  x = await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: p1.cadastro_id, codigo: n.ultimoCodigo('p1@x.com.br'), device_id: d1.device_id } });
  assert.equal(x.dados.codigo, 'USUARIO_EXISTE');
});

test('cadastro: limites por IP, por endereço de e-mail e por código', async (t) => {
  const n = await subirNuvem({ limiteRegistrar: 3, limiteEmailDestino: 2, limiteCodigoIp: 4 });
  t.after(() => n.fechar());
  assert.equal((await n.chamarCru('POST', '/v1/registrar', { corpo: corpoCadastro(n, { email: 'alvo@vitima.com' }) })).status, 200);
  assert.equal((await n.chamarCru('POST', '/v1/registrar', { corpo: corpoCadastro(n, { email: 'alvo@vitima.com' }) })).status, 200);
  const r = await n.chamarCru('POST', '/v1/registrar', { corpo: corpoCadastro(n, { email: 'ALVO@vitima.com' }) });
  assert.equal(r.status, 429, 'ninguém enche a caixa de outra pessoa');
  assert.equal(n.emails('alvo@vitima.com').length, 2);
  assert.equal((await n.chamarCru('POST', '/v1/registrar', { corpo: corpoCadastro(n) })).status, 429, 'limite por IP');
  for (let i = 0; i < 4; i++) await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: crypto.randomUUID(), codigo: '123456', device_id: n.novoDevice() } });
  assert.equal((await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: crypto.randomUUID(), codigo: '123456', device_id: n.novoDevice() } })).status, 429);
});

/** Conta "antiga" (de antes desta versão): sem e-mail e com computadores sem aprovação. */
async function contaAntiga(n) {
  const s = await n.registrar();
  const db = n.nuvem.ctx.db;
  db.prepare('UPDATE contas SET email = NULL, email_verificado_em = NULL WHERE id = ?').run(s.conta.id);
  db.prepare('UPDATE aparelhos SET aprovado_em = NULL, principal = 0 WHERE conta_id = ?').run(s.conta.id);
  const device = db.prepare('SELECT device_id FROM aparelhos WHERE conta_id = ?').get(s.conta.id).device_id;
  return { s, device };
}

test('conta antiga sem e-mail: EMAIL_PENDENTE no login; informar e confirmar o e-mail aprova este computador como principal', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const { s, device } = await contaAntiga(n);
  // A sessão antiga daquele computador deixa de valer (ele não foi aprovado).
  assert.equal((await n.chamarCru('GET', '/v1/eu', { token: s.access_token })).status, 401);
  assert.equal((await n.chamarCru('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: device } })).dados.codigo, 'SESSAO_INVALIDA');
  // Senha errada continua SENHA_INCORRETA (EMAIL_PENDENTE só depois da senha certa).
  assert.equal((await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha: 'errada', device_id: device } })).dados.codigo, 'SENHA_INCORRETA');
  const e = await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha: 'segredo123', device_id: device } });
  assert.equal(e.status, 403);
  assert.equal(e.dados.codigo, 'EMAIL_PENDENTE');
  assert.match(e.dados.token_email, /^[A-Za-z0-9_-]{43}$/);
  const tok = e.dados.token_email;
  // Token de outro computador / inválido.
  let x = await n.chamarCru('POST', '/v1/email/pendente', { corpo: { token_email: tok, device_id: n.novoDevice(), email: 'novo@empresa.com' } });
  assert.equal(x.dados.codigo, 'TOKEN_INVALIDO');
  x = await n.chamarCru('POST', '/v1/email/pendente', { corpo: { token_email: tok, device_id: device, email: 'ruim' } });
  assert.equal(x.dados.codigo, 'EMAIL_INVALIDO');
  x = await n.chamarCru('POST', '/v1/email/pendente', { corpo: { token_email: tok, device_id: device, email: 'novo@empresa.com' } });
  assert.equal(x.status, 200);
  assert.equal(x.dados.email_mascarado, 'n***@empresa.com');
  const codigo = n.ultimoCodigo('novo@empresa.com');
  x = await n.chamarCru('POST', '/v1/email/pendente/confirmar', { corpo: { token_email: tok, device_id: device, codigo: codigo === '000000' ? '000001' : '000000' } });
  assert.equal(x.dados.codigo, 'CODIGO_INCORRETO');
  x = await n.chamarCru('POST', '/v1/email/pendente/confirmar', { corpo: { token_email: tok, device_id: device, codigo } });
  assert.equal(x.status, 200, JSON.stringify(x.dados));
  assert.equal(x.dados.aparelho.principal, true);
  assert.equal(x.dados.conta.email_verificado, true);
  // Uso único.
  x = await n.chamarCru('POST', '/v1/email/pendente/confirmar', { corpo: { token_email: tok, device_id: device, codigo } });
  assert.equal(x.dados.codigo, 'TOKEN_INVALIDO');
  // Daqui em diante o login é normal.
  assert.equal((await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha: 'segredo123', device_id: device } })).status, 200);
});

test('conta antiga: token do e-mail pendente vence em 30 min e para de valer se a senha mudar', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const { s, device } = await contaAntiga(n);
  const entrar = () => n.chamarCru('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha: 'segredo123', device_id: device } });
  let tok = (await entrar()).dados.token_email;
  n.relogio.deslocamentoMs = 31 * 60_000;
  let x = await n.chamarCru('POST', '/v1/email/pendente', { corpo: { token_email: tok, device_id: device, email: 'a@b.com' } });
  assert.equal(x.dados.codigo, 'TOKEN_INVALIDO');
  n.relogio.deslocamentoMs = 0;
  tok = (await entrar()).dados.token_email;
  x = await n.chamarCru('POST', '/v1/email/pendente', { corpo: { token_email: tok, device_id: device, email: 'a@b.com' } });
  assert.equal(x.status, 200);
  n.nuvem.ctx.db.prepare("UPDATE contas SET senha_hash = 'scrypt$outra' WHERE id = ?").run(s.conta.id);
  x = await n.chamarCru('POST', '/v1/email/pendente/confirmar', { corpo: { token_email: tok, device_id: device, codigo: n.ultimoCodigo('a@b.com') } });
  assert.equal(x.dados.codigo, 'TOKEN_INVALIDO');
});

test('trocar o e-mail: só no principal, com a senha; código vai para o e-mail NOVO e o antigo recebe um aviso', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const principal = await n.registrar();
  const usuario = principal.conta.usuario;
  const antigo = n.emailDe(usuario);
  const outro = (await n.entrar(usuario, 'segredo123')).dados;
  assert.equal(outro.aparelho.principal, false);
  let x = await n.chamarCru('POST', '/v1/conta/email', { token: outro.access_token, corpo: { senha: 'segredo123', email: 'meu@casa.com' } });
  assert.equal(x.status, 403);
  assert.equal(x.dados.codigo, 'SO_PRINCIPAL');
  x = await n.chamarCru('POST', '/v1/conta/email', { token: principal.access_token, corpo: { senha: 'errada', email: 'novo@empresa.com' } });
  assert.equal(x.dados.codigo, 'SENHA_INCORRETA');
  x = await n.chamarCru('POST', '/v1/conta/email', { token: principal.access_token, corpo: { senha: 'segredo123', email: antigo } });
  assert.equal(x.dados.codigo, 'DADOS_INVALIDOS');
  x = await n.chamarCru('POST', '/v1/conta/email', { token: principal.access_token, corpo: { senha: 'segredo123', email: 'novo@empresa.com' } });
  assert.equal(x.status, 200);
  assert.equal(x.dados.email_mascarado, 'n***@empresa.com');
  const codigo = n.ultimoCodigo('novo@empresa.com');
  assert.equal(n.emails(antigo).filter((m) => /Código/.test(m.texto)).length, 1, 'o código NÃO vai para o antigo (só o do cadastro)');
  x = await n.chamarCru('POST', '/v1/conta/email/confirmar', { token: outro.access_token, corpo: { codigo } });
  assert.equal(x.dados.codigo, 'SO_PRINCIPAL');
  x = await n.chamarCru('POST', '/v1/conta/email/confirmar', { token: principal.access_token, corpo: { codigo } });
  assert.equal(x.status, 200);
  assert.equal(x.dados.conta.email_mascarado, 'n***@empresa.com');
  await new Promise((r) => setTimeout(r, 20));
  const aviso = n.emails(antigo).find((m) => /foi trocado/.test(m.assunto));
  assert.ok(aviso, 'aviso no e-mail antigo');
  assert.ok(aviso.texto.includes('n***@empresa.com') && !aviso.texto.includes('novo@empresa.com'));
  // Reuso do código.
  x = await n.chamarCru('POST', '/v1/conta/email/confirmar', { token: principal.access_token, corpo: { codigo } });
  assert.equal(x.dados.codigo, 'CODIGO_INCORRETO');
  // Aprovação de computador novo agora vai para o e-mail novo.
  const r = await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario, senha: 'segredo123', device_id: n.novoDevice() } });
  assert.equal(r.dados.codigo, 'APARELHO_AGUARDANDO');
  assert.equal(r.dados.email_mascarado, 'n***@empresa.com');
  assert.equal(n.caixa[n.caixa.length - 1].para, 'novo@empresa.com');
  // Trocar a senha avisa o e-mail da empresa (sem a senha).
  await n.chamarCru('POST', '/v1/conta/senha', { token: principal.access_token, corpo: { atual: 'segredo123', nova: 'senhanova99' } });
  await new Promise((res) => setTimeout(res, 20));
  const av = n.emails('novo@empresa.com').find((m) => /senha da sua conta/.test(m.assunto));
  assert.ok(av && !av.texto.includes('senhanova99'));
});
