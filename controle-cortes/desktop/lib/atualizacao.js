'use strict';
// Atualização OBRIGATÓRIA do programa (QA 31). Pedido do dono: "saiu uma atualização, na hora que a pessoa estiver no
// sistema aparece uma caixa para ela atualizar antes de entrar".
//
// Como funciona (ver ARQUITETURA.md → "Atualização automática" e SEGURANCA.md → "Atualização do programa"):
// - Só no programa INSTALADO no Windows (electron-updater, instalador NSIS). Pelo código-fonte e nos testes fica
//   desligado, a não ser que um teste injete um atualizador falso (CC_TESTE_ATUALIZADOR, ignorada no instalado).
// - De onde vem: os "Releases" do repositório PÚBLICO do GitHub (ORIGEM abaixo, fixa no código que vai dentro do
//   app.asar — nem variável de ambiente nem arquivo de fora muda). Público = nenhuma senha/token dentro do programa.
//   O electron-updater baixa o latest.yml por HTTPS e confere o sha512 do instalador baixado antes de instalar.
// - Ao abrir: procura na hora. Achou → caixa "Atualização disponível" que não deixa entrar sem atualizar.
// - Com o programa aberto: procura a cada 30 min e quando a janela volta a ter o foco depois de 30 min sem procurar.
// - Só baixa e instala depois do clique em "Atualizar agora" (nunca reinicia sozinho sem o clique). Antes de instalar,
//   sincroniza o que falta, grava o backup e libera a vaga do computador (antesDeInstalar).
// - Falhou a procura (sem internet, GitHub fora): não bloqueia nada; tenta de novo em 5 min.
// - Falhou o download: a caixa mostra o erro e "Tentar de novo".
// Este arquivo não depende do Electron (o atualizador é injetado): testado em test/qa31-atualizacao*.test.js.
const path = require('node:path');

/** Origem fixa das atualizações (o mesmo `publish` do package.json — conferido pelo conferir-instalador). */
const ORIGEM = Object.freeze({ provider: 'github', owner: 'kaelzin22', repo: 'siteKael' });
/** Tag de cada versão no GitHub: bn-estoque-v<versão do package.json> (ex.: bn-estoque-v2.0.1). */
const PREFIXO_TAG = 'bn-estoque-v';
/** Nome do programa de verdade (a versão de demonstração tem outro nome e nunca se atualiza por aqui). */
const NOME_PRODUTO = 'BN ESTOQUE';

const MIN = 60_000;
/** Estados em que a caixa de atualização aparece e não deixa usar o programa. */
const BLOQUEIA = new Set(['disponivel', 'baixando', 'erro_download', 'instalando', 'erro_instalacao']);
const MSG_ERRO_DOWNLOAD = 'Não foi possível baixar a atualização (a internet caiu ou está lenta). Confira a internet e clique em "Tentar de novo".';
const MSG_ERRO_INSTALAR = 'Não foi possível instalar a atualização. Clique em "Tentar de novo". Se continuar, feche o programa e abra de novo.';

const TEMPORIZADOR = {
  setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; },
  clearTimeout: (t) => clearTimeout(t),
};

function erroApp(mensagem, codigo) { const e = new Error(mensagem); e.codigo = codigo; return e; }

/** Versão "x.y.z" (com ou sem -pre), só para mostrar na tela. Outra coisa vira null. */
function versaoValida(v) {
  const s = String(v == null ? '' : v).trim();
  return /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,30})?$/.test(s) ? s : null;
}

/** Prepara o atualizador de verdade (electron-updater): origem fixa, nada automático. */
function configurarAtualizador(u) {
  u.setFeedURL({ ...ORIGEM, private: false }); // privado = false: nenhum token (GH_TOKEN) é lido nem enviado
  u.autoDownload = false; // só baixa depois do clique
  u.autoInstallOnAppQuit = false; // nunca instala "escondido" ao fechar
  u.allowDowngrade = false;
  u.allowPrerelease = false;
  u.forceDevUpdateConfig = false;
  u.disableWebInstaller = true;
  u.logger = { info() {}, debug() {}, warn: (m) => console.warn('[atualização]', String(m).slice(0, 500)), error: (m) => console.error('[atualização]', String(m).slice(0, 500)) };
  return u;
}

/**
 * Qual atualizador usar (null = desligado).
 * - App instalado no Windows, com o nome do programa de verdade: o electron-updater (origem fixa).
 * - Demonstração, outro sistema, ou pelo código-fonte: nenhum — a não ser, só pelo código-fonte, um atualizador FALSO
 *   de teste (CC_TESTE_ATUALIZADOR = caminho de um arquivo dentro de `pastaTestes`). No instalado a variável é ignorada.
 */
