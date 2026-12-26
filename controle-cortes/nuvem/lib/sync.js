'use strict';
// Sincronização de cortes ("produtos" na tela) (GET/POST /v1/sync) e retenção (limpeza de cortes antigos).
// Tudo filtrado por conta_id: uma conta nunca vê cortes de outra.

const { transacao } = require('./db');
const { falha, ErroHttp, dataValida, isoValido, hojeBrasil, somarMeses, REGEX_UUID } = require('./util');

const MAX_MUDANCAS = 500;
const PAGINA_SYNC = 2000;
const RETENCAO_MESES = 12;
const RETENCAO_LAPIDE_MESES = 13;
const FUTURO_TOLERADO_MS = 5 * 60 * 1000;
const NOME_PERFIL_MAX = 40;
const MAX_ENVIADOS = 20;

const COLUNAS = `id, cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, data_saida, data_validade, observacao,
  entrada_por, saida_por, alterado_por, criado_em, alterado_em, excluido, rev`;

// Validade do produto (opcional): data real entre 2000 e 2100. Pode ser antes da entrada ou já vencida (o mercado
// registra produto vencido); não segue a regra dos 12 meses da entrada. Vazio = sem validade (null).
const VALIDADE_MIN = '2000-01-01';
const VALIDADE_MAX = '2100-12-31';
const lerValidade = (v) => {
  if (v == null || v === '') return null;
  if (!dataValida(v) || v < VALIDADE_MIN || v > VALIDADE_MAX) throw new ErroHttp(400, 'Data de validade inválida.', 'DADOS_INVALIDOS');
  return v;
};
// Campos que um app antigo não conhece: AUSENTES no envio = "não mexeu" (fica o que a nuvem tem). Só `null`
// enviado de propósito apaga — senão um computador com o programa antigo apagava a validade dada por um novo.
const CAMPOS_NOVOS = ['data_validade'];
// Campos que ficam null (e não '') quando vazios.
const NULOS = new Set(['data_saida', 'data_validade']);

const textoCorte = (v, campo, max, obrigatorio) => {
  if (v == null) v = '';
  if (typeof v !== 'string') throw new ErroHttp(400, `Campo "${campo}" inválido.`, 'DADOS_INVALIDOS');
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/ +/g, ' ').trim();
  // Só caracteres invisíveis (espaço de largura zero etc.) também conta como vazio.
  if (obrigatorio && !t.replace(/[\p{Cf}\p{Z}\s]/gu, '')) throw new ErroHttp(400, `Informe ${campo}.`, 'DADOS_INVALIDOS');
  if (t.length > max) throw new ErroHttp(400, `Campo "${campo}" muito longo (máximo ${max}).`, 'DADOS_INVALIDOS');
  return t;
};
const inteiro = (v, campo, min, max) => {
  if (!Number.isSafeInteger(v) || v < min || v > max) throw new ErroHttp(400, `Campo "${campo}" inválido.`, 'DADOS_INVALIDOS');
  return v;
};

/** Normaliza e valida um corte vindo do app (cliente não confiável). */
/**
 * Versão da nuvem que o computador tinha antes de alterar o corte (opcional). Inválida = ignorada
 * (cai na regra antiga: última escrita vence).
 */
function lerBase(b, comEnviados = true) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  if (comEnviados) {
    const base = lerBase(b, false);
    // `enviados`: versões deste corte que o computador já mandou sem saber se chegaram (resposta perdida). O que a
    // nuvem tem igual a uma delas veio dele mesmo, não do outro lado da mescla.
    if (base) base.enviados = Array.isArray(b.enviados) ? b.enviados.slice(-MAX_ENVIADOS).map((e) => lerBase(e, false)).filter(Boolean) : [];
    return base;
  }
  try {
    const saida = b.data_saida == null || b.data_saida === '' ? null : b.data_saida;
    if (!dataValida(b.data_entrada) || (saida !== null && !dataValida(saida))) return null;
    // Base de um app antigo não tem a validade: fica ausente (vale como null na comparação).
    const extra = Object.hasOwn(b, 'data_validade') ? { data_validade: lerValidade(b.data_validade) } : {};
    return {
      ...extra,
      cliente: textoCorte(b.cliente, 'o cliente', 120, true),
      referencia: textoCorte(b.referencia, 'a referência', 60, true),
      total_pecas: inteiro(b.total_pecas, 'total de itens', 1, 10_000_000),
      valor_peca_centavos: inteiro(b.valor_peca_centavos ?? 0, 'valor por item', 0, 100_000_000),
      data_entrada: b.data_entrada,
      data_saida: saida,
      saida_por: saida ? textoCorte(b.saida_por, 'saída por', NOME_PERFIL_MAX, false) : '',
      observacao: textoCorte(b.observacao, 'a observação', 500, false),
      entrada_por: textoCorte(b.entrada_por, 'entrada por', NOME_PERFIL_MAX, false),
    };
  } catch (e) {
    if (e instanceof ErroHttp) return null;
    throw e;
  }
}

