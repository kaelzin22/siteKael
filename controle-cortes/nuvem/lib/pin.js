'use strict';
// PIN de 6 números por perfil (opcional). Guardado só como scrypt (lento) e conferido aqui na nuvem.
// 5 PINs errados → perfil travado por 15 minutos (contado aqui, no banco; o app também conta). "Esqueci meu PIN":
// código no e-mail da empresa e PIN novo.

const cripto = require('./cripto');
const { transacao } = require('./db');
const { falha, mascararEmail } = require('./util');
const cod = require('./codigos');
const { modelos } = require('./modelos-email');

const MAX_ERROS_PIN = 5;
const TRAVA_PIN_MS = 15 * 60_000;

/** "123456" (6 números). null/'' só onde remover é permitido (`permitirVazio`). */
function validarPin(pin, { permitirVazio = false } = {}) {
  if (permitirVazio && (pin === null || pin === '')) return null;
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) falha(400, 'O PIN precisa ter 6 números.', 'PIN_INVALIDO');
  return pin;
}

const hashPin = (pin) => cripto.hashSenhaAsync(pin);

function perfilDaConta(ctx, eu, id) {
  const p = ctx.db.prepare('SELECT * FROM perfis WHERE id = ? AND conta_id = ?').get(String(id), eu.conta.id);
  if (!p) falha(404, 'Perfil não encontrado.', 'NAO_ENCONTRADO');
  return p;
}

const travadoAte = (p, agoraMs) => (p.pin_travado_ate && p.pin_travado_ate > agoraMs ? p.pin_travado_ate : null);
const erroTravado = (ate) => falha(423, 'Este perfil está travado por 15 minutos depois de 5 PINs errados. Espere ou use "Esqueci meu PIN".', 'PERFIL_TRAVADO',
  { travado_ate: new Date(ate).toISOString() });

/**
 * Confere o PIN do perfil contando a tentativa ANTES (scrypt é assíncrono: pedidos juntos não passam de 5).
 * Retorna true/false; lança PERFIL_TRAVADO (423) se travado. Certo → zera os erros. 5º errado → trava 15 min.
 */
async function conferirComTrava(ctx, perfil, pin) {
  const agoraMs = ctx.agora().getTime();
  const r = transacao(ctx.db, () => {
    const p = ctx.db.prepare('SELECT pin_erros, pin_travado_ate FROM perfis WHERE id = ?').get(perfil.id);
    const ate = travadoAte(p, agoraMs);
    if (ate) return { travado: ate };
    const antes = p.pin_travado_ate && p.pin_travado_ate <= agoraMs ? 0 : p.pin_erros; // trava vencida: recomeça
    if (antes >= MAX_ERROS_PIN) { // 5 tentativas já em andamento (pedidos juntos): esta não passa
      const ate = agoraMs + TRAVA_PIN_MS;
      ctx.db.prepare('UPDATE perfis SET pin_erros = 0, pin_travado_ate = ? WHERE id = ?').run(ate, perfil.id);
      return { travado: ate };
    }
    const erros = antes + 1;
    ctx.db.prepare('UPDATE perfis SET pin_erros = ?, pin_travado_ate = NULL WHERE id = ?').run(erros, perfil.id);
    return { erros };
  });
  if (r.travado) erroTravado(r.travado);
  const ok = await cripto.conferirSenhaAsync(pin, perfil.pin_hash);
  if (ok) {
    ctx.db.prepare('UPDATE perfis SET pin_erros = 0, pin_travado_ate = NULL WHERE id = ?').run(perfil.id);
    return { ok: true };
  }
  if (r.erros >= MAX_ERROS_PIN) {
    const ate = agoraMs + TRAVA_PIN_MS;
    ctx.db.prepare('UPDATE perfis SET pin_erros = 0, pin_travado_ate = ? WHERE id = ?').run(ate, perfil.id);
    erroTravado(ate);
  }
  return { ok: false, restantes: MAX_ERROS_PIN - r.erros };
}

/** POST /v1/perfis/:id/pin/conferir {pin} → {ok, tem_pin: true}. Perfil sem PIN → {ok, tem_pin: false}. Sem pin → PIN_NECESSARIO. */
async function conferir(ctx, eu, id, corpo) {
  const perfil = perfilDaConta(ctx, eu, id);
  if (!perfil.pin_hash) return { ok: true, tem_pin: false };
  if (corpo.pin === undefined || corpo.pin === null || corpo.pin === '') falha(400, 'Digite o PIN deste perfil.', 'PIN_NECESSARIO');
  const pin = validarPin(corpo.pin);
  const r = await conferirComTrava(ctx, perfil, pin);
  if (!r.ok) falha(400, `PIN incorreto. ${r.restantes === 1 ? 'Falta 1 tentativa' : `Faltam ${r.restantes} tentativas`} antes de travar o perfil por 15 minutos.`, 'PIN_INCORRETO', { tentativas_restantes: r.restantes });
  return { ok: true, tem_pin: true };
}

