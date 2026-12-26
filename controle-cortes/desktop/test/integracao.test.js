'use strict';
// Integração (v3): nuvem real (processo separado) + dois computadores (A e B) na MESMA conta,
// cada um com um perfil diferente, usando o núcleo do app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { hojeLocal } = require('../lib/corte');
const { pastaTemp, cofreFalso, subirNuvemProcesso, redeControlavel, esperar } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

function computador(nuvem, nome, extra = {}) {
  const rede = redeControlavel();
  const eventos = [];
  const docs = pastaTemp('cc-docs-');
  const pastaDados = extra.pastaDados || pastaTemp('cc-userdata-');
  const deviceId = extra.deviceId || crypto.randomUUID();
  const nucleo = criarNucleoTeste({
    pastaDados,
    pastaDocumentos: docs,
    cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: nuvem.base, fetch: rede.fetch, timeoutMs: 3000 }),
    chavePublicaPem: nuvem.chavePublicaPem,
    deviceId,
    deviceNome: nome,
    emitir: (ev, dados) => eventos.push([ev, dados]),
    intervaloSyncMs: 60 * 60_000, // nos testes sincronizamos manualmente
    intervaloPagamentoMs: 100,    // (5 s no app) consulta do pagamento enquanto precisa pagar
    esperaBackupMs: 30,
    ...extra,
  });
  const ultimoSync = () => [...eventos].reverse().find(([ev]) => ev === 'sync')?.[1];
  return { nucleo, rede, eventos, docs, pastaDados, deviceId, ultimoSync };
}

async function rejeita(promessa, codigo) {
  await assert.rejects(promessa, (e) => { assert.equal(e.codigo, codigo, e.message); return true; });
}
async function esperarAte(cond, ms = 5000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { if (await cond()) return; await esperar(20); }
  throw new Error('condição não aconteceu a tempo');
}

