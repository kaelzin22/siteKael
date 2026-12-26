'use strict';
// QA 17 — envio de e-mails: cliente SMTP (TLS implícito, AUTH PLAIN/LOGIN, UTF-8, texto + HTML) contra um servidor
// SMTP falso com certificado autoassinado gerado aqui; modo arquivo + rota de desenvolvimento; regras de produção.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { enviarSmtp, montarMensagem, criarEmail } = require('../lib/email');
const { criarNuvem } = require('../lib/app');
const { gerarCertificado } = require('./certificado-teste');
const { subirSmtpFalso, lerMensagem } = require('./smtp-falso');
const { subirNuvem } = require('./ajuda');

const CERT = gerarCertificado('localhost');
const USUARIO = 'bnestoque.teste@gmail.com';
const SENHA = 'senhadeappfalsa';

async function smtp(t, op = {}) {
  const s = await subirSmtpFalso({ key: CERT.key, cert: CERT.cert, usuario: USUARIO, senha: SENHA, ...op });
  t.after(() => s.fechar());
  return s;
}
const base = (s, extra = {}) => ({
  host: 'localhost', porta: s.porta, usuario: USUARIO, senha: SENHA, deNome: 'BN ESTOQUE', tlsOpcoes: { ca: CERT.cert }, timeoutMs: 3000,
  para: 'dono@empresa.com.br', assunto: 'Código de confirmação — ação', texto: 'Olá, ação concluída.\n.linha com ponto', html: '<p>Olá, <b>ação</b> concluída.</p>', ...extra,
});
const silenciar = (t) => {
  const err = console.error, warn = console.warn, log = console.log;
  const linhas = [];
  console.error = (...a) => linhas.push(a.join(' ')); console.warn = (...a) => linhas.push(a.join(' ')); console.log = (...a) => linhas.push(a.join(' '));
  t.after(() => { console.error = err; console.warn = warn; console.log = log; });
  return linhas;
};

test('SMTP: AUTH PLAIN, assunto e corpo em UTF-8, texto + HTML, ponto no começo da linha', async (t) => {
  const s = await smtp(t);
  await enviarSmtp(base(s));
  assert.equal(s.recebidos.length, 1);
  const r = s.recebidos[0];
  assert.equal(r.auth, 'PLAIN');
  assert.equal(r.de, USUARIO);
  assert.equal(r.para, 'dono@empresa.com.br');
  const m = lerMensagem(r.dados);
  assert.equal(m.assunto, 'Código de confirmação — ação');
  assert.match(m.de, /^BN ESTOQUE <bnestoque\.teste@gmail\.com>$/);
  assert.equal(m.cabecalhos.to, '<dono@empresa.com.br>');
  assert.equal(m.cabecalhos['mime-version'], '1.0');
  assert.match(m.cabecalhos['content-type'], /^multipart\/alternative/);
  assert.equal(m.texto, 'Olá, ação concluída.\n.linha com ponto');
  assert.equal(m.html, '<p>Olá, <b>ação</b> concluída.</p>');
  assert.ok(s.comandos.some((c) => c.startsWith('EHLO ')));
  assert.equal(s.comandos[s.comandos.length - 1], 'QUIT');
});

test('SMTP: servidor que só oferece AUTH LOGIN', async (t) => {
  const s = await smtp(t, { metodos: ['LOGIN'] });
  await enviarSmtp(base(s, { assunto: 'Assunto bem comprido com acentuação: ' + 'ção é ã õ '.repeat(12) }));
  assert.equal(s.recebidos[0].auth, 'LOGIN');
  const m = lerMensagem(s.recebidos[0].dados);
  assert.equal(m.assunto, 'Assunto bem comprido com acentuação: ' + 'ção é ã õ '.repeat(12).trim());
  // Cada palavra codificada cabe em 75 caracteres (RFC 2047).
  for (const w of s.recebidos[0].dados.split('\r\n\r\n')[0].match(/=\?UTF-8\?B\?[^?]*\?=/g)) assert.ok(w.length <= 75, w);
});

test('SMTP: senha errada → erro claro, sem a senha na mensagem', async (t) => {
  const s = await smtp(t);
  await assert.rejects(enviarSmtp(base(s, { senha: 'senha-errada-secreta' })), (e) => {
    assert.match(e.message, /autenticação: 535/);
    assert.ok(!e.message.includes('senha-errada-secreta'));
    assert.equal(e.smtp, '535');
    return true;
  });
  assert.equal(s.recebidos.length, 0);
});

test('SMTP: destinatário recusado, servidor mudo (prazo) e certificado não confiável falham', async (t) => {
  const recusa = await smtp(t, { recusarRcpt: true });
  await assert.rejects(enviarSmtp(base(recusa)), /RCPT TO: 550/);
  const mudo = await smtp(t, { mudo: true });
  const inicio = Date.now();
  await assert.rejects(enviarSmtp(base(mudo, { timeoutMs: 300 })), (e) => e.smtp === 'TIMEOUT');
  assert.ok(Date.now() - inicio < 2000, 'respeita o prazo');
  const s = await smtp(t);
  await assert.rejects(enviarSmtp(base(s, { tlsOpcoes: {} })), (e) => /SELF_SIGNED|certificate/i.test(e.message));
  assert.equal(s.recebidos.length, 0, 'nada sai sem o certificado conferido');
});