// Grupos mesclados juntos (data de saída e quem deu baixa andam juntos). A validade é um grupo só dela: um computador
// muda a validade e outro muda outro campo (ou dá baixa) → as duas alterações ficam.
const GRUPOS_MESCLA = [['cliente'], ['referencia'], ['total_pecas'], ['valor_peca_centavos'], ['data_entrada'],
  ['data_saida', 'saida_por'], ['observacao'], ['entrada_por'], ['data_validade']];
const igual = (a, b, g) => g.every((k) => (a[k] ?? null) === (b[k] ?? null));

/**
 * Mescla campo a campo (3 vias) a alteração do computador (`c`, com a `base` que ele tinha) com a versão
 * atual da nuvem: o que só um lado mudou fica; o que os dois mudaram, vence o mais novo. Assim quem estava
 * com a cópia desatualizada (sem internet) não desfaz a baixa dada em outro computador — e a alteração dele
 * não se perde só porque a baixa foi depois. Retorna null se nada muda na nuvem.
 */
function mesclar(atual, c) {
  const clienteMaisNovo = c.alterado_em > atual.alterado_em;
  const m = {};
  for (const g of GRUPOS_MESCLA) {
    // A nuvem tem o que este computador mesmo mandou antes (resposta perdida): não é alteração do outro lado —
    // senão a correção feita aqui depois perdia para a própria versão antiga dele (ou para nada, se voltou ao valor base).
    const daqui = !igual(atual, c.base, g) && c.base.enviados.some((e) => igual(atual, e, g));
    // App antigo (sem o campo no envio): não mexeu nele.
    const ausente = g.some((k) => CAMPOS_NOVOS.includes(k) && c[k] === undefined);
    const mudouCliente = !ausente && (daqui || !igual(c, c.base, g));
    const mudouNuvem = !daqui && !igual(atual, c.base, g);
    const fonte = mudouCliente && (!mudouNuvem || clienteMaisNovo) ? c : atual;
    for (const k of g) m[k] = fonte[k] ?? (NULOS.has(k) ? null : '');
  }
  if (!m.data_saida) m.saida_por = '';
  // Combinação impossível (ex.: entrada mudada para depois da baixa feita no outro): vale a versão mais nova inteira.
  if (m.data_saida && m.data_saida < m.data_entrada) return clienteMaisNovo ? { ...c } : null;
  if (GRUPOS_MESCLA.every((g) => igual(m, atual, g))) return null;
  return {
    ...m,
    alterado_por: clienteMaisNovo ? c.alterado_por : atual.alterado_por,
    // Sempre depois da versão atual, para os outros computadores aceitarem a mescla.
    alterado_em: clienteMaisNovo ? c.alterado_em : new Date(Date.parse(atual.alterado_em) + 1).toISOString(),
  };
}

