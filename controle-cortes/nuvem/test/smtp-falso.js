'use strict';
// Servidor SMTP falso (TLS implícito, como o smtp.gmail.com:465) para testar o cliente SMTP da nuvem.
const tls = require('node:tls');

const b64 = (s) => Buffer.from(s, 'base64').toString('utf8');

/**
 * op: {key, cert, usuario, senha, metodos: ['PLAIN','LOGIN'], mudo: false (nunca responde), recusarRcpt: false}
 * → {porta, recebidos: [{auth, de, para, dados}], comandos (linhas recebidas fora do DATA), fechar()}
 */
async function subirSmtpFalso(op) {
  const { usuario, senha, metodos = ['PLAIN', 'LOGIN'], mudo = false, recusarRcpt = false } = op;
  const recebidos = [];
  const comandos = [];
  const sockets = new Set();
  const srv = tls.createServer({ key: op.key, cert: op.cert }, (sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
    if (mudo) return;
    let buf = '';
    let estado = 'cmd';
    let autenticado = null;
    let loginUsuario = '';
    let msg = { dados: [] };
    const w = (l) => sock.write(l + '\r\n');
    w('220 localhost ESMTP falso');
    function tratar(l) {
      if (estado === 'data') {
        if (l === '.') {
          estado = 'cmd';
          recebidos.push({ auth: autenticado, de: msg.de, para: msg.para, dados: msg.dados.join('\r\n') });
          msg = { dados: [] };
          w('250 2.0.0 OK guardado');
        } else msg.dados.push(l.startsWith('..') ? l.slice(1) : l);
        return;
      }
      comandos.push(l);
      if (estado === 'login-usuario') { loginUsuario = b64(l); estado = 'login-senha'; w('334 UGFzc3dvcmQ6'); return; }
      if (estado === 'login-senha') {
        estado = 'cmd';
        if (loginUsuario === usuario && b64(l) === senha) { autenticado = 'LOGIN'; w('235 2.7.0 Accepted'); } else w('535 5.7.8 Username and Password not accepted');
        return;
      }
      const cmd = l.toUpperCase();
      if (cmd.startsWith('EHLO ')) { w('250-localhost a seu dispor'); w('250-SIZE 35882577'); w('250-AUTH ' + metodos.join(' ')); w('250 8BITMIME'); }
      else if (cmd.startsWith('AUTH PLAIN ') && metodos.includes('PLAIN')) {
        const [, u, s] = b64(l.slice(11)).split('\0');
        if (u === usuario && s === senha) { autenticado = 'PLAIN'; w('235 2.7.0 Accepted'); } else w('535 5.7.8 Username and Password not accepted');
      } else if (cmd === 'AUTH LOGIN' && metodos.includes('LOGIN')) { estado = 'login-usuario'; w('334 VXNlcm5hbWU6'); }
      else if (!autenticado && (cmd.startsWith('MAIL') || cmd.startsWith('RCPT') || cmd === 'DATA')) w('530 5.7.0 Authentication Required');
      else if (cmd.startsWith('MAIL FROM:')) { msg.de = /<([^>]*)>/.exec(l)[1]; w('250 2.1.0 OK'); }
      else if (cmd.startsWith('RCPT TO:')) { if (recusarRcpt) { w('550 5.1.1 Usuario nao existe'); return; } msg.para = /<([^>]*)>/.exec(l)[1]; w('250 2.1.5 OK'); }
      else if (cmd === 'DATA') { estado = 'data'; w('354 Go ahead'); }
      else if (cmd === 'QUIT') { w('221 2.0.0 closing'); sock.end(); }
      else w('502 5.5.1 Unrecognized command');
    }
    sock.setEncoding('utf8');
    sock.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); tratar(l); }
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return {
    porta: srv.address().port, recebidos, comandos,
    fechar: () => new Promise((r) => { for (const s of sockets) s.destroy(); srv.close(() => r()); }),
  };
}

/** Lê uma mensagem MIME simples (multipart/alternative, partes base64) → {cabecalhos, assunto, de, texto, html}. */
function lerMensagem(bruta) {
  const i = bruta.indexOf('\r\n\r\n');
  const cabTxt = bruta.slice(0, i);
  const corpo = bruta.slice(i + 4);
  const cab = {};
  for (const l of cabTxt.replace(/\r\n[ \t]/g, ' ').split('\r\n')) {
    const j = l.indexOf(':');
    cab[l.slice(0, j).toLowerCase()] = l.slice(j + 1).trim();
  }
  const decodificar = (v) => v.replace(/=\?UTF-8\?B\?([^?]*)\?=\s*/g, (_, b) => b64(b));
  const fronteira = /boundary="([^"]+)"/.exec(cab['content-type'])[1];
  const partes = {};
  for (const parte of corpo.split('--' + fronteira)) {
    const m = /Content-Type: (text\/(?:plain|html));[^\r]*\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*)/.exec(parte);
    if (m) partes[m[1]] = b64(m[2].replace(/\s+/g, ''));
  }
  return { cabecalhos: cab, linhasCabecalho: cabTxt.split('\r\n'), assunto: decodificar(cab.subject || ''), de: decodificar(cab.from || ''), texto: partes['text/plain'], html: partes['text/html'] };
}

module.exports = { subirSmtpFalso, lerMensagem };
