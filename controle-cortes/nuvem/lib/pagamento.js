'use strict';
// Assinatura: estado, gerar cobrança (Pix/Boleto via Asaas), webhook de confirmação e
// simulação de pagamento (só em modo teste). Webhook e simulação usam a MESMA função
// (processarEventoPagamento) para confirmar o pagamento e liberar a conta na hora.

const { iguaisTempoConstante } = require('./cripto');
const { transacao } = require('./db');
const { falha, texto, hojeBrasil, somarDias, somarMeses } = require('./util');
const { contaPublica } = require('./auth');

const MAX_HISTORICO = 24;

const somenteDigitos = (s) => String(s ?? '').replace(/\D/g, '');

function cpfValido(cpf) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const dv = (n) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(cpf[i]) * (n + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(cpf[9]) && dv(10) === Number(cpf[10]);
}

function cnpjValido(cnpj) {
  if (!/^\d{14}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
  const dv = (n) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = pesos.reduce((s, p, i) => s + Number(cnpj[i]) * p, 0);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(cnpj[12]) && dv(13) === Number(cnpj[13]);
}

const historico = (ctx, contaId, limite = MAX_HISTORICO) =>
  ctx.db.prepare(`SELECT pago_em, valor_centavos, forma, pagamento_id AS referencia FROM pagamentos
                  WHERE conta_id = ? ORDER BY pago_em DESC LIMIT ?`).all(contaId, limite);

const cobrancaAtual = (ctx, contaId) => ctx.db.prepare(`SELECT * FROM cobrancas WHERE conta_id = ? AND pago = 0 AND vencimento >= ?
                                                        ORDER BY criado_em DESC, rowid DESC LIMIT 1`).get(contaId, hojeBrasil(ctx.agora()));

/** GET /v1/pagamento. */
function estado(ctx, euAuth) {
  const conta = ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(euAuth.conta.id);
  const pub = contaPublica(ctx, conta);
  const atual = cobrancaAtual(ctx, conta.id);
  return {
    status: pub.status,
    pago_ate: pub.pago_ate,
    dias_restantes: pub.dias_restantes,
    licenca_ativa: pub.licenca_ativa,
    teste_ate: pub.teste_ate,
    em_teste: pub.em_teste,
    teste_acabou: pub.teste_acabou,
    valor_centavos: ctx.config.mensalidadeCentavos,
    cobranca_atual: atual ? JSON.parse(atual.dados) : null,
    modo_teste: ctx.modoTeste,
    historico: historico(ctx, conta.id),
  };
}

function guardarCobranca(ctx, contaId, forma, valor, vencimento, cobranca) {
  ctx.db.prepare(`INSERT INTO cobrancas (id, conta_id, forma, valor_centavos, vencimento, dados, modo_teste, criado_em)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(cobranca.cobranca_id, contaId, forma, valor, vencimento, JSON.stringify(cobranca), cobranca.modo_teste ? 1 : 0, ctx.agora().toISOString());
}

/** POST /v1/pagamento {forma, cpf_cnpj, nome}. */
async function gerar(ctx, euAuth, corpo) {
  if (euAuth.conta.super_admin) falha(400, 'A conta do administrador não precisa pagar.', 'NAO_PRECISA_PAGAR');
  const forma = corpo.forma;
  if (forma !== 'PIX' && forma !== 'BOLETO') falha(400, 'Escolha Pix ou Boleto.', 'DADOS_INVALIDOS');
  const cpfCnpj = somenteDigitos(corpo.cpf_cnpj);
  if (!(cpfValido(cpfCnpj) || cnpjValido(cpfCnpj))) falha(400, 'CPF ou CNPJ inválido.', 'DADOS_INVALIDOS');
  const nome = texto(corpo.nome, 'o nome do pagador', { min: 2, max: 100 });

  const conta = ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(euAuth.conta.id);
  const hoje = hojeBrasil(ctx.agora());
  const vencimento = somarDias(hoje, forma === 'PIX' ? 1 : 3);
  const valor = ctx.config.mensalidadeCentavos;

  const mesmoDoc = conta.asaas_cpf_cnpj === cpfCnpj;
  const clienteId = await ctx.asaas.garantirCliente({
    clienteId: mesmoDoc ? conta.asaas_cliente_id : null, nome, cpfCnpj, contaId: conta.id,
  });
  const cobranca = await ctx.asaas.criarCobranca({
    clienteId, forma, valorCentavos: valor, vencimento, contaId: conta.id, descricao: 'Mensalidade Controle de Cortes',
  });
  transacao(ctx.db, () => {
    ctx.db.prepare('UPDATE contas SET asaas_cliente_id = ?, asaas_cpf_cnpj = ? WHERE id = ?').run(clienteId, cpfCnpj, conta.id);
    guardarCobranca(ctx, conta.id, forma, valor, vencimento, cobranca);
  });
  return cobranca;
}

/**
 * Credita 1 mês na conta (status 'ativa'): a partir do maior entre hoje e o pago_ate atual. O teste grátis não entra
 * na conta: pagar durante o teste começa o mês hoje (as horas de teste que sobravam não são somadas).
 */
function creditarMes(ctx, contaId) {
  const conta = ctx.db.prepare('SELECT pago_ate FROM contas WHERE id = ?').get(contaId);
  const hoje = hojeBrasil(ctx.agora());
  const base = conta.pago_ate && conta.pago_ate > hoje ? conta.pago_ate : hoje;
  const novo = somarMeses(base, 1);
  ctx.db.prepare(`UPDATE contas SET status = 'ativa', pago_ate = ? WHERE id = ?`).run(novo, contaId);
  return novo;
}

const EVENTOS_PAGO = new Set(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED']);

/**
 * Processa um evento no formato do webhook do Asaas ({id, event, payment:{id, value?, billingType?,
 * externalReference?}}). Idempotente: o mesmo evento ou o mesmo pagamento nunca creditam duas vezes.
 * Usada pelo webhook (depois de conferir o token) e pela simulação do modo teste.
 */
function processarEventoPagamento(ctx, corpo) {
  const evento = typeof corpo.event === 'string' ? corpo.event : '';
  const pagamento = corpo.payment && typeof corpo.payment === 'object' ? corpo.payment : {};
  const pagamentoId = typeof pagamento.id === 'string' ? pagamento.id.slice(0, 100) : '';
  const eventoId = (typeof corpo.id === 'string' && corpo.id.slice(0, 120)) || `${evento}:${pagamentoId}`;
  const db = ctx.db;

  return transacao(db, () => {
    if (db.prepare('SELECT 1 FROM eventos_asaas WHERE id = ?').get(eventoId)) return { ok: true, repetido: true };
    db.prepare('INSERT INTO eventos_asaas (id, recebido_em) VALUES (?, ?)').run(eventoId, ctx.agora().toISOString());
    if (!EVENTOS_PAGO.has(evento) || !pagamentoId) return { ok: true, ignorado: true };
    // CONFIRMED e RECEIVED chegam para o mesmo pagamento: credita uma vez só.
    if (db.prepare('SELECT 1 FROM pagamentos WHERE pagamento_id = ?').get(pagamentoId)) return { ok: true, repetido: true };
    const cobranca = db.prepare('SELECT conta_id, valor_centavos, forma, modo_teste FROM cobrancas WHERE id = ?').get(pagamentoId);
    // Defesa extra: o valor recebido não pode ser menor que o cobrado. Valor que não é número (ex.: "9.99")
    // não passa; pagamento sem cobrança nossa (só externalReference) precisa trazer valor ≥ mensalidade.
    const valorRecebido = typeof pagamento.value === 'number' && Number.isFinite(pagamento.value) ? Math.round(pagamento.value * 100) : null;
    const minimo = cobranca ? cobranca.valor_centavos : ctx.config.mensalidadeCentavos;
    if ((pagamento.value !== undefined || !cobranca) && (valorRecebido === null || valorRecebido < minimo)) {
      console.warn(`[asaas] pagamento ${pagamentoId} com valor ${pagamento.value} menor que o cobrado — ignorado.`);
      return { ok: true, ignorado: true };
    }
    let contaId = cobranca ? cobranca.conta_id : null;
    if (!contaId && typeof pagamento.externalReference === 'string') {
      const c = db.prepare('SELECT id FROM contas WHERE id = ? AND super_admin = 0').get(pagamento.externalReference);
      contaId = c ? c.id : null;
    }
    if (!contaId) {
      console.warn(`[asaas] pagamento ${pagamentoId} sem conta correspondente — ignorado.`);
      return { ok: true, ignorado: true };
    }
    const pagoAte = creditarMes(ctx, contaId);
    const valor = cobranca ? cobranca.valor_centavos
      : typeof pagamento.value === 'number' && pagamento.value > 0 ? Math.round(pagamento.value * 100) : 0;
    const forma = cobranca ? cobranca.forma : typeof pagamento.billingType === 'string' ? pagamento.billingType.slice(0, 20) : '';
    db.prepare(`INSERT INTO pagamentos (pagamento_id, conta_id, pago_em, valor_centavos, forma, pago_ate, modo_teste)
                VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(pagamentoId, contaId, ctx.agora().toISOString(), valor, forma, pagoAte, cobranca && cobranca.modo_teste ? 1 : 0);
    db.prepare('UPDATE cobrancas SET pago = 1 WHERE id = ?').run(pagamentoId);
    console.log(`[asaas] conta ${contaId} paga até ${pagoAte}.`);
    return { ok: true, pago_ate: pagoAte };
  });
}

