'use strict';
// Controle de Cortes — servidor (Node.js 22+, sem dependências externas)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'dados');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_DAYS = 30;
const COOKIE = 'cc_sessao';
const SECURE_COOKIE = process.env.COOKIE_SECURE === '1';

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'cortes.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS empresas (
    id INTEGER PRIMARY KEY,
    nome TEXT NOT NULL,
    retencao_meses INTEGER NOT NULL DEFAULT 12,
    criado_em TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    usuario TEXT NOT NULL UNIQUE COLLATE NOCASE,
    senha_hash TEXT NOT NULL,
    admin INTEGER NOT NULL DEFAULT 0,
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_em TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessoes (
    token TEXT PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    expira_em INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS cortes (
    id INTEGER PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    cliente TEXT NOT NULL,
    referencia TEXT NOT NULL,
    cliente_busca TEXT NOT NULL,
    referencia_busca TEXT NOT NULL,
    total_pecas INTEGER NOT NULL,
    valor_peca_centavos INTEGER NOT NULL DEFAULT 0,
    data_entrada TEXT NOT NULL,
    data_saida TEXT,
    observacao TEXT NOT NULL DEFAULT '',
    entrada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    saida_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    criado_em TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_cortes_busca ON cortes(empresa_id, cliente_busca, referencia_busca);
  CREATE INDEX IF NOT EXISTS idx_cortes_saida ON cortes(empresa_id, data_saida);
`);

// ---------- utilidades ----------
const normalizar = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const limpar = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const hojeISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

function hashSenha(senha) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(senha, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}
function conferirSenha(senha, guardado) {
  const [saltHex, hashHex] = String(guardado).split(':');
  if (!saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(senha, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

class ErroHttp extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}
const falha = (status, msg) => { throw new ErroHttp(status, msg); };

function enviarJson(res, status, dados, headers = {}) {
  const corpo = JSON.stringify(dados);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(corpo);
}

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    let tam = 0; const partes = [];
    req.on('data', (c) => {
      tam += c.length;
      if (tam > 100_000) { reject(new ErroHttp(413, 'Dados grandes demais.')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => {
      if (!partes.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(partes).toString('utf8'))); }
      catch { reject(new ErroHttp(400, 'JSON inválido.')); }
    });
    req.on('error', reject);
  });
}

function lerCookies(req) {
  const out = {};
  for (const p of String(req.headers.cookie || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}

function cookieSessao(token, maxAge) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${SECURE_COOKIE ? '; Secure' : ''}`;
}

function criarSessao(usuarioId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessoes (token, usuario_id, expira_em) VALUES (?, ?, ?)')
    .run(token, usuarioId, Date.now() + SESSION_DAYS * 86400_000);
  return cookieSessao(token, SESSION_DAYS * 86400);
}

function usuarioDaSessao(req) {
  const token = lerCookies(req)[COOKIE];
  if (!token) return null;
  return db.prepare(`
    SELECT u.id, u.nome, u.usuario, u.admin, u.empresa_id, e.nome AS empresa, e.retencao_meses
    FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id JOIN empresas e ON e.id = u.empresa_id
    WHERE s.token = ? AND s.expira_em > ? AND u.ativo = 1`).get(token, Date.now()) || null;
}

// Limite simples de tentativas de login (por IP)
const tentativas = new Map();
function checarLimite(ip) {
  const agora = Date.now();
  const t = tentativas.get(ip) || { n: 0, desde: agora };
  if (agora - t.desde > 15 * 60_000) { t.n = 0; t.desde = agora; }
  t.n++; tentativas.set(ip, t);
  if (t.n > 20) falha(429, 'Muitas tentativas. Aguarde alguns minutos.');
}

function validarSenha(senha) {
  if (typeof senha !== 'string' || senha.length < 6) falha(400, 'A senha precisa ter pelo menos 6 caracteres.');
  if (senha.length > 200) falha(400, 'Senha longa demais.');
}
function validarUsuario(usuario) {
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(usuario)) falha(400, 'Usuário deve ter de 3 a 40 caracteres (letras, números, ponto, hífen ou _).');
}

