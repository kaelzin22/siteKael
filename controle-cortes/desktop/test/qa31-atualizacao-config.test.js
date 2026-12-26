'use strict';
// QA 31 — configuração da atualização obrigatória: origem fixa (GitHub público, sem token), só no programa instalado do
// Windows, ponte IPC fechada, conferência do instalador, endereço da nuvem de produção para o GitHub Actions, o
// workflow (permissões mínimas, tag = versão) e a demonstração.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { escolherAtualizador, configurarAtualizador, ORIGEM, PREFIXO_TAG, NOME_PRODUTO } = require('../lib/atualizacao');
const { conferirAtualizacao } = require('../scripts/conferir-instalador');
const { lerNuvemProducao } = require('../scripts/nuvem-producao');

const DESKTOP = path.join(__dirname, '..');
const RAIZ_REPO = path.join(DESKTOP, '..', '..');
const ler = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const pkg = JSON.parse(ler(DESKTOP, 'package.json'));

function updaterGravador() {
  const u = { chamadas: [] };
  u.setFeedURL = (o) => u.chamadas.push(o);
  return u;
}

test('atualizador: só no programa instalado do Windows, com o nome de verdade; demonstração e outros sistemas nunca', () => {
  const real = updaterGravador();
  const carregar = (nome) => { assert.equal(nome, 'electron-updater'); return { autoUpdater: real }; };
  const pastaTestes = path.join(DESKTOP, 'test');
  const falso = path.join(pastaTestes, 'e2e', 'atualizador-falso.js');
  const env = { CC_TESTE_ATUALIZADOR: falso, CC_TESTE_ATUALIZACAO: '{"versao":"9.9.9"}' };

  const u = escolherAtualizador({ empacotado: true, plataforma: 'win32', nomeApp: NOME_PRODUTO, env, pastaTestes, carregar });
  assert.equal(u, real, 'instalado no Windows: o electron-updater (a variável de teste é ignorada)');
  assert.deepEqual(real.chamadas, [{ provider: 'github', owner: 'kaelzin22', repo: 'siteKael', private: false }]);
  assert.equal(real.autoDownload, false, 'só baixa depois do clique');
  assert.equal(real.autoInstallOnAppQuit, false, 'nunca instala escondido ao fechar');
  assert.equal(real.allowDowngrade, false);
  assert.equal(real.allowPrerelease, false);
  assert.equal(real.forceDevUpdateConfig, false);

  assert.equal(escolherAtualizador({ empacotado: true, plataforma: 'linux', nomeApp: NOME_PRODUTO, env, pastaTestes, carregar }), null);
  assert.equal(escolherAtualizador({ empacotado: true, plataforma: 'win32', nomeApp: 'BN ESTOQUE Demonstração', env, pastaTestes, carregar }), null, 'a demonstração tem outro nome');
  assert.equal(escolherAtualizador({ empacotado: true, plataforma: 'win32', nomeApp: NOME_PRODUTO, demo: true, env, pastaTestes, carregar }), null);
  assert.equal(escolherAtualizador({ empacotado: false, plataforma: 'win32', nomeApp: NOME_PRODUTO, env: {}, pastaTestes, carregar }), null, 'pelo código-fonte: desligado');

  // Pelo código-fonte, só um arquivo de dentro da pasta de testes pode ser o atualizador falso.
  const f = escolherAtualizador({ empacotado: false, env, pastaTestes });
  assert.equal(f.__falso, true);
  assert.equal(f.cfg.versao, '9.9.9');
  delete globalThis.__ccAtualizadorFalso;
  for (const fora of [path.join(DESKTOP, 'lib', 'api.js'), path.join(os.tmpdir(), 'x.js'), pastaTestes]) {
    assert.equal(escolherAtualizador({ empacotado: false, env: { CC_TESTE_ATUALIZADOR: fora }, pastaTestes, carregar: () => { throw new Error('não pode carregar ' + fora); } }), null, fora);
  }
});

test('atualizador: origem fixa no código = publish do package.json (repositório público, tag bn-estoque-v, release publicado)', () => {
  assert.deepEqual({ ...ORIGEM }, { provider: 'github', owner: 'kaelzin22', repo: 'siteKael' });
  assert.ok(Object.isFrozen(ORIGEM));
  assert.equal(PREFIXO_TAG, 'bn-estoque-v');
  assert.deepEqual(pkg.build.publish, [{ provider: 'github', owner: 'kaelzin22', repo: 'siteKael', private: false, releaseType: 'release', tagNamePrefix: 'bn-estoque-v' }]);
  assert.equal(pkg.productName, NOME_PRODUTO);
  assert.equal(pkg.build.productName, NOME_PRODUTO);
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  // electron-updater vai DENTRO do instalador (dependencies, não devDependencies), versão exata.
  assert.match(pkg.dependencies['electron-updater'], /^\d+\.\d+\.\d+$/);
  assert.equal((pkg.devDependencies || {})['electron-updater'], undefined);
  assert.deepEqual(conferirAtualizacao(DESKTOP), []);
  // Nome do instalador sem espaços (o mesmo no Release e no latest.yml).
  assert.equal(pkg.build.nsis.artifactName, 'BN-ESTOQUE-Setup-${version}.${ext}');
  // O app instalado nunca lê a origem de variável de ambiente nem de arquivo de fora: só lib/atualizacao.js.
  const lib = ler(DESKTOP, 'lib', 'atualizacao.js');
  assert.match(lib, /setFeedURL\(\{ \.\.\.ORIGEM, private: false \}\)/);
  const semComentarios = lib.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  assert.doesNotMatch(semComentarios, /GH_TOKEN|GITHUB_TOKEN|token:/);
});

