'use strict';
// Monta a nuvem: configuração, banco, rotas /v1 e tarefas periódicas (retenção).

const http = require('node:http');
const path = require('node:path');
const cripto = require('./cripto');
const licenca = require('./licenca');
const { abrirBanco } = require('./db');
const { ErroHttp, falha, enviarJson, enviarHtml, lerCorpo, lerFormulario, criarLimitador, validarEmail } = require('./util');
const auth = require('./auth');
const contas = require('./contas');
const seguranca = require('./seguranca');
const aparelhos = require('./aparelhos');
const pin = require('./pin');
const codigos = require('./codigos');
const { criarEmail } = require('./email');
const sync = require('./sync');
const pagamento = require('./pagamento');
const admin = require('./admin');
const { criarAsaas, BASE_PADRAO } = require('./pagamento/asaas');

const LIMITE_CORPO = 100 * 1024;
const LIMITE_CORPO_SYNC = 1024 * 1024;
const INTERVALO_RETENCAO_MS = 6 * 3600 * 1000;
const ADMIN_PADRAO = 'mickael2254'; // usuário e senha padrão do super admin (públicos: estão no código)

/**
 * A pasta está num disco montado à parte (não no "/" do contêiner)? (QA 24) Na Render, DATA_DIR diferente do "Mount Path"
 * do disco (ex.: disco em /var/data e DATA_DIR=/data) gravava tudo no disco temporário: funcionava até o próximo deploy e
 * aí SUMIAM clientes, pagamentos e a chave da licença. `mountinfo`: texto de /proc/self/mountinfo (null = não dá para
 * saber → não avisa). Só avisa, nunca impede de subir (não dá para testar aqui o disco de verdade da Render).
 */
function pastaEmDiscoSeparado(pasta, mountinfo) {
  if (typeof mountinfo !== 'string' || !mountinfo) return null;
  let real = path.resolve(pasta);
  try { real = require('node:fs').realpathSync(real); } catch { /* ainda não existe */ }
  const pontos = mountinfo.split('\n').map((l) => l.split(' ')[4]).filter((m) => m && m !== '/')
    .map((m) => m.replace(/\\040/g, ' '));
  return pontos.some((m) => real === m || real.startsWith(m.endsWith('/') ? m : m + '/'));
}

