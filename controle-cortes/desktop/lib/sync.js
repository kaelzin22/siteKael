'use strict';
// Sincronização com a nuvem: sobe a fila local ("outbox") e baixa o que mudou desde o último rev.
// Roda a cada 30s e logo depois de cada alteração. Não depende do Electron.

const LOTE_ENVIO = 500;
// A nuvem recusa corpos acima de 1 MB (CORPO_GRANDE). 500 cortes com textos longos (acentos, €...)
// passam disso; sem este limite a fila travava para sempre.
const LIMITE_BYTES_ENVIO = 512 * 1024;
// Em internet lenta o envio que falha vai diminuindo até este tamanho (ver enviarPendentes).
const MINIMO_BYTES_ENVIO = 16 * 1024;
const ESPERA_APOS_ALTERACAO_MS = 400;

/**
 * @param {object} op
 * @param {(metodo, rota, corpo?) => Promise<object>} op.chamar   chamada autenticada à nuvem
 * @param {import('./store').ContaLocal} op.conta   dados locais da conta aberta
 * @param {(estado) => void} op.aoMudar        recebe o estado público a cada mudança
 * @param {() => Promise<void>} [op.antesDeSincronizar]  ex.: conferir se o pagamento foi aprovado
 * @param {(erro) => Promise<void>} [op.aoAssinaturaInativa]
 */
/**
 * @param {() => Date} [op.agoraRetencao]  "hoje" da retenção local (o núcleo não deixa passar muito do horário da nuvem)
 */
