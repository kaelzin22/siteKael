'use strict';
// Textos dos e-mails (pt-BR, curtos). Nunca contêm a senha. Tudo que vem de fora (nome do computador, usuário) é
// escapado no HTML; no texto puro vai como está (o cliente de e-mail não interpreta).

const { FUSO } = require('./util');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const formatoBrasilia = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
/** "26/12/2026 14:05 (horário de Brasília)". */
const quandoBrasilia = (d) => `${formatoBrasilia.format(d)} (horário de Brasília)`;

const RODAPE = 'BN ESTOQUE — mensagem automática, não responda.';

function html(titulo, paragrafos, botoes = []) {
  const ps = paragrafos.map((p) => `<p style="margin:0 0 12px">${p}</p>`).join('');
  const bs = botoes.map((b) => `<a href="${esc(b.url)}" style="display:inline-block;margin:4px 8px 4px 0;padding:10px 18px;border-radius:6px;text-decoration:none;color:#fff;background:${b.cor || '#0b1320'}">${esc(b.texto)}</a>`).join('');
  return `<!DOCTYPE html><html lang="pt-BR"><body style="margin:0;padding:24px;background:#eef2f7;font-family:Arial,sans-serif;color:#0b1320">`
    + `<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:8px;padding:24px">`
    + `<h2 style="margin:0 0 16px;font-size:18px">${esc(titulo)}</h2>${ps}${bs ? `<p style="margin:16px 0">${bs}</p>` : ''}`
    + `<p style="margin:24px 0 0;font-size:12px;color:#5b6577">${esc(RODAPE)}</p></div></body></html>`;
}

const blocoCodigo = (codigo) => `<span style="font-size:28px;letter-spacing:6px;font-weight:bold">${esc(codigo)}</span>`;

function codigo({ codigo: c, usuario, motivo, minutos = 15 }) {
  const assunto = `Seu código do BN ESTOQUE: ${c}`;
  const texto = `${motivo} (conta "${usuario}").\n\nCódigo: ${c}\n\nVale por ${minutos} minutos. Se não foi você, ignore este e-mail.\n\n${RODAPE}`;
  return { assunto, texto, html: html('Código de confirmação', [`${esc(motivo)} (conta <b>${esc(usuario)}</b>).`, blocoCodigo(c), `Vale por ${minutos} minutos. Se não foi você, ignore este e-mail.`]) };
}

const modelos = {
  codigoCadastro: ({ codigo: c, usuario }) => codigo({ codigo: c, usuario, motivo: 'Use este código para criar a sua conta no BN ESTOQUE' }),
  codigoEmail: ({ codigo: c, usuario }) => codigo({ codigo: c, usuario, motivo: 'Use este código para confirmar este e-mail no BN ESTOQUE' }),
  codigoSenha: ({ codigo: c, usuario }) => codigo({ codigo: c, usuario, motivo: 'Use este código para criar uma senha nova no BN ESTOQUE' }),
  codigoPin: ({ codigo: c, usuario, perfil }) => codigo({ codigo: c, usuario, motivo: `Use este código para criar um PIN novo para o perfil "${perfil}"` }),

  avisoEmailTrocado: ({ usuario, novoMascarado, quando }) => ({
    assunto: 'O e-mail da sua conta BN ESTOQUE foi trocado',
    texto: `O e-mail da conta "${usuario}" foi trocado para ${novoMascarado} em ${quandoBrasilia(quando)}.\n\nSe não foi você, troque a senha da conta no computador principal agora e fale com o suporte.\n\n${RODAPE}`,
    html: html('E-mail da conta trocado', [`O e-mail da conta <b>${esc(usuario)}</b> foi trocado para <b>${esc(novoMascarado)}</b> em ${esc(quandoBrasilia(quando))}.`, 'Se não foi você, troque a senha da conta no computador principal agora e fale com o suporte.']),
  }),

  avisoSenhaTrocada: ({ usuario, quando }) => ({
    assunto: 'A senha da sua conta BN ESTOQUE foi trocada',
    texto: `A senha da conta "${usuario}" foi trocada em ${quandoBrasilia(quando)}. Todos os outros computadores precisam entrar com a senha nova.\n\nSe não foi você, use "Esqueci minha senha" agora.\n\n${RODAPE}`,
    html: html('Senha trocada', [`A senha da conta <b>${esc(usuario)}</b> foi trocada em ${esc(quandoBrasilia(quando))}. Todos os outros computadores precisam entrar com a senha nova.`, 'Se não foi você, use "Esqueci minha senha" agora.']),
  }),

  aprovarAparelho: ({ usuario, nome, so, quando, linkPermitir, linkBloquear }) => {
    const desc = so ? `${nome} (${so})` : nome;
    return {
      assunto: `Um computador novo quer entrar na conta ${usuario}`,
      texto: `Um computador novo quer entrar na conta "${usuario}" do BN ESTOQUE.\n\nComputador: ${desc}\nQuando: ${quandoBrasilia(quando)}\n\n`
        + `Só permita se você reconhece este computador.\n\nPermitir: ${linkPermitir}\nBloquear: ${linkBloquear}\n\nOs links valem por 30 minutos e abrem uma página para confirmar.\n\n${RODAPE}`,
      html: html(`Um computador novo quer entrar na conta ${usuario}`, [
        `Computador: <b>${esc(desc)}</b>`, `Quando: ${esc(quandoBrasilia(quando))}`,
        'Só permita se você reconhece este computador. Os links valem por 30 minutos e abrem uma página para confirmar.',
      ], [{ texto: 'Permitir', url: linkPermitir, cor: '#1f7a3a' }, { texto: 'Bloquear', url: linkBloquear, cor: '#b42318' }]),
    };
  },

  confirmarPrincipal: ({ usuario, nome, so, quando, link }) => {
    const desc = so ? `${nome} (${so})` : nome;
    return {
      assunto: `Trocar o computador principal da conta ${usuario}`,
      texto: `O computador "${desc}" pediu para ser o computador principal da conta "${usuario}" (${quandoBrasilia(quando)}).\n\n`
        + `O computador principal é o único que pode remover e bloquear os outros. Só confirme se foi você.\n\nConfirmar: ${link}\n\nO link vale por 30 minutos.\n\n${RODAPE}`,
      html: html('Trocar o computador principal', [
        `O computador <b>${esc(desc)}</b> pediu para ser o computador principal da conta <b>${esc(usuario)}</b> (${esc(quandoBrasilia(quando))}).`,
        'O computador principal é o único que pode remover e bloquear os outros. Só confirme se foi você. O link vale por 30 minutos.',
      ], [{ texto: 'Confirmar', url: link }]),
    };
  },
};

module.exports = { modelos, esc, quandoBrasilia };
