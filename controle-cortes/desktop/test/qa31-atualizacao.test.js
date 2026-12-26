'use strict';
// QA 31 — atualização obrigatória do programa (lib/atualizacao.js) com um atualizador falso e relógio falso:
// versão nova ao abrir bloqueia; achada durante o uso mostra a caixa; sem versão nova não bloqueia; erro ao procurar não
// bloqueia (e tenta de novo); erro no download → "Tentar de novo"; só instala depois do clique (e salva tudo antes).
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { criarAtualizacao, versaoValida } = require('../lib/atualizacao');

const MIN = 60_000;

function relogioFalso() {
  let agora = 1_000_000;
  let id = 0;
  const timers = new Map();
  return {
    agora: () => agora,
    temporizador: {
      setTimeout: (fn, ms) => { id++; timers.set(id, { fn, quando: agora + ms }); return id; },
      clearTimeout: (t) => { timers.delete(t); },
    },
    pendentes: () => timers.size,
    async avancar(ms) {
      const fim = agora + ms;
      for (;;) {
        const prox = [...timers.entries()].filter(([, t]) => t.quando <= fim).sort((a, b) => a[1].quando - b[1].quando)[0];
        if (!prox) break;
        timers.delete(prox[0]);
        agora = prox[1].quando;
        prox[1].fn();
        await passos();
      }
      agora = fim;
      await passos();
    },
  };
}
const passos = async (n = 20) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

/** Atualizador falso controlado pelo teste: cada procura/download fica esperando o teste responder. */
function atualizadorFalso() {
  const u = new EventEmitter();
  u.procuras = [];
  u.downloads = [];
  u.instalacoes = [];
  u.checkForUpdates = () => new Promise((ok, falha) => u.procuras.push({ ok, falha }));
  u.downloadUpdate = () => new Promise((ok, falha) => u.downloads.push({ ok, falha }));
  u.quitAndInstall = (silencioso, abrirDepois) => { u.instalacoes.push([silencioso, abrirDepois]); };
  u.responder = async (versao) => { await passos(); u.procuras.at(-1).ok(versao ? { isUpdateAvailable: true, updateInfo: { version: versao } } : { isUpdateAvailable: false, updateInfo: { version: '2.0.0' } }); await passos(); };
  return u;
}

function montar(extra = {}) {
  const r = relogioFalso();
  const u = atualizadorFalso();
  const eventos = [];
  const ordem = [];
  const a = criarAtualizacao({
    updater: u, versaoAtual: '2.0.0', emitir: (e) => eventos.push(e), agora: r.agora, temporizador: r.temporizador,
    antesDeInstalar: async () => { ordem.push('salvou'); },
    ...extra,
  });
  const quitOriginal = u.quitAndInstall;
  u.quitAndInstall = (...args) => { ordem.push('instalou'); quitOriginal(...args); };
  return { r, u, a, eventos, ordem };
}

test('versão nova ao abrir: bloqueia (caixa "Atualização disponível") e não procura mais', async () => {
  const { r, u, a, eventos } = montar();
  assert.equal(a.estado().primeiraVerificacao, true, 'antes de procurar a tela espera');
  a.iniciar();
  assert.equal(a.estado().estado, 'verificando');
  assert.equal(a.estado().primeiraVerificacao, true);
  assert.equal(a.estado().bloqueia, false);
  await u.responder('2.0.1');
  const s = a.estado();
  assert.equal(s.estado, 'disponivel');
  assert.equal(s.bloqueia, true);
  assert.equal(s.versaoNova, '2.0.1');
  assert.equal(s.versaoAtual, '2.0.0');
  assert.equal(s.primeiraVerificacao, false);
  assert.equal(eventos.at(-1).estado, 'disponivel', 'a tela foi avisada');
  await r.avancar(3 * 60 * MIN);
  assert.equal(u.procuras.length, 1, 'com a caixa aberta não procura de novo');
  a.aoFocar();
  assert.equal(u.procuras.length, 1);
  assert.equal(u.downloads.length, 0, 'não baixa sem o clique');
  assert.equal(u.instalacoes.length, 0);
});

