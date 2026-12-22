'use strict';
// Integração: nuvem real (processo separado) + dois computadores (A e B) usando o núcleo do app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { hojeLocal } = require('../lib/corte');
const { pastaTemp, cofreFalso, subirNuvemProcesso, redeControlavel, esperar } = require('./ajuda');

function computador(nuvem, nome, extra = {}) {
  const rede = redeControlavel();
  const eventos = [];
  const docs = pastaTemp('cc-docs-');
  const pastaDados = extra.pastaDados || pastaTemp('cc-userdata-');
  const deviceId = extra.deviceId || crypto.randomUUID();
  const nucleo = criarNucleo({
    pastaDados,
    pastaDocumentos: docs,
    cofre: cofreFalso,
    api: criarApi({ baseUrl: nuvem.base, fetch: rede.fetch, timeoutMs: 3000 }),
    chavePublicaPem: nuvem.chavePublicaPem,
    deviceId,
    deviceNome: nome,
    emitir: (ev, dados) => eventos.push([ev, dados]),
    intervaloSyncMs: 60 * 60_000, // nos testes sincronizamos manualmente
    esperaBackupMs: 30,
    ...extra,
  });
  return { nucleo, rede, eventos, docs, pastaDados, deviceId };
}

async function rejeita(promessa, codigo) {
  await assert.rejects(promessa, (e) => { assert.equal(e.codigo, codigo, e.message); return true; });
}

