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
const ADMIN_PADRAO = 'mickael2254'; // usuário e senha padrão do super admin (públicos: estão no código)

/** Lê a configuração do ambiente; `sobrescrever` é usado pelos testes. */
function lerConfig(sobrescrever = {}) {
  const env = process.env;
  return {
    porta: Number(env.PORT) || 3000,
    // Endereço em que o Node escuta. Atrás de proxy (CONFIAR_PROXY=1) o padrão é só 127.0.0.1: exposto direto na
    // internet, qualquer um forjaria o X-Forwarded-For e furaria o limite de tentativas. Proxy em outra máquina/
    // contêiner: defina HOST (ex.: 0.0.0.0) e feche a porta no firewall. Sem proxy: todas as interfaces (padrão do Node).
    host: env.HOST || (env.CONFIAR_PROXY === '1' ? '127.0.0.1' : undefined),
    dataDir: env.DATA_DIR || path.join(__dirname, '..', 'dados'),
    mensalidadeCentavos: Number.parseInt(env.MENSALIDADE_CENTAVOS, 10) > 0 ? Number.parseInt(env.MENSALIDADE_CENTAVOS, 10) : 8990,
    asaasApiKey: env.ASAAS_API_KEY || '',
    asaasBaseUrl: env.ASAAS_BASE_URL || BASE_PADRAO,
    asaasWebhookToken: env.ASAAS_WEBHOOK_TOKEN || '',
    adminUsuario: env.ADMIN_USUARIO || ADMIN_PADRAO,
    adminSenha: env.ADMIN_SENHA || ADMIN_PADRAO,
    adminPadrao: !env.ADMIN_USUARIO || !env.ADMIN_SENHA,
    limiteEntrar: 300,     // tentativas de login (certas ou erradas) por IP a cada 15 min — teto anti-abuso
    limiteEntrarErrosIp: 20, // senhas ERRADAS por IP a cada 15 min (clientes atrás do mesmo IP não se bloqueiam)
    limiteRegistrar: 10,   // por IP a cada hora
    limiteRenovar: 120,    // por IP a cada 15 min
    limiteEntrarUsuario: 20, // por usuário a cada 15 min (ataque distribuído contra uma senha)
    limitePagamento: 10,   // cobranças geradas por conta a cada hora
    limiteSenhaAdmin: 5,   // senhas erradas nas ações da aba Clientes, por conta admin, a cada 15 min
    limiteSenhaConta: 10,  // senhas atuais erradas ao trocar a senha, por sessão (família), a cada 15 min
    // Atrás de proxy reverso (Caddy/Nginx) o IP real vem no X-Forwarded-For. Só ligue se o Node
    // NÃO estiver exposto direto na internet (senão o cliente forja o cabeçalho).
    confiarProxy: env.CONFIAR_PROXY === '1',
    ...sobrescrever,
  };
}

