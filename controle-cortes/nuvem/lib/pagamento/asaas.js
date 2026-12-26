'use strict';
// Cliente mínimo da API do Asaas (https://docs.asaas.com). Usa fetch nativo.
// Sem ASAAS_API_KEY funciona em "modo teste": gera Pix/boleto falsos, nada é cobrado.

const crypto = require('node:crypto');
const { ErroHttp } = require('../util');

const BASE_PADRAO = 'https://api-sandbox.asaas.com/v3';
const TIMEOUT_MS = 15_000;

function criarAsaas({ apiKey, baseUrl = BASE_PADRAO, fetch = globalThis.fetch } = {}) {
  const modoTeste = !apiKey;

  async function chamar(metodo, rota, corpo) {
    let resp;
    try {
      resp = await fetch(baseUrl.replace(/\/+$/, '') + rota, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'controle-cortes', access_token: apiKey },
        body: corpo ? JSON.stringify(corpo) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ErroHttp(502, 'Não foi possível falar com o sistema de pagamento. Tente de novo.', 'ERRO_PAGAMENTO');
    }
    let dados = await resp.json().catch(() => ({}));
    // JSON que não é objeto ("null", lista): sem isto, dados.errors / c.id lançavam TypeError (500 "Erro interno").
    if (!dados || typeof dados !== 'object' || Array.isArray(dados)) dados = {};
    if (!resp.ok) {
      const detalhe = Array.isArray(dados.errors) && dados.errors[0] && typeof dados.errors[0].description === 'string' ? dados.errors[0].description : '';
      throw new ErroHttp(502, `O sistema de pagamento recusou a cobrança.${detalhe ? ' ' + detalhe : ''}`, 'ERRO_PAGAMENTO');
    }
    return dados;
  }

  /**
   * Id do cliente/cobrança criado. Resposta 200 sem id (ex.: ASAAS_BASE_URL errado devolvendo uma página HTML)
   * gravava a cobrança com id vazio: o banco recusava e o app via 500 "Erro interno no servidor".
   */
  const idDe = (dados) => {
    if (typeof dados.id !== 'string' || !dados.id) {
      throw new ErroHttp(502, 'O sistema de pagamento respondeu de forma inesperada. Tente de novo em instantes.', 'ERRO_PAGAMENTO');
    }
    return dados.id;
  };

  /** Cria (ou reaproveita) o cliente no Asaas. Retorna o id do cliente. */
  async function garantirCliente({ clienteId, nome, cpfCnpj, contaId }) {
    if (modoTeste) return clienteId || 'cus_teste_' + contaId.slice(0, 8);
    if (clienteId) return clienteId;
    const c = await chamar('POST', '/customers', { name: nome, cpfCnpj, externalReference: contaId });
    return idDe(c);
  }

  /**
   * Cria a cobrança. Retorna {cobranca_id, forma, valor_centavos, vencimento, pix_copia_cola?,
   * pix_qrcode_base64?, boleto_url?, linha_digitavel?, modo_teste}.
   */
  async function criarCobranca({ clienteId, forma, valorCentavos, vencimento, contaId, descricao }) {
    if (modoTeste) return cobrancaFalsa({ forma, valorCentavos, vencimento });
    const pagamento = await chamar('POST', '/payments', {
      customer: clienteId,
      billingType: forma,
      value: valorCentavos / 100,
      dueDate: vencimento,
      description: descricao,
      externalReference: contaId,
    });
    idDe(pagamento);
    const r = {
      cobranca_id: pagamento.id, forma, valor_centavos: valorCentavos, vencimento,
      boleto_url: pagamento.bankSlipUrl || pagamento.invoiceUrl || null, modo_teste: false,
    };
    if (forma === 'PIX') {
      // QA 29: a cobrança já existe no Asaas. Sem o código Pix, o erro leva a cobrança junto (`cobrancaSemPix`): quem
      // chamou a guarda, e o próximo clique em "Gerar" reaproveita ESTA cobrança e só busca o código de novo (antes ela
      // ficava perdida no Asaas e cada nova tentativa criava outra).
      try {
        Object.assign(r, await buscarPix(pagamento.id));
      } catch (e) {
        e.cobrancaSemPix = r;
        throw e;
      }
    } else {
      const linha = await chamar('GET', `/payments/${encodeURIComponent(pagamento.id)}/identificationField`).catch(() => ({}));
      r.linha_digitavel = linha.identificationField || null;
    }
    return r;
  }

  /** Código Pix (copia e cola + imagem do QR) de uma cobrança que já existe. Sem o código: erro (ERRO_PAGAMENTO). */
  async function buscarPix(cobrancaId) {
    const pix = await chamar('GET', `/payments/${encodeURIComponent(cobrancaId)}/pixQrCode`);
    if (typeof pix.payload !== 'string' || !pix.payload) {
      throw new ErroHttp(502, 'O sistema de pagamento não enviou o código Pix. Tente de novo em instantes.', 'ERRO_PAGAMENTO');
    }
    return { pix_copia_cola: pix.payload, pix_qrcode_base64: typeof pix.encodedImage === 'string' && pix.encodedImage ? pix.encodedImage : null };
  }

  // Onde os clientes/cobranças existem (QA 24): modo teste, Sandbox ou conta real são mundos separados. Um cliente ou
  // cobrança criado num deles não existe no outro — ao trocar a chave (teste → Sandbox → produção) não dá para reaproveitar.
  const ambiente = modoTeste ? 'teste' : String(baseUrl).trim().replace(/\/+$/, '').toLowerCase();

  return { modoTeste, ambiente, garantirCliente, criarCobranca, buscarPix };
}

function cobrancaFalsa({ forma, valorCentavos, vencimento }) {
  const id = 'pay_teste_' + crypto.randomBytes(6).toString('hex');
  const r = { cobranca_id: id, forma, valor_centavos: valorCentavos, vencimento, modo_teste: true };
  if (forma === 'PIX') {
    r.pix_copia_cola = `00020126580014BR.GOV.BCB.PIX0136MODO-TESTE-${id}5204000053039865406${(valorCentavos / 100).toFixed(2)}5802BR5925CONTROLE DE CORTES TESTE6009SAO PAULO62070503***6304ABCD`;
    r.pix_qrcode_base64 = null;
  } else {
    r.boleto_url = null;
    r.linha_digitavel = '00190.00009 01234.567891 23456.789012 1 ' + '0000' + String(valorCentavos).padStart(10, '0');
  }
  return r;
}

module.exports = { criarAsaas, BASE_PADRAO };