/**
 * PUT /v1/perfis/:id/pin {pin_novo (6 números, ou null para tirar), pin_atual? | senha?} → {ok, tem_pin}.
 * Perfil SEM PIN: qualquer um com a conta aberta coloca um (quem esquecer usa a senha da conta ou o e-mail).
 * Perfil COM PIN: trocar ou tirar exige o PIN atual OU a senha da conta (OU o fluxo "Esqueci meu PIN").
 * `limitarSenha` vem do app.js (senhas erradas por sessão).
 */
/**
 * Perfil COM PIN: exige a prova — `pin_atual` (conta na trava de 5 erros) OU `senha` da conta (limite por sessão).
 * Perfil sem PIN: não pede nada. Usado para trocar/tirar o PIN e também para RENOMEAR e EXCLUIR o perfil (QA 20:
 * sem isso, quem estava com a conta aberta excluía "Moacir" (com PIN) e criava outro "Moacir" sem PIN — ou
 * renomeava — e passava a gravar os registros com o nome dele, sem saber o PIN).
 */
async function exigirProva(ctx, eu, perfil, corpo, limitarSenha, oque = 'trocar ou tirar o PIN') {
  if (!perfil.pin_hash) return;
  if (typeof corpo.pin_atual === 'string' && corpo.pin_atual) {
    const r = await conferirComTrava(ctx, perfil, validarPin(corpo.pin_atual));
    if (!r.ok) falha(400, 'O PIN atual está incorreto.', 'PIN_INCORRETO', { tentativas_restantes: r.restantes });
  } else if (typeof corpo.senha === 'string' && corpo.senha) {
    await limitarSenha(() => cripto.conferirSenhaAsync(corpo.senha, eu.conta.senha_hash), () => falha(400, 'A senha da conta está incorreta.', 'SENHA_INCORRETA'));
  } else {
    falha(400, `Para ${oque}, digite o PIN atual ou a senha da conta.`, 'PIN_NECESSARIO');
  }
}

async function definir(ctx, eu, id, corpo, limitarSenha) {
  const perfil = perfilDaConta(ctx, eu, id);
  const novo = validarPin(corpo.pin_novo === undefined ? '' : corpo.pin_novo, { permitirVazio: true });
  await exigirProva(ctx, eu, perfil, corpo, limitarSenha);
  const hash = novo ? await hashPin(novo) : null;
  ctx.db.prepare('UPDATE perfis SET pin_hash = ?, pin_erros = 0, pin_travado_ate = NULL WHERE id = ? AND conta_id = ?').run(hash, perfil.id, eu.conta.id);
  return { ok: true, tem_pin: !!hash };
}

/** POST /v1/perfis/:id/pin/esqueci → {email_mascarado, expira_em}. Código no e-mail da empresa. */
async function esqueci(ctx, eu, id) {
  const perfil = perfilDaConta(ctx, eu, id);
  const conta = ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(eu.conta.id);
  if (!conta.email || !conta.email_verificado_em) falha(409, 'A conta não tem e-mail confirmado.', 'EMAIL_PENDENTE');
  ctx.limites.emailConta('pin:' + conta.id);
  ctx.limites.emailDestino('d:' + conta.email.toLowerCase());
  const c = cod.novoCodigo(ctx, { contaId: conta.id, finalidade: 'pin', alvo: perfil.id });
  await ctx.email.enviar({ para: conta.email, ...modelos.codigoPin({ codigo: c.codigo, usuario: conta.usuario, perfil: perfil.nome }) });
  return { email_mascarado: mascararEmail(conta.email), expira_em: c.expira_em };
}

/** POST /v1/perfis/:id/pin/redefinir {codigo, pin_novo} → {ok, tem_pin: true}. Destrava o perfil. */
async function redefinir(ctx, eu, id, corpo) {
  const perfil = perfilDaConta(ctx, eu, id);
  const codigo = cod.validarFormatoCodigo(corpo.codigo);
  const novo = validarPin(corpo.pin_novo);
  cod.usarCodigo(ctx, { contaId: eu.conta.id, finalidade: 'pin', alvo: perfil.id, codigo });
  const hash = await hashPin(novo);
  ctx.db.prepare('UPDATE perfis SET pin_hash = ?, pin_erros = 0, pin_travado_ate = NULL WHERE id = ?').run(hash, perfil.id);
  return { ok: true, tem_pin: true };
}

module.exports = { MAX_ERROS_PIN, TRAVA_PIN_MS, validarPin, hashPin, exigirProva, conferir, definir, esqueci, redefinir };