test('conferir-instalador: recusa publish para outro repositório, com token, rascunho, outra tag ou versão estranha', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa31-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const gravar = (mudar) => {
    const p = JSON.parse(JSON.stringify(pkg));
    mudar(p);
    fs.writeFileSync(path.join(base, 'package.json'), JSON.stringify(p));
    return conferirAtualizacao(base).join('\n');
  };
  assert.equal(gravar(() => {}), '');
  assert.match(gravar((p) => { p.build.publish[0].owner = 'outra-pessoa'; }), /outra-pessoa\/siteKael/);
  assert.match(gravar((p) => { p.build.publish[0].repo = 'outro'; }), /kaelzin22\/outro/);
  assert.match(gravar((p) => { p.build.publish[0].provider = 'generic'; }), /generic/);
  assert.match(gravar((p) => { delete p.build.publish[0].private; }), /private/);
  assert.match(gravar((p) => { p.build.publish[0].token = 'x'; }), /token/);
  assert.match(gravar((p) => { p.build.publish[0].releaseType = 'draft'; }), /rascunho/);
  assert.match(gravar((p) => { p.build.publish[0].tagNamePrefix = 'v'; }), /tagNamePrefix/);
  assert.match(gravar((p) => { p.build.publish[0].host = 'exemplo.com'; }), /host/);
  assert.match(gravar((p) => { p.build.publish.push({ provider: 'github', owner: 'x', repo: 'y' }); }), /exatamente um/);
  assert.match(gravar((p) => { delete p.build.publish; }), /exatamente um/);
  assert.match(gravar((p) => { p.version = '2.0'; }), /version/);
  // O gancho do electron-builder e o comando à mão chamam a conferência.
  const src = ler(DESKTOP, 'scripts', 'conferir-instalador.js');
  assert.equal((src.match(/conferirAtualizacao\(\)/g) || []).length, 2);
});