test('dois computadores sincronizando pela nuvem', async (t) => {
  const nuvem = await subirNuvemProcesso();
  t.after(() => nuvem.parar());
  const A = computador(nuvem, 'PC-A');
  const B = computador(nuvem, 'PC-B');
  t.after(() => { A.nucleo.encerrar(); B.nucleo.encerrar(); });
  const usuario = 'maria_' + crypto.randomBytes(3).toString('hex');
  const senha = 'segredo123';
  let corteId;

  await t.test('registro: conta nova precisa pagar e não mexe em cortes', async () => {
    assert.deepEqual(await A.nucleo.perfisSalvos(), []);
    const est = await A.nucleo.registrar({ nome: 'Maria', usuario, senha });
    assert.equal(est.perfil.dono, true);
    assert.equal(est.precisaPagar, true);
    assert.equal(est.licencaValida, false);
    assert.equal(est.offline, false);
    await rejeita(A.nucleo.cortes.criar({ cliente: 'X', referencia: 'Y', total_pecas: 1, data_entrada: '2026-12-01' }), 'ASSINATURA_INATIVA');
    const cob = await A.nucleo.pagamento.gerar({ forma: 'PIX', cpf_cnpj: '52998224725', nome: 'Maria' });
    assert.equal(cob.modo_teste, true);
    assert.deepEqual((await A.nucleo.perfisSalvos()).map((p) => p.usuario), [usuario]);
  });

  await t.test('admin libera a conta e o app recebe licença válida', async () => {
    const api = criarApi({ baseUrl: nuvem.base });
    const adm = await api.chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.int', senha: 'senha-admin-int', device_id: crypto.randomUUID() } });
    const lista = await api.chamar('GET', '/v1/admin/clientes', { token: adm.access_token });
    const conta = lista.find((c) => c.usuario_dono === usuario);
    await api.chamar('PUT', '/v1/admin/clientes/' + conta.conta_id, { token: adm.access_token, corpo: { status: 'ativa' } });
    const est = await A.nucleo.estadoLogin();
    assert.equal(est.licencaValida, true);
    assert.equal(est.precisaPagar, false);
    assert.equal(est.conta.status, 'ativa');
  });

  await t.test('criar no A aparece no B', async () => {
    const c = await A.nucleo.cortes.criar({ cliente: 'Confecção Ação', referencia: 'REF-77', total_pecas: 300, valor_peca_centavos: 125, data_entrada: '2026-12-01', observacao: 'urgente' });
    corteId = c.id;
    assert.equal(c.entrada_por, 'Maria');
    const st = await A.nucleo.sync.agora();
    assert.equal(st.online, true);
    assert.equal(st.pendentes, 0);
    assert.ok(A.eventos.some(([ev, d]) => ev === 'sync' && d.pendentes === 0 && d.licencaValida === true));

    const est = await B.nucleo.entrar({ usuario, senha, manterConectado: true });
    assert.equal(est.licencaValida, true);
    await B.nucleo.sync.agora();
    const achados = await B.nucleo.cortes.pesquisar({ cliente: 'confeccao acao' });
    assert.equal(achados.length, 1);
    assert.equal(achados[0].total_pecas, 300);
    assert.equal(achados[0].valor_total_centavos, 37500);
    assert.deepEqual(await B.nucleo.clientes(), ['Confecção Ação']);
    assert.equal((await B.nucleo.estoque.resumo()).pecas, 300);
  });

  await t.test('baixa no B aparece no A', async () => {
    const hoje = hojeLocal();
    await B.nucleo.cortes.darBaixa(corteId, hoje);
    await B.nucleo.sync.agora();
    await A.nucleo.sync.agora();
    const [c] = await A.nucleo.cortes.pesquisar({ referencia: 'ref-77' });
    assert.equal(c.data_saida, hoje);
    assert.equal(c.saida_por, 'Maria');
    assert.equal((await A.nucleo.estoque.resumo()).cortes, 0);
    const mov = await A.nucleo.cortes.ultimosMovimentos({ limite: 5 });
    assert.equal(mov[0].tipo, 'saida');
  });

  await t.test('offline: A grava na fila e sobe quando a internet volta', async () => {
    A.rede.offline = true;
    const c = await A.nucleo.cortes.criar({ cliente: 'Loja Offline', referencia: 'OFF-1', total_pecas: 10, valor_peca_centavos: 0, data_entrada: '2026-12-02' });
    let st = await A.nucleo.sync.agora();
    assert.equal(st.online, false);
    assert.equal(st.pendentes, 1);
    await B.nucleo.sync.agora();
    assert.equal((await B.nucleo.cortes.pesquisar({ referencia: 'OFF' })).length, 0);
    A.rede.offline = false;
    st = await A.nucleo.sync.agora();
    assert.equal(st.online, true);
    assert.equal(st.pendentes, 0);
    await B.nucleo.sync.agora();
    const noB = await B.nucleo.cortes.pesquisar({ referencia: 'OFF' });
    assert.equal(noB.length, 1);
    assert.equal(noB[0].id, c.id);
  });

  await t.test('exclusão sincroniza', async () => {
    const [c] = await B.nucleo.cortes.pesquisar({ referencia: 'OFF-1' });
    await B.nucleo.cortes.excluir(c.id);
    await B.nucleo.sync.agora();
    await A.nucleo.sync.agora();
    assert.equal((await A.nucleo.cortes.pesquisar({ referencia: 'OFF-1' })).length, 0);
  });

  await t.test('backup automático em Documentos/ControleCortes/<usuario>', async () => {
    await esperar(100);
    const info = await A.nucleo.backup.info();
    assert.equal(info.pasta, path.join(A.docs, 'ControleCortes', usuario));
    const obj = JSON.parse(fs.readFileSync(info.arquivo, 'utf8'));
    assert.equal(obj.app, 'controle-cortes');
    assert.deepEqual(obj.cortes.map((c) => c.referencia), ['REF-77']);
    assert.ok(info.ultimoSalvo);
  });

  await t.test('carregar backup no B (restaura o que foi excluído localmente e sincroniza)', async () => {
    // Backup com um corte que o B não conhece
    const arquivo = path.join(pastaTemp(), 'restaurar.json');
    const agora = new Date().toISOString();
    fs.writeFileSync(arquivo, JSON.stringify({ app: 'controle-cortes', versao: 1, usuario, gerado_em: agora, cortes: [
      { id: crypto.randomUUID(), cliente: 'Do Backup', referencia: 'BK-1', total_pecas: 5, valor_peca_centavos: 10, data_entrada: '2026-10-10', data_saida: null, observacao: '', entrada_por: 'Maria', saida_por: '', criado_em: agora, alterado_em: agora },
    ] }));
    // Mesmo computador B (mesma pasta e device_id), agora com o diálogo "Abrir" respondendo o arquivo.
    B.nucleo.encerrar();
    const B2 = computador(nuvem, 'PC-B', { dialogos: { abrir: async () => arquivo }, pastaDados: B.pastaDados, deviceId: B.deviceId });
    const est = await B2.nucleo.entrar({ usuario, senha });
    assert.equal(est.licencaValida, true);
    const r = await B2.nucleo.backup.carregar();
    assert.deepEqual(r, { importados: 1, ignorados: 0, invalidos: 0 });
    await B2.nucleo.sync.agora();
    await A.nucleo.sync.agora();
    assert.equal((await A.nucleo.cortes.pesquisar({ cliente: 'do backup' })).length, 1);
    B2.nucleo.encerrar();
  });

  await t.test('entrar sem internet usa a senha local e a licença guardada', async () => {
    await A.nucleo.sair();
    await rejeita(A.nucleo.cortes.pesquisar({}), 'NAO_AUTENTICADO');
    A.rede.offline = true;
    await rejeita(A.nucleo.entrar({ usuario, senha: 'errada' }), 'SENHA_INCORRETA');
    const est = await A.nucleo.entrar({ usuario, senha });
    assert.equal(est.offline, true);
    assert.equal(est.licencaValida, true);
    assert.equal((await A.nucleo.cortes.pesquisar({})).length, 2);
    await rejeita(A.nucleo.perfil.mudarNome('Outro'), 'SEM_INTERNET');
    // perfil que nunca entrou aqui não entra offline
    await rejeita(A.nucleo.entrar({ usuario: 'nunca_entrou', senha }), 'SEM_INTERNET');
    A.rede.offline = false;
    await A.nucleo.sync.agora(); // volta a sincronizar com o refresh token guardado
    assert.equal((await A.nucleo.sync.estado()).online, true);
  });

  await t.test('manter conectado / entrar automático', async () => {
    await rejeita(A.nucleo.entrarAutomatico(usuario), 'PRECISA_SENHA');
    await A.nucleo.definirManterConectado({ usuario, valor: true });
    await A.nucleo.sair();
    const est = await A.nucleo.entrarAutomatico(usuario);
    assert.equal(est.perfil.usuario, usuario);
    assert.equal((await A.nucleo.perfisSalvos())[0].manterConectado, true);
    // offline também entra automático (licença ainda válida)
    await A.nucleo.sair();
    A.rede.offline = true;
    assert.equal((await A.nucleo.entrarAutomatico(usuario)).offline, true);
    A.rede.offline = false;
  });

  await t.test('perfil: nome, senha, segundo perfil (máx. 2)', async () => {
    assert.deepEqual(await A.nucleo.perfil.mudarNome('Maria Souza'), { nome: 'Maria Souza' });
    await rejeita(A.nucleo.perfil.mudarSenha({ atual: 'errada', nova: 'novasenha1' }), 'SENHA_INCORRETA');
    await A.nucleo.perfil.mudarSenha({ atual: senha, nova: 'novasenha1' });
    const segundo = await A.nucleo.perfil.criarSegundo({ nome: 'João', usuario: usuario + '_j', senha: 'segredo123' });
    assert.equal(segundo.dono, false);
    await rejeita(A.nucleo.perfil.criarSegundo({ nome: 'Zé', usuario: usuario + '_z', senha: 'segredo123' }), 'LIMITE_PERFIS');
    // A sessão do B foi encerrada pela troca de senha; ele precisa da senha nova
    await rejeita(B.nucleo.entrarAutomatico(usuario), 'PRECISA_SENHA');
  });

  await t.test('computadores: limite de 3 e desconectar', async () => {
    const C = computador(nuvem, 'PC-C');
    const D = computador(nuvem, 'PC-D');
    await C.nucleo.entrar({ usuario, senha: 'novasenha1' });
    await rejeita(D.nucleo.entrar({ usuario, senha: 'novasenha1' }), 'LIMITE_APARELHOS');
    const lista = await A.nucleo.aparelhos.listar();
    assert.equal(lista.length, 3);
    const c = lista.find((x) => x.nome === 'PC-C');
    await A.nucleo.aparelhos.remover(c.id);
    const est = await D.nucleo.entrar({ usuario, senha: 'novasenha1' });
    assert.equal(est.licencaValida, true);
    C.nucleo.encerrar(); D.nucleo.encerrar();
  });

  await t.test('remover perfil do computador pede a senha', async () => {
    await rejeita(A.nucleo.removerPerfilDoComputador({ usuario, senha: 'errada' }), 'SENHA_INCORRETA');
    await A.nucleo.removerPerfilDoComputador({ usuario, senha: 'novasenha1' });
    assert.deepEqual(await A.nucleo.perfisSalvos(), []);
    await rejeita(A.nucleo.cortes.pesquisar({}), 'NAO_AUTENTICADO');
  });

  await t.test('super admin: não paga e vê os clientes', async () => {
    const S = computador(nuvem, 'PC-ADM');
    const est = await S.nucleo.entrar({ usuario: 'admin.int', senha: 'senha-admin-int' });
    assert.equal(est.perfil.super_admin, true);
    assert.equal(est.precisaPagar, false);
    const clientes = await S.nucleo.admin.clientes();
    assert.ok(clientes.some((c) => c.usuario_dono === usuario));
    await rejeita(A.nucleo.admin.clientes(), 'NAO_AUTENTICADO');
    S.nucleo.encerrar();
  });
});
