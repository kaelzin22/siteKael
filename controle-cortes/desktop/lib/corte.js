'use strict';
// Regras do corte compartilhadas pelo banco local e pelo backup (mesmos limites da nuvem).

const crypto = require('node:crypto');
const { ErroApp } = require('./api');

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RETENCAO_MESES = 12;

/** Texto para busca: sem acento, minúsculo, espaços simples. */
const normalizar = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Mês/dia fora do intervalo ("2026-13-01", "2026-12-32") é "Invalid Date": toISOString() lançaria RangeError (erro
// interno / "Erro inesperado") em vez de recusar o campo.
const dataValida = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** 'YYYY-MM-DD' de hoje no fuso do computador. */
function hojeLocal(agora = new Date()) {
  const d = new Date(agora.getTime() - agora.getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 10);
}

const formatoBrasil = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
/** 'YYYY-MM-DD' de hoje em Brasília (mesmo critério da nuvem para vencimento). */
const hojeBrasil = (agora = new Date()) => formatoBrasil.format(agora);
/** Dias de `de` até `ate` ('YYYY-MM-DD'); negativo se já passou. */
const diasEntre = (de, ate) => Math.round((Date.parse(ate + 'T00:00:00Z') - Date.parse(de + 'T00:00:00Z')) / 86400_000);

function somarMeses(data, meses) {
  const [a, m, d] = data.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimoDia));
  return alvo.toISOString().slice(0, 10);
}

const erro = (msg) => new ErroApp(msg, 'DADOS_INVALIDOS');

function texto(v, campo, max, obrigatorio) {
  if (v == null) v = '';
  if (typeof v !== 'string') throw erro(`Campo "${campo}" inválido.`);
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/ +/g, ' ').trim();
  // Só caracteres invisíveis (espaço de largura zero etc.) também conta como vazio.
  if (obrigatorio && !t.replace(/[\p{Cf}\p{Z}\s]/gu, '')) throw erro(`Informe ${campo}.`);
  if (t.length > max) throw erro(`Campo "${campo}" muito longo (máximo ${max} caracteres).`);
  return t;
}

function inteiro(v, campo, min, max) {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
  if (!Number.isSafeInteger(n) || n < min || n > max) throw erro(`Campo "${campo}" inválido.`);
  return n;
}

// Validade do produto (opcional; mercado): data real entre 2000 e 2100. Pode ser antes da entrada ou já vencida
// (dá para registrar produto que já venceu) e NÃO segue a regra dos 12 meses da entrada. Vazio = sem validade (null).
const VALIDADE_MIN = '2000-01-01';
const VALIDADE_MAX = '2100-12-31';
function validade(v) {
  if (v == null || v === '') return null;
  if (!dataValida(v) || v < VALIDADE_MIN || v > VALIDADE_MAX) throw erro('Data de validade inválida.');
  return v;
}

/** Valida os campos editáveis de um corte (criar/editar/backup). */
function validarCampos(c) {
  const dataEntrada = c.data_entrada;
  if (!dataValida(dataEntrada)) throw erro('Data de entrada inválida.');
  const dataSaida = c.data_saida == null || c.data_saida === '' ? null : c.data_saida;
  if (dataSaida !== null && !dataValida(dataSaida)) throw erro('Data de saída inválida.');
  if (dataSaida !== null && dataSaida < dataEntrada) throw erro('A data de saída não pode ser antes da entrada.');
  return {
    cliente: texto(c.cliente, 'o cliente', 120, true),
    referencia: texto(c.referencia, 'a referência', 60, true),
    total_pecas: inteiro(c.total_pecas, 'total de itens', 1, 10_000_000),
    valor_peca_centavos: inteiro(c.valor_peca_centavos ?? 0, 'valor por item', 0, 100_000_000),
    data_entrada: dataEntrada,
    data_saida: dataSaida,
    data_validade: validade(c.data_validade),
    observacao: texto(c.observacao, 'a observação', 500, false),
  };
}

const novoId = () => crypto.randomUUID();

/** Cópia "pública" do corte para a tela, com o valor total calculado. */
// `base` (versão da nuvem antes da alteração local, para a mescla) é interno: não vai para a tela nem para o backup.
const paraTela = ({ base, ...c }) => ({ ...c, valor_total_centavos: c.total_pecas * c.valor_peca_centavos });

module.exports = { REGEX_UUID, RETENCAO_MESES, VALIDADE_MIN, VALIDADE_MAX, normalizar, dataValida, hojeLocal, hojeBrasil, diasEntre, somarMeses, texto, validarCampos, novoId, paraTela };
