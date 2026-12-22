'use strict';
// Autenticação: registrar, entrar, renovar, sair, conferência do access token e emissão de licença.

const crypto = require('node:crypto');
const cripto = require('./cripto');
const licenca = require('./licenca');
const { transacao } = require('./db');
const {
  falha, texto, validarUsuario, validarSenha, validarDevice, hojeBrasil, somarDias, fimDoDiaBrasil,
} = require('./util');

const ACCESS_TTL_S = 15 * 60;                   // 15 minutos
const REFRESH_TTL_MS = 60 * 24 * 3600 * 1000;   // 60 dias
const GRACA_REUSO_MS = 30 * 1000;               // reenvio do mesmo refresh logo após rotação (rede caiu na resposta)
const LIMITE_APARELHOS = 3;
const TOLERANCIA_DIAS = 3;

// Hash "de mentira" para conferir senha mesmo quando o usuário não existe (tempo parecido).
let hashFalso = null;
const obterHashFalso = () => (hashFalso ||= cripto.hashSenha(crypto.randomBytes(16).toString('hex')));

// ---------- licença ----------

/** Regra única do servidor: a conta pode usar cortes/sync? Decide só pelo banco. */
function licencaAtiva(conta, hoje) {
  if (!conta) return false;
  if (conta.interna) return true;
  if (conta.status !== 'ativa' && conta.status !== 'atrasada') return false;
  if (!conta.pago_ate) return false;
  return hoje <= somarDias(conta.pago_ate, TOLERANCIA_DIAS);
}

function emitirLicencaPara(ctx, conta, perfil, deviceId) {
  const agora = ctx.agora();
  let validoAte;
  if (conta.interna || perfil.super_admin) validoAte = new Date(agora.getTime() + 30 * 86400_000);
  else if (licencaAtiva(conta, hojeBrasil(agora))) validoAte = fimDoDiaBrasil(somarDias(conta.pago_ate, TOLERANCIA_DIAS));
  else validoAte = agora; // já expirada
  return licenca.emitirLicenca({
    conta_id: conta.id,
    perfil_id: perfil.id,
    device_id: deviceId,
    status: conta.interna ? 'ativa' : conta.status,
    valido_ate: validoAte.toISOString(),
    emitido_em: agora.toISOString(),
  }, ctx.chaves.chavePrivada);
}

const perfilPublico = (p) => ({
  id: p.id, nome: p.nome, usuario: p.usuario, dono: !!p.dono, super_admin: !!p.super_admin,
});
const contaPublica = (ctx, c) => ({
  id: c.id,
  status: c.interna ? 'ativa' : c.status,
  pago_ate: c.pago_ate || null,
  licenca_ativa: licencaAtiva(c, hojeBrasil(ctx.agora())),
});

// ---------- sessão ----------

function novoRefresh(ctx, familia, perfilId, aparelhoId) {
  const token = cripto.gerarTokenOpaco();
  ctx.db.prepare(`INSERT INTO sessoes (token_hash, familia, perfil_id, aparelho_id, criado_em, expira_em)
                  VALUES (?, ?, ?, ?, ?, ?)`)
    .run(cripto.hashToken(token), familia, perfilId, aparelhoId, ctx.agora().toISOString(), ctx.agora().getTime() + REFRESH_TTL_MS);
  return token;
}

function montarSessao(ctx, { perfil, conta, aparelho, familia, refreshToken }) {
  const access = cripto.gerarAccessToken({ p: perfil.id, c: conta.id, a: aparelho.id, f: familia }, ctx.segredo, ACCESS_TTL_S);
  return {
    access_token: access,
    access_expira_em: new Date(Date.now() + ACCESS_TTL_S * 1000).toISOString(),
    refresh_token: refreshToken,
    perfil: perfilPublico(perfil),
    conta: contaPublica(ctx, conta),
    licenca: emitirLicencaPara(ctx, conta, perfil, aparelho.device_id),
  };
}

