'use strict';
// QA rodada 5 (auditoria final de segurança): pasta do app clonada, limites de senha com conferência
// assíncrona, servidor não trava conferindo senha, super admin com a senha padrão esquecido no banco.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { subirNuvem } = require('./ajuda');
const { criarNuvem } = require('../lib/app');
const cripto = require('../lib/cripto');
const contas = require('../lib/contas');

const entrar = (n, usuario, device_id, senha = 'segredo123') =>
  n.chamar('POST', '/v1/entrar', { corpo: { usuario, senha, device_id, device_nome: 'PC' } });

test('pasta do app copiada para outro PC (mesmo device_id): entrar num derruba a sessão do outro', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const d1 = n.novoDevice();
  const s = await n.registrar({ device_id: d1 });
  await n.liberar(s.conta.id);
  const original = (await entrar(n, s.conta.usuario, d1)).dados;
  assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: original.access_token })).status, 200);

  // "Clone": outro PC com o mesmo aparelho.json entra com a senha.
  const clone = await entrar(n, s.conta.usuario, d1);
  assert.equal(clone.status, 200);
  assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: clone.dados.access_token })).status, 200);
  // A sessão anterior deste "computador" morreu na hora (access e refresh): os dois não usam a conta juntos.
  assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: original.access_token })).status, 401);
  const ren = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: original.refresh_token, device_id: d1 } });
  assert.equal(ren.status, 401);
  // A sessão do registro (1ª deste device) também.
  assert.equal((await n.chamar('GET', '/v1/eu', { token: s.access_token })).status, 401);
  // Continua sendo 1 computador cadastrado.
  const lista = (await n.chamar('GET', '/v1/aparelhos', { token: clone.dados.access_token })).dados;
  assert.equal(lista.length, 1);
  // Outros computadores da conta não são afetados.
  const d2 = n.novoDevice();
  const outro = (await entrar(n, s.conta.usuario, d2)).dados;
  await entrar(n, s.conta.usuario, d1);
  assert.equal((await n.chamar('GET', '/v1/eu', { token: outro.access_token })).status, 200);
});

test('senha errada em rajada (pedidos simultâneos) não fura o limite por usuário nem por IP', async (t) => {
  const n = await subirNuvem({ limiteEntrarUsuario: 3, limiteEntrarErrosIp: 1000 });
  t.after(() => n.fechar());
  const s = await n.registrar();
  const r = await Promise.all(Array.from({ length: 12 }, () => entrar(n, s.conta.usuario, n.novoDevice(), 'errada!!')));
  const st = r.map((x) => x.status);
  assert.equal(st.filter((x) => x === 401).length, 3, 'só 3 senhas conferidas: ' + st);
  assert.equal(st.filter((x) => x === 429).length, 9);

  const n2 = await subirNuvem({ limiteEntrarUsuario: 1000, limiteEntrarErrosIp: 4 });
  t.after(() => n2.fechar());
  const s2 = await n2.registrar();
  const r2 = await Promise.all(Array.from({ length: 10 }, () => entrar(n2, s2.conta.usuario, n2.novoDevice(), 'errada!!')));
  assert.equal(r2.filter((x) => x.status === 401).length, 4);
});

test('logins certos simultâneos não são bloqueados (a tentativa contada antes é devolvida)', async (t) => {
  const n = await subirNuvem({ limiteEntrarUsuario: 2, limiteEntrarErrosIp: 2 });
  t.after(() => n.fechar());
  const s = await n.registrar();
  const devs = [n.novoDevice(), n.novoDevice()];
  for (let i = 0; i < 3; i++) {
    const r = await Promise.all(devs.map((d) => entrar(n, s.conta.usuario, d)));
    assert.deepEqual(r.map((x) => x.status), [200, 200]);
  }
  // Recusa que não é senha errada (limite de 5 computadores) também devolve a tentativa.
  for (const d of [n.novoDevice(), n.novoDevice(), n.novoDevice()]) await entrar(n, s.conta.usuario, d);
  for (let i = 0; i < 3; i++) assert.equal((await entrar(n, s.conta.usuario, n.novoDevice())).dados.codigo, 'LIMITE_APARELHOS');
  assert.equal((await entrar(n, s.conta.usuario, devs[0])).status, 200);
});