test('sem versão nova: não bloqueia e procura de novo a cada 30 min; foco depois de 30 min também procura', async () => {
  const { r, u, a } = montar();
  a.iniciar();
  await u.responder(null);
  assert.equal(a.estado().estado, 'atualizado');
  assert.equal(a.estado().bloqueia, false);
  assert.equal(a.estado().primeiraVerificacao, false);
  await r.avancar(29 * MIN);
  a.aoFocar(); // ainda não faz 30 min
  assert.equal(u.procuras.length, 1);
  await r.avancar(1 * MIN);
  assert.equal(u.procuras.length, 2, 'procura de novo depois de 30 min');
  await u.responder(null);
  // Computador dormiu (o temporizador atrasou): a janela voltou a ter o foco depois de muito tempo → procura.
  a.parar(); a.iniciar(); await u.responder(null);
  const antes = u.procuras.length;
  await r.avancar(10 * MIN);
  a.aoFocar();
  assert.equal(u.procuras.length, antes, 'foco 10 min depois: não procura');
  await r.avancar(19 * MIN);
  a.aoFocar(); // 29 min
  assert.equal(u.procuras.length, antes);
});

test('versão nova achada com o programa em uso: a caixa aparece (evento) e nada instala sem o clique', async () => {
  const { r, u, a, eventos } = montar();
  a.iniciar();
  await u.responder(null);
  await r.avancar(30 * MIN);
  await u.responder('2.1.0');
  assert.equal(a.estado().estado, 'disponivel');
  assert.equal(eventos.at(-1).bloqueia, true);
  assert.equal(eventos.at(-1).versaoNova, '2.1.0');
  await r.avancar(2 * 60 * MIN);
  assert.equal(u.downloads.length, 0);
  assert.equal(u.instalacoes.length, 0, 'nunca reinicia sozinho');
});

test('erro ao procurar (sem internet, GitHub fora): não bloqueia e tenta de novo em 5 min; procura pendurada vira erro', async () => {
  const { r, u, a } = montar();
  a.iniciar();
  await passos();
  u.procuras[0].falha(new Error('net::ERR_INTERNET_DISCONNECTED'));
  await passos();
  let s = a.estado();
  assert.equal(s.estado, 'erro_verificacao');
  assert.equal(s.bloqueia, false);
  assert.equal(s.primeiraVerificacao, false, 'a tela inicial é liberada');
  assert.match(s.mensagem, /tenta de novo/);
  await r.avancar(5 * MIN);
  assert.equal(u.procuras.length, 2, 'tentou de novo');
  // Esta procura nunca responde: depois de 60 s vira erro (não fica "procurando" para sempre).
  await r.avancar(60_000);
  s = a.estado();
  assert.equal(s.estado, 'erro_verificacao');
  // A resposta atrasada da procura abandonada é ignorada.
  u.procuras[1].ok({ isUpdateAvailable: true, updateInfo: { version: '9.0.0' } });
  await passos();
  assert.equal(a.estado().estado, 'erro_verificacao');
  // Versão inválida vinda de fora: não mostra nada estranho (erro, sem bloquear).
  await r.avancar(5 * MIN);
  u.procuras[2].ok({ isUpdateAvailable: true, updateInfo: { version: '<script>' } });
  await passos();
  assert.equal(a.estado().estado, 'erro_verificacao');
  assert.equal(a.estado().bloqueia, false);
});

test('download com progresso; erro no meio → "Tentar de novo"; depois instala (salvando tudo antes) só uma vez', async () => {
  const { r, u, a, eventos, ordem } = montar();
  a.iniciar();
  await u.responder('2.0.1');
  const pedido = a.instalar(); // clique em "Atualizar agora"
  await passos();
  assert.equal(a.estado().estado, 'baixando');
  assert.equal(a.estado().bloqueia, true);
  await a.instalar(); // clique duplo
  assert.equal(u.downloads.length, 1, 'clique duplo: um download só');
  u.emit('download-progress', { percent: 42.7 });
  assert.equal(a.estado().progresso, 42);
  assert.equal(eventos.at(-1).progresso, 42);
  u.downloads[0].falha(new Error('net::ERR_CONNECTION_RESET'));
  u.emit('error', new Error('net::ERR_CONNECTION_RESET')); // o electron-updater também avisa por evento: não derruba nada
  await pedido;
  let s = a.estado();
  assert.equal(s.estado, 'erro_download');
  assert.equal(s.bloqueia, true, 'continua bloqueado (com "Tentar de novo")');
  assert.match(s.mensagem, /Tentar de novo/);
  assert.equal(u.instalacoes.length, 0);
  // Tentar de novo
  const pedido2 = a.instalar();
  await passos();
  assert.equal(a.estado().estado, 'baixando');
  assert.equal(a.estado().progresso, 0);
  u.downloads[1].ok(['x.exe']);
  await pedido2;
  s = a.estado();
  assert.equal(s.estado, 'instalando');
  assert.deepEqual(ordem, ['salvou', 'instalou'], 'sincroniza/grava ANTES de instalar');
  assert.deepEqual(u.instalacoes, [[true, true]], 'silencioso e abre o programa de novo no fim');
  await a.instalar(); // clique durante a instalação: nada de novo
  assert.equal(u.instalacoes.length, 1);
  await r.avancar(10 * MIN);
  assert.equal(u.procuras.length, 1, 'não procura mais enquanto fecha');
});

