'use strict';
// Conta (nome, senha), perfis (até 3, só nome, sem senha) e aparelhos (computadores) da conta.

const crypto = require('node:crypto');
const cripto = require('./cripto');
const { transacao } = require('./db');
const { falha, texto, validarSenha } = require('./util');
const { contaPublica, perfisDaConta, emitirLicencaPara, exigirLicenca } = require('./auth');

const LIMITE_PERFIS = 3;

/** GET /v1/eu → {conta, perfis, licenca}. */
function eu(ctx, euAuth) {
  const { conta, aparelho } = euAuth;
  return {
    conta: contaPublica(ctx, conta),
    perfis: perfisDaConta(ctx, conta.id),
    licenca: emitirLicencaPara(ctx, conta, aparelho.device_id),
  };
}

/** PUT /v1/conta {nome} → {conta}. Só o nome da conta (status/pago_ate nunca vêm do cliente). */
function mudarConta(ctx, euAuth, corpo) {
  const nome = texto(corpo.nome, 'o nome da conta', { min: 1, max: 80 });
  ctx.db.prepare('UPDATE contas SET nome = ? WHERE id = ?').run(nome, euAuth.conta.id);
  return { conta: contaPublica(ctx, ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(euAuth.conta.id)) };
}

/** POST /v1/conta/senha {atual, nova}: troca a senha e encerra as outras sessões da conta (a atual continua). */
async function mudarSenha(ctx, euAuth, corpo) {
  const nova = validarSenha(corpo.nova);
  if (!(await cripto.conferirSenhaAsync(typeof corpo.atual === 'string' ? corpo.atual : '', euAuth.conta.senha_hash))) {
    falha(400, 'A senha atual está incorreta.', 'SENHA_INCORRETA');
  }
  const hash = await cripto.hashSenhaAsync(nova);
  transacao(ctx.db, () => {
    // Conferido de novo dentro da transação (scrypt é assíncrono): se a senha foi trocada em outro computador
    // ou esta sessão foi encerrada nesse meio-tempo, a senha "atual" conferida já não vale.
    const c = ctx.db.prepare('SELECT senha_hash FROM contas WHERE id = ?').get(euAuth.conta.id);
    if (!c || c.senha_hash !== euAuth.conta.senha_hash) falha(400, 'A senha atual está incorreta.', 'SENHA_INCORRETA');
    if (!ctx.db.prepare('SELECT 1 FROM sessoes WHERE familia = ? AND revogado = 0 LIMIT 1').get(euAuth.familia)) {
      falha(401, 'Sessão expirada. Entre novamente.', 'NAO_AUTENTICADO');
    }
    ctx.db.prepare('UPDATE contas SET senha_hash = ? WHERE id = ?').run(hash, euAuth.conta.id);
    ctx.db.prepare('UPDATE sessoes SET revogado = 1 WHERE conta_id = ? AND familia <> ?').run(euAuth.conta.id, euAuth.familia);
    // Os computadores derrubados param de usar a conta agora: liberam a vaga dos 3 em uso na hora.
    ctx.db.prepare('UPDATE aparelhos SET em_uso_ate = NULL WHERE conta_id = ? AND id <> ?').run(euAuth.conta.id, euAuth.aparelho.id);
  });
  return { ok: true };
}

// ---------- perfis ----------

// Tira caracteres invisíveis (zero-width, controle, direção do texto): "Ká\u200btia" não pode virar
// um segundo perfil idêntico na tela a "Kátia" (o nome do perfil é o registro de quem fez cada alteração).
const semInvisiveis = (v) => (typeof v === 'string' ? v.normalize('NFC').replace(/(?!\s)[\p{Cc}\p{Cf}]/gu, '') : v);
const nomePerfil = (v) => texto(semInvisiveis(v), 'o nome do perfil', { min: 1, max: 40 });
// Chave de "nome repetido": sem diferenciar maiúsculas NEM acentos ("Kátia" = "katia" = "KATIA").
const chaveNome = (nome) => nome.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
const perfilPublico = (p) => ({ id: p.id, nome: p.nome, criado_em: p.criado_em });

function listarPerfis(ctx, euAuth) {
  return ctx.db.prepare('SELECT id, nome, criado_em FROM perfis WHERE conta_id = ? ORDER BY criado_em, nome')
    .all(euAuth.conta.id).map(perfilPublico);
}

