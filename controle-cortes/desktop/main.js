'use strict';
// Processo principal do Electron: janela, segurança e ponte IPC para o núcleo (lib/nucleo.js).
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const config = require('./lib/config');
const { criarApi } = require('./lib/api');
const { criarNucleo } = require('./lib/nucleo');

const ARQUIVO_TELA = path.join(__dirname, 'renderer', 'index.html');
const URL_TELA = pathToFileURL(ARQUIVO_TELA).href;
/** A tela pode usar #âncoras; compara só o arquivo. */
const ehTelaDoApp = (url) => typeof url === 'string' && url.split('#')[0].split('?')[0] === URL_TELA;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let janela = null;
  let nucleo = null;

  app.on('second-instance', () => {
    if (janela) { if (janela.isMinimized()) janela.restore(); janela.focus(); }
  });

  /** Identificador deste computador (UUID criado na 1ª execução). */
  function idDoAparelho() {
    const arquivo = path.join(app.getPath('userData'), 'aparelho.json');
    try {
      const d = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
      if (typeof d.device_id === 'string' && /^[0-9a-f-]{36}$/.test(d.device_id)) return d.device_id;
    } catch { /* primeira execução */ }
    const deviceId = crypto.randomUUID();
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    fs.writeFileSync(arquivo, JSON.stringify({ device_id: deviceId, criado_em: new Date().toISOString() }));
    return deviceId;
  }

  const cofre = {
    disponivel: () => safeStorage.isEncryptionAvailable(),
    cifrar: (texto) => safeStorage.encryptString(texto).toString('base64'),
    decifrar: (b64) => safeStorage.decryptString(Buffer.from(b64, 'base64')),
  };

  function criarJanela() {
    janela = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 1024,
      minHeight: 560, // notebook 1366x768 com o Windows em 125%: só ~574 px úteis de altura
      useContentSize: true, // tamanhos valem para a área útil (sem bordas do Windows): 1024 px de verdade
      backgroundColor: '#eef2f7',
      title: 'BN ESTOQUE',
      icon: path.join(__dirname, 'renderer', 'img', 'icone.png'),
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        spellcheck: false,
      },
    });
    janela.once('ready-to-show', () => janela.show());
    // Nada de navegar para fora da tela do app nem abrir janelas novas.
    janela.webContents.on('will-navigate', (e, url) => { if (!ehTelaDoApp(url)) e.preventDefault(); });
    janela.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    janela.webContents.on('will-attach-webview', (e) => e.preventDefault());
    janela.on('closed', () => { janela = null; });
    janela.loadFile(ARQUIVO_TELA);
  }

  app.whenReady().then(() => {
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, responder) => responder(false));

    const chavePublicaPem = config.lerChavePublica();
    if (!chavePublicaPem) console.warn('AVISO: chave pública da licença não encontrada (ver desktop/lib/config.js).');

    nucleo = criarNucleo({
      pastaDados: app.getPath('userData'),
      pastaDocumentos: app.getPath('documents'),
      cofre,
      api: criarApi({ baseUrl: config.nuvemUrl, recusar: config.problemaUrlNuvem(config.nuvemUrl) }),
      chavePublicaPem,
      deviceId: idDoAparelho(),
      deviceNome: os.hostname().slice(0, 80) || 'Computador',
      emitir: (evento, dados) => { if (janela && !janela.isDestroyed()) janela.webContents.send(evento, dados); },
      dialogos: {
        async salvar(sugestao) {
          const r = await dialog.showSaveDialog(janela, {
            title: 'Salvar backup', defaultPath: sugestao, filters: [{ name: 'Backup do BN ESTOQUE', extensions: ['json'] }],
          });
          return r.canceled ? null : r.filePath;
        },
        async abrir() {
          const r = await dialog.showOpenDialog(janela, {
            title: 'Carregar backup', properties: ['openFile'], filters: [{ name: 'Backup do BN ESTOQUE', extensions: ['json'] }],
          });
          return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
        },
        async abrirPasta(pasta) {
          fs.mkdirSync(pasta, { recursive: true });
          await shell.openPath(pasta);
        },
      },
    });

    // Lista fechada de funções que a tela pode chamar.
    const FUNCOES = new Map();
    for (const [chave, valor] of Object.entries(nucleo)) {
      if (chave.startsWith('_') || chave === 'encerrar') continue;
      if (typeof valor === 'function') FUNCOES.set(chave, valor);
      else if (valor && typeof valor === 'object') {
        for (const [sub, fn] of Object.entries(valor)) if (typeof fn === 'function') FUNCOES.set(`${chave}.${sub}`, fn);
      }
    }

    // Abrir link externo (ex.: boleto) no navegador padrão: só https de domínios do Asaas.
    FUNCOES.set('abrirExterno', async (url) => {
      let u;
      try { u = new URL(String(url)); } catch { u = null; }
      const permitido = u && u.protocol === 'https:' && (u.hostname === 'asaas.com' || u.hostname.endsWith('.asaas.com'));
      if (!permitido) { const e = new Error('Link não permitido.'); e.codigo = 'PROIBIDO'; throw e; }
      await shell.openExternal(u.href);
      return true;
    });

    ipcMain.handle('cc', async (evento, nome, args) => {
      // Só a tela do próprio app pode chamar.
      if (!evento.senderFrame || !ehTelaDoApp(evento.senderFrame.url)) {
        return { ok: false, erro: { message: 'Origem não permitida.', codigo: 'PROIBIDO' } };
      }
      const fn = typeof nome === 'string' ? FUNCOES.get(nome) : null;
      if (!fn) return { ok: false, erro: { message: 'Função desconhecida.', codigo: 'PROIBIDO' } };
      try {
        const valor = await fn(...(Array.isArray(args) ? args : []));
        return { ok: true, valor };
      } catch (e) {
        // Falha ao gravar no disco (cheio, travado por antivírus/OneDrive, sem permissão): mensagem clara.
        // Os erros de sistema têm e.code (ex.: 'ENOSPC'); os do app têm e.codigo.
        if (e && !e.codigo && ['ENOSPC', 'EPERM', 'EBUSY', 'EACCES', 'EROFS', 'EDQUOT'].includes(e.code)) {
          console.error(`Erro de disco em ${nome}:`, e.code);
          return { ok: false, erro: { message: 'Não foi possível gravar neste computador (disco cheio, arquivo em uso por outro programa ou sem permissão). Libere espaço ou feche outros programas e tente de novo.', codigo: 'ERRO_DISCO' } };
        }
        if (!e || !e.codigo) console.error(`Erro em ${nome}:`, e);
        return { ok: false, erro: { message: (e && e.codigo && e.message) || 'Erro inesperado.', codigo: (e && e.codigo) || 'ERRO' } };
      }
    });

    criarJanela();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) criarJanela(); });
  });

  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (ev, url) => { if (!ehTelaDoApp(url)) ev.preventDefault(); });
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  // Ao fechar: avisa a nuvem que este computador parou de usar a conta (libera a vaga dos 3) e só então sai.
  let saindo = false;
  app.on('before-quit', (ev) => {
    if (saindo || !nucleo) return;
    saindo = true;
    ev.preventDefault();
    Promise.resolve(nucleo.encerrar()).catch(() => {}).finally(() => app.quit());
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