function validarCorte(c, agora) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new ErroHttp(400, 'Produto inválido.', 'DADOS_INVALIDOS');
  if (typeof c.id !== 'string' || !REGEX_UUID.test(c.id)) throw new ErroHttp(400, 'Identificador do produto inválido.', 'DADOS_INVALIDOS');
  if (!isoValido(c.alterado_em)) throw new ErroHttp(400, 'Data de alteração inválida.', 'DADOS_INVALIDOS');
  // Relógio do computador adiantado não pode "ganhar" para sempre: limita ao agora do servidor.
  let alterado = new Date(c.alterado_em);
  if (alterado.getTime() > agora.getTime() + FUTURO_TOLERADO_MS) alterado = agora;
  const criado = isoValido(c.criado_em) && Date.parse(c.criado_em) <= agora.getTime() + FUTURO_TOLERADO_MS
    ? new Date(c.criado_em).toISOString() : alterado.toISOString();
  const excluido = c.excluido === 1 || c.excluido === true ? 1 : 0;
  const base = { id: c.id.toLowerCase(), alterado_em: alterado.toISOString(), criado_em: criado, excluido };
  if (excluido) return base; // lápide: o resto dos campos não importa

  const dataEntrada = c.data_entrada;
  if (!dataValida(dataEntrada)) throw new ErroHttp(400, 'Data de entrada inválida.', 'DADOS_INVALIDOS');
  const dataSaida = c.data_saida == null || c.data_saida === '' ? null : c.data_saida;
  if (dataSaida !== null && !dataValida(dataSaida)) throw new ErroHttp(400, 'Data de saída inválida.', 'DADOS_INVALIDOS');
  if (dataSaida !== null && dataSaida < dataEntrada) throw new ErroHttp(400, 'A data de saída não pode ser antes da entrada.', 'DADOS_INVALIDOS');
  return {
    ...base,
    // `rev` = versão da nuvem de onde veio a base. Maior que o rev atual do corte na nuvem = a nuvem voltou
    // para um backup e não conhece essa base: a mescla trataria o que ela perdeu como "mudado na nuvem".
    base: lerBase(c.base),
    rev_base: Number.isSafeInteger(c.rev) && c.rev > 0 ? c.rev : null,
    cliente: textoCorte(c.cliente, 'o cliente', 120, true),
    referencia: textoCorte(c.referencia, 'a referência', 60, true),
    total_pecas: inteiro(c.total_pecas, 'total de itens', 1, 10_000_000),
    valor_peca_centavos: inteiro(c.valor_peca_centavos ?? 0, 'valor por item', 0, 100_000_000),
    data_entrada: dataEntrada,
    data_saida: dataSaida,
    // Ausente (app antigo) = undefined: na gravação fica a validade que a nuvem já tem.
    data_validade: Object.hasOwn(c, 'data_validade') ? lerValidade(c.data_validade) : undefined,
    observacao: textoCorte(c.observacao, 'a observação', 500, false),
    // Nome do perfil (até 40) que lançou / deu baixa / alterou por último.
    entrada_por: textoCorte(c.entrada_por, 'entrada por', NOME_PERFIL_MAX, false),
    saida_por: dataSaida ? textoCorte(c.saida_por, 'saída por', NOME_PERFIL_MAX, false) : '',
    alterado_por: textoCorte(c.alterado_por, 'alterado por', NOME_PERFIL_MAX, false),
  };
}

function baixar(ctx, euAuth, query) {
  const desdeTxt = query.get('desde') ?? '0';
  if (!/^\d{1,15}$/.test(desdeTxt)) falha(400, 'Parâmetro "desde" inválido.', 'DADOS_INVALIDOS');
  const desde = Number(desdeTxt);
  const conta = ctx.db.prepare('SELECT rev_atual, rev_minimo FROM contas WHERE id = ?').get(euAuth.conta.id);
  // Se o app ficou tanto tempo sem sincronizar que perdeu lápides já apagadas, manda refazer tudo.
  // O mesmo se o app está À FRENTE da nuvem (ex.: banco restaurado de um backup): sem reset, ele ficaria
  // preso no rev antigo e nunca receberia as alterações gravadas com revs abaixo dele.
  const aFrente = desde > conta.rev_atual;
  // desde=0 (computador novo / cópia local nova) já baixa tudo o que existe: não precisa de reset — e assim
  // vem paginado. Com reset viria numa resposta só (MBs em conta grande) e estourava o tempo do app em rede lenta.
  const reset = (desde > 0 && desde < conta.rev_minimo) || aFrente;
  const aPartir = reset ? 0 : desde;
  // Reset vem completo numa resposta só (paginar aqui faria o próximo pedido cair em reset de novo).
  const limite = reset ? -1 : PAGINA_SYNC + 1;
  const cortes = ctx.db.prepare(`SELECT ${COLUNAS} FROM cortes WHERE conta_id = ? AND rev > ? ORDER BY rev LIMIT ?`)
    .all(euAuth.conta.id, aPartir, limite);
  const mais = !reset && cortes.length > PAGINA_SYNC;
  if (mais) cortes.length = PAGINA_SYNC;
  // Se há mais páginas, rev_atual = último rev entregue; o app pede de novo a partir dele.
  const revAtual = mais ? cortes[cortes.length - 1].rev : Math.max(conta.rev_atual, aPartir);
  // reenviar: a nuvem perdeu alterações que o app já tinha confirmado (voltou para um backup). O app sobe de novo
  // o que a nuvem não tem (ou tem mais antigo) em vez de apagar — num reset por retenção o que sumiu deve sumir.
  return { cortes, rev_atual: revAtual, reset, mais, ...(aFrente ? { reenviar: true } : {}) };
}

