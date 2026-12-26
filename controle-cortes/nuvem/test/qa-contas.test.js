'use strict';
// QA de contas, login, perfis e computadores (casos encontrados nos testes de mesa).
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');

test('registro e login: usuário único sem diferenciar maiúsculas, validações, nada abre sem senha', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const reg = (extra) => n.chamar('POST', '/v1/registrar', { corpo: { nome: 'Lavanderia', usuario: 'LavBoa', senha: 'segredo1', device_id: n.novoDevice(), ...extra } });
  assert.equal((await reg()).status, 200);
  for (const usuario of ['LavBoa', 'lavboa', 'LAVBOA']) {
    const r = await reg({ usuario });
    assert.equal(r.status, 409, usuario);
    assert.equal(r.dados.codigo, 'USUARIO_EXISTE');
  }
  for (const extra of [{ usuario: 'ab' }, { usuario: 'a'.repeat(41) }, { usuario: 'joão1' }, { usuario: 'jo ao' }, { usuario: 123 },
    { usuario: 'ok1', senha: '12345' }, { usuario: 'ok2', senha: 'a'.repeat(201) }, { usuario: 'ok3', nome: '   ' },
    { usuario: 'ok4', nome: 'x'.repeat(81) }, { usuario: 'ok5', senha: undefined }]) {
    const r = await reg(extra);
    assert.equal(r.status, 400, JSON.stringify(extra));
    assert.equal(r.dados.codigo, 'DADOS_INVALIDOS');
  }
  // login: só com a senha certa (sem senha, tipos estranhos, conta inexistente → mesma resposta)
  for (const corpo of [{ senha: 'errada1' }, { senha: '' }, {}, { senha: null }, { senha: ['segredo1'] }, { senha: true }, { usuario: 'naoexiste', senha: 'segredo1' }]) {
    const r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: 'lavboa', device_id: n.novoDevice(), ...corpo } });
    assert.equal(r.status, 401, JSON.stringify(corpo));
    assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
  }
  assert.equal((await n.chamar('POST', '/v1/entrar', { corpo: { usuario: 'LAVBOA', senha: 'segredo1', device_id: n.novoDevice() } })).status, 200);
});

test('perfis: nome repetido não depende de maiúsculas, acentos, espaços nem caracteres invisíveis', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const kat = await n.criarPerfil(s, 'Kátia');
  assert.equal(kat.status, 200);
  for (const nome of ['katia', 'KATIA', 'Katia', ' kátia ', 'Ka\u0301tia', 'Ká\u200btia', '\u202eKátia', 'Kátia\u00a0']) {
    const r = await n.criarPerfil(s, nome);
    assert.equal(r.status, 409, JSON.stringify(nome));
    assert.equal(r.dados.codigo, 'PERFIL_EXISTE');
  }
  // invisíveis são tirados do nome gravado; NFD vira NFC
  const jo = await n.criarPerfil(s, 'Jo\u0301\u200bse\u0301');
  assert.equal(jo.status, 200);
  assert.equal(jo.dados.nome, 'Jósé'.normalize('NFC'));
  assert.equal((await n.criarPerfil(s, '\u200b\u200b')).dados.codigo, 'DADOS_INVALIDOS');
  // renomear para um nome que já existe (sem acento) → PERFIL_EXISTE; para a mesma pessoa com outra caixa → ok
  const ren = await n.chamar('PUT', '/v1/perfis/' + jo.dados.id, { token: s.access_token, corpo: { nome: 'KATIA' } });
  assert.equal(ren.dados.codigo, 'PERFIL_EXISTE');
  const ren2 = await n.chamar('PUT', '/v1/perfis/' + kat.dados.id, { token: s.access_token, corpo: { nome: 'KÁTIA' } });
  assert.equal(ren2.status, 200);
  // 3º ok, 4º → LIMITE_PERFIS
  assert.equal((await n.criarPerfil(s, 'Moacir')).status, 200);
  const quarto = await n.criarPerfil(s, 'Mikael');
  assert.equal(quarto.status, 403);
  assert.equal(quarto.dados.codigo, 'LIMITE_PERFIS');
});

test('limite de login por usuário: só senhas erradas contam (abrir a conta várias vezes não bloqueia)', async (t) => {
  const n = await subirNuvem({ limiteEntrarUsuario: 3 });
  t.after(() => n.fechar());
  const s = await n.registrar();
  const entrar = (senha) => n.chamar('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha, device_id: n.novoDevice() } });
  const dev = n.novoDevice();
  for (let i = 0; i < 6; i++) {
    const r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha: 'segredo123', device_id: dev } });
    assert.equal(r.status, 200, 'login certo nº ' + (i + 1));
  }
  for (let i = 0; i < 3; i++) assert.equal((await entrar('errada' + i)).status, 401);
  const r = await entrar('errada9');
  assert.equal(r.status, 429);
  assert.equal(r.dados.codigo, 'MUITAS_TENTATIVAS');
});

test('computadores: 5 no máximo, o mesmo entrando de novo não conta, removido perde o acesso na hora', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const d1 = n.novoDevice(), d2 = n.novoDevice(), d3 = n.novoDevice(), d4 = n.novoDevice(), d5 = n.novoDevice(), d6 = n.novoDevice();
  const s1 = await n.registrar({ device_id: d1 });
  await n.liberar(s1.conta.id);
  const entrar = (d) => n.chamar('POST', '/v1/entrar', { corpo: { usuario: s1.conta.usuario, senha: 'segredo123', device_id: d, device_nome: 'PC ' + d.slice(0, 4) } });
  assert.equal((await entrar(d2)).status, 200);
  const s3 = (await entrar(d3)).dados;
  assert.equal((await entrar(d4)).status, 200);
  assert.equal((await entrar(d5)).status, 200);
  const sexto = await entrar(d6);
  assert.equal(sexto.status, 403);
  assert.equal(sexto.dados.codigo, 'LIMITE_APARELHOS');
  assert.match(sexto.dados.erro, /5 computadores/);
  const s1b = await entrar(d1);
  assert.equal(s1b.status, 200, 'o mesmo computador entrando de novo não conta como novo');
  // (entrar de novo no mesmo computador encerra a sessão anterior dele — ver qa5-seguranca.test.js)
  const tk = s1b.dados.access_token;
  const lista = (await n.chamar('GET', '/v1/aparelhos', { token: tk })).dados;
  assert.equal(lista.length, 5);
  const a3 = lista.find((a) => a.nome === 'PC ' + d3.slice(0, 4));
  assert.equal((await n.chamar('DELETE', '/v1/aparelhos/' + a3.id, { token: tk })).status, 200);
  assert.equal((await n.chamar('GET', '/v1/eu', { token: s3.access_token })).status, 401);
  assert.equal((await n.chamar('GET', '/v1/sync?desde=0', { token: s3.access_token })).status, 401);
  assert.equal((await n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: s3.refresh_token, device_id: d3 } })).status, 401);
  assert.equal((await entrar(d6)).status, 200, 'a vaga liberada pode ser usada por outro computador');
});
