'use strict';
// QA 23 (confirmação antes do lançamento): ataque ao que mudou nas rodadas 20-22.
// - Na Render (RENDER=true) sem NODE_ENV=production a nuvem subia como "desenvolvimento": super admin de senha
//   pública, rota de simular pagamento ligada (qualquer um se liberava) e e-mails num arquivo do servidor.
// - Na Render sem CONFIAR_PROXY/CABECALHO_IP: todos os clientes dividiam os limites por IP (o do proxy).
// - CABECALHO_IP: o cliente manda o mesmo cabeçalho; se o proxy acrescenta o dele, o 1º item era o forjado.
// - Caixa de saída de teste com CONFIAR_PROXY=1: um proxy local sem X-Forwarded-For fazia todo pedido parecer local.
// - Trocar a senha (logado) não apagava o código de "Esqueci minha senha" já enviado (desfazia a troca).
// - Renovar: computador bloqueado em OUTRA conta aparecia como "bloqueado pelo computador principal" desta.
// - Perfil com PIN: mesmo nome, PIN tirado no meio do pedido, excluir o último perfil.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { criarNuvem } = require('../lib/app');
const contas = require('../lib/contas');
const { subirNuvem } = require('./ajuda');

function comEnv(vars, fn) {
  const antes = {};
  for (const [k, v] of Object.entries(vars)) { antes[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const restaurar = () => { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  try { const r = fn(); if (r && typeof r.then === 'function') return r.finally(restaurar); restaurar(); return r; } catch (e) { restaurar(); throw e; }
}
const silencioso = (fn) => { const l = console.log, w = console.warn; console.log = () => {}; console.warn = () => {}; try { return fn(); } finally { console.log = l; console.warn = w; } };
const pastas = [];
const pasta = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa23-')); pastas.push(d); return d; };
test.after(() => { for (const d of pastas) fs.rmSync(d, { recursive: true, force: true }); });

const SEM_PROD = { NODE_ENV: undefined, ASAAS_API_KEY: undefined, ADMIN_USUARIO: undefined, ADMIN_SENHA: undefined, DATA_DIR: undefined, CONFIAR_PROXY: undefined, CABECALHO_IP: undefined, HOST: undefined };

test('Render sem NODE_ENV=production: é produção (não sobe com admin padrão, sem DATA_DIR ou sem o IP do proxy; sem simular pagamento)', async (t) => {
  // Admin de senha pública: não sobe.
  comEnv({ ...SEM_PROD, RENDER: 'true' }, () => {
    assert.throws(() => silencioso(() => criarNuvem({ dataDir: pasta() })), /ADMIN_USUARIO/);
  });
  const prod = { adminUsuario: 'dono', adminSenha: 'senha-forte-123', adminPadrao: false, urlPublica: 'https://nuvem.x', email: { enviar: async () => {} } };
  // Sem DATA_DIR (pasta do programa, apagada a cada atualização): não sobe.
  comEnv({ ...SEM_PROD, RENDER: 'true' }, () => {
    assert.throws(() => silencioso(() => criarNuvem({ ...prod })), /DATA_DIR/);
  });
  // Sem CONFIAR_PROXY / CABECALHO_IP: não sobe.
  comEnv({ ...SEM_PROD, RENDER: 'true', CONFIAR_PROXY: undefined, CABECALHO_IP: undefined }, () => {
    assert.throws(() => silencioso(() => criarNuvem({ ...prod, dataDir: pasta() })), /CONFIAR_PROXY/);
  });
  comEnv({ ...SEM_PROD, RENDER: 'true', CONFIAR_PROXY: '1', CABECALHO_IP: undefined }, () => {
    assert.throws(() => silencioso(() => criarNuvem({ ...prod, dataDir: pasta() })), /CABECALHO_IP/);
  });
  // Tudo certo: sobe, em produção, sem a rota de simular pagamento.
  const n = comEnv({ ...SEM_PROD, RENDER: 'true', CONFIAR_PROXY: '1', CABECALHO_IP: 'true-client-ip' }, () => silencioso(() => criarNuvem({ ...prod, dataDir: pasta() })));
  t.after(() => n.fechar());
  assert.equal(n.ctx.producao, true);
  assert.equal(n.ctx.modoTeste, false);
  assert.equal(n.ctx.config.host, '0.0.0.0');
  const porta = await n.escutar(0, '127.0.0.1');
  const r = await fetch(`http://127.0.0.1:${porta}/v1/pagamento/simular`, { method: 'POST', headers: { 'True-Client-IP': '200.1.1.1' } });
  assert.equal(r.status, 404);
  // Fora da Render nada muda (desenvolvimento continua com o modo teste).
  const dev = comEnv({ ...SEM_PROD, RENDER: undefined }, () => silencioso(() => criarNuvem({ dataDir: pasta(), email: { enviar: async () => {} } })));
  assert.equal(dev.ctx.producao, false);
  assert.equal(dev.ctx.modoTeste, true);
  dev.ctx.db.close();
});

/** POST cru com cabeçalhos repetidos (o fetch junta; aqui vão como linhas separadas, como um cliente pode mandar). */
function postCru(porta, rota, corpo, headers) {
  return new Promise((resolve, reject) => {
    const dados = JSON.stringify(corpo);
    const req = http.request({ host: '127.0.0.1', port: porta, path: rota, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(dados), ...headers } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, dados: JSON.parse(b) }));
    });
    req.on('error', reject);
    req.end(dados);
  });
}