function enviar(ctx, euAuth, corpo) {
  const mudancas = corpo.mudancas;
  if (!Array.isArray(mudancas)) falha(400, 'Envie a lista "mudancas".', 'DADOS_INVALIDOS');
  if (mudancas.length > MAX_MUDANCAS) falha(400, `Máximo de ${MAX_MUDANCAS} mudanças por envio.`, 'DADOS_INVALIDOS');
  const db = ctx.db;
  const contaId = euAuth.conta.id;
  const agora = ctx.agora();
  const validas = [];
  const rejeitadas = [];
  for (const m of mudancas) {
    try {
      validas.push(validarCorte(m, agora));
    } catch (e) {
      if (!(e instanceof ErroHttp)) throw e;
      rejeitadas.push({ id: m && typeof m.id === 'string' ? m.id.slice(0, 64) : null, erro: e.message, codigo: e.codigo });
    }
  }

  const aplicadas = [];
  const revAtual = transacao(db, () => {
    const buscar = db.prepare(`SELECT ${COLUNAS} FROM cortes WHERE conta_id = ? AND id = ?`);
    // Maior rev já apagado pela retenção nesta conta (ver aplicarRetencao).
    const revMinimo = db.prepare('SELECT rev_minimo FROM contas WHERE id = ?').get(contaId).rev_minimo || 0;
    const proximoRev = db.prepare('UPDATE contas SET rev_atual = rev_atual + 1 WHERE id = ? RETURNING rev_atual');
    const gravarCompleto = db.prepare(`
      INSERT INTO cortes (conta_id, id, cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, data_saida,
                          data_validade, observacao, entrada_por, saida_por, alterado_por, criado_em, alterado_em, excluido, rev)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT (conta_id, id) DO UPDATE SET
        cliente = excluded.cliente, referencia = excluded.referencia, total_pecas = excluded.total_pecas,
        valor_peca_centavos = excluded.valor_peca_centavos, data_entrada = excluded.data_entrada,
        data_saida = excluded.data_saida, data_validade = excluded.data_validade, observacao = excluded.observacao,
        entrada_por = excluded.entrada_por,
        saida_por = excluded.saida_por, alterado_por = excluded.alterado_por, alterado_em = excluded.alterado_em,
        excluido = 0, rev = excluded.rev`);
    // Lápide: limpa os dados (não guardamos o que foi excluído), mantém só o necessário para sincronizar.
    const gravarLapide = db.prepare(`
      INSERT INTO cortes (conta_id, id, criado_em, alterado_em, excluido, rev) VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT (conta_id, id) DO UPDATE SET
        cliente = '', referencia = '', total_pecas = 0, valor_peca_centavos = 0, data_entrada = '', data_saida = NULL,
        data_validade = NULL, observacao = '', entrada_por = '', saida_por = '', alterado_por = '', alterado_em = excluded.alterado_em,
        excluido = 1, rev = excluded.rev`);

    for (const c of validas) {
      const atual = buscar.get(contaId, c.id);
      // Validade ausente no envio (app antigo): fica a que a nuvem tem.
      const validade = (x) => (x.data_validade !== undefined ? x.data_validade : (atual && !atual.excluido ? atual.data_validade ?? null : null));
      // Base que a nuvem não conhece (rev dela maior que o do corte aqui: banco voltou para um backup) = regra antiga.
      if (atual && !atual.excluido && !c.excluido && c.base && !(c.rev_base > atual.rev)) {
        const m = mesclar(atual, c);
        if (!m) { aplicadas.push({ id: c.id, rev: atual.rev, ignorada: true, atual }); continue; }
        const rev = proximoRev.get(contaId).rev_atual;
        gravarCompleto.run(contaId, c.id, m.cliente, m.referencia, m.total_pecas, m.valor_peca_centavos, m.data_entrada,
          m.data_saida, validade(m), m.observacao, m.entrada_por, m.saida_por, m.alterado_por, atual.criado_em, m.alterado_em, rev);
        aplicadas.push({ id: c.id, rev, mesclada: true, atual: buscar.get(contaId, c.id) });
        continue;
      }
      if (atual) {
        // Exclusão sempre vence e é definitiva; entre edições vence a mais nova ("última escrita vence").
        const perde = atual.excluido ? true : (!c.excluido && c.alterado_em <= atual.alterado_em);
        // Ignorada: devolve a versão que ficou valendo, para o app corrigir a cópia local.
        if (perde) { aplicadas.push({ id: c.id, rev: atual.rev, ignorada: true, atual }); continue; }
      } else if (!c.excluido && c.rev_base !== null && c.rev_base <= revMinimo) {
        // QA 26: o computador já tinha recebido este corte (rev dele) e ele não existe mais aqui, com rev na faixa já
        // apagada pela retenção: foi excluído há mais de 13 meses (a lápide já saiu) ou saiu há mais de 12. Gravado
        // de novo, uma alteração antiga de um computador que ficou muito tempo parado RESSUSCITAVA o excluído em todos
        // os computadores. Fica valendo a exclusão (o app apaga a cópia dele).
        aplicadas.push({ id: c.id, rev: revMinimo, ignorada: true, atual: { id: c.id, excluido: 1, criado_em: c.criado_em, alterado_em: c.alterado_em, rev: revMinimo } });
        continue;
      }
      const rev = proximoRev.get(contaId).rev_atual;
      if (c.excluido) {
        gravarLapide.run(contaId, c.id, c.criado_em, c.alterado_em, rev);
      } else {
        gravarCompleto.run(contaId, c.id, c.cliente, c.referencia, c.total_pecas, c.valor_peca_centavos, c.data_entrada,
          c.data_saida, validade(c), c.observacao, c.entrada_por, c.saida_por, c.alterado_por, c.criado_em, c.alterado_em, rev);
      }
      aplicadas.push({ id: c.id, rev });
    }
    return db.prepare('SELECT rev_atual FROM contas WHERE id = ?').get(contaId).rev_atual;
  });
  return { aplicadas, rejeitadas, rev_atual: revAtual };
}