function abrirSessao(ctx, perfil, conta, aparelho) {
  const familia = crypto.randomUUID();
  const refreshToken = novoRefresh(ctx, familia, perfil.id, aparelho.id);
  return montarSessao(ctx, { perfil, conta, aparelho, familia, refreshToken });
}

const revogarFamilia = (ctx, familia) => ctx.db.prepare('UPDATE sessoes SET revogado = 1 WHERE familia = ?').run(familia);

/** Encontra ou cria o aparelho da conta, respeitando o limite de 3 (super admin não tem limite). */
function garantirAparelho(ctx, conta, perfil, deviceId, deviceNome) {
  const db = ctx.db;
  const agoraIso = ctx.agora().toISOString();
  const existente = db.prepare('SELECT * FROM aparelhos WHERE conta_id = ? AND device_id = ?').get(conta.id, deviceId);
  if (existente) {
    db.prepare('UPDATE aparelhos SET nome = ?, ultimo_acesso = ? WHERE id = ?').run(deviceNome, agoraIso, existente.id);
    return { ...existente, nome: deviceNome };
  }
  const total = db.prepare('SELECT COUNT(*) AS n FROM aparelhos WHERE conta_id = ?').get(conta.id).n;
  if (total >= LIMITE_APARELHOS && !perfil.super_admin && !conta.interna) {
    falha(403, `Esta conta já está conectada em ${LIMITE_APARELHOS} computadores. Desconecte um deles nas Configurações de outro computador.`, 'LIMITE_APARELHOS');
  }
  const aparelho = { id: crypto.randomUUID(), conta_id: conta.id, device_id: deviceId, nome: deviceNome, criado_em: agoraIso, ultimo_acesso: agoraIso };
  db.prepare('INSERT INTO aparelhos (id, conta_id, device_id, nome, criado_em, ultimo_acesso) VALUES (?, ?, ?, ?, ?, ?)')
    .run(aparelho.id, conta.id, deviceId, deviceNome, agoraIso, agoraIso);
  return aparelho;
}

const marcarAcesso = (ctx, perfil, conta) => {
  const agoraIso = ctx.agora().toISOString();
  ctx.db.prepare('UPDATE perfis SET ultimo_acesso = ? WHERE id = ?').run(agoraIso, perfil.id);
  ctx.db.prepare('UPDATE contas SET ultimo_acesso = ? WHERE id = ?').run(agoraIso, conta.id);
};

// ---------- rotas públicas ----------

function registrar(ctx, corpo) {
  const nome = texto(corpo.nome, 'o nome', { min: 1, max: 80 });
  const usuario = validarUsuario(corpo.usuario);
  const senha = validarSenha(corpo.senha);
  const { deviceId, deviceNome } = validarDevice(corpo.device_id, corpo.device_nome);
  const db = ctx.db;
  if (db.prepare('SELECT 1 FROM perfis WHERE usuario = ?').get(usuario)) {
    falha(409, 'Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE');
  }
  const senhaHash = cripto.hashSenha(senha); // lento: fora da transação
  return transacao(db, () => {
    if (db.prepare('SELECT 1 FROM perfis WHERE usuario = ?').get(usuario)) {
      falha(409, 'Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE');
    }
    const agoraIso = ctx.agora().toISOString();
    const conta = { id: crypto.randomUUID(), status: 'pendente', pago_ate: null, interna: 0 };
    db.prepare('INSERT INTO contas (id, status, criado_em, ultimo_acesso) VALUES (?, ?, ?, ?)').run(conta.id, conta.status, agoraIso, agoraIso);
    const perfil = { id: crypto.randomUUID(), conta_id: conta.id, nome, usuario, dono: 1, super_admin: 0 };
    db.prepare(`INSERT INTO perfis (id, conta_id, nome, usuario, senha_hash, dono, super_admin, criado_em, ultimo_acesso)
                VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`).run(perfil.id, conta.id, nome, usuario, senhaHash, agoraIso, agoraIso);
    const aparelho = garantirAparelho(ctx, conta, perfil, deviceId, deviceNome);
    return abrirSessao(ctx, perfil, conta, aparelho);
  });
}

