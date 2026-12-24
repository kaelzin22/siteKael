'use strict';
// Ajuda para os testes: sobe uma nuvem numa pasta temporária, porta livre, com relógio controlável.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNuvem } = require('../lib/app');

async function subirNuvem(opcoes = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-nuvem-'));
  const relogio = { deslocamentoMs: 0 };
  const logOriginal = console.log, avisoOriginal = console.warn;
  console.log = () => {}; console.warn = () => {};
  let nuvem;
  try {
    nuvem = criarNuvem({
      dataDir,
      adminUsuario: 'admin.teste', adminSenha: 'senha-admin', adminPadrao: false,
      asaasWebhookToken: 'token-webhook-teste',
      limiteEntrar: 1000, limiteEntrarErrosIp: 1000, limiteRegistrar: 1000, limiteRenovar: 1000, limiteEntrarUsuario: 1000, limitePagamento: 1000, limiteSenhaAdmin: 1000, limiteSenhaConta: 1000,
      agora: () => new Date(Date.now() + relogio.deslocamentoMs),
      ...opcoes,
    });
  } finally { console.log = logOriginal; console.warn = avisoOriginal; }
  const porta = await nuvem.escutar(0);
  const base = `http://127.0.0.1:${porta}`;

  async function chamar(metodo, rota, { corpo, token, headers = {}, bruto } = {}) {
    const resp = await fetch(base + rota, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
      body: bruto !== undefined ? bruto : corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    return { status: resp.status, dados: await resp.json() };
  }

  const novoDevice = () => crypto.randomUUID();
  let contador = 0;
  /** Registra uma conta nova e devolve a sessão. */
  async function registrar(extra = {}) {
    contador++;
    const r = await chamar('POST', '/v1/registrar', {
      corpo: { nome: 'Empresa ' + contador, usuario: `usuario${contador}_${crypto.randomBytes(3).toString('hex')}`, senha: 'segredo123', device_id: novoDevice(), device_nome: 'PC', ...extra },
    });
    if (r.status !== 200) throw new Error('registrar falhou: ' + JSON.stringify(r.dados));
    return r.dados;
  }
  async function entrarAdmin() {
    const r = await chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.teste', senha: 'senha-admin', device_id: novoDevice() } });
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
  return { nuvem, base, porta, dataDir, relogio, chamar, registrar, entrarAdmin, acaoAdmin, liberar, criarPerfil, novoDevice, fechar };
}

function novoCorte(extra = {}) {
  const agora = new Date().toISOString();
  return {
    id: crypto.randomUUID(), cliente: 'Loja Bela', referencia: 'REF-1', total_pecas: 100, valor_peca_centavos: 250,
    data_entrada: '2026-12-01', data_saida: null, observacao: '', entrada_por: 'Ana', saida_por: '', alterado_por: 'Ana',
    criado_em: agora, alterado_em: agora, excluido: 0, ...extra,
  };
}

module.exports = { subirNuvem, novoCorte };
