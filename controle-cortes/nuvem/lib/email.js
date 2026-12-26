'use strict';
// Envio de e-mails da nuvem (códigos de confirmação, aprovação de computador, avisos). Sem dependências.
//
// Modos (variável EMAIL_MODO):
// - "arquivo" (padrão fora de produção): cada e-mail vira uma linha JSON em DATA_DIR/emails-saida.jsonl. A rota
//   GET /v1/dev/emails (só fora de produção) lista essa caixa de saída para os testes e a demonstração.
// - "smtp" (padrão em produção): cliente SMTP mínimo com node:tls — TLS implícito (porta 465), AUTH PLAIN ou LOGIN,
//   assunto e corpo em UTF-8, texto + HTML simples (multipart/alternative, base64).
// Variáveis: SMTP_HOST (smtp.gmail.com), SMTP_PORTA (465), EMAIL_USUARIO, EMAIL_SENHA_APP, EMAIL_REMETENTE_NOME
// ("BN ESTOQUE"). A senha de app nunca vai para o log nem para mensagens de erro.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const crypto = require('node:crypto');
const { ErroHttp } = require('./util');

const ARQUIVO_SAIDA = 'emails-saida.jsonl';
const MSG_FALHA = 'Não foi possível enviar o e-mail agora. Confira o endereço e tente de novo em alguns minutos.';

/** Tira quebras de linha e caracteres de controle (cabeçalho de e-mail não pode ganhar linhas novas). */
const linha = (s) => String(s ?? '').replace(/[\r\n\0-\x1f\x7f]+/g, ' ').trim();

/** "=?UTF-8?B?...?=" em pedaços (cada palavra codificada ≤ 75 caracteres; não corta um caractere ao meio). */
function cabecalhoUtf8(texto) {
  const t = linha(texto);
  if (/^[\x20-\x7e]*$/.test(t) && t.length <= 70) return t;
  const palavras = [];
  let atual = '';
  for (const ch of t) {
    if (Buffer.byteLength(atual + ch) > 45) { palavras.push(atual); atual = ''; }
    atual += ch;
  }
  if (atual) palavras.push(atual);
  return palavras.map((p) => `=?UTF-8?B?${Buffer.from(p, 'utf8').toString('base64')}?=`).join('\r\n ');
}

const base64Linhas = (texto) => (Buffer.from(String(texto), 'utf8').toString('base64').match(/.{1,76}/g) || ['']).join('\r\n');

const enderecoValido = (e) => typeof e === 'string' && e.length <= 254 && /^[^\s<>@",;]+@[^\s<>@",;]+$/.test(e);

/** Monta a mensagem MIME (texto + HTML). Retorna a string com CRLF, sem o "." final do SMTP. */
function montarMensagem({ de, deNome, para, assunto, texto, html, agora = new Date() }) {
  if (!enderecoValido(de) || !enderecoValido(para)) throw new Error('Endereço de e-mail inválido.');
  const fronteira = 'bn-' + crypto.randomBytes(12).toString('hex');
  const dominio = de.slice(de.lastIndexOf('@') + 1);
  const cab = [
    `From: ${cabecalhoUtf8(deNome || 'BN ESTOQUE')} <${de}>`,
    `To: <${para}>`,
    `Subject: ${cabecalhoUtf8(assunto)}`,
    `Date: ${agora.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${dominio}>`,
    'MIME-Version: 1.0',
    'Auto-Submitted: auto-generated',
    `Content-Type: multipart/alternative; boundary="${fronteira}"`,
  ];
  const partes = [
    `--${fronteira}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64Linhas(texto || ''),
  ];
  if (html) {
    partes.push(`--${fronteira}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64Linhas(html));
  }
  partes.push(`--${fronteira}--`, '');
  return cab.join('\r\n') + '\r\n\r\n' + partes.join('\r\n');
}

/**
 * Cliente SMTP mínimo (TLS implícito). Lança Error com `.smtp` (código da resposta) — nunca com a senha.
 * op: {host, porta, usuario, senha, deNome, para, assunto, texto, html, timeoutMs, tlsOpcoes, nomeLocal}
 */