function entrar(ctx, corpo) {
  const usuario = typeof corpo.usuario === 'string' ? corpo.usuario.trim() : '';
  const senha = typeof corpo.senha === 'string' ? corpo.senha : '';
  const { deviceId, deviceNome } = validarDevice(corpo.device_id, corpo.device_nome);
  const perfil = usuario.length <= 40 ? ctx.db.prepare('SELECT * FROM perfis WHERE usuario = ?').get(usuario) : null;
  const ok = cripto.conferirSenha(senha, perfil ? perfil.senha_hash : obterHashFalso());
  if (!perfil || !ok) falha(401, 'Usuário ou senha incorretos.', 'SENHA_INCORRETA');
  const conta = ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(perfil.conta_id);
  return transacao(ctx.db, () => {
    const aparelho = garantirAparelho(ctx, conta, perfil, deviceId, deviceNome);
    marcarAcesso(ctx, perfil, conta);
    return abrirSessao(ctx, perfil, conta, aparelho);
  });
}

function renovar(ctx, corpo) {
  const token = corpo.refresh_token;
  const deviceId = corpo.device_id;
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token) || typeof deviceId !== 'string') {
    falha(401, 'Sessão inválida. Entre novamente.', 'SESSAO_INVALIDA');
  }
  const db = ctx.db;
  const r = transacao(db, () => {
    const s = db.prepare('SELECT * FROM sessoes WHERE token_hash = ?').get(cripto.hashToken(token));
    if (!s || s.revogado) falha(401, 'Sessão encerrada. Entre novamente.', 'SESSAO_INVALIDA');
    const agoraMs = ctx.agora().getTime();
    if (s.substituido_em != null) {
      // Token antigo usado de novo. Logo após a rotação aceitamos (a resposta pode ter se perdido na rede);
      // fora disso é sinal de roubo: revoga a família inteira.
      if (agoraMs - s.substituido_em > GRACA_REUSO_MS) {
        revogarFamilia(ctx, s.familia);
        return { erroDepois: ['Sessão encerrada por segurança. Entre novamente.', 'SESSAO_REVOGADA'] };
      }
    }
    if (s.expira_em < agoraMs) falha(401, 'Sessão expirada. Entre novamente.', 'SESSAO_INVALIDA');
    const aparelho = db.prepare('SELECT * FROM aparelhos WHERE id = ?').get(s.aparelho_id);
    if (!aparelho || aparelho.device_id !== deviceId) {
      revogarFamilia(ctx, s.familia);
      return { erroDepois: ['Sessão inválida. Entre novamente.', 'SESSAO_INVALIDA'] };
    }
    const perfil = db.prepare('SELECT * FROM perfis WHERE id = ?').get(s.perfil_id);
    const conta = db.prepare('SELECT * FROM contas WHERE id = ?').get(perfil.conta_id);
    // Marca todos os tokens ainda atuais da família como substituídos e cria o novo.
    db.prepare('UPDATE sessoes SET substituido_em = ? WHERE familia = ? AND substituido_em IS NULL').run(agoraMs, s.familia);
    const refreshToken = novoRefresh(ctx, s.familia, perfil.id, aparelho.id);
    db.prepare('UPDATE aparelhos SET ultimo_acesso = ? WHERE id = ?').run(ctx.agora().toISOString(), aparelho.id);
    marcarAcesso(ctx, perfil, conta);
    return montarSessao(ctx, { perfil, conta, aparelho, familia: s.familia, refreshToken });
  });
  // A revogação precisa ser gravada (commit) antes de responder com erro.
  if (r.erroDepois) falha(401, r.erroDepois[0], r.erroDepois[1]);
  return r;
}

