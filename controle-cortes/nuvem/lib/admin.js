'use strict';
// Painel do super admin (aba Clientes): lista as contas clientes e aplica ações manuais.
// Toda ação exige a SENHA do super admin no corpo (conferida no banco a cada pedido).
// O admin vê dados de cadastro e totais, nunca os cortes em si.

const cripto = require('./cripto');
const { transacao } = require('./db');
const { falha, texto, dataValida, hojeBrasil } = require('./util');
const { situacaoAcesso, camposTeste, statusEfetivo, diasRestantes, OPCOES_TESTE_HORAS } = require('./auth');
const { creditarMes } = require('./pagamento');

const VENCIMENTO_MAXIMO = '2999-12-31';
const ACOES = new Set(['mais_um_mes', 'bloquear', 'desbloquear', 'definir_vencimento', 'observacao', 'teste_gratis']);

/** O que muda numa ação do admin (para o registro em acoes_admin). */
const fotoConta = (c) => ({ status: c.status, pago_ate: c.pago_ate || null, teste_ate: c.teste_ate || null });

/** Rotas de admin exigem super_admin = 1 lido do banco (não do token). */
function exigirAdmin(euAuth) {
  if (!euAuth.conta.super_admin) falha(403, 'Apenas o administrador do sistema.', 'PROIBIDO');
}

function montarCliente(ctx, c, hoje) {
  const s = situacaoAcesso(c, ctx.agora());
  const perfis = ctx.db.prepare('SELECT nome FROM perfis WHERE conta_id = ? ORDER BY criado_em, nome').all(c.id).map((p) => p.nome);
  return {
    conta_id: c.id,
    nome: c.nome,
    usuario: c.usuario,
    perfis,
    status: statusEfetivo(c, hoje),
    pago_ate: c.pago_ate || null,
    dias_restantes: diasRestantes(c, hoje),
    licenca_ativa: s.ativa,
    ...camposTeste(c, s),
    aparelhos: c.aparelhos,
    aparelhos_em_uso: c.aparelhos_em_uso,
    cortes: c.cortes,
    ultimo_pagamento: c.ultimo_pagamento || null,
    criado_em: c.criado_em,
    ultimo_acesso: c.ultimo_acesso,
    observacao: c.observacao,
    email: c.email || null,             // para o suporte (só o super admin vê o e-mail inteiro)
    email_verificado: !!c.email_verificado_em,
  };
}

const SQL_CLIENTES = `
  SELECT c.*,
    (SELECT COUNT(*) FROM aparelhos a WHERE a.conta_id = c.id) AS aparelhos,
    (SELECT COUNT(*) FROM aparelhos a WHERE a.conta_id = c.id AND a.em_uso_ate > ?) AS aparelhos_em_uso,
    (SELECT COUNT(*) FROM cortes k WHERE k.conta_id = c.id AND k.excluido = 0) AS cortes,
    (SELECT MAX(p.pago_em) FROM pagamentos p WHERE p.conta_id = c.id AND p.recebido = 1 AND p.estornado_em IS NULL) AS ultimo_pagamento
  FROM contas c WHERE c.super_admin = 0`;

function listar(ctx, euAuth) {
  exigirAdmin(euAuth);
  const hoje = hojeBrasil(ctx.agora());
  return ctx.db.prepare(SQL_CLIENTES + ' ORDER BY c.criado_em').all(ctx.agora().getTime()).map((c) => montarCliente(ctx, c, hoje));
}

/**
 * PUT /v1/admin/clientes/:id {acao, senha, pago_ate?, observacao?}.
 * - mais_um_mes: +30 dias a partir de max(hoje, pago_ate), status 'ativa' (mesma regra do pagamento — QA 27).
 * - bloquear: status 'cancelada' (bloqueia na hora, mesmo com pago_ate no futuro).
 * - desbloquear: 'ativa' se pago_ate ≥ hoje; senão continua bloqueado até pagar ('atrasada' ou 'pendente').
 * - definir_vencimento: pago_ate = YYYY-MM-DD (conta bloqueada continua bloqueada; senão o status segue a data).
 * - observacao: texto livre (≤500).
 * - teste_gratis {horas: 24|48|72}: teste_ate = agora (relógio da nuvem) + horas — SUBSTITUI um teste anterior (não
 *   soma). Não mexe em status nem em pago_ate: conta paga por mais tempo não muda nada; pagar durante o teste começa o
 *   mês pela regra de sempre (o teste não é somado). Conta bloqueada (cancelada) → 409 CONTA_BLOQUEADA (desbloqueie antes).
 * `antesDeConferir`/`aoAcertarSenha` vêm do app.js para limitar as tentativas de senha errada.
 */
