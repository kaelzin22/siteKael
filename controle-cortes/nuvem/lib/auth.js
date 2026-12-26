'use strict';
// Autenticação (v3): a CONTA faz login (usuario + senha). Registrar, entrar, renovar, sair,
// conferência do access token, regra de licença e emissão da licença assinada.

const crypto = require('node:crypto');
const cripto = require('./cripto');
const licenca = require('./licenca');
const { transacao } = require('./db');
const {
  falha, texto, validarUsuario, validarSenha, validarDevice, hojeBrasil, fimDoDiaBrasil, diasEntre,
} = require('./util');

const ACCESS_TTL_S = 15 * 60;                   // 15 minutos
const REFRESH_TTL_MS = 60 * 24 * 3600 * 1000;   // 60 dias
const GRACA_REUSO_MS = 30 * 1000;               // reenvio do mesmo refresh logo após rotação (rede caiu na resposta)
const LIMITE_APARELHOS = 5;   // computadores com a conta (cadastrados)
const LIMITE_EM_USO = 3;      // computadores USANDO a conta ao mesmo tempo
// Teste grátis dado pelo admin (aba Clientes): só estas opções, em horas.
const OPCOES_TESTE_HORAS = [24, 48, 72];
const MSG_TESTE_ACABOU = 'Seu teste grátis acabou. Agora assine para continuar usando.';
const USO_TTL_MS = 3 * 60_000; // sem sincronizar por 3 min (desligou, caiu a internet) = deixou de usar
const LICENCA_ADMIN_MS = 30 * 86400_000;

// Hash "de mentira" para conferir senha mesmo quando o usuário não existe (tempo parecido).
let hashFalso = null;
const obterHashFalso = () => (hashFalso ||= cripto.hashSenha(crypto.randomBytes(16).toString('hex')));

// ---------- licença ----------

/**
 * Situação de acesso da conta AGORA (relógio da nuvem). Decide só pelo banco.
 * - pago: status 'ativa' e hoje (Brasília) ≤ pago_ate (sem tolerância);
 * - teste: teste grátis do admin valendo (agora < teste_ate, com hora) e a conta não está bloqueada ('cancelada');
 * - ativa = super admin, pago ou teste;
 * - validoAteMs: fim do acesso (o maior entre o fim do dia pago e o fim do teste) — vira o valido_ate da licença;
 * - emTeste: o acesso vem do teste (não pagou, ou o teste vai além do período pago);
 * - testeAcabou: sem acesso, não bloqueada, e o último acesso que a conta teve foi o teste (não pagou depois dele).
 */
function situacaoAcesso(conta, agora) {
  const agoraMs = agora.getTime();
  const hoje = hojeBrasil(agora);
  const vazio = { hoje, pago: false, teste: false, ativa: false, validoAteMs: null, emTeste: false, testeAcabou: false, testeAteMs: null };
  if (!conta) return vazio;
  if (conta.super_admin) return { ...vazio, ativa: true, validoAteMs: agoraMs + LICENCA_ADMIN_MS };
  const pago = conta.status === 'ativa' && !!conta.pago_ate && hoje <= conta.pago_ate;
  const fimPagoMs = pago ? fimDoDiaBrasil(conta.pago_ate).getTime() : null;
  const t = conta.teste_ate ? Date.parse(conta.teste_ate) : NaN;
  const testeAteMs = Number.isFinite(t) ? t : null;
  const teste = testeAteMs != null && conta.status !== 'cancelada' && agoraMs < testeAteMs;
  const ativa = pago || teste;
  const validoAteMs = ativa ? Math.max(fimPagoMs ?? -Infinity, teste ? testeAteMs : -Infinity) : null;
  const emTeste = teste && (fimPagoMs == null || testeAteMs > fimPagoMs);
  const fimUltimoPagoMs = conta.pago_ate ? fimDoDiaBrasil(conta.pago_ate).getTime() : null;
  const testeAcabou = !ativa && conta.status !== 'cancelada' && testeAteMs != null && testeAteMs <= agoraMs
    && (fimUltimoPagoMs == null || fimUltimoPagoMs < testeAteMs);
  return { hoje, pago, teste, ativa, validoAteMs, emTeste, testeAcabou, testeAteMs };
}