/** Lê a configuração do ambiente; `sobrescrever` é usado pelos testes. */
function lerConfig(sobrescrever = {}) {
  const env = process.env;
  return {
    porta: Number(env.PORT) || 3000,
    // Endereço em que o Node escuta. Atrás de proxy (CONFIAR_PROXY=1) o padrão é só 127.0.0.1: exposto direto na
    // internet, qualquer um forjaria o X-Forwarded-For e furaria o limite de tentativas. Proxy em outra máquina/
    // contêiner: defina HOST (ex.: 0.0.0.0) e feche a porta no firewall. Sem proxy: todas as interfaces (padrão do Node).
    // Render (hospedagem escolhida, COLOCAR-NO-AR.md) só encaminha para quem escuta em 0.0.0.0 — com 127.0.0.1 o
    // deploy falha ("no open ports detected"); lá o Node não fica exposto direto (só pelo proxy da Render). A Render
    // define RENDER=true em todo serviço (QA 21).
    host: env.HOST || (env.RENDER ? '0.0.0.0' : env.CONFIAR_PROXY === '1' ? '127.0.0.1' : undefined),
    dataDir: env.DATA_DIR || path.join(__dirname, '..', 'dados'),
    mensalidadeCentavos: Number.parseInt(env.MENSALIDADE_CENTAVOS, 10) > 0 ? Number.parseInt(env.MENSALIDADE_CENTAVOS, 10) : 8990,
    // Sem espaços nas pontas (QA 24): colados no painel da hospedagem com um espaço/quebra de linha no fim, a chave era
    // recusada pelo Asaas e o token do webhook nunca batia (toda confirmação de pagamento → 401). Nenhum dos dois tem espaço.
    asaasApiKey: (env.ASAAS_API_KEY || '').trim(),
    asaasBaseUrl: (env.ASAAS_BASE_URL || '').trim() || BASE_PADRAO,
    asaasWebhookToken: (env.ASAAS_WEBHOOK_TOKEN || '').trim(),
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
    // ---- e-mail (QA 17): só por variáveis de ambiente ----
    emailModo: (env.EMAIL_MODO || '').trim().toLowerCase(), // vazio = "smtp" em produção, "arquivo" fora dela
    smtpHost: env.SMTP_HOST || 'smtp.gmail.com',
    smtpPorta: Number.parseInt(env.SMTP_PORTA, 10) || 465,
    emailUsuario: (env.EMAIL_USUARIO || '').trim(),
    // A senha de app do Gmail aparece em grupos ("abcd efgh ..."): os espaços não fazem parte dela.
    emailSenhaApp: (env.EMAIL_SENHA_APP || '').replace(/\s+/g, ''),
    emailRemetenteNome: env.EMAIL_REMETENTE_NOME || 'BN ESTOQUE',
    emailTimeoutMs: 15_000,
    adminEmail: (env.ADMIN_EMAIL || '').trim(),
    // Endereço público da nuvem (links dos e-mails). Produção: obrigatório e https://. Fora: http://localhost:<porta>.
    urlPublica: (env.URL_PUBLICA || '').trim().replace(/\/+$/, ''),
    // ---- limites dos fluxos novos (por IP ou por conta) ----
    limiteCodigoIp: 30,         // conferir códigos (cadastro, e-mail, senha) por IP a cada 15 min
    limiteEsqueciIp: 10,        // "Esqueci minha senha" por IP a cada 15 min
    limiteEsqueciUsuario: 5,    // "Esqueci minha senha" por usuário a cada hora
    limiteEmailDestino: 6,      // e-mails para o MESMO endereço a cada hora
    limiteEmailConta: 6,        // códigos (senha, PIN) por conta a cada hora
    limiteAprovacaoConta: 6,    // e-mails de aprovação de computador por conta a cada hora
    limiteAprovacaoAparelho: 3, // e-mails de aprovação para o MESMO computador a cada hora
    limitePedidoIp: 600,        // consultas do computador esperando aprovação, por IP a cada 15 min
    limiteLinkIp: 60,           // páginas dos links dos e-mails, por IP a cada 15 min
    limitePinIp: 60,            // conferências de PIN por IP a cada 15 min (o perfil trava sozinho em 5)
    // Atrás de proxy reverso (Caddy/Nginx) o IP real vem no X-Forwarded-For. Só ligue se o Node
    // NÃO estiver exposto direto na internet (senão o cliente forja o cabeçalho).
    confiarProxy: env.CONFIAR_PROXY === '1',
    // Cabeçalho em que o proxy põe SÓ o IP do cliente (QA 21). Na Render o último item do X-Forwarded-For é o IP do
    // próprio proxy/CDN (a Render acrescenta, não troca): todos os clientes dividiam os limites por IP (10 cadastros
    // por hora no sistema inteiro, 20 senhas erradas de qualquer cliente travavam o login de todos). Ex.: na Render,
    // CABECALHO_IP=true-client-ip. Só vale com CONFIAR_PROXY=1; sem o cabeçalho no pedido, usa o X-Forwarded-For.
    cabecalhoIp: (env.CABECALHO_IP || '').trim().toLowerCase(),
    // Pasta dos dados definida de propósito (produção exige: ver criarNuvem).
    dataDirDefinido: !!(env.DATA_DIR || '').trim(),
    // Rodando na Render (ela define RENDER=true em todo serviço): é a hospedagem de produção (QA 23 — ver criarNuvem).
    naRender: !!(env.RENDER || '').trim(),
    ...sobrescrever,
  };
}

