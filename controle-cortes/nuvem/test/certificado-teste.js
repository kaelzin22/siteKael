'use strict';
// Certificado TLS autoassinado gerado na hora, só com node:crypto (sem openssl): um codificador DER mínimo monta o
// X.509 v3 (ECDSA P-256 + SHA-256, CN e SAN "localhost"/127.0.0.1) e assina com a chave gerada aqui. Só para testes.
const crypto = require('node:crypto');

function tamanho(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const der = (tag, ...partes) => { const corpo = Buffer.concat(partes); return Buffer.concat([Buffer.from([tag]), tamanho(corpo.length), corpo]); };
const seq = (...p) => der(0x30, ...p);
const set = (...p) => der(0x31, ...p);
function inteiro(buf) {
  let b = Buffer.from(buf);
  while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b = b.subarray(1);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return der(0x02, b);
}
function oid(texto) {
  const n = texto.split('.').map(Number);
  const bytes = [40 * n[0] + n[1]];
  for (const v of n.slice(2)) {
    const grupo = [v & 0x7f];
    let x = v >> 7;
    while (x > 0) { grupo.unshift((x & 0x7f) | 0x80); x >>= 7; }
    bytes.push(...grupo);
  }
  return der(0x06, Buffer.from(bytes));
}
const utf8 = (s) => der(0x0c, Buffer.from(s, 'utf8'));
const hora = (d) => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
const bits = (buf) => der(0x03, Buffer.concat([Buffer.from([0]), buf]));
const octetos = (buf) => der(0x04, buf);
const explicito = (n, ...p) => der(0xa0 + n, ...p);

/** → {key, cert} (PEM) para tls.createServer; `cert` também serve de `ca` no cliente. */
function gerarCertificado(nome = 'localhost') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const algoritmo = seq(oid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
  const nomeX509 = seq(set(seq(oid('2.5.4.3'), utf8(nome))));
  const agora = Date.now();
  const san = seq(der(0x82, Buffer.from(nome)), der(0x87, Buffer.from([127, 0, 0, 1])));
  const extensoes = explicito(3, seq(
    seq(oid('2.5.29.19'), octetos(seq(der(0x01, Buffer.from([0xff]))))), // basicConstraints CA:TRUE (âncora de confiança)
    seq(oid('2.5.29.17'), octetos(san)),                                   // subjectAltName
  ));
  const tbs = seq(
    explicito(0, inteiro(Buffer.from([2]))),
    inteiro(crypto.randomBytes(8)),
    algoritmo,
    nomeX509,
    seq(hora(new Date(agora - 3600_000)), hora(new Date(agora + 86400_000))),
    nomeX509,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensoes,
  );
  const assinatura = crypto.sign('sha256', tbs, { key: privateKey, dsaEncoding: 'der' });
  const certDer = seq(tbs, algoritmo, bits(assinatura));
  const pem = (rotulo, b) => `-----BEGIN ${rotulo}-----\n${b.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${rotulo}-----\n`;
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: pem('CERTIFICATE', certDer) };
}

module.exports = { gerarCertificado };
