'use strict';
// QA rodada 14: a jornada inteira de um cliente, do cadastro ao bloqueio pelo super admin, pelo núcleo de verdade
// (vários "computadores") e uma nuvem de verdade. Um relógio só, falso, para a nuvem e para todos os computadores
// (começa num 29 de fevereiro e vai até o vencimento da assinatura). Em cada passo confere o que a pessoa veria:
// código de erro, mensagem em português que faça sentido (nunca "Erro inesperado") e nada perdido.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { hojeLocal, somarMeses } = require('../lib/corte');
const { criarNuvem } = require('../../nuvem/lib/app');
const { pastaTemp, cofreFalso, redeControlavel } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste, NUVEM_TESTE } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

const ADMIN = 'mickael2254';
const SENHA_ADMIN = 'senha-do-admin-qa14';

async function subir(relogio) {
  const dataDir = pastaTemp('cc-qa14-nuvem-');
  const log = console.log, aviso = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({ ...NUVEM_TESTE,
      dataDir, adminUsuario: ADMIN, adminSenha: SENHA_ADMIN, adminPadrao: false, asaasWebhookToken: 'tok', agora: relogio,
      limiteEntrar: 1e6, limiteRegistrar: 1e6, limiteRenovar: 1e6, limiteEntrarUsuario: 1e6, limitePagamento: 1e6, limiteSenhaAdmin: 1e6,
    });
  } finally { console.log = log; console.warn = aviso; }
  const porta = await nuvem.escutar(0);
  return {
    base: `http://127.0.0.1:${porta}`,
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'),
    async fechar() { await nuvem.fechar(); fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}

function computador(nuvem, nome, relogio) {
  const rede = redeControlavel();
  const eventos = [];
  const docs = pastaTemp('cc-qa14-docs-');
  const dialogos = { salvar: async () => X.destinoBackup, abrir: async () => X.origemBackup };
  const nucleo = criarNucleoTeste({
    pastaDados: pastaTemp('cc-qa14-ud-'), pastaDocumentos: docs, cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: nuvem.base, fetch: rede.fetch, timeoutMs: 5000 }),
    chavePublicaPem: nuvem.chavePublicaPem, deviceId: crypto.randomUUID(), deviceNome: nome, relogio, dialogos,
    emitir: (ev, d) => eventos.push([ev, d]), intervaloSyncMs: 3600_000, intervaloPagamentoMs: 3600_000, esperaBackupMs: 10,
  });
  const X = {
    nome, nucleo, rede, eventos, docs, destinoBackup: null, origemBackup: null,
    ultimo: () => [...eventos].reverse().find(([e]) => e === 'sync')?.[1],
  };
  return X;
}

