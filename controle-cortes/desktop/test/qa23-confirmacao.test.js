'use strict';
// QA 23 (confirmação antes do lançamento): ataque ao que mudou nas rodadas 20-22, lado do app.
// - Tela de pagamento: conta bloqueada que PAGAVA com 24+ pagamentos no histórico (a nuvem manda no máximo 24) via
//   "Conta desbloqueada!" — contar os itens não serve; agora compara o pagamento mais novo.
// - Certificado: códigos da lista de revogação (CRL), INVALID_CA, PATH_LENGTH_EXCEEDED e INVALID_PURPOSE apareciam
//   como "Sem internet".
// - Conferência do instalador: tudo depois de "https://" na mesma linha era tratado como comentário (segredo passava);
//   chave do Asaas no formato antigo ($aact_ + letras, sem prod/hmlg) não era vista.
// - Renovar a sessão manda o usuário (a nuvem só diz "bloqueado" se for NESTA conta).
// - Renomear perfil que ganhou PIN em outro computador: a janela sem campo de PIN repetia o erro para sempre.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { criarApi, erroDeCertificado } = require('../lib/api');
const { criarNucleo, criarSessao } = require('../lib/nucleo');
const { emitirLicenca } = require('../../nuvem/lib/licenca');
const { conferir } = require('../scripts/conferir-instalador');
const { pastaTemp, cofreFalso } = require('./ajuda');

const RENDERER = path.join(__dirname, '..', 'renderer');

// ---------------- tela de pagamento (renderer/js/telas/pagamento.js num vm, com um DOM de mentira) ----------------
/** Nó qualquer: toda propriedade/método existe e não faz nada (o que importa aqui são os textos e os toasts). */
function noFalso() {
  const guardado = {};
  const alvo = function () {};
  return new Proxy(alvo, {
    get: (_t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : Object.hasOwn(guardado, k) ? guardado[k] : noFalso()),
    set: (_t, k, v) => { guardado[k] = v; return true; },
    apply: () => noFalso(),
  });
}

function carregarPagamento(cc) {
  const textos = [], toasts = [];
  const UI = new Proxy({
    h: (_tag, props) => { if (props && typeof props.text === 'string') textos.push(props.text); return noFalso(); },
    limpar: () => noFalso(),
    toast: (m) => toasts.push(m),
    fmtData: (d) => String(d),
    fmtNum: (n) => String(n),
    fmtReal: (n) => String(n),
    hojeBrasil: () => '2026-12-26',
    diasEntre: () => 0,
    telas: {},
    app: { tratarErro: () => false, aposPagamento: () => {}, mostrarApp: () => {}, pedirSairDaConta: () => {} },
  }, { get: (t, k) => (Object.hasOwn(t, k) ? t[k] : () => noFalso()) });
  const janela = { UI, cc };
  const ctx = vm.createContext({ window: janela, setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {}, console, Date, JSON, Array, Promise });
  vm.runInContext(fs.readFileSync(path.join(RENDERER, 'js', 'telas', 'pagamento.js'), 'utf8'), ctx);
  return { tela: UI.telas.pagamento, textos, toasts };
}

const esperar = () => new Promise((r) => setTimeout(r, 20));
const historico = (n, primeiro = 'pay_old') => Array.from({ length: n }, (_, i) => ({ pago_em: `2025-${String(12 - (i % 12)).padStart(2, '0')}-01T10:00:00Z`, valor_centavos: 8990, forma: 'PIX', referencia: i === 0 ? primeiro : 'pay_' + i }));

async function abrirBloqueadaELiberar({ antes, depois }) {
  const conta = { nome: 'Empresa', usuario: 'empresa', status: 'cancelada', pago_ate: '2027-01-10' };
  let consultas = 0;
  const cc = {
    estadoLogin: async () => ({ precisaPagar: false, conta: { ...conta, status: 'ativa' } }),
    pagamento: { estado: async () => ({ status: consultas++ === 0 ? 'cancelada' : 'ativa', pago_ate: '2027-01-10', historico: consultas === 1 ? antes : depois, cobranca_atual: null, valor_centavos: 8990 }) },
  };
  const { tela, textos, toasts } = carregarPagamento(cc);
  const t = tela.mostrar(noFalso(), { login: { conta, precisaPagar: true } });
  await esperar();
  t.aoSync({ precisaPagar: false });
  await esperar();
  return { textos, toasts };
}

test('tela de pagamento: conta bloqueada que PAGOU, com 24 pagamentos no histórico (o máximo que a nuvem manda): "Pagamento confirmado!"', async () => {
  const antes = historico(24);
  const depois = [{ pago_em: '2026-12-26T12:00:00Z', valor_centavos: 8990, forma: 'PIX', referencia: 'pay_novo' }, ...antes.slice(0, 23)];
  const { textos, toasts } = await abrirBloqueadaELiberar({ antes, depois });
  assert.ok(textos.includes('Pagamento confirmado!'), JSON.stringify(textos.slice(-6)));
  assert.ok(!textos.includes('Conta desbloqueada!'));
  assert.ok(toasts.some((m) => /Pagamento confirmado/.test(m)));
});

