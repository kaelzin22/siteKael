'use strict';
// QA 22 — app instalado (empacotado), instalação e riscos do Windows.
// - App instalado obedecia CC_NUVEM_URL (qualquer variável de ambiente o mandava para outra "nuvem") e, sem ela, ia para
//   http://localhost:3000: o instalador gerado nunca falava com a nuvem de produção. Agora: só lib/nuvem.json.
// - NODE_TLS_REJECT_UNAUTHORIZED=0 no Windows desligava a conferência do certificado no app instalado.
// - Certificado recusado (relógio errado, wi-fi de hotel, alguém no meio) aparecia como "Sem internet".
// - Instalador antigo por cima do novo: o dados.json da versão nova era trocado por uma cópia vazia ao entrar.
// - DPAPI (safeStorage) falhando ao cifrar derrubava o login com "Manter conectado".
// - Backup salvo pelo Bloco de Notas (BOM) era recusado.
// - Instalador: conferência antes de gerar (chave, endereço, segredos), fuses, sem o mock, sem DevTools.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('../lib/config');
const { criarApi, erroDeCertificado } = require('../lib/api');
const { criarStore } = require('../lib/store');
const { criarSincronizador } = require('../lib/sync');
const { lerArquivoBackup, montarConteudo } = require('../lib/backup');
const { conferir } = require('../scripts/conferir-instalador');
const { validarEnderecoNuvem } = require('../scripts/definir-nuvem');
const { pastaTemp, cofreFalso } = require('./ajuda');

const DESKTOP = path.join(__dirname, '..');

// ---------------- endereço da nuvem no app instalado ----------------
test('app instalado: usa SÓ o endereço embutido (lib/nuvem.json); CC_NUVEM_URL é ignorada', (t) => {
  const pasta = pastaTemp('cc-qa22-url-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const arquivo = path.join(pasta, 'nuvem.json');
  const env = { CC_NUVEM_URL: 'https://nuvem-falsa.example' };

  // Sem o arquivo: nenhum endereço → o app recusa falar com a nuvem (antes: http://localhost:3000 ou a variável).
  assert.equal(config.escolherNuvemUrl({ empacotado: true, env, arquivo }), '');
  assert.match(config.problemaUrlNuvem('', { empacotado: true }), /sem o endereço da nuvem/);

  // Com o arquivo (salvo no Bloco de Notas: BOM, CRLF, barra no fim): vale ele, nunca a variável.
  fs.writeFileSync(arquivo, '\uFEFF{\r\n  "url": "https://bn.example.com/"\r\n}\r\n');
  assert.equal(config.escolherNuvemUrl({ empacotado: true, env, arquivo }), 'https://bn.example.com');
  assert.equal(config.problemaUrlNuvem('https://bn.example.com', { empacotado: true }), null);

  // Arquivo estragado: nenhum endereço (não cai para a variável).
  fs.writeFileSync(arquivo, '{"url": 42}');
  assert.equal(config.escolherNuvemUrl({ empacotado: true, env, arquivo }), '');
  fs.writeFileSync(arquivo, 'não é json');
  assert.equal(config.escolherNuvemUrl({ empacotado: true, env, arquivo }), '');

  // Pelo código-fonte (desenvolvimento e testes): a variável continua valendo; o arquivo, não.
  fs.writeFileSync(arquivo, '{"url": "https://bn.example.com"}');
  assert.equal(config.escolherNuvemUrl({ empacotado: false, env, arquivo }), 'https://nuvem-falsa.example');
  assert.equal(config.escolherNuvemUrl({ empacotado: false, env: {}, arquivo }), 'http://localhost:3000');
  assert.equal(config.escolherNuvemUrl({ empacotado: false, env: { CC_NUVEM_URL: 'http://localhost:4000///' }, arquivo }), 'http://localhost:4000');
});

test('app instalado: NODE_TLS_REJECT_UNAUTHORIZED é apagada (certificado sempre conferido)', () => {
  const env = { NODE_TLS_REJECT_UNAUTHORIZED: '0', OUTRA: '1' };
  config.protegerAmbiente({ empacotado: false, env });
  assert.equal(env.NODE_TLS_REJECT_UNAUTHORIZED, '0'); // pelo código-fonte, como está
  config.protegerAmbiente({ empacotado: true, env });
  assert.equal('NODE_TLS_REJECT_UNAUTHORIZED' in env, false);
  assert.equal(env.OUTRA, '1');
});

test('definir-nuvem: só https://, sem localhost, usuário/senha, ? ou #', () => {
  assert.equal(validarEnderecoNuvem(' https://bn-estoque.onrender.com/ '), 'https://bn-estoque.onrender.com');
  assert.equal(validarEnderecoNuvem('https://Exemplo.com.br/api//'), 'https://exemplo.com.br/api');
  for (const ruim of ['', 'bn.example.com', 'http://bn.example.com', 'https://localhost:3000', 'https://127.0.0.1',
    'https://u:s@bn.example.com', 'https://bn.example.com/?x=1', 'https://bn.example.com/#a', 'ftp://bn.example.com']) {
    assert.throws(() => validarEnderecoNuvem(ruim), Error, ruim);
  }
});

// ---------------- certificado recusado ----------------
const falhaDeRede = (code, fundo = false) => {
  const raiz = Object.assign(new Error('x'), { code });
  const cause = fundo ? Object.assign(new Error('socket'), { cause: raiz }) : raiz;
  return Object.assign(new TypeError('fetch failed'), { cause });
};

test('certificado recusado (relógio errado, wi-fi no meio): NUVEM_INSEGURA com mensagem clara, nada enviado', async () => {
  for (const code of ['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER']) {
    for (const fundo of [false, true]) {
      const api = criarApi({ baseUrl: 'https://bn.example.com', fetch: async () => { throw falhaDeRede(code, fundo); } });
      await assert.rejects(api.chamar('POST', '/v1/entrar', { corpo: { senha: 'x' } }), (e) => {
        assert.equal(e.codigo, 'NUVEM_INSEGURA', code);
        assert.match(e.message, /conexão segura/);
        assert.match(e.message, /data e a hora/);
        return true;
      });
    }
  }
  // Falta de internet de verdade continua SEM_INTERNET.
  for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'EAI_AGAIN']) {
    const api = criarApi({ baseUrl: 'https://bn.example.com', fetch: async () => { throw falhaDeRede(code); } });
    await assert.rejects(api.chamar('GET', '/v1/eu'), (e) => e.codigo === 'SEM_INTERNET');
  }
  const timeout = Object.assign(new DOMException('t', 'TimeoutError'));
  assert.equal(erroDeCertificado(timeout), false);
  assert.equal(erroDeCertificado(null), false);
});

