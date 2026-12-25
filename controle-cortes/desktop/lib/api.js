'use strict';
// Cliente HTTP da nuvem (roda no processo main). Falha de rede/timeout => codigo SEM_INTERNET.

class ErroApp extends Error {
  constructor(mensagem, codigo, status) {
    super(mensagem);
    this.codigo = codigo || 'ERRO';
    if (status) this.status = status;
  }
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
    } catch {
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
      throw new ErroApp(
        (dados && dados.erro) || 'Erro ao falar com o servidor.',
        servidorFora && !(dados && dados.codigo) ? 'SEM_INTERNET' : (dados && dados.codigo) || 'ERRO',
        resp.status,
      );
    }
    return dados;
  }

  return { chamar, baseUrl: base };
}

module.exports = { criarApi, ErroApp };