test('tela de pagamento: conta bloqueada que o admin só DESBLOQUEOU (histórico igual): "Conta desbloqueada!"', async () => {
  for (const n of [0, 3, 24]) {
    const antes = historico(n);
    const { textos } = await abrirBloqueadaELiberar({ antes, depois: antes.map((x) => ({ ...x })) });
    assert.ok(textos.includes('Conta desbloqueada!'), `${n} pagamentos: ${JSON.stringify(textos.slice(-6))}`);
  }
  // Primeiro pagamento da vida da conta (histórico vazio → 1): pagou.
  const { textos } = await abrirBloqueadaELiberar({ antes: [], depois: historico(1, 'pay_1o') });
  assert.ok(textos.includes('Pagamento confirmado!'));
});

// ---------------- certificado ----------------
test('certificado: códigos de CRL / INVALID_CA / PATH_LENGTH_EXCEEDED / INVALID_PURPOSE são NUVEM_INSEGURA; rede caída continua SEM_INTERNET', async () => {
  const falha = (code) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('x'), { code }) });
  for (const code of ['UNABLE_TO_GET_CRL', 'CRL_HAS_EXPIRED', 'CRL_NOT_YET_VALID', 'CRL_SIGNATURE_FAILURE', 'UNABLE_TO_DECRYPT_CRL_SIGNATURE',
    'ERROR_IN_CRL_NEXT_UPDATE_FIELD', 'INVALID_CA', 'PATH_LENGTH_EXCEEDED', 'INVALID_PURPOSE', 'CERT_REVOKED', 'CERT_UNTRUSTED', 'CERT_REJECTED',
    'CERT_CHAIN_TOO_LONG', 'UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY', 'ERROR_IN_CERT_NOT_AFTER_FIELD', 'HOSTNAME_MISMATCH']) {
    const api = criarApi({ baseUrl: 'https://bn.example.com', fetch: async () => { throw falha(code); } });
    await assert.rejects(api.chamar('GET', '/v1/eu'), (e) => e.codigo === 'NUVEM_INSEGURA', code);
  }
  for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'UND_ERR_SOCKET',
    'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_CLOSED', 'EAI_AGAIN']) {
    assert.equal(erroDeCertificado(falha(code)), false, code);
  }
});

