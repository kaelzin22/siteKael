'use strict';
// v3: perfis (até 3 por conta, só nome, sem senha), registro de quem fez e login sempre com senha.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem, novoCorte } = require('./ajuda');

test('perfis da conta', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());

  await t.test('criar perfil exige licença ativa (conta pendente não cria)', async () => {
    const s = await n.registrar();
    const r = await n.criarPerfil(s, 'Moacir');
    assert.equal(r.status, 402);
    assert.equal(r.dados.codigo, 'ASSINATURA_INATIVA');
  });

  await t.test('até 3 perfis, só com nome (sem senha nem usuário), nomes únicos na conta', async () => {
    const s = await n.registrar({ nome: 'Lavanderia Boa Esperança' });
    await n.liberar(s.conta.id);
    const criados = [];
    for (const nome of ['Moacir', 'Mikael', 'Kátia']) {
      const r = await n.criarPerfil(s, nome);
      assert.equal(r.status, 200, JSON.stringify(r.dados));
      assert.deepEqual(Object.keys(r.dados).sort(), ['criado_em', 'id', 'nome', 'tem_pin']);
      criados.push(r.dados);
    }
    let r = await n.criarPerfil(s, 'Quarto');
    assert.equal(r.status, 403);
    assert.equal(r.dados.codigo, 'LIMITE_PERFIS');
    // campos extras (senha, usuario) são ignorados: perfil não tem senha
    r = await n.chamar('GET', '/v1/perfis', { token: s.access_token });
    assert.deepEqual(r.dados.map((p) => p.nome), ['Moacir', 'Mikael', 'Kátia']);
    assert.ok(r.dados.every((p) => !('senha' in p) && !('senha_hash' in p) && !('usuario' in p)));
    const colunas = n.nuvem.ctx.db.prepare("SELECT name FROM pragma_table_info('perfis')").all().map((c) => c.name);
    assert.ok(!colunas.some((c) => /senha|usuario/.test(c)), 'tabela de perfis não guarda senha nem usuário');
    // /v1/eu e a Sessão trazem os perfis
    r = await n.chamar('GET', '/v1/eu', { token: s.access_token });
    assert.deepEqual(r.dados.perfis.map((p) => p.nome), ['Moacir', 'Mikael', 'Kátia']);
    const outra = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: s.conta.usuario, senha: 'segredo123', device_id: n.novoDevice() } });
    assert.equal(outra.dados.perfis.length, 3);
    // não dá para entrar "no perfil" sem a senha da conta
    r = await n.chamar('POST', '/v1/entrar', { corpo: { usuario: 'Moacir', senha: '', device_id: n.novoDevice() } });
    assert.equal(r.status, 401);

    // renomear: nome repetido (sem diferenciar maiúsculas) → PERFIL_EXISTE
    r = await n.chamar('PUT', '/v1/perfis/' + criados[0].id, { token: s.access_token, corpo: { nome: 'MIKAEL' } });
    assert.equal(r.status, 409);
    assert.equal(r.dados.codigo, 'PERFIL_EXISTE');
    r = await n.chamar('PUT', '/v1/perfis/' + criados[0].id, { token: s.access_token, corpo: { nome: 'moacir' } });
    assert.equal(r.status, 200, 'renomear para o próprio nome (outra caixa) pode');
    r = await n.chamar('PUT', '/v1/perfis/' + criados[0].id, { token: s.access_token, corpo: { nome: 'Moacir Silva' } });
    assert.equal(r.dados.nome, 'Moacir Silva');
    r = await n.chamar('PUT', '/v1/perfis/' + criados[0].id, { token: s.access_token, corpo: { nome: 'x'.repeat(41) } });
    assert.equal(r.dados.codigo, 'DADOS_INVALIDOS');

    // excluir libera a vaga; nome repetido na criação também é recusado
    r = await n.chamar('DELETE', '/v1/perfis/' + criados[2].id, { token: s.access_token });
    assert.equal(r.status, 200);
    r = await n.criarPerfil(s, 'mikael');
    assert.equal(r.dados.codigo, 'PERFIL_EXISTE');
    r = await n.criarPerfil(s, 'Kátia');
    assert.equal(r.status, 200);
    r = await n.chamar('DELETE', '/v1/perfis/' + criados[2].id, { token: s.access_token });
    assert.equal(r.status, 404);
  });

  await t.test('outra conta não mexe nos perfis da primeira', async () => {
    const a = await n.registrar();
    const b = await n.registrar();
    await n.liberar(a.conta.id);
    await n.liberar(b.conta.id);
    const p = (await n.criarPerfil(a, 'Ana')).dados;
    let r = await n.chamar('PUT', '/v1/perfis/' + p.id, { token: b.access_token, corpo: { nome: 'Hacker' } });
    assert.equal(r.status, 404);
    r = await n.chamar('DELETE', '/v1/perfis/' + p.id, { token: b.access_token });
    assert.equal(r.status, 404);
    assert.deepEqual((await n.chamar('GET', '/v1/perfis', { token: b.access_token })).dados, []);
    assert.equal((await n.chamar('GET', '/v1/perfis', { token: a.access_token })).dados[0].nome, 'Ana');
  });

  await t.test('conta vencida ou bloqueada não cria/renomeia/exclui perfis', async () => {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    const p = (await n.criarPerfil(s, 'Ana')).dados;
    await n.acaoAdmin(s.conta.id, { acao: 'bloquear' });
    assert.equal((await n.criarPerfil(s, 'Bia')).dados.codigo, 'ASSINATURA_INATIVA');
    assert.equal((await n.chamar('PUT', '/v1/perfis/' + p.id, { token: s.access_token, corpo: { nome: 'X' } })).dados.codigo, 'ASSINATURA_INATIVA');
    assert.equal((await n.chamar('DELETE', '/v1/perfis/' + p.id, { token: s.access_token })).dados.codigo, 'ASSINATURA_INATIVA');
    // listar continua permitido (a tela de pagamento pode mostrar)
    assert.equal((await n.chamar('GET', '/v1/perfis', { token: s.access_token })).status, 200);
  });

  await t.test('registro de quem fez: entrada_por, saida_por e alterado_por com o nome do perfil', async () => {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    const c = novoCorte({ entrada_por: 'Moacir', alterado_por: 'Moacir' });
    await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [c] } });
    const baixa = { ...c, data_saida: '2026-12-10', saida_por: 'Kátia', alterado_por: 'Kátia', alterado_em: new Date(Date.now() + 1000).toISOString() };
    await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [baixa] } });
    const r = await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token });
    assert.equal(r.dados.cortes[0].entrada_por, 'Moacir');
    assert.equal(r.dados.cortes[0].saida_por, 'Kátia');
    assert.equal(r.dados.cortes[0].alterado_por, 'Kátia');
    // nome de perfil tem no máximo 40 caracteres
    const longo = await n.chamar('POST', '/v1/sync', { token: s.access_token, corpo: { mudancas: [novoCorte({ alterado_por: 'x'.repeat(41) })] } });
    assert.equal(longo.dados.rejeitadas.length, 1);
  });
});
