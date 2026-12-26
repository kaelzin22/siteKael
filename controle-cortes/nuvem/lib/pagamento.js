'use strict';
// Assinatura: estado, gerar cobrança (Pix/Boleto via Asaas), webhook de confirmação e
// simulação de pagamento (só em modo teste). Webhook e simulação usam a MESMA função
// (processarEventoPagamento) para confirmar o pagamento e liberar a conta na hora.

const { iguaisTempoConstante } = require('./cripto');
const { transacao } = require('./db');
const { falha, texto, hojeBrasil, somarDias, somarMeses, diasEntre } = require('./util');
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

// Só pagamentos que chegaram; `estornado`: o estorno/contestação tirou o mês que ele deu (QA 24).
const historico = (ctx, contaId, limite = MAX_HISTORICO) =>
  ctx.db.prepare(`SELECT pago_em, valor_centavos, forma, pagamento_id AS referencia, estornado_em FROM pagamentos
                  WHERE conta_id = ? AND recebido = 1 ORDER BY pago_em DESC LIMIT ?`).all(contaId, limite)
    .map(({ estornado_em: est, ...p }) => ({ ...p, estornado: !!est }));

// Só cobranças do Asaas em uso agora (QA 24): depois de trocar a chave (modo teste → Sandbox → conta real), a cobrança
// falsa/do Sandbox ainda "aberta" aparecia como a cobrança a pagar (código Pix que nenhum banco aceita).
const cobrancaAtual = (ctx, contaId) => ctx.db.prepare(`SELECT * FROM cobrancas WHERE conta_id = ? AND pago = 0 AND vencimento >= ? AND ambiente = ?
                                                        ORDER BY criado_em DESC, rowid DESC LIMIT 1`).get(contaId, hojeBrasil(ctx.agora()), ctx.asaas.ambiente);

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
    estornado: pub.estornado,
    valor_centavos: ctx.config.mensalidadeCentavos,
    cobranca_atual: atual ? JSON.parse(atual.dados) : null,
    modo_teste: ctx.modoTeste,
    historico: historico(ctx, conta.id),
  };
}