function criarNuvem(sobrescrever = {}) {
  const { agora, fetch, email: emailInjetado, ...resto } = sobrescrever;
  const config = lerConfig(resto);
  // Produção = NODE_ENV=production OU cobrança de verdade ligada (ASAAS_API_KEY). Só o NODE_ENV não basta: esquecido
  // no servidor de verdade, ele subia com o super admin de senha pública (painel de todos os clientes, "mais um mês").
  // Na Render também (QA 23): esquecido o NODE_ENV antes de pôr a chave do Asaas, a nuvem subia na internet com o
  // super admin de senha pública, a rota de "simular pagamento" ligada (qualquer um se liberava de graça) e os
  // e-mails num arquivo do servidor.
  const producao = process.env.NODE_ENV === 'production' || !!config.asaasApiKey || !!config.naRender;
  // Tudo conferido ANTES de abrir o banco (nada é criado numa pasta errada; o super admin não nasce com uma senha
  // digitada errado num deploy que ia falhar) e TODOS os problemas de uma vez (QA 24): antes era um por deploy — o dono
  // corrigia uma variável, esperava o deploy e só então via a próxima. O server.js mostra a lista sem "stack".
  const problemas = [];
  const falhaConfig = (msg) => { problemas.push(msg); };
  if (producao && config.adminPadrao) {
    falhaConfig('Em produção (NODE_ENV=production, ASAAS_API_KEY definida ou na Render) defina ADMIN_USUARIO e ADMIN_SENHA (a senha padrão do super admin é pública).');
  }
  // O super admin só é criado UMA vez, com o que estiver nas variáveis (QA 24): um ADMIN_USUARIO que o programa não aceita
  // (ex.: um e-mail, ou com espaço) criava um admin que nunca conseguia entrar; ADMIN_EMAIL ou EMAIL_USUARIO digitado
  // errado só aparecia no primeiro e-mail que não chegava.
  const emailOk = (e) => { try { validarEmail(e); return true; } catch { return false; } };
  if (!config.adminPadrao) {
    // Mesma regra do programa (desktop/lib/store.js): só pontos ("...") o programa recusa — o admin nunca entraria (QA 25).
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(config.adminUsuario) || /^\.+$/.test(config.adminUsuario)) falhaConfig(`ADMIN_USUARIO="${String(config.adminUsuario).slice(0, 40)}" não serve: use de 3 a 40 letras sem acento, números, ponto, "-" ou "_" (sem espaço e sem @; ex.: bn.admin).`);
    if (String(config.adminSenha).length < 6 || String(config.adminSenha).length > 200) falhaConfig('ADMIN_SENHA precisa ter de 6 a 200 caracteres (use uma senha forte, com 12 ou mais).');
  }
  if (config.adminEmail && !emailOk(config.adminEmail)) falhaConfig('ADMIN_EMAIL não é um e-mail válido (ex.: dono@gmail.com).');
  if (producao && !emailInjetado && config.emailUsuario && !emailOk(config.emailUsuario)) falhaConfig('EMAIL_USUARIO tem de ser o endereço completo do Gmail do sistema (ex.: bnestoque.sistema@gmail.com).');
  // Produção (QA 21): sem DATA_DIR os dados ficam na pasta do código — na Render ela é apagada a cada atualização
  // (banco, segredo dos tokens e chave da licença perdidos: todos os clientes sem dados e sem licença nova).
  if (producao && !config.dataDirDefinido && !Object.hasOwn(resto, 'dataDir')) {
    falhaConfig('Em produção defina DATA_DIR com a pasta do disco persistente (ex.: /var/data): sem ela o banco fica na pasta do programa e some a cada atualização.');
  }
  // Chave de produção com o endereço do Sandbox (padrão) ou o contrário: toda cobrança seria recusada.
  const sandbox = /sandbox/i.test(config.asaasBaseUrl);
  if (/^\$aact_prod_/.test(config.asaasApiKey) && sandbox) falhaConfig('ASAAS_API_KEY é de produção: defina ASAAS_BASE_URL=https://api.asaas.com/v3 (sem ela o sistema usa o Sandbox e nenhuma cobrança funciona).');
  if (/^\$aact_hmlg_/.test(config.asaasApiKey) && !sandbox) falhaConfig('ASAAS_API_KEY é do Sandbox, mas ASAAS_BASE_URL não é o do Sandbox: use a chave de produção ou tire ASAAS_BASE_URL.');
  // Na Render o Node só vê o proxy dela (QA 23): sem CONFIAR_PROXY=1 e CABECALHO_IP todos os clientes dividiriam os
  // limites por IP (10 cadastros por hora no sistema inteiro; 20 senhas erradas de qualquer um travavam o login de todos).
  if (producao && config.naRender && (!config.confiarProxy || !config.cabecalhoIp)) {
    falhaConfig('Na Render defina CONFIAR_PROXY=1 e CABECALHO_IP=true-client-ip: sem eles todos os clientes dividem o mesmo limite de tentativas (o IP do proxy da Render).');
  }
  if (!config.emailModo) config.emailModo = producao ? 'smtp' : 'arquivo';
  // E-mail em produção: sem SMTP configurado a nuvem NÃO sobe (cadastro, aprovação de computador e "esqueci a senha"
  // dependem do e-mail; subir "meio funcionando" deixaria clientes presos sem saber por quê). Também não aceita o modo
  // arquivo (os códigos ficariam num arquivo no servidor). Links: URL_PUBLICA com https://.
  if (producao && !emailInjetado) {
    if (config.emailModo !== 'smtp') falhaConfig('Em produção EMAIL_MODO tem de ser "smtp" (os códigos não podem ficar num arquivo do servidor).');
    if (!config.emailUsuario || !config.emailSenhaApp) falhaConfig('Em produção defina EMAIL_USUARIO e EMAIL_SENHA_APP (e, se não for Gmail, SMTP_HOST/SMTP_PORTA): sem e-mail ninguém consegue criar conta nem aprovar computador.');
    // O envio é só por TLS direto (QA 24): 587 e 25 pedem STARTTLS, que a nuvem não faz — subia e nenhum e-mail saía
    // (o Gmail também aceita 465; a Render bloqueia a 25).
    if (config.emailModo === 'smtp' && [25, 587].includes(config.smtpPorta)) falhaConfig(`SMTP_PORTA=${config.smtpPorta} não funciona (essa porta usa STARTTLS, que a nuvem não faz): use 465 (TLS direto, a do Gmail) ou apague SMTP_PORTA.`);
  }
  // Cobrança de verdade (ASAAS_API_KEY) sem o token do webhook: o Asaas cobra, a nuvem recusa todo aviso de pagamento e
  // nenhum cliente é liberado sozinho depois de pagar.
  if (config.asaasApiKey && !config.asaasWebhookToken) {
    falhaConfig('Com ASAAS_API_KEY defina também ASAAS_WEBHOOK_TOKEN (o mesmo token secreto digitado no webhook do Asaas): sem ele nenhum pagamento libera a conta sozinho.');
  }
  if (producao && !/^https:\/\/[^/\s]+$/.test(config.urlPublica)) {
    falhaConfig('Em produção defina URL_PUBLICA com o endereço https:// da nuvem (ex.: https://nuvem.bnestoque.com.br): os links dos e-mails usam esse endereço.');
  }
  if (!['arquivo', 'smtp'].includes(config.emailModo) && !emailInjetado) falhaConfig('EMAIL_MODO deve ser "arquivo" ou "smtp".');
  if (problemas.length) throw Object.assign(new Error(problemas.join('\n')), { problemasConfig: problemas });
  const ctx = {
    config,
    producao,
    db: abrirBanco(config.dataDir),
    segredo: cripto.carregarSegredo(config.dataDir),
    chaves: licenca.carregarChaves(config.dataDir),
    agora: agora || (() => new Date()),
    asaas: criarAsaas({ apiKey: config.asaasApiKey, baseUrl: config.asaasBaseUrl, fetch }),
  };
  // Modo teste: sem ASAAS_API_KEY e fora de produção. Só nele existe POST /v1/pagamento/simular.
  ctx.modoTeste = ctx.asaas.modoTeste && !producao;
  ctx.email = criarEmail({ config, producao, injetado: emailInjetado || null });
  // Caixa de saída de desenvolvimento (GET /v1/dev/emails): só no modo arquivo e nunca em produção.
  const devEmails = ctx.email.modo === 'arquivo' && !producao;
  if (ctx.email.modo === 'arquivo') console.warn(`AVISO: EMAIL_MODO=arquivo — os e-mails não saem; ficam em ${path.join(config.dataDir, 'emails-saida.jsonl')}.`);

  if (auth.criarSuperAdmin(ctx, config.adminUsuario, config.adminSenha, config.adminEmail)) {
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
  // (E-mail, webhook do Asaas e URL_PUBLICA: conferidos lá em cima, antes de abrir o banco — QA 24.)
  if (config.emailModo === 'smtp' && !emailInjetado && (!config.emailUsuario || !config.emailSenhaApp)) {
    console.warn('AVISO: EMAIL_MODO=smtp sem EMAIL_USUARIO/EMAIL_SENHA_APP — nenhum e-mail vai sair.');
  }
  if (ctx.modoTeste) console.warn('AVISO: ASAAS_API_KEY não definida — pagamentos em MODO TESTE (rota de simular pagamento ligada).');
  else if (ctx.asaas.modoTeste) console.warn('AVISO: produção sem ASAAS_API_KEY — as cobranças geradas são falsas e só o admin consegue liberar contas.');
  if (!config.asaasWebhookToken) console.warn('AVISO: ASAAS_WEBHOOK_TOKEN não definido — webhook do Asaas recusará tudo.');
  else if (config.asaasApiKey && config.asaasWebhookToken.length < 32) console.warn('AVISO: ASAAS_WEBHOOK_TOKEN tem menos de 32 caracteres e o Asaas não aceita um token assim: use o botão "Gerar token" do webhook no painel do Asaas e cole o MESMO token aqui.');
  if (config.naRender) {
    let mountinfo = null;
    try { mountinfo = require('node:fs').readFileSync('/proc/self/mountinfo', 'utf8'); } catch { /* fora do Linux */ }
    if (pastaEmDiscoSeparado(config.dataDir, mountinfo) === false) {
      console.warn(`AVISO IMPORTANTE: DATA_DIR=${config.dataDir} não está num disco persistente. Na Render, o "Mount Path" do disco (aba Disks) tem de ser EXATAMENTE igual ao DATA_DIR; senão os clientes, os pagamentos e a chave da licença SOMEM no próximo deploy.`);
    }
  }

  const limites = {
    entrar: criarLimitador({ maximo: config.limiteEntrar, janelaMs: 15 * 60_000 }),
    entrarErrosIp: criarLimitador({ maximo: config.limiteEntrarErrosIp, janelaMs: 15 * 60_000 }),
    registrar: criarLimitador({ maximo: config.limiteRegistrar, janelaMs: 60 * 60_000 }),
    renovar: criarLimitador({ maximo: config.limiteRenovar, janelaMs: 15 * 60_000 }),
    entrarUsuario: criarLimitador({ maximo: config.limiteEntrarUsuario, janelaMs: 15 * 60_000 }),
    pagamento: criarLimitador({ maximo: config.limitePagamento, janelaMs: 60 * 60_000 }),
    senhaAdmin: criarLimitador({ maximo: config.limiteSenhaAdmin, janelaMs: 15 * 60_000 }),
    senhaConta: criarLimitador({ maximo: config.limiteSenhaConta, janelaMs: 15 * 60_000 }),
    codigoIp: criarLimitador({ maximo: config.limiteCodigoIp, janelaMs: 15 * 60_000 }),
    esqueciIp: criarLimitador({ maximo: config.limiteEsqueciIp, janelaMs: 15 * 60_000 }),
    esqueciUsuario: criarLimitador({ maximo: config.limiteEsqueciUsuario, janelaMs: 60 * 60_000 }),
    emailDestino: criarLimitador({ maximo: config.limiteEmailDestino, janelaMs: 60 * 60_000 }),
    emailConta: criarLimitador({ maximo: config.limiteEmailConta, janelaMs: 60 * 60_000 }),
    aprovacaoConta: criarLimitador({ maximo: config.limiteAprovacaoConta, janelaMs: 60 * 60_000 }),
    aprovacaoAparelho: criarLimitador({ maximo: config.limiteAprovacaoAparelho, janelaMs: 60 * 60_000 }),
    pedidoIp: criarLimitador({ maximo: config.limitePedidoIp, janelaMs: 15 * 60_000 }),
    linkIp: criarLimitador({ maximo: config.limiteLinkIp, janelaMs: 15 * 60_000 }),
    pinIp: criarLimitador({ maximo: config.limitePinIp, janelaMs: 15 * 60_000 }),
  };
  ctx.limites = limites;

  // Cada rota: [método, regex, handler(req, params, url) -> dados, opções]
  const corpo = (req, limite = LIMITE_CORPO) => lerCorpo(req, limite);
  const logado = (req) => auth.autenticar(ctx, req);
  const comLicenca = (req) => { const eu = logado(req); auth.exigirLicenca(ctx, eu); return eu; };
  // Sincronizar = usar a conta: confere a assinatura e a vaga entre os 3 computadores em uso ao mesmo tempo.
  const emUso = (req) => { const eu = comLicenca(req); auth.reservarUso(ctx, eu); return eu; };
  let avisouSemCabecalho = false;
  const ip = (req) => {
    if (config.confiarProxy && config.cabecalhoIp) {
      const v = req.headers[config.cabecalhoIp];
      // O ÚLTIMO item (QA 23): o cliente pode mandar o mesmo cabeçalho; se o proxy acrescentar o dele em vez de trocar
      // (ou o Node juntar os dois com ", "), o primeiro é o forjado — trocando a cada pedido, furava todo limite por IP.
      const itens = (Array.isArray(v) ? v.join(',') : String(v || '')).split(',').map((s) => s.trim()).filter(Boolean);
      const unico = itens.length ? itens[itens.length - 1] : '';
      if (unico) return unico.slice(0, 64);
      if (!avisouSemCabecalho) { avisouSemCabecalho = true; console.warn(`AVISO: o cabeçalho ${config.cabecalhoIp} (CABECALHO_IP) não veio no pedido; usando o X-Forwarded-For. Se isto aparecer depois de um pedido de cliente, os limites de tentativas por IP podem estar valendo para TODOS os clientes juntos: pergunte ao suporte da hospedagem qual cabeçalho traz o IP do cliente e corrija CABECALHO_IP (COLOCAR-NO-AR.md).`); }
    }
    if (config.confiarProxy) {
      // O proxy acrescenta o IP de quem conectou nele no FIM da lista; o começo pode ser forjado.
      const lista = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (lista.length) return lista[lista.length - 1].slice(0, 64);
    }
    return req.socket.remoteAddress || '';
  };
  /** Conexão direta deste mesmo computador (loopback), sem cabeçalho de proxy. */
  // Com CONFIAR_PROXY=1 nada é "local" (QA 23): um proxy na mesma máquina que não acrescenta X-Forwarded-For (Nginx só
  // com proxy_pass) faria qualquer pedido da internet chegar como 127.0.0.1.
  const pedidoLocal = (req) => !config.confiarProxy && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')
    && req.headers['x-forwarded-for'] === undefined && req.headers.forwarded === undefined && req.headers['x-real-ip'] === undefined;
  const chaveUsuario = (c) => 'u:' + (typeof c.usuario === 'string' ? c.usuario.trim().toLowerCase().slice(0, 40) : '');

  /**
   * Senha da conta conferida numa sessão (trocar e-mail, pedir o principal, trocar PIN com a senha): conta a tentativa
   * ANTES (conferência assíncrona) e devolve se estava certa — mesmo limite da troca de senha, por sessão.
   */
  const limitarSenhaSessao = (eu) => async (conferir, aoErrar) => {
    const chave = 'cs:' + eu.familia;
    limites.senhaConta.conferir(chave);
    const ficha = limites.senhaConta(chave);
    if (await conferir()) limites.senhaConta.devolver(chave, ficha);
    else aoErrar();
  };
  const codigoIp = (req) => limites.codigoIp('k:' + ip(req));

  /**
   * Senha da conta conferida sem sessão (entrar, remover este computador): por IP e por usuário só contam as senhas
   * ERRADAS — quem acerta a senha várias vezes (3 computadores abrindo e fechando a conta) não fica bloqueado.
   * Senha errada no computador JÁ APROVADO da empresa conta separado (por computador): quem tenta adivinhar a senha de
   * fora não tranca o dono — e o dono não tem mais o "abrir sem internet" para escapar do bloqueio.
   * A senha é conferida de forma assíncrona: conta ANTES (senão N pedidos juntos passariam todos) e devolve se não errou.
   */
  async function comLimiteDeSenha(req, c, fn) {
    const chaveU = auth.aparelhoAprovado(ctx, c.usuario, c.device_id) ? chaveUsuario(c) + ':' + c.device_id : chaveUsuario(c);
    const chaveIp = 'x:' + ip(req);
    limites.entrarErrosIp.conferir(chaveIp);
    limites.entrarUsuario.conferir(chaveU);
    const fichaIp = limites.entrarErrosIp(chaveIp);
    const fichaU = limites.entrarUsuario(chaveU);
    let errou = false;
    try {
      return await fn();
    } catch (e) {
      errou = !!e && e.codigo === 'SENHA_INCORRETA';
      throw e;
    } finally {
      if (!errou) { limites.entrarErrosIp.devolver(chaveIp, fichaIp); limites.entrarUsuario.devolver(chaveU, fichaU); }
    }
  }

  const rotas = [
    // ---- cadastro com código no e-mail ----
    ['POST', /^\/v1\/registrar$/, async (req) => { limites.registrar('r:' + ip(req)); return seguranca.registrar(ctx, await corpo(req)); }],
    ['POST', /^\/v1\/registrar\/confirmar$/, async (req) => { codigoIp(req); return seguranca.confirmarCadastro(ctx, await corpo(req)); }],
    ['POST', /^\/v1\/registrar\/reenviar$/, async (req) => { limites.registrar('r:' + ip(req)); return seguranca.reenviarCadastro(ctx, await corpo(req)); }],
    // ---- conta antiga sem e-mail (login respondeu EMAIL_PENDENTE) ----
    ['POST', /^\/v1\/email\/pendente$/, async (req) => { codigoIp(req); return seguranca.informarEmailPendente(ctx, await corpo(req)); }],
    ['POST', /^\/v1\/email\/pendente\/confirmar$/, async (req) => { codigoIp(req); return seguranca.confirmarEmailPendente(ctx, await corpo(req)); }],
    // ---- esqueci minha senha ----
    ['POST', /^\/v1\/senha\/esqueci$/, async (req) => {
      limites.esqueciIp('q:' + ip(req));
      const c = await corpo(req);
      limites.esqueciUsuario(chaveUsuario(c));
      return seguranca.esqueciSenha(ctx, c);
    }],
    ['POST', /^\/v1\/senha\/redefinir$/, async (req) => { codigoIp(req); return seguranca.redefinirSenha(ctx, await corpo(req)); }],
    // ---- computador esperando a aprovação por e-mail ----
    ['POST', /^\/v1\/aparelhos\/pedido$/, async (req) => { limites.pedidoIp('pd:' + ip(req)); return aparelhos.consultarPedido(ctx, await corpo(req)); }],
    ['POST', /^\/v1\/aparelhos\/pedido\/reenviar$/, async (req) => { limites.registrar('r:' + ip(req)); return aparelhos.reenviarPedido(ctx, await corpo(req)); }],
    ['POST', /^\/v1\/entrar$/, async (req) => {
      limites.entrar('e:' + ip(req));
      const c = await corpo(req);
      return comLimiteDeSenha(req, c, () => auth.entrar(ctx, c));
    }],
    // "Remover a conta deste computador": confere a senha (mesmos limites do login) e tira o computador da conta.
    ['POST', /^\/v1\/aparelhos\/remover-este$/, async (req) => {
      limites.entrar('e:' + ip(req));
      const c = await corpo(req);
      return comLimiteDeSenha(req, c, () => auth.removerEste(ctx, c));
    }],
    ['POST', /^\/v1\/renovar$/, async (req) => { limites.renovar('n:' + ip(req)); return auth.renovar(ctx, await corpo(req)); }],
    ['POST', /^\/v1\/sair$/, async (req) => auth.sair(ctx, req, await corpo(req))],
    ['GET', /^\/v1\/eu$/, async (req) => contas.eu(ctx, logado(req))],
    // Chave PÚBLICA da licença (QA 24): `npm run copiar-chave https://<nuvem>` a baixa para dentro do instalador e a
    // conferência do instalador confere que é a mesma desta nuvem (instalador com a chave errada = licença de todos os
    // clientes recusada). Não é segredo. O programa instalado NUNCA a baixa (usa só a que veio no instalador).
    ['GET', /^\/v1\/licenca\/chave-publica$/, async () => ({ chave_publica: ctx.chaves.chavePublicaPem })],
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
    // Perfil com PIN: renomear/excluir pede o PIN atual ou a senha da conta (QA 20; trava de 5 PINs e limite de senhas por sessão).
    ['PUT', /^\/v1\/perfis\/([0-9a-fA-F-]{36})$/, async (req, p) => {
      const c = await corpo(req);
      const eu = emUso(req);
      return contas.renomearPerfil(ctx, eu, p[1], c, limitarSenhaSessao(eu));
    }],
    ['DELETE', /^\/v1\/perfis\/([0-9a-fA-F-]{36})$/, async (req, p) => {
      const c = await corpo(req);
      const eu = emUso(req);
      return contas.excluirPerfil(ctx, eu, p[1], c, limitarSenhaSessao(eu));
    }],
    // ---- e-mail da conta (só o computador principal troca) ----
    ['POST', /^\/v1\/conta\/email$/, async (req) => { const c = await corpo(req); const eu = logado(req); return seguranca.pedirTrocaEmail(ctx, eu, c, limitarSenhaSessao(eu)); }],
    ['POST', /^\/v1\/conta\/email\/confirmar$/, async (req) => { codigoIp(req); const c = await corpo(req); return seguranca.confirmarTrocaEmail(ctx, logado(req), c); }],
    // ---- PIN do perfil ----
    ['POST', /^\/v1\/perfis\/([0-9a-fA-F-]{36})\/pin\/conferir$/, async (req, p) => { limites.pinIp('pi:' + ip(req)); const c = await corpo(req); return pin.conferir(ctx, logado(req), p[1], c); }],
    ['PUT', /^\/v1\/perfis\/([0-9a-fA-F-]{36})\/pin$/, async (req, p) => {
      limites.pinIp('pi:' + ip(req));
      const c = await corpo(req);
      const eu = emUso(req); // mexer no perfil = usar a conta (assinatura e vaga), como renomear
      return pin.definir(ctx, eu, p[1], c, limitarSenhaSessao(eu));
    }],
    ['POST', /^\/v1\/perfis\/([0-9a-fA-F-]{36})\/pin\/esqueci$/, async (req, p) => pin.esqueci(ctx, logado(req), p[1])],
    ['POST', /^\/v1\/perfis\/([0-9a-fA-F-]{36})\/pin\/redefinir$/, async (req, p) => { codigoIp(req); const c = await corpo(req); return pin.redefinir(ctx, logado(req), p[1], c); }],
    // ---- computadores (o principal manda nos outros) ----
    ['GET', /^\/v1\/aparelhos$/, async (req) => aparelhos.listar(ctx, logado(req))],
    ['DELETE', /^\/v1\/aparelhos\/([0-9a-fA-F-]{36})$/, async (req, p) => aparelhos.remover(ctx, logado(req), p[1])],
    ['POST', /^\/v1\/aparelhos\/([0-9a-fA-F-]{36})\/bloquear$/, async (req, p) => aparelhos.bloquear(ctx, logado(req), p[1])],
    ['GET', /^\/v1\/aparelhos\/bloqueados$/, async (req) => aparelhos.listarBloqueados(ctx, logado(req))],
    ['DELETE', /^\/v1\/aparelhos\/bloqueados\/([0-9a-fA-F-]{36})$/, async (req, p) => aparelhos.desbloquear(ctx, logado(req), p[1])],
    ['POST', /^\/v1\/aparelhos\/principal$/, async (req) => { const c = await corpo(req); const eu = logado(req); return aparelhos.pedirPrincipal(ctx, eu, c, limitarSenhaSessao(eu)); }],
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
    ['GET', /^\/v1\/admin\/clientes\/([0-9a-fA-F-]{36})\/aparelhos$/, async (req, p) => aparelhos.listarParaAdmin(ctx, logado(req), p[1])],
    // Caixa de saída do modo arquivo (testes e demonstração). Não existe em produção nem com SMTP (404 como rota inexistente).
    // Só para quem está NESTE computador (conexão direta de 127.0.0.1/::1, sem proxy na frente): os e-mails têm os
    // códigos de senha/PIN e os links "Permitir" — uma nuvem de teste/demonstração aberta na rede (ou na internet sem
    // NODE_ENV=production) não pode entregar a caixa de saída a qualquer um (QA 20).
    ...(devEmails ? [['GET', /^\/v1\/dev\/emails$/, async (req, p, url) => {
      if (!pedidoLocal(req)) falha(404, 'Rota não encontrada.', 'NAO_ENCONTRADO');
      return ctx.email.listarSaida({ para: url.searchParams.get('para') });
    }]] : []),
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
      // Páginas dos links dos e-mails (HTML). GET só mostra; POST (o botão) age.
      const mLink = /^\/link\/([A-Za-z0-9_-]{1,100})$/.exec(caminho);
      if (mLink) {
        limites.linkIp('l:' + ip(req));
        if (req.method === 'GET') {
          const r = aparelhos.paginaLink(ctx, mLink[1], url.searchParams.get('acao'));
          return enviarHtml(res, r.status, r.html);
        }
        if (req.method === 'POST') {
          const form = await lerFormulario(req);
          const r = aparelhos.acaoLink(ctx, mLink[1], form.get('acao'));
          return enviarHtml(res, r.status, r.html);
        }
        falha(405, 'Método não permitido.', 'METODO_INVALIDO');
      }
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
      if (e instanceof ErroHttp) return enviarJson(res, e.status, { ...(e.dados || {}), erro: e.message, codigo: e.codigo });
      console.error('Erro interno:', e);
      return enviarJson(res, 500, { erro: 'Erro interno no servidor.', codigo: 'ERRO_INTERNO' });
    }
  }

  const server = http.createServer((req, res) => { tratar(req, res); });
  // Links dos e-mails: URL_PUBLICA; sem ela (desenvolvimento), o endereço local em que a nuvem está escutando.
  ctx.urlPublica = () => config.urlPublica || `http://localhost:${(server.address() && server.address().port) || config.porta}`;
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;

  function rodarRetencao() {
    try { codigos.limparVencidos(ctx); } catch (e) { console.error('Falha ao limpar códigos vencidos:', e.message); }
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

module.exports = { criarNuvem, lerConfig, pastaEmDiscoSeparado };