// Remove cortes que saíram há mais tempo que o prazo de retenção da empresa
function limparAntigos() {
  const r = db.prepare(`
    DELETE FROM cortes WHERE data_saida IS NOT NULL AND EXISTS (
      SELECT 1 FROM empresas e WHERE e.id = cortes.empresa_id AND e.retencao_meses > 0
        AND cortes.data_saida < date('now', '-' || e.retencao_meses || ' months'))`).run();
  db.prepare('DELETE FROM sessoes WHERE expira_em < ?').run(Date.now());
  if (r.changes) console.log(`Limpeza: ${r.changes} corte(s) antigo(s) removido(s).`);
}

const SELECT_CORTE = `
  SELECT c.id, c.cliente, c.referencia, c.total_pecas, c.valor_peca_centavos,
         c.total_pecas * c.valor_peca_centavos AS valor_total_centavos, c.data_entrada, c.data_saida, c.observacao, c.criado_em,
         ue.nome AS entrada_por, us.nome AS saida_por
  FROM cortes c
  LEFT JOIN usuarios ue ON ue.id = c.entrada_por
  LEFT JOIN usuarios us ON us.id = c.saida_por`;

function pegarCorte(empresaId, id) {
  const c = db.prepare(`${SELECT_CORTE} WHERE c.id = ? AND c.empresa_id = ?`).get(Number(id), empresaId);
  if (!c) falha(404, 'Corte não encontrado.');
  return c;
}

function dadosCorte(b) {
  const cliente = limpar(b.cliente);
  const referencia = limpar(b.referencia, 60);
  const total = Number(b.total_pecas);
  const dataEntrada = String(b.data_entrada || '');
  if (!cliente) falha(400, 'Informe o cliente.');
  if (!referencia) falha(400, 'Informe a referência.');
  if (!Number.isInteger(total) || total <= 0 || total > 10_000_000) falha(400, 'Total de peças inválido.');
  if (!dataValida(dataEntrada)) falha(400, 'Data de entrada inválida.');
  const valor = Math.round(Number(String(b.valor_peca ?? 0).replace(',', '.')) * 100);
  if (!Number.isFinite(valor) || valor < 0 || valor > 100_000_000) falha(400, 'Valor por peça inválido.');
  return { cliente, referencia, total, valor, dataEntrada, observacao: limpar(b.observacao, 500) };
}

