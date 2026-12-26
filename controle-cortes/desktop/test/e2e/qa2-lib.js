'use strict';
// QA2 — utilidades para testes de ponta a ponta com VÁRIOS computadores (instâncias do app Electron REAL,
// cada uma com seu --user-data-dir = device_id próprio) contra uma nuvem REAL local iniciada pelo script.
// Fora do `npm test`. Rodar com: xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa2-<script>.js
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { _electron } = require('playwright');

/**
 * QA 29: todo roteiro e2e que mostrou alguma linha "BUG" (começando por "BUG", com ou sem espaços antes) termina com
 * código 1 — antes uns 30 roteiros terminavam com 0 mesmo tendo achado BUG, e o código de saída não provava nada.
 * Liga sozinho para quem carrega esta biblioteca (a qa21-lib e a qa-fluxo-lib também a carregam); os roteiros que não a
 * usam chamam `require('./qa2-lib').vigiarBugs()`. Não muda o que os roteiros testam nem o que eles mostram.
 */
function vigiarBugs() {
  if (process.__vigiaBugsQa) return process.__vigiaBugsQa;
  const estado = { bugs: 0 };
  process.__vigiaBugsQa = estado;
  const RE_BUG = /^ *BUG/;
  const restos = [];
  for (const fluxo of [process.stdout, process.stderr]) {
    const escrever = fluxo.write.bind(fluxo);
    const r = { texto: '' };
    restos.push(r);
    fluxo.write = function (pedaco, ...resto) {
      try {
        const linhas = (r.texto + (typeof pedaco === 'string' ? pedaco : Buffer.from(pedaco).toString('utf8'))).split('\n');
        r.texto = linhas.pop().slice(-200);
        for (const l of linhas) if (RE_BUG.test(l)) estado.bugs++;
      } catch { /* só conta; nunca atrapalha a escrita */ }
      return escrever(pedaco, ...resto);
    };
  }
  process.on('exit', (codigo) => {
    for (const r of restos) if (RE_BUG.test(r.texto)) estado.bugs++;
    if (estado.bugs && !codigo) process.exitCode = 1;
  });
  return estado;
}
vigiarBugs();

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

