'use strict';
// QA2 — utilidades para testes de ponta a ponta com VÁRIOS computadores (instâncias do app Electron REAL,
// cada uma com seu --user-data-dir = device_id próprio) contra uma nuvem REAL local iniciada pelo script.
// Fora do `npm test`. Rodar com: xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa2-<script>.js
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { _electron } = require('playwright');

const RAIZ = path.join(__dirname, '..', '..', '..');
const DESKTOP = process.env.QA_DESKTOP || path.join(RAIZ, 'desktop'); // QA_DESKTOP: outra cópia do app (ex.: versão antiga, para comparar)
const NUVEM = path.join(RAIZ, 'nuvem');
const BASE = process.env.QA2_DIR || '/tmp/claude-0/s/645939933485/scratchpad/qa-e2e';

function criarAmbiente(nome) {
  const dir = path.join(BASE, nome + '-' + Date.now().toString(36));
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  const porta = 20000 + Math.floor(Math.random() * 12000); // abaixo de 32768 (portas efêmeras do Linux: conexões de saída)
  const amb = { dir, porta, url: `http://localhost:${porta}`, dataDir: path.join(dir, 'nuvem'), nuvem: null, apps: [], log: [] };
  fs.mkdirSync(amb.dataDir, { recursive: true });
  return amb;
}

async function iniciarNuvem(amb) {
  const p = spawn(process.execPath, ['--no-warnings', 'server.js'], {
    cwd: NUVEM, env: { ...process.env, DATA_DIR: amb.dataDir, PORT: String(amb.porta), NODE_ENV: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  amb.nuvem = p;
  const out = fs.createWriteStream(path.join(amb.dir, 'nuvem.log'), { flags: 'a' });
  p.stdout.pipe(out); p.stderr.pipe(out);
  p.stderr.on('data', (d) => { const t = String(d); if (/Erro interno|TypeError|ReferenceError|Unhandled/.test(t)) amb.log.push('NUVEM: ' + t.trim().slice(0, 400)); });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(amb.url + '/v1'); if (r.ok) return p; } catch { /* subindo */ }
    await esperar(100);
  }
  throw new Error('nuvem não subiu');
}
async function pararNuvem(amb) {
  const p = amb.nuvem; if (!p) return;
  amb.nuvem = null;
  await new Promise((ok) => { p.once('exit', ok); p.kill('SIGTERM'); setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* */ } }, 3000); });
}

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Dia `n` dias antes de `hoje` (YYYY-MM-DD; passe o `window.UI.hoje()` do app). Cortes de teste com data fixa
 * ('2026-12-01') deixam de ser aceitos com o passar do tempo (a entrada vai de 12 meses atrás até hoje).
 */
function diaAntes(hoje, n) {
  const [a, m, d] = String(hoje).split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d - n)).toISOString().slice(0, 10);
}