test('CABECALHO_IP: o cliente não fura o limite mandando o mesmo cabeçalho antes do proxy (vale o ÚLTIMO item)', async (t) => {
  const n = await subirNuvem({ confiarProxy: true, cabecalhoIp: 'true-client-ip', limiteEntrarErrosIp: 3 });
  t.after(() => n.fechar());
  const errar = (headers) => postCru(n.porta, '/v1/entrar', { usuario: 'ninguem', senha: 'errada123', device_id: n.novoDevice() }, { 'X-Forwarded-For': '10.0.0.9', ...headers });
  // O atacante (IP real 200.9.9.9) troca o valor forjado a cada pedido; o proxy acrescenta o IP real.
  for (let i = 0; i < 3; i++) assert.equal((await errar({ 'True-Client-IP': [`1.1.1.${i}`, '200.9.9.9'] })).dados.codigo, 'SENHA_INCORRETA');
  assert.equal((await errar({ 'True-Client-IP': ['1.1.1.99', '200.9.9.9'] })).dados.codigo, 'MUITAS_TENTATIVAS');
  // Mesmo numa linha só ("forjado, real").
  assert.equal((await errar({ 'True-Client-IP': '7.7.7.7, 200.9.9.9' })).dados.codigo, 'MUITAS_TENTATIVAS');
  // Outro cliente não é afetado.
  assert.equal((await errar({ 'True-Client-IP': '200.8.8.8' })).dados.codigo, 'SENHA_INCORRETA');
});

test('caixa de saída de teste com CONFIAR_PROXY=1: nunca é "local" (proxy na mesma máquina sem X-Forwarded-For)', async (t) => {
  const n = await subirNuvem({ email: null, confiarProxy: true });
  t.after(() => n.fechar());
  assert.equal((await fetch(n.base + '/v1/dev/emails')).status, 404);
  const n2 = await subirNuvem({ email: null });
  t.after(() => n2.fechar());
  assert.equal((await fetch(n2.base + '/v1/dev/emails')).status, 200, 'sem proxy, do próprio computador, continua');
});

test('trocar a senha (logado) apaga o código de "Esqueci minha senha" já enviado', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  const usuario = s.conta.usuario;
  let r = await n.chamar('POST', '/v1/senha/esqueci', { corpo: { usuario } });
  assert.equal(r.status, 200);
  const codigo = n.ultimoCodigo(n.emailDe(usuario));
  r = await n.chamar('POST', '/v1/conta/senha', { token: s.access_token, corpo: { atual: 'segredo123', nova: 'senhaNova456' } });
  assert.equal(r.status, 200);
  // Quem tinha o código (caixa de e-mail lida por outro) não desfaz a troca.
  r = await n.chamar('POST', '/v1/senha/redefinir', { corpo: { usuario, codigo, nova: 'doAtacante789' } });
  assert.equal(r.status, 400); assert.equal(r.dados.codigo, 'CODIGO_INCORRETO');
  assert.equal(n.nuvem.ctx.db.prepare("SELECT COUNT(*) AS n FROM codigos WHERE conta_id = ? AND finalidade = 'senha'").get(s.conta.id).n, 0);
  // A senha nova vale; a do "atacante", não.
  assert.equal((await n.entrar(usuario, 'senhaNova456')).status, 200);
  assert.equal((await n.entrar(usuario, 'doAtacante789')).dados.codigo, 'SENHA_INCORRETA');
});

