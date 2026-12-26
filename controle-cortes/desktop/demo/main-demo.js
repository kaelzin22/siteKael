'use strict';
// BN ESTOQUE — VERSÃO DE DEMONSTRAÇÃO (QA 31). Processo principal SÓ da demonstração para Windows.
//
// A mesma tela do programa (renderer/), mas quem responde é o renderer/mock-cc.js (contas de exemplo, tudo em memória):
// sem núcleo, sem nuvem, sem licença, sem atualização automática, sem IPC (não há preload: a tela não recebe nenhuma
// ponte para este processo). Qualquer acesso à rede é recusado aqui mesmo.
// Gerada só por `npm run dist:demo` (electron-builder-demo.json). O instalador de verdade (`npm run dist:win`) nunca leva
// este arquivo, o demo/demonstracao.json nem o mock-cc.js (scripts/conferir-instalador.js recusa gerar).
const { app, BrowserWindow, Menu, session, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

const TITULO = 'BN ESTOQUE — DEMONSTRAÇÃO';
const RAIZ = path.join(__dirname, '..');
const ARQUIVO_TELA = path.join(RAIZ, 'renderer', 'index.html');
const MARCA = path.join(__dirname, 'demonstracao.json');

/** O endereço (file://) é a tela do app? Compara o caminho (mesma regra de lib/config.js → ehArquivoDaTela). */
function ehTelaDoApp(url) {
  if (typeof url !== 'string' || !/^file:/i.test(url)) return false;
  let caminho;
  try { caminho = fileURLToPath(url.split('#')[0].split('?')[0]); } catch { return false; }
  return process.platform === 'win32' ? caminho.toLowerCase() === ARQUIVO_TELA.toLowerCase() : caminho === ARQUIVO_TELA;
}

function ehDemonstracao() {
  try { return JSON.parse(fs.readFileSync(MARCA, 'utf8')).demonstracao === true; } catch { return false; }
}

// Pasta própria (nunca a do BN ESTOQUE de verdade): %APPDATA%\BN ESTOQUE Demonstracao. A trava de "uma janela só" é por
// pasta, então a demonstração e o programa de verdade podem ficar abertos juntos sem um atrapalhar o outro.
app.setPath('userData', path.join(app.getPath('appData'), 'BN ESTOQUE Demonstracao'));
if (process.platform === 'win32') app.setAppUserModelId('br.com.bnestoque.demo');

// Corretor ortográfico desligado e sem baixar dicionário: o Electron baixava o dicionário do Google ao criar a sessão
// (visto no Linux), antes de qualquer janela; era o único acesso à rede da demonstração.
app.on('session-created', (s) => {
  try { s.setSpellCheckerEnabled(false); } catch { /* sem corretor neste sistema */ }
  try { s.setSpellCheckerLanguages([]); } catch { /* idem (macOS) */ }
  try { s.setSpellCheckerDictionaryDownloadURL('file:///bn-estoque-demonstracao-sem-dicionario/'); } catch { /* idem */ }
});

if (!ehDemonstracao()) {
  // Sem a marca da demonstração este arquivo não roda (não dá para "virar" outro programa).
  app.whenReady().then(() => { dialog.showErrorBox(TITULO, 'Arquivo da demonstração incompleto.'); app.exit(1); });
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let janela = null;
  let recusadas = 0;

  app.on('second-instance', () => {
    if (janela) { if (janela.isMinimized()) janela.restore(); janela.focus(); }
  });

  function criarJanela() {
    janela = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 1024,
      minHeight: 560,
      useContentSize: true,
      backgroundColor: '#eef2f7',
      title: TITULO,
      icon: path.join(RAIZ, 'renderer', 'img', 'icone.png'),
      show: false,
      webPreferences: {
        // Sem preload: o mock-cc.js monta o window.cc dentro da própria página.
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        spellcheck: false,
        devTools: false,
      },
    });
    // O título da janela fica sempre com "DEMONSTRAÇÃO" (a página tenta trocar para "BN ESTOQUE").
    janela.on('page-title-updated', (e) => e.preventDefault());
    janela.once('ready-to-show', () => janela.show());
    janela.webContents.on('will-navigate', (e, url) => { if (!ehTelaDoApp(url)) e.preventDefault(); });
    janela.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    janela.webContents.on('will-attach-webview', (e) => e.preventDefault());
    janela.on('closed', () => { janela = null; });
    janela.loadFile(ARQUIVO_TELA);
  }

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, responder) => responder(false));
    // Nada sai para a internet: só os arquivos do próprio programa (file:) e imagens geradas na tela (data:/blob:).
    session.defaultSession.webRequest.onBeforeRequest((detalhes, responder) => {
      const permitido = /^(file|data|blob):/i.test(detalhes.url);
      if (!permitido) { recusadas += 1; console.warn('[demonstração] acesso à rede recusado:', detalhes.url); }
      responder({ cancel: !permitido });
    });
    criarJanela();
  }).catch((e) => {
    console.error('Falha ao iniciar a demonstração:', e);
    dialog.showErrorBox(TITULO, 'Não foi possível abrir a demonstração. Feche e abra de novo.');
    app.exit(1);
  });

  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (ev, url) => { if (!ehTelaDoApp(url)) ev.preventDefault(); });
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
  app.on('window-all-closed', () => {
    if (recusadas) console.warn(`[demonstração] ${recusadas} acesso(s) à rede recusado(s).`);
    app.quit();
  });
}