function enviarSmtp(op) {
  const { host, porta = 465, usuario, senha, timeoutMs = 15_000, tlsOpcoes = {} } = op;
  const mensagem = montarMensagem({ de: usuario, deNome: op.deNome, para: op.para, assunto: op.assunto, texto: op.texto, html: op.html });
  return new Promise((resolve, reject) => {
    let terminou = false;
    let buffer = '';
    let linhasResposta = [];
    let esperando = null; // {resolve, reject}
    let entregue = false; // o servidor aceitou a mensagem: daqui em diante, fechar a conexão não é erro
    const respostas = [];

    const sock = tls.connect({ host, port: porta, servername: host, minVersion: 'TLSv1.2', ...tlsOpcoes });
    const fim = (erro) => {
      if (terminou) return;
      terminou = true;
      clearTimeout(timer);
      if (erro) { sock.destroy(); reject(erro); } else { sock.end(); resolve(); }
    };
    const timer = setTimeout(() => fim(Object.assign(new Error('Tempo esgotado falando com o servidor de e-mail.'), { smtp: 'TIMEOUT' })), timeoutMs);
    timer.unref?.();
    sock.setEncoding('utf8');
    sock.on('error', (e) => fim(Object.assign(new Error('Falha na conexão com o servidor de e-mail: ' + (e.code || e.message)), { smtp: e.code || 'CONEXAO' })));
    sock.on('close', () => fim(entregue ? null : Object.assign(new Error('O servidor de e-mail fechou a conexão.'), { smtp: 'FECHOU' })));
    sock.on('data', (dados) => {
      buffer += dados;
      if (buffer.length > 64 * 1024) return fim(Object.assign(new Error('Resposta grande demais do servidor de e-mail.'), { smtp: 'RESPOSTA' }));
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) {
        const l = buffer.slice(0, i).replace(/\r$/, '');
        buffer = buffer.slice(i + 1);
        linhasResposta.push(l);
        // "250-..." continua; "250 ..." (ou só "250") termina a resposta.
        if (/^\d{3}(?: |$)/.test(l)) {
          const resp = { codigo: Number(l.slice(0, 3)), linhas: linhasResposta };
          linhasResposta = [];
          if (esperando) { const e = esperando; esperando = null; e.resolve(resp); } else respostas.push(resp);
        } else if (!/^\d{3}-/.test(l)) {
          return fim(Object.assign(new Error('Resposta inválida do servidor de e-mail.'), { smtp: 'RESPOSTA' }));
        }
      }
    });
    const ler = () => (respostas.length ? Promise.resolve(respostas.shift()) : new Promise((res, rej) => { esperando = { resolve: res, reject: rej }; }));
    const enviar = (txt) => { if (!terminou) sock.write(txt + '\r\n'); };
    const esperar = async (aceitos, etapa) => {
      const r = await ler();
      if (!aceitos.includes(r.codigo)) {
        // Só o código e a etapa (a linha do servidor pode repetir o que mandamos, inclusive a autenticação).
        throw Object.assign(new Error(`Servidor de e-mail recusou (${etapa}: ${r.codigo}).`), { smtp: String(r.codigo) });
      }
      return r;
    };

    (async () => {
      await new Promise((ok, erro) => { sock.once('secureConnect', ok); sock.once('error', erro); });
      await esperar([220], 'saudação');
      enviar(`EHLO ${linha(op.nomeLocal || os.hostname() || 'localhost').replace(/[^A-Za-z0-9.-]/g, '') || 'localhost'}`);
      const ehlo = await esperar([250], 'EHLO');
      const auth = ehlo.linhas.map((l) => l.slice(4).toUpperCase()).find((l) => l.startsWith('AUTH')) || '';
      const metodos = auth.split(/[\s=]+/).slice(1);
      if (metodos.includes('PLAIN')) {
        enviar('AUTH PLAIN ' + Buffer.from(`\0${usuario}\0${senha}`, 'utf8').toString('base64'));
        await esperar([235], 'autenticação');
      } else if (metodos.includes('LOGIN')) {
        enviar('AUTH LOGIN');
        await esperar([334], 'autenticação');
        enviar(Buffer.from(usuario, 'utf8').toString('base64'));
        await esperar([334], 'autenticação');
        enviar(Buffer.from(senha, 'utf8').toString('base64'));
        await esperar([235], 'autenticação');
      } else {
        throw Object.assign(new Error('O servidor de e-mail não oferece AUTH PLAIN nem LOGIN.'), { smtp: 'AUTH' });
      }
      enviar(`MAIL FROM:<${usuario}>`);
      await esperar([250], 'MAIL FROM');
      enviar(`RCPT TO:<${op.para}>`);
      await esperar([250, 251], 'RCPT TO');
      enviar('DATA');
      await esperar([354], 'DATA');
      // Linhas que começam com "." ganham outro "." (o "." sozinho encerra a mensagem no SMTP).
      sock.write(mensagem.split('\r\n').map((l) => (l.startsWith('.') ? '.' + l : l)).join('\r\n') + '\r\n.\r\n');
      await esperar([250], 'mensagem');
      entregue = true;
      enviar('QUIT');
      await esperar([221], 'QUIT').catch(() => {});
      fim();
    })().catch((e) => fim(e));
  });
}