function criarSincronizador({ chamar, conta, aoMudar = () => {}, antesDeSincronizar, aoAssinaturaInativa, intervaloMs = 30_000, relogio = () => new Date(), agoraRetencao = relogio }) {
  const estado = { online: null, sincronizando: false, ultimaSync: conta.dados.ultimaSync || null, erro: null, recebidos: 0 };
  let emAndamento = null;
  let timerIntervalo = null;
  let timerAgendado = null;
  let parado = true;
  // Conta fechada (parar): a rodada em andamento não segue para o próximo pedido — senão uma
  // sincronização chegaria à nuvem DEPOIS do "parei de usar" (DELETE /v1/uso) e ocuparia a vaga de novo.
  let encerrado = false;
  const PARADO = Symbol('parado');
  let bytesPorEnvio = LIMITE_BYTES_ENVIO;
  const seguir = () => { if (encerrado) throw PARADO; };

  const publico = () => ({
    online: estado.online === true,
    pendentes: conta.dados.outbox.length,
    ultimaSync: estado.ultimaSync,
    sincronizando: estado.sincronizando,
    erro: estado.erro,
    recebidos: estado.recebidos,
  });
  // Falha aqui (gravar a trava de uso, avisar a tela) não pode derrubar a sincronização — mas fica no log:
  // engolida em silêncio, um erro de programação nunca seria visto.
  const avisar = () => { try { aoMudar(publico()); } catch (e) { console.error('Falha ao avisar a tela:', e && e.syscall ? e.code : e); } };

  async function enviarPendentes() {
    let voltas = 0;
    while (conta.dados.outbox.length && voltas++ < 1000) {
      let lote = conta.pendentes(LOTE_ENVIO);
      while (lote.length > 1 && Buffer.byteLength(JSON.stringify({ mudancas: lote })) > bytesPorEnvio) {
        lote = lote.slice(0, Math.ceil(lote.length / 2));
      }
      if (!lote.length) { conta.dados.outbox = conta.dados.outbox.filter((id) => conta.dados.cortes[id]); continue; } // ids sem corte (arquivo editado à mão): tira só eles
      seguir();
      const antes = conta.dados.outbox.length;
      // A nuvem pode gravar e a resposta nunca ser lida: internet caiu (erro abaixo) OU o programa foi fechado/morreu
      // com o envio no ar (QA 26: queda de energia, fechar com internet lenta). Por isso a versão enviada é guardada
      // ANTES de enviar (ver envioIncerto) — guardada só no erro, depois do programa morto a correção feita aqui
      // (ex.: voltar ao valor anterior) perdia para a própria versão antiga deste computador. Some quando confirmar.
      conta.envioIncerto(lote);
      let resp;
      try {
        resp = await chamar('POST', '/v1/sync', { mudancas: lote });
      } catch (e) {
        // A nuvem espera o envio inteiro por 30–60 s no máximo: em internet lenta (~100 kbps de subida) um lote de
        // 512 KB nunca chegava e a fila ficava parada para sempre (tentando o mesmo lote). A próxima vai com a metade.
        // (Volta ao tamanho normal quando a fila esvazia.)
        bytesPorEnvio = Math.max(MINIMO_BYTES_ENVIO, Math.floor(bytesPorEnvio / 2));
        throw e;
      }
      conta.confirmarEnvio(resp, lote);
      if (conta.dados.outbox.length >= antes) break; // nada saiu da fila (mudou de novo enquanto subia)
    }
    if (!conta.dados.outbox.length) bytesPorEnvio = LIMITE_BYTES_ENVIO;
  }

  async function baixarNovidades() {
    let recebidos = 0;
    for (let pagina = 0; pagina < 1000; pagina++) {
      seguir();
      const resp = await chamar('GET', `/v1/sync?desde=${Number(conta.dados.ultimo_rev) || 0}`);
      recebidos += conta.aplicarDoServidor(Array.isArray(resp.cortes) ? resp.cortes : [], { reset: !!resp.reset, reenviar: !!resp.reenviar });
      if (Number.isSafeInteger(resp.rev_atual)) conta.dados.ultimo_rev = resp.rev_atual;
      // Última página: gravada logo em seguida pelo fim da rodada (gravar duas vezes reescrevia o dados.json
      // inteiro — ~20 MB numa conta grande — a cada 30 s, mesmo sem nada novo).
      if (!resp.mais) break;
      conta.salvar();
    }
    return recebidos;
  }

  async function ciclo() {
    estado.sincronizando = true;
    estado.recebidos = 0; // o aviso 'sincronizando' não repete a contagem da rodada anterior
    avisar();
    try {
      seguir();
      if (antesDeSincronizar) await antesDeSincronizar();
      await enviarPendentes();
      estado.recebidos = await baixarNovidades();
      // Cortes que somem pela retenção também contam: a tela e o backup automático precisam se atualizar.
      estado.recebidos += conta.aplicarRetencao(agoraRetencao());
      estado.online = true;
      estado.erro = null;
      estado.ultimaSync = relogio().toISOString();
      conta.dados.ultimaSync = estado.ultimaSync;
      conta.salvar();
    } catch (e) {
      estado.recebidos = 0;
      if (e !== PARADO) { // PARADO: conta fechada no meio da rodada (não é erro)
        // Sem .codigo = erro de disco (e.code) ou de programação (TypeError...): vira 'ERRO' na tela, e vai para o log.
        if (!e || !e.codigo) console.error('Falha na sincronização:', e && e.syscall ? e.code : e);
        estado.erro = e && e.codigo ? e.codigo : 'ERRO';
        // Certificado recusado / endereço inseguro (NUVEM_INSEGURA): a nuvem não foi alcançada — conta como sem conexão.
        estado.online = estado.erro !== 'SEM_INTERNET' && estado.erro !== 'NUVEM_INSEGURA';
        if (estado.erro === 'ASSINATURA_INATIVA' && aoAssinaturaInativa) {
          try { await aoAssinaturaInativa(e); } catch { /* sem internet de novo, tenta no próximo ciclo */ }
        }
      }
    } finally {
      estado.sincronizando = false;
      avisar();
    }
    return publico();
  }

  /** Sincroniza agora (se já está sincronizando, espera a rodada atual e roda mais uma). */
  function agora() {
    if (emAndamento) return emAndamento.then(() => (emAndamento ||= ciclo().finally(() => { emAndamento = null; })));
    emAndamento = ciclo().finally(() => { emAndamento = null; });
    return emAndamento;
  }

  return {
    estado: publico,
    agora,
    avisar,
    /** Chamado após cada alteração local: avisa a tela e sincroniza logo em seguida. */
    agendar() {
      avisar();
      if (parado) return;
      if (timerAgendado) clearTimeout(timerAgendado);
      timerAgendado = setTimeout(() => { timerAgendado = null; agora(); }, ESPERA_APOS_ALTERACAO_MS);
      timerAgendado.unref?.();
    },
    iniciar() {
      parado = false;
      encerrado = false;
      if (!timerIntervalo) {
        timerIntervalo = setInterval(() => { agora(); }, intervaloMs);
        timerIntervalo.unref?.();
      }
      return agora();
    },
    /** Para e devolve a rodada em andamento (que não faz mais nenhum pedido novo). */
    parar() {
      parado = true;
      encerrado = true;
      clearInterval(timerIntervalo); timerIntervalo = null;
      clearTimeout(timerAgendado); timerAgendado = null;
      return emAndamento || Promise.resolve();
    },
  };
}

module.exports = { criarSincronizador };