/**
 * Retenção: apaga cortes que saíram há mais de 12 meses e lápides com mais de 13 meses.
 * Atualiza rev_minimo da conta (quem estiver abaixo disso recebe reset). Também marca
 * contas vencidas como 'atrasada' e limpa sessões expiradas.
 */
function aplicarRetencao(ctx) {
  const db = ctx.db;
  const agora = ctx.agora();
  const hoje = hojeBrasil(agora);
  const limiteSaida = somarMeses(hoje, -RETENCAO_MESES);
  const limiteLapide = new Date(somarMeses(hoje, -RETENCAO_LAPIDE_MESES) + 'T00:00:00-03:00').toISOString();
  const filtro = `((excluido = 0 AND data_saida IS NOT NULL AND data_saida < ?) OR (excluido = 1 AND alterado_em < ?))`;
  return transacao(db, () => {
    const porConta = db.prepare(`SELECT conta_id, MAX(rev) AS max_rev, COUNT(*) AS n FROM cortes WHERE ${filtro} GROUP BY conta_id`)
      .all(limiteSaida, limiteLapide);
    const subir = db.prepare('UPDATE contas SET rev_minimo = MAX(rev_minimo, ?) WHERE id = ?');
    let removidos = 0;
    for (const r of porConta) { subir.run(r.max_rev, r.conta_id); removidos += r.n; }
    if (removidos) db.prepare(`DELETE FROM cortes WHERE ${filtro}`).run(limiteSaida, limiteLapide);
    const atrasadas = db.prepare(`UPDATE contas SET status = 'atrasada' WHERE super_admin = 0 AND status = 'ativa' AND pago_ate IS NOT NULL AND pago_ate < ?`)
      .run(hoje).changes;
    db.prepare('DELETE FROM sessoes WHERE expira_em < ?').run(agora.getTime());
    db.prepare('DELETE FROM eventos_asaas WHERE recebido_em < ?').run(limiteLapide);
    return { removidos, atrasadas };
  });
}

module.exports = { MAX_MUDANCAS, RETENCAO_MESES, GRUPOS_MESCLA, validarCorte, mesclar, baixar, enviar, aplicarRetencao };