test('trocar senha e ações do admin: rajada de senhas erradas também respeita o limite', async (t) => {
  const n = await subirNuvem({ limiteSenhaConta: 2, limiteSenhaAdmin: 2 });
  t.after(() => n.fechar());
  const s = await n.registrar();
  const r = await Promise.all(Array.from({ length: 8 }, () =>
    n.chamar('POST', '/v1/conta/senha', { token: s.access_token, corpo: { atual: 'errada!!', nova: 'novasenha1' } })));
  assert.equal(r.filter((x) => x.status === 400).length, 2, r.map((x) => x.status).join());
  assert.equal(r.filter((x) => x.status === 429).length, 6);

  const adm = await n.entrarAdmin();
  const a = await Promise.all(Array.from({ length: 8 }, () =>
    n.chamar('PUT', '/v1/admin/clientes/' + s.conta.id, { token: adm.access_token, corpo: { acao: 'bloquear', senha: 'errada' } })));
  assert.equal(a.filter((x) => x.status === 400).length, 2, a.map((x) => x.status).join());
  assert.equal(a.filter((x) => x.status === 429).length, 6);
  // Senha certa do admin não gasta o limite.
  const n2 = await subirNuvem({ limiteSenhaAdmin: 1 });
  t.after(() => n2.fechar());
  const s2 = await n2.registrar();
  for (let i = 0; i < 3; i++) assert.equal((await n2.acaoAdmin(s2.conta.id, { acao: 'observacao', observacao: 'ok' + i })).status, 200);
});

test('conferir senha não trava o servidor (scrypt fora do event loop)', async () => {
  const hash = cripto.hashSenha('Senha forte 123!');
  assert.equal(await cripto.conferirSenhaAsync('Senha forte 123!', hash), true);
  assert.equal(await cripto.conferirSenhaAsync('senha forte 123!', hash), false);
  assert.equal(await cripto.conferirSenhaAsync(null, hash), false);
  assert.equal(await cripto.conferirSenhaAsync('x', 'scrypt$99999999$8$1$a$b'), false);
  const h2 = await cripto.hashSenhaAsync('outra senha');
  assert.equal(cripto.conferirSenha('outra senha', h2), true, 'formato igual ao da versão síncrona');
  await assert.rejects(cripto.hashSenhaAsync(''));

  const h = monitorEventLoopDelay({ resolution: 5 });
  h.enable();
  await Promise.all([1, 2, 3].map(() => cripto.conferirSenhaAsync('tentativa', hash)));
  h.disable();
  // Síncrono: cada conferência trava o event loop ~80 ms (3 seguidas ≈ 240 ms).
  assert.ok(h.max / 1e6 < 60, `event loop travou ${Math.round(h.max / 1e6)} ms`);
});

test('trocar senha: senha trocada em outro computador enquanto esta era conferida não é sobrescrita', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  const ctx = n.nuvem.ctx;
  const conta = ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(s.conta.id);
  const aparelho = ctx.db.prepare('SELECT * FROM aparelhos WHERE conta_id = ?').get(s.conta.id);
  const familia = ctx.db.prepare('SELECT familia FROM sessoes WHERE conta_id = ?').get(s.conta.id).familia;
  // Outro computador trocou a senha (o hash no banco mudou) depois que este pedido leu a conta.
  ctx.db.prepare('UPDATE contas SET senha_hash = ? WHERE id = ?').run(cripto.hashSenha('trocada-no-outro'), s.conta.id);
  await assert.rejects(contas.mudarSenha(ctx, { conta, aparelho, familia }, { atual: 'segredo123', nova: 'minhanova1' }),
    (e) => e.codigo === 'SENHA_INCORRETA');
  const depois = ctx.db.prepare('SELECT senha_hash FROM contas WHERE id = ?').get(s.conta.id).senha_hash;
  assert.equal(cripto.conferirSenha('trocada-no-outro', depois), true);
});

