'use strict';
// Cliente HTTP da nuvem (roda no processo main). Falha de rede/timeout => codigo SEM_INTERNET.

/**
 * Erro com código para a tela. `dados`: campos extras da resposta de erro da nuvem (ex.: tentativas_restantes,
 * travado_ate, email_mascarado) — só JSON simples; chega à tela como `erro.dados`.
 */
class ErroApp extends Error {
  constructor(mensagem, codigo, status, dados) {
    super(mensagem);
    this.codigo = codigo || 'ERRO';
    if (status) this.status = status;
    if (dados && typeof dados === 'object' && Object.keys(dados).length) this.dados = dados;
  }
}

const MSG_CERTIFICADO = 'Não foi possível fazer uma conexão segura com a nuvem do BN ESTOQUE (certificado de segurança '
  + 'recusado). Confira se a data e a hora deste computador estão certas. Se estiver na rede de uma empresa, hotel ou '
  + 'wi-fi público, tente outra rede. Nada foi enviado.';
// Códigos do Node/OpenSSL para certificado inválido ou conexão TLS recusada (vêm em erro.cause, às vezes mais fundo).
// (QA 23: também os da lista de revogação — CRL — e INVALID_CA / PATH_LENGTH_EXCEEDED / INVALID_PURPOSE, que antes
// apareciam como "Sem internet".)
const REGEX_CERTIFICADO = /CERT|SELF_SIGNED|ISSUER|LEAF_SIGNATURE|ALTNAME|HOSTNAME_MISMATCH|CRL|INVALID_CA|PATH_LENGTH_EXCEEDED|INVALID_PURPOSE|^ERR_TLS_|^ERR_SSL_/;
function erroDeCertificado(e) {
  for (let x = e, i = 0; x && i < 5; x = x.cause, i++) {
    if (typeof x.code === 'string' && REGEX_CERTIFICADO.test(x.code)) return true;
  }
  return false;
}

/** `recusar`: mensagem de erro — a nuvem não é usada (ex.: endereço sem HTTPS no app instalado; ver config.js). */
/**
 * `timeoutSyncMs`: a sincronização baixa/sobe muito mais que as outras rotas — o reset (nuvem restaurada de um
 * backup, computador muito tempo parado) vem numa resposta só (~19 MB numa conta com 50 mil cortes) e o envio sobe
 * até 512 KB. Com os 8 s das outras rotas, em internet comum isso estourava sempre e a sincronização nunca voltava.
 */
function criarApi({ baseUrl, fetch = globalThis.fetch, timeoutMs = 8000, timeoutSyncMs = 120_000, recusar = null }) {
  const base = String(baseUrl).replace(/\/+$/, '');

  /** chamar('POST', '/v1/entrar', {corpo, token}) -> dados JSON. Lança ErroApp. */
  async function chamar(metodo, rota, { corpo, token } = {}) {
    // Nada sai do computador (nem a senha) por um endereço inseguro.
    if (recusar) throw new ErroApp(recusar, 'NUVEM_INSEGURA');
    let resp;
    try {
      resp = await fetch(base + rota, {
        method: metodo,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
        signal: AbortSignal.timeout(rota.startsWith('/v1/sync') ? Math.max(timeoutMs, timeoutSyncMs) : timeoutMs),
      });
    } catch (e) {
      // Certificado recusado (QA 22): relógio do computador errado, wi-fi de hotel/empresa no meio, alguém se passando
      // pela nuvem. Nada foi enviado. Antes aparecia "Sem internet" — com a internet funcionando no navegador.
      if (erroDeCertificado(e)) throw new ErroApp(MSG_CERTIFICADO, 'NUVEM_INSEGURA');
      throw new ErroApp('Sem conexão com a internet (ou o servidor não respondeu).', 'SEM_INTERNET');
    }
    let dados;
    try {
      dados = await resp.json();
    } catch {
      // Proxy/portal de wi-fi respondendo HTML, servidor fora do ar etc.
      throw new ErroApp('O servidor respondeu de forma inesperada. Tente de novo em instantes.', resp.status >= 500 ? 'SEM_INTERNET' : 'RESPOSTA_INVALIDA', resp.status);
    }
    // A nuvem sempre responde objeto ou lista: "null", número ou texto (proxy, nuvem com defeito) virava TypeError
    // ("Erro inesperado") em quem lê a resposta.
    if (resp.ok && (dados === null || typeof dados !== 'object')) {
      throw new ErroApp('O servidor respondeu de forma inesperada. Tente de novo em instantes.', 'RESPOSTA_INVALIDA', resp.status);
    }
    if (!resp.ok) {
      const servidorFora = resp.status === 502 || resp.status === 503 || resp.status === 504;
      const { erro, codigo, ...resto } = dados && typeof dados === 'object' && !Array.isArray(dados) ? dados : {};
      throw new ErroApp(
        (typeof erro === 'string' && erro) || 'Erro ao falar com o servidor.',
        servidorFora && !codigo ? 'SEM_INTERNET' : (typeof codigo === 'string' && codigo) || 'ERRO',
        resp.status,
        codigo ? resto : undefined,
      );
    }
    return dados;
  }

  return { chamar, baseUrl: base };
}

module.exports = { criarApi, ErroApp, erroDeCertificado, MSG_CERTIFICADO };