test('sincronização com certificado recusado: aparece como sem conexão (e nada se perde)', async (t) => {
  const pasta = pastaTemp('cc-qa22-sync-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const conta = criarStore({ pastaBase: pasta, cofre: cofreFalso }).criar('loja.qa22');
  conta.criar({ cliente: 'Loja', referencia: 'R1', total_pecas: 1, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) });
  const { ErroApp } = require('../lib/api');
  const s = criarSincronizador({ conta, chamar: async () => { throw new ErroApp('certificado', 'NUVEM_INSEGURA'); } });
  const st = await s.agora();
  s.parar();
  assert.equal(st.erro, 'NUVEM_INSEGURA');
  assert.equal(st.online, false);
  assert.equal(st.pendentes, 1);
});

// ---------------- instalador antigo por cima do novo ----------------
test('dados de uma versão MAIS NOVA do programa: não são trocados por uma cópia vazia', (t) => {
  const pasta = pastaTemp('cc-qa22-versao-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  const arquivo = path.join(store.pastaContas, 'silva', 'dados.json');
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const futuro = JSON.stringify({ versao: 99, conta: { usuario: 'Silva', nome: 'Confecções Silva' }, cortes: { a: { id: 'a' } }, outbox: ['a'] });
  fs.writeFileSync(arquivo, futuro);

  assert.throws(() => store.abrir('Silva'), (e) => e.codigo === 'VERSAO_NOVA' && /versão mais nova/.test(e.message));
  assert.equal(fs.readFileSync(arquivo, 'utf8'), futuro); // intocado
  // A conta continua aparecendo na tela inicial (sumir faria a pessoa achar que perdeu tudo).
  assert.deepEqual(store.listarContas().map((c) => c.usuario), ['silva']);
  // Arquivo estragado continua sendo "não existe" (o backup em Documentos cobre esse caso).
  fs.writeFileSync(arquivo, '{"versao": 2, "conta"');
  assert.equal(store.abrir('Silva'), null);
});

// ---------------- safeStorage / DPAPI ----------------
test('"Manter conectado" com o cofre do Windows (DPAPI) falhando: não derruba o login nem grava o token aberto', (t) => {
  const pasta = pastaTemp('cc-qa22-cofre-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const cofreQuebrado = { disponivel: () => true, cifrar: () => { throw new Error('Error while encrypting the text provided to safeStorage.encryptString.'); }, decifrar: () => { throw new Error('x'); } };
  const conta = criarStore({ pastaBase: pasta, cofre: cofreQuebrado }).criar('loja.dpapi');
  conta.dados.manterConectado = true;
  assert.doesNotThrow(() => conta.guardarRefresh('refresh-de-teste'));
  assert.equal(conta.dados.sessao, null); // nada no disco (nem aberto)
  assert.equal(conta.lerRefresh(), 'refresh-de-teste'); // a sessão aberta continua
  conta.salvar();
  assert.equal(fs.readFileSync(conta.arquivo, 'utf8').includes('refresh-de-teste'), false);
  assert.doesNotThrow(() => conta.definirManterConectado(true));

  // Token gravado por outro usuário do Windows / "Local State" apagado: decifrar falha → pede a senha (null).
  const outra = criarStore({ pastaBase: pastaTemp('cc-qa22-cofre2-'), cofre: cofreQuebrado }).criar('loja.dpapi2');
  t.after(() => fs.rmSync(path.dirname(path.dirname(path.dirname(outra.arquivo))), { recursive: true, force: true }));
  outra.dados.sessao = { cifrado: true, valor: 'AAAA' };
  assert.equal(outra.lerRefresh(), null);
});

// ---------------- remover a conta com o antivírus segurando o arquivo ----------------
test('remover a conta do computador: tenta de novo se o Windows segura a pasta (EBUSY/EPERM)', (t) => {
  const pasta = pastaTemp('cc-qa22-rm-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  store.criar('loja.rm').salvar();
  const opcoes = [];
  const original = fs.rmSync;
  t.mock.method(fs, 'rmSync', (alvo, op) => { opcoes.push(op); return original(alvo, op); });
  store.remover('loja.rm');
  assert.ok(opcoes[0].maxRetries >= 3, 'rmSync sem novas tentativas');
  assert.equal(fs.existsSync(path.join(store.pastaContas, 'loja.rm')), false);
});

// ---------------- backup salvo pelo Bloco de Notas ----------------
test('backup aberto e salvo no Bloco de Notas (BOM + CRLF) continua carregando', (t) => {
  const pasta = pastaTemp('cc-qa22-bom-');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  const conteudo = montarConteudo('loja.bom', []);
  const arquivo = path.join(pasta, 'backup com espaço e ção.json');
  fs.writeFileSync(arquivo, '\uFEFF' + conteudo.replace(/\n/g, '\r\n'));
  const r = lerArquivoBackup(arquivo);
  assert.equal(r.usuario.toLowerCase(), 'loja.bom');
});

// ---------------- pastas com espaço, acento e nome de usuário do Windows ----------------
test('pasta do usuário com espaço, acento e caracteres não latinos (C:\\Users\\João Ção): grava e lê', (t) => {
  const raiz = pastaTemp('cc-qa22-nome-');
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const pasta = path.join(raiz, 'João Ção 王 Đức', 'AppData', 'Roaming', 'BN ESTOQUE');
  const store = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  const conta = store.criar('loja.acento');
  conta.criar({ cliente: 'Confecção São João', referencia: 'Ref Ç', total_pecas: 2, valor_peca_centavos: 150, data_entrada: new Date().toISOString().slice(0, 10) });
  const outra = criarStore({ pastaBase: pasta, cofre: cofreFalso });
  assert.equal(outra.abrir('loja.acento').pesquisar({ cliente: 'confeccao sao joao' }).length, 1);
  assert.match(config.idDoAparelho(pasta), /^[0-9a-f-]{36}$/);
});

// ---------------- conferência antes de gerar o instalador ----------------
function pastaDesktopFalsa(t) {
  const base = pastaTemp('cc-qa22-inst-');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(path.join(base, 'lib'));
  fs.mkdirSync(path.join(base, 'renderer'));
  fs.writeFileSync(path.join(base, 'main.js'), '// main\n');
  fs.writeFileSync(path.join(base, 'renderer', 'app.js'), 'const x = 1; // sem segredo\n');
  return base;
}

test('instalador: não gera sem a chave pública, sem o endereço https ou com um segredo dentro', (t) => {
  const base = pastaDesktopFalsa(t);
  let p = conferir(base);
  assert.equal(p.length, 2);
  assert.match(p.join('\n'), /chave pública/);
  assert.match(p.join('\n'), /endereço da nuvem/);

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(path.join(base, 'lib', 'licenca-publica.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
  fs.writeFileSync(path.join(base, 'lib', 'nuvem.json'), '{"url": "http://bn.example.com"}');
  p = conferir(base);
  assert.equal(p.length, 1);
  assert.match(p[0], /https/);

  fs.writeFileSync(path.join(base, 'lib', 'nuvem.json'), '{"url": "https://bn.example.com"}');
  assert.deepEqual(conferir(base), []);

  // Chave RSA no lugar da Ed25519.
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'pem' });
  fs.writeFileSync(path.join(base, 'lib', 'licenca-publica.pem'), rsa);
  assert.match(conferir(base).join('\n'), /Ed25519/);
  fs.writeFileSync(path.join(base, 'lib', 'licenca-publica.pem'), publicKey.export({ type: 'spki', format: 'pem' }));

  // Chave PRIVADA esquecida dentro de lib/ (iria para dentro do instalador).
  fs.writeFileSync(path.join(base, 'lib', 'licenca-privada.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }));
  assert.match(conferir(base).join('\n'), /segredo em lib[\\/]licenca-privada\.pem/);
  fs.rmSync(path.join(base, 'lib', 'licenca-privada.pem'));

  // Chave do Asaas (falsa) colada numa tela.
  fs.writeFileSync(path.join(base, 'renderer', 'tela.js'), `const k = '${'$' + 'aact' + '_prod_' + 'x'.repeat(12)}';\n`);
  assert.match(conferir(base).join('\n'), /segredo em renderer[\\/]tela\.js/);
});

test('instalador: o projeto real não tem segredo nos arquivos empacotados', () => {
  const p = conferir(DESKTOP).filter((x) => /segredo/.test(x));
  assert.deepEqual(p, []);
});

test('instalador: fuses ligados, conferência antes de empacotar, sem o mock, sem testes; sem DevTools no instalado', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8'));
  const b = pkg.build;
  assert.equal(b.beforePack, 'scripts/conferir-instalador.js');
  assert.ok(fs.existsSync(path.join(DESKTOP, b.beforePack)));
  assert.equal(typeof require(path.join(DESKTOP, b.beforePack)), 'function');
  assert.deepEqual(b.electronFuses, {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  });
  assert.ok(b.files.includes('!renderer/mock-cc.js'), 'o mock (contas de exemplo, painel Demonstração) não vai no instalador');
  assert.ok(!b.files.some((f) => /^test|scripts|\.env|nuvem/.test(f)));
  assert.equal(b.asar, undefined); // asar ligado (padrão): necessário para os fuses de integridade
  assert.equal(b.appId, 'br.com.bnestoque.app'); // trocar o appId faz o Windows instalar um 2º programa ao atualizar
  const main = fs.readFileSync(path.join(DESKTOP, 'main.js'), 'utf8');
  assert.match(main, /devTools: !config\.EMPACOTADO/);
  assert.match(main, /requestSingleInstanceLock\(\)/);
  // A tela sem o mock: sem window.cc ela mostra "Erro ao iniciar" (nunca as contas de exemplo).
  assert.match(fs.readFileSync(path.join(DESKTOP, 'renderer', 'js', 'app.js'), 'utf8'), /if \(!window\.cc\)/);
});
