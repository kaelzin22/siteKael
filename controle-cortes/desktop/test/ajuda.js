'use strict';
// Ajuda dos testes do desktop: pastas temporárias, cofre falso e nuvem real num processo separado.
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const pastaTemp = (prefixo = 'cc-desk-') => fs.mkdtempSync(path.join(os.tmpdir(), prefixo));

/** Simula o safeStorage do Electron (só para teste: "cifra" invertendo o texto). */
const cofreFalso = {
  disponivel: () => true,
  cifrar: (t) => Buffer.from([...t].reverse().join('')).toString('base64'),
  decifrar: (b) => [...Buffer.from(b, 'base64').toString()].reverse().join(''),
};

function portaLivre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

/** Sobe nuvem/server.js de verdade (processo filho) numa porta livre. */
async function subirNuvemProcesso() {
  const dataDir = pastaTemp('cc-nuvem-int-');
  const porta = await portaLivre();
  const servidor = path.join(__dirname, '..', '..', 'nuvem', 'server.js');
  const filho = spawn(process.execPath, ['--no-warnings', servidor], {
    env: { ...process.env, PORT: String(porta), DATA_DIR: dataDir, ADMIN_USUARIO: 'admin.int', ADMIN_SENHA: 'senha-admin-int', ADMIN_EMAIL: 'admin@int.teste', ASAAS_API_KEY: '', ASAAS_WEBHOOK_TOKEN: 'tok', EMAIL_MODO: 'arquivo', NODE_ENV: 'test', URL_PUBLICA: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let saida = '';
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('nuvem não subiu: ' + saida)), 10_000);
    filho.stdout.on('data', (d) => { saida += d; if (saida.includes('rodando')) { clearTimeout(t); resolve(); } });
    filho.stderr.on('data', (d) => { saida += d; });
    filho.on('exit', (c) => { clearTimeout(t); reject(new Error('nuvem saiu com ' + c + ': ' + saida)); });
  });
  const base = `http://127.0.0.1:${porta}`;
  return {
    base, porta, dataDir,
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'),
    async parar() {
      filho.removeAllListeners('exit');
      await new Promise((r) => { filho.once('exit', r); filho.kill('SIGTERM'); });
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); // Windows: o processo pode levar um instante para soltar o banco
    },
  };
}

