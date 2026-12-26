'use strict';
// QA 20 (ataque às defesas da QA 17): perfil com PIN não pode ser renomeado nem excluído sem o PIN atual ou a senha
// da conta (excluir "Moacir" com PIN e criar outro "Moacir" sem PIN furava o PIN), e a caixa de saída de teste
// (GET /v1/dev/emails, com os códigos e os links) só responde a quem está no próprio computador.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');

async function contaComPin(t) {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const moacir = (await n.criarPerfil(s, 'Moacir')).dados;
  const katia = (await n.criarPerfil(s, 'Katia')).dados;
  const r = await n.chamar('PUT', `/v1/perfis/${moacir.id}/pin`, { token: s.access_token, corpo: { pin_novo: '135790' } });
  assert.equal(r.status, 200);
  // Outro computador da conta (quem está lá não sabe o PIN de Moacir).
  const outro = (await n.entrar(s.conta.usuario, 'segredo123')).dados;
  return { n, s, outro, moacir, katia };
}

test('perfil com PIN: excluir e criar de novo sem PIN (ou renomear) não fura o PIN', async (t) => {
  const { n, outro, moacir, katia } = await contaComPin(t);
  const tk = outro.access_token;
  // Sem prova: nada muda.
  let r = await n.chamar('DELETE', `/v1/perfis/${moacir.id}`, { token: tk });
  assert.equal(r.status, 400); assert.equal(r.dados.codigo, 'PIN_NECESSARIO');
  r = await n.chamar('PUT', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { nome: 'Moacir velho' } });
  assert.equal(r.status, 400); assert.equal(r.dados.codigo, 'PIN_NECESSARIO');
  r = await n.chamar('PUT', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { nome: 'Moacir velho', pin_atual: '', senha: '' } });
  assert.equal(r.dados.codigo, 'PIN_NECESSARIO');
  const perfis = (await n.chamar('GET', '/v1/perfis', { token: tk })).dados;
  assert.deepEqual(perfis.map((p) => [p.nome, p.tem_pin]), [['Moacir', true], ['Katia', false]]);
  // Perfil sem PIN continua sem pedir nada.
  r = await n.chamar('PUT', `/v1/perfis/${katia.id}`, { token: tk, corpo: { nome: 'Kátia' } });
  assert.equal(r.status, 200);
  // PIN errado conta na trava (a mesma de escolher o perfil): 5 → travado, nem o PIN certo passa.
  for (let i = 4; i >= 1; i--) {
    r = await n.chamar('DELETE', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { pin_atual: '000000' } });
    assert.equal(r.dados.codigo, 'PIN_INCORRETO'); assert.equal(r.dados.tentativas_restantes, i);
  }
  r = await n.chamar('PUT', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { nome: 'X', pin_atual: '000001' } });
  assert.equal(r.status, 423); assert.equal(r.dados.codigo, 'PERFIL_TRAVADO');
  r = await n.chamar('DELETE', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { pin_atual: '135790' } });
  assert.equal(r.dados.codigo, 'PERFIL_TRAVADO');
  r = await n.chamar('POST', `/v1/perfis/${moacir.id}/pin/conferir`, { token: tk, corpo: { pin: '135790' } });
  assert.equal(r.dados.codigo, 'PERFIL_TRAVADO');
  // Senha da conta errada / certa (o dono pode renomear e excluir mesmo com o perfil travado).
  r = await n.chamar('PUT', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { nome: 'Moacir S.', senha: 'errada!!' } });
  assert.equal(r.dados.codigo, 'SENHA_INCORRETA');
  r = await n.chamar('PUT', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { nome: 'Moacir S.', senha: 'segredo123' } });
  assert.equal(r.status, 200); assert.equal(r.dados.nome, 'Moacir S.'); assert.equal(r.dados.tem_pin, true);
  r = await n.chamar('DELETE', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { senha: 'segredo123' } });
  assert.equal(r.status, 200);
  assert.deepEqual((await n.chamar('GET', '/v1/perfis', { token: tk })).dados.map((p) => p.nome), ['Kátia']);
});

test('perfil com PIN: renomear/excluir com o PIN atual certo funciona e zera os erros', async (t) => {
  const { n, outro, moacir } = await contaComPin(t);
  const tk = outro.access_token;
  let r = await n.chamar('PUT', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { nome: 'Moacir', pin_atual: '000000' } });
  assert.equal(r.dados.tentativas_restantes, 4);
  r = await n.chamar('PUT', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { nome: 'Moacir Souza', pin_atual: '135790' } });
  assert.equal(r.status, 200); assert.equal(r.dados.nome, 'Moacir Souza');
  r = await n.chamar('POST', `/v1/perfis/${moacir.id}/pin/conferir`, { token: tk, corpo: { pin: '000000' } });
  assert.equal(r.dados.tentativas_restantes, 4, 'o PIN certo zerou os erros');
  r = await n.chamar('DELETE', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { pin_atual: '135790' } });
  assert.equal(r.status, 200);
  r = await n.chamar('DELETE', `/v1/perfis/${moacir.id}`, { token: tk, corpo: { pin_atual: '135790' } });
  assert.equal(r.status, 404);
});