function escolherAtualizador({ empacotado, plataforma = process.platform, env = process.env, nomeApp, demo = false, pastaTestes, carregar = require } = {}) {
  if (demo) return null;
  if (empacotado) {
    if (plataforma !== 'win32' || nomeApp !== NOME_PRODUTO) return null;
    return configurarAtualizador(carregar('electron-updater').autoUpdater);
  }
  const arquivo = env && env.CC_TESTE_ATUALIZADOR;
  if (!arquivo || !pastaTestes) return null;
  const abs = path.resolve(arquivo);
  const rel = path.relative(pastaTestes, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null; // só arquivos da pasta de testes
  return carregar(abs).criarAtualizadorFalso({ env });
}

/**
 * @param {object} op
 * @param {object|null} op.updater  electron-updater (ou um falso): checkForUpdates, downloadUpdate, quitAndInstall, on
 * @param {string} op.versaoAtual
 * @param {(estado) => void} [op.emitir]  manda o estado para a tela (evento 'atualizacao')
 * @param {() => Promise<void>} [op.antesDeInstalar]  sincroniza, grava o backup e fecha a conta
 */
function criarAtualizacao({
  updater, versaoAtual = '', emitir = () => {}, antesDeInstalar = async () => {},
  intervaloMs = 30 * MIN, esperaErroMs = 5 * MIN, limiteVerificacaoMs = 60_000, limiteSemProgressoMs = 3 * MIN,
  limiteAntesMs = 20_000, limiteInstalarMs = 60_000, agora = Date.now, temporizador = TEMPORIZADOR,
} = {}) {
  const st = { estado: updater ? 'parado' : 'desligado', versaoNova: null, progresso: 0, mensagem: null, jaVerificou: false };
  let ligado = false;
  let seq = 0; // cada procura/instalação nova invalida a resposta atrasada da anterior
  let timerProxima = null;
  let timerVigia = null;
  let timerInstalar = null;
  let ultimaVerificacao = 0;
  let baixou = false;
  let instalacaoDisparada = false;

  const publico = () => ({
    ativo: !!updater,
    estado: st.estado,
    versaoAtual,
    versaoNova: st.versaoNova,
    progresso: st.progresso,
    mensagem: st.mensagem,
    bloqueia: BLOQUEIA.has(st.estado),
    // A tela espera (no máximo alguns segundos) a 1ª procura antes de deixar entrar.
    primeiraVerificacao: !!updater && !st.jaVerificou && !BLOQUEIA.has(st.estado),
  });
  function mudar(parcial) {
    Object.assign(st, parcial);
    try { emitir(publico()); } catch { /* a janela pode ter fechado */ }
  }
  const limpar = (t) => { if (t) temporizador.clearTimeout(t); return null; };
  function agendar(ms) {
    timerProxima = limpar(timerProxima);
    if (!ligado) return;
    timerProxima = temporizador.setTimeout(() => { timerProxima = null; verificar(); }, ms);
  }
  function comLimite(promessa, ms) {
    let t;
    return Promise.race([promessa, new Promise((_, rej) => { t = temporizador.setTimeout(() => rej(erroApp('Demorou demais.', 'TEMPO')), ms); })])
      .finally(() => limpar(t));
  }

  if (updater && typeof updater.on === 'function') {
    // O electron-updater também avisa os erros por evento: sem um ouvinte, um 'error' derrubaria o processo.
    updater.on('error', () => {
      if (st.estado === 'instalando' && instalacaoDisparada) {
        timerInstalar = limpar(timerInstalar);
        instalacaoDisparada = false;
        mudar({ estado: 'erro_instalacao', mensagem: MSG_ERRO_INSTALAR });
      }
    });
    updater.on('download-progress', (p) => {
      if (st.estado !== 'baixando') return;
      vigiar(seq);
      const pct = Math.max(0, Math.min(100, Math.floor(Number(p && p.percent) || 0)));
      if (pct !== st.progresso) mudar({ progresso: pct });
    });
  }

  /** Procura uma versão nova. Nunca lança: falha vira 'erro_verificacao' (não bloqueia) e tenta de novo depois. */
  async function verificar() {
    if (!updater || !ligado || BLOQUEIA.has(st.estado) || st.estado === 'verificando') return publico();
    timerProxima = limpar(timerProxima);
    const meu = ++seq;
    ultimaVerificacao = agora();
    mudar({ estado: 'verificando', mensagem: null });
    let r = null;
    let falhou = false;
    try { r = await comLimite(Promise.resolve().then(() => updater.checkForUpdates()), limiteVerificacaoMs); } catch { falhou = true; }
    if (meu !== seq || !ligado) return publico();
    st.jaVerificou = true;
    const nova = !falhou && r && r.isUpdateAvailable === true && r.updateInfo ? versaoValida(r.updateInfo.version) : null;
    if (falhou || (r && r.isUpdateAvailable === true && !nova)) {
      mudar({ estado: 'erro_verificacao', mensagem: 'Não foi possível procurar atualizações agora (sem internet?). O programa tenta de novo sozinho.' });
      agendar(esperaErroMs);
    } else if (nova) {
      mudar({ estado: 'disponivel', versaoNova: nova, progresso: 0, mensagem: null }); // daqui em diante não procura mais
    } else {
      mudar({ estado: 'atualizado', mensagem: null });
      agendar(intervaloMs);
    }
    return publico();
  }

  // Download parado (internet caiu no meio sem erro): depois de alguns minutos sem progresso vira erro (com "Tentar de novo").
  function vigiar(meu) {
    timerVigia = limpar(timerVigia);
    timerVigia = temporizador.setTimeout(() => {
      timerVigia = null;
      if (meu === seq && st.estado === 'baixando') { seq++; mudar({ estado: 'erro_download', mensagem: MSG_ERRO_DOWNLOAD }); }
    }, limiteSemProgressoMs);
  }

  /** Clique em "Atualizar agora" (ou "Tentar de novo"): baixa, salva tudo e instala (o programa fecha e abre de novo). */
  async function instalar() {
    if (!updater) throw erroApp('Atualização indisponível neste computador.', 'SEM_ATUALIZACAO');
    if (st.estado === 'baixando' || st.estado === 'instalando') return publico(); // clique repetido
    if (!['disponivel', 'erro_download', 'erro_instalacao'].includes(st.estado)) throw erroApp('Nenhuma atualização para instalar agora.', 'SEM_ATUALIZACAO');
    const meu = ++seq;
    if (!baixou) {
      mudar({ estado: 'baixando', progresso: 0, mensagem: null });
      vigiar(meu);
      try {
        await updater.downloadUpdate();
      } catch {
        if (meu === seq) { timerVigia = limpar(timerVigia); mudar({ estado: 'erro_download', mensagem: MSG_ERRO_DOWNLOAD }); }
        return publico();
      }
      if (meu !== seq) return publico();
      timerVigia = limpar(timerVigia);
      baixou = true; // sha512 conferido pelo electron-updater
    }
    mudar({ estado: 'instalando', progresso: 100, mensagem: null });
    try { await comLimite(Promise.resolve().then(antesDeInstalar), limiteAntesMs); } catch { /* instala assim mesmo: o que foi feito já está gravado no computador */ }
    if (meu !== seq) return publico();
    ligado = false; // nenhuma procura nova enquanto fecha
    timerProxima = limpar(timerProxima);
    instalacaoDisparada = true;
    try {
      updater.quitAndInstall(true, true); // silencioso (/S) e abre o programa de novo no fim (--force-run)
    } catch {
      instalacaoDisparada = false;
      ligado = true;
      mudar({ estado: 'erro_instalacao', mensagem: MSG_ERRO_INSTALAR });
      return publico();
    }
    // O programa deveria fechar em segundos; se continuar aberto, mostra o erro (com "Tentar de novo").
    timerInstalar = temporizador.setTimeout(() => {
      timerInstalar = null;
      if (st.estado === 'instalando' && instalacaoDisparada && meu === seq) { instalacaoDisparada = false; ligado = true; mudar({ estado: 'erro_instalacao', mensagem: MSG_ERRO_INSTALAR }); }
    }, limiteInstalarMs);
    return publico();
  }

  return {
    /** Ao abrir o programa: procura na hora (e depois a cada 30 min). */
    iniciar() {
      if (!updater || ligado) return;
      ligado = true;
      verificar();
    },
    estado: () => publico(),
    instalar,
    verificar,
    /** A janela voltou a ter o foco: procura se faz tempo (computador que dormiu, programa esquecido aberto). */
    aoFocar() {
      if (!updater || !ligado || BLOQUEIA.has(st.estado) || st.estado === 'verificando') return;
      if (agora() - ultimaVerificacao >= intervaloMs) verificar();
    },
    parar() {
      ligado = false;
      timerProxima = limpar(timerProxima);
      timerVigia = limpar(timerVigia);
      timerInstalar = limpar(timerInstalar);
    },
  };
}

module.exports = { criarAtualizacao, escolherAtualizador, configurarAtualizador, versaoValida, ORIGEM, PREFIXO_TAG, NOME_PRODUTO, BLOQUEIA };
