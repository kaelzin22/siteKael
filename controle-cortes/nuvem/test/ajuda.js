'use strict';
// Ajuda para os testes: sobe uma nuvem numa pasta temporária, porta livre, com relógio controlável.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNuvem } = require('../lib/app');

/**
 * Sobe uma nuvem de teste. E-mails: caixa em memória (`n.caixa`, `n.emails()`), a não ser que `opcoes.email` seja
 * passado (null = o modo real do ambiente, ex.: arquivo).
 *
 * Compatibilidade dos testes antigos (antes da QA 17): `n.chamar('POST', '/v1/registrar')` sem e-mail completa o
 * cadastro sozinho (põe um e-mail, lê o código da caixa e confirma) e `n.chamar('POST', '/v1/entrar')` num computador
 * novo clica sozinho em "Permitir" no e-mail e espera a aprovação — a resposta é a Sessão, como antes. Para ver as
 * etapas de verdade, passe `{ cru: true }`.
 */
async function subirNuvem(opcoes = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-nuvem-'));
  const relogio = { deslocamentoMs: 0 };
  const caixa = [];
  const falhasEmail = { proximas: 0 };
  const emailMemoria = {
    async enviar(m) {
      if (falhasEmail.proximas > 0) { falhasEmail.proximas--; throw new Error('falha simulada'); }
      caixa.push({ ...m, em: new Date().toISOString() });
    },
  };
  const logOriginal = console.log, avisoOriginal = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({
      dataDir,
      adminUsuario: 'admin.teste', adminSenha: 'senha-admin', adminPadrao: false, adminEmail: 'admin@teste.local', urlPublica: 'https://nuvem.teste',
      email: emailMemoria,
      asaasWebhookToken: 'token-webhook-teste',
      limiteEntrar: 1000, limiteEntrarErrosIp: 1000, limiteRegistrar: 1000, limiteRenovar: 1000, limiteEntrarUsuario: 1000, limitePagamento: 1000, limiteSenhaAdmin: 1000, limiteSenhaConta: 1000,
      limiteCodigoIp: 1000, limiteEsqueciIp: 1000, limiteEsqueciUsuario: 1000, limiteEmailDestino: 1000, limiteEmailConta: 1000,
      limiteAprovacaoConta: 1000, limiteAprovacaoAparelho: 1000, limitePedidoIp: 10000, limiteLinkIp: 10000, limitePinIp: 1000,
      agora: () => new Date(Date.now() + relogio.deslocamentoMs),
      ...opcoes,
    });
  } finally { console.log = logOriginal; console.warn = avisoOriginal; }
  const porta = await nuvem.escutar(0);
  const base = `http://127.0.0.1:${porta}`;

  async function chamarCru(metodo, rota, { corpo, token, headers = {}, bruto } = {}) {
    const resp = await fetch(base + rota, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
      body: bruto !== undefined ? bruto : corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    return { status: resp.status, dados: await resp.json() };
  }

  // ---------- e-mails ----------
  const emails = (para) => caixa.filter((m) => !para || m.para.toLowerCase() === para.toLowerCase());
  const ultimoEmail = (filtro) => [...caixa].reverse().find(filtro);
  /** Código de 6 números do último e-mail para `para` (ou que passa no filtro). */
  function ultimoCodigo(para) {
    const m = ultimoEmail((x) => (typeof para === 'function' ? para(x) : x.para.toLowerCase() === String(para).toLowerCase()) && /Código: \d{6}/.test(x.texto));
    if (!m) throw new Error('nenhum código para ' + para);
    return /Código: (\d{6})/.exec(m.texto)[1];
  }
  /** Token do último link de aprovação de computador da conta `usuario` (ou de troca do principal). */
  function ultimoLink(usuario, tipo = 'aparelho') {
    const assunto = (tipo === 'aparelho' ? 'Um computador novo quer entrar na conta ' : 'Trocar o computador principal da conta ') + usuario;
    const m = ultimoEmail((x) => x.assunto.toLowerCase() === assunto.toLowerCase());
    if (!m) throw new Error('nenhum link para ' + usuario);
    return /\/link\/([A-Za-z0-9_-]{43})/.exec(m.texto)[1];
  }
  /** Token do e-mail de aprovação mais novo que aponta para o pedido `pedidoId` (pelo hash guardado na nuvem). */
  function linkDoPedido(usuario, pedidoId) {
    const assunto = ('Um computador novo quer entrar na conta ' + usuario).toLowerCase();
    const sha = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');
    for (const m of [...caixa].reverse()) {
      if (m.assunto.toLowerCase() !== assunto) continue;
      const tok = /\/link\/([A-Za-z0-9_-]{43})/.exec(m.texto);
      if (!tok) continue;
      const l = nuvem.ctx.db.prepare('SELECT ref_id FROM links_email WHERE token_hash = ?').get(sha(tok[1]));
      if (l && l.ref_id === pedidoId) return tok[1];
    }
    return null;
  }
  /** Clica no botão da página do link (POST, como o navegador). */
  async function postLink(token, acao) {
    const r = await fetch(`${base}/link/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'acao=' + encodeURIComponent(acao) });
    return { status: r.status, html: await r.text() };
  }
  async function getLink(token, acao) {
    const r = await fetch(`${base}/link/${token}${acao ? '?acao=' + acao : ''}`);
    return { status: r.status, html: await r.text(), headers: r.headers };
  }
  /** Aprova pelo e-mail ("Permitir") o pedido devolvido por /v1/entrar e termina o login (consulta o pedido). */
  async function aprovarPedido(usuario, aguardando, deviceId) {
    // O link DESTE pedido (logins simultâneos em computadores novos: o último e-mail pode ser o do outro computador).
    const doPedido = linkDoPedido(usuario, aguardando.pedido_id);
    const clique = await postLink(doPedido || ultimoLink(usuario), 'permitir');
    if (clique.status !== 200) return { status: clique.status, dados: { codigo: 'APROVACAO_FALHOU', html: clique.html } };
    return chamarCru('POST', '/v1/aparelhos/pedido', { corpo: { pedido_id: aguardando.pedido_id, pedido_segredo: aguardando.pedido_segredo, device_id: deviceId } })
      .then((r) => (r.status === 200 && r.dados.situacao === 'aprovado' ? { status: 200, dados: r.dados.sessao } : r));
  }

  const emailsPorUsuario = new Map();
  async function chamar(metodo, rota, op = {}) {
    if (op.cru || metodo !== 'POST') return chamarCru(metodo, rota, op);
    if (rota === '/v1/registrar' && op.corpo && op.corpo.email === undefined && typeof op.corpo.usuario === 'string') {
      const email = `${op.corpo.usuario.toLowerCase()}@empresa.teste`;
      const r = await chamarCru(metodo, rota, { ...op, corpo: { ...op.corpo, email } });
      if (r.status !== 200 || !r.dados.cadastro_id) return r;
      emailsPorUsuario.set(op.corpo.usuario.toLowerCase(), email);
      return chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r.dados.cadastro_id, codigo: ultimoCodigo(email), device_id: op.corpo.device_id } });
    }
    if (rota === '/v1/entrar' && op.corpo) {
      const r = await chamarCru(metodo, rota, op);
      if (r.status === 403 && r.dados.codigo === 'APARELHO_AGUARDANDO') return aprovarPedido(String(op.corpo.usuario).trim(), r.dados, op.corpo.device_id);
      return r;
    }
    return chamarCru(metodo, rota, op);
  }

  const novoDevice = () => crypto.randomUUID();
  let contador = 0;
  /** Registra uma conta nova (com o código do e-mail) e devolve a sessão. */
  async function registrar(extra = {}) {
    contador++;
    const r = await chamar('POST', '/v1/registrar', {
      corpo: { nome: 'Empresa ' + contador, usuario: `usuario${contador}_${crypto.randomBytes(3).toString('hex')}`, senha: 'segredo123', device_id: novoDevice(), device_nome: 'PC', ...extra },
    });
    if (r.status !== 200) throw new Error('registrar falhou: ' + JSON.stringify(r.dados));
    return r.dados;
  }
  /** Entra na conta num computador (aprovando pelo e-mail se for novo). */
  async function entrar(usuario, senha, deviceId = novoDevice(), extra = {}) {
    return chamar('POST', '/v1/entrar', { corpo: { usuario, senha, device_id: deviceId, device_nome: 'PC ' + deviceId.slice(0, 4), ...extra } });
  }
  async function entrarAdmin(deviceId = novoDevice()) {
    const r = await chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.teste', senha: 'senha-admin', device_id: deviceId } });
    return r.dados;
  }
  /** Ação do admin na aba Clientes (com a senha do admin). */
  async function acaoAdmin(contaId, corpo, adm) {
    adm ||= await entrarAdmin();
    return chamar('PUT', '/v1/admin/clientes/' + contaId, { token: adm.access_token, corpo: { senha: 'senha-admin', ...corpo } });
  }
  /** Libera a conta pelo painel do admin ("mais um mês"). */
  async function liberar(contaId) {
    const r = await acaoAdmin(contaId, { acao: 'mais_um_mes' });
    if (r.status !== 200) throw new Error('liberar falhou: ' + JSON.stringify(r.dados));
    return r.dados;
  }
  /** Cria um perfil (sem senha) na conta. */
  async function criarPerfil(sessao, nome) {
    return chamar('POST', '/v1/perfis', { token: sessao.access_token, corpo: { nome } });
  }

  async function fechar() {
    await nuvem.fechar();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  return {
    nuvem, base, porta, dataDir, relogio, chamar, chamarCru, registrar, entrar, entrarAdmin, acaoAdmin, liberar, criarPerfil, novoDevice, fechar,
    caixa, emails, ultimoEmail, ultimoCodigo, ultimoLink, postLink, getLink, aprovarPedido, falhasEmail,
    emailDe: (usuario) => emailsPorUsuario.get(String(usuario).toLowerCase()),
  };
}

function novoCorte(extra = {}) {
  const agora = new Date().toISOString();
  return {
    id: crypto.randomUUID(), cliente: 'Loja Bela', referencia: 'REF-1', total_pecas: 100, valor_peca_centavos: 250,
    data_entrada: '2026-12-01', data_saida: null, observacao: '', entrada_por: 'Ana', saida_por: '', alterado_por: 'Ana',
    criado_em: agora, alterado_em: agora, excluido: 0, ...extra,
  };
}

/**
 * Pasta temporária apagada no FIM do arquivo de testes (depois de todos os t.after). No Windows um arquivo aberto (o
 * banco nuvem.db) não pode ser apagado, e os t.after rodam na ordem em que foram registrados: um `t.after(rmSync)`
 * registrado antes do `t.after(fechar)` falhava lá (no Linux passava).
 */
const pastasNoFim = [];
require('node:test').after(() => {
  for (const d of pastasNoFim.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
function apagarNoFim(dir) { pastasNoFim.push(dir); return dir; }

module.exports = { subirNuvem, novoCorte, apagarNoFim };