// ---------- rotas da API ----------
async function api(req, res, url) {
  const metodo = req.method;
  const rota = url.pathname.replace(/\/+$/, '');
  const ip = req.socket.remoteAddress || '';

  // Protege contra requisições de outros sites (CSRF)
  if (metodo !== 'GET') {
    const origem = req.headers.origin;
    if (origem && new URL(origem).host !== req.headers.host) falha(403, 'Origem não permitida.');
    if (!String(req.headers['content-type'] || '').includes('application/json')) falha(415, 'Use JSON.');
  }

  // --- públicas ---
  if (rota === '/api/login' && metodo === 'POST') {
    checarLimite(ip);
    const b = await lerCorpo(req);
    const u = db.prepare('SELECT id, senha_hash, ativo FROM usuarios WHERE usuario = ?').get(limpar(b.usuario, 40));
    if (!u || !u.ativo || !conferirSenha(String(b.senha || ''), u.senha_hash)) falha(401, 'Usuário ou senha incorretos.');
    return enviarJson(res, 200, { ok: true }, { 'Set-Cookie': criarSessao(u.id) });
  }

  if (rota === '/api/registrar-empresa' && metodo === 'POST') {
    checarLimite(ip);
    if (process.env.PERMITIR_CADASTRO === '0') falha(403, 'Cadastro de novas empresas desativado.');
    const b = await lerCorpo(req);
    const empresa = limpar(b.empresa, 80), nome = limpar(b.nome, 80), usuario = limpar(b.usuario, 40);
    if (!empresa) falha(400, 'Informe o nome da empresa.');
    if (!nome) falha(400, 'Informe seu nome.');
    validarUsuario(usuario); validarSenha(b.senha);
    if (db.prepare('SELECT 1 FROM usuarios WHERE usuario = ?').get(usuario)) falha(409, 'Esse nome de usuário já existe.');
    const e = db.prepare('INSERT INTO empresas (nome) VALUES (?)').run(empresa);
    const u = db.prepare('INSERT INTO usuarios (empresa_id, nome, usuario, senha_hash, admin) VALUES (?, ?, ?, ?, 1)')
      .run(e.lastInsertRowid, nome, usuario, hashSenha(b.senha));
    return enviarJson(res, 201, { ok: true }, { 'Set-Cookie': criarSessao(Number(u.lastInsertRowid)) });
  }

  if (rota === '/api/logout' && metodo === 'POST') {
    const token = lerCookies(req)[COOKIE];
    if (token) db.prepare('DELETE FROM sessoes WHERE token = ?').run(token);
    return enviarJson(res, 200, { ok: true }, { 'Set-Cookie': cookieSessao('', 0) });
  }

  // --- daqui pra baixo precisa estar logado ---
  const eu = usuarioDaSessao(req);
  if (!eu) falha(401, 'Faça login para continuar.');
  const emp = eu.empresa_id;
  const soAdmin = () => { if (!eu.admin) falha(403, 'Apenas administradores podem fazer isso.'); };

  if (rota === '/api/eu' && metodo === 'GET') {
    return enviarJson(res, 200, { nome: eu.nome, usuario: eu.usuario, admin: !!eu.admin, empresa: eu.empresa, retencao_meses: eu.retencao_meses });
  }

  if (rota === '/api/resumo' && metodo === 'GET') {
    const r = db.prepare(`SELECT
        COUNT(*) FILTER (WHERE data_saida IS NULL) AS cortes_estoque,
        COALESCE(SUM(total_pecas) FILTER (WHERE data_saida IS NULL), 0) AS pecas_estoque,
        COALESCE(SUM(total_pecas * valor_peca_centavos) FILTER (WHERE data_saida IS NULL), 0) AS valor_estoque_centavos,
        COUNT(*) FILTER (WHERE data_saida IS NOT NULL) AS cortes_saidos,
        COUNT(*) FILTER (WHERE data_saida >= date('now', 'start of month')) AS saidas_mes,
        COUNT(*) FILTER (WHERE data_entrada >= date('now', 'start of month')) AS entradas_mes
      FROM cortes WHERE empresa_id = ?`).get(emp);
    return enviarJson(res, 200, r);
  }

  if (rota === '/api/cortes' && metodo === 'GET') {
    const cliente = normalizar(url.searchParams.get('cliente'));
    const referencia = normalizar(url.searchParams.get('referencia'));
    const status = url.searchParams.get('status') || 'todos';
    const onde = ['c.empresa_id = ?']; const args = [emp];
    if (cliente) { onde.push("c.cliente_busca LIKE ? ESCAPE '\\'"); args.push('%' + cliente.replace(/[\\%_]/g, '\\$&') + '%'); }
    if (referencia) { onde.push("c.referencia_busca LIKE ? ESCAPE '\\'"); args.push('%' + referencia.replace(/[\\%_]/g, '\\$&') + '%'); }
    if (status === 'estoque') onde.push('c.data_saida IS NULL');
    else if (status === 'saiu') onde.push('c.data_saida IS NOT NULL');
    const ordem = status === 'saiu'
      ? 'c.data_saida DESC, c.id DESC'
      : '(c.data_saida IS NOT NULL), c.data_entrada DESC, c.id DESC';
    const limite = Math.min(Number(url.searchParams.get('limite')) || 300, 2000);
    const linhas = db.prepare(`${SELECT_CORTE} WHERE ${onde.join(' AND ')} ORDER BY ${ordem} LIMIT ?`).all(...args, limite);
    return enviarJson(res, 200, linhas);
  }

  if (rota === '/api/cortes' && metodo === 'POST') {
    const d = dadosCorte(await lerCorpo(req));
    const r = db.prepare(`INSERT INTO cortes (empresa_id, cliente, referencia, cliente_busca, referencia_busca, total_pecas, valor_peca_centavos, data_entrada, observacao, entrada_por)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(emp, d.cliente, d.referencia, normalizar(d.cliente), normalizar(d.referencia), d.total, d.valor, d.dataEntrada, d.observacao, eu.id);
    return enviarJson(res, 201, pegarCorte(emp, r.lastInsertRowid));
  }

  if (rota === '/api/clientes' && metodo === 'GET') {
    const l = db.prepare('SELECT cliente FROM cortes WHERE empresa_id = ? GROUP BY cliente_busca ORDER BY MAX(id) DESC LIMIT 500').all(emp);
    return enviarJson(res, 200, l.map((x) => x.cliente));
  }

  let m = rota.match(/^\/api\/cortes\/(\d+)(\/baixa|\/estornar)?$/);
  if (m) {
    const id = Number(m[1]); const acao = m[2];
    const atual = pegarCorte(emp, id);
    if (!acao && metodo === 'GET') return enviarJson(res, 200, atual);
    if (!acao && metodo === 'PUT') {
      const b = await lerCorpo(req);
      const d = dadosCorte(b);
      let saida = atual.data_saida;
      if (atual.data_saida && b.data_saida !== undefined) {
        if (!dataValida(String(b.data_saida))) falha(400, 'Data de saída inválida.');
        saida = b.data_saida;
      }
      if (saida && saida < d.dataEntrada) falha(400, 'A data de saída não pode ser antes da entrada.');
      db.prepare(`UPDATE cortes SET cliente = ?, referencia = ?, cliente_busca = ?, referencia_busca = ?, total_pecas = ?, valor_peca_centavos = ?, data_entrada = ?, data_saida = ?, observacao = ?
        WHERE id = ? AND empresa_id = ?`).run(d.cliente, d.referencia, normalizar(d.cliente), normalizar(d.referencia), d.total, d.valor, d.dataEntrada, saida, d.observacao, id, emp);
      return enviarJson(res, 200, pegarCorte(emp, id));
    }
    if (!acao && metodo === 'DELETE') {
      soAdmin();
      db.prepare('DELETE FROM cortes WHERE id = ? AND empresa_id = ?').run(id, emp);
      return enviarJson(res, 200, { ok: true });
    }
    if (acao === '/baixa' && metodo === 'POST') {
      if (atual.data_saida) falha(409, 'Esse corte já teve baixa.');
      const b = await lerCorpo(req);
      const data = String(b.data_saida || hojeISO());
      if (!dataValida(data)) falha(400, 'Data de saída inválida.');
      if (data < atual.data_entrada) falha(400, 'A data de saída não pode ser antes da entrada.');
      db.prepare('UPDATE cortes SET data_saida = ?, saida_por = ? WHERE id = ? AND empresa_id = ?').run(data, eu.id, id, emp);
      return enviarJson(res, 200, pegarCorte(emp, id));
    }
    if (acao === '/estornar' && metodo === 'POST') {
      if (!atual.data_saida) falha(409, 'Esse corte ainda está em estoque.');
      db.prepare('UPDATE cortes SET data_saida = NULL, saida_por = NULL WHERE id = ? AND empresa_id = ?').run(id, emp);
      return enviarJson(res, 200, pegarCorte(emp, id));
    }
  }

  if (rota === '/api/minha-senha' && metodo === 'POST') {
    const b = await lerCorpo(req);
    const u = db.prepare('SELECT senha_hash FROM usuarios WHERE id = ?').get(eu.id);
    if (!conferirSenha(String(b.atual || ''), u.senha_hash)) falha(400, 'Senha atual incorreta.');
    validarSenha(b.nova);
    db.prepare('UPDATE usuarios SET senha_hash = ? WHERE id = ?').run(hashSenha(b.nova), eu.id);
    return enviarJson(res, 200, { ok: true });
  }

  if (rota === '/api/config' && metodo === 'PUT') {
    soAdmin();
    const b = await lerCorpo(req);
    const meses = Number(b.retencao_meses);
    if (![0, 3, 6, 12, 18, 24, 36].includes(meses)) falha(400, 'Prazo inválido.');
    const nomeEmp = b.empresa !== undefined ? limpar(b.empresa, 80) : eu.empresa;
    if (!nomeEmp) falha(400, 'Informe o nome da empresa.');
    db.prepare('UPDATE empresas SET retencao_meses = ?, nome = ? WHERE id = ?').run(meses, nomeEmp, emp);
    limparAntigos();
    return enviarJson(res, 200, { ok: true });
  }

  if (rota === '/api/usuarios' && metodo === 'GET') {
    soAdmin();
    return enviarJson(res, 200, db.prepare('SELECT id, nome, usuario, admin, ativo, criado_em FROM usuarios WHERE empresa_id = ? ORDER BY nome').all(emp));
  }
  if (rota === '/api/usuarios' && metodo === 'POST') {
    soAdmin();
    const b = await lerCorpo(req);
    const nome = limpar(b.nome, 80), usuario = limpar(b.usuario, 40);
    if (!nome) falha(400, 'Informe o nome.');
    validarUsuario(usuario); validarSenha(b.senha);
    if (db.prepare('SELECT 1 FROM usuarios WHERE usuario = ?').get(usuario)) falha(409, 'Esse nome de usuário já existe.');
    db.prepare('INSERT INTO usuarios (empresa_id, nome, usuario, senha_hash, admin) VALUES (?, ?, ?, ?, ?)')
      .run(emp, nome, usuario, hashSenha(b.senha), b.admin ? 1 : 0);
    return enviarJson(res, 201, { ok: true });
  }
  m = rota.match(/^\/api\/usuarios\/(\d+)$/);
  if (m && (metodo === 'PUT' || metodo === 'DELETE')) {
    soAdmin();
    const alvo = db.prepare('SELECT id, admin FROM usuarios WHERE id = ? AND empresa_id = ?').get(Number(m[1]), emp);
    if (!alvo) falha(404, 'Usuário não encontrado.');
    const outrosAdmins = () => db.prepare('SELECT COUNT(*) AS n FROM usuarios WHERE empresa_id = ? AND admin = 1 AND ativo = 1 AND id != ?').get(emp, alvo.id).n;
    if (metodo === 'DELETE') {
      if (alvo.id === eu.id) falha(400, 'Você não pode remover a si mesmo.');
      db.prepare('DELETE FROM usuarios WHERE id = ?').run(alvo.id);
      return enviarJson(res, 200, { ok: true });
    }
    const b = await lerCorpo(req);
    if (b.senha !== undefined) {
      validarSenha(b.senha);
      db.prepare('UPDATE usuarios SET senha_hash = ? WHERE id = ?').run(hashSenha(b.senha), alvo.id);
      db.prepare('DELETE FROM sessoes WHERE usuario_id = ?').run(alvo.id);
    }
    if (b.admin !== undefined) {
      if (!b.admin && alvo.admin && outrosAdmins() === 0) falha(400, 'A empresa precisa ter pelo menos um administrador.');
      db.prepare('UPDATE usuarios SET admin = ? WHERE id = ?').run(b.admin ? 1 : 0, alvo.id);
    }
    if (b.ativo !== undefined) {
      if (alvo.id === eu.id) falha(400, 'Você não pode desativar a si mesmo.');
      db.prepare('UPDATE usuarios SET ativo = ? WHERE id = ?').run(b.ativo ? 1 : 0, alvo.id);
      if (!b.ativo) db.prepare('DELETE FROM sessoes WHERE usuario_id = ?').run(alvo.id);
    }
    return enviarJson(res, 200, { ok: true });
  }

  falha(404, 'Rota não encontrada.');
}

// ---------- arquivos estáticos ----------
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

function estatico(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const arq = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!arq.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(arq, (err, conteudo) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(arq)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(conteudo);
  });
}

const servidor = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    estatico(req, res, url);
  } catch (e) {
    if (e instanceof ErroHttp) return enviarJson(res, e.status, { erro: e.message });
    console.error(e);
    enviarJson(res, 500, { erro: 'Erro interno no servidor.' });
  }
});

limparAntigos();
setInterval(limparAntigos, 6 * 3600_000).unref();
servidor.listen(PORT, () => console.log(`Controle de Cortes rodando em http://localhost:${PORT}`));