test('renovar: computador bloqueado em OUTRA conta não aparece como bloqueado nesta (com o usuário no pedido)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const a = await n.registrar();
  const b = await n.registrar();
  const d = n.novoDevice();
  const naA = (await n.entrar(a.conta.usuario, 'segredo123', d)).dados;
  const naB = (await n.entrar(b.conta.usuario, 'segredo123', d)).dados;
  assert.ok(naA.refresh_token && naB.refresh_token);
  const idEm = async (sessao) => (await n.chamar('GET', '/v1/eu', { token: sessao.access_token })).dados.aparelho.id;
  const idA = await idEm(naA), idB = await idEm(naB);
  // Na conta B o principal BLOQUEIA o computador; na conta A o principal só o REMOVE.
  assert.equal((await n.chamar('POST', `/v1/aparelhos/${idB}/bloquear`, { token: b.access_token })).status, 200);
  assert.equal((await n.chamar('DELETE', `/v1/aparelhos/${idA}`, { token: a.access_token })).status, 200);
  const renovar = (sessao, usuario) => n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: sessao.refresh_token, device_id: d, ...(usuario ? { usuario } : {}) } });
  let r = await renovar(naA, a.conta.usuario);
  assert.equal(r.status, 401); assert.equal(r.dados.codigo, 'SESSAO_INVALIDA', 'na conta A ele foi removido, não bloqueado');
  r = await renovar(naA, a.conta.usuario.toUpperCase());
  assert.equal(r.dados.codigo, 'SESSAO_INVALIDA');
  r = await renovar(naB, b.conta.usuario);
  assert.equal(r.dados.codigo, 'APARELHO_BLOQUEADO');
  r = await renovar(naB, b.conta.usuario.toUpperCase());
  assert.equal(r.dados.codigo, 'APARELHO_BLOQUEADO', 'usuário sem diferenciar maiúsculas');
  // App antigo (sem usuário no pedido): como antes.
  r = await renovar(naB);
  assert.equal(r.dados.codigo, 'APARELHO_BLOQUEADO');
});

test('perfil com PIN: mesmo nome com a prova; PIN tirado no meio do pedido; excluir o último perfil', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const s = await n.registrar();
  await n.liberar(s.conta.id);
  const p = (await n.criarPerfil(s, 'Moacir')).dados;
  assert.equal((await n.chamar('PUT', `/v1/perfis/${p.id}/pin`, { token: s.access_token, corpo: { pin_novo: '135790' } })).status, 200);
  const tk = s.access_token;
  // Mesmo nome (e só maiúsculas diferentes): não é "nome repetido"; ainda pede a prova.
  let r = await n.chamar('PUT', `/v1/perfis/${p.id}`, { token: tk, corpo: { nome: 'Moacir' } });
  assert.equal(r.dados.codigo, 'PIN_NECESSARIO');
  r = await n.chamar('PUT', `/v1/perfis/${p.id}`, { token: tk, corpo: { nome: 'MOACIR', pin_atual: '135790' } });
  assert.equal(r.status, 200); assert.equal(r.dados.nome, 'MOACIR'); assert.equal(r.dados.tem_pin, true);
  // PIN tirado em outro computador ENQUANTO a senha era conferida: a prova não vale para um perfil que mudou.
  const ctx = n.nuvem.ctx;
  const eu = { conta: ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(s.conta.id), aparelho: {}, familia: 'f' };
  const tirarPinNoMeio = async (conferir, aoErrar) => {
    ctx.db.prepare('UPDATE perfis SET pin_hash = NULL WHERE id = ?').run(p.id);
    if (!(await conferir())) aoErrar();
  };
  await assert.rejects(contas.renomearPerfil(ctx, eu, p.id, { nome: 'Outro', senha: 'segredo123' }, tirarPinNoMeio),
    (e) => e.codigo === 'PIN_NECESSARIO' && /acabou de mudar/.test(e.message));
  assert.equal(ctx.db.prepare('SELECT nome FROM perfis WHERE id = ?').get(p.id).nome, 'MOACIR', 'nada mudou');
  // Agora sem PIN: de novo, sem prova, funciona.
  r = await n.chamar('PUT', `/v1/perfis/${p.id}`, { token: tk, corpo: { nome: 'Outro' } });
  assert.equal(r.status, 200);
  // Excluir o último perfil da conta: permitido (a conta continua; cria outro depois).
  r = await n.chamar('DELETE', `/v1/perfis/${p.id}`, { token: tk });
  assert.equal(r.status, 200);
  assert.deepEqual((await n.chamar('GET', '/v1/perfis', { token: tk })).dados, []);
  assert.equal((await n.criarPerfil(s, 'Novo')).status, 200);
});