function nomeRepetido(db, contaId, chave, excetoId = '') {
  // Compara pela chave calculada agora (no máximo 3 perfis), não pela gravada: vale também para perfis
  // criados antes de a chave ignorar acentos.
  const perfis = db.prepare('SELECT id, nome FROM perfis WHERE conta_id = ? AND id <> ?').all(contaId, excetoId);
  if (perfis.some((p) => chaveNome(p.nome) === chave)) {
    falha(409, 'Já existe um perfil com esse nome nesta conta.', 'PERFIL_EXISTE');
  }
}

/** POST /v1/perfis {nome} → perfil. Máximo de 3 por conta. Exige licença ativa. */
function criarPerfil(ctx, euAuth, corpo) {
  exigirLicenca(ctx, euAuth);
  const nome = nomePerfil(corpo.nome);
  const chave = chaveNome(nome);
  const db = ctx.db;
  const contaId = euAuth.conta.id;
  return transacao(db, () => {
    const n = db.prepare('SELECT COUNT(*) AS n FROM perfis WHERE conta_id = ?').get(contaId).n;
    if (n >= LIMITE_PERFIS) falha(403, `Cada conta pode ter no máximo ${LIMITE_PERFIS} perfis.`, 'LIMITE_PERFIS');
    nomeRepetido(db, contaId, chave);
    const p = { id: crypto.randomUUID(), nome, criado_em: ctx.agora().toISOString() };
    db.prepare('INSERT INTO perfis (id, conta_id, nome, nome_chave, criado_em) VALUES (?, ?, ?, ?, ?)')
      .run(p.id, contaId, nome, chave, p.criado_em);
    return perfilPublico(p);
  });
}

/** PUT /v1/perfis/:id {nome} → perfil renomeado. Exige licença ativa. */
function renomearPerfil(ctx, euAuth, id, corpo) {
  exigirLicenca(ctx, euAuth);
  const nome = nomePerfil(corpo.nome);
  const chave = chaveNome(nome);
  const db = ctx.db;
  return transacao(db, () => {
    const p = db.prepare('SELECT * FROM perfis WHERE id = ? AND conta_id = ?').get(String(id), euAuth.conta.id);
    if (!p) falha(404, 'Perfil não encontrado.', 'NAO_ENCONTRADO');
    nomeRepetido(db, euAuth.conta.id, chave, p.id);
    db.prepare('UPDATE perfis SET nome = ?, nome_chave = ? WHERE id = ?').run(nome, chave, p.id);
    return perfilPublico({ ...p, nome });
  });
}

/** DELETE /v1/perfis/:id. Os cortes continuam com o nome gravado (entrada_por/saida_por/alterado_por). */
function excluirPerfil(ctx, euAuth, id) {
  exigirLicenca(ctx, euAuth);
  const r = ctx.db.prepare('DELETE FROM perfis WHERE id = ? AND conta_id = ?').run(String(id), euAuth.conta.id);
  if (!r.changes) falha(404, 'Perfil não encontrado.', 'NAO_ENCONTRADO');
  return { ok: true };
}

// ---------- aparelhos ----------

function listarAparelhos(ctx, euAuth) {
  const agoraMs = ctx.agora().getTime();
  return ctx.db.prepare('SELECT id, nome, criado_em, ultimo_acesso, em_uso_ate FROM aparelhos WHERE conta_id = ? ORDER BY criado_em')
    .all(euAuth.conta.id)
    .map(({ em_uso_ate, ...a }) => ({ ...a, este: a.id === euAuth.aparelho.id, em_uso: em_uso_ate > agoraMs }));
}

/** Desconecta um computador da conta: apaga o aparelho e (em cascata) as sessões dele. */
function removerAparelho(ctx, euAuth, id) {
  const r = ctx.db.prepare('DELETE FROM aparelhos WHERE id = ? AND conta_id = ?').run(String(id), euAuth.conta.id);
  if (!r.changes) falha(404, 'Computador não encontrado.', 'NAO_ENCONTRADO');
  return { ok: true };
}

module.exports = {
  LIMITE_PERFIS, eu, mudarConta, mudarSenha,
  listarPerfis, criarPerfil, renomearPerfil, excluirPerfil, listarAparelhos, removerAparelho,
};
