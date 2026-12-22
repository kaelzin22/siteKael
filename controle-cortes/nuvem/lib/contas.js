'use strict';
// Perfil, segundo perfil e aparelhos (computadores) da conta.

const crypto = require('node:crypto');
const cripto = require('./cripto');
const { transacao } = require('./db');
const { falha, texto, validarUsuario, validarSenha } = require('./util');
const { perfilPublico, contaPublica, emitirLicencaPara } = require('./auth');

const LIMITE_PERFIS = 2;

function eu(ctx, euAuth) {
  const { perfil, conta, aparelho } = euAuth;
  return {
    perfil: perfilPublico(perfil),
    conta: contaPublica(ctx, conta),
    licenca: emitirLicencaPara(ctx, conta, perfil, aparelho.device_id),
  };
}

function mudarPerfil(ctx, euAuth, corpo) {
  if (corpo.nome !== undefined) {
    const nome = texto(corpo.nome, 'o nome', { min: 1, max: 80 });
    ctx.db.prepare('UPDATE perfis SET nome = ? WHERE id = ?').run(nome, euAuth.perfil.id);
  }
  const perfil = ctx.db.prepare('SELECT * FROM perfis WHERE id = ?').get(euAuth.perfil.id);
  return { perfil: perfilPublico(perfil) };
}

/** Troca a senha e encerra as outras sessões do perfil (a atual continua). */
function mudarSenha(ctx, euAuth, corpo) {
  const nova = validarSenha(corpo.nova);
  if (!cripto.conferirSenha(typeof corpo.atual === 'string' ? corpo.atual : '', euAuth.perfil.senha_hash)) {
    falha(400, 'A senha atual está incorreta.', 'SENHA_INCORRETA');
  }
  const hash = cripto.hashSenha(nova);
  transacao(ctx.db, () => {
    ctx.db.prepare('UPDATE perfis SET senha_hash = ? WHERE id = ?').run(hash, euAuth.perfil.id);
    ctx.db.prepare('UPDATE sessoes SET revogado = 1 WHERE perfil_id = ? AND familia <> ?').run(euAuth.perfil.id, euAuth.familia);
  });
  return { ok: true };
}

function criarPerfil(ctx, euAuth, corpo) {
  if (!euAuth.perfil.dono) falha(403, 'Só o dono da conta pode criar outro perfil.', 'PROIBIDO');
  const nome = texto(corpo.nome, 'o nome', { min: 1, max: 80 });
  const usuario = validarUsuario(corpo.usuario);
  const senha = validarSenha(corpo.senha);
  const db = ctx.db;
  const contaId = euAuth.conta.id;
  const conferir = () => {
    const n = db.prepare('SELECT COUNT(*) AS n FROM perfis WHERE conta_id = ?').get(contaId).n;
    if (n >= LIMITE_PERFIS) falha(403, `Cada conta pode ter no máximo ${LIMITE_PERFIS} perfis.`, 'LIMITE_PERFIS');
    if (db.prepare('SELECT 1 FROM perfis WHERE usuario = ?').get(usuario)) falha(409, 'Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE');
  };
  conferir();
  const hash = cripto.hashSenha(senha);
  return transacao(db, () => {
    conferir();
    const id = crypto.randomUUID();
    db.prepare(`INSERT INTO perfis (id, conta_id, nome, usuario, senha_hash, dono, super_admin, criado_em)
                VALUES (?, ?, ?, ?, ?, 0, 0, ?)`).run(id, contaId, nome, usuario, hash, ctx.agora().toISOString());
    return { perfil: perfilPublico({ id, nome, usuario, dono: 0, super_admin: 0 }) };
  });
}

function listarPerfis(ctx, euAuth) {
  return ctx.db.prepare('SELECT id, nome, usuario, dono, super_admin FROM perfis WHERE conta_id = ? ORDER BY criado_em')
    .all(euAuth.conta.id).map(perfilPublico);
}

function listarAparelhos(ctx, euAuth) {
  return ctx.db.prepare('SELECT id, nome, criado_em, ultimo_acesso FROM aparelhos WHERE conta_id = ? ORDER BY criado_em')
    .all(euAuth.conta.id)
    .map((a) => ({ ...a, este: a.id === euAuth.aparelho.id }));
}

/** Desconecta um computador da conta: apaga o aparelho e (em cascata) as sessões dele. */
function removerAparelho(ctx, euAuth, id) {
  const r = ctx.db.prepare('DELETE FROM aparelhos WHERE id = ? AND conta_id = ?').run(String(id), euAuth.conta.id);
  if (!r.changes) falha(404, 'Computador não encontrado.', 'NAO_ENCONTRADO');
  return { ok: true };
}

module.exports = { LIMITE_PERFIS, eu, mudarPerfil, mudarSenha, criarPerfil, listarPerfis, listarAparelhos, removerAparelho };