test('mensagem: quebras de linha não viram cabeçalho novo; endereço inválido é recusado', () => {
  const bruta = montarMensagem({ de: USUARIO, deNome: 'BN\r\nBcc: x@y.com', para: 'a@b.com', assunto: 'Oi\r\nBcc: espiao@mal.com', texto: 't' });
  const m = lerMensagem(bruta);
  assert.ok(!m.linhasCabecalho.some((l) => /^Bcc:/i.test(l)), 'sem Bcc injetado');
  assert.throws(() => montarMensagem({ de: USUARIO, para: 'a@b.com>\r\nRCPT TO:<x@y.com', assunto: 'x', texto: 't' }), /inválido/);
});

test('nuvem com EMAIL_MODO=smtp: cadastro manda o código pelo servidor SMTP e a conta é criada com ele', async (t) => {
  const s = await smtp(t);
  const linhas = silenciar(t);
  const n = await subirNuvem({
    email: undefined, emailModo: 'smtp', smtpHost: 'localhost', smtpPorta: s.porta, emailUsuario: USUARIO, emailSenhaApp: SENHA,
    smtpTlsOpcoes: { ca: CERT.cert }, emailTimeoutMs: 3000,
  });
  t.after(() => n.fechar());
  const device = n.novoDevice();
  const r = await n.chamarCru('POST', '/v1/registrar', { corpo: { nome: 'Lavanderia', usuario: 'lav.smtp', senha: 'segredo123', email: 'dono@lavanderia.com.br', device_id: device } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.email_mascarado, 'd***@lavanderia.com.br');
  const m = lerMensagem(s.recebidos[0].dados);
  assert.equal(s.recebidos[0].para, 'dono@lavanderia.com.br');
  assert.match(m.assunto, /^Seu código do BN ESTOQUE: \d{6}$/);
  assert.ok(!m.texto.includes('segredo123') && !m.html.includes('segredo123'), 'o e-mail nunca leva a senha');
  const codigo = /Código: (\d{6})/.exec(m.texto)[1];
  const ok = await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r.dados.cadastro_id, codigo, device_id: device } });
  assert.equal(ok.status, 200);
  assert.equal(ok.dados.conta.usuario, 'lav.smtp');
  assert.ok(!linhas.some((l) => l.includes(SENHA) || l.includes(codigo)), 'nem a senha de app nem o código vão para o log');
  // Sem a rota de desenvolvimento com SMTP.
  assert.equal((await n.chamarCru('GET', '/v1/dev/emails')).status, 404);
});

