'use strict';
// Processo principal do Electron: janela, segurança e ponte IPC para o núcleo (lib/nucleo.js).
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('./lib/config');
const { criarApi } = require('./lib/api');
const { criarNucleo } = require('./lib/nucleo');
const { criarAtualizacao, escolherAtualizador } = require('./lib/atualizacao');

const ARQUIVO_TELA = path.join(__dirname, 'renderer', 'index.html');
/** A tela pode usar #âncoras; compara só o arquivo (ver config.ehArquivoDaTela). */
const ehTelaDoApp = (url) => config.ehArquivoDaTela(url, ARQUIVO_TELA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let janela = null;
  let nucleo = null;
  let atualizacao = null;
  // Ao fechar: avisa a nuvem antes de sair (ver 'before-quit'). A atualização já faz isso antes de instalar.
  let saindo = false;

  app.on('second-instance', () => {
    if (janela) { if (janela.isMinimized()) janela.restore(); janela.focus(); }
  });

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
        // App instalado: sem DevTools (QA 22). Rodando pelo código-fonte continuam disponíveis.
        devTools: !config.EMPACOTADO,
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
      deviceId: config.idDoAparelho(app.getPath('userData')),
      deviceNome: os.hostname().slice(0, 80) || 'Computador',
      // Sistema do computador (vai no e-mail "Um computador novo quer entrar"): ex.: "Windows 11 Pro".
      deviceSo: String((typeof os.version === 'function' && os.version()) || os.type() || '').slice(0, 80),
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

    // Atualização obrigatória (QA 31, lib/atualizacao.js): só no programa instalado no Windows (origem fixa no código).
    const espera = (ms) => new Promise((ok) => { const t = setTimeout(ok, ms); t.unref?.(); });
    const atualizador = escolherAtualizador({
      empacotado: config.EMPACOTADO, nomeApp: app.getName(), env: process.env, pastaTestes: path.join(__dirname, 'test'),
    });
    atualizacao = criarAtualizacao({
      updater: atualizador,
      versaoAtual: app.getVersion(),
      emitir: (estado) => { if (janela && !janela.isDestroyed()) janela.webContents.send('atualizacao', estado); },
      // Antes de instalar: manda para a nuvem o que falta, grava o backup e libera a vaga deste computador. O instalador
      // fecha o programa logo depois (não dá tempo de fazer isso no 'before-quit').
      antesDeInstalar: async () => {
        saindo = true;
        await Promise.race([Promise.resolve().then(() => nucleo.sync.agora()).catch(() => {}), espera(15_000)]);
        await Promise.race([Promise.resolve().then(() => nucleo.encerrar()).catch(() => {}), espera(4_000)]);
      },
    });
    if (atualizador && atualizador.__falso && !config.EMPACOTADO) globalThis.__ccAtualizacao = atualizacao; // só testes
    FUNCOES.set('atualizacao.estado', async () => atualizacao.estado());
    FUNCOES.set('atualizacao.instalar', async () => atualizacao.instalar());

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
        // `dados` (detalhes vindos da nuvem: tentativas_restantes, travado_ate, email_mascarado...): só JSON simples.
        let dados;
        if (e && e.codigo && e.dados && typeof e.dados === 'object') { try { dados = JSON.parse(JSON.stringify(e.dados)); } catch { dados = undefined; } }
        return { ok: false, erro: { message: (e && e.codigo && e.message) || 'Erro inesperado.', codigo: (e && e.codigo) || 'ERRO', ...(dados ? { dados } : {}) } };
      }
    });

    atualizacao.iniciar(); // procura já, enquanto a janela abre
    app.on('browser-window-focus', () => atualizacao.aoFocar());
    criarJanela();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) criarJanela(); });
  }).catch((e) => {
    // Sem isto o programa ficava aberto sem janela (e, com a trava de instância única, abrir de novo não fazia nada).
    console.error('Falha ao iniciar:', e);
    dialog.showErrorBox('BN ESTOQUE', 'Não foi possível iniciar o programa (arquivo em uso por outro programa, sem permissão ou disco cheio). Feche outros programas e abra o BN ESTOQUE de novo.');
    app.exit(1);
  });

  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (ev, url) => { if (!ehTelaDoApp(url)) ev.preventDefault(); });
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  // Ao fechar: avisa a nuvem que este computador parou de usar a conta (libera a vaga dos 3) e só então sai.
  app.on('before-quit', (ev) => {
    if (atualizacao) atualizacao.parar();
    if (saindo || !nucleo) return;
    saindo = true;
    ev.preventDefault();
    Promise.resolve(nucleo.encerrar()).catch(() => {}).finally(() => app.quit());
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
