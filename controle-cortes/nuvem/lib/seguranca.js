'use strict';
// Segurança da conta (QA 17): e-mail da empresa (cadastro com código, e-mail pendente de contas antigas, troca de
// e-mail) e "Esqueci minha senha". Computadores (aprovação, principal) ficam em aparelhos.js; PIN em pin.js.

const crypto = require('node:crypto');
const cripto = require('./cripto');
const { transacao } = require('./db');
const { falha, texto, validarUsuario, validarSenha, validarDevice, validarEmail, mascararEmail } = require('./util');
const auth = require('./auth');
const cod = require('./codigos');
const { modelos } = require('./modelos-email');

const EMAIL_PENDENTE_TTL_MS = 30 * 60_000;
const MAX_ENVIOS = 5; // códigos reenviados para o mesmo cadastro/pedido

/** Envia e espera (com o prazo do carteiro). Falha → 502 ERRO_EMAIL. */
const enviar = (ctx, para, msg) => ctx.email.enviar({ para, ...msg });
/** Envia sem esperar (avisos; recuperação de senha, para a resposta não depender de o usuário existir). */
const enviarAoFundo = (ctx, para, msg) => { ctx.email.enviar({ para, ...msg }).catch(() => { /* já registrado (sem conteúdo) */ }); };

const contaPorId = (ctx, id) => ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(id);
/** Limite por endereço de destino: ninguém usa a nuvem para encher a caixa de outra pessoa. */
const limitarDestino = (ctx, email) => ctx.limites.emailDestino('d:' + email.toLowerCase());

// ===================================================================== cadastro com código

/**
 * POST /v1/registrar {nome, usuario, senha, email, device_id, device_nome, device_so?}
 * → {cadastro_id, email_mascarado, expira_em}. A conta só é criada em /v1/registrar/confirmar (código do e-mail).
 */