test('super admin antigo com a senha padrão (pública): avisa e, em produção, a nuvem não sobe', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-nuvem-adm-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const silencioso = (fn) => {
    const avisos = [];
    const log = console.log, warn = console.warn;
    console.log = () => {}; console.warn = (m) => avisos.push(String(m));
    try { return { r: fn(), avisos }; } finally { console.log = log; console.warn = warn; }
  };
  // 1ª vez: ligado sem ADMIN_USUARIO/ADMIN_SENHA (teste) → admin "mickael2254" com a senha padrão.
  // (QA 17: produção também exige e-mail e URL_PUBLICA — aqui um carteiro de teste e um endereço https.)
  const prod = { email: { enviar: async () => {} }, urlPublica: 'https://nuvem.teste' };
  const { r: n1 } = silencioso(() => criarNuvem({ dataDir, adminUsuario: 'mickael2254', adminSenha: 'mickael2254', adminPadrao: true }));
  await n1.fechar();
  // Depois o dono define as variáveis (outro usuário): o admin antigo continua lá com a senha pública.
  const { r: n2, avisos } = silencioso(() => criarNuvem({ dataDir, adminUsuario: 'dono', adminSenha: 'senha-forte-123', adminPadrao: false }));
  await n2.fechar();
  assert.ok(avisos.some((m) => /mickael2254.*senha padrão/.test(m)), avisos.join('\n'));

  const antes = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.throws(() => silencioso(() => criarNuvem({ dataDir, adminUsuario: 'dono', adminSenha: 'senha-forte-123', adminPadrao: false, ...prod })),
      /senha padrão/);
  } finally {
    if (antes === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = antes;
  }

  // Trocada a senha do admin antigo, sobe normalmente (também em produção).
  const { r: n3 } = silencioso(() => criarNuvem({ dataDir, adminUsuario: 'dono', adminSenha: 'senha-forte-123', adminPadrao: false }));
  n3.ctx.db.prepare("UPDATE contas SET senha_hash = ? WHERE usuario = 'mickael2254'").run(cripto.hashSenha('outra-senha-forte'));
  await n3.fechar();
  process.env.NODE_ENV = 'production';
  try {
    const { r: n4, avisos: av4 } = silencioso(() => criarNuvem({ dataDir, adminUsuario: 'dono', adminSenha: 'senha-forte-123', adminPadrao: false, ...prod }));
    await n4.fechar();
    assert.ok(!av4.some((m) => /senha padrão/.test(m)));
  } finally {
    if (antes === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = antes;
  }
});

test('endereço com milhares de "/" não trava o servidor (sem regex quadrática no caminho)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const inicio = process.hrtime.bigint();
  const r = await n.chamar('GET', '/x' + '/'.repeat(15000) + 'a');
  const ms = Number(process.hrtime.bigint() - inicio) / 1e6;
  assert.equal(r.status, 404);
  assert.ok(ms < 150, `levou ${Math.round(ms)} ms`);
  // Barra no fim continua aceita como antes.
  assert.equal((await n.chamar('GET', '/v1/')).status, 200);
  assert.equal((await n.chamar('GET', '/v1///')).dados.ok, true);
  assert.equal((await n.chamar('GET', '/v1/eu/')).status, 401);
});

test('resposta do login perdida na rede: o computador continua com a sessão antiga (só cai quando a nova é usada)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const d1 = n.novoDevice();
  const s = await n.registrar({ device_id: d1 });
  await n.liberar(s.conta.id);
  const antiga = (await entrar(n, s.conta.usuario, d1)).dados;
  assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: antiga.access_token })).status, 200);
  // Novo login gravado na nuvem, mas a resposta nunca chegou ao programa.
  const perdida = (await entrar(n, s.conta.usuario, d1)).dados;
  assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: antiga.access_token })).status, 200);
  const ren = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: antiga.refresh_token, device_id: d1 } });
  assert.equal(ren.status, 200, 'renovar a sessão antiga continua funcionando');
  assert.equal((await n.chamar('GET', '/v1/eu', { token: ren.dados.access_token })).status, 200);
  // Se a sessão nova for usada (clone), a antiga cai — inclusive o token renovado.
  assert.equal((await n.chamar('GET', '/v1/eu', { token: perdida.access_token })).status, 200);
  assert.equal((await n.chamar('GET', '/v1/eu', { token: ren.dados.access_token })).status, 401);
  assert.equal((await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: ren.dados.refresh_token, device_id: d1 } })).status, 401);
  assert.equal((await n.chamar('GET', '/v1/eu', { token: perdida.access_token })).status, 200);
  // Primeiro uso pela renovação também conta.
  const outra = (await entrar(n, s.conta.usuario, d1)).dados;
  const r2 = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: outra.refresh_token, device_id: d1 } });
  assert.equal(r2.status, 200);
  assert.equal((await n.chamar('GET', '/v1/eu', { token: perdida.access_token })).status, 401);
});
