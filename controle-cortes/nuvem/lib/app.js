'use strict';
// Monta a nuvem: configuração, banco, rotas /v1 e tarefas periódicas (retenção).

const http = require('node:http');
const path = require('node:path');
const cripto = require('./cripto');
const licenca = require('./licenca');
const { abrirBanco } = require('./db');
const { ErroHttp, falha, enviarJson, lerCorpo, criarLimitador } = require('./util');
const auth = require('./auth');
const contas = require('./contas');
const sync = require('./sync');
const pagamento = require('./pagamento');
const admin = require('./admin');
const { criarAsaas, BASE_PADRAO } = require('./pagamento/asaas');

const LIMITE_CORPO = 100 * 1024;
const LIMITE_CORPO_SYNC = 1024 * 1024;
const INTERVALO_RETENCAO_MS = 6 * 3600 * 1000;

/** Lê a configuração do ambiente; `sobrescrever` é usado pelos testes. */
function lerConfig(sobrescrever = {}) {
  const env = process.env;
  return {
    porta: Number(env.PORT) || 3000,
    dataDir: env.DATA_DIR || path.join(__dirname, '..', 'dados'),
    mensalidadeCentavos: Number.parseInt(env.MENSALIDADE_CENTAVOS, 10) > 0 ? Number.parseInt(env.MENSALIDADE_CENTAVOS, 10) : 4990,
    asaasApiKey: env.ASAAS_API_KEY || '',
    asaasBaseUrl: env.ASAAS_BASE_URL || BASE_PADRAO,
    asaasWebhookToken: env.ASAAS_WEBHOOK_TOKEN || '',
    adminUsuario: env.ADMIN_USUARIO || 'mickael2254',
    adminSenha: env.ADMIN_SENHA || 'mickael2254',
    adminPadrao: !env.ADMIN_USUARIO || !env.ADMIN_SENHA,
    limiteEntrar: 20,      // por IP a cada 15 min
    limiteRegistrar: 10,   // por IP a cada hora
    limiteRenovar: 120,    // por IP a cada 15 min
    limiteEntrarUsuario: 20, // por usuário a cada 15 min (ataque distribuído contra uma senha)
    limitePagamento: 10,   // cobranças geradas por conta a cada hora
    // Atrás de proxy reverso (Caddy/Nginx) o IP real vem no X-Forwarded-For. Só ligue se o Node
    // NÃO estiver exposto direto na internet (senão o cliente forja o cabeçalho).
    confiarProxy: env.CONFIAR_PROXY === '1',
    ...sobrescrever,
  };
}