test('só instala depois do clique: instalar sem versão nova é recusado', async () => {
  const { u, a } = montar();
  await assert.rejects(a.instalar(), (e) => e.codigo === 'SEM_ATUALIZACAO');
  a.iniciar();
  await assert.rejects(a.instalar(), (e) => e.codigo === 'SEM_ATUALIZACAO', 'procurando ainda');
  await u.responder(null);
  await assert.rejects(a.instalar(), (e) => e.codigo === 'SEM_ATUALIZACAO');
  assert.equal(u.downloads.length, 0);
  assert.equal(u.instalacoes.length, 0);
});

test('download parado sem erro (internet caiu): depois de 3 min sem progresso vira erro com "Tentar de novo"', async () => {
  const { r, u, a } = montar();
  a.iniciar();
  await u.responder('2.0.1');
  a.instalar();
  await passos();
  await r.avancar(2 * MIN);
  u.emit('download-progress', { percent: 10 }); // ainda andando
  await r.avancar(2 * MIN);
  assert.equal(a.estado().estado, 'baixando');
  await r.avancar(2 * MIN);
  assert.equal(a.estado().estado, 'erro_download');
  // O download antigo termina depois: é ignorado (só o "Tentar de novo" segue).
  u.downloads[0].ok(['x']);
  await passos();
  assert.equal(a.estado().estado, 'erro_download');
  assert.equal(u.instalacoes.length, 0);
});

test('instalador não abriu (erro do electron-updater ou o programa não fechou): erro e "Tentar de novo" sem baixar de novo', async () => {
  const { r, u, a, ordem } = montar();
  a.iniciar();
  await u.responder('2.0.1');
  const p = a.instalar();
  await passos();
  u.downloads[0].ok(['x']);
  await p;
  u.emit('error', new Error('No update filepath provided'));
  assert.equal(a.estado().estado, 'erro_instalacao');
  assert.equal(a.estado().bloqueia, true);
  await a.instalar();
  assert.equal(u.downloads.length, 1, 'não baixa de novo');
  assert.equal(u.instalacoes.length, 2);
  // Desta vez o programa simplesmente não fechou: depois de 1 min, erro.
  await r.avancar(61_000);
  assert.equal(a.estado().estado, 'erro_instalacao');
  assert.deepEqual(ordem, ['salvou', 'instalou', 'salvou', 'instalou']);
});

test('salvar antes de instalar que trava não impede a instalação (limite de 20 s)', async () => {
  const { r, u, a, ordem } = montar({ antesDeInstalar: () => new Promise(() => {}) });
  a.iniciar();
  await u.responder('2.0.1');
  const p = a.instalar();
  await passos();
  u.downloads[0].ok(['x']);
  await passos();
  assert.equal(u.instalacoes.length, 0);
  await r.avancar(20_000);
  await p;
  assert.deepEqual(ordem, ['instalou']);
});

test('sem atualizador (código-fonte, testes, demonstração, Linux): desligado, nunca bloqueia', async () => {
  const a = criarAtualizacao({ updater: null, versaoAtual: '2.0.0' });
  a.iniciar();
  a.aoFocar();
  assert.deepEqual(a.estado(), { ativo: false, estado: 'desligado', versaoAtual: '2.0.0', versaoNova: null, progresso: 0, mensagem: null, bloqueia: false, primeiraVerificacao: false });
  await assert.rejects(a.instalar(), (e) => e.codigo === 'SEM_ATUALIZACAO');
});

test('versão mostrada na tela: só x.y.z', () => {
  assert.equal(versaoValida('2.0.1'), '2.0.1');
  assert.equal(versaoValida(' 10.20.300 '), '10.20.300');
  assert.equal(versaoValida('2.1.0-beta.1'), '2.1.0-beta.1');
  for (const v of ['', null, '2.0', 'v2.0.1', '<b>2.0.1</b>', '2.0.1 ' + 'x'.repeat(50)]) assert.equal(versaoValida(v), null, String(v));
});
