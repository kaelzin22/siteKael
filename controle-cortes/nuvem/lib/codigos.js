'use strict';
// Códigos de 6 dígitos (e-mail) e links de uso único (aprovar computador, trocar o principal).
// Regras: aleatórios (crypto), guardados só como hash, uso único, com validade, com limite de tentativas e
// comparados em tempo constante.

const crypto = require('node:crypto');
const { transacao } = require('./db');
const { falha } = require('./util');

const CODIGO_TTL_MS = 15 * 60_000;
const LINK_TTL_MS = 30 * 60_000;
const MAX_TENTATIVAS = 5;
const MSG_CODIGO = 'Código incorreto ou vencido. Confira o e-mail ou peça um código novo.';

const gerarCodigo = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
/** HMAC com o segredo da nuvem: 6 dígitos em SHA-256 puro seriam revertidos em 1 s por quem copiasse o banco. */
const hashCodigo = (ctx, id, codigo) => crypto.createHmac('sha256', ctx.segredo).update(`codigo:${id}:${codigo}`).digest('hex');
const mesmoHash = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && a.length > 0
  && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const sha256 = (t) => crypto.createHash('sha256').update(String(t), 'utf8').digest('hex');
/** Token longo para links e segredos (32 bytes, base64url = 43 caracteres). */
const gerarToken = () => crypto.randomBytes(32).toString('base64url');
const tokenValido = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(t);

function validarFormatoCodigo(codigo) {
  if (typeof codigo !== 'string' || !/^\d{6}$/.test(codigo.trim())) falha(400, 'Digite o código de 6 números que chegou no e-mail.', 'DADOS_INVALIDOS');
  return codigo.trim();
}

/**
 * Confere um código contra uma linha {id, codigo_hash, tentativas, expira_em} da `tabela` e atualiza a linha.
 * Conta a tentativa ANTES de comparar; na 5ª errada a linha é apagada. NÃO lança: devolve null (certo) ou o erro
 * [status, mensagem, codigo, dados] — quem chama grava (commit) a tentativa e só então lança (`falha(...erro)`),
 * senão o rollback da transação desfaria a contagem. `detalhar=false`: mesma resposta para código errado, vencido ou
 * inexistente (recuperação de senha: não revela se o usuário existe nem se há código pedido).
 */
function conferirLinha(ctx, tabela, linha, codigo, { detalhar = true } = {}) {
  const agora = ctx.agora().getTime();
  const generico = [400, MSG_CODIGO, 'CODIGO_INCORRETO'];
  if (!linha || !linha.codigo_hash) return generico;
  if (linha.expira_em <= agora) {
    ctx.db.prepare(`DELETE FROM ${tabela} WHERE id = ?`).run(linha.id);
    return detalhar ? [400, 'O código venceu. Peça um código novo.', 'CODIGO_EXPIRADO'] : generico;
  }
  const tentativas = linha.tentativas + 1;
  if (tentativas > MAX_TENTATIVAS) {
    ctx.db.prepare(`DELETE FROM ${tabela} WHERE id = ?`).run(linha.id);
    return detalhar ? [429, 'Muitas tentativas com este código. Peça um código novo.', 'MUITAS_TENTATIVAS'] : generico;
  }
  ctx.db.prepare(`UPDATE ${tabela} SET tentativas = ? WHERE id = ?`).run(tentativas, linha.id);
  if (mesmoHash(hashCodigo(ctx, linha.id, codigo), linha.codigo_hash)) return null;
  const restantes = MAX_TENTATIVAS - tentativas;
  if (restantes <= 0) ctx.db.prepare(`DELETE FROM ${tabela} WHERE id = ?`).run(linha.id);
  if (!detalhar) return generico;
  return [400, restantes > 0 ? MSG_CODIGO : 'Código incorreto. Peça um código novo.', 'CODIGO_INCORRETO', { tentativas_restantes: restantes }];
}

/**
 * Transação que confere o código e, se certo, roda `efeito()` (no mesmo commit). Se errado, grava a tentativa e
 * lança o erro depois do commit. `ler()` devolve a linha (dentro da transação).
 */
function comCodigo(ctx, { tabela, ler, codigo, detalhar = true }, efeito) {
  const r = transacao(ctx.db, () => {
    const linha = ler();
    const erro = conferirLinha(ctx, tabela, linha, codigo, { detalhar });
    if (erro) return { erro };
    ctx.db.prepare(`DELETE FROM ${tabela} WHERE id = ?`).run(linha.id);
    return { valor: efeito(linha) };
  });
  if (r.erro) falha(...r.erro);
  return r.valor;
}

// ---------- códigos de uma conta (tabela codigos) ----------

/** Cria (ou substitui) o código de (conta, finalidade, alvo). Retorna {id, codigo, expira_em}. */
function novoCodigo(ctx, { contaId, finalidade, alvo = '', dados = null, envios = 1 }) {
  const id = crypto.randomUUID();
  const codigo = gerarCodigo();
  const expira = ctx.agora().getTime() + CODIGO_TTL_MS;
  transacao(ctx.db, () => {
    ctx.db.prepare('DELETE FROM codigos WHERE conta_id = ? AND finalidade = ? AND alvo = ?').run(contaId, finalidade, alvo);
    ctx.db.prepare(`INSERT INTO codigos (id, conta_id, finalidade, alvo, codigo_hash, tentativas, envios, expira_em, dados, criado_em)
                    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`)
      .run(id, contaId, finalidade, alvo, hashCodigo(ctx, id, codigo), envios, expira, dados ? JSON.stringify(dados) : null, ctx.agora().toISOString());
  });
  return { id, codigo, expira_em: new Date(expira).toISOString() };
}