async function api(amb, metodo, rota, corpo, token) {
  const r = await fetch(amb.url + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const txt = await r.text();
  let j; try { j = JSON.parse(txt); } catch { j = txt; }
  return { status: r.status, corpo: j };
}

/** Computador "de mentira" só pela API (device_id aleatório). */
async function entrarApi(amb, usuario, senha, nome = 'api') {
  const device_id = crypto.randomUUID();
  const r = await api(amb, 'POST', '/v1/entrar', { usuario, senha, device_id, device_nome: nome });
  return { ...r, device_id, token: r.corpo && r.corpo.access_token };
}

/**
 * Cortes gravados direto na nuvem, como se viessem de outro computador. A baixa no app é sempre no dia do clique
 * (regra do produto): para ter saídas em dias passados num cenário, elas são semeadas assim. `cortes`: objetos
 * parciais ({cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, data_saida?, ...}); devolve-os
 * completos (com id). Depois: `cc.sync.agora()` no app e esperar os cortes aparecerem.
 */
async function semearCortes(amb, usuario, senha, cortes, nome = 'semente') {
  const s = await entrarApi(amb, usuario, senha, nome);
  if (s.status !== 200) throw new Error('semearCortes: entrar ' + s.status + ' ' + JSON.stringify(s.corpo));
  let t = Date.now() - cortes.length * 1000 - 5000;
  const completos = cortes.map((c) => {
    const quando = new Date(t += 1000).toISOString();
    return {
      id: crypto.randomUUID(), valor_peca_centavos: 0, observacao: '', entrada_por: nome, alterado_por: nome,
      criado_em: quando, alterado_em: quando, excluido: 0, data_saida: null, ...c,
      saida_por: c.data_saida ? (c.saida_por || nome) : '',
    };
  });
  for (let i = 0; i < completos.length; i += 400) {
    const r = await api(amb, 'POST', '/v1/sync', { mudancas: completos.slice(i, i + 400) }, s.token);
    if (r.status !== 200) throw new Error('semearCortes: sync ' + r.status + ' ' + JSON.stringify(r.corpo));
  }
  await api(amb, 'POST', '/v1/sair', {}, s.token); // libera a vaga "em uso" deste computador de mentira
  return completos;
}

let tokenAdmin = null;
async function admin(amb, acao, usuario, extra = {}) {
  if (!tokenAdmin || tokenAdmin.amb !== amb) {
    const r = await entrarApi(amb, 'mickael2254', 'mickael2254', 'qa-admin');
    tokenAdmin = { amb, t: r.token };
  }
  const l = await api(amb, 'GET', '/v1/admin/clientes', null, tokenAdmin.t);
  const c = l.corpo.find((x) => x.usuario.toLowerCase() === usuario.toLowerCase());
  if (!c) throw new Error('cliente não encontrado: ' + usuario);
  return api(amb, 'PUT', '/v1/admin/clientes/' + c.conta_id, { acao, senha: 'mickael2254', ...extra }, tokenAdmin.t);
}

/** Abre um "computador" (instância do app). */
async function abrir(amb, nome, { largura = 1300, altura = 820, env = {} } = {}) {
  const ud = path.join(amb.dir, 'ud-' + nome);
  const home = path.join(amb.dir, 'home-' + nome);
  fs.mkdirSync(home, { recursive: true });
  const app = await _electron.launch({
    executablePath: path.join(DESKTOP, 'node_modules/electron/dist/electron'),
    args: [DESKTOP, '--no-sandbox', '--user-data-dir=' + ud],
    env: { ...process.env, CC_NUVEM_URL: amb.url, CC_LICENCA_PUBLICA: path.join(amb.dataDir, 'licenca-publica.pem'), HOME: home, ...env },
  });
  const w = await app.firstWindow();
  const pc = { nome, app, w, ud, erros: [], saida: [], pid: app.process().pid };
  w.on('pageerror', (e) => pc.erros.push(`[${nome}] pageerror: ${e.message}`));
  w.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') pc.erros.push(`[${nome}] console.${m.type()}: ${m.text().slice(0, 300)}`); });
  const proc = app.process();
  const cap = (d) => {
    const t = String(d);
    pc.saida.push(t);
    if (/Erro em|Error|Unhandled|rejection|TypeError|ReferenceError|Falha/i.test(t) && !/gvt1|google\.com|GPU|dbus|Fontconfig|libva|ozone|viz_main|gles|EGL|sandbox/i.test(t)) pc.erros.push(`[${nome}] main: ${t.trim().slice(0, 400)}`);
  };
  proc.stderr?.on('data', cap); proc.stdout?.on('data', cap);
  await app.evaluate(({ BrowserWindow }, [l, a]) => { const j = BrowserWindow.getAllWindows()[0]; j.setContentSize(l, a); }, [largura, altura]).catch(() => {});
  await w.waitForSelector('#raiz > *');
  await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial', null, { timeout: 15000 });
  amb.apps.push(pc);
  return pc;
}

async function deviceIdDe(pc) {
  return JSON.parse(fs.readFileSync(path.join(pc.ud, 'aparelho.json'), 'utf8')).device_id;
}

const fase = (pc) => pc.w.evaluate(() => window.UI.app.estado.fase);
async function esperarFase(pc, f, ms = 20000) {
  const t0 = Date.now();
  await pc.w.waitForFunction((x) => window.UI && window.UI.app.estado.fase === x, f, { timeout: ms, polling: 100 });
  return Date.now() - t0;
}
async function foto(amb, pc, nome) {
  const arq = path.join(amb.dir, 'shots', nome + '.png');
  await pc.w.screenshot({ path: arq }).catch(() => {});
  return arq;
}

/** Tela inicial → Entrar (usuário + senha) pela interface. Não espera fase (o chamador decide). */
async function entrarUI(pc, usuario, senha) {
  const w = pc.w;
  // tela de boas-vindas, ou de contas (círculos)
  const circ = await w.$(`.perfil-circulo[data-usuario="${usuario}"]`);
  if (circ) {
    await circ.click();
    await w.waitForSelector('.modal-login [name=senha]');
    await w.fill('.modal-login [name=senha]', senha);
    await w.keyboard.press('Enter');
    return;
  }
  if (await w.$('form.form-auth [name=usuario]')) { /* já está no formulário de entrar */ }
  else if (await w.$('.perfil-mais')) {
    await w.click('.perfil-mais');
    await w.click('.opcao:has-text("Entrar em outra conta")');
  } else {
    await w.click('.opcao:has-text("Entrar")');
  }
  await w.waitForSelector('form.form-auth [name=usuario]');
  await w.fill('[name=usuario]', usuario);
  await w.fill('[name=senha]', senha);
  await w.click('form.form-auth button[type=submit]');
}

async function registrarUI(pc, nome, usuario, senha) {
  const w = pc.w;
  await w.click('.opcao:has-text("Criar conta")');
  await w.waitForSelector('form.form-auth [name=nome]');
  await w.fill('[name=nome]', nome);
  await w.fill('[name=usuario]', usuario);
  await w.fill('[name=senha]', senha);
  await w.fill('[name=senha2]', senha);
  await w.click('button:has-text("Criar conta e continuar")');
}

/** Na tela de perfis: escolhe (ou cria, se não houver) o perfil e vai ao app. */
async function escolherPerfil(pc, nomePerfil) {
  const w = pc.w;
  await esperarFase(pc, 'perfis');
  // A lista de perfis carrega depois da fase mudar: sem esperar, "existe" dava falso e o "+" tentava criar de novo.
  await w.waitForSelector('.perfis-lista, form.primeiro-perfil');
  const existe = await w.$(`.perfil-circulo:has-text("${nomePerfil}")`);
  if (!existe) {
    if (await w.$('form.primeiro-perfil')) {
      await w.fill('form.primeiro-perfil [name=nome]', nomePerfil);
      await w.click('form.primeiro-perfil button[type=submit]');
    } else {
      await w.click('.perfil-mais');
      await w.fill('.modal [name=nome]', nomePerfil);
      await w.keyboard.press('Enter');
    }
    await w.waitForSelector(`.perfil-circulo:has-text("${nomePerfil}")`);
  }
  await w.click(`.perfil-circulo:has-text("${nomePerfil}")`);
  await esperarFase(pc, 'app');
}

/** Fecha a janela (como o usuário clicando no X) e espera o processo terminar. Retorna ms. */
async function fecharJanela(pc, ms = 15000) {
  const t0 = Date.now();
  const proc = pc.app.process();
  const saiu = new Promise((ok) => { if (proc.exitCode != null) ok(); else proc.once('exit', ok); });
  await pc.app.evaluate(({ BrowserWindow }) => { for (const j of BrowserWindow.getAllWindows()) j.close(); }).catch(() => {});
  const r = await Promise.race([saiu.then(() => 'saiu'), esperar(ms).then(() => 'travou')]);
  return { ms: Date.now() - t0, r };
}
function matar(pc) { try { process.kill(pc.pid, 'SIGKILL'); } catch { /* já saiu */ } }

async function encerrarTudo(amb) {
  for (const pc of amb.apps) { try { await Promise.race([pc.app.close(), esperar(5000)]); } catch { /* */ } matar(pc); }
  await pararNuvem(amb);
}

function relatorio() {
  const linhas = [];
  return {
    ok: (t) => { linhas.push('OK   ' + t); console.log('OK   ' + t); },
    bug: (t) => { linhas.push('BUG  ' + t); console.log('BUG  ' + t); },
    info: (t) => { linhas.push('INFO ' + t); console.log('INFO ' + t); },
    linhas,
  };
}

module.exports = {
  criarAmbiente, iniciarNuvem, pararNuvem, api, entrarApi, semearCortes, admin, abrir, deviceIdDe, fase, esperarFase, foto,
  entrarUI, registrarUI, escolherPerfil, fecharJanela, matar, encerrarTudo, esperar, diaAntes, relatorio, DESKTOP,
};
