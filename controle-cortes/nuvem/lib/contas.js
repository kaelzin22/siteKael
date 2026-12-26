'use strict';
// Conta (nome, senha), perfis (até 3, só nome, sem senha) e aparelhos (computadores) da conta.

const crypto = require('node:crypto');
const cripto = require('./cripto');
const { transacao } = require('./db');
const { falha, texto, validarSenha } = require('./util');
const { contaPublica, perfisDaConta, emitirLicencaPara, exigirLicenca, aparelhoPublico } = require('./auth');
const { validarPin, hashPin, exigirProva } = require('./pin');
const { modelos } = require('./modelos-email');
const { cancelarEnviados } = require('./codigos');

const LIMITE_PERFIS = 3;

/** GET /v1/eu → {conta, perfis, aparelho, licenca}. */
function eu(ctx, euAuth) {
  const { conta, aparelho } = euAuth;
  return {
    conta: contaPublica(ctx, conta),
    perfis: perfisDaConta(ctx, conta.id),
    aparelho: aparelhoPublico(aparelho),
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
    // Links e pedidos de computador novo feitos com a senha antiga não valem mais (QA 20) — nem um código de
    // "Esqueci minha senha" ainda no e-mail (QA 23: valeria por 15 min e desfaria a troca que acabou de ser feita).
    cancelarEnviados(ctx, euAuth.conta.id, { finalidades: ['senha'] });
  });
  // Aviso no e-mail da empresa (sem esperar; nunca com a senha).
  if (euAuth.conta.email) {
    ctx.email.enviar({ para: euAuth.conta.email, ...modelos.avisoSenhaTrocada({ usuario: euAuth.conta.usuario, quando: ctx.agora() }) }).catch(() => {});
  }
  return { ok: true };
}

// ---------- perfis ----------

// Tira caracteres invisíveis (zero-width, controle, direção do texto): "Ká\u200btia" não pode virar
// um segundo perfil idêntico na tela a "Kátia" (o nome do perfil é o registro de quem fez cada alteração).
const semInvisiveis = (v) => (typeof v === 'string' ? v.normalize('NFC').replace(/(?!\s)[\p{Cc}\p{Cf}]/gu, '') : v);
const nomePerfil = (v) => texto(semInvisiveis(v), 'o nome do perfil', { min: 1, max: 40 });
// Chave de "nome repetido": sem diferenciar maiúsculas NEM acentos ("Kátia" = "katia" = "KATIA").
const chaveNome = (nome) => nome.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
const perfilPublico = (p) => ({ id: p.id, nome: p.nome, criado_em: p.criado_em, tem_pin: !!p.pin_hash });

function listarPerfis(ctx, euAuth) {
  return ctx.db.prepare('SELECT id, nome, criado_em, pin_hash FROM perfis WHERE conta_id = ? ORDER BY criado_em, nome')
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

/** POST /v1/perfis {nome, pin?} → perfil. Máximo de 3 por conta. Exige licença ativa. PIN opcional (6 números). */
async function criarPerfil(ctx, euAuth, corpo) {
  exigirLicenca(ctx, euAuth);
  const nome = nomePerfil(corpo.nome);
  const pin = corpo.pin === undefined || corpo.pin === null || corpo.pin === '' ? null : validarPin(corpo.pin);
  const pinHash = pin ? await hashPin(pin) : null;
  const chave = chaveNome(nome);
  const db = ctx.db;
  const contaId = euAuth.conta.id;
  return transacao(db, () => {
    const n = db.prepare('SELECT COUNT(*) AS n FROM perfis WHERE conta_id = ?').get(contaId).n;
    if (n >= LIMITE_PERFIS) falha(403, `Cada conta pode ter no máximo ${LIMITE_PERFIS} perfis.`, 'LIMITE_PERFIS');
    nomeRepetido(db, contaId, chave);
    const p = { id: crypto.randomUUID(), nome, criado_em: ctx.agora().toISOString(), pin_hash: pinHash };
    db.prepare('INSERT INTO perfis (id, conta_id, nome, nome_chave, criado_em, pin_hash) VALUES (?, ?, ?, ?, ?, ?)')
      .run(p.id, contaId, nome, chave, p.criado_em, pinHash);
    return perfilPublico(p);
  });
}

/** Perfil da conta (ou 404). */
function lerPerfil(ctx, euAuth, id) {
  const p = ctx.db.prepare('SELECT * FROM perfis WHERE id = ? AND conta_id = ?').get(String(id), euAuth.conta.id);
  if (!p) falha(404, 'Perfil não encontrado.', 'NAO_ENCONTRADO');
  return p;
}

/**
 * Perfil com PIN: renomear/excluir pede o PIN atual ou a senha da conta (QA 20), como trocar o PIN. Conferido ANTES
 * (assíncrono); dentro da transação, se o PIN do perfil mudou nesse meio-tempo, a prova não vale mais.
 */
async function provaDoPerfil(ctx, euAuth, id, corpo, limitarSenha, oque) {
  const p = lerPerfil(ctx, euAuth, id);
  await exigirProva(ctx, euAuth, p, corpo || {}, limitarSenha, oque);
  return p.pin_hash || null;
}
const pinMudou = (p, pinConferido) => (p.pin_hash || null) !== pinConferido
  && falha(400, 'O PIN deste perfil acabou de mudar. Tente de novo.', 'PIN_NECESSARIO');

/** PUT /v1/perfis/:id {nome, pin_atual?, senha?} → perfil renomeado. Exige licença ativa. Perfil com PIN: prova. */
async function renomearPerfil(ctx, euAuth, id, corpo, limitarSenha) {
  exigirLicenca(ctx, euAuth);
  const nome = nomePerfil(corpo.nome);
  const chave = chaveNome(nome);
  const db = ctx.db;
  const pinConferido = await provaDoPerfil(ctx, euAuth, id, corpo, limitarSenha, 'renomear um perfil com PIN');
  return transacao(db, () => {
    const p = lerPerfil(ctx, euAuth, id);
    pinMudou(p, pinConferido);
    nomeRepetido(db, euAuth.conta.id, chave, p.id);
    db.prepare('UPDATE perfis SET nome = ?, nome_chave = ? WHERE id = ?').run(nome, chave, p.id);
    return perfilPublico({ ...p, nome });
  });
}

/**
 * DELETE /v1/perfis/:id {pin_atual?, senha?}. Os cortes continuam com o nome gravado (entrada_por/saida_por/
 * alterado_por). Perfil com PIN: prova (PIN atual ou senha da conta).
 */
async function excluirPerfil(ctx, euAuth, id, corpo = {}, limitarSenha) {
  exigirLicenca(ctx, euAuth);
  const pinConferido = await provaDoPerfil(ctx, euAuth, id, corpo, limitarSenha, 'excluir um perfil com PIN');
  return transacao(ctx.db, () => {
    const p = lerPerfil(ctx, euAuth, id);
    pinMudou(p, pinConferido);
    ctx.db.prepare('DELETE FROM perfis WHERE id = ? AND conta_id = ?').run(p.id, euAuth.conta.id);
    return { ok: true };
  });
}

module.exports = {
  LIMITE_PERFIS, eu, mudarConta, mudarSenha,
  listarPerfis, criarPerfil, renomearPerfil, excluirPerfil,
};