// ---------------- conferência do instalador ----------------
function pastaInstalador(t) {
  const base = pastaTemp('cc-qa23-inst-');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(path.join(base, 'lib'));
  fs.mkdirSync(path.join(base, 'renderer'));
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(path.join(base, 'lib', 'licenca-publica.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
  fs.writeFileSync(path.join(base, 'lib', 'nuvem.json'), JSON.stringify({ url: 'https://bn.example.com' }));
  fs.writeFileSync(path.join(base, 'main.js'), "'use strict';\n");
  return base;
}
// Montadas por partes (o `git grep` de segredos antes do commit não pode achar este arquivo). Valores falsos.
const CHAVE_NOVA = '$aact' + '_prod_' + '000falsa000';
const CHAVE_ANTIGA = '$aact' + '_' + 'Zm9vYmFyZmFsc2FmYWxzYWZhbHNhZmFsc2E';

test('instalador: segredo depois de "https://" na mesma linha (JS e HTML) e chave do Asaas no formato antigo são achados', (t) => {
  const base = pastaInstalador(t);
  assert.deepEqual(conferir(base), [], 'pasta limpa (com a chave PÚBLICA de verdade) passa');
  fs.writeFileSync(path.join(base, 'lib', 'x.js'), `fetch('https://api.asaas.com/v3', { headers: { access_token: '${CHAVE_NOVA}' } });\n`);
  assert.match(conferir(base).join('\n'), /lib[\\/]x\.js/);
  fs.rmSync(path.join(base, 'lib', 'x.js'));
  fs.writeFileSync(path.join(base, 'renderer', 'y.html'), `<a href="https://x.example">${CHAVE_NOVA}</a>\n`);
  assert.match(conferir(base).join('\n'), /renderer[\\/]y\.html/);
  fs.rmSync(path.join(base, 'renderer', 'y.html'));
  fs.writeFileSync(path.join(base, 'lib', 'z.js'), `const k = '${CHAVE_ANTIGA}';\n`);
  assert.match(conferir(base).join('\n'), /lib[\\/]z\.js/);
  fs.rmSync(path.join(base, 'lib', 'z.js'));
  // Comentários de código continuam não contando (avisos do próprio projeto); nomes curtos de exemplo também não.
  fs.writeFileSync(path.join(base, 'lib', 'ok.js'), `// nunca pôr ${CHAVE_NOVA} aqui\n/* nem ${CHAVE_ANTIGA} */\nconst exemplo = '$aact_x'; // ${CHAVE_NOVA}\n`);
  assert.deepEqual(conferir(base), []);
  // E o app de verdade não tem nada (só pode faltar a chave/endereço, que não estão no git).
  assert.deepEqual(conferir(path.join(__dirname, '..')).filter((p) => /segredo/.test(p)), []);
});

// ---------------- renovar manda o usuário ----------------
test('renovar a sessão (e "Manter conectado") manda o usuário da conta para a nuvem', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const deviceId = crypto.randomUUID();
  const contaId = crypto.randomUUID();
  const conta = { id: contaId, nome: 'Empresa', usuario: 'empresa.x', status: 'ativa', pago_ate: '2999-01-01', super_admin: false };
  const perfil = { id: crypto.randomUUID(), nome: 'Ana' };
  const licenca = () => emitirLicenca({ conta_id: contaId, perfil_id: null, device_id: deviceId, status: 'ativa',
    valido_ate: new Date(Date.now() + 30 * 86400_000).toISOString(), emitido_em: new Date().toISOString() }, privateKey);
  const sessao = () => ({ access_token: 'a', refresh_token: 'r'.repeat(64), conta, perfis: [perfil], licenca: licenca() });
  const renovacoes = [];
  const fetch = async (url, op) => {
    const rota = new URL(url).pathname;
    const corpo = op.body ? JSON.parse(op.body) : undefined;
    let r;
    if (rota === '/v1/renovar') { renovacoes.push(corpo); r = sessao(); }
    else if (rota === '/v1/entrar') r = sessao();
    else if (rota === '/v1/eu') r = { conta, perfis: [perfil], licenca: licenca() };
    else if (rota === '/v1/perfis') r = [perfil];
    else r = { ok: true, cortes: [], rev_atual: 0, reset: false, mais: false, aplicadas: [], rejeitadas: [] };
    return new Response(JSON.stringify(r), { status: 200 });
  };
  const nucleo = criarNucleo({
    pastaDados: pastaTemp(), pastaDocumentos: pastaTemp('cc-docs-'), cofre: cofreFalso, api: criarApi({ baseUrl: 'http://nuvem.teste', fetch }),
    chavePublicaPem: publicKey.export({ type: 'spki', format: 'pem' }), deviceId, intervaloSyncMs: 3600_000, esperaBackupMs: 5, intervaloPagamentoMs: 3600_000, dialogos: {},
  });
  await nucleo.entrar({ usuario: 'empresa.x', senha: 'segredo123', manterConectado: true });
  await nucleo.fecharConta();
  await nucleo.entrarAutomatico({ usuario: 'empresa.x' });
  assert.equal(renovacoes.length, 1);
  assert.equal(renovacoes[0].usuario, 'empresa.x');
  assert.equal(renovacoes[0].device_id, deviceId);
  await nucleo.encerrar();
  // Renovação no meio do uso (sessão do computador).
  const contaLocal = { dados: { conta: { usuario: 'empresa.x' } }, lerRefresh: () => 'r'.repeat(64), guardarRefresh() {}, salvar() {} };
  const s = criarSessao({ api: criarApi({ baseUrl: 'http://nuvem.teste', fetch }), conta: contaLocal, deviceId, aoAtualizar: () => {} });
  await s.renovar();
  assert.equal(renovacoes.length, 2);
  assert.equal(renovacoes[1].usuario, 'empresa.x');
});

// ---------------- bloqueado + arquivo de versão mais nova ----------------
test('entrar num computador bloqueado com o arquivo da conta de uma versão mais nova: o aviso é o do bloqueio', async () => {
  const pastaDados = pastaTemp();
  const pastaConta = path.join(pastaDados, 'contas', 'empresa.y');
  fs.mkdirSync(pastaConta, { recursive: true });
  fs.writeFileSync(path.join(pastaConta, 'dados.json'), JSON.stringify({ versao: 99, conta: { usuario: 'empresa.y' } }));
  const fetch = async () => new Response(JSON.stringify({ erro: 'Este computador foi bloqueado pelo computador principal da conta.', codigo: 'APARELHO_BLOQUEADO' }), { status: 403 });
  const nucleo = criarNucleo({
    pastaDados, pastaDocumentos: pastaTemp('cc-docs-'), cofre: cofreFalso, api: criarApi({ baseUrl: 'http://nuvem.teste', fetch }),
    chavePublicaPem: null, deviceId: crypto.randomUUID(), intervaloSyncMs: 3600_000, esperaBackupMs: 5, intervaloPagamentoMs: 3600_000, dialogos: {},
  });
  await assert.rejects(nucleo.entrar({ usuario: 'empresa.y', senha: 'segredo123' }), (e) => e.codigo === 'APARELHO_BLOQUEADO');
  // O arquivo da versão nova continua lá, intacto.
  assert.equal(JSON.parse(fs.readFileSync(path.join(pastaConta, 'dados.json'), 'utf8')).versao, 99);
});
