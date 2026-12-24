'use strict';
// Sincronização de cortes (GET/POST /v1/sync) e retenção (limpeza de cortes antigos).
// Tudo filtrado por conta_id: uma conta nunca vê cortes de outra.

const { transacao } = require('./db');
const { falha, ErroHttp, dataValida, isoValido, hojeBrasil, somarMeses, REGEX_UUID } = require('./util');

const MAX_MUDANCAS = 500;
const PAGINA_SYNC = 2000;
const RETENCAO_MESES = 12;
const RETENCAO_LAPIDE_MESES = 13;
const FUTURO_TOLERADO_MS = 5 * 60 * 1000;
const NOME_PERFIL_MAX = 40;

const COLUNAS = `id, cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, data_saida, observacao,
  entrada_por, saida_por, alterado_por, criado_em, alterado_em, excluido, rev`;

const textoCorte = (v, campo, max, obrigatorio) => {
  if (v == null) v = '';
  if (typeof v !== 'string') throw new ErroHttp(400, `Campo "${campo}" inválido.`, 'DADOS_INVALIDOS');
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/ +/g, ' ').trim();
  if (obrigatorio && !t) throw new ErroHttp(400, `Informe ${campo}.`, 'DADOS_INVALIDOS');
  if (t.length > max) throw new ErroHttp(400, `Campo "${campo}" muito longo (máximo ${max}).`, 'DADOS_INVALIDOS');
  return t;
};
const inteiro = (v, campo, min, max) => {
  if (!Number.isSafeInteger(v) || v < min || v > max) throw new ErroHttp(400, `Campo "${campo}" inválido.`, 'DADOS_INVALIDOS');
  return v;
};

/** Normaliza e valida um corte vindo do app (cliente não confiável). */
function validarCorte(c, agora) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new ErroHttp(400, 'Corte inválido.', 'DADOS_INVALIDOS');
  if (typeof c.id !== 'string' || !REGEX_UUID.test(c.id)) throw new ErroHttp(400, 'Identificador do corte inválido.', 'DADOS_INVALIDOS');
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
    cliente: textoCorte(c.cliente, 'o cliente', 120, true),
    referencia: textoCorte(c.referencia, 'a referência', 60, true),
    total_pecas: inteiro(c.total_pecas, 'total de peças', 1, 10_000_000),
    valor_peca_centavos: inteiro(c.valor_peca_centavos ?? 0, 'valor por peça', 0, 100_000_000),
    data_entrada: dataEntrada,
    data_saida: dataSaida,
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
  const reset = desde < conta.rev_minimo || desde > conta.rev_atual;
  const aPartir = reset ? 0 : desde;
  // Reset vem completo numa resposta só (paginar aqui faria o próximo pedido cair em reset de novo).
  const limite = reset ? -1 : PAGINA_SYNC + 1;
  const cortes = ctx.db.prepare(`SELECT ${COLUNAS} FROM cortes WHERE conta_id = ? AND rev > ? ORDER BY rev LIMIT ?`)
    .all(euAuth.conta.id, aPartir, limite);
  const mais = !reset && cortes.length > PAGINA_SYNC;
  if (mais) cortes.length = PAGINA_SYNC;
  // Se há mais páginas, rev_atual = último rev entregue; o app pede de novo a partir dele.
  const revAtual = mais ? cortes[cortes.length - 1].rev : Math.max(conta.rev_atual, aPartir);
  return { cortes, rev_atual: revAtual, reset, mais };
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
    const proximoRev = db.prepare('UPDATE contas SET rev_atual = rev_atual + 1 WHERE id = ? RETURNING rev_atual');
    const gravarCompleto = db.prepare(`
      INSERT INTO cortes (conta_id, id, cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, data_saida,
                          observacao, entrada_por, saida_por, alterado_por, criado_em, alterado_em, excluido, rev)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT (conta_id, id) DO UPDATE SET
        cliente = excluded.cliente, referencia = excluded.referencia, total_pecas = excluded.total_pecas,
        valor_peca_centavos = excluded.valor_peca_centavos, data_entrada = excluded.data_entrada,
        data_saida = excluded.data_saida, observacao = excluded.observacao, entrada_por = excluded.entrada_por,
        saida_por = excluded.saida_por, alterado_por = excluded.alterado_por, alterado_em = excluded.alterado_em,
        excluido = 0, rev = excluded.rev`);
    // Lápide: limpa os dados (não guardamos o que foi excluído), mantém só o necessário para sincronizar.
    const gravarLapide = db.prepare(`
      INSERT INTO cortes (conta_id, id, criado_em, alterado_em, excluido, rev) VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT (conta_id, id) DO UPDATE SET
        cliente = '', referencia = '', total_pecas = 0, valor_peca_centavos = 0, data_entrada = '', data_saida = NULL,
        observacao = '', entrada_por = '', saida_por = '', alterado_por = '', alterado_em = excluded.alterado_em,
        excluido = 1, rev = excluded.rev`);

    for (const c of validas) {
      const atual = buscar.get(contaId, c.id);
      if (atual) {
        // Exclusão sempre vence e é definitiva; entre edições vence a mais nova ("última escrita vence").
        const perde = atual.excluido ? true : (!c.excluido && c.alterado_em <= atual.alterado_em);
        // Ignorada: devolve a versão que ficou valendo, para o app corrigir a cópia local.
        if (perde) { aplicadas.push({ id: c.id, rev: atual.rev, ignorada: true, atual }); continue; }
      }
      const rev = proximoRev.get(contaId).rev_atual;
      if (c.excluido) {
        gravarLapide.run(contaId, c.id, c.criado_em, c.alterado_em, rev);
      } else {
        gravarCompleto.run(contaId, c.id, c.cliente, c.referencia, c.total_pecas, c.valor_peca_centavos, c.data_entrada,
          c.data_saida, c.observacao, c.entrada_por, c.saida_por, c.alterado_por, c.criado_em, c.alterado_em, rev);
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

module.exports = { MAX_MUDANCAS, RETENCAO_MESES, validarCorte, baixar, enviar, aplicarRetencao };