// QA 19: a nuvem dos testes é a de verdade (lib/app.js) com e-mails em arquivo (GET /v1/dev/emails) e os limites
// novos da QA 17 folgados (nuvem-e2e.js). Os e-mails (códigos, "Permitir") são lidos pela rota de teste.
// Sempre fora de produção (QA 25): uma ASAAS_API_KEY, RENDER ou ADMIN_* esquecidos no terminal faziam a nuvem de teste
// se achar em produção e não subir (conferências do lançamento) ou trocavam a senha do admin que os testes usam.
const AMBIENTE_TESTE = { NODE_ENV: '', RENDER: '', ASAAS_API_KEY: '', ADMIN_USUARIO: '', ADMIN_SENHA: '', EMAIL_MODO: 'arquivo', URL_PUBLICA: '' };
async function iniciarNuvem(amb) {
  const p = spawn(process.execPath, ['--no-warnings', path.join(__dirname, 'nuvem-e2e.js')], {
    cwd: NUVEM, env: { ...process.env, ...AMBIENTE_TESTE, DATA_DIR: amb.dataDir, PORT: String(amb.porta) }, stdio: ['ignore', 'pipe', 'pipe'],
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

// ---------- e-mails da nuvem de teste ----------
// E-mail de teste da conta (usuários com ponto no fim, como "Q11x.", viram um e-mail válido).
const emailDe = (usuario) => (String(usuario).trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').replace(/\.{2,}/g, '.').replace(/^\.+|\.+$/g, '') || 'conta') + '@empresa.teste';
async function emails(amb, para) {
  const r = await fetch(amb.url + '/v1/dev/emails' + (para ? '?para=' + encodeURIComponent(para) : ''));
  if (!r.ok) throw new Error('rota de e-mails de teste respondeu ' + r.status);
  return r.json(); // mais novo primeiro
}
/** Último código de 6 números mandado para `para` (espera chegar). */
async function ultimoCodigo(amb, para, { depoisDe = 0, ms = 8000 } = {}) {
  const t0 = Date.now();
  for (;;) {
    const l = await emails(amb, para);
    for (const e of l) {
      if (depoisDe && Date.parse(e.em || 0) < depoisDe) continue;
      const m = /Código: (\d{6})/.exec(e.texto || '');
      if (m) return m[1];
    }
    if (Date.now() - t0 > ms) throw new Error('nenhum código no e-mail de ' + para);
    await esperar(150);
  }
}
/** Token do último link da conta: tipo 'aparelho' (computador novo) ou 'principal' (trocar o principal). */
async function ultimoLink(amb, usuario, tipo = 'aparelho', ms = 8000) {
  const assunto = (tipo === 'principal' ? 'Trocar o computador principal da conta ' : 'Um computador novo quer entrar na conta ') + usuario;
  const t0 = Date.now();
  for (;;) {
    const l = await emails(amb);
    for (const e of l) {
      if (String(e.assunto).toLowerCase() !== assunto.toLowerCase()) continue;
      const m = /\/link\/([A-Za-z0-9_-]{43})/.exec(e.texto || '');
      if (m) return m[1];
    }
    if (Date.now() - t0 > ms) throw new Error('nenhum link no e-mail da conta ' + usuario);
    await esperar(150);
  }
}
/** Clica num botão da página do link (POST do formulário: permitir, bloquear ou confirmar). → {status, html} */
async function clicarLink(amb, token, acao) {
  const r = await fetch(amb.url + '/link/' + token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'acao=' + encodeURIComponent(acao) });
  return { status: r.status, html: await r.text() };
}

/** Chamada crua à nuvem (sem completar as etapas de e-mail). */
async function apiCru(amb, metodo, rota, corpo, token) {
  const r = await fetch(amb.url + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const txt = await r.text();
  let j; try { j = JSON.parse(txt); } catch { j = txt; }
  return { status: r.status, corpo: j };
}

/**
 * Para os testes de antes da QA 17: completa sozinha as etapas de e-mail —
 * POST /v1/registrar sem e-mail → e-mail "<usuario>@empresa.teste" + código → Sessão (como antes);
 * POST /v1/entrar num computador novo → "Permitir" no e-mail + consulta do pedido → Sessão.
 */
async function api(amb, metodo, rota, corpo, token) {
  if (metodo === 'POST' && rota === '/v1/registrar' && corpo && corpo.email === undefined) {
    const c = { ...corpo, email: emailDe(corpo.usuario) };
    const r = await apiCru(amb, metodo, rota, c, token);
    if (r.status !== 200 || !r.corpo || !r.corpo.cadastro_id) return r;
    return apiCru(amb, 'POST', '/v1/registrar/confirmar', { cadastro_id: r.corpo.cadastro_id, codigo: await ultimoCodigo(amb, c.email), device_id: c.device_id });
  }
  const r = await apiCru(amb, metodo, rota, corpo, token);
  if (metodo === 'POST' && rota === '/v1/entrar' && r.status === 403 && r.corpo && r.corpo.codigo === 'APARELHO_AGUARDANDO') {
    const d = r.corpo.dados || r.corpo;
    await clicarLink(amb, await ultimoLink(amb, corpo.usuario), 'permitir');
    const p = await apiCru(amb, 'POST', '/v1/aparelhos/pedido', { pedido_id: d.pedido_id, pedido_segredo: d.pedido_segredo, device_id: corpo.device_id });
    if (p.status === 200 && p.corpo && p.corpo.situacao === 'aprovado') return { status: 200, corpo: p.corpo.sessao };
    return p;
  }
  return r;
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
async function entrarAdmin(amb) {
  if (!tokenAdmin || tokenAdmin.amb !== amb) {
    const r = await entrarApi(amb, 'mickael2254', 'mickael2254', 'qa-admin');
    tokenAdmin = { amb, t: r.token };
  }
}
async function admin(amb, acao, usuario, extra = {}) {
  await entrarAdmin(amb);
  const l = await api(amb, 'GET', '/v1/admin/clientes', null, tokenAdmin.t);
  const c = l.corpo.find((x) => x.usuario.toLowerCase() === usuario.toLowerCase());
  if (!c) throw new Error('cliente não encontrado: ' + usuario);
  return api(amb, 'PUT', '/v1/admin/clientes/' + c.conta_id, { acao, senha: 'mickael2254', ...extra }, tokenAdmin.t);
}

/** Todos os computadores da conta, vistos pelo administrador (QA 17: só o principal vê os outros pela conta). */
async function aparelhosDaConta(amb, usuario) {
  await entrarAdmin(amb);
  const l = await api(amb, 'GET', '/v1/admin/clientes', null, tokenAdmin.t);
  const c = l.corpo.find((x) => x.usuario.toLowerCase() === usuario.toLowerCase());
  if (!c) throw new Error('cliente não encontrado: ' + usuario);
  const r = await api(amb, 'GET', `/v1/admin/clientes/${c.conta_id}/aparelhos`, null, tokenAdmin.t);
  if (r.status !== 200) throw new Error('aparelhos (admin) ' + r.status + ' ' + JSON.stringify(r.corpo));
  return r.corpo.aparelhos;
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
  pc.amb = amb;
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

/**
 * Computador novo (QA 17): se a tela "Autorize este computador" aparecer depois de Entrar, clica em "Permitir" no
 * e-mail (como o dono) — a tela continua sozinha. `aprovar: false` deixa a tela esperando (o teste decide).
 */
async function aprovarSePedir(pc, usuario, { aprovar = true, ms = 15000 } = {}) {
  if (!aprovar || !pc.amb) return;
  const w = pc.w;
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const r = await w.evaluate(() => ({
      fase: window.UI && window.UI.app.estado.fase,
      espera: !!document.querySelector('.aguardando'),
      erro: [...document.querySelectorAll('.msg-erro')].some((e) => !e.hidden && e.textContent.trim()),
      modal: !!document.querySelector('.modal:not(.modal-login)'),
    })).catch(() => ({ fase: 'fechou' }));
    if (r.fase !== 'inicial') return;
    if (r.espera) {
      const { status } = await clicarLink(pc.amb, await ultimoLink(pc.amb, usuario), 'permitir');
      if (status !== 200) throw new Error('Permitir respondeu ' + status);
      return;
    }
    if (r.erro || r.modal) return; // senha errada, sem vaga, sem internet...: o teste confere
    await esperar(100);
  }
}

/** Tela inicial → Entrar (usuário + senha) pela interface. Não espera fase (o chamador decide). */
async function entrarUI(pc, usuario, senha, opcoes = {}) {
  const w = pc.w;
  // tela de boas-vindas, ou de contas (círculos)
  const circ = await w.$(`.perfil-circulo[data-usuario="${usuario}"]`);
  if (circ) {
    await circ.click();
    await w.waitForSelector('.modal-login [name=senha]');
    await marcarManter(w, '.modal-login', opcoes.manter);
    await w.fill('.modal-login [name=senha]', senha);
    await w.keyboard.press('Enter');
    await aprovarSePedir(pc, usuario, opcoes);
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
  await marcarManter(w, 'form.form-auth', opcoes.manter);
  await w.click('form.form-auth button[type=submit]');
  await aprovarSePedir(pc, usuario, opcoes);
}
/** Caixa "Manter conectado neste computador" (undefined = não mexe). */
async function marcarManter(w, dentro, querMarcado) {
  if (querMarcado === undefined) return;
  const cb = await w.$(`${dentro} [name=manter]`);
  if (!cb) return;
  if ((await cb.isChecked()) !== !!querMarcado) await w.click(`${dentro} label.check`);
}

// ---------- QA 19: avisos e Configurações ----------
/** Começa a guardar cada aviso (toast) novo da janela; `lerToasts` devolve e esvazia. */
async function vigiarToasts(pc) {
  await pc.w.evaluate(() => {
    if (window.__vigiaToasts) return;
    window.__vigiaToasts = true; window.__toasts = [];
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.textContent.trim()); })))
      .observe(document.body, { childList: true, subtree: true });
  });
}
const lerToasts = (pc) => pc.w.evaluate(() => (window.__toasts || []).splice(0));
/** Configurações → seção ('conta', 'perfis', 'backup', 'computadores', 'assinatura'). */
async function irConfig(pc, secao) {
  await pc.w.click('.aba[data-aba=configuracoes]');
  await pc.w.click(`.config-item[data-secao=${secao}]`);
}
/**
 * Torna o computador `pc` (com a conta aberta) o principal: senha + "Confirmar" no e-mail; espera o app saber
 * (sincroniza). Para os testes de antes da QA 17 em que o computador da tela não foi o que criou a conta.
 */
async function tornarPrincipal(pc, usuario, senha) {
  const r = await pc.w.evaluate((s) => window.cc.aparelhos.pedirPrincipal({ senha: s }).then(() => 'ok', (e) => e.codigo || e.message), senha);
  if (r !== 'JA_PRINCIPAL') {
    if (r !== 'ok') throw new Error('pedirPrincipal: ' + r);
    const { status } = await clicarLink(pc.amb, await ultimoLink(pc.amb, usuario, 'principal'), 'confirmar');
    if (status !== 200) throw new Error('Confirmar (principal) respondeu ' + status);
  }
  for (let i = 0; i < 60; i++) {
    const ok = await pc.w.evaluate(async () => {
      await window.cc.sync.agora().catch(() => {});
      const l = window.UI.app.estado.login;
      return !!(l && l.aparelho && l.aparelho.principal);
    });
    if (ok) return;
    await esperar(300);
  }
  throw new Error('o computador ' + pc.nome + ' não virou o principal');
}
/** Torna principal um computador "de mentira" da API (senha + "Confirmar" no e-mail). */
async function tornarPrincipalApi(amb, usuario, senha, token) {
  const r = await apiCru(amb, 'POST', '/v1/aparelhos/principal', { senha }, token);
  if (r.status === 409 || (r.corpo && r.corpo.codigo === 'JA_PRINCIPAL')) return;
  if (r.status !== 200) throw new Error('pedir principal (API): ' + r.status + ' ' + JSON.stringify(r.corpo));
  const { status } = await clicarLink(amb, await ultimoLink(amb, usuario, 'principal'), 'confirmar');
  if (status !== 200) throw new Error('Confirmar (principal, API) respondeu ' + status);
}
/** Texto visível de uma caixa de erro (vazio se não houver). */
const erroNaTela = (pc, dentro = '') => pc.w.evaluate((d) => [...document.querySelectorAll(d + ' .msg-erro')].filter((e) => !e.hidden && e.textContent.trim()).map((e) => e.textContent.trim()).join(' | '), dentro);

/** Criar conta pela interface: dados + e-mail "<usuario>@empresa.teste" + o código que chega no e-mail. */
async function registrarUI(pc, nome, usuario, senha, { email = emailDe(usuario), codigo = true } = {}) {
  const w = pc.w;
  await w.click('.opcao:has-text("Criar conta")');
  await w.waitForSelector('form.form-auth [name=nome]');
  await w.fill('[name=nome]', nome);
  await w.fill('[name=usuario]', usuario);
  await w.fill('[name=email]', email);
  await w.fill('[name=senha]', senha);
  await w.fill('[name=senha2]', senha);
  const t0 = Date.now() - 2000;
  await w.click('button:has-text("Criar conta e continuar")');
  if (!codigo || !pc.amb) return;
  // Etapa do código (ou erro na própria tela: usuário existe, sem internet...).
  const etapa = await Promise.race([
    w.waitForSelector('form.form-auth [name=codigo]', { timeout: 15000 }).then(() => 'codigo'),
    w.waitForFunction(() => [...document.querySelectorAll('.msg-erro')].some((e) => !e.hidden && e.textContent.trim()), null, { timeout: 15000 }).then(() => 'erro'),
  ]).catch(() => 'nada');
  if (etapa !== 'codigo') return;
  await w.fill('form.form-auth [name=codigo]', await ultimoCodigo(pc.amb, email, { depoisDe: t0 })); // o 6º número envia sozinho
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
  emailDe, emails, ultimoCodigo, ultimoLink, clicarLink, apiCru, aprovarSePedir, marcarManter, vigiarToasts, lerToasts, irConfig, erroNaTela, tornarPrincipal, tornarPrincipalApi, aparelhosDaConta,
  criarAmbiente, iniciarNuvem, pararNuvem, api, entrarApi, semearCortes, admin, abrir, deviceIdDe, fase, esperarFase, foto,
  entrarUI, registrarUI, escolherPerfil, fecharJanela, matar, encerrarTudo, esperar, diaAntes, relatorio, DESKTOP, vigiarBugs,
};
