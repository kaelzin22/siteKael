'use strict';
// Utilidades dos testes de ponta a ponta (QA do fluxo) com o app Electron REAL via Playwright.
// Fora do `npm test`. Rodar com: xvfb-run -a node test/e2e/<script>.js
// Variáveis: QA_DIR (pasta de dados), QA_PORTA (porta da nuvem já rodando em modo teste).
const path = require('node:path');
const fs = require('node:fs');
let _electron;
try { ({ _electron } = require('playwright')); } catch { ({ _electron } = require('/opt/node-tools/node_modules/playwright')); }

const DESKTOP = path.join(__dirname, '..', '..');
const QA_DIR = process.env.QA_DIR || '/tmp/qa-fluxo';
const PORTA = Number(process.env.QA_PORTA || 4105);
const URL_NUVEM = `http://localhost:${PORTA}`;
const SHOTS = path.join(QA_DIR, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

// QA 17: cadastro com código no e-mail e computador novo autorizado pelo e-mail — o api() da qa2-lib completa
// essas etapas sozinho (a nuvem tem de rodar com e-mails em arquivo: test/e2e/nuvem-e2e.js).
const L2 = require('./qa2-lib');
const AMB = { url: URL_NUVEM };
const api = (metodo, rota, corpo, token) => L2.api(AMB, metodo, rota, corpo, token);

/** Computador novo na tela "Este computador precisa ser autorizado": clica "Permitir" no último e-mail (como o dono). */
function autorizarSozinho(w) {
  const usados = new Set();
  const vigia = setInterval(async () => {
    try {
      if (!(await w.$('.aguardando'))) return;
      const l = await L2.emails(AMB);
      for (const e of l) {
        if (!/^Um computador novo quer entrar na conta /.test(e.assunto || '')) continue;
        const m = /\/link\/([A-Za-z0-9_-]{43})/.exec(e.texto || '');
        if (m && !usados.has(m[1])) { usados.add(m[1]); await L2.clicarLink(AMB, m[1], 'permitir'); }
        break;
      }
    } catch { /* janela fechando */ }
  }, 700);
  vigia.unref();
  return () => clearInterval(vigia);
}

let tokenAdmin = null;
async function admin(acao, usuario, extra = {}) {
  if (!tokenAdmin) {
    const r = await api('POST', '/v1/entrar', { usuario: 'mickael2254', senha: 'mickael2254', device_id: '11111111-1111-4111-8111-111111111111', device_nome: 'qa-admin' });
    tokenAdmin = r.corpo.access_token;
  }
  const l = await api('GET', '/v1/admin/clientes', null, tokenAdmin);
  const c = l.corpo.find((x) => x.usuario.toLowerCase() === usuario.toLowerCase());
  if (!c) throw new Error('cliente não encontrado: ' + usuario);
  return api('PUT', '/v1/admin/clientes/' + c.conta_id, { acao, senha: 'mickael2254', ...extra }, tokenAdmin);
}

async function abrir(nome, { largura = 1366, altura = 768, env = {} } = {}) {
  const ud = path.join(QA_DIR, 'ud-' + nome);
  const home = path.join(QA_DIR, 'home-' + nome);
  fs.mkdirSync(home, { recursive: true });
  const app = await _electron.launch({
    executablePath: path.join(DESKTOP, 'node_modules/electron/dist/electron'),
    args: [DESKTOP, '--no-sandbox', '--user-data-dir=' + ud],
    env: { ...process.env, CC_NUVEM_URL: URL_NUVEM, CC_LICENCA_PUBLICA: path.join(QA_DIR, 'nuvem', 'licenca-publica.pem'), HOME: home, ...env },
  });
  const w = await app.firstWindow();
  w.erros = [];
  w.on('pageerror', (e) => w.erros.push('pageerror: ' + e.message));
  w.on('console', (m) => { if (m.type() === 'error') w.erros.push('console: ' + m.text()); });
  app.process().stderr?.on('data', (d) => { const t = String(d); if (/Erro em|Error|TypeError/.test(t)) w.erros.push('main: ' + t.trim().slice(0, 300)); });
  const parar = autorizarSozinho(w);
  app.on('close', parar);
  await tamanho(app, largura, altura);
  await w.waitForSelector('#raiz > *');
  return { app, w };
}

async function tamanho(app, largura, altura) {
  await app.evaluate(({ BrowserWindow }, [l, a]) => {
    const j = BrowserWindow.getAllWindows()[0];
    j.setMinimumSize(800, 600); j.setContentSize(l, a);
  }, [largura, altura]);
}

async function foto(w, nome) {
  const arq = path.join(SHOTS, nome + '.png');
  await w.screenshot({ path: arq });
  return arq;
}

/** Texto visível de um toast que contenha `parte` (espera até ms). */
async function esperarToast(w, parte, ms = 5000) {
  await w.waitForSelector(`.toast:has-text("${parte}")`, { timeout: ms });
}

/** Tela atual pelo estado interno (UI.app.estado.fase). */
const fase = (w) => w.evaluate(() => window.UI.app.estado.fase);

async function esperarFase(w, f, ms = 15000) {
  const t0 = Date.now();
  await w.waitForFunction((x) => window.UI && window.UI.app.estado.fase === x, f, { timeout: ms, polling: 50 });
  return Date.now() - t0;
}

/** Detecta elementos com texto transbordando (cortado sem reticências) ou fora da janela. */
async function problemasLayout(w) {
  return w.evaluate(() => {
    const out = [];
    const W = document.documentElement.clientWidth;
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || !el.offsetParent && cs.position !== 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right > W + 1 && !el.closest('.rolagem-x, .tabela, table')) out.push(`fora da janela (${Math.round(r.right)}>${W}): ${el.tagName}.${el.className} "${(el.textContent || '').trim().slice(0, 40)}"`);
      const so = el.scrollWidth > el.clientWidth + 1 && (cs.overflowX === 'hidden' || cs.overflow === 'hidden') && cs.textOverflow !== 'ellipsis' && el.children.length === 0;
      if (so) out.push(`texto cortado: ${el.tagName}.${el.className} "${(el.textContent || '').trim().slice(0, 40)}"`);
    }
    if (document.documentElement.scrollWidth > W + 1) out.push('rolagem horizontal na página: ' + document.documentElement.scrollWidth);
    return [...new Set(out)].slice(0, 20);
  });
}

module.exports = { api, admin, abrir, emailDe: L2.emailDe, ultimoCodigo: (para, op) => L2.ultimoCodigo(AMB, para, op), tamanho, foto, esperarToast, fase, esperarFase, problemasLayout, QA_DIR, SHOTS, URL_NUVEM };
