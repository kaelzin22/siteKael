'use strict';
// Computadores da conta (QA 17): aprovação por e-mail de computador novo, computador principal (lista, remove,
// bloqueia e desbloqueia os outros), troca do principal por e-mail e as páginas dos links dos e-mails.
//
// Links dos e-mails: o GET só MOSTRA a página com um botão; só o POST (o botão) age — leitores de link de e-mail
// (antivírus, prévia do Outlook/Gmail) que abrem o endereço sozinhos não aprovam nada. Token longo (32 bytes),
// uso único, 30 minutos, guardado só como hash.

const crypto = require('node:crypto');
const cripto = require('./cripto');
const { transacao } = require('./db');
const { falha, mascararEmail } = require('./util');
const auth = require('./auth');
const cod = require('./codigos');
const { modelos, esc, quandoBrasilia } = require('./modelos-email');

const PEDIDO_TTL_MS = cod.LINK_TTL_MS; // 30 min: o pedido vale o mesmo que o link
const MSG_AGUARDANDO = (m) => `Este computador ainda não foi aprovado. Enviamos um e-mail para ${m}: clique em "Permitir" no e-mail para liberar este computador.`;

const contaPorId = (ctx, id) => ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(id);
const link = (ctx, token, acao) => `${ctx.urlPublica()}/link/${token}${acao ? '?acao=' + acao : ''}`;

// ===================================================================== pedido de aprovação

/** Conta um e-mail nos dois limites (por conta e por computador) — só se os DOIS ainda permitem. */
function limitarEmailsAprovacao(ctx, chaveConta, chaveAparelho) {
  ctx.limites.aprovacaoConta.conferir(chaveConta);
  ctx.limites.aprovacaoAparelho.conferir(chaveAparelho);
  ctx.limites.aprovacaoConta(chaveConta);
  ctx.limites.aprovacaoAparelho(chaveAparelho);
}

async function mandarEmailAprovacao(ctx, conta, pedido) {
  limitarEmailsAprovacao(ctx, 'c:' + conta.id, 'a:' + conta.id + ':' + pedido.device_id);
  const { token } = cod.novoLink(ctx, { contaId: conta.id, tipo: 'aparelho', refId: pedido.id });
  await ctx.email.enviar({
    para: conta.email,
    ...modelos.aprovarAparelho({
      usuario: conta.usuario, nome: pedido.device_nome, so: pedido.device_so, quando: ctx.agora(),
      linkPermitir: link(ctx, token, 'permitir'), linkBloquear: link(ctx, token, 'bloquear'),
    }),
  });
}

/**
 * Login com a senha certa num computador que a conta ainda não aprovou: cria (ou reaproveita) o pedido, manda o
 * e-mail com Permitir/Bloquear e lança 403 APARELHO_AGUARDANDO {pedido_id, pedido_segredo, email_mascarado,
 * expira_em, email_enviado}. Um pedido ainda valendo para este computador é reaproveitado (sem outro e-mail; o
 * segredo é trocado: vale o do login mais recente).
 */