function criarNuvem(sobrescrever = {}) {
  const { agora, fetch, ...resto } = sobrescrever;
  const config = lerConfig(resto);
  // Produção = NODE_ENV=production OU cobrança de verdade ligada (ASAAS_API_KEY). Só o NODE_ENV não basta: esquecido
  // no servidor de verdade, ele subia com o super admin de senha pública (painel de todos os clientes, "mais um mês").
  const producao = process.env.NODE_ENV === 'production' || !!config.asaasApiKey;
  if (producao && config.adminPadrao) {
    throw new Error('Em produção (NODE_ENV=production ou ASAAS_API_KEY definida) defina ADMIN_USUARIO e ADMIN_SENHA (a senha padrão do super admin é pública).');
  }
  const ctx = {
    config,
    db: abrirBanco(config.dataDir),
    segredo: cripto.carregarSegredo(config.dataDir),
    chaves: licenca.carregarChaves(config.dataDir),
    agora: agora || (() => new Date()),
    asaas: criarAsaas({ apiKey: config.asaasApiKey, baseUrl: config.asaasBaseUrl, fetch }),
  };
  // Modo teste: sem ASAAS_API_KEY e fora de produção. Só nele existe POST /v1/pagamento/simular.
  ctx.modoTeste = ctx.asaas.modoTeste && process.env.NODE_ENV !== 'production';

  if (auth.criarSuperAdmin(ctx, config.adminUsuario, config.adminSenha)) {
    console.log(`Super admin "${config.adminUsuario}" criado.`);
  }
  if (config.adminPadrao) {
    console.warn('AVISO: usando usuário/senha padrão do super admin. Defina ADMIN_USUARIO e ADMIN_SENHA em produção.');
  } else {
    // As variáveis só CRIAM o admin (na 1ª vez). Um super admin criado antes sem elas (ex.: o servidor foi
    // ligado uma vez para teste) continua existindo com a senha padrão pública = painel de todos os clientes aberto.
    const comSenhaPadrao = ctx.db.prepare('SELECT usuario, senha_hash FROM contas WHERE super_admin = 1').all()
      .filter((a) => cripto.conferirSenha(ADMIN_PADRAO, a.senha_hash)).map((a) => a.usuario);
    if (comSenhaPadrao.length) {
      const msg = `o super admin "${comSenhaPadrao.join('", "')}" ainda usa a senha padrão (pública). Troque a senha dele `
        + 'no app (Configurações → Senha da conta) antes de abrir o servidor para a internet.';
      if (producao) {
        try { ctx.db.close(); } catch { /* já fechado */ }
        throw new Error('Em produção ' + msg);
      }
      console.warn('AVISO: ' + msg);
    }
  }
  if (ctx.modoTeste) console.warn('AVISO: ASAAS_API_KEY não definida — pagamentos em MODO TESTE (rota de simular pagamento ligada).');
  else if (ctx.asaas.modoTeste) console.warn('AVISO: produção sem ASAAS_API_KEY — as cobranças geradas são falsas e só o admin consegue liberar contas.');
  if (!config.asaasWebhookToken) console.warn('AVISO: ASAAS_WEBHOOK_TOKEN não definido — webhook do Asaas recusará tudo.');

  const limites = {
    entrar: criarLimitador({ maximo: config.limiteEntrar, janelaMs: 15 * 60_000 }),
    entrarErrosIp: criarLimitador({ maximo: config.limiteEntrarErrosIp, janelaMs: 15 * 60_000 }),
    registrar: criarLimitador({ maximo: config.limiteRegistrar, janelaMs: 60 * 60_000 }),
    renovar: criarLimitador({ maximo: config.limiteRenovar, janelaMs: 15 * 60_000 }),
    entrarUsuario: criarLimitador({ maximo: config.limiteEntrarUsuario, janelaMs: 15 * 60_000 }),
    pagamento: criarLimitador({ maximo: config.limitePagamento, janelaMs: 60 * 60_000 }),
    senhaAdmin: criarLimitador({ maximo: config.limiteSenhaAdmin, janelaMs: 15 * 60_000 }),
    senhaConta: criarLimitador({ maximo: config.limiteSenhaConta, janelaMs: 15 * 60_000 }),
  };

  // Cada rota: [método, regex, handler(req, params, url) -> dados, opções]
  const corpo = (req, limite = LIMITE_CORPO) => lerCorpo(req, limite);
  const logado = (req) => auth.autenticar(ctx, req);
  const comLicenca = (req) => { const eu = logado(req); auth.exigirLicenca(ctx, eu); return eu; };
  // Sincronizar = usar a conta: confere a assinatura e a vaga entre os 3 computadores em uso ao mesmo tempo.
  const emUso = (req) => { const eu = comLicenca(req); auth.reservarUso(ctx, eu); return eu; };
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
      // Por usuário só contam as senhas erradas: quem acerta a senha várias vezes (3 computadores
      // abrindo e fechando a conta) não pode ficar bloqueado.
      const chaveU = chaveUsuario(c);
      const chaveIp = 'x:' + ip(req);
      limites.entrarErrosIp.conferir(chaveIp);
      limites.entrarUsuario.conferir(chaveU);
      // A senha é conferida de forma assíncrona: conta ANTES (senão N pedidos simultâneos passariam todos pelo
      // conferir) e devolve se não era senha errada.
      const fichaIp = limites.entrarErrosIp(chaveIp);
      const fichaU = limites.entrarUsuario(chaveU);
      let errou = false;
      try {
        return await auth.entrar(ctx, c);
      } catch (e) {
        errou = !!e && e.codigo === 'SENHA_INCORRETA';
        throw e;
      } finally {
        if (!errou) { limites.entrarErrosIp.devolver(chaveIp, fichaIp); limites.entrarUsuario.devolver(chaveU, fichaU); }
      }
    }],
    ['POST', /^\/v1\/renovar$/, async (req) => { limites.renovar('n:' + ip(req)); return auth.renovar(ctx, await corpo(req)); }],
    ['POST', /^\/v1\/sair$/, async (req) => auth.sair(ctx, req, await corpo(req))],
    ['GET', /^\/v1\/eu$/, async (req) => contas.eu(ctx, logado(req))],
    // Mexer nos dados da conta também é "usar": o 4º computador (sem vaga entre os 3) não altera nome nem perfis.
    ['PUT', /^\/v1\/conta$/, async (req) => { const c = await corpo(req); const eu = logado(req); auth.reservarUso(ctx, eu); return contas.mudarConta(ctx, eu, c); }],
    ['POST', /^\/v1\/conta\/senha$/, async (req) => {
      const c = await corpo(req);
      // Sessão conferida DEPOIS do corpo: quem foi derrubado (senha trocada no outro computador) enquanto o
      // pedido chegava não troca a senha com a senha antiga nem derruba o dono.
      const eu = logado(req);
      // Sem limite, quem rouba um token adivinharia a senha da conta (inclusive a do admin, furando o limite
      // da aba Clientes) e cada tentativa trava o servidor no scrypt. Por sessão: o atacante não tranca o dono.
      const chave = 'cs:' + eu.familia;
      limites.senhaConta.conferir(chave);
      const ficha = limites.senhaConta(chave); // conta antes da conferência assíncrona; devolvida se não for senha errada
      let errou = false;
      try {
        return await contas.mudarSenha(ctx, eu, c);
      } catch (e) {
        errou = !!e && e.codigo === 'SENHA_INCORRETA';
        throw e;
      } finally {
        if (!errou) limites.senhaConta.devolver(chave, ficha);
      }
    }],
    ['GET', /^\/v1\/perfis$/, async (req) => contas.listarPerfis(ctx, logado(req))],
    ['POST', /^\/v1\/perfis$/, async (req) => { const c = await corpo(req); return contas.criarPerfil(ctx, emUso(req), c); }],
    ['PUT', /^\/v1\/perfis\/([0-9a-fA-F-]{36})$/, async (req, p) => { const c = await corpo(req); return contas.renomearPerfil(ctx, emUso(req), p[1], c); }],
    ['DELETE', /^\/v1\/perfis\/([0-9a-fA-F-]{36})$/, async (req, p) => contas.excluirPerfil(ctx, emUso(req), p[1])],
    ['GET', /^\/v1\/aparelhos$/, async (req) => contas.listarAparelhos(ctx, logado(req))],
    ['DELETE', /^\/v1\/aparelhos\/([0-9a-fA-F-]{36})$/, async (req, p) => contas.removerAparelho(ctx, logado(req), p[1])],
    ['GET', /^\/v1\/sync$/, async (req, p, url) => sync.baixar(ctx, emUso(req), url.searchParams)],
    ['POST', /^\/v1\/sync$/, async (req) => {
      emUso(req); // antes de ler o corpo: quem não pode sincronizar nem chega a mandar 1 MB
      const c = await corpo(req, LIMITE_CORPO_SYNC);
      // Confere de novo depois do corpo (que pode levar até 30 s): computador removido, senha trocada ou
      // conta bloqueada nesse meio-tempo não grava nada.
      return sync.enviar(ctx, emUso(req), c);
    }],
    ['DELETE', /^\/v1\/uso$/, async (req) => auth.liberarUso(ctx, logado(req))],
    ['GET', /^\/v1\/pagamento$/, async (req) => pagamento.estado(ctx, logado(req))],
    ['POST', /^\/v1\/pagamento$/, async (req) => {
      const eu = logado(req);
      limites.pagamento('p:' + eu.conta.id); // cada chamada cria cobrança no Asaas
      return pagamento.gerar(ctx, eu, await corpo(req));
    }],
    // Só existe em modo teste; em produção (ou com ASAAS_API_KEY) responde 404 como rota inexistente.
    ...(ctx.modoTeste ? [['POST', /^\/v1\/pagamento\/simular$/, async (req) => {
      const eu = logado(req);
      limites.pagamento('p:' + eu.conta.id);
      return pagamento.simular(ctx, eu);
    }]] : []),
    ['POST', /^\/v1\/webhooks\/asaas$/, async (req) => pagamento.webhook(ctx, req, await corpo(req))],
    ['GET', /^\/v1\/admin\/clientes$/, async (req) => admin.listar(ctx, logado(req))],
    ['PUT', /^\/v1\/admin\/clientes\/([0-9a-fA-F-]{36})$/, async (req, p) => {
      const c = await corpo(req);
      const eu = logado(req); // depois do corpo, como na troca de senha (sessão derrubada no meio não age)
      const chave = 'adm:' + eu.conta.id;
      let ficha;
      return admin.acao(ctx, eu, p[1], c, {
        antesDeConferir: () => { limites.senhaAdmin.conferir(chave); ficha = limites.senhaAdmin(chave); },
        aoAcertarSenha: () => limites.senhaAdmin.devolver(chave, ficha),
      });
    }],
  ];

  async function tratar(req, res) {
    try {
      let url;
      try { url = new URL(req.url, 'http://localhost'); } catch { falha(400, 'Endereço inválido.', 'DADOS_INVALIDOS'); }
      // Barras do fim tiradas sem regex: /\/+$/ é quadrático ("/x" + 16 mil "/" + "a" travava o servidor ~0,4 s
      // por pedido, sem login nenhum).
      let fim = url.pathname.length;
      while (fim > 1 && url.pathname.charCodeAt(fim - 1) === 47) fim--;
      const caminho = url.pathname.slice(0, fim) || '/';
      if (caminho === '/' || caminho === '/v1') return enviarJson(res, 200, { app: 'controle-cortes-nuvem', versao: 3, ok: true });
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
    escutar(porta = config.porta, host = config.host) {
      return new Promise((resolve) => server.listen(porta, host, () => resolve(server.address().port)));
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