/** O que a pessoa vê quando algo é recusado: o código certo e uma mensagem em português, nunca "Erro inesperado". */
async function recusa(p, codigo, msg) {
  let erro = null;
  try { await p; } catch (e) { erro = e; }
  assert.ok(erro, `devia recusar com ${codigo}`);
  assert.equal(erro.codigo, codigo, `${erro.codigo}: ${erro.message}`);
  assert.ok(typeof erro.message === 'string' && erro.message.length > 5, 'tem mensagem');
  assert.doesNotMatch(erro.message, /inesperad|undefined|null|TypeError|\[object/i);
  if (msg) assert.match(erro.message, msg);
  return erro;
}

const refs = async (X, status = 'todos') => (await X.nucleo.cortes.pesquisar({ status })).map((c) => c.referencia).sort();
const CORTE = (referencia, data_entrada) => ({ cliente: 'Hotel Mar Azul', referencia, total_pecas: 120, valor_peca_centavos: 350, data_entrada });

test('jornada completa do cliente: cadastro → pagamento → perfis → cortes → backup → computadores → senha → vencimento → admin', async (t) => {
  // 29/02/2028 (ano bissexto), 12:00 em Brasília.
  const tempo = { ms: Date.parse('2028-02-29T15:00:00Z') };
  // O tempo anda 1 ms a cada leitura (parado, duas licenças emitidas no mesmo milissegundo não se distinguem).
  const relogio = () => new Date(tempo.ms++);
  const hoje = () => hojeLocal(new Date(tempo.ms)); // dia do computador (o teste roda em qualquer fuso)
  const nuvem = await subir(relogio);
  t.after(() => nuvem.fechar());
  const pcs = [];
  const pc = (nome) => { const X = computador(nuvem, nome, relogio); pcs.push(X); return X; };
  t.after(async () => { for (const X of pcs) await X.nucleo.encerrar(); });

  const USUARIO = 'boaesperanca', SENHA = 'Lavanderia#2028';
  const P1 = pc('Balcão');
  let perfis = {};
  let contaId = null;

  await t.test('1. cadastro: conta criada, vai para o pagamento e nada funciona antes de pagar', async () => {
    await recusa(P1.nucleo.registrar({ nome: 'Lavanderia Boa Esperança', usuario: 'a', senha: SENHA }), 'DADOS_INVALIDOS', /Usuário/);
    await recusa(P1.nucleo.registrar({ nome: 'Lavanderia Boa Esperança', usuario: USUARIO, senha: '' }), 'DADOS_INVALIDOS', /senha/i);
    const est = await P1.nucleo.registrar({ nome: 'Lavanderia Boa Esperança', usuario: USUARIO, senha: SENHA });
    assert.equal(est.precisaPagar, true);
    assert.equal(est.conta.nome, 'Lavanderia Boa Esperança');
    assert.equal(est.conta.status, 'pendente');
    assert.deepEqual(est.perfis, []);
    contaId = P1.nucleo._ativo().conta.dados.conta.id;
    // o mesmo usuário de novo, em outro computador
    await recusa(pc('Curioso').nucleo.registrar({ nome: 'Outra', usuario: USUARIO, senha: 'x12345678' }), 'USUARIO_EXISTE');
    // antes de pagar: nada de perfis nem cortes
    await recusa(P1.nucleo.perfis.criar('Moacir'), 'ASSINATURA_INATIVA', /pagamento/i);
    await recusa(P1.nucleo.cortes.criar(CORTE('R-0', hoje())), 'ASSINATURA_INATIVA', /pagamento/i);
    const pag = await P1.nucleo.pagamento.estado();
    assert.equal(pag.valor_centavos, 8990, 'R$ 89,90');
    assert.equal(pag.licenca_ativa, false);
    assert.equal(pag.modo_teste, true);
    assert.equal(pag.status, 'pendente');
  });

  await t.test('2. paga (simulado): libera na hora, 30 dias a partir de hoje', async () => {
    const r = await P1.nucleo.pagamento.simular();
    assert.equal(r.ok, true);
    assert.equal(r.pago_ate, '2028-03-30'); // QA 27: 29/02 + 30 dias
    const est = await P1.nucleo.estadoLogin();
    assert.equal(est.precisaPagar, false);
    assert.equal(est.conta.status, 'ativa');
    assert.equal(est.conta.pago_ate, '2028-03-30');
    assert.equal(est.conta.dias_restantes, 30);
    assert.equal(P1.ultimo().precisaPagar, false, 'a tela é avisada');
    const pag = await P1.nucleo.pagamento.estado();
    assert.equal(pag.historico.length, 1);
    assert.equal(pag.historico[0].valor_centavos, 8990);
  });

  await t.test('3. perfis: 3 cabem, o 4º é recusado; nome repetido (sem acento) também', async () => {
    for (const nome of ['Moacir', 'Mikael', 'Kátia']) perfis[nome] = await P1.nucleo.perfis.criar(nome);
    await recusa(P1.nucleo.perfis.criar('Joana'), 'LIMITE_PERFIS', /3 perfis/);
    await recusa(P1.nucleo.perfis.renomear(perfis.Mikael.id, 'katia'), 'PERFIL_EXISTE', /perfil com esse nome/);
    assert.deepEqual((await P1.nucleo.perfis.listar()).map((p) => p.nome), ['Moacir', 'Mikael', 'Kátia']);
    await recusa(P1.nucleo.cortes.criar(CORTE('R-0', hoje())), 'PERFIL_NAO_ESCOLHIDO', /perfil/);
    const est = await P1.nucleo.perfis.escolher(perfis.Moacir.id);
    assert.deepEqual(est.perfilAtual, { id: perfis.Moacir.id, nome: 'Moacir' });
  });

  let c1, c2, c3, H;
  await t.test('4. cortes: registrar (datas de 29/02), baixa, desfazer, editar, excluir', async () => {
    const n = P1.nucleo;
    H = hoje();
    const MIN = somarMeses(H, -12);
    if (H === '2028-02-29') assert.equal(MIN, '2027-02-28', '12 meses antes de 29/02/2028 = 28/02/2027 (2027 não tem 29/02)');
    const dmy = (d) => d.split('-').reverse().join('/');
    const amanha = new Date(Date.parse(H + 'T00:00:00Z') + 86400_000).toISOString().slice(0, 10);
    const vespera = new Date(Date.parse(MIN + 'T00:00:00Z') - 86400_000).toISOString().slice(0, 10);
    const c0 = await n.cortes.criar(CORTE('R-0', H));
    // entrada: de 12 meses atrás até hoje
    await recusa(n.cortes.criar(CORTE('R-futuro', amanha)), 'DADOS_INVALIDOS', /depois de hoje/);
    await recusa(n.cortes.criar(CORTE('R-velho', vespera)), 'DADOS_INVALIDOS', new RegExp('12 meses.*' + dmy(MIN)));
    // data que não existe / campo vazio / formato errado: "Data de entrada inválida" (não a regra dos 12 meses)
    for (const d of ['2027-02-30', '2028-02-30', '', '29/02/2028', 'abc', '2028-2-9']) {
      await recusa(n.cortes.criar(CORTE('R-x', d)), 'DADOS_INVALIDOS', /^Data de entrada inválida\.$/);
      await recusa(n.cortes.editar(c0.id, { data_entrada: d }), 'DADOS_INVALIDOS', /^Data de entrada inválida\.$/);
    }
    await recusa(n.cortes.criar({ ...CORTE('R-x', H), total_pecas: 0 }), 'DADOS_INVALIDOS', /itens/);
    await recusa(n.cortes.criar({ ...CORTE('', H) }), 'DADOS_INVALIDOS', /referência/);
    await n.cortes.excluir(c0.id);
    c1 = await n.cortes.criar(CORTE('R-1', MIN));
    c2 = await n.cortes.criar(CORTE('R-2', H));
    c3 = await n.cortes.criar(CORTE('R-3', '2028-02-10'));
    assert.equal(c1.entrada_por, 'Moacir');
    assert.equal(c1.valor_total_centavos, 120 * 350);
    assert.equal('base' in c1, false);

    // baixa sempre hoje, a data pedida é ignorada
    const b = await n.cortes.darBaixa(c1.id, '2020-01-01');
    assert.equal(b.data_saida, H);
    assert.equal(b.saida_por, 'Moacir');
    await recusa(n.cortes.darBaixa(c1.id), 'JA_SAIU', new RegExp('já saiu \\(baixa em ' + dmy(H) + '\\)'));
    // editar corte antigo (entrada há 12 meses) sem mexer na data; a saída não se edita
    const e = await n.cortes.editar(c1.id.toUpperCase(), { ...CORTE('R-1', MIN), observacao: 'manchas', data_saida: '2028-01-01' });
    assert.equal(e.observacao, 'manchas');
    assert.equal(e.data_saida, H);
    // desfazer a baixa
    const d = await n.cortes.desfazerBaixa(c1.id);
    assert.equal(d.data_saida, null);
    assert.equal(d.saida_por, '');
    await n.perfis.escolher(perfis['Kátia'].id);
    const b2 = await n.cortes.darBaixa(c1.id);
    assert.equal(b2.saida_por, 'Kátia');
    // excluir
    assert.deepEqual(await n.cortes.excluir(c3.id), { ok: true });
    await recusa(n.cortes.excluir(c3.id), 'NAO_ENCONTRADO', /não encontrado/);
    await recusa(n.cortes.editar('__proto__', { observacao: 'x' }), 'NAO_ENCONTRADO');
    await recusa(n.cortes.darBaixa('constructor'), 'NAO_ENCONTRADO');
    assert.deepEqual(await refs(P1), ['R-1', 'R-2']);
    assert.deepEqual(await refs(P1, 'estoque'), ['R-2']);
    const st = await n.sync.agora();
    assert.equal(st.erro, null);
    assert.equal(st.pendentes, 0);
    const resumo = await n.estoque.resumo();
    assert.equal(resumo.cortes, 1);
    assert.equal(resumo.pecas, 120);
  });

  await t.test('5. backup: baixar e carregar (nada duplica, nada volta do lixo, backup de outra conta recusado)', async () => {
    const n = P1.nucleo;
    P1.destinoBackup = path.join(P1.docs, 'meu-backup.json');
    const r = await n.backup.baixar();
    assert.equal(r.arquivo, P1.destinoBackup);
    const conteudo = JSON.parse(fs.readFileSync(P1.destinoBackup, 'utf8'));
    assert.deepEqual(conteudo.cortes.map((c) => c.referencia).sort(), ['R-1', 'R-2']);
    assert.ok(conteudo.cortes.every((c) => !('base' in c)), 'nada interno no backup');
    // corte apagado depois do backup não volta; o que mudou depois não é desfeito
    await n.cortes.excluir(c2.id);
    await n.cortes.editar(c1.id, { observacao: 'depois do backup' });
    await n.sync.agora();
    P1.origemBackup = P1.destinoBackup;
    const imp = await n.backup.carregar();
    assert.equal(imp.importados, 0);
    assert.deepEqual(await refs(P1), ['R-1']);
    assert.equal((await n.cortes.pesquisar({}))[0].observacao, 'depois do backup');
    // backup de outra conta
    const outro = path.join(P1.docs, 'outra.json');
    fs.writeFileSync(outro, JSON.stringify({ ...conteudo, usuario: 'outraempresa' }));
    P1.origemBackup = outro;
    await recusa(n.backup.carregar(), 'BACKUP_INVALIDO', /outraempresa/);
    // arquivo qualquer
    fs.writeFileSync(outro, 'não é json');
    await recusa(n.backup.carregar(), 'BACKUP_INVALIDO', /não é um backup/);
    // backup automático em Documentos também sem nada interno
    await new Promise((r) => setTimeout(r, 50));
    const auto = fs.readdirSync(path.join(P1.docs, 'BN Estoque', USUARIO)).filter((f) => f.endsWith('.json'));
    assert.ok(auto.length >= 1, 'backup automático gravado');
    for (const f of auto) {
      const txt = fs.readFileSync(path.join(P1.docs, 'BN Estoque', USUARIO, f), 'utf8');
      assert.doesNotMatch(txt, /"base"|enviados|senha|refresh/);
    }
  });

  const P = {};
  await t.test('6. computadores: 5 cabem, o 6º recebe o aviso; removido um em Configurações, o 6º entra', async () => {
    for (const nome of ['Escritório', 'Casa', 'Notebook', 'Depósito']) {
      P[nome] = pc(nome);
      const est = await P[nome].nucleo.entrar({ usuario: USUARIO, senha: SENHA });
      assert.equal(est.precisaPagar, false);
      assert.deepEqual(est.perfis.map((p) => p.nome), ['Moacir', 'Mikael', 'Kátia']);
      assert.equal(est.perfilAtual, null, 'sempre começa escolhendo o perfil');
      await P[nome].nucleo.encerrar(); // fecha o programa (libera a vaga de uso)
    }
    P.Sexto = pc('Sexto');
    await recusa(P.Sexto.nucleo.entrar({ usuario: USUARIO, senha: 'errada123' }), 'SENHA_INCORRETA');
    await recusa(P.Sexto.nucleo.entrar({ usuario: USUARIO, senha: SENHA }), 'LIMITE_APARELHOS', /5 computadores.*Configurações → Computadores/);
    const lista = await P1.nucleo.aparelhos.listar();
    assert.equal(lista.length, 5);
    assert.equal(lista.filter((x) => x.atual).length, 1);
    assert.equal(lista.find((x) => x.atual).nome, 'Balcão');
    await P1.nucleo.aparelhos.remover(lista.find((x) => x.nome === 'Depósito').id);
    const est = await P.Sexto.nucleo.entrar({ usuario: USUARIO, senha: SENHA });
    assert.equal(est.precisaPagar, false);
    await P.Sexto.nucleo.perfis.escolher(perfis.Mikael.id);
    assert.equal((await P.Sexto.nucleo.sync.agora()).erro, null);
    assert.deepEqual(await refs(P.Sexto), ['R-1'], 'o 6º recebeu os cortes da conta');
    // o computador removido não abre mais com a sessão antiga
    await recusa(P['Depósito'].nucleo.entrar({ usuario: USUARIO, senha: SENHA }), 'LIMITE_APARELHOS');
    await P.Sexto.nucleo.encerrar();
  });

  await t.test('7. uso: 3 ao mesmo tempo; o 4º espera e libera quando um fecha', async () => {
    const [A, B, C] = [P['Escritório'], P.Casa, P.Notebook];
    for (const X of [A, B]) {
      await X.nucleo.entrar({ usuario: USUARIO, senha: SENHA });
      await X.nucleo.perfis.escolher(perfis.Mikael.id);
      assert.equal((await X.nucleo.sync.agora()).erro, null);
    }
    assert.equal((await P1.nucleo.sync.agora()).erro, null);
    await C.nucleo.entrar({ usuario: USUARIO, senha: SENHA });
    await C.nucleo.perfis.escolher(perfis.Moacir.id);
    const st = await C.nucleo.sync.agora();
    assert.equal(st.erro, 'LIMITE_EM_USO');
    assert.equal(st.limiteEmUso, true);
    await recusa(C.nucleo.cortes.criar(CORTE('C-1', hoje())), 'LIMITE_EM_USO', /3 computadores ao mesmo tempo/);
    await recusa(C.nucleo.cortes.pesquisar({}), 'LIMITE_EM_USO');
    // os que estão usando continuam
    await A.nucleo.cortes.criar(CORTE('A-1', hoje()));
    assert.equal((await A.nucleo.sync.agora()).pendentes, 0);
    await B.nucleo.encerrar(); // fecha o programa
    const st2 = await C.nucleo.sync.agora();
    assert.equal(st2.erro, null);
    assert.equal(st2.limiteEmUso, false);
    assert.equal(C.ultimo().limiteEmUso, false, 'a tela de espera some sozinha');
    await C.nucleo.cortes.criar(CORTE('C-1', hoje()));
    await C.nucleo.sync.agora();
    assert.deepEqual(await refs(C), ['A-1', 'C-1', 'R-1']);
  });

  const SENHA2 = 'NovaSenha#2028';
  await t.test('8. troca de senha: os outros computadores têm de entrar de novo (e o que estava na fila não se perde)', async () => {
    const A = P['Escritório'], C = P.Notebook;
    // A tem uma alteração que ainda não subiu (sem internet) quando a senha é trocada
    A.rede.offline = true;
    await A.nucleo.cortes.criar(CORTE('A-offline', hoje()));
    await recusa(P1.nucleo.conta.mudarSenha({ atual: 'errada999', nova: SENHA2 }), 'SENHA_INCORRETA');
    assert.deepEqual(await P1.nucleo.conta.mudarSenha({ atual: SENHA, nova: SENHA2 }), { ok: true });
    assert.equal((await P1.nucleo.sync.agora()).erro, null, 'quem trocou continua');
    await recusa(C.nucleo.sync.agora(), 'SESSAO_EXPIRADA', /Entre de novo/);
    const ev = C.ultimo();
    assert.equal(ev.sessaoEncerrada, true);
    assert.match(ev.mensagem, /[Ee]ntre/);
    assert.doesNotMatch(ev.mensagem, /inesperad/i);
    A.rede.offline = false;
    await recusa(A.nucleo.sync.agora(), 'SESSAO_EXPIRADA');
    await recusa(A.nucleo.entrar({ usuario: USUARIO, senha: SENHA }), 'SENHA_INCORRETA');
    await A.nucleo.entrar({ usuario: USUARIO, senha: SENHA2 });
    await A.nucleo.perfis.escolher(perfis.Mikael.id);
    const st = await A.nucleo.sync.agora();
    assert.equal(st.pendentes, 0, 'o corte feito sem internet subiu depois de entrar de novo');
    await P1.nucleo.sync.agora();
    assert.deepEqual(await refs(P1), ['A-1', 'A-offline', 'C-1', 'R-1']);
    await C.nucleo.encerrar();
  });

  await t.test('9. a assinatura vence: o que funciona sem internet e o que trava; nada se perde', async () => {
    const A = P['Escritório'];
    // 30/03 às 23:00 em Brasília: ainda vale; A fica sem internet e registra um corte
    tempo.ms = Date.parse('2028-03-31T02:00:00Z');
    A.rede.offline = true;
    await A.nucleo.cortes.criar(CORTE('A-ultimo-dia', hoje()));
    assert.equal((await A.nucleo.estadoLogin()).conta.dias_restantes, 0);
    // 31/03 00:00:01 em Brasília: venceu
    tempo.ms = Date.parse('2028-03-31T03:00:01Z');
    await recusa(A.nucleo.cortes.criar(CORTE('A-depois', hoje())), 'ASSINATURA_INATIVA', /pagamento/i);
    await recusa(A.nucleo.cortes.pesquisar({}), 'ASSINATURA_INATIVA');
    await recusa(A.nucleo.estoque.resumo(), 'ASSINATURA_INATIVA');
    await recusa(A.nucleo.perfis.escolher(perfis.Moacir.id), 'ASSINATURA_INATIVA');
    const est = await A.nucleo.estadoLogin();
    assert.equal(est.precisaPagar, true);
    assert.equal(est.conta.status, 'atrasada');
    // o backup continua saindo (os dados não ficam presos)
    A.destinoBackup = path.join(A.docs, 'vencido.json');
    await A.nucleo.backup.baixar();
    const refsBackup = JSON.parse(fs.readFileSync(A.destinoBackup, 'utf8')).cortes.map((c) => c.referencia).sort();
    assert.ok(refsBackup.includes('A-ultimo-dia'), 'o corte ainda não enviado está no backup');
    // pagar exige internet
    await recusa(A.nucleo.pagamento.estado(), 'SEM_INTERNET');
    // fechar e abrir sem internet: não abre (QA 17: abrir a conta é sempre pela nuvem)
    await A.nucleo.sairDaConta();
    await recusa(A.nucleo.entrar({ usuario: USUARIO, senha: SENHA2 }), 'SEM_INTERNET', /Para abrir a conta é preciso estar conectado/);
    // com internet: abre, vai para o pagamento; a sincronização é recusada mas a fila continua guardada
    A.rede.offline = false;
    const est2 = await A.nucleo.entrar({ usuario: USUARIO, senha: SENHA2 });
    assert.equal(est2.precisaPagar, true);
    const st = await A.nucleo.sync.agora();
    assert.equal(st.erro, 'ASSINATURA_INATIVA');
    assert.equal(st.pendentes, 1, 'o corte do último dia continua na fila');
    // outro computador também está travado
    await recusa(P1.nucleo.cortes.criar(CORTE('P1-depois', hoje())), 'ASSINATURA_INATIVA');
    await recusa(P1.nucleo.perfis.criar('Joana'), 'ASSINATURA_INATIVA');
  });

  await t.test('10. paga de novo: libera nos dois, dados intactos e a fila sobe', async () => {
    const A = P['Escritório'];
    const r = await A.nucleo.pagamento.simular();
    assert.equal(r.pago_ate, '2028-04-30', '30 dias a partir de hoje (31/03)');
    const est = await A.nucleo.estadoLogin();
    assert.equal(est.precisaPagar, false);
    await A.nucleo.perfis.escolher(perfis.Moacir.id);
    const st = await A.nucleo.sync.agora();
    assert.equal(st.erro, null);
    assert.equal(st.pendentes, 0);
    // o outro computador libera na próxima sincronização
    const st1 = await P1.nucleo.sync.agora();
    assert.equal(st1.erro, null);
    assert.equal(st1.precisaPagar, false);
    assert.equal(P1.ultimo().precisaPagar, false);
    assert.deepEqual(await refs(P1), ['A-1', 'A-offline', 'A-ultimo-dia', 'C-1', 'R-1']);
    const r1 = (await P1.nucleo.cortes.pesquisar({})).find((c) => c.referencia === 'R-1');
    assert.equal(r1.observacao, 'depois do backup');
    assert.equal(r1.data_saida, H);
    assert.equal(r1.saida_por, 'Kátia');
    assert.equal((await A.nucleo.pagamento.estado()).historico.length, 2);
  });

  await t.test('11. super admin: lista as contas, bloqueia (os computadores travam) e desbloqueia', async () => {
    const ADM = pc('PC do Mickael');
    const estAdm = await ADM.nucleo.entrar({ usuario: ADMIN, senha: SENHA_ADMIN });
    assert.equal(estAdm.conta.super_admin, true);
    assert.equal(estAdm.precisaPagar, false);
    const lista = await ADM.nucleo.admin.clientes();
    assert.equal(lista.length, 1, 'só o cliente (o admin não aparece)');
    const cli = lista[0];
    assert.equal(cli.conta_id, contaId);
    assert.equal(cli.usuario, USUARIO);
    assert.deepEqual(cli.perfis, ['Moacir', 'Mikael', 'Kátia']);
    assert.equal(cli.aparelhos, 5);
    assert.equal(cli.cortes, 5);
    assert.equal(cli.pago_ate, '2028-04-30');
    assert.equal(cli.licenca_ativa, true);
    // cliente comum não vê a lista
    await recusa(P1.nucleo.admin.clientes(), 'PROIBIDO');
    await recusa(ADM.nucleo.admin.acao(contaId, { acao: 'bloquear', senha: 'errada' }), 'SENHA_INCORRETA');
    await recusa(ADM.nucleo.admin.acao(contaId, { acao: 'bloquear' }), 'SENHA_INCORRETA', /senha de administrador/);
    const bloq = await ADM.nucleo.admin.acao(contaId, { acao: 'bloquear', senha: SENHA_ADMIN });
    assert.equal(bloq.status, 'cancelada');
    assert.equal(bloq.licenca_ativa, false);
    // os computadores da conta travam na próxima sincronização (até ~30 s)
    const A = P['Escritório'];
    for (const X of [P1, A]) {
      const st = await X.nucleo.sync.agora();
      assert.equal(st.precisaPagar, true);
      assert.equal(X.ultimo().precisaPagar, true, 'a tela de pagamento aparece');
      await recusa(X.nucleo.cortes.criar(CORTE('bloqueado', hoje())), 'ASSINATURA_INATIVA');
    }
    assert.equal((await P1.nucleo.estadoLogin()).conta.status, 'cancelada');
    // desbloquear: volta a funcionar (o pago_ate ainda vale)
    const desb = await ADM.nucleo.admin.acao(contaId, { acao: 'desbloquear', senha: SENHA_ADMIN });
    assert.equal(desb.status, 'ativa');
    for (const X of [P1, A]) {
      const st = await X.nucleo.sync.agora();
      assert.equal(st.precisaPagar, false);
      assert.equal(X.ultimo().precisaPagar, false);
    }
    await P1.nucleo.perfis.escolher(perfis.Moacir.id);
    await P1.nucleo.cortes.criar(CORTE('depois-do-desbloqueio', hoje()));
    assert.equal((await P1.nucleo.sync.agora()).pendentes, 0);
    assert.deepEqual(await refs(P1), ['A-1', 'A-offline', 'A-ultimo-dia', 'C-1', 'R-1', 'depois-do-desbloqueio']);
    // nenhum evento da jornada mostrou "Erro inesperado" / erro genérico
    for (const X of pcs) {
      for (const [, d] of X.eventos) {
        assert.notEqual(d && d.erro, 'ERRO', `${X.nome}: erro genérico na sincronização`);
        if (d && d.mensagem) assert.doesNotMatch(d.mensagem, /inesperad/i);
      }
    }
  });
});

test('editar um corte antigo que outro computador acabou de excluir: "Produto não encontrado", não a regra dos 12 meses', async (t) => {
  const tempo = { ms: Date.parse('2028-02-29T15:00:00Z') };
  const relogio = () => new Date(tempo.ms++);
  const nuvem = await subir(relogio);
  t.after(() => nuvem.fechar());
  const A = computador(nuvem, 'A', relogio), B = computador(nuvem, 'B', relogio);
  t.after(async () => { await A.nucleo.encerrar(); await B.nucleo.encerrar(); });
  await A.nucleo.registrar({ nome: 'Empresa', usuario: 'empresaantiga', senha: 'segredo123' });
  await A.nucleo.pagamento.simular();
  const p = await A.nucleo.perfis.criar('Ana');
  await A.nucleo.perfis.escolher(p.id);
  // corte que entrou há 2 anos e continua no estoque (veio de um backup; a conta aceita datas que já existem)
  const id = crypto.randomUUID();
  A.origemBackup = path.join(A.docs, 'antigo.json');
  fs.writeFileSync(A.origemBackup, JSON.stringify({ app: 'controle-cortes', versao: 1, usuario: 'empresaantiga', cortes: [
    { id, ...CORTE('R-antigo', '2026-02-01'), criado_em: '2026-02-01T12:00:00.000Z', alterado_em: '2026-02-01T12:00:00.000Z' },
  ] }));
  assert.equal((await A.nucleo.backup.carregar()).importados, 1);
  await A.nucleo.sync.agora();
  // a tela de edição fica aberta em A; nisso B exclui o corte
  const naTela = (await A.nucleo.cortes.pesquisar({}))[0];
  await B.nucleo.entrar({ usuario: 'empresaantiga', senha: 'segredo123' });
  await B.nucleo.perfis.escolher(p.id);
  await B.nucleo.sync.agora();
  await B.nucleo.cortes.excluir(id);
  await B.nucleo.sync.agora();
  await A.nucleo.sync.agora();
  // A salva a edição (data de entrada sem mudar)
  await recusa(A.nucleo.cortes.editar(id, { ...CORTE('R-antigo', naTela.data_entrada), observacao: 'x' }), 'NAO_ENCONTRADO', /não encontrado/);
});