async function pedirAprovacao(ctx, conta, { deviceId, deviceNome, deviceSo }) {
  const db = ctx.db;
  const agora = ctx.agora().getTime();
  const segredo = cod.gerarToken();
  const mascara = mascararEmail(conta.email);
  const existente = db.prepare(`SELECT * FROM pedidos_aparelho WHERE conta_id = ? AND device_id = ? AND situacao = 'pendente' AND expira_em > ?
                                ORDER BY criado_em DESC LIMIT 1`).get(conta.id, deviceId, agora);
  if (existente && existente.senha_ref === conta.senha_hash) {
    db.prepare('UPDATE pedidos_aparelho SET segredo_hash = ? WHERE id = ?').run(cod.sha256(segredo), existente.id);
    falha(403, MSG_AGUARDANDO(mascara), 'APARELHO_AGUARDANDO', {
      pedido_id: existente.id, pedido_segredo: segredo, email_mascarado: mascara, expira_em: new Date(existente.expira_em).toISOString(), email_enviado: false,
    });
  }
  const pedido = {
    id: crypto.randomUUID(), device_id: deviceId, device_nome: deviceNome, device_so: deviceSo || '', expira_em: agora + PEDIDO_TTL_MS,
  };
  transacao(db, () => {
    db.prepare("DELETE FROM pedidos_aparelho WHERE conta_id = ? AND device_id = ? AND situacao = 'pendente'").run(conta.id, deviceId);
    db.prepare(`INSERT INTO pedidos_aparelho (id, conta_id, device_id, device_nome, device_so, segredo_hash, senha_ref, expira_em, criado_em)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(pedido.id, conta.id, deviceId, deviceNome, pedido.device_so, cod.sha256(segredo), conta.senha_hash, pedido.expira_em, ctx.agora().toISOString());
  });
  try {
    await mandarEmailAprovacao(ctx, conta, pedido);
  } catch (e) {
    db.prepare('DELETE FROM pedidos_aparelho WHERE id = ?').run(pedido.id);
    throw e;
  }
  falha(403, MSG_AGUARDANDO(mascara), 'APARELHO_AGUARDANDO', {
    pedido_id: pedido.id, pedido_segredo: segredo, email_mascarado: mascara, expira_em: new Date(pedido.expira_em).toISOString(), email_enviado: true,
  });
}

/** Pedido pelo id + segredo + device_id (o segredo só o computador que digitou a senha tem). */
function lerPedido(ctx, corpo) {
  const id = typeof corpo.pedido_id === 'string' && /^[0-9a-f-]{36}$/i.test(corpo.pedido_id) ? corpo.pedido_id : '';
  const p = id ? ctx.db.prepare('SELECT * FROM pedidos_aparelho WHERE id = ?').get(id) : null;
  if (!p || !cod.tokenValido(corpo.pedido_segredo) || !cod.mesmoHash(cod.sha256(corpo.pedido_segredo), p.segredo_hash) || p.device_id !== corpo.device_id) {
    falha(404, 'Pedido não encontrado. Entre de novo com a senha.', 'PEDIDO_INVALIDO');
  }
  return p;
}

/**
 * POST /v1/aparelhos/pedido {pedido_id, pedido_segredo, device_id} — o computador esperando consulta (a cada poucos
 * segundos). → {situacao: 'pendente', expira_em} | {situacao: 'aprovado', sessao} (uma vez só; o login termina aqui)
 * | {situacao: 'bloqueado'} | {situacao: 'expirado'} | {situacao: 'concluido'} (a sessão já foi entregue, ou a senha
 * foi trocada: entre de novo com a senha).
 */
function consultarPedido(ctx, corpo) {
  const p = lerPedido(ctx, corpo);
  const agora = ctx.agora().getTime();
  if (p.situacao === 'pendente') {
    return p.expira_em <= agora ? { situacao: 'expirado' } : { situacao: 'pendente', expira_em: new Date(p.expira_em).toISOString() };
  }
  if (p.situacao === 'bloqueado' || p.situacao === 'concluido') return { situacao: p.situacao };
  // Aprovado: entrega a sessão (uma vez), se nada mudou desde então.
  const r = transacao(ctx.db, () => {
    const atual = ctx.db.prepare('SELECT * FROM pedidos_aparelho WHERE id = ?').get(p.id);
    if (!atual || atual.situacao !== 'aprovado') return { situacao: atual ? atual.situacao : 'expirado' };
    ctx.db.prepare("UPDATE pedidos_aparelho SET situacao = 'concluido' WHERE id = ?").run(p.id);
    const conta = contaPorId(ctx, p.conta_id);
    const decidido = Date.parse(atual.decidido_em || '');
    if (!conta || conta.senha_hash !== p.senha_ref || !(agora - decidido <= PEDIDO_TTL_MS)) return { situacao: 'concluido' };
    if (auth.aparelhoBloqueado(ctx, conta.id, p.device_id)) return { situacao: 'bloqueado' };
    const ap = ctx.db.prepare('SELECT * FROM aparelhos WHERE conta_id = ? AND device_id = ? AND aprovado_em IS NOT NULL').get(conta.id, p.device_id);
    if (!ap) return { situacao: 'concluido' };
    return { situacao: 'aprovado', sessao: auth.abrirSessaoLogin(ctx, conta, ap) };
  });
  return r;
}

/** POST /v1/aparelhos/pedido/reenviar {pedido_id, pedido_segredo, device_id} → {email_mascarado, expira_em}. Link novo (o antigo para de valer). */
async function reenviarPedido(ctx, corpo) {
  const p = lerPedido(ctx, corpo);
  if (p.situacao !== 'pendente') falha(409, 'Este pedido já foi respondido. Entre de novo com a senha.', 'PEDIDO_INVALIDO');
  const conta = contaPorId(ctx, p.conta_id);
  if (!conta || conta.senha_hash !== p.senha_ref) falha(404, 'Pedido não encontrado. Entre de novo com a senha.', 'PEDIDO_INVALIDO');
  const expira = ctx.agora().getTime() + PEDIDO_TTL_MS;
  await mandarEmailAprovacao(ctx, conta, p);
  ctx.db.prepare('UPDATE pedidos_aparelho SET expira_em = ? WHERE id = ?').run(expira, p.id);
  return { email_mascarado: mascararEmail(conta.email), expira_em: new Date(expira).toISOString() };
}

// ===================================================================== computador principal

function exigirPrincipal(eu) {
  if (!eu.aparelho.principal) falha(403, 'Só o computador principal da conta pode fazer isso.', 'SO_PRINCIPAL');
}

const aparelhoParaLista = (a, eu, agoraMs) => ({
  id: a.id, nome: a.nome, so: a.so || '', criado_em: a.criado_em, ultimo_acesso: a.ultimo_acesso,
  em_uso: a.em_uso_ate > agoraMs, este: a.id === eu.aparelho.id, principal: !!a.principal, aprovado: !!a.aprovado_em,
});

/** GET /v1/aparelhos → o principal vê todos; os outros, só o próprio. */
function listar(ctx, eu) {
  const agoraMs = ctx.agora().getTime();
  const lista = eu.aparelho.principal
    ? ctx.db.prepare('SELECT * FROM aparelhos WHERE conta_id = ? ORDER BY criado_em').all(eu.conta.id)
    : [ctx.db.prepare('SELECT * FROM aparelhos WHERE id = ?').get(eu.aparelho.id)].filter(Boolean);
  return lista.map((a) => aparelhoParaLista(a, eu, agoraMs));
}

/** DELETE /v1/aparelhos/:id — o próprio computador (sai da conta) ou, no principal, qualquer outro. Sessões caem junto. */
function remover(ctx, eu, id) {
  if (String(id) !== eu.aparelho.id) exigirPrincipal(eu);
  const r = ctx.db.prepare('DELETE FROM aparelhos WHERE id = ? AND conta_id = ?').run(String(id), eu.conta.id);
  if (!r.changes) falha(404, 'Computador não encontrado.', 'NAO_ENCONTRADO');
  return { ok: true };
}

/** Põe o computador (device_id) na lista de bloqueados e apaga o cadastro e as sessões dele. Dentro de transação. */
function bloquearDevice(ctx, contaId, { deviceId, nome, so }) {
  const db = ctx.db;
  db.prepare(`INSERT INTO aparelhos_bloqueados (id, conta_id, device_id, nome, so, bloqueado_em) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT (conta_id, device_id) DO UPDATE SET nome = excluded.nome, so = excluded.so, bloqueado_em = excluded.bloqueado_em`)
    .run(crypto.randomUUID(), contaId, deviceId, nome, so || '', ctx.agora().toISOString());
  db.prepare('DELETE FROM aparelhos WHERE conta_id = ? AND device_id = ?').run(contaId, deviceId); // sessões em cascata
  db.prepare("UPDATE pedidos_aparelho SET situacao = 'bloqueado', decidido_em = ? WHERE conta_id = ? AND device_id = ? AND situacao IN ('pendente','aprovado')")
    .run(ctx.agora().toISOString(), contaId, deviceId);
}

/** POST /v1/aparelhos/:id/bloquear — só o principal; não bloqueia a si mesmo. */
function bloquear(ctx, eu, id) {
  exigirPrincipal(eu);
  if (String(id) === eu.aparelho.id) falha(400, 'O computador principal não pode bloquear a si mesmo.', 'DADOS_INVALIDOS');
  return transacao(ctx.db, () => {
    const a = ctx.db.prepare('SELECT * FROM aparelhos WHERE id = ? AND conta_id = ?').get(String(id), eu.conta.id);
    if (!a) falha(404, 'Computador não encontrado.', 'NAO_ENCONTRADO');
    bloquearDevice(ctx, eu.conta.id, { deviceId: a.device_id, nome: a.nome, so: a.so });
    return { ok: true };
  });
}

/** GET /v1/aparelhos/bloqueados → [{id, nome, so, bloqueado_em}] (só o principal). */
function listarBloqueados(ctx, eu) {
  exigirPrincipal(eu);
  return ctx.db.prepare('SELECT id, nome, so, bloqueado_em FROM aparelhos_bloqueados WHERE conta_id = ? ORDER BY bloqueado_em DESC').all(eu.conta.id);
}

/** DELETE /v1/aparelhos/bloqueados/:id — desbloquear (só o principal). Para voltar, o computador pede aprovação de novo. */
function desbloquear(ctx, eu, id) {
  exigirPrincipal(eu);
  const r = ctx.db.prepare('DELETE FROM aparelhos_bloqueados WHERE id = ? AND conta_id = ?').run(String(id), eu.conta.id);
  if (!r.changes) falha(404, 'Computador não encontrado.', 'NAO_ENCONTRADO');
  return { ok: true };
}

/**
 * POST /v1/aparelhos/principal {senha} → {email_mascarado, expira_em}. Outro computador aprovado pede para ser o
 * principal (o principal foi perdido/formatado): senha + link no e-mail da empresa (página com botão Confirmar).
 */
async function pedirPrincipal(ctx, eu, corpo, limitarSenha) {
  if (eu.aparelho.principal) falha(409, 'Este computador já é o principal.', 'JA_PRINCIPAL');
  await limitarSenha(() => cripto.conferirSenhaAsync(typeof corpo.senha === 'string' ? corpo.senha : '', eu.conta.senha_hash),
    () => falha(400, 'A senha está incorreta.', 'SENHA_INCORRETA'));
  const conta = contaPorId(ctx, eu.conta.id);
  if (!conta.email || !conta.email_verificado_em) falha(409, 'A conta não tem e-mail confirmado.', 'EMAIL_PENDENTE');
  limitarEmailsAprovacao(ctx, 'c:' + conta.id, 'p:' + eu.aparelho.id);
  const { token, expira_em } = cod.novoLink(ctx, { contaId: conta.id, tipo: 'principal', refId: eu.aparelho.id });
  await ctx.email.enviar({
    para: conta.email,
    ...modelos.confirmarPrincipal({ usuario: conta.usuario, nome: eu.aparelho.nome, so: eu.aparelho.so, quando: ctx.agora(), link: link(ctx, token) }),
  });
  return { email_mascarado: mascararEmail(conta.email), expira_em };
}

// ===================================================================== páginas dos links (HTML)

function pagina(titulo, corpoHtml) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<meta name="robots" content="noindex"><title>${esc(titulo)} — BN ESTOQUE</title></head>`
    + `<body style="margin:0;padding:24px;background:#eef2f7;font-family:Arial,sans-serif;color:#0b1320">`
    + `<main style="max-width:520px;margin:0 auto;background:#fff;border-radius:8px;padding:24px">`
    + `<p style="margin:0 0 8px;font-size:12px;letter-spacing:1px;color:#5b6577">BN ESTOQUE</p>`
    + `<h1 style="margin:0 0 16px;font-size:20px">${esc(titulo)}</h1>${corpoHtml}</main></body></html>`;
}
const p = (t) => `<p style="margin:0 0 12px">${t}</p>`;
const botao = (acao, texto, cor) => `<form method="post" style="display:inline-block;margin:8px 8px 0 0"><input type="hidden" name="acao" value="${esc(acao)}">`
  + `<button type="submit" style="font-size:16px;padding:10px 20px;border:0;border-radius:6px;color:#fff;background:${cor};cursor:pointer">${esc(texto)}</button></form>`;

const PAGINA_INVALIDA = { status: 410, html: pagina('Link inválido', p('Este link já foi usado, venceu ou não existe. Se precisar, peça um e-mail novo no programa.')) };

function descricaoAparelho(nome, so) { return esc(so ? `${nome} (${so})` : nome); }

/** GET /link/:token → página com os detalhes e o(s) botão(ões). Não muda nada. */
function paginaLink(ctx, token, acaoSugerida) {
  const l = cod.lerLink(ctx, token);
  if (!l || l.situacao !== 'valido') return PAGINA_INVALIDA;
  const conta = contaPorId(ctx, l.linha.conta_id);
  if (!conta) return PAGINA_INVALIDA;
  if (l.linha.tipo === 'aparelho') {
    const ped = ctx.db.prepare('SELECT * FROM pedidos_aparelho WHERE id = ?').get(l.linha.ref_id);
    if (!ped || ped.situacao !== 'pendente') return PAGINA_INVALIDA;
    const botoes = acaoSugerida === 'bloquear'
      ? botao('bloquear', 'Bloquear este computador', '#b42318') + botao('permitir', 'Permitir', '#1f7a3a')
      : botao('permitir', 'Permitir', '#1f7a3a') + botao('bloquear', 'Bloquear', '#b42318');
    return {
      status: 200,
      html: pagina(`Um computador novo quer entrar na conta ${conta.usuario}`,
        p(`Computador: <b>${descricaoAparelho(ped.device_nome, ped.device_so)}</b>`)
        + p(`Pedido feito em: ${esc(quandoBrasilia(new Date(ped.criado_em)))}`)
        + p('Só clique em <b>Permitir</b> se você reconhece este computador. <b>Bloquear</b> impede este computador de abrir a conta, mesmo com a senha certa.')
        + botoes),
    };
  }
  const ap = ctx.db.prepare('SELECT * FROM aparelhos WHERE id = ? AND conta_id = ?').get(l.linha.ref_id, conta.id);
  if (!ap) return PAGINA_INVALIDA;
  return {
    status: 200,
    html: pagina('Trocar o computador principal',
      p(`O computador <b>${descricaoAparelho(ap.nome, ap.so)}</b> pediu para ser o computador principal da conta <b>${esc(conta.usuario)}</b>.`)
      + p('O computador principal é o único que pode remover e bloquear os outros computadores. Só confirme se foi você.')
      + botao('confirmar', 'Confirmar', '#0b1320')),
  };
}

/** POST /link/:token {acao} → faz a ação (uma vez) e devolve a página do resultado. */
function acaoLink(ctx, token, acao) {
  const l = cod.lerLink(ctx, token);
  if (!l || l.situacao !== 'valido') return PAGINA_INVALIDA;
  const linha = l.linha;
  return transacao(ctx.db, () => {
    const conta = contaPorId(ctx, linha.conta_id);
    if (!conta) return PAGINA_INVALIDA;
    if (linha.tipo === 'aparelho') {
      const ped = ctx.db.prepare('SELECT * FROM pedidos_aparelho WHERE id = ?').get(linha.ref_id);
      if (!ped || ped.situacao !== 'pendente' || ped.expira_em <= ctx.agora().getTime() || ped.senha_ref !== conta.senha_hash) return PAGINA_INVALIDA;
      if (acao === 'bloquear') {
        if (!cod.consumirLink(ctx, linha)) return PAGINA_INVALIDA;
        bloquearDevice(ctx, conta.id, { deviceId: ped.device_id, nome: ped.device_nome, so: ped.device_so });
        return { status: 200, html: pagina('Computador bloqueado', p(`O computador <b>${descricaoAparelho(ped.device_nome, ped.device_so)}</b> foi bloqueado e não consegue abrir a conta <b>${esc(conta.usuario)}</b>.`) + p('Se ele usou a senha certa, troque a senha da conta no computador principal. Para desbloquear: Configurações → Computadores, no computador principal.')) };
      }
      if (acao !== 'permitir') return { status: 400, html: pagina('Escolha uma opção', p('Volte e clique em Permitir ou Bloquear.')) };
      if (auth.aparelhoBloqueado(ctx, conta.id, ped.device_id)) return { status: 409, html: pagina('Computador bloqueado', p('Este computador está na lista de bloqueados. Desbloqueie no computador principal antes.')) };
      const existe = ctx.db.prepare('SELECT 1 FROM aparelhos WHERE conta_id = ? AND device_id = ?').get(conta.id, ped.device_id);
      if (!existe && !conta.super_admin && auth.contarAparelhos(ctx, conta.id) >= auth.LIMITE_APARELHOS) {
        // Não consome o link: removido um computador, a pessoa volta e clica de novo.
        return { status: 409, html: pagina('Limite de computadores', p(`Esta conta já está em ${auth.LIMITE_APARELHOS} computadores. Remova um deles em Configurações → Computadores, no computador principal, e clique de novo no link.`)) };
      }
      if (!cod.consumirLink(ctx, linha)) return PAGINA_INVALIDA;
      auth.aprovarAparelho(ctx, conta, { deviceId: ped.device_id, deviceNome: ped.device_nome, deviceSo: ped.device_so });
      ctx.db.prepare("UPDATE pedidos_aparelho SET situacao = 'aprovado', decidido_em = ? WHERE id = ?").run(ctx.agora().toISOString(), ped.id);
      return { status: 200, html: pagina('Computador permitido', p(`O computador <b>${descricaoAparelho(ped.device_nome, ped.device_so)}</b> pode abrir a conta <b>${esc(conta.usuario)}</b>. Ele entra sozinho em alguns segundos.`)) };
    }
    // tipo 'principal'
    if (acao !== 'confirmar') return { status: 400, html: pagina('Escolha uma opção', p('Volte e clique em Confirmar.')) };
    const ap = ctx.db.prepare('SELECT * FROM aparelhos WHERE id = ? AND conta_id = ? AND aprovado_em IS NOT NULL').get(linha.ref_id, conta.id);
    if (!ap || !cod.consumirLink(ctx, linha)) return PAGINA_INVALIDA;
    ctx.db.prepare('UPDATE aparelhos SET principal = 0 WHERE conta_id = ?').run(conta.id);
    ctx.db.prepare('UPDATE aparelhos SET principal = 1 WHERE id = ?').run(ap.id);
    return { status: 200, html: pagina('Computador principal trocado', p(`Agora o computador principal da conta <b>${esc(conta.usuario)}</b> é <b>${descricaoAparelho(ap.nome, ap.so)}</b>.`)) };
  });
}

// ===================================================================== admin (só leitura)

/** GET /v1/admin/clientes/:id/aparelhos → {aparelhos, bloqueados, pedidos_pendentes} (super admin). */
function listarParaAdmin(ctx, eu, contaId) {
  if (!eu.conta.super_admin) falha(403, 'Apenas o administrador do sistema.', 'PROIBIDO');
  const conta = ctx.db.prepare('SELECT id FROM contas WHERE id = ? AND super_admin = 0').get(String(contaId));
  if (!conta) falha(404, 'Cliente não encontrado.', 'NAO_ENCONTRADO');
  const agoraMs = ctx.agora().getTime();
  return {
    aparelhos: ctx.db.prepare('SELECT * FROM aparelhos WHERE conta_id = ? ORDER BY criado_em').all(conta.id)
      .map((a) => ({ id: a.id, nome: a.nome, so: a.so || '', criado_em: a.criado_em, ultimo_acesso: a.ultimo_acesso, em_uso: a.em_uso_ate > agoraMs, principal: !!a.principal, aprovado: !!a.aprovado_em })),
    bloqueados: ctx.db.prepare('SELECT id, nome, so, bloqueado_em FROM aparelhos_bloqueados WHERE conta_id = ? ORDER BY bloqueado_em DESC').all(conta.id),
    pedidos_pendentes: ctx.db.prepare("SELECT COUNT(*) AS n FROM pedidos_aparelho WHERE conta_id = ? AND situacao = 'pendente' AND expira_em > ?").get(conta.id, agoraMs).n,
  };
}

module.exports = {
  PEDIDO_TTL_MS, pedirAprovacao, consultarPedido, reenviarPedido,
  exigirPrincipal, listar, remover, bloquear, listarBloqueados, desbloquear, pedirPrincipal,
  paginaLink, acaoLink, listarParaAdmin,
};