function criarNuvem(sobrescrever = {}) {
  const { agora, fetch, ...resto } = sobrescrever;
  const config = lerConfig(resto);
  if (process.env.NODE_ENV === 'production' && config.adminPadrao) {
    throw new Error('Em produção defina ADMIN_USUARIO e ADMIN_SENHA (a senha padrão do super admin é pública).');
  }
  const ctx = {
    config,
    db: abrirBanco(config.dataDir),
    segredo: cripto.carregarSegredo(config.dataDir),
    chaves: licenca.carregarChaves(config.dataDir),
    agora: agora || (() => new Date()),
    asaas: criarAsaas({ apiKey: config.asaasApiKey, baseUrl: config.asaasBaseUrl, fetch }),
  };

  if (auth.criarSuperAdmin(ctx, config.adminUsuario, config.adminSenha)) {
    console.log(`Super admin "${config.adminUsuario}" criado.`);
  }
  if (config.adminPadrao) {
    console.warn('AVISO: usando usuário/senha padrão do super admin. Defina ADMIN_USUARIO e ADMIN_SENHA em produção.');
  }
  if (ctx.asaas.modoTeste) console.warn('AVISO: ASAAS_API_KEY não definida — pagamentos em MODO TESTE.');
  if (!config.asaasWebhookToken) console.warn('AVISO: ASAAS_WEBHOOK_TOKEN não definido — webhook do Asaas recusará tudo.');

  const limites = {
    entrar: criarLimitador({ maximo: config.limiteEntrar, janelaMs: 15 * 60_000 }),
    registrar: criarLimitador({ maximo: config.limiteRegistrar, janelaMs: 60 * 60_000 }),
    renovar: criarLimitador({ maximo: config.limiteRenovar, janelaMs: 15 * 60_000 }),
    entrarUsuario: criarLimitador({ maximo: config.limiteEntrarUsuario, janelaMs: 15 * 60_000 }),
    pagamento: criarLimitador({ maximo: config.limitePagamento, janelaMs: 60 * 60_000 }),
  };

  // Cada rota: [método, regex, handler(req, params, url) -> dados, opções]
  const corpo = (req, limite = LIMITE_CORPO) => lerCorpo(req, limite);
  const logado = (req) => auth.autenticar(ctx, req);
  const comLicenca = (req) => { const eu = logado(req); auth.exigirLicenca(ctx, eu); return eu; };
  const ip = (req) => {
    if (config.confiarProxy) {
      // O proxy acrescenta o IP de quem conectou nele no FIM da lista; o começo pode ser forjado.
      const lista = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (lista.length) return lista[lista.length - 1].slice(0, 64);
    }
    return req.socket.remoteAddress || '';
  };
  const chaveUsuario = (c) => 'u:' + (typeof c.usuario === 'string' ? c.usuario.trim().toLowerCase().slice(0, 40) : '');

  const rotas = [
    ['POST', /^\/v1\/registrar$/, async (req) => { limites.registrar('r:' + ip(req)); return auth.registrar(ctx, await corpo(req)); }],
    ['POST', /^\/v1\/entrar$/, async (req) => {
      limites.entrar('e:' + ip(req));
      const c = await corpo(req);
      limites.entrarUsuario(chaveUsuario(c));
      return auth.entrar(ctx, c);
    }],
    ['POST', /^\/v1\/renovar$/, async (req) => { limites.renovar('n:' + ip(req)); return auth.renovar(ctx, await corpo(req)); }],
    ['POST', /^\/v1\/sair$/, async (req) => auth.sair(ctx, req, await corpo(req))],
    ['GET', /^\/v1\/eu$/, async (req) => contas.eu(ctx, logado(req))],
    ['PUT', /^\/v1\/perfil$/, async (req) => { const eu = logado(req); return contas.mudarPerfil(ctx, eu, await corpo(req)); }],
    ['POST', /^\/v1\/perfil\/senha$/, async (req) => { const eu = logado(req); return contas.mudarSenha(ctx, eu, await corpo(req)); }],
    ['GET', /^\/v1\/perfis$/, async (req) => contas.listarPerfis(ctx, logado(req))],
    ['POST', /^\/v1\/perfis$/, async (req) => { const eu = logado(req); return contas.criarPerfil(ctx, eu, await corpo(req)); }],
    ['GET', /^\/v1\/aparelhos$/, async (req) => contas.listarAparelhos(ctx, logado(req))],
    ['DELETE', /^\/v1\/aparelhos\/([0-9a-fA-F-]{36})$/, async (req, p) => contas.removerAparelho(ctx, logado(req), p[1])],
    ['GET', /^\/v1\/sync$/, async (req, p, url) => sync.baixar(ctx, comLicenca(req), url.searchParams)],
    ['POST', /^\/v1\/sync$/, async (req) => { const eu = comLicenca(req); return sync.enviar(ctx, eu, await corpo(req, LIMITE_CORPO_SYNC)); }],
    ['GET', /^\/v1\/pagamento$/, async (req) => pagamento.estado(ctx, logado(req))],
    ['POST', /^\/v1\/pagamento$/, async (req) => {
      const eu = logado(req);
      limites.pagamento('p:' + eu.conta.id); // cada chamada cria cobrança no Asaas
      return pagamento.gerar(ctx, eu, await corpo(req));
    }],
    ['POST', /^\/v1\/webhooks\/asaas$/, async (req) => pagamento.webhook(ctx, req, await corpo(req))],
    ['GET', /^\/v1\/admin\/clientes$/, async (req) => admin.listar(ctx, logado(req))],
    ['PUT', /^\/v1\/admin\/clientes\/([0-9a-fA-F-]{36})$/, async (req, p) => { const eu = logado(req); return admin.atualizar(ctx, eu, p[1], await corpo(req)); }],
  ];

  async function tratar(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      const caminho = url.pathname.replace(/\/+$/, '') || '/';
      if (caminho === '/' || caminho === '/v1') return enviarJson(res, 200, { app: 'controle-cortes-nuvem', versao: 2, ok: true });
      let achouCaminho = false;
      for (const [metodo, regex, fn] of rotas) {
        const m = caminho.match(regex);
        if (!m) continue;
        achouCaminho = true;
        if (metodo !== req.method) continue;
        const dados = await fn(req, m, url);
        return enviarJson(res, 200, dados);
      }
      if (achouCaminho) falha(405, 'Método não permitido.', 'METODO_INVALIDO');
      falha(404, 'Rota não encontrada.', 'NAO_ENCONTRADO');
    } catch (e) {
      if (e instanceof ErroHttp) return enviarJson(res, e.status, { erro: e.message, codigo: e.codigo });
      console.error('Erro interno:', e);
      return enviarJson(res, 500, { erro: 'Erro interno no servidor.', codigo: 'ERRO_INTERNO' });
    }
  }

  const server = http.createServer((req, res) => { tratar(req, res); });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;

  function rodarRetencao() {
    try {
      const r = sync.aplicarRetencao(ctx);
      if (r.removidos || r.atrasadas) console.log(`Retenção: ${r.removidos} corte(s) removido(s), ${r.atrasadas} conta(s) marcada(s) como atrasada(s).`);
    } catch (e) {
      console.error('Falha na retenção:', e);
    }
  }
  rodarRetencao();
  const timer = setInterval(rodarRetencao, INTERVALO_RETENCAO_MS);
  timer.unref();

  return {
    ctx,
    server,
    rodarRetencao,
    escutar(porta = config.porta) {
      return new Promise((resolve) => server.listen(porta, () => resolve(server.address().port)));
    },
    fechar() {
      clearInterval(timer);
      return new Promise((resolve) => {
        server.close(() => { try { ctx.db.close(); } catch { /* já fechado */ } resolve(); });
        server.closeAllConnections?.();
      });
    },
  };
}

module.exports = { criarNuvem, lerConfig };