test('ponte: a tela só fala com a atualização por atualizacao.estado/instalar e pelo evento "atualizacao"', () => {
  const preload = ler(DESKTOP, 'preload.js');
  assert.match(preload, /'atualizacao\.estado', 'atualizacao\.instalar'/);
  assert.match(preload, /const EVENTOS = \['sync', 'aprovacao', 'atualizacao'\];/);
  const main = ler(DESKTOP, 'main.js');
  assert.match(main, /escolherAtualizador\(\{\s*empacotado: config\.EMPACOTADO/);
  assert.match(main, /webContents\.send\('atualizacao', estado\)/);
  assert.match(main, /globalThis\.__ccAtualizacao = atualizacao; \/\/ só testes/);
  assert.match(main, /atualizador\.__falso && !config\.EMPACOTADO/);
  // As telas não falam direto com o GitHub nem carregam o electron-updater.
  const html = ler(DESKTOP, 'renderer', 'index.html');
  assert.match(html, /<script src="js\/atualizacao\.js"><\/script>\s*<script src="js\/app\.js"><\/script>/);
  const tela = ler(DESKTOP, 'renderer', 'js', 'atualizacao.js');
  assert.doesNotMatch(tela, /github|electron-updater|require\(|fetch\(/i);
  assert.match(tela, /cc\(\)\.atualizacao\.instalar\(\)/);
  // O atualizador falso de teste fica fora do instalador (test/ não vai no build.files).
  assert.ok(!pkg.build.files.some((f) => /^test/.test(f)));
});

test('nuvem-producao.txt: vazio ou só com comentários → erro claro; endereço https → normalizado; http, dois endereços → erro', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-qa31-np-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const arq = path.join(base, 'nuvem-producao.txt');
  const com = (texto) => { fs.writeFileSync(arq, texto); return lerNuvemProducao(arq); };
  assert.throws(() => lerNuvemProducao(path.join(base, 'nao-existe.txt')), /Não achei/);
  assert.throws(() => com(''), /está vazio/);
  assert.throws(() => com('# Exemplo: https://bn-estoque.onrender.com\n\n'), /está vazio/);
  assert.equal(com('\uFEFFhttps://bn-estoque.onrender.com/\r\n'), 'https://bn-estoque.onrender.com');
  assert.equal(com('# comentário\nhttps://nuvem.bnestoque.com.br\n'), 'https://nuvem.bnestoque.com.br');
  assert.throws(() => com('http://bn-estoque.onrender.com'), /https/);
  assert.throws(() => com('https://a.onrender.com\nhttps://b.onrender.com'), /mais de um/);
  assert.throws(() => com('COLOQUE-AQUI'), /inválido/);
  // O arquivo do projeto existe e, até o dia do lançamento, está vazio (o GitHub não gera instalador sem ele).
  const real = ler(DESKTOP, 'nuvem-producao.txt');
  assert.doesNotMatch(real.replace(/^#.*$/gm, ''), /\S/, 'deve ficar sem endereço até a nuvem existir (troque este teste no dia)');
});

test('workflow do GitHub: permissões mínimas, só ações oficiais com versão fixa, tag = versão, nuvem do arquivo', () => {
  const yaml = require('js-yaml');
  const texto = ler(RAIZ_REPO, '.github', 'workflows', 'bn-estoque.yml');
  const wf = yaml.load(texto);
  assert.deepEqual(wf.permissions, { contents: 'read' });
  assert.deepEqual(wf.on.push.tags, [PREFIXO_TAG + '*']);
  assert.deepEqual(wf.on.push.branches, ['claude/**']);
  assert.ok(wf.on.pull_request);
  assert.deepEqual(wf.jobs.testes.strategy.matrix.os.slice().sort(), ['ubuntu-latest', 'windows-latest']);
  const inst = wf.jobs.instalador;
  assert.equal(inst['runs-on'], 'windows-latest');
  assert.deepEqual(inst.permissions, { contents: 'write' });
  assert.equal(inst.needs, 'testes');
  assert.match(inst.if, /refs\/tags\/bn-estoque-v/);
  for (const [nome, job] of Object.entries(wf.jobs)) {
    for (const passo of job.steps) {
      if (passo.uses) assert.match(passo.uses, /^actions\/(checkout|setup-node|upload-artifact)@v\d+$/, `${nome}: ${passo.uses}`);
      if (passo.uses && passo.uses.startsWith('actions/checkout')) assert.equal(passo.with['persist-credentials'], false);
      if (passo.uses && passo.uses.startsWith('actions/setup-node')) assert.equal(String(passo.with['node-version']), '22');
    }
  }
  // Nenhum segredo além do GITHUB_TOKEN automático (e só no job do instalador).
  assert.deepEqual([...new Set(texto.match(/secrets\.[A-Za-z_]+/g))], ['secrets.GITHUB_TOKEN']);
  assert.doesNotMatch(JSON.stringify(wf.jobs.testes), /secrets\./);
  const passos = inst.steps.map((p) => p.run || '').join('\n');
  assert.match(passos, /VERSAO_TAG="\$\{TAG#bn-estoque-v\}"/);
  assert.match(passos, /require\('\.\/package\.json'\)\.version/);
  assert.match(passos, /node scripts\/nuvem-producao\.js/);
  assert.match(passos, /npm run copiar-chave -- "\$NUVEM"/);
  assert.match(passos, /npm run definir-nuvem -- "\$NUVEM"/);
  assert.match(passos, /electron-builder --win nsis --publish always/);
  // Valores de fora (tag, endereço) entram por variável de ambiente, nunca colados no script (injeção).
  assert.doesNotMatch(passos, /\$\{\{/);
  assert.equal(inst.defaults.run.shell, 'bash');
});

test('demonstração: a atualização de mentira existe, não bloqueia ao abrir e não instala sem uma atualização', async () => {
  const MOCK = ler(DESKTOP, 'renderer', 'mock-cc.js');
  const falso = () => new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : falso()), apply: () => falso(), set: () => true });
  const ctx = { console: { ...console, info() {} }, URLSearchParams, Intl, Date, Math, JSON, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
    crypto: require('node:crypto').webcrypto, Error, Object, Array, String, Number, RegExp, Map, Set };
  ctx.window = ctx;
  ctx.location = { search: '', hash: '', reload() {} };
  ctx.addEventListener = () => {};
  ctx.document = { body: null, addEventListener() {}, createElement: () => falso() };
  vm.createContext(ctx);
  vm.runInContext(MOCK, ctx, { filename: 'mock-cc.js' });
  const s = await ctx.cc.atualizacao.estado();
  assert.equal(s.estado, 'atualizado');
  assert.equal(s.bloqueia, false);
  assert.equal(s.primeiraVerificacao, false);
  await assert.rejects(ctx.cc.atualizacao.instalar(), (e) => e.codigo === 'SEM_ATUALIZACAO');
  assert.match(MOCK, /item\('Simular atualização disponível'/);
  assert.match(MOCK, /o programa reiniciaria aqui/);
});
