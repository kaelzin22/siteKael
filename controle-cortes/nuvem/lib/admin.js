'use strict';
// Painel do super admin: lista todas as contas clientes e libera/bloqueia manualmente.
// O admin vê dados de cadastro e totais, nunca os cortes em si.

const { falha, texto, dataValida, hojeBrasil, somarMeses } = require('./util');
const { licencaAtiva } = require('./auth');

const STATUS = new Set(['pendente', 'ativa', 'atrasada', 'cancelada']);

function exigirAdmin(euAuth) {
  if (!euAuth.perfil.super_admin) falha(403, 'Apenas o administrador do sistema.', 'PROIBIDO');
}

function listar(ctx, euAuth) {
  exigirAdmin(euAuth);
  const db = ctx.db;
  const hoje = hojeBrasil(ctx.agora());
  const contas = db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM aparelhos a WHERE a.conta_id = c.id) AS aparelhos,
      (SELECT COUNT(*) FROM cortes k WHERE k.conta_id = c.id AND k.excluido = 0) AS cortes
    FROM contas c WHERE c.interna = 0 ORDER BY c.criado_em`).all();
  const perfisDe = db.prepare('SELECT nome, usuario, dono, ultimo_acesso FROM perfis WHERE conta_id = ? ORDER BY dono DESC, criado_em');
  return contas.map((c) => {
    const perfis = perfisDe.all(c.id);
    const dono = perfis.find((p) => p.dono) || perfis[0] || { nome: '', usuario: '' };
    return {
      conta_id: c.id,
      nome: dono.nome,
      usuario_dono: dono.usuario,
      usuarios: perfis.map((p) => ({ nome: p.nome, usuario: p.usuario, dono: !!p.dono })),
      status: c.status,
      pago_ate: c.pago_ate,
      licenca_ativa: licencaAtiva(c, hoje),
      observacao: c.observacao,
      aparelhos: c.aparelhos,
      cortes: c.cortes,
      criado_em: c.criado_em,
      ultimo_acesso: c.ultimo_acesso,
    };
  });
}

/**
 * {status?, pago_ate?, observacao?}. Se liberar ('ativa') sem pago_ate futuro, libera por 1 mês a partir de hoje.
 * 'cancelada' bloqueia na hora, mesmo com pago_ate no futuro.
 */
function atualizar(ctx, euAuth, contaId, corpo) {
  exigirAdmin(euAuth);
  const db = ctx.db;
  const conta = db.prepare('SELECT * FROM contas WHERE id = ? AND interna = 0').get(String(contaId));
  if (!conta) falha(404, 'Cliente não encontrado.', 'NAO_ENCONTRADO');
  const novo = { status: conta.status, pago_ate: conta.pago_ate, observacao: conta.observacao };
  if (corpo.status !== undefined) {
    if (!STATUS.has(corpo.status)) falha(400, 'Status inválido.', 'DADOS_INVALIDOS');
    novo.status = corpo.status;
  }
  if (corpo.pago_ate !== undefined) {
    if (corpo.pago_ate !== null && !dataValida(corpo.pago_ate)) falha(400, 'Data "pago até" inválida.', 'DADOS_INVALIDOS');
    novo.pago_ate = corpo.pago_ate;
  }
  if (corpo.observacao !== undefined) novo.observacao = texto(corpo.observacao, 'a observação', { max: 500 });
  const hoje = hojeBrasil(ctx.agora());
  if (novo.status === 'ativa' && (!novo.pago_ate || novo.pago_ate < hoje) && corpo.pago_ate === undefined) {
    novo.pago_ate = somarMeses(hoje, 1);
  }
  db.prepare('UPDATE contas SET status = ?, pago_ate = ?, observacao = ? WHERE id = ?')
    .run(novo.status, novo.pago_ate, novo.observacao, conta.id);
  return listar(ctx, euAuth).find((c) => c.conta_id === conta.id);
}

module.exports = { listar, atualizar };