test('falha no envio: 502 ERRO_EMAIL com mensagem clara, cadastro não fica pela metade, nada de segredo no log', async (t) => {
  const s = await smtp(t);
  const linhas = silenciar(t);
  const antes = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  let n;
  try {
    n = await subirNuvem({
      email: undefined, emailModo: 'smtp', smtpHost: 'localhost', smtpPorta: s.porta, emailUsuario: USUARIO, emailSenhaApp: 'senha-errada-prod',
      smtpTlsOpcoes: { ca: CERT.cert }, emailTimeoutMs: 3000,
    });
  } finally { if (antes === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = antes; }
  t.after(() => n.fechar());
  const r = await n.chamarCru('POST', '/v1/registrar', { corpo: { nome: 'X', usuario: 'falha.email', senha: 'segredo123', email: 'dono@x.com.br', device_id: n.novoDevice() } });
  assert.equal(r.status, 502);
  assert.equal(r.dados.codigo, 'ERRO_EMAIL');
  assert.match(r.dados.erro, /Não foi possível enviar o e-mail/);
  assert.equal(n.nuvem.ctx.db.prepare('SELECT COUNT(*) AS n FROM cadastros_pendentes').get().n, 0);
  assert.ok(linhas.some((l) => /Falha ao enviar e-mail \(smtp\): 535/.test(l)));
  assert.ok(!linhas.some((l) => l.includes('senha-errada-prod') || l.includes('dono@x.com.br')), 'sem senha nem destinatário no log');
  // Usuário continua livre (o cadastro foi desfeito).
  assert.equal(n.nuvem.ctx.db.prepare("SELECT COUNT(*) AS n FROM contas WHERE usuario = 'falha.email'").get().n, 0);
});

test('modo arquivo (padrão fora de produção): caixa de saída em DATA_DIR e GET /v1/dev/emails', async (t) => {
  silenciar(t);
  const n = await subirNuvem({ email: undefined, urlPublica: '' });
  t.after(() => n.fechar());
  assert.equal(n.nuvem.ctx.email.modo, 'arquivo');
  const device = n.novoDevice();
  const r = await n.chamarCru('POST', '/v1/registrar', { corpo: { nome: 'Arq', usuario: 'arq.teste', senha: 'segredo123', email: 'Dono@Arq.com.br', device_id: device } });
  assert.equal(r.status, 200);
  const arquivo = path.join(n.dataDir, 'emails-saida.jsonl');
  assert.ok(fs.existsSync(arquivo));
  if (process.platform !== 'win32') assert.equal(fs.statSync(arquivo).mode & 0o777, 0o600);
  const lista = (await n.chamarCru('GET', '/v1/dev/emails?para=dono@arq.com.br')).dados;
  assert.equal(lista.length, 1);
  assert.equal(lista[0].para, 'Dono@arq.com.br');
  const codigo = /Código: (\d{6})/.exec(lista[0].texto)[1];
  assert.equal((await n.chamarCru('POST', '/v1/registrar/confirmar', { corpo: { cadastro_id: r.dados.cadastro_id, codigo, device_id: device } })).status, 200);
  // Links sem URL_PUBLICA (desenvolvimento): o endereço local da nuvem.
  const outro = n.novoDevice();
  const e = await n.chamarCru('POST', '/v1/entrar', { corpo: { usuario: 'arq.teste', senha: 'segredo123', device_id: outro } });
  assert.equal(e.dados.codigo, 'APARELHO_AGUARDANDO');
  const ap = (await n.chamarCru('GET', '/v1/dev/emails')).dados[0];
  assert.ok(ap.texto.includes(`http://localhost:${n.porta}/link/`), ap.texto);
});

test('produção: sem SMTP, com EMAIL_MODO=arquivo ou sem URL_PUBLICA https a nuvem não sobe; configurada, sobe sem rota de desenvolvimento', async (t) => {
  silenciar(t);
  const antes = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => { if (antes === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = antes; });
  const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa17-'));
  const adm = { adminUsuario: 'dono', adminSenha: 'senha-forte-123', adminPadrao: false, urlPublica: 'https://nuvem.bnestoque.com.br' };
  assert.throws(() => criarNuvem({ dataDir: pasta(), ...adm }), /EMAIL_USUARIO e EMAIL_SENHA_APP/);
  assert.throws(() => criarNuvem({ dataDir: pasta(), ...adm, emailModo: 'arquivo', emailUsuario: USUARIO, emailSenhaApp: SENHA }), /EMAIL_MODO tem de ser "smtp"/);
  assert.throws(() => criarNuvem({ dataDir: pasta(), ...adm, emailUsuario: USUARIO, emailSenhaApp: SENHA, urlPublica: '' }), /URL_PUBLICA/);
  assert.throws(() => criarNuvem({ dataDir: pasta(), ...adm, emailUsuario: USUARIO, emailSenhaApp: SENHA, urlPublica: 'http://nuvem.x' }), /URL_PUBLICA/);
  const n = criarNuvem({ dataDir: pasta(), ...adm, emailUsuario: USUARIO, emailSenhaApp: SENHA });
  t.after(() => n.fechar());
  assert.equal(n.ctx.email.modo, 'smtp');
  const porta = await n.escutar(0, '127.0.0.1');
  assert.equal((await fetch(`http://127.0.0.1:${porta}/v1/dev/emails`)).status, 404);
});

test('variáveis de ambiente: padrões do Gmail e senha de app sem espaços', () => {
  const { lerConfig } = require('../lib/app');
  const guardar = {};
  const vars = { SMTP_HOST: undefined, SMTP_PORTA: undefined, EMAIL_USUARIO: 'x@gmail.com', EMAIL_SENHA_APP: 'abcd efgh ijkl mnop', EMAIL_REMETENTE_NOME: undefined, EMAIL_MODO: undefined };
  for (const [k, v] of Object.entries(vars)) { guardar[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try {
    const c = lerConfig();
    assert.equal(c.smtpHost, 'smtp.gmail.com');
    assert.equal(c.smtpPorta, 465);
    assert.equal(c.emailSenhaApp, 'abcdefghijklmnop');
    assert.equal(c.emailRemetenteNome, 'BN ESTOQUE');
    assert.equal(c.emailModo, '');
  } finally { for (const [k, v] of Object.entries(guardar)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

test('carteiro injetado e modo arquivo recusam destinatário inválido sem enviar', async () => {
  const enviados = [];
  const c = criarEmail({ config: { dataDir: os.tmpdir() }, injetado: { enviar: async (m) => enviados.push(m) } });
  await assert.rejects(c.enviar({ para: 'sem-arroba', assunto: 'x', texto: 'y' }), (e) => e.codigo === 'EMAIL_INVALIDO');
  assert.equal(enviados.length, 0);
  await c.enviar({ para: 'a@b.com', assunto: 'x', texto: crypto.randomUUID() });
  assert.equal(enviados.length, 1);
});
