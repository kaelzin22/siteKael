'use strict';
// Atualizador FALSO para os testes da atualização obrigatória (QA 31). Imita o electron-updater (checkForUpdates,
// downloadUpdate, quitAndInstall, eventos 'download-progress' e 'error').
// Só é carregado pelo código-fonte: main.js → lib/atualizacao.js escolherAtualizador, com
//   CC_TESTE_ATUALIZADOR=<caminho deste arquivo>  e  CC_TESTE_ATUALIZACAO='{"versao":"9.9.9", ...}'
// (o programa instalado ignora as duas variáveis). Opções do JSON:
//   versao              versão "publicada" (null = nenhuma nova)
//   falharVerificacao   true = a procura dá erro (sem internet)
//   falhasDownload      quantos downloads falham no meio antes de um dar certo
//   demoraMs            demora da procura
//   marcador            arquivo gravado no quitAndInstall (o teste confere que só acontece depois do clique)
// O teste muda as opções com o programa aberto por globalThis.__ccAtualizadorFalso.cfg (Playwright app.evaluate).
const fs = require('node:fs');
const { EventEmitter } = require('node:events');

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function criarAtualizadorFalso({ env = process.env } = {}) {
  let cfg = {};
  try { cfg = JSON.parse(env.CC_TESTE_ATUALIZACAO || '{}') || {}; } catch { cfg = {}; }
  const u = new EventEmitter();
  u.__falso = true;
  u.cfg = cfg;
  u.verificacoes = 0;
  u.downloads = 0;
  u.instalacoes = [];
  u.checkForUpdates = async () => {
    u.verificacoes++;
    await espera(Number(u.cfg.demoraMs) || 300);
    if (u.cfg.falharVerificacao) { const e = new Error('net::ERR_INTERNET_DISCONNECTED'); u.emit('error', e); throw e; }
    const v = u.cfg.versao || null;
    return v ? { isUpdateAvailable: true, updateInfo: { version: v } } : { isUpdateAvailable: false, updateInfo: { version: '0.0.1' } };
  };
  u.downloadUpdate = async () => {
    u.downloads++;
    for (let p = 10; p <= 100; p += 10) {
      await espera(Number(u.cfg.passoMs) || 120);
      if (p === 50 && (Number(u.cfg.falhasDownload) || 0) > 0) {
        u.cfg.falhasDownload--;
        const e = new Error('net::ERR_CONNECTION_RESET');
        u.emit('error', e);
        throw e;
      }
      u.emit('download-progress', { percent: p, transferred: p * 1000, total: 100000, bytesPerSecond: 50000 });
    }
    return ['/tmp/falso/BN ESTOQUE Setup.exe'];
  };
  u.quitAndInstall = (silencioso, abrirDepois) => {
    const registro = { silencioso, abrirDepois, quando: new Date().toISOString(), versao: u.cfg.versao };
    u.instalacoes.push(registro);
    if (u.cfg.marcador) fs.writeFileSync(u.cfg.marcador, JSON.stringify(registro));
    // Como o electron-updater: fecha o programa logo depois (o instalador de verdade abriria a versão nova).
    setImmediate(() => require('electron').app.quit());
  };
  globalThis.__ccAtualizadorFalso = u;
  return u;
}

module.exports = { criarAtualizadorFalso };