/** Regra única do servidor: a conta pode usar cortes/sync/perfis agora? (pago em dia ou teste grátis valendo) */
function licencaAtiva(conta, agora) {
  return situacaoAcesso(conta, agora).ativa;
}

/** Status mostrado: conta 'ativa' com pago_ate vencido aparece como 'atrasada' mesmo antes da rotina rodar. */
function statusEfetivo(conta, hoje) {
  if (conta.super_admin) return 'ativa';
  if (conta.status === 'ativa' && (!conta.pago_ate || conta.pago_ate < hoje)) return 'atrasada';
  return conta.status;
}

/** Dias até o vencimento (0 = vence hoje; nunca negativo). null sem pago_ate ou para o super admin. */
function diasRestantes(conta, hoje) {
  if (conta.super_admin || !conta.pago_ate) return null;
  return Math.max(0, diasEntre(hoje, conta.pago_ate));
}

function emitirLicencaPara(ctx, conta, deviceId) {
  const agora = ctx.agora();
  const s = situacaoAcesso(conta, agora);
  // Ativa: até o fim do acesso (fim do dia pago às 23:59:59 de Brasília, ou o instante exato do fim do teste grátis).
  // Inativa: já expirada.
  const validoAte = s.ativa ? new Date(s.validoAteMs) : agora;
  return licenca.emitirLicenca({
    conta_id: conta.id,
    perfil_id: null,
    device_id: deviceId,
    status: statusEfetivo(conta, s.hoje),
    valido_ate: validoAte.toISOString(),
    emitido_em: agora.toISOString(),
    // Assinado junto: o app sabe, mesmo sem internet, que esta licença vem do teste grátis (e, vencida, que foi o
    // teste que acabou — mensagem própria). Não muda nada no bloqueio.
    ...(s.emTeste || s.testeAcabou ? { teste: true } : {}),
  }, ctx.chaves.chavePrivada);
}

function contaPublica(ctx, c) {
  const s = situacaoAcesso(c, ctx.agora());
  return {
    id: c.id,
    nome: c.nome,
    usuario: c.usuario,
    status: statusEfetivo(c, s.hoje),
    pago_ate: c.super_admin ? null : c.pago_ate || null,
    dias_restantes: diasRestantes(c, s.hoje),
    licenca_ativa: s.ativa,
    super_admin: !!c.super_admin,
    ...camposTeste(c, s),
  };
}

/** Campos do teste grátis mostrados ao app e ao admin. */
function camposTeste(c, s) {
  return {
    teste_ate: !c.super_admin && s.testeAteMs != null ? new Date(s.testeAteMs).toISOString() : null,
    em_teste: s.emTeste,
    teste_acabou: s.testeAcabou,
  };
}

const perfisDaConta = (ctx, contaId) =>
  ctx.db.prepare('SELECT id, nome FROM perfis WHERE conta_id = ? ORDER BY criado_em, nome').all(contaId)
    .map((p) => ({ id: p.id, nome: p.nome }));

// ---------- sessão ----------