function guardarCobranca(ctx, contaId, forma, valor, vencimento, cobranca) {
  ctx.db.prepare(`INSERT INTO cobrancas (id, conta_id, forma, valor_centavos, vencimento, dados, modo_teste, criado_em, ambiente)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(cobranca.cobranca_id, contaId, forma, valor, vencimento, JSON.stringify(cobranca), cobranca.modo_teste ? 1 : 0, ctx.agora().toISOString(), ctx.asaas.ambiente);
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

  // Reaproveita o cliente só se for do MESMO Asaas (QA 24): o cliente do modo teste ("cus_teste_...") ou do Sandbox não
  // existe na conta real — o Asaas recusava toda cobrança e o cliente nunca conseguia pagar com aquele CPF/CNPJ.
  const mesmoDoc = conta.asaas_cpf_cnpj === cpfCnpj && conta.asaas_ambiente === ctx.asaas.ambiente;
  const clienteId = await ctx.asaas.garantirCliente({
    clienteId: mesmoDoc ? conta.asaas_cliente_id : null, nome, cpfCnpj, contaId: conta.id,
  });
  const cobranca = await ctx.asaas.criarCobranca({
    clienteId, forma, valorCentavos: valor, vencimento, contaId: conta.id, descricao: 'Mensalidade BN ESTOQUE',
  });
  transacao(ctx.db, () => {
    ctx.db.prepare('UPDATE contas SET asaas_cliente_id = ?, asaas_cpf_cnpj = ?, asaas_ambiente = ? WHERE id = ?').run(clienteId, cpfCnpj, ctx.asaas.ambiente, conta.id);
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
  ctx.db.prepare(`UPDATE contas SET status = 'ativa', pago_ate = ?, estornado_em = NULL WHERE id = ?`).run(novo, contaId);
  return novo;
}

const EVENTOS_PAGO = new Set(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED']);
// Estorno ou contestação (chargeback): tira NA HORA o acesso que o pagamento deu (decisão do dono, dez/2026: "o estorno
// tem que bloquear na hora"). "Recebimento em dinheiro desfeito" também: o pagamento deixou de existir.
const EVENTOS_ESTORNO = new Set([
  'PAYMENT_REFUNDED', 'PAYMENT_PARTIALLY_REFUNDED', 'PAYMENT_REFUND_IN_PROGRESS',
  'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_CHARGEBACK_DISPUTE', 'PAYMENT_RECEIVED_IN_CASH_UNDONE',
]);
// Estorno desfeito: contestação ganha por nós (aguardando o repasse), estorno negado.
// QA 25: cada evento desfaz só o MESMO motivo (estorno negado não desfaz contestação e vice-versa): antes, estorno +
// contestação + contestação ganha devolvia o mês a quem já tinha recebido o dinheiro de volta (mês grátis).
// PAYMENT_RESTORED saiu: é "cobrança apagada restaurada" (volta a ficar em aberto, NÃO paga) — dava mês grátis depois
// de um "recebimento em dinheiro desfeito".
const MOTIVO_ESTORNO = {
  PAYMENT_REFUNDED: 'reembolso', PAYMENT_PARTIALLY_REFUNDED: 'reembolso', PAYMENT_REFUND_IN_PROGRESS: 'reembolso',
  PAYMENT_CHARGEBACK_REQUESTED: 'contestacao', PAYMENT_CHARGEBACK_DISPUTE: 'contestacao',
  PAYMENT_RECEIVED_IN_CASH_UNDONE: 'dinheiro',
};
const MOTIVO_DESFAZ = { PAYMENT_AWAITING_CHARGEBACK_REVERSAL: 'contestacao', PAYMENT_REFUND_DENIED: 'reembolso' };
// Marca (não é motivo ativo): a contestação deste pagamento já foi ganha. Um aviso de contestação que chegue depois
// (fora de ordem/repetido com outro id) não trava de novo quem pagou.
const CONTESTACAO_GANHA = 'contestacao_ganha';
const lerMotivos = (reg) => (reg && reg.estorno_motivos ? reg.estorno_motivos.split(',').filter(Boolean) : []);
const ativos = (motivos) => motivos.filter((m) => m !== CONTESTACAO_GANHA);
const gravarMotivos = (db, pagamentoId, motivos) =>
  db.prepare('UPDATE pagamentos SET estorno_motivos = ? WHERE pagamento_id = ?').run([...new Set(motivos)].join(',') || null, pagamentoId);

/** Conta do pagamento: a da nossa cobrança; sem ela, o externalReference (nunca o super admin). */
function contaDoPagamento(db, pagamento, cobranca) {
  if (cobranca) return cobranca.conta_id;
  if (typeof pagamento.externalReference !== 'string') return null;
  const c = db.prepare('SELECT id FROM contas WHERE id = ? AND super_admin = 0').get(pagamento.externalReference);
  return c ? c.id : null;
}

/**
 * Estorno/contestação do pagamento: tira o tempo que ELE deu, mesmo que não seja o último. O vencimento é refeito como
 * se ele nunca tivesse entrado (QA 26): os meses seguintes (pagos ou "+1 mês" do admin) são recontados, cada um a partir
 * do maior entre o dia em que entrou e o fim do anterior; um mês que entrou depois de um período vencido não perde nada
 * (o mês estornado já tinha passado); "definir vencimento" do admin perde só os dias deste pagamento que ela incluía.
 * Acabou o acesso pago que a conta tinha → travada na hora (licença nova já vencida, sync 402) com a mensagem de estorno,
 * e um teste grátis em andamento acaba junto (o estorno não deixa o teste "por baixo" do mês estornado).
 */
function estornar(ctx, pagamentoId, pagamento, motivo) {
  const db = ctx.db;
  const agora = ctx.agora();
  const agoraIso = agora.toISOString();
  const reg = db.prepare('SELECT rowid AS rid, * FROM pagamentos WHERE pagamento_id = ?').get(pagamentoId);
  const motivos = lerMotivos(reg);
  // A contestação deste pagamento já foi ganha: aviso de contestação atrasado não trava de novo (QA 25).
  if (motivo === 'contestacao' && motivos.includes(CONTESTACAO_GANHA)) return { ok: true, ignorado: true };
  if (reg && reg.estornado_em) { // já sem o mês: só anota o motivo (para "estorno negado" não desfazer a contestação)
    gravarMotivos(db, pagamentoId, [...motivos, motivo]);
    return { ok: true, repetido: true };
  }
  if (!reg || !reg.recebido) {
    // O estorno chegou antes do aviso de pagamento (fora de ordem): guarda, para o pagamento não creditar quando chegar.
    if (reg) {
      db.prepare('UPDATE pagamentos SET estornado_em = ? WHERE pagamento_id = ?').run(agoraIso, pagamentoId);
      gravarMotivos(db, pagamentoId, [...motivos, motivo]);
      return { ok: true, estornado: true };
    }
    const cobranca = db.prepare('SELECT conta_id, valor_centavos, forma, modo_teste FROM cobrancas WHERE id = ?').get(pagamentoId);
    const contaId = contaDoPagamento(db, pagamento, cobranca);
    if (!contaId) return { ok: true, ignorado: true };
    db.prepare(`INSERT INTO pagamentos (pagamento_id, conta_id, pago_em, valor_centavos, forma, pago_ate, modo_teste, recebido, estornado_em, estorno_motivos)
                VALUES (?, ?, ?, ?, ?, '', ?, 0, ?, ?)`)
      .run(pagamentoId, contaId, agoraIso, cobranca ? cobranca.valor_centavos : 0, cobranca ? cobranca.forma : '', cobranca && cobranca.modo_teste ? 1 : 0, agoraIso, motivo);
    return { ok: true, estornado: true };
  }
  const conta = db.prepare('SELECT pago_ate, status, teste_ate FROM contas WHERE id = ?').get(reg.conta_id);
  if (!conta) return { ok: true, ignorado: true };
  const hoje = hojeBrasil(agora);
  const diaDe = (iso) => hojeBrasil(new Date(iso));
  // QA 26: refaz a conta do zero com tudo o que mexeu no vencimento — os meses que valem (na ordem em que entraram:
  // pagamento, ou estorno desfeito que creditou de novo) e as ações do admin (+1 mês, definir vencimento) — com e sem
  // este pagamento. Antes era uma "corrente" de pagamentos que, quando o admin tinha mexido no meio, tirava um mês
  // inteiro do vencimento atual: o estorno de um mês que já tinha passado (ou que o admin já tinha apagado) tirava o mês
  // dado pelo admin ou um mês pago depois (cliente em dia travado com "Pagamento estornado"), e um mês devolvido
  // depois perdia dias.
  const creditoDe = (q) => q.creditado_em || q.pago_em;
  const lerData = (j) => { try { const v = JSON.parse(j).pago_ate; return typeof v === 'string' ? v : null; } catch { return null; } };
  const ops = [
    ...db.prepare(`SELECT rowid AS rid, pagamento_id, pago_em, creditado_em FROM pagamentos
                   WHERE conta_id = ? AND recebido = 1 AND estornado_em IS NULL`).all(reg.conta_id)
      .map((q) => ({ em: creditoDe(q), ord: q.rid, pag: q.pagamento_id })),
    ...db.prepare(`SELECT id, em, acao, antes, depois FROM acoes_admin WHERE conta_id = ? AND acao IN ('mais_um_mes', 'definir_vencimento')`)
      .all(reg.conta_id)
      .map((x) => ({ em: x.em, ord: x.id, mes: x.acao === 'mais_um_mes', antes: lerData(x.antes), data: lerData(x.depois) })),
  ].sort((x, y) => (x.em < y.em ? -1 : x.em > y.em ? 1 : x.ord - y.ord));
  /** Vencimento refeito sem o pagamento `sem` (e o fim de cada mês pago, para gravar). */
  const refazer = (sem) => {
    let fim = null;
    const meses = new Map();
    for (const op of ops) {
      if (op.pag === sem) continue;
      const dia = diaDe(op.em);
      const base = fim && fim > dia ? fim : dia;
      if (op.pag || op.mes) {
        // pagamento ou "+1 mês" do admin: 1 mês a partir do maior entre o dia e o vencimento de então
        const antes = fim;
        fim = somarMeses(base, 1);
        if (op.pag) meses.set(op.pag, { antes, fim });
      } else if (op.data && op.data !== op.antes) {
        // "definir vencimento": a data do admin — menos os dias que ela incluía e que agora sumiram (o que vinha pela
        // frente naquele dia, até a data nova); o que já tinha passado ou ficou depois da data nova não conta.
        const ate = op.antes && op.antes < op.data ? op.antes : op.data;
        const sumiu = op.antes ? Math.max(0, diasEntre(base, ate)) : 0;
        fim = somarDias(op.data, -sumiu);
      }
    }
    return { fim, meses };
  };
  const comP = refazer(null);
  const semP = refazer(pagamentoId);
  let novo;
  if (comP.fim === conta.pago_ate) {
    novo = semP.fim;
    for (const [id, m] of semP.meses) {
      db.prepare('UPDATE pagamentos SET pago_ate_antes = ?, pago_ate = ? WHERE pagamento_id = ?').run(m.antes || '', m.fim, id);
    }
  } else {
    // O refeito não bate com a conta (banco de antes da QA 24, sem o registro do admin; relógio do servidor que voltou):
    // na dúvida, tira os dias que este pagamento somou quando entrou — nunca menos (nada de mês de graça).
    const antesP = reg.pago_ate_antes != null ? reg.pago_ate_antes || null : somarMeses(reg.pago_ate, -1);
    const inicio = diaDe(creditoDe(reg));
    const dias = Math.max(0, diasEntre(antesP && antesP > inicio ? antesP : inicio, reg.pago_ate));
    novo = conta.pago_ate ? somarDias(conta.pago_ate, -dias) : null;
  }
  const status = conta.status === 'cancelada' ? 'cancelada' : novo && novo >= hoje ? conta.status : novo ? 'atrasada' : 'pendente';
  // Mensagem de estorno (e fim do teste grátis em andamento) só quando ESTE estorno tirou o acesso pago que a conta tinha
  // hoje. Se ainda há dias pagos, ao vencer é "venceu" normal. QA 26: se a conta já estava vencida (mês estornado já
  // tinha passado), o estorno não tira nada — antes ele acabava com o teste grátis que o admin tinha dado depois, e
  // também acabava com o teste quando ainda sobravam dias pagos (o teste sumia sem aviso).
  const cortou = !!conta.pago_ate && conta.pago_ate >= hoje && !(novo && novo >= hoje);
  const t = conta.teste_ate ? Date.parse(conta.teste_ate) : NaN;
  const testeAte = cortou && Number.isFinite(t) && t > agora.getTime() ? agoraIso : conta.teste_ate;
  db.prepare('UPDATE contas SET pago_ate = ?, status = ?, teste_ate = ?, estornado_em = CASE WHEN ? THEN ? ELSE estornado_em END WHERE id = ?')
    .run(novo, status, testeAte, cortou ? 1 : 0, agoraIso, reg.conta_id);
  db.prepare('UPDATE pagamentos SET estornado_em = ? WHERE pagamento_id = ?').run(agoraIso, pagamentoId);
  gravarMotivos(db, pagamentoId, [...motivos, motivo]);
  console.warn(`[asaas] pagamento ${pagamentoId} estornado/contestado: conta ${reg.conta_id} agora paga até ${novo || '—'}.`);
  return { ok: true, estornado: true, pago_ate: novo };
}

/**
 * Estorno desfeito (contestação ganha, estorno negado, recebimento em dinheiro refeito): o pagamento volta a valer —
 * credita o mês de novo. Só se o MESMO motivo o tirou e nenhum outro continua valendo (QA 25: estorno feito + contestação
 * ganha não devolve o mês; o dinheiro já voltou para o cliente).
 */
function desfazerEstorno(ctx, pagamentoId, motivo, pagamento = {}) {
  const db = ctx.db;
  const reg = db.prepare('SELECT * FROM pagamentos WHERE pagamento_id = ?').get(pagamentoId);
  if (!reg) {
    // QA 26: contestação ganha ANTES de qualquer outro aviso deste pagamento (fila do Asaas fora de ordem): guarda a
    // marca. Antes nada ficava anotado — o aviso de contestação atrasado travava o pagamento e quem pagou não liberava.
    if (motivo === 'contestacao') {
      const cobranca = db.prepare('SELECT conta_id, valor_centavos, forma, modo_teste FROM cobrancas WHERE id = ?').get(pagamentoId);
      const contaId = contaDoPagamento(db, pagamento, cobranca);
      if (contaId) {
        db.prepare(`INSERT INTO pagamentos (pagamento_id, conta_id, pago_em, valor_centavos, forma, pago_ate, modo_teste, recebido, estorno_motivos)
                    VALUES (?, ?, ?, ?, ?, '', ?, 0, ?)`)
          .run(pagamentoId, contaId, ctx.agora().toISOString(), cobranca ? cobranca.valor_centavos : 0, cobranca ? cobranca.forma : '', cobranca && cobranca.modo_teste ? 1 : 0, CONTESTACAO_GANHA);
      }
    }
    return { ok: true, ignorado: true };
  }
  const motivos = lerMotivos(reg);
  const marca = motivo === 'contestacao' ? [CONTESTACAO_GANHA] : motivos.filter((m) => m === CONTESTACAO_GANHA);
  const tinha = ativos(motivos);
  // Sem motivo anotado (estornado antes da QA 25): vale como o mesmo motivo.
  if (!reg.estornado_em || (tinha.length && !tinha.includes(motivo))) {
    if (marca.length) gravarMotivos(db, pagamentoId, [...motivos, ...marca]);
    return { ok: true, ignorado: true };
  }
  const restantes = tinha.filter((m) => m !== motivo);
  gravarMotivos(db, pagamentoId, [...restantes, ...marca]);
  if (restantes.length) return { ok: true, ignorado: true }; // ainda estornado por outro motivo
  if (!reg.recebido) { // o aviso de pagamento ainda não chegou: quando chegar, credita normalmente
    db.prepare('UPDATE pagamentos SET estornado_em = NULL WHERE pagamento_id = ?').run(pagamentoId);
    return { ok: true, ignorado: true };
  }
  const antes = db.prepare('SELECT pago_ate FROM contas WHERE id = ?').get(reg.conta_id);
  if (!antes) return { ok: true, ignorado: true };
  const pagoAte = creditarMes(ctx, reg.conta_id);
  db.prepare('UPDATE pagamentos SET estornado_em = NULL, pago_ate = ?, pago_ate_antes = ?, creditado_em = ? WHERE pagamento_id = ?')
    .run(pagoAte, antes.pago_ate || '', ctx.agora().toISOString(), pagamentoId);
  console.log(`[asaas] estorno do pagamento ${pagamentoId} desfeito: conta ${reg.conta_id} paga até ${pagoAte}.`);
  return { ok: true, pago_ate: pagoAte };
}

/**
 * Processa um evento no formato do webhook do Asaas ({id, event, payment:{id, value?, billingType?,
 * externalReference?}}). Idempotente: o mesmo evento ou o mesmo pagamento nunca creditam (nem estornam) duas vezes.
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
    if (!pagamentoId) return { ok: true, ignorado: true };
    if (EVENTOS_ESTORNO.has(evento)) return estornar(ctx, pagamentoId, pagamento, MOTIVO_ESTORNO[evento]);
    if (MOTIVO_DESFAZ[evento]) return desfazerEstorno(ctx, pagamentoId, MOTIVO_DESFAZ[evento], pagamento);
    if (!EVENTOS_PAGO.has(evento)) return { ok: true, ignorado: true };
    // CONFIRMED e RECEIVED chegam para o mesmo pagamento: credita uma vez só.
    const reg = db.prepare('SELECT recebido, estornado_em, estorno_motivos FROM pagamentos WHERE pagamento_id = ?').get(pagamentoId);
    if (reg && reg.recebido) {
      // QA 25: "recebimento em dinheiro desfeito" e depois a MESMA cobrança foi paga (Pix/dinheiro de novo): volta a valer.
      // Antes: "repetido" — o cliente pagou e ficava travado.
      if (reg.estornado_em && ativos(lerMotivos(reg)).join() === 'dinheiro') return desfazerEstorno(ctx, pagamentoId, 'dinheiro');
      return { ok: true, repetido: true };
    }
    const cobranca = db.prepare('SELECT conta_id, valor_centavos, forma, modo_teste FROM cobrancas WHERE id = ?').get(pagamentoId);
    // Defesa extra: o valor recebido não pode ser menor que o cobrado. Valor que não é número (ex.: "9.99")
    // não passa; pagamento sem cobrança nossa (só externalReference) precisa trazer valor ≥ mensalidade.
    const valorRecebido = typeof pagamento.value === 'number' && Number.isFinite(pagamento.value) ? Math.round(pagamento.value * 100) : null;
    const minimo = cobranca ? cobranca.valor_centavos : ctx.config.mensalidadeCentavos;
    if ((pagamento.value !== undefined || !cobranca) && (valorRecebido === null || valorRecebido < minimo)) {
      console.warn(`[asaas] pagamento ${pagamentoId} com valor ${pagamento.value} menor que o cobrado — ignorado.`);
      return { ok: true, ignorado: true };
    }
    const contaId = contaDoPagamento(db, pagamento, cobranca);
    if (!contaId) {
      console.warn(`[asaas] pagamento ${pagamentoId} sem conta correspondente — ignorado.`);
      return { ok: true, ignorado: true };
    }
    const valor = cobranca ? cobranca.valor_centavos
      : typeof pagamento.value === 'number' && pagamento.value > 0 ? Math.round(pagamento.value * 100) : 0;
    const forma = cobranca ? cobranca.forma : typeof pagamento.billingType === 'string' ? pagamento.billingType.slice(0, 20) : '';
    db.prepare('UPDATE cobrancas SET pago = 1 WHERE id = ?').run(pagamentoId);
    if (reg && reg.estornado_em) {
      // Estornado antes de o aviso de pagamento chegar: registra que foi recebido, mas não credita.
      db.prepare('UPDATE pagamentos SET recebido = 1, valor_centavos = ?, forma = ?, pago_em = ? WHERE pagamento_id = ?')
        .run(valor, forma, ctx.agora().toISOString(), pagamentoId);
      return { ok: true, ignorado: true };
    }
    const antes = db.prepare('SELECT pago_ate FROM contas WHERE id = ?').get(contaId);
    const pagoAte = creditarMes(ctx, contaId);
    if (reg) {
      db.prepare('UPDATE pagamentos SET recebido = 1, conta_id = ?, pago_em = ?, valor_centavos = ?, forma = ?, pago_ate = ?, pago_ate_antes = ? WHERE pagamento_id = ?')
        .run(contaId, ctx.agora().toISOString(), valor, forma, pagoAte, antes.pago_ate || '', pagamentoId);
    } else {
      db.prepare(`INSERT INTO pagamentos (pagamento_id, conta_id, pago_em, valor_centavos, forma, pago_ate, modo_teste, pago_ate_antes, recebido)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`)
        .run(pagamentoId, contaId, ctx.agora().toISOString(), valor, forma, pagoAte, cobranca && cobranca.modo_teste ? 1 : 0, antes.pago_ate || '');
    }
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
  return { ok: true, ...(r.repetido ? { repetido: true } : {}), ...(r.ignorado ? { ignorado: true } : {}), ...(r.estornado ? { estornado: true } : {}) };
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