test('dois computadores, mesma conta, perfis diferentes, sincronizando pela nuvem', async (t) => {
  const nuvem = await subirNuvemProcesso();
  t.after(() => nuvem.parar());
  const A = computador(nuvem, 'PC-A');
  const B = computador(nuvem, 'PC-B');
  t.after(() => { A.nucleo.encerrar(); B.nucleo.encerrar(); });
  const usuario = 'lavanderia_' + crypto.randomBytes(3).toString('hex');
  const senha = 'segredo123';
  const api = criarApiTeste({ baseUrl: nuvem.base });
  let corteId;
  const perfil = {};

  await t.test('registro: conta nova (sem perfis) precisa pagar e não mexe em cortes nem perfis', async () => {
    assert.deepEqual(await A.nucleo.contasSalvas(), []);
    const est = await A.nucleo.registrar({ nome: 'Lavanderia Boa Esperança', usuario, senha });
    assert.deepEqual(Object.keys(est).sort(), ['aparelho', 'conta', 'licencaValida', 'limiteEmUso', 'manterConectado', 'offline', 'perfilAtual', 'perfis', 'precisaPagar', 'ultimoPerfilId']);
    assert.equal(est.conta.nome, 'Lavanderia Boa Esperança');
    assert.equal(est.conta.usuario, usuario);
    assert.equal(est.conta.super_admin, false);
    assert.deepEqual(est.perfis, []);
    assert.equal(est.perfilAtual, null);
    assert.equal(est.precisaPagar, true);
    assert.equal(est.licencaValida, false);
    assert.equal(est.offline, false);
    await rejeita(A.nucleo.cortes.criar({ cliente: 'X', referencia: 'Y', total_pecas: 1, data_entrada: '2026-12-01' }), 'ASSINATURA_INATIVA');
    await rejeita(A.nucleo.perfis.criar('Moacir'), 'ASSINATURA_INATIVA');
    const pg = await A.nucleo.pagamento.estado();
    assert.equal(pg.valor_centavos, 8990);
    assert.equal(pg.modo_teste, true);
    const cob = await A.nucleo.pagamento.gerar({ forma: 'PIX', cpf_cnpj: '52998224725', nome: 'Maria' });
    assert.equal(cob.modo_teste, true);
    assert.deepEqual(await A.nucleo.contasSalvas(), [{ usuario, nome: 'Lavanderia Boa Esperança', manterConectado: false, pendentes: 0 }]);
    assert.equal(est.aparelho.principal, true, 'quem cria a conta é o computador principal');
    assert.equal(est.manterConectado, false);
  });

  await t.test('pagamento confirmado fora do app: a consulta periódica libera sozinha (sem nenhuma ação)', async () => {
    // Paga "pelo celular": outra sessão simula o pagamento (mesmo caminho do webhook do Asaas).
    // (outro device_id: entrar com o do A encerraria a sessão do A — um computador = uma sessão)
    const outra = await api.chamar('POST', '/v1/entrar', { corpo: { usuario, senha, device_id: crypto.randomUUID() } });
    await api.chamar('POST', '/v1/pagamento/simular', { token: outra.access_token });
    const celular = (await api.chamar('GET', '/v1/aparelhos', { token: outra.access_token })).find((x) => x.este);
    await api.chamar('DELETE', '/v1/aparelhos/' + celular.id, { token: outra.access_token }); // não ocupa vaga dos 5
    await esperarAte(() => A.ultimoSync()?.precisaPagar === false);
    const est = await A.nucleo.estadoLogin();
    assert.equal(est.precisaPagar, false);
    assert.equal(est.licencaValida, true);
    assert.equal(est.conta.status, 'ativa');
    assert.ok(est.conta.dias_restantes >= 28);
    const pg = await A.nucleo.pagamento.estado();
    assert.equal(pg.historico.length, 1);
  });

  await t.test('perfis: até 3, sem senha, nome único', async () => {
    perfil.moacir = await A.nucleo.perfis.criar('Moacir');
    perfil.mikael = await A.nucleo.perfis.criar('Mikael');
    perfil.katia = await A.nucleo.perfis.criar('Kátia');
    assert.deepEqual(Object.keys(perfil.moacir).sort(), ['id', 'nome', 'tem_pin']);
    for (const k of Object.keys(perfil)) perfil[k] = { id: perfil[k].id, nome: perfil[k].nome }; // perfilAtual: {id, nome}
    await rejeita(A.nucleo.perfis.criar('Quarto'), 'LIMITE_PERFIS');
    await rejeita(A.nucleo.perfis.renomear(perfil.mikael.id, 'moacir'), 'PERFIL_EXISTE');
    await rejeita(A.nucleo.perfis.criar(''), 'DADOS_INVALIDOS');
    assert.deepEqual((await A.nucleo.perfis.listar()).map((p) => p.nome), ['Moacir', 'Mikael', 'Kátia']);
    const est = await A.nucleo.perfis.escolher(perfil.moacir.id);
    assert.deepEqual(est.perfilAtual, perfil.moacir);
    assert.deepEqual(A.ultimoSync().perfilAtual, perfil.moacir);
  });

  await t.test('Moacir lança no A; Kátia vê no B e dá baixa; A vê quem fez cada coisa', async () => {
    const c = await A.nucleo.cortes.criar({ cliente: 'Confecção Ação', referencia: 'REF-77', total_pecas: 300, valor_peca_centavos: 125, data_entrada: '2026-12-01', observacao: 'urgente' });
    corteId = c.id;
    assert.equal(c.entrada_por, 'Moacir');
    const st = await A.nucleo.sync.agora();
    assert.equal(st.online, true);
    assert.equal(st.pendentes, 0);

    const est = await B.nucleo.entrar({ usuario, senha });
    assert.equal(est.licencaValida, true);
    assert.deepEqual(est.perfis.map((p) => p.nome), ['Moacir', 'Mikael', 'Kátia'], 'os perfis já vêm prontos no outro computador');
    assert.equal(est.perfilAtual, null);
    await rejeita(B.nucleo.cortes.pesquisar({}), 'PERFIL_NAO_ESCOLHIDO');
    await B.nucleo.perfis.escolher(perfil.katia.id);
    await B.nucleo.sync.agora();
    const achados = await B.nucleo.cortes.pesquisar({ cliente: 'confeccao acao' });
    assert.equal(achados.length, 1);
    assert.equal(achados[0].entrada_por, 'Moacir');
    assert.equal(achados[0].valor_total_centavos, 37500);
    assert.deepEqual(await B.nucleo.clientes(), ['Confecção Ação']);

    const hoje = hojeLocal();
    await B.nucleo.cortes.darBaixa(corteId, hoje);
    await B.nucleo.sync.agora();
    await A.nucleo.sync.agora();
    const [noA] = await A.nucleo.cortes.pesquisar({ referencia: 'ref-77' });
    assert.equal(noA.data_saida, hoje);
    assert.equal(noA.entrada_por, 'Moacir');
    assert.equal(noA.saida_por, 'Kátia');
    assert.equal(noA.alterado_por, 'Kátia');
    assert.equal((await A.nucleo.estoque.resumo()).cortes, 0);
    assert.equal((await A.nucleo.cortes.ultimosMovimentos({ limite: 5 }))[0].tipo, 'saida');
    // Moacir edita no A: alterado_por muda, quem deu baixa continua
    await A.nucleo.cortes.editar(corteId, { observacao: 'conferido' });
    await A.nucleo.sync.agora();
    await B.nucleo.sync.agora();
    const [noB] = await B.nucleo.cortes.pesquisar({ referencia: 'ref-77' });
    assert.equal(noB.alterado_por, 'Moacir');
    assert.equal(noB.saida_por, 'Kátia');
  });

  await t.test('offline: A grava na fila e sobe quando a internet volta', async () => {
    A.rede.offline = true;
    const c = await A.nucleo.cortes.criar({ cliente: 'Loja Offline', referencia: 'OFF-1', total_pecas: 10, valor_peca_centavos: 0, data_entrada: '2026-12-02' });
    let st = await A.nucleo.sync.agora();
    assert.equal(st.online, false);
    assert.equal(st.pendentes, 1);
    await rejeita(A.nucleo.perfis.criar('X'), 'SEM_INTERNET');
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
    assert.equal(noB[0].entrada_por, 'Moacir');
  });

  await t.test('pesquisa no mesmo formato nos dois computadores (mais recente primeiro)', async () => {
    const todos = (await B.nucleo.cortes.pesquisar({ status: 'todos' })).map((c) => c.referencia);
    assert.deepEqual(todos, ['REF-77', 'OFF-1'], 'REF-77 saiu hoje (movimento mais recente)');
    assert.deepEqual((await B.nucleo.cortes.pesquisar({ status: 'saiu' })).map((c) => c.referencia), ['REF-77']);
    assert.deepEqual((await B.nucleo.cortes.pesquisar({ status: 'estoque' })).map((c) => c.referencia), ['OFF-1']);
  });

  await t.test('exclusão sincroniza', async () => {
    const [c] = await B.nucleo.cortes.pesquisar({ referencia: 'OFF-1' });
    await B.nucleo.cortes.excluir(c.id);
    await B.nucleo.sync.agora();
    await A.nucleo.sync.agora();
    assert.equal((await A.nucleo.cortes.pesquisar({ referencia: 'OFF-1' })).length, 0);
  });

  await t.test('perfis renomeados/excluídos em um computador chegam no outro; registros mantêm os nomes', async () => {
    await A.nucleo.perfis.renomear(perfil.katia.id, 'Kátia Souza');
    await A.nucleo.perfis.excluir(perfil.mikael.id);
    await B.nucleo.sync.agora();
    let est = await B.nucleo.estadoLogin();
    assert.deepEqual(est.perfis.map((p) => p.nome), ['Moacir', 'Kátia Souza']);
    assert.deepEqual(est.perfilAtual, { id: perfil.katia.id, nome: 'Kátia Souza' }, 'perfil em uso no B foi renomeado');
    const [c] = await B.nucleo.cortes.pesquisar({ referencia: 'REF-77' });
    assert.equal(c.saida_por, 'Kátia', 'o registro guarda o nome de quando foi feito');
    // excluir o perfil que o B está usando: o B precisa escolher de novo
    await A.nucleo.perfis.excluir(perfil.katia.id);
    await B.nucleo.sync.agora();
    est = await B.nucleo.estadoLogin();
    assert.equal(est.perfilAtual, null);
    await rejeita(B.nucleo.cortes.criar({ cliente: 'X', referencia: 'Y', total_pecas: 1, data_entrada: '2026-12-01' }), 'PERFIL_NAO_ESCOLHIDO');
    perfil.ana = await B.nucleo.perfis.criar('Ana');
    await B.nucleo.perfis.escolher(perfil.ana.id);
  });

  await t.test('backup automático em Documentos/BN Estoque/<usuario>', async () => {
    await esperar(100);
    const info = await A.nucleo.backup.info();
    assert.equal(info.pasta, path.join(A.docs, 'BN Estoque', usuario));
    const obj = JSON.parse(fs.readFileSync(info.arquivo, 'utf8'));
    assert.equal(obj.app, 'controle-cortes');
    assert.deepEqual(obj.cortes.map((c) => [c.referencia, c.entrada_por, c.saida_por]), [['REF-77', 'Moacir', 'Kátia']]);
    assert.ok(info.ultimoSalvo);
  });

  await t.test('carregar backup no B e sincronizar', async () => {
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
    assert.equal(est.ultimoPerfilId, perfil.ana.id, 'lembra o último perfil só para pré-selecionar');
    await rejeita(B2.nucleo.backup.carregar(), 'PERFIL_NAO_ESCOLHIDO');
    await B2.nucleo.perfis.escolher(perfil.ana.id);
    const r = await B2.nucleo.backup.carregar();
    assert.deepEqual(r, { importados: 1, ignorados: 0, invalidos: 0 });
    await B2.nucleo.sync.agora();
    await A.nucleo.sync.agora();
    assert.equal((await A.nucleo.cortes.pesquisar({ cliente: 'do backup' })).length, 1);
    B2.nucleo.encerrar();
  });

  await t.test('sair da conta e entrar de novo: sempre pela nuvem (QA 17: sem internet não abre)', async () => {
    await A.nucleo.sairDaConta();
    await rejeita(A.nucleo.cortes.pesquisar({}), 'NAO_AUTENTICADO');
    await rejeita(A.nucleo.entrar({ usuario }), 'DADOS_INVALIDOS');
    await rejeita(A.nucleo.entrar({ usuario, senha: 'errada' }), 'SENHA_INCORRETA');
    A.rede.offline = true;
    await rejeita(A.nucleo.entrar({ usuario, senha: 'errada' }), 'SEM_INTERNET');
    await assert.rejects(A.nucleo.entrar({ usuario, senha }), (e) => {
      assert.equal(e.codigo, 'SEM_INTERNET');
      assert.equal(e.message, 'Sem internet. Para abrir a conta é preciso estar conectado.');
      return true;
    });
    await rejeita(A.nucleo.entrar({ usuario: 'nunca_entrou', senha }), 'SEM_INTERNET');
    A.rede.offline = false;
    const est = await A.nucleo.entrar({ usuario, senha });
    assert.equal(est.offline, false);
    assert.equal(est.licencaValida, true);
    assert.deepEqual(est.perfis.map((p) => p.nome), ['Moacir', 'Ana']);
    await A.nucleo.perfis.escolher(perfil.moacir.id);
    // Conta ABERTA e a internet cai: o trabalho continua (fila de envio); só o que precisa da nuvem recusa.
    A.rede.offline = true;
    assert.equal((await A.nucleo.cortes.pesquisar({})).length, 2);
    await rejeita(A.nucleo.conta.mudarNome('Outro'), 'SEM_INTERNET');
    A.rede.offline = false;
    await A.nucleo.sync.agora();
    assert.equal((await A.nucleo.sync.estado()).online, true);
  });

  await t.test('conta: nome e senha (a troca encerra a sessão do outro computador)', async () => {
    assert.deepEqual(await A.nucleo.conta.mudarNome('Lavanderia Esperança'), { nome: 'Lavanderia Esperança' });
    assert.equal((await A.nucleo.contasSalvas())[0].nome, 'Lavanderia Esperança');
    await rejeita(A.nucleo.conta.mudarSenha({ atual: 'errada', nova: 'novasenha1' }), 'SENHA_INCORRETA');
    await A.nucleo.conta.mudarSenha({ atual: senha, nova: 'novasenha1' });
    const C = computador(nuvem, 'PC-B', { pastaDados: B.pastaDados, deviceId: B.deviceId });
    await rejeita(C.nucleo.entrar({ usuario, senha }), 'SENHA_INCORRETA');
    const est = await C.nucleo.entrar({ usuario, senha: 'novasenha1' });
    assert.equal(est.conta.nome, 'Lavanderia Esperança');
    C.nucleo.encerrar();
  });

  await t.test('computadores: limite de 5 com a conta e desconectar', async () => {
    const C = computador(nuvem, 'PC-C'), E = computador(nuvem, 'PC-E'), F = computador(nuvem, 'PC-F');
    const D = computador(nuvem, 'PC-D');
    for (const X of [C, E, F]) await X.nucleo.entrar({ usuario, senha: 'novasenha1' });
    await rejeita(D.nucleo.entrar({ usuario, senha: 'novasenha1' }), 'LIMITE_APARELHOS');
    const lista = await A.nucleo.aparelhos.listar();
    assert.equal(lista.length, 5);
    const c = lista.find((x) => x.nome === 'PC-C');
    await A.nucleo.aparelhos.remover(c.id);
    const est = await D.nucleo.entrar({ usuario, senha: 'novasenha1' });
    assert.equal(est.licencaValida, true);
    await Promise.all([C, D, E, F].map((X) => X.nucleo.encerrar()));
  });

  await t.test('super admin: não paga, vê os clientes e toda ação exige a senha dele', async () => {
    const S = computador(nuvem, 'PC-ADM');
    const est = await S.nucleo.entrar({ usuario: 'admin.int', senha: 'senha-admin-int' });
    assert.equal(est.conta.super_admin, true);
    assert.equal(est.precisaPagar, false);
    const clientes = await S.nucleo.admin.clientes();
    const cli = clientes.find((c) => c.usuario === usuario);
    assert.equal(cli.nome, 'Lavanderia Esperança');
    assert.deepEqual(cli.perfis.sort(), ['Ana', 'Moacir']);
    assert.ok(cli.ultimo_pagamento);
    await rejeita(S.nucleo.admin.acao(cli.conta_id, { acao: 'bloquear' }), 'SENHA_INCORRETA');
    await rejeita(S.nucleo.admin.acao(cli.conta_id, { acao: 'bloquear', senha: 'errada' }), 'SENHA_INCORRETA');
    await rejeita(S.nucleo.admin.acao(cli.conta_id, { acao: 'zerar', senha: 'senha-admin-int' }), 'DADOS_INVALIDOS');
    assert.equal((await A.nucleo.sync.agora()).precisaPagar, false, 'senha errada não bloqueou nada');
    await rejeita(A.nucleo.admin.clientes(), 'PROIBIDO');

    // bloquear com a senha certa: o app do cliente trava na próxima sincronização
    const r = await S.nucleo.admin.acao(cli.conta_id, { acao: 'bloquear', senha: 'senha-admin-int' });
    assert.equal(r.status, 'cancelada');
    await A.nucleo.sync.agora();
    assert.equal(A.ultimoSync().precisaPagar, true);
    await rejeita(A.nucleo.cortes.pesquisar({}), 'ASSINATURA_INATIVA');
    // desbloquear: a consulta periódica do app libera sozinha
    await S.nucleo.admin.acao(cli.conta_id, { acao: 'desbloquear', senha: 'senha-admin-int' });
    await esperarAte(() => A.ultimoSync()?.precisaPagar === false);
    assert.ok(Array.isArray(await A.nucleo.cortes.pesquisar({})));
    S.nucleo.encerrar();
  });

  await t.test('modo teste: cc.pagamento.simular() libera na hora (sem esperar a consulta periódica)', async () => {
    const E = computador(nuvem, 'PC-E', { intervaloPagamentoMs: 60 * 60_000 });
    const est = await E.nucleo.registrar({ nome: 'Outra Empresa', usuario: 'outra_' + crypto.randomBytes(3).toString('hex'), senha });
    assert.equal(est.precisaPagar, true);
    const r = await E.nucleo.pagamento.simular();
    assert.equal(r.ok, true);
    assert.equal(E.ultimoSync().precisaPagar, false, 'evento sync já saiu liberando');
    assert.equal((await E.nucleo.sync.estado()).precisaPagar, false);
    await E.nucleo.perfis.criar('Única');
    E.nucleo.encerrar();
  });

  await t.test('remover a conta do computador pede a senha', async () => {
    await rejeita(A.nucleo.removerContaDoComputador({ usuario, senha: 'errada' }), 'SENHA_INCORRETA');
    await A.nucleo.removerContaDoComputador({ usuario, senha: 'novasenha1' });
    assert.deepEqual(await A.nucleo.contasSalvas(), []);
    await rejeita(A.nucleo.cortes.pesquisar({}), 'NAO_AUTENTICADO');
  });
});