const lerCodigo = (ctx, contaId, finalidade, alvo = '') =>
  ctx.db.prepare('SELECT * FROM codigos WHERE conta_id = ? AND finalidade = ? AND alvo = ?').get(contaId, finalidade, alvo);

/**
 * Confere e CONSOME o código de (conta, finalidade, alvo) e roda `efeito(dados)` na mesma transação (dados = objeto
 * gravado em novoCodigo, ou {}). Sem conta (usuário que não existe): mesmo erro de código incorreto.
 */
function usarCodigo(ctx, { contaId, finalidade, alvo = '', codigo, detalhar = true }, efeito = (d) => d) {
  return comCodigo(ctx, {
    tabela: 'codigos', codigo, detalhar,
    ler: () => (contaId ? lerCodigo(ctx, contaId, finalidade, alvo) : null),
  }, (linha) => efeito(linha.dados ? JSON.parse(linha.dados) : {}));
}

// ---------- links de uso único (tabela links_email) ----------

/** Cria um link (invalida os anteriores do mesmo tipo/ref). Retorna o token (só ele vai no e-mail; aqui fica o hash). */
function novoLink(ctx, { contaId, tipo, refId, ttlMs = LINK_TTL_MS }) {
  const token = gerarToken();
  const agora = ctx.agora();
  transacao(ctx.db, () => {
    ctx.db.prepare('UPDATE links_email SET usado_em = ? WHERE tipo = ? AND ref_id = ? AND usado_em IS NULL').run(agora.toISOString(), tipo, refId);
    ctx.db.prepare('INSERT INTO links_email (token_hash, conta_id, tipo, ref_id, expira_em, criado_em) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sha256(token), contaId, tipo, refId, agora.getTime() + ttlMs, agora.toISOString());
  });
  return { token, expira_em: new Date(agora.getTime() + ttlMs).toISOString() };
}

/** Link pelo token: {linha, situacao: 'valido'|'usado'|'expirado'} ou null (não existe). Não consome. */
function lerLink(ctx, token) {
  if (!tokenValido(token)) return null;
  const linha = ctx.db.prepare('SELECT * FROM links_email WHERE token_hash = ?').get(sha256(token));
  if (!linha) return null;
  const situacao = linha.usado_em ? 'usado' : linha.expira_em <= ctx.agora().getTime() ? 'expirado' : 'valido';
  return { linha, situacao };
}

/** Consome o link (uso único). Retorna true só para quem conseguiu marcar (duas abas ao mesmo tempo: só uma age). */
function consumirLink(ctx, linha) {
  return ctx.db.prepare('UPDATE links_email SET usado_em = ? WHERE token_hash = ? AND usado_em IS NULL AND expira_em > ?')
    .run(ctx.agora().toISOString(), linha.token_hash, ctx.agora().getTime()).changes === 1;
}

/**
 * Invalida o que já foi mandado por e-mail para a conta e ainda vale (QA 20): links (Permitir/Bloquear, trocar o
 * principal), pedidos de computador novo ainda não entregues e os códigos de `finalidades` (ex.: 'senha', 'pin').
 * Usado quando o e-mail da conta é trocado (o que chegou na caixa ANTIGA para de valer na hora) e quando a senha muda.
 * Roda dentro da transação de quem chama.
 */
function cancelarEnviados(ctx, contaId, { finalidades = [], pedidos = true } = {}) {
  const agoraIso = ctx.agora().toISOString();
  ctx.db.prepare('UPDATE links_email SET usado_em = ? WHERE conta_id = ? AND usado_em IS NULL').run(agoraIso, contaId);
  if (pedidos) ctx.db.prepare("UPDATE pedidos_aparelho SET situacao = 'concluido' WHERE conta_id = ? AND situacao IN ('pendente','aprovado')").run(contaId);
  for (const f of finalidades) ctx.db.prepare('DELETE FROM codigos WHERE conta_id = ? AND finalidade = ?').run(contaId, f);
}

/** Limpeza periódica: códigos, cadastros, links e pedidos vencidos há mais de 1 dia. */
function limparVencidos(ctx) {
  const limite = ctx.agora().getTime() - 86400_000;
  ctx.db.prepare('DELETE FROM codigos WHERE expira_em < ?').run(limite);
  ctx.db.prepare('DELETE FROM cadastros_pendentes WHERE expira_em < ?').run(limite);
  ctx.db.prepare('DELETE FROM links_email WHERE expira_em < ?').run(limite);
  ctx.db.prepare("DELETE FROM pedidos_aparelho WHERE expira_em < ? AND situacao IN ('pendente','concluido','aprovado')").run(limite);
}

module.exports = {
  CODIGO_TTL_MS, LINK_TTL_MS, MAX_TENTATIVAS, MSG_CODIGO,
  gerarCodigo, hashCodigo, mesmoHash, sha256, gerarToken, tokenValido, validarFormatoCodigo,
  conferirLinha, comCodigo, novoCodigo, lerCodigo, usarCodigo, novoLink, lerLink, consumirLink, cancelarEnviados, limparVencidos,
};
