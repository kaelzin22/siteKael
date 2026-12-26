'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');
const { verificarLicenca } = require('../lib/licenca');

test('autenticação, sessões e limites', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());

  await t.test('registrar cria conta pendente, sem perfis, com licença já expirada (formato da Sessão v3)', async () => {
    const s = await n.registrar({ nome: 'Lavanderia Boa Esperança' });
    assert.deepEqual(Object.keys(s).sort(), ['access_expira_em', 'access_token', 'aparelho', 'conta', 'licenca', 'perfis', 'refresh_token']);
    assert.deepEqual(Object.keys(s.conta).sort(), ['dias_restantes', 'em_teste', 'email_mascarado', 'email_verificado', 'estornado', 'id', 'licenca_ativa', 'nome', 'pago_ate', 'status', 'super_admin', 'teste_acabou', 'teste_ate', 'usuario']);
    assert.equal(s.aparelho.principal, true); // o computador do cadastro é o principal
    assert.equal(s.conta.nome, 'Lavanderia Boa Esperança');
    assert.equal(s.conta.status, 'pendente');
    assert.equal(s.conta.super_admin, false);
    assert.equal(s.conta.licenca_ativa, false);
    assert.equal(s.conta.pago_ate, null);
    assert.equal(s.conta.dias_restantes, null);
    assert.deepEqual(s.perfis, []);
    assert.match(s.refresh_token, /^[0-9a-f]{64}$/);
    const pub = require('node:fs').readFileSync(require('node:path').join(n.dataDir, 'licenca-publica.pem'), 'utf8');
    const lic = verificarLicenca(s.licenca, pub);
    assert.ok(lic);
    assert.ok(Date.parse(lic.valido_ate) <= Date.now());
  });

  await t.test('validações e usuário duplicado', async () => {
    let r = await n.chamar('POST', '/v1/registrar', { corpo: { nome: 'X', usuario: 'ab', senha: 'segredo123', device_id: n.novoDevice() } });
    assert.equal(r.status, 400);
    assert.equal(r.dados.codigo, 'DADOS_INVALIDOS');
    r = await n.chamar('POST', '/v1/registrar', { corpo: { nome: 'X', usuario: 'abc', senha: '123', device_id: n.novoDevice() } });
    assert.equal(r.dados.codigo, 'DADOS_INVALIDOS');
    r = await n.chamar('POST', '/v1/registrar', { corpo: { nome: 'X', usuario: 'ADMIN.TESTE', senha: 'segredo123', device_id: n.novoDevice() } });
    assert.equal(r.status, 409);
    assert.equal(r.dados.codigo, 'USUARIO_EXISTE');
    r = await n.chamar('POST', '/v1/registrar', { bruto: '{nao é json' });
    assert.equal(r.dados.codigo, 'JSON_INVALIDO');
    r = await n.chamar('POST', '/v1/registrar', { bruto: JSON.stringify({ nome: 'x'.repeat(200_000) }) });
    assert.equal(r.status, 413);
  });

  await t.test('entrar: senha errada, usuário inexistente, limite de 5 aparelhos', async () => {
    const s = await n.registrar();
    const usuario = s.conta.usuario;
    let r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario, senha: 'errada', device_id: n.novoDevice() } });
    assert.equal(r.status, 401);
    assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
    r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: 'naoexiste', senha: 'segredo123', device_id: n.novoDevice() } });
    assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
    // já tem 1 aparelho (do registro); mais 4 cabem (5 no total), o 6º não
    const d2 = n.novoDevice();
    for (const d of [d2, n.novoDevice(), n.novoDevice(), n.novoDevice()]) {
      r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario, senha: 'segredo123', device_id: d } });
      assert.equal(r.status, 200);
    }
    r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario, senha: 'segredo123', device_id: n.novoDevice() } });
    assert.equal(r.status, 403);
    assert.equal(r.dados.codigo, 'LIMITE_APARELHOS');
    // aparelho já conhecido continua entrando
    r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: usuario.toUpperCase(), senha: 'segredo123', device_id: d2 } });
    assert.equal(r.status, 200);
    // desconectar um computador (no principal) libera a vaga e derruba a sessão dele
    const lista = await n.chamar('GET', '/v1/aparelhos', { token: s.access_token });
    assert.equal(lista.dados.length, 5);
    const outro = lista.dados.find((a) => !a.este);
    const del = await n.chamar('DELETE', '/v1/aparelhos/' + outro.id, { token: s.access_token });
    assert.equal(del.status, 200);
    r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario, senha: 'segredo123', device_id: n.novoDevice() } });
    assert.equal(r.status, 200);
  });

  await t.test('renovar rotaciona e reuso de refresh antigo revoga a família', async () => {
    const device = n.novoDevice();
    const s = await n.registrar({ device_id: device });
    let r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: device } });
    assert.equal(r.status, 200);
    assert.notEqual(r.dados.refresh_token, s.refresh_token);
    const novo = r.dados;
    // device diferente não serve
    r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: 'f'.repeat(64), device_id: device } });
    assert.equal(r.dados.codigo, 'SESSAO_INVALIDA');
    // o dono segue com a sessão (usa o token novo)...
    r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: novo.refresh_token, device_id: device } });
    assert.equal(r.status, 200);
    const novo2 = r.dados;
    // ...e alguém reusa o antigo depois da janela de graça => roubo: revoga tudo
    n.relogio.deslocamentoMs = 60_000;
    r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: device } });
    assert.equal(r.status, 401);
    assert.equal(r.dados.codigo, 'SESSAO_REVOGADA');
    r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: novo2.refresh_token, device_id: device } });
    assert.equal(r.dados.codigo, 'SESSAO_INVALIDA');
    // o access token da família revogada também para de valer
    r = await n.chamar('GET', '/v1/eu', { token: novo2.access_token });
    assert.equal(r.status, 401);
    n.relogio.deslocamentoMs = 0;
  });

  await t.test('resposta da renovação perdida: tentar de novo minutos depois NÃO desloga', async () => {
    const device = n.novoDevice();
    const s = await n.registrar({ device_id: device });
    let r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: device } });
    assert.equal(r.status, 200); // esta resposta "se perdeu": o computador nunca recebeu o token novo
    n.relogio.deslocamentoMs = 5 * 60_000; // tenta de novo no próximo ciclo, bem depois da janela de 30 s
    r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: device } });
    assert.equal(r.status, 200);
    assert.equal((await n.chamar('GET', '/v1/eu', { token: r.dados.access_token })).status, 200);
    // segue normalmente com o token recebido
    r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: r.dados.refresh_token, device_id: device } });
    assert.equal(r.status, 200);
    // e o token antigo de novo, agora que o sucessor foi usado, é roubo
    n.relogio.deslocamentoMs = 10 * 60_000;
    r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: device } });
    assert.equal(r.dados.codigo, 'SESSAO_REVOGADA');
    n.relogio.deslocamentoMs = 0;
  });

  await t.test('reenvio do mesmo refresh logo após rotação (resposta perdida) é aceito', async () => {
    const device = n.novoDevice();
    const s = await n.registrar({ device_id: device });
    const a = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: device } });
    const b = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: device } });
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
  });

  await t.test('refresh com outro device_id revoga', async () => {
    const device = n.novoDevice();
    const s = await n.registrar({ device_id: device });
    let r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: n.novoDevice() } });
    assert.equal(r.status, 401);
    r = await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: s.refresh_token, device_id: device } });
    assert.equal(r.status, 401);
  });

  await t.test('sair revoga a sessão', async () => {
    const s = await n.registrar();
    let r = await n.chamar('POST', '/v1/sair', { token: s.access_token });
    assert.equal(r.status, 200);
    r = await n.chamar('GET', '/v1/eu', { token: s.access_token });
    assert.equal(r.dados.codigo, 'NAO_AUTENTICADO');
  });

  await t.test('conta: mudar nome e senha (revoga as outras sessões da conta)', async () => {
    const s = await n.registrar();
    let r = await n.chamar('PUT', '/v1/conta', { token: s.access_token, corpo: { nome: 'Novo Nome' } });
    assert.equal(r.status, 200);
    assert.equal(r.dados.conta.nome, 'Novo Nome');
    r = await n.chamar('PUT', '/v1/conta', { token: s.access_token, corpo: { nome: '' } });
    assert.equal(r.dados.codigo, 'DADOS_INVALIDOS');
    const outra = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha: 'segredo123', device_id: n.novoDevice() } });
    r = await n.chamar('POST', '/v1/conta/senha', { token: s.access_token, corpo: { atual: 'errada', nova: 'outrasenha' } });
    assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
    r = await n.chamar('POST', '/v1/conta/senha', { token: s.access_token, corpo: { atual: 'segredo123', nova: 'outrasenha' } });
    assert.equal(r.status, 200);
    assert.equal((await n.chamar('GET', '/v1/eu', { token: outra.dados.access_token })).status, 401);
    assert.equal((await n.chamar('GET', '/v1/eu', { token: s.access_token })).status, 200);
    r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha: 'segredo123', device_id: n.novoDevice() } });
    assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
    r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha: 'outrasenha', device_id: n.novoDevice() } });
    assert.equal(r.status, 200);
    // rotas antigas (v2) não existem mais
    assert.equal((await n.chamar('PUT', '/v1/perfil', { token: s.access_token, corpo: { nome: 'x' } })).status, 404);
    assert.equal((await n.chamar('POST', '/v1/perfil/senha', { token: s.access_token, corpo: {} })).status, 404);
  });

  await t.test('super admin semeado: conta interna ativa e licença de 30 dias', async () => {
    const adm = await n.entrarAdmin();
    assert.equal(adm.conta.super_admin, true);
    assert.equal(adm.conta.status, 'ativa');
    assert.equal(adm.conta.licenca_ativa, true);
    assert.deepEqual(adm.perfis.map((p) => p.nome), ['Administrador']);
    const pub = require('node:fs').readFileSync(require('node:path').join(n.dataDir, 'licenca-publica.pem'), 'utf8');
    const lic = verificarLicenca(adm.licenca, pub);
    assert.ok(Date.parse(lic.valido_ate) > Date.now() + 29 * 86400_000);
  });

  await t.test('token adulterado é recusado', async () => {
    const s = await n.registrar();
    const r = await n.chamar('GET', '/v1/eu', { token: s.access_token.slice(0, -2) + 'AA' });
    assert.equal(r.status, 401);
  });
});

test('limite de tentativas em /v1/entrar', async (t) => {
  const n = await subirNuvem({ limiteEntrarErrosIp: 3 });
  t.after(() => n.fechar());
  const codigos = [];
  for (let i = 0; i < 5; i++) {
    const r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: 'ninguem', senha: 'x', device_id: n.novoDevice() } });
    codigos.push(r.status);
  }
  assert.deepEqual(codigos, [401, 401, 401, 429, 429]);
});

test('logins certos não contam no limite por IP (clientes atrás do mesmo IP)', async (t) => {
  const n = await subirNuvem({ limiteEntrarErrosIp: 3 });
  t.after(() => n.fechar());
  const s = await n.registrar();
  const usuario = (await n.chamar('GET', '/v1/eu', { token: s.access_token })).dados.conta.usuario;
  const device = n.novoDevice();
  for (let i = 0; i < 10; i++) {
    const r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario, senha: 'segredo123', device_id: device } });
    assert.equal(r.status, 200);
    assert.notEqual(r.status, 429, 'login certo não pode ser bloqueado');
  }
});