/** Revoga a sessão atual (pelo access token ou pelo refresh token enviado no corpo). */
function sair(ctx, req, corpo) {
  const eu = tentarAutenticar(ctx, req);
  if (eu) revogarFamilia(ctx, eu.familia);
  else if (typeof corpo.refresh_token === 'string' && corpo.refresh_token.length <= 128) {
    const s = ctx.db.prepare('SELECT familia FROM sessoes WHERE token_hash = ?').get(cripto.hashToken(corpo.refresh_token));
    if (s) revogarFamilia(ctx, s.familia);
  }
  return { ok: true };
}

// ---------- access token ----------

function tentarAutenticar(ctx, req) {
  const cab = String(req.headers.authorization || '');
  if (!cab.startsWith('Bearer ')) return null;
  const payload = cripto.verificarAccessToken(cab.slice(7).trim(), ctx.segredo);
  if (!payload || typeof payload.p !== 'string' || typeof payload.f !== 'string') return null;
  const db = ctx.db;
  // A família precisa continuar viva (sair, troca de senha e desconectar aparelho cortam na hora).
  const viva = db.prepare('SELECT 1 FROM sessoes WHERE familia = ? AND revogado = 0 AND aparelho_id = ? LIMIT 1').get(payload.f, payload.a);
  if (!viva) return null;
  const perfil = db.prepare('SELECT * FROM perfis WHERE id = ?').get(payload.p);
  if (!perfil || perfil.conta_id !== payload.c) return null;
  const conta = db.prepare('SELECT * FROM contas WHERE id = ?').get(perfil.conta_id);
  const aparelho = db.prepare('SELECT * FROM aparelhos WHERE id = ?').get(payload.a);
  if (!conta || !aparelho) return null;
  return { perfil, conta, aparelho, familia: payload.f };
}

function autenticar(ctx, req) {
  const eu = tentarAutenticar(ctx, req);
  if (!eu) falha(401, 'Sessão expirada. Entre novamente.', 'NAO_AUTENTICADO');
  return eu;
}

/** Bloqueia quem não tem assinatura em dia (decisão só pelo banco). */
function exigirLicenca(ctx, eu) {
  if (eu.perfil.super_admin || eu.conta.interna) return;
  if (!licencaAtiva(eu.conta, hojeBrasil(ctx.agora()))) {
    falha(402, 'Assinatura inativa. Regularize o pagamento para continuar.', 'ASSINATURA_INATIVA');
  }
}

/** Cria o super admin (conta interna) se ainda não existir. */
function criarSuperAdmin(ctx, usuario, senha) {
  const db = ctx.db;
  if (db.prepare('SELECT 1 FROM perfis WHERE usuario = ?').get(usuario)) return false;
  const agoraIso = ctx.agora().toISOString();
  transacao(db, () => {
    const contaId = crypto.randomUUID();
    db.prepare(`INSERT INTO contas (id, status, interna, observacao, criado_em) VALUES (?, 'ativa', 1, 'Conta interna do administrador', ?)`)
      .run(contaId, agoraIso);
    db.prepare(`INSERT INTO perfis (id, conta_id, nome, usuario, senha_hash, dono, super_admin, criado_em)
                VALUES (?, ?, ?, ?, ?, 1, 1, ?)`)
      .run(crypto.randomUUID(), contaId, 'Administrador', usuario, cripto.hashSenha(senha), agoraIso);
  });
  return true;
}

module.exports = {
  ACCESS_TTL_S, LIMITE_APARELHOS, TOLERANCIA_DIAS,
  licencaAtiva, emitirLicencaPara, perfilPublico, contaPublica,
  registrar, entrar, renovar, sair, autenticar, tentarAutenticar, exigirLicenca,
  abrirSessao, revogarFamilia, criarSuperAdmin, marcarAcesso,
};