/** `pai` = hash do refresh apresentado na renovação que criou este (null no login). */
function novoRefresh(ctx, familia, contaId, aparelhoId, pai = null) {
  const token = cripto.gerarTokenOpaco();
  ctx.db.prepare(`INSERT INTO sessoes (token_hash, familia, conta_id, aparelho_id, criado_em, expira_em, pai)
                  VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(cripto.hashToken(token), familia, contaId, aparelhoId, ctx.agora().toISOString(), ctx.agora().getTime() + REFRESH_TTL_MS, pai);
  return token;
}

/** Sessão = {access_token, refresh_token, access_expira_em, conta, perfis, licenca}. */
function montarSessao(ctx, { conta, aparelho, familia, refreshToken }) {
  const access = cripto.gerarAccessToken({ c: conta.id, a: aparelho.id, f: familia }, ctx.segredo, ACCESS_TTL_S);
  return {
    access_token: access,
    access_expira_em: new Date(Date.now() + ACCESS_TTL_S * 1000).toISOString(),
    refresh_token: refreshToken,
    conta: contaPublica(ctx, conta),
    perfis: perfisDaConta(ctx, conta.id),
    licenca: emitirLicencaPara(ctx, conta, aparelho.device_id),
  };
}

function abrirSessao(ctx, conta, aparelho, familia = crypto.randomUUID()) {
  const refreshToken = novoRefresh(ctx, familia, conta.id, aparelho.id);
  return montarSessao(ctx, { conta, aparelho, familia, refreshToken });
}

/** Primeiro uso da sessão aberta no último login deste computador: encerra as sessões anteriores dele. */
function confirmarFamilia(ctx, aparelho, familia) {
  if (!aparelho || aparelho.familia_pendente !== familia) return;
  ctx.db.prepare('UPDATE sessoes SET revogado = 1 WHERE aparelho_id = ? AND familia <> ? AND revogado = 0').run(aparelho.id, familia);
  ctx.db.prepare('UPDATE aparelhos SET familia_pendente = NULL WHERE id = ? AND familia_pendente = ?').run(aparelho.id, familia);
}

const revogarFamilia = (ctx, familia) => ctx.db.prepare('UPDATE sessoes SET revogado = 1 WHERE familia = ?').run(familia);

/** Encontra ou cria o aparelho da conta, respeitando o limite de 5 (super admin não tem limite). */
function garantirAparelho(ctx, conta, deviceId, deviceNome) {
  const db = ctx.db;
  const agoraIso = ctx.agora().toISOString();
  const existente = db.prepare('SELECT * FROM aparelhos WHERE conta_id = ? AND device_id = ?').get(conta.id, deviceId);
  if (existente) {
    db.prepare('UPDATE aparelhos SET nome = ?, ultimo_acesso = ? WHERE id = ?').run(deviceNome, agoraIso, existente.id);
    return { ...existente, nome: deviceNome };
  }
  const total = db.prepare('SELECT COUNT(*) AS n FROM aparelhos WHERE conta_id = ?').get(conta.id).n;
  if (total >= LIMITE_APARELHOS && !conta.super_admin) {
    falha(403, `Esta conta já está em ${LIMITE_APARELHOS} computadores. Remova um deles em Configurações → Computadores, em um dos outros computadores.`, 'LIMITE_APARELHOS');
  }
  const aparelho = { id: crypto.randomUUID(), conta_id: conta.id, device_id: deviceId, nome: deviceNome, criado_em: agoraIso, ultimo_acesso: agoraIso };
  db.prepare('INSERT INTO aparelhos (id, conta_id, device_id, nome, criado_em, ultimo_acesso) VALUES (?, ?, ?, ?, ?, ?)')
    .run(aparelho.id, conta.id, deviceId, deviceNome, agoraIso, agoraIso);
  return aparelho;
}

const marcarAcesso = (ctx, conta) => {
  ctx.db.prepare('UPDATE contas SET ultimo_acesso = ? WHERE id = ?').run(ctx.agora().toISOString(), conta.id);
};

// ---------- rotas públicas ----------

/** {nome, usuario, senha, device_id, device_nome} → conta 'pendente' (sem perfis) + aparelho → Sessão. */
async function registrar(ctx, corpo) {
  const nome = texto(corpo.nome, 'o nome da conta', { min: 1, max: 80 });
  const usuario = validarUsuario(corpo.usuario);
  const senha = validarSenha(corpo.senha);
  const { deviceId, deviceNome } = validarDevice(corpo.device_id, corpo.device_nome);
  const db = ctx.db;
  const existe = () => {
    if (db.prepare('SELECT 1 FROM contas WHERE usuario = ?').get(usuario)) falha(409, 'Esse usuário já existe. Escolha outro.', 'USUARIO_EXISTE');
  };
  existe();
  const senhaHash = await cripto.hashSenhaAsync(senha); // lento: fora da transação e sem travar o servidor
  return transacao(db, () => {
    existe();
    const agoraIso = ctx.agora().toISOString();
    const conta = { id: crypto.randomUUID(), nome, usuario, status: 'pendente', pago_ate: null, super_admin: 0 };
    db.prepare(`INSERT INTO contas (id, nome, usuario, senha_hash, status, criado_em, ultimo_acesso)
                VALUES (?, ?, ?, ?, 'pendente', ?, ?)`).run(conta.id, nome, usuario, senhaHash, agoraIso, agoraIso);
    const aparelho = garantirAparelho(ctx, conta, deviceId, deviceNome);
    return abrirSessao(ctx, conta, aparelho);
  });
}

/** {usuario, senha, device_id, device_nome} → Sessão. Sempre com senha. */
async function entrar(ctx, corpo) {
  const usuario = typeof corpo.usuario === 'string' ? corpo.usuario.trim() : '';
  const senha = typeof corpo.senha === 'string' ? corpo.senha : '';
  const { deviceId, deviceNome } = validarDevice(corpo.device_id, corpo.device_nome);
  const conta = usuario.length <= 40 ? ctx.db.prepare('SELECT * FROM contas WHERE usuario = ?').get(usuario) : null;
  const ok = await cripto.conferirSenhaAsync(senha, conta ? conta.senha_hash : obterHashFalso());
  if (!conta || !ok) falha(401, 'Usuário ou senha incorretos.', 'SENHA_INCORRETA');
  return transacao(ctx.db, () => {
    // Relê a conta: a senha pode ter sido trocada enquanto esta era conferida (a antiga não abre mais).
    const atual = ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(conta.id);
    if (!atual || atual.senha_hash !== conta.senha_hash) falha(401, 'Usuário ou senha incorretos.', 'SENHA_INCORRETA');
    const aparelho = garantirAparelho(ctx, atual, deviceId, deviceNome);
    // Um computador = uma sessão: a sessão aberta agora, ao ser USADA pela primeira vez, encerra as anteriores
    // DESTE computador (confirmarFamilia). Sem isso, a pasta do app copiada para outros PCs (mesmo device_id)
    // faria todos contarem como um só computador e furarem os limites de 5 cadastrados / 3 em uso — assim um
    // derruba o outro. Só no primeiro uso (e não aqui) porque a resposta do login pode se perder na rede: o
    // programa continua com a sessão antiga e não pode ser desconectado por uma sessão que nunca recebeu.
    // A sessão pendente anterior (login nunca usado) é encerrada: senão um login jogado fora "tirava a vez"
    // dela e ela ficava viva sem nunca derrubar as outras (clone e original online juntos). Ela nunca foi
    // usada, então não é a do programa — exceto se a resposta deste login também se perder (raro: entra de novo).
    if (aparelho.familia_pendente) revogarFamilia(ctx, aparelho.familia_pendente);
    const familia = crypto.randomUUID();
    ctx.db.prepare('UPDATE aparelhos SET familia_pendente = ? WHERE id = ?').run(familia, aparelho.id);
    marcarAcesso(ctx, atual);
    return abrirSessao(ctx, atual, aparelho, familia);
  });
}

function renovar(ctx, corpo) {
  const token = corpo.refresh_token;
  const deviceId = corpo.device_id;
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token) || typeof deviceId !== 'string') {
    falha(401, 'Sessão inválida. Entre novamente.', 'SESSAO_INVALIDA');
  }
  const db = ctx.db;
  const r = transacao(db, () => {
    const s = db.prepare('SELECT * FROM sessoes WHERE token_hash = ?').get(cripto.hashToken(token));
    if (!s || s.revogado) falha(401, 'Sessão encerrada. Entre novamente.', 'SESSAO_INVALIDA');
    const agoraMs = ctx.agora().getTime();
    if (s.substituido_em != null) {
      // Token antigo usado de novo. Logo após a rotação aceitamos (a resposta pode ter se perdido na rede).
      // Depois disso, só é aceito se o token ATUAL da família foi criado apresentando ESTE token e ainda não
      // foi usado: a resposta da renovação se perdeu e o computador está tentando de novo (quantas vezes for).
      // Qualquer outro caso é roubo e revoga a família inteira — inclusive um token que foi substituído sem
      // nunca ter sido apresentado (o ladrão renovou com um token anterior e o dono chega com o dele): sem
      // isso, ladrão e dono alternando renovações nunca seriam detectados.
      // Exceção: "irmão" criado na janela de graça (o mesmo token foi apresentado duas vezes quase juntas e o
      // computador guardou a resposta da primeira) — o atual é filho do mesmo pai e nasceu logo depois deste.
      const atual = db.prepare('SELECT pai, criado_em FROM sessoes WHERE familia = ? AND substituido_em IS NULL AND revogado = 0 LIMIT 1').get(s.familia);
      const respostaPerdida = !!atual && atual.pai === s.token_hash;
      const irmao = !!atual && s.pai != null && atual.pai === s.pai
        && Date.parse(atual.criado_em) - Date.parse(s.criado_em) <= GRACA_REUSO_MS;
      if (agoraMs - s.substituido_em > GRACA_REUSO_MS && !respostaPerdida && !irmao) {
        revogarFamilia(ctx, s.familia);
        return { erroDepois: ['Sessão encerrada por segurança. Entre novamente.', 'SESSAO_REVOGADA'] };
      }
    }
    if (s.expira_em < agoraMs) falha(401, 'Sessão expirada. Entre novamente.', 'SESSAO_INVALIDA');
    const aparelho = db.prepare('SELECT * FROM aparelhos WHERE id = ?').get(s.aparelho_id);
    if (!aparelho || aparelho.device_id !== deviceId) {
      revogarFamilia(ctx, s.familia);
      return { erroDepois: ['Sessão inválida. Entre novamente.', 'SESSAO_INVALIDA'] };
    }
    const conta = db.prepare('SELECT * FROM contas WHERE id = ?').get(s.conta_id);
    confirmarFamilia(ctx, aparelho, s.familia);
    // Marca todos os tokens ainda atuais da família como substituídos e cria o novo.
    db.prepare('UPDATE sessoes SET substituido_em = ? WHERE familia = ? AND substituido_em IS NULL').run(agoraMs, s.familia);
    const refreshToken = novoRefresh(ctx, s.familia, conta.id, aparelho.id, s.token_hash);
    db.prepare('UPDATE aparelhos SET ultimo_acesso = ? WHERE id = ?').run(ctx.agora().toISOString(), aparelho.id);
    marcarAcesso(ctx, conta);
    return montarSessao(ctx, { conta, aparelho, familia: s.familia, refreshToken });
  });
  // A revogação precisa ser gravada (commit) antes de responder com erro.
  if (r.erroDepois) falha(401, r.erroDepois[0], r.erroDepois[1]);
  return r;
}

/** Revoga a sessão atual (pelo access token ou pelo refresh token enviado no corpo). */
function sair(ctx, req, corpo) {
  const eu = tentarAutenticar(ctx, req);
  if (eu) { revogarFamilia(ctx, eu.familia); liberarUsoDoAparelho(ctx, eu.aparelho.id); }
  else if (typeof corpo.refresh_token === 'string' && corpo.refresh_token.length <= 128) {
    const s = ctx.db.prepare('SELECT familia, aparelho_id FROM sessoes WHERE token_hash = ?').get(cripto.hashToken(corpo.refresh_token));
    if (s) { revogarFamilia(ctx, s.familia); liberarUsoDoAparelho(ctx, s.aparelho_id); }
  }
  return { ok: true };
}

// ---------- computadores usando a conta ao mesmo tempo ----------

const liberarUsoDoAparelho = (ctx, aparelhoId) => ctx.db.prepare('UPDATE aparelhos SET em_uso_ate = NULL WHERE id = ?').run(aparelhoId);

/**
 * Marca este computador como "usando a conta agora" (por USO_TTL_MS). Quem já está usando só renova.
 * Quem não estava só entra se houver menos de LIMITE_EM_USO OUTROS usando; senão 409 LIMITE_EM_USO.
 * Chamado em toda sincronização (GET/POST /v1/sync), que o programa faz a cada 30 s.
 */
function reservarUso(ctx, eu) {
  if (eu.conta.super_admin) return;
  const db = ctx.db;
  const agoraMs = ctx.agora().getTime();
  transacao(db, () => {
    const ap = db.prepare('SELECT em_uso_ate FROM aparelhos WHERE id = ? AND conta_id = ?').get(eu.aparelho.id, eu.conta.id);
    if (!ap) falha(401, 'Este computador foi desconectado da conta. Entre novamente.', 'NAO_AUTENTICADO');
    if (!(ap.em_uso_ate > agoraMs)) {
      const outros = db.prepare('SELECT COUNT(*) AS n FROM aparelhos WHERE conta_id = ? AND id <> ? AND em_uso_ate > ?')
        .get(eu.conta.id, eu.aparelho.id, agoraMs).n;
      if (outros >= LIMITE_EM_USO) {
        falha(409, `A conta já está sendo usada em ${LIMITE_EM_USO} computadores ao mesmo tempo. Feche o programa em um deles para usar aqui.`, 'LIMITE_EM_USO');
      }
    }
    db.prepare('UPDATE aparelhos SET em_uso_ate = ?, ultimo_acesso = ? WHERE id = ?')
      .run(agoraMs + USO_TTL_MS, new Date(agoraMs).toISOString(), eu.aparelho.id);
  });
}

/** DELETE /v1/uso: o programa foi fechado (ou saiu da conta) — libera a vaga na hora. */
function liberarUso(ctx, eu) {
  liberarUsoDoAparelho(ctx, eu.aparelho.id);
  return { ok: true };
}

// ---------- access token ----------

/** Confere o access token. Retorna {conta, aparelho, familia} (sempre lidos do banco) ou null. */
function tentarAutenticar(ctx, req) {
  const cab = String(req.headers.authorization || '');
  if (!cab.startsWith('Bearer ')) return null;
  const payload = cripto.verificarAccessToken(cab.slice(7).trim(), ctx.segredo);
  if (!payload || typeof payload.c !== 'string' || typeof payload.a !== 'string' || typeof payload.f !== 'string') return null;
  const db = ctx.db;
  // A família precisa continuar viva (sair, troca de senha e desconectar aparelho cortam na hora).
  const viva = db.prepare('SELECT 1 FROM sessoes WHERE familia = ? AND revogado = 0 AND aparelho_id = ? AND conta_id = ? LIMIT 1')
    .get(payload.f, payload.a, payload.c);
  if (!viva) return null;
  const conta = db.prepare('SELECT * FROM contas WHERE id = ?').get(payload.c);
  const aparelho = db.prepare('SELECT * FROM aparelhos WHERE id = ? AND conta_id = ?').get(payload.a, payload.c);
  if (!conta || !aparelho) return null;
  confirmarFamilia(ctx, aparelho, payload.f);
  return { conta, aparelho, familia: payload.f };
}

function autenticar(ctx, req) {
  const eu = tentarAutenticar(ctx, req);
  if (!eu) falha(401, 'Sessão expirada. Entre novamente.', 'NAO_AUTENTICADO');
  return eu;
}

/**
 * Bloqueia quem não tem assinatura em dia nem teste grátis valendo (decisão só pelo banco). Teste grátis que acabou:
 * o MESMO bloqueio (mesmo código), só a mensagem muda.
 */
function exigirLicenca(ctx, eu) {
  const s = situacaoAcesso(eu.conta, ctx.agora());
  if (!s.ativa) {
    falha(402, s.testeAcabou ? MSG_TESTE_ACABOU : 'Assinatura inativa. Regularize o pagamento para continuar.', 'ASSINATURA_INATIVA');
  }
}

/** Cria a conta do super admin se ainda não existir (com um perfil "Administrador"). */
function criarSuperAdmin(ctx, usuario, senha) {
  const db = ctx.db;
  if (db.prepare('SELECT 1 FROM contas WHERE usuario = ?').get(usuario)) return false;
  const agoraIso = ctx.agora().toISOString();
  const hash = cripto.hashSenha(senha);
  transacao(db, () => {
    const contaId = crypto.randomUUID();
    db.prepare(`INSERT INTO contas (id, nome, usuario, senha_hash, status, super_admin, observacao, criado_em)
                VALUES (?, 'Administrador', ?, ?, 'ativa', 1, 'Conta do administrador do sistema', ?)`)
      .run(contaId, usuario, hash, agoraIso);
    db.prepare('INSERT INTO perfis (id, conta_id, nome, nome_chave, criado_em) VALUES (?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), contaId, 'Administrador', 'administrador', agoraIso);
  });
  return true;
}

module.exports = {
  ACCESS_TTL_S, LIMITE_APARELHOS, LIMITE_EM_USO, USO_TTL_MS, OPCOES_TESTE_HORAS, MSG_TESTE_ACABOU, reservarUso, liberarUso,
  situacaoAcesso, licencaAtiva, camposTeste, statusEfetivo, diasRestantes, emitirLicencaPara, contaPublica, perfisDaConta,
  registrar, entrar, renovar, sair, autenticar, tentarAutenticar, exigirLicenca,
  abrirSessao, revogarFamilia, criarSuperAdmin, marcarAcesso,
};