async function registrar(ctx, corpo) {
  const nome = texto(corpo.nome, 'o nome da conta', { min: 1, max: 80 });
  const usuario = validarUsuario(corpo.usuario);
  const senha = validarSenha(corpo.senha);
  const email = validarEmail(corpo.email);
  const { deviceId, deviceNome, deviceSo } = validarDevice(corpo.device_id, corpo.device_nome, corpo.device_so);
  const db = ctx.db;
  // O usuário não é segredo (é o login): dizer que já existe evita a pessoa esperar um código à toa.
  if (db.prepare('SELECT 1 FROM contas WHERE usuario = ?').get(usuario)) falha(409, 'Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE');
  limitarDestino(ctx, email);
  const senhaHash = await cripto.hashSenhaAsync(senha);
  const id = crypto.randomUUID();
  const codigo = cod.gerarCodigo();
  const expira = ctx.agora().getTime() + cod.CODIGO_TTL_MS;
  db.prepare(`INSERT INTO cadastros_pendentes (id, nome, usuario, senha_hash, email, device_id, device_nome, device_so, codigo_hash, expira_em, criado_em)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, nome, usuario, senhaHash, email, deviceId, deviceNome, deviceSo, cod.hashCodigo(ctx, id, codigo), expira, ctx.agora().toISOString());
  try {
    await enviar(ctx, email, modelos.codigoCadastro({ codigo, usuario }));
  } catch (e) {
    db.prepare('DELETE FROM cadastros_pendentes WHERE id = ?').run(id);
    throw e;
  }
  return { cadastro_id: id, email_mascarado: mascararEmail(email), expira_em: new Date(expira).toISOString() };
}

function lerCadastro(ctx, corpo) {
  const id = typeof corpo.cadastro_id === 'string' && /^[0-9a-f-]{36}$/i.test(corpo.cadastro_id) ? corpo.cadastro_id : '';
  const c = id ? ctx.db.prepare('SELECT * FROM cadastros_pendentes WHERE id = ?').get(id) : null;
  // Outro computador não confirma (nem reenvia) o cadastro deste.
  if (!c || c.device_id !== corpo.device_id) falha(404, 'Cadastro não encontrado ou vencido. Comece o cadastro de novo.', 'CADASTRO_INVALIDO');
  return c;
}

/** POST /v1/registrar/confirmar {cadastro_id, codigo, device_id} → Sessão (conta criada; este computador = principal). */
function confirmarCadastro(ctx, corpo) {
  const codigo = cod.validarFormatoCodigo(corpo.codigo);
  lerCadastro(ctx, corpo);
  return cod.comCodigo(ctx, {
    tabela: 'cadastros_pendentes', codigo,
    ler: () => ctx.db.prepare('SELECT * FROM cadastros_pendentes WHERE id = ?').get(corpo.cadastro_id),
  }, (c) => {
    const db = ctx.db;
    if (db.prepare('SELECT 1 FROM contas WHERE usuario = ?').get(c.usuario)) falha(409, 'Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE');
    const agoraIso = ctx.agora().toISOString();
    const conta = { id: crypto.randomUUID(), nome: c.nome, usuario: c.usuario, status: 'pendente', pago_ate: null, super_admin: 0 };
    db.prepare(`INSERT INTO contas (id, nome, usuario, senha_hash, status, criado_em, ultimo_acesso, email, email_verificado_em)
                VALUES (?, ?, ?, ?, 'pendente', ?, ?, ?, ?)`).run(conta.id, c.nome, c.usuario, c.senha_hash, agoraIso, agoraIso, c.email, agoraIso);
    const contaDb = contaPorId(ctx, conta.id);
    // O 1º computador foi aprovado pela confirmação do e-mail e vira o principal.
    const ap = auth.aprovarAparelho(ctx, contaDb, { deviceId: c.device_id, deviceNome: c.device_nome, deviceSo: c.device_so });
    return auth.abrirSessaoLogin(ctx, contaDb, ap);
  });
}

/** POST /v1/registrar/reenviar {cadastro_id, device_id} → {email_mascarado, expira_em} (código novo; o anterior para de valer). */
async function reenviarCadastro(ctx, corpo) {
  const c = lerCadastro(ctx, corpo);
  if (c.envios >= MAX_ENVIOS) falha(429, 'Muitos códigos pedidos para este cadastro. Comece o cadastro de novo mais tarde.', 'MUITAS_TENTATIVAS');
  limitarDestino(ctx, c.email);
  const codigo = cod.gerarCodigo();
  const expira = ctx.agora().getTime() + cod.CODIGO_TTL_MS;
  ctx.db.prepare('UPDATE cadastros_pendentes SET codigo_hash = ?, tentativas = 0, envios = envios + 1, expira_em = ? WHERE id = ?')
    .run(cod.hashCodigo(ctx, c.id, codigo), expira, c.id);
  await enviar(ctx, c.email, modelos.codigoCadastro({ codigo, usuario: c.usuario }));
  return { email_mascarado: mascararEmail(c.email), expira_em: new Date(expira).toISOString() };
}

// ===================================================================== e-mail pendente (contas antigas)

/**
 * Conta sem e-mail confirmado, senha certa no login: 403 EMAIL_PENDENTE com um token (30 min, uso único, só o hash
 * fica no banco) para informar e confirmar o e-mail. Lança sempre.
 */
function exigirEmailPendente(ctx, conta, device) {
  const token = cod.gerarToken();
  const expira = ctx.agora().getTime() + EMAIL_PENDENTE_TTL_MS;
  transacao(ctx.db, () => {
    ctx.db.prepare("DELETE FROM codigos WHERE conta_id = ? AND finalidade = 'email_pendente'").run(conta.id);
    ctx.db.prepare(`INSERT INTO codigos (id, conta_id, finalidade, alvo, codigo_hash, expira_em, dados, criado_em)
                    VALUES (?, ?, 'email_pendente', ?, '', ?, ?, ?)`)
      .run(crypto.randomUUID(), conta.id, cod.sha256(token), expira,
        JSON.stringify({ device_id: device.deviceId, device_nome: device.deviceNome, device_so: device.deviceSo || '', senha_ref: conta.senha_hash }),
        ctx.agora().toISOString());
  });
  falha(403, 'Esta conta ainda não tem um e-mail confirmado. Informe o e-mail da empresa para continuar.', 'EMAIL_PENDENTE',
    { token_email: token, expira_em: new Date(expira).toISOString() });
}

function lerEmailPendente(ctx, corpo) {
  const token = corpo.token_email;
  const linha = cod.tokenValido(token)
    ? ctx.db.prepare("SELECT * FROM codigos WHERE finalidade = 'email_pendente' AND alvo = ?").get(cod.sha256(token)) : null;
  const dados = linha && linha.dados ? JSON.parse(linha.dados) : null;
  const conta = linha ? contaPorId(ctx, linha.conta_id) : null;
  if (!linha || !dados || dados.device_id !== corpo.device_id || !conta || conta.senha_hash !== dados.senha_ref
    || (!linha.codigo_hash && linha.expira_em <= ctx.agora().getTime())) {
    falha(400, 'O prazo para confirmar o e-mail acabou. Entre de novo com a senha.', 'TOKEN_INVALIDO');
  }
  return { linha, dados, conta };
}

/** POST /v1/email/pendente {token_email, device_id, email} → {email_mascarado, expira_em} (código no e-mail informado). */
async function informarEmailPendente(ctx, corpo) {
  const email = validarEmail(corpo.email);
  const { linha, dados, conta } = lerEmailPendente(ctx, corpo);
  if (linha.envios >= MAX_ENVIOS) falha(429, 'Muitos códigos pedidos. Entre de novo com a senha mais tarde.', 'MUITAS_TENTATIVAS');
  limitarDestino(ctx, email);
  const codigo = cod.gerarCodigo();
  const expira = ctx.agora().getTime() + cod.CODIGO_TTL_MS;
  ctx.db.prepare('UPDATE codigos SET codigo_hash = ?, tentativas = 0, envios = envios + 1, expira_em = ?, dados = ? WHERE id = ?')
    .run(cod.hashCodigo(ctx, linha.id, codigo), expira, JSON.stringify({ ...dados, email }), linha.id);
  await enviar(ctx, email, modelos.codigoEmail({ codigo, usuario: conta.usuario }));
  return { email_mascarado: mascararEmail(email), expira_em: new Date(expira).toISOString() };
}

/**
 * POST /v1/email/pendente/confirmar {token_email, device_id, codigo} → Sessão. Grava o e-mail como confirmado e
 * aprova este computador (vira o principal se a conta ainda não tem um).
 */
function confirmarEmailPendente(ctx, corpo) {
  const codigo = cod.validarFormatoCodigo(corpo.codigo);
  const { linha } = lerEmailPendente(ctx, corpo);
  return cod.comCodigo(ctx, {
    tabela: 'codigos', codigo,
    ler: () => ctx.db.prepare('SELECT * FROM codigos WHERE id = ?').get(linha.id),
  }, (l) => {
    const dados = JSON.parse(l.dados);
    const conta = contaPorId(ctx, l.conta_id);
    if (!conta || conta.senha_hash !== dados.senha_ref || !dados.email) falha(400, 'O prazo para confirmar o e-mail acabou. Entre de novo com a senha.', 'TOKEN_INVALIDO');
    if (auth.aparelhoBloqueado(ctx, conta.id, dados.device_id)) falha(403, auth.MSG_BLOQUEADO, 'APARELHO_BLOQUEADO');
    ctx.db.prepare('UPDATE contas SET email = ?, email_verificado_em = ? WHERE id = ?').run(dados.email, ctx.agora().toISOString(), conta.id);
    const atual = contaPorId(ctx, conta.id);
    const ap = auth.aprovarAparelho(ctx, atual, { deviceId: dados.device_id, deviceNome: dados.device_nome, deviceSo: dados.device_so });
    return auth.abrirSessaoLogin(ctx, atual, ap);
  });
}

// ===================================================================== trocar o e-mail (computador principal)

function exigirPrincipal(eu) {
  if (!eu.aparelho.principal) falha(403, 'Só o computador principal da conta pode fazer isso.', 'SO_PRINCIPAL');
}

/**
 * POST /v1/conta/email {senha, email} → {email_mascarado, expira_em}. Só no computador principal, com a senha da
 * conta; o código vai para o e-mail NOVO. (Quem sabe a senha num computador da empresa não troca o e-mail da empresa
 * pelo dele para depois aprovar o PC de casa.) `limitarSenha` vem do app.js (senhas erradas por sessão).
 */
async function pedirTrocaEmail(ctx, eu, corpo, limitarSenha) {
  exigirPrincipal(eu);
  const email = validarEmail(corpo.email);
  await limitarSenha(() => cripto.conferirSenhaAsync(typeof corpo.senha === 'string' ? corpo.senha : '', eu.conta.senha_hash),
    () => falha(400, 'A senha está incorreta.', 'SENHA_INCORRETA'));
  if (eu.conta.email && eu.conta.email.toLowerCase() === email.toLowerCase()) falha(400, 'Esse já é o e-mail da conta.', 'DADOS_INVALIDOS');
  limitarDestino(ctx, email);
  const c = cod.novoCodigo(ctx, { contaId: eu.conta.id, finalidade: 'email_novo', dados: { email, senha_ref: eu.conta.senha_hash } });
  await enviar(ctx, email, modelos.codigoEmail({ codigo: c.codigo, usuario: eu.conta.usuario }));
  return { email_mascarado: mascararEmail(email), expira_em: c.expira_em };
}

/** POST /v1/conta/email/confirmar {codigo} → {conta}. Avisa o e-mail ANTIGO. */
function confirmarTrocaEmail(ctx, eu, corpo) {
  exigirPrincipal(eu);
  const codigo = cod.validarFormatoCodigo(corpo.codigo);
  const antigo = eu.conta.email;
  const dados = cod.usarCodigo(ctx, { contaId: eu.conta.id, finalidade: 'email_novo', codigo }, (d) => {
    if (d.senha_ref !== contaPorId(ctx, eu.conta.id).senha_hash) falha(400, 'A senha da conta mudou. Peça a troca de e-mail de novo.', 'CODIGO_INCORRETO');
    ctx.db.prepare('UPDATE contas SET email = ?, email_verificado_em = ? WHERE id = ?').run(d.email, ctx.agora().toISOString(), eu.conta.id);
    // O que já foi mandado para o e-mail ANTIGO para de valer (QA 20): quem trocou o e-mail porque a caixa antiga
    // vazou não pode ver um "Permitir" ou um código de senha/PIN ainda chegando lá ser usado depois da troca.
    cod.cancelarEnviados(ctx, eu.conta.id, { finalidades: ['senha', 'pin'] });
    return d;
  });
  if (antigo && antigo.toLowerCase() !== dados.email.toLowerCase()) {
    enviarAoFundo(ctx, antigo, modelos.avisoEmailTrocado({ usuario: eu.conta.usuario, novoMascarado: mascararEmail(dados.email), quando: ctx.agora() }));
  }
  return { conta: auth.contaPublica(ctx, contaPorId(ctx, eu.conta.id)) };
}

// ===================================================================== esqueci minha senha

/**
 * E-mail mascarado "de mentira" (sempre o mesmo para o mesmo usuário inexistente): a resposta de quem não existe tem a
 * mesma cara da de quem existe. Não é perfeito (o cadastro já diz se o usuário existe — ele não é segredo); o que se
 * protege aqui é o e-mail da empresa e a uniformidade da resposta.
 */
function mascaraFalsa(ctx, usuario) {
  const h = crypto.createHmac('sha256', ctx.segredo).update('mascara:' + usuario.toLowerCase()).digest();
  const letras = 'abcdefghijklmnopqrstuvwxyz';
  const dominios = ['gmail.com', 'gmail.com', 'gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com.br'];
  return `${letras[h[0] % 26]}***@${dominios[h[1] % dominios.length]}`;
}

const MSG_ESQUECI = 'Se o usuário existir e tiver e-mail confirmado, enviamos um código para o e-mail da conta.';

/** POST /v1/senha/esqueci {usuario} → sempre {ok, email_mascarado, mensagem, expira_em}. O envio é em segundo plano. */
function esqueciSenha(ctx, corpo) {
  const usuario = typeof corpo.usuario === 'string' ? corpo.usuario.trim() : '';
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(usuario)) falha(400, 'Usuário inválido.', 'DADOS_INVALIDOS');
  const conta = ctx.db.prepare('SELECT * FROM contas WHERE usuario = ?').get(usuario);
  const expira = new Date(ctx.agora().getTime() + cod.CODIGO_TTL_MS).toISOString();
  if (!conta || !conta.email || !conta.email_verificado_em) {
    return { ok: true, email_mascarado: mascaraFalsa(ctx, usuario), mensagem: MSG_ESQUECI, expira_em: expira };
  }
  // Limite por conta (silencioso: a resposta é a mesma; só não manda outro e-mail).
  let podeEnviar = true;
  try { ctx.limites.emailConta('s:' + conta.id); limitarDestino(ctx, conta.email); } catch { podeEnviar = false; }
  if (podeEnviar) {
    const c = cod.novoCodigo(ctx, { contaId: conta.id, finalidade: 'senha' });
    enviarAoFundo(ctx, conta.email, modelos.codigoSenha({ codigo: c.codigo, usuario: conta.usuario }));
  }
  return { ok: true, email_mascarado: mascararEmail(conta.email), mensagem: MSG_ESQUECI, expira_em: expira };
}

/**
 * POST /v1/senha/redefinir {usuario, codigo, nova} → {ok}. Código errado, vencido ou usuário inexistente: a MESMA
 * resposta (CODIGO_INCORRETO, sem tentativas restantes). Senha nova → TODAS as sessões de todos os computadores
 * são encerradas (inclusive "manter conectado"); as vagas de uso são liberadas.
 */
async function redefinirSenha(ctx, corpo) {
  const usuario = typeof corpo.usuario === 'string' ? corpo.usuario.trim() : '';
  const codigo = cod.validarFormatoCodigo(corpo.codigo);
  const nova = validarSenha(corpo.nova);
  const conta = /^[A-Za-z0-9._-]{3,40}$/.test(usuario) ? ctx.db.prepare('SELECT * FROM contas WHERE usuario = ?').get(usuario) : null;
  // 1º confere e consome o código (a tentativa fica gravada); só então o scrypt da senha nova (quem chuta códigos não
  // faz o servidor calcular hash nenhum).
  cod.usarCodigo(ctx, { contaId: conta ? conta.id : null, finalidade: 'senha', codigo, detalhar: false });
  const hash = await cripto.hashSenhaAsync(nova);
  transacao(ctx.db, () => {
    ctx.db.prepare('UPDATE contas SET senha_hash = ? WHERE id = ?').run(hash, conta.id);
    ctx.db.prepare('UPDATE sessoes SET revogado = 1 WHERE conta_id = ?').run(conta.id);
    ctx.db.prepare('UPDATE aparelhos SET em_uso_ate = NULL, familia_pendente = NULL WHERE conta_id = ?').run(conta.id);
    // Pedidos de computador novo feitos com a senha antiga não valem mais — nem os links já mandados (QA 20: inclusive
    // "trocar o computador principal", pedido por uma sessão que acabou de cair).
    cod.cancelarEnviados(ctx, conta.id);
  });
  enviarAoFundo(ctx, conta.email, modelos.avisoSenhaTrocada({ usuario: conta.usuario, quando: ctx.agora() }));
  return { ok: true };
}

module.exports = {
  registrar, confirmarCadastro, reenviarCadastro,
  exigirEmailPendente, informarEmailPendente, confirmarEmailPendente,
  pedirTrocaEmail, confirmarTrocaEmail, exigirPrincipal,
  esqueciSenha, redefinirSenha, mascaraFalsa, enviar, enviarAoFundo, limitarDestino, MSG_ESQUECI,
};