/** POST /v1/webhooks/asaas: confere o token secreto e processa o evento. */
function webhook(ctx, req, corpo) {
  const esperado = ctx.config.asaasWebhookToken;
  const recebido = req.headers['asaas-access-token'];
  if (!esperado || typeof recebido !== 'string' || !iguaisTempoConstante(recebido, esperado)) {
    falha(401, 'Não autorizado.', 'NAO_AUTORIZADO');
  }
  const r = processarEventoPagamento(ctx, corpo);
  return { ok: true, ...(r.repetido ? { repetido: true } : {}), ...(r.ignorado ? { ignorado: true } : {}) };
}

/**
 * POST /v1/pagamento/simular — SÓ em modo teste (sem ASAAS_API_KEY e NODE_ENV ≠ production; fora disso
 * a rota nem existe: 404). Marca a cobrança atual como paga pelo mesmo caminho do webhook. Sem cobrança
 * aberta, cria uma cobrança de teste (Pix) antes.
 */
async function simular(ctx, euAuth) {
  if (!ctx.modoTeste) falha(404, 'Rota não encontrada.', 'NAO_ENCONTRADO');
  if (euAuth.conta.super_admin) falha(400, 'A conta do administrador não precisa pagar.', 'NAO_PRECISA_PAGAR');
  const contaId = euAuth.conta.id;
  let atual = cobrancaAtual(ctx, contaId);
  if (!atual) {
    const valor = ctx.config.mensalidadeCentavos;
    const vencimento = somarDias(hojeBrasil(ctx.agora()), 1);
    const cobranca = await ctx.asaas.criarCobranca({ clienteId: null, forma: 'PIX', valorCentavos: valor, vencimento, contaId, descricao: 'Mensalidade (teste)' });
    guardarCobranca(ctx, contaId, 'PIX', valor, vencimento, cobranca);
    atual = ctx.db.prepare('SELECT * FROM cobrancas WHERE id = ?').get(cobranca.cobranca_id);
  }
  processarEventoPagamento(ctx, {
    id: 'simulado:' + atual.id,
    event: 'PAYMENT_RECEIVED',
    payment: { id: atual.id, value: atual.valor_centavos / 100, billingType: atual.forma, externalReference: contaId },
  });
  const conta = ctx.db.prepare('SELECT pago_ate FROM contas WHERE id = ?').get(contaId);
  return { ok: true, pago_ate: conta.pago_ate };
}

module.exports = {
  MAX_HISTORICO, estado, gerar, webhook, simular, processarEventoPagamento, creditarMes, historico, cpfValido, cnpjValido,
};