async function acao(ctx, euAuth, contaId, corpo, { antesDeConferir = () => {}, aoAcertarSenha = () => {} } = {}) {
  exigirAdmin(euAuth);
  const tipo = corpo.acao;
  if (typeof tipo !== 'string' || !ACOES.has(tipo)) falha(400, 'Ação inválida.', 'DADOS_INVALIDOS');
  antesDeConferir(); // conta a tentativa ANTES (a conferência é assíncrona); devolvida se a senha estiver certa
  const senha = typeof corpo.senha === 'string' ? corpo.senha : '';
  if (!senha || !(await cripto.conferirSenhaAsync(senha, euAuth.conta.senha_hash))) {
    console.warn(`[admin] senha do administrador errada (${euAuth.conta.usuario}) ao tentar "${tipo}" na conta ${String(contaId).slice(0, 36)}.`);
    falha(400, 'Senha do administrador incorreta.', 'SENHA_INCORRETA');
  }
  aoAcertarSenha();
  const db = ctx.db;
  const conta = db.prepare('SELECT * FROM contas WHERE id = ? AND super_admin = 0').get(String(contaId));
  if (!conta) falha(404, 'Cliente não encontrado.', 'NAO_ENCONTRADO');
  const hoje = hojeBrasil(ctx.agora());
  let registro = null;

  transacao(db, () => {
    if (tipo === 'mais_um_mes') {
      creditarMes(ctx, conta.id);
    } else if (tipo === 'bloquear') {
      db.prepare(`UPDATE contas SET status = 'cancelada' WHERE id = ?`).run(conta.id);
    } else if (tipo === 'desbloquear') {
      const status = conta.pago_ate && conta.pago_ate >= hoje ? 'ativa' : conta.pago_ate ? 'atrasada' : 'pendente';
      db.prepare('UPDATE contas SET status = ? WHERE id = ?').run(status, conta.id);
    } else if (tipo === 'definir_vencimento') {
      // Teto de ano: perto de 9999, somar +30 dias (pagamento/mais_um_mes) gera "+010000-01" e a conta paga trava.
      if (!dataValida(corpo.pago_ate) || corpo.pago_ate > VENCIMENTO_MAXIMO) falha(400, 'Data de vencimento inválida (use AAAA-MM-DD).', 'DADOS_INVALIDOS');
      let status = conta.status;
      if (status !== 'cancelada') {
        if (corpo.pago_ate >= hoje) status = 'ativa';
        else status = status === 'pendente' ? 'pendente' : 'atrasada';
      }
      // QA 25: o admin decidiu o vencimento — a marca de estorno sai (senão, meses depois, ao vencer normalmente, a
      // mensagem ainda seria "Pagamento estornado").
      db.prepare('UPDATE contas SET pago_ate = ?, status = ?, estornado_em = NULL WHERE id = ?').run(corpo.pago_ate, status, conta.id);
    } else if (tipo === 'teste_gratis') {
      if (!OPCOES_TESTE_HORAS.includes(corpo.horas)) falha(400, 'Escolha 24, 48 ou 72 horas de teste grátis.', 'DADOS_INVALIDOS');
      if (conta.status === 'cancelada') {
        falha(409, 'Esta conta está bloqueada. Desbloqueie a conta antes de dar o teste grátis.', 'CONTA_BLOQUEADA');
      }
      const ate = new Date(ctx.agora().getTime() + corpo.horas * 3600_000).toISOString();
      // Teste dado depois de um estorno: ao acabar, a mensagem é "Seu teste grátis acabou" (QA 25), não a do estorno.
      db.prepare('UPDATE contas SET teste_ate = ?, estornado_em = NULL WHERE id = ?').run(ate, conta.id);
    } else if (tipo === 'observacao') {
      db.prepare('UPDATE contas SET observacao = ? WHERE id = ?').run(texto(corpo.observacao, 'a observação', { max: 500 }), conta.id);
    }
    // Registro da ação (QA 24), na mesma transação: sem ele não havia como saber quem deu meses grátis/desbloqueou.
    const depois = db.prepare('SELECT status, pago_ate, teste_ate, observacao FROM contas WHERE id = ?').get(conta.id);
    const extra = tipo === 'teste_gratis' ? { horas: corpo.horas } : tipo === 'observacao' ? { observacao: depois.observacao } : {};
    registro = { antes: fotoConta(conta), depois: { ...fotoConta(depois), ...extra } };
    db.prepare(`INSERT INTO acoes_admin (em, admin_id, admin_usuario, conta_id, conta_usuario, acao, antes, depois)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ctx.agora().toISOString(), euAuth.conta.id, euAuth.conta.usuario, conta.id, conta.usuario, tipo, JSON.stringify(registro.antes), JSON.stringify(registro.depois));
  });
  const resumo = (f) => `${f.status}, pago até ${f.pago_ate || '—'}, teste até ${f.teste_ate || '—'}`;
  console.log(`[admin] ${euAuth.conta.usuario}: "${tipo}" na conta @${conta.usuario} (${conta.id}) — antes: ${resumo(registro.antes)}; depois: ${resumo(registro.depois)}.`);
  return montarCliente(ctx, db.prepare(SQL_CLIENTES + ' AND c.id = ?').get(ctx.agora().getTime(), conta.id), hoje);
}

module.exports = { ACOES, listar, acao };