/** fetch que pode "perder a internet". */
function redeControlavel() {
  const rede = { offline: false };
  // `travarSync`: a sincronização fica pendurada até `soltar()` (nuvem lenta); o resto da rede segue normal.
  const presos = [];
  rede.soltar = () => { for (const f of presos.splice(0)) f(); };
  rede.fetch = (...args) => {
    if (rede.offline) return Promise.reject(new TypeError('fetch failed'));
    if (rede.travarSync && String(args[0]).includes('/v1/sync')) return new Promise((_, rej) => presos.push(() => rej(new TypeError('fetch failed'))));
    return globalThis.fetch(...args);
  };
  return rede;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Deixa as promessas pendentes andarem (respostas do fetch falso etc.). */
const descarregar = async (voltas = 30) => { for (let i = 0; i < voltas; i++) await new Promise((r) => setImmediate(r)); };

/**
 * Relógio + temporizador falsos para o núcleo (relogio/temporizador injetáveis).
 * `avancar(ms)` dispara, em ordem, os timers que vencem no intervalo, deixando as promessas andarem.
 */
function relogioFalso(inicioMs = Date.now()) {
  const r = { agora: inicioMs, timers: new Map(), seq: 0, esperas: [] };
  r.relogio = () => new Date(r.agora);
  r.temporizador = {
    setTimeout: (fn, ms) => { const id = ++r.seq; r.esperas.push(ms); r.timers.set(id, { quando: r.agora + ms, fn }); return id; },
    clearTimeout: (id) => { r.timers.delete(id); },
  };
  r.avancar = async (ms) => {
    const alvo = r.agora + ms;
    for (;;) {
      let prox = null;
      for (const [id, t] of r.timers) if (t.quando <= alvo && (!prox || t.quando < prox[1].quando)) prox = [id, t];
      if (!prox) break;
      r.timers.delete(prox[0]);
      r.agora = Math.max(r.agora, prox[1].quando);
      prox[1].fn();
      await descarregar();
    }
    r.agora = alvo;
    await descarregar();
  };
  return r;
}

// ---------- e-mails da nuvem de teste (EMAIL_MODO=arquivo: GET /v1/dev/emails, só fora de produção) ----------
// Fazem o papel do dono lendo o e-mail: pegam o código de 6 números e clicam em "Permitir". Usam o fetch de verdade
// (não a rede "sem internet" do teste): o e-mail chega pelo celular do dono.

const emailDe = (usuario) => String(usuario).trim().toLowerCase() + '@empresa.teste';

async function emailsDaNuvem(base, para) {
  const r = await fetch(`${String(base).replace(/\/+$/, '')}/v1/dev/emails${para ? '?para=' + encodeURIComponent(para) : ''}`);
  if (!r.ok) throw new Error('rota de e-mails de teste respondeu ' + r.status);
  return r.json();
}
async function ultimoCodigo(base, para) {
  const lista = await emailsDaNuvem(base, para); // mais novo primeiro
  for (let i = 0; i < lista.length; i++) {
    const m = /Código: (\d{6})/.exec(lista[i].texto || '');
    if (m) return m[1];
  }
  throw new Error('nenhum código no e-mail de ' + para);
}
/** Token do último link (tipo 'aparelho' → e-mail "computador novo"; 'principal' → troca do principal) da conta. */
async function ultimoLink(base, usuario, tipo = 'aparelho') {
  const lista = await emailsDaNuvem(base);
  const assunto = tipo === 'principal' ? 'Trocar o computador principal da conta ' : 'Um computador novo quer entrar na conta ';
  for (let i = 0; i < lista.length; i++) {
    const e = lista[i];
    if (String(e.assunto).toLowerCase() !== (assunto + usuario).toLowerCase()) continue;
    const m = /\/link\/([A-Za-z0-9_-]{43})/.exec(e.texto || '');
    if (m) return m[1];
  }
  throw new Error('nenhum link no e-mail da conta ' + usuario);
}
/** Clica num botão da página do link (POST do formulário). → {status, html} */
async function clicarLink(base, token, acao) {
  const r = await fetch(`${String(base).replace(/\/+$/, '')}/link/${token}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'acao=' + encodeURIComponent(acao),
  });
  return { status: r.status, html: await r.text() };
}

/**
 * Para os testes de antes da QA 17: o núcleo completa sozinho as etapas de e-mail —
 * registrar() sem e-mail usa "<usuario>@empresa.teste", lê o código e confirma (→ EstadoLogin, como antes);
 * entrar() num computador novo clica em "Permitir" no e-mail e espera a aprovação (→ EstadoLogin).
 */
function automatizar(nucleo, base) {
  const registrar = nucleo.registrar;
  const entrar = nucleo.entrar;
  nucleo.registrar = async (dados) => {
    const d = { ...(dados || {}) };
    if (d.email === undefined && typeof d.usuario === 'string') d.email = emailDe(d.usuario);
    await registrar(d);
    return nucleo.confirmarCadastro({ codigo: await ultimoCodigo(base, d.email) });
  };
  nucleo.entrar = async (dados) => {
    try {
      return await entrar(dados);
    } catch (e) {
      if (e.codigo !== 'APARELHO_AGUARDANDO') throw e;
      const { status } = await clicarLink(base, await ultimoLink(base, dados.usuario), 'permitir');
      if (status !== 200) throw new Error('Permitir respondeu ' + status);
      const r = await nucleo.aprovacao.consultar();
      if (r.situacao !== 'aprovado') throw Object.assign(new Error('aprovação: ' + r.situacao), { codigo: 'APROVACAO_' + r.situacao });
      return r.estado;
    }
  };
  return nucleo;
}

/** Para criarNuvem nos testes do desktop: e-mail do admin, e-mails em arquivo e limites novos (QA 17) folgados. */
const NUVEM_TESTE = {
  adminEmail: 'admin@teste.local', emailModo: 'arquivo', urlPublica: '',
  limiteCodigoIp: 1e6, limiteEsqueciIp: 1e6, limiteEsqueciUsuario: 1e6, limiteEmailDestino: 1e6, limiteEmailConta: 1e6,
  limiteAprovacaoConta: 1e6, limiteAprovacaoAparelho: 1e6, limitePedidoIp: 1e6, limiteLinkIp: 1e6, limitePinIp: 1e6,
};

/** criarNucleo + automatizar (a nuvem de teste é a do `api.baseUrl`). */
function criarNucleoTeste(op) {
  const { criarNucleo } = require('../lib/nucleo');
  return automatizar(criarNucleo(op), op.api.baseUrl);
}

/**
 * criarApi que, para os testes de antes da QA 17, completa as etapas de e-mail nas chamadas diretas:
 * POST /v1/registrar sem e-mail → e-mail "<usuario>@empresa.teste" + código → Sessão (como antes);
 * POST /v1/entrar num computador novo → "Permitir" no e-mail + consulta do pedido → Sessão.
 */
function criarApiTeste(op) {
  const { criarApi } = require('../lib/api');
  const api = criarApi(op);
  const base = api.baseUrl;
  async function chamar(metodo, rota, o = {}) {
    if (metodo === 'POST' && rota === '/v1/registrar' && o.corpo && o.corpo.email === undefined) {
      const corpo = { ...o.corpo, email: emailDe(o.corpo.usuario) };
      const r = await api.chamar(metodo, rota, { ...o, corpo });
      const codigo = await ultimoCodigo(base, corpo.email);
      return api.chamar('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r.cadastro_id, codigo, device_id: corpo.device_id } });
    }
    if (metodo === 'POST' && rota === '/v1/entrar') {
      try {
        return await api.chamar(metodo, rota, o);
      } catch (e) {
        if (e.codigo !== 'APARELHO_AGUARDANDO') throw e;
        await clicarLink(base, await ultimoLink(base, o.corpo.usuario), 'permitir');
        const r = await api.chamar('POST', '/v1/aparelhos/pedido', { corpo: { pedido_id: e.dados.pedido_id, pedido_segredo: e.dados.pedido_segredo, device_id: o.corpo.device_id } });
        if (r.situacao !== 'aprovado') throw Object.assign(new Error('aprovação: ' + r.situacao), { codigo: 'APROVACAO_' + r.situacao });
        return r.sessao;
      }
    }
    return api.chamar(metodo, rota, o);
  }
  return { ...api, chamar };
}

module.exports = {
  criarNucleoTeste, criarApiTeste, NUVEM_TESTE,
  pastaTemp, cofreFalso, subirNuvemProcesso, redeControlavel, esperar, descarregar, relogioFalso,
  emailDe, emailsDaNuvem, ultimoCodigo, ultimoLink, clicarLink, automatizar,
};
