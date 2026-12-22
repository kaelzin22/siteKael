'use strict';
// Assinatura: estado, gerar cobrança (Pix/Boleto via Asaas) e webhook de confirmação.

const { iguaisTempoConstante } = require('./cripto');
const { transacao } = require('./db');
const { falha, texto, hojeBrasil, somarDias, somarMeses } = require('./util');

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

function estado(ctx, euAuth) {
  const conta = ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(euAuth.conta.id);
  const ultima = ctx.db.prepare(`SELECT dados FROM cobrancas WHERE conta_id = ? AND pago = 0 AND vencimento >= ?
                                 ORDER BY criado_em DESC LIMIT 1`).get(conta.id, hojeBrasil(ctx.agora()));
  return {
    status: conta.interna ? 'ativa' : conta.status,
    pago_ate: conta.pago_ate || null,
    valor_centavos: ctx.config.mensalidadeCentavos,
    cobranca_atual: ultima ? JSON.parse(ultima.dados) : null,
    modo_teste: ctx.asaas.modoTeste,
  };
}

async function gerar(ctx, euAuth, corpo) {
  if (euAuth.perfil.super_admin || euAuth.conta.interna) falha(400, 'A conta do administrador não precisa pagar.', 'NAO_PRECISA_PAGAR');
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
    ctx.db.prepare(`INSERT INTO cobrancas (id, conta_id, forma, valor_centavos, vencimento, dados, modo_teste, criado_em)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(cobranca.cobranca_id, conta.id, forma, valor, vencimento, JSON.stringify(cobranca), cobranca.modo_teste ? 1 : 0, ctx.agora().toISOString());
  });
  return cobranca;
}

/** Credita 1 mês na conta: a partir do maior entre hoje e o pago_ate atual. */
function creditarMes(ctx, contaId) {
  const conta = ctx.db.prepare('SELECT pago_ate FROM contas WHERE id = ?').get(contaId);
  const hoje = hojeBrasil(ctx.agora());
  const base = conta.pago_ate && conta.pago_ate > hoje ? conta.pago_ate : hoje;
  const novo = somarMeses(base, 1);
  ctx.db.prepare(`UPDATE contas SET status = 'ativa', pago_ate = ? WHERE id = ?`).run(novo, contaId);
  return novo;
}

const EVENTOS_PAGO = new Set(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED']);

function webhook(ctx, req, corpo) {
  const esperado = ctx.config.asaasWebhookToken;
  const recebido = req.headers['asaas-access-token'];
  if (!esperado || typeof recebido !== 'string' || !iguaisTempoConstante(recebido, esperado)) {
    falha(401, 'Não autorizado.', 'NAO_AUTORIZADO');
  }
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
    if (db.prepare('SELECT 1 FROM pagamentos_creditados WHERE pagamento_id = ?').get(pagamentoId)) return { ok: true, repetido: true };
    const cobranca = db.prepare('SELECT conta_id, valor_centavos FROM cobrancas WHERE id = ?').get(pagamentoId);
    // Defesa extra: o valor recebido não pode ser menor que o cobrado.
    if (cobranca && typeof pagamento.value === 'number' && Math.round(pagamento.value * 100) < cobranca.valor_centavos) {
      console.warn(`[asaas] pagamento ${pagamentoId} com valor ${pagamento.value} menor que o cobrado — ignorado.`);
      return { ok: true, ignorado: true };
    }
    let contaId = cobranca ? cobranca.conta_id : null;
    if (!contaId && typeof pagamento.externalReference === 'string') {
      const c = db.prepare('SELECT id FROM contas WHERE id = ? AND interna = 0').get(pagamento.externalReference);
      contaId = c ? c.id : null;
    }
    if (!contaId) {
      console.warn(`[asaas] pagamento ${pagamentoId} sem conta correspondente — ignorado.`);
      return { ok: true, ignorado: true };
    }
    const pagoAte = creditarMes(ctx, contaId);
    db.prepare('INSERT INTO pagamentos_creditados (pagamento_id, conta_id, creditado_em) VALUES (?, ?, ?)')
      .run(pagamentoId, contaId, ctx.agora().toISOString());
    db.prepare('UPDATE cobrancas SET pago = 1 WHERE id = ?').run(pagamentoId);
    console.log(`[asaas] conta ${contaId} paga até ${pagoAte}.`);
    return { ok: true };
  });
}

module.exports = { estado, gerar, webhook, creditarMes, cpfValido, cnpjValido };