test('caixa de saída de teste (GET /v1/dev/emails): só para conexão local direta, nunca por proxy', async (t) => {
  const n = await subirNuvem({ email: undefined, emailModo: 'arquivo' });
  t.after(() => n.fechar());
  assert.equal((await fetch(n.base + '/v1/dev/emails')).status, 200);
  for (const h of [{ 'X-Forwarded-For': '203.0.113.9' }, { Forwarded: 'for=203.0.113.9' }, { 'X-Real-IP': '203.0.113.9' }]) {
    const r = await fetch(n.base + '/v1/dev/emails', { headers: h });
    assert.equal(r.status, 404, JSON.stringify(h));
  }
});

test('e-mail da conta trocado: link "Permitir" e códigos de senha/PIN que foram para o e-mail ANTIGO param de valer', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const u = s.conta.usuario;
  const antigo = n.emailDe(u);
  const perfil = (await n.criarPerfil(s, 'Moacir')).dados;
  // Quem lê a caixa antiga (e sabe a senha) pede um computador novo, um código de senha e um de PIN.
  const devX = n.novoDevice();
  const ped = (await n.chamar('POST', '/v1/entrar', { cru: true, corpo: { usuario: u, senha: 'segredo123', device_id: devX, device_nome: 'PC-X' } })).dados;
  assert.equal(ped.codigo, 'APARELHO_AGUARDANDO');
  const linkVelho = n.ultimoLink(u);
  await n.chamar('POST', `/v1/perfis/${perfil.id}/pin/esqueci`, { token: s.access_token });
  const codPin = n.ultimoCodigo(antigo);
  await n.chamar('POST', '/v1/senha/esqueci', { corpo: { usuario: u } });
  await new Promise((r) => setTimeout(r, 30)); // envio em segundo plano
  const codSenha = n.ultimoCodigo(antigo);
  // O dono troca o e-mail no computador principal.
  assert.equal((await n.chamar('POST', '/v1/conta/email', { token: s.access_token, corpo: { senha: 'segredo123', email: 'novo@dono.com' } })).status, 200);
  assert.equal((await n.chamar('POST', '/v1/conta/email/confirmar', { token: s.access_token, corpo: { codigo: n.ultimoCodigo('novo@dono.com') } })).status, 200);
  assert.equal((await n.getLink(linkVelho)).status, 410);
  assert.equal((await n.postLink(linkVelho, 'permitir')).status, 410);
  const r = await n.chamar('POST', '/v1/aparelhos/pedido', { corpo: { pedido_id: ped.pedido_id, pedido_segredo: ped.pedido_segredo, device_id: devX } });
  assert.notEqual(r.dados.situacao, 'aprovado');
  assert.equal((await n.chamar('POST', '/v1/senha/redefinir', { corpo: { usuario: u, codigo: codSenha, nova: 'doAtacante1' } })).dados.codigo, 'CODIGO_INCORRETO');
  assert.equal((await n.chamar('POST', `/v1/perfis/${perfil.id}/pin/redefinir`, { token: s.access_token, corpo: { codigo: codPin, pin_novo: '111111' } })).dados.codigo, 'CODIGO_INCORRETO');
  // A senha continua a mesma; o fluxo novo (código no e-mail novo) funciona.
  assert.equal((await n.entrar(u, 'segredo123', devX)).status, 200);
});

test('senha trocada: o link "Trocar o computador principal" pedido antes não vale mais', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  const u = s.conta.usuario;
  const outro = (await n.entrar(u, 'segredo123')).dados;
  assert.equal(outro.aparelho.principal, false);
  assert.equal((await n.chamar('POST', '/v1/aparelhos/principal', { token: outro.access_token, corpo: { senha: 'segredo123' } })).status, 200);
  const link = n.ultimoLink(u, 'principal');
  assert.equal((await n.chamar('POST', '/v1/conta/senha', { token: s.access_token, corpo: { atual: 'segredo123', nova: 'senhaNova1' } })).status, 200);
  assert.equal((await n.postLink(link, 'confirmar')).status, 410);
  // E pelo "Esqueci minha senha" também.
  const de2 = (await n.entrar(u, 'senhaNova1')).dados;
  assert.equal((await n.chamar('POST', '/v1/aparelhos/principal', { token: de2.access_token, corpo: { senha: 'senhaNova1' } })).status, 200);
  const link2 = n.ultimoLink(u, 'principal');
  await n.chamar('POST', '/v1/senha/esqueci', { corpo: { usuario: u } });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal((await n.chamar('POST', '/v1/senha/redefinir', { corpo: { usuario: u, codigo: n.ultimoCodigo(n.emailDe(u)), nova: 'senhaNova2' } })).status, 200);
  assert.equal((await n.postLink(link2, 'confirmar')).status, 410);
  // O principal continua o do cadastro.
  const principais = n.nuvem.ctx.db.prepare('SELECT id FROM aparelhos WHERE conta_id = ? AND principal = 1').all(s.conta.id);
  assert.deepEqual(principais.map((a) => a.id), [s.aparelho.id]);
});