/**
 * Cria o "carteiro" da nuvem. `injetado`: transporte de teste ({enviar(msg) → Promise}).
 * Retorna {modo, enviar({para, assunto, texto, html}) → Promise (lança ErroHttp 502 ERRO_EMAIL), listarSaida()}.
 */
function criarEmail({ config, producao = false, injetado = null }) {
  const modo = injetado ? 'injetado' : config.emailModo;
  const arquivo = path.join(config.dataDir, ARQUIVO_SAIDA);
  const de = config.emailUsuario;

  async function transportar(msg) {
    if (injetado) return injetado.enviar({ ...msg, de, deNome: config.emailRemetenteNome });
    if (modo === 'arquivo') {
      const linhaJson = JSON.stringify({ id: crypto.randomUUID(), em: new Date().toISOString(), de: de || null, ...msg }) + '\n';
      await fs.promises.appendFile(arquivo, linhaJson, { mode: 0o600 });
      return;
    }
    return enviarSmtp({
      host: config.smtpHost, porta: config.smtpPorta, usuario: config.emailUsuario, senha: config.emailSenhaApp,
      deNome: config.emailRemetenteNome, timeoutMs: config.emailTimeoutMs, tlsOpcoes: config.smtpTlsOpcoes || {}, ...msg,
    });
  }

  return {
    modo,
    async enviar(msg) {
      if (!enderecoValido(msg.para)) throw new ErroHttp(400, 'E-mail inválido.', 'EMAIL_INVALIDO');
      try {
        await transportar(msg);
      } catch (e) {
        // Sem conteúdo nem destinatário no log (o texto tem o código; o destinatário é dado pessoal).
        console.error(`Falha ao enviar e-mail (${modo}): ${(e && (e.smtp || e.code)) || 'erro'}${producao ? '' : ' — ' + (e && e.message)}`);
        throw new ErroHttp(502, MSG_FALHA, 'ERRO_EMAIL');
      }
    },
    /** Só para o modo arquivo (rota de desenvolvimento): últimas mensagens, mais novas primeiro. */
    listarSaida({ para = null, limite = 200 } = {}) {
      let texto = '';
      try { texto = fs.readFileSync(arquivo, 'utf8'); } catch { return []; }
      const lista = [];
      for (const l of texto.split('\n')) {
        if (!l) continue;
        try { const m = JSON.parse(l); if (!para || String(m.para).toLowerCase() === String(para).toLowerCase()) lista.push(m); } catch { /* linha ruim */ }
      }
      return lista.reverse().slice(0, limite);
    },
  };
}

module.exports = { criarEmail, enviarSmtp, montarMensagem, cabecalhoUtf8, ARQUIVO_SAIDA, MSG_FALHA };
