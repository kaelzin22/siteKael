'use strict';
// QA23 — app REAL falando com a nuvem por HTTPS local (proxy no script, certificado trocável): certificado
// autoassinado no cadastro, no "Entrar" e NO MEIO da sessão (a barra de sincronização e os
// avisos falam do certificado, não "Sem internet"); certificado bom de novo → sincroniza; a rede cai e volta →
// sincroniza sozinha. Os certificados são gerados na hora (openssl) dentro da pasta do teste — nada vai para o git.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa23-certificado.js
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const L = require('./qa2-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa23c' + Date.now().toString(36).slice(-5), SENHA = 'senha123';

/** CA de teste + certificado "localhost" assinado por ela (confiável via NODE_EXTRA_CA_CERTS) + um autoassinado. */
function gerarCertificados(dir) {
  const o = (...a) => execFileSync('openssl', a, { cwd: dir, stdio: 'ignore' });
  o('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-days', '2', '-subj', '/CN=QA23 CA');
  o('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'bom.key', '-out', 'bom.csr', '-subj', '/CN=localhost');
  fs.writeFileSync(path.join(dir, 'ext.cnf'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\n');
  o('x509', '-req', '-in', 'bom.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'bom.crt', '-days', '2', '-extfile', 'ext.cnf');
  o('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'auto.key', '-out', 'auto.crt', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost');
  const extra = process.env.NODE_EXTRA_CA_CERTS && fs.existsSync(process.env.NODE_EXTRA_CA_CERTS) ? fs.readFileSync(process.env.NODE_EXTRA_CA_CERTS) : '';
  fs.writeFileSync(path.join(dir, 'confiaveis.crt'), Buffer.concat([Buffer.from(extra), fs.readFileSync(path.join(dir, 'ca.crt'))]));
  const ler = (n) => fs.readFileSync(path.join(dir, n));
  return { bom: { key: ler('bom.key'), cert: ler('bom.crt') }, auto: { key: ler('auto.key'), cert: ler('auto.crt') }, confiaveis: path.join(dir, 'confiaveis.crt') };
}

(async () => {
  const amb = L.criarAmbiente('qa23-certificado');
  console.log('dir:', amb.dir);
  const pastaCert = path.join(amb.dir, 'cert');
  fs.mkdirSync(pastaCert);
  const C = gerarCertificados(pastaCert);
  const conexoes = new Set();
  let derrubar = false, proxy = null;
  try {
    await L.iniciarNuvem(amb);
    proxy = https.createServer(C.auto, (req, res) => {
      if (derrubar) { req.socket.destroy(); return; }
      const p = http.request({ host: '127.0.0.1', port: amb.porta, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      p.on('error', () => res.destroy());
      req.pipe(p);
    });
    proxy.on('connection', (s) => { conexoes.add(s); s.on('close', () => conexoes.delete(s)); });
    await new Promise((ok) => proxy.listen(0, ok));
    const urlTls = `https://localhost:${proxy.address().port}`;
    const certificado = (bom) => { proxy.setSecureContext(bom ? C.bom : C.auto); for (const s of conexoes) s.destroy(); };

    const A = await L.abrir(amb, 'A', { env: { CC_NUVEM_URL: urlTls, NODE_EXTRA_CA_CERTS: C.confiaveis } });
    const w = A.w;
    await L.vigiarToasts(A);
    const barra = () => w.evaluate(() => { const b = document.querySelector('.sync'); return { txt: b.textContent.trim(), title: b.title }; });

    // 1) Cadastro com certificado autoassinado
    await L.registrarUI(A, 'Oficina Certificado', U, SENHA);
    await w.waitForFunction(() => [...document.querySelectorAll('.msg-erro')].some((e) => !e.hidden && e.textContent.trim()), null, { timeout: 15000 }).catch(() => {});
    let e = await L.erroNaTela(A);
    conferir(/certificado de segurança/.test(e) && /data e a hora/.test(e) && !/Sem internet/i.test(e), 'cadastro com certificado autoassinado: mensagem do certificado', 'cadastro com certificado autoassinado: "' + e + '"');

    // 2) Certificado bom: cria a conta e abre
    certificado(true);
    await w.click('button:has-text("Criar conta e continuar")');
    await w.waitForSelector('form.form-auth [name=codigo]', { timeout: 15000 });
    await w.fill('form.form-auth [name=codigo]', await L.ultimoCodigo(amb, L.emailDe(U)));
    await L.esperarFase(A, 'pagamento', 20000);
    await L.admin(amb, 'teste_gratis', U, { horas: 24 });
    await L.esperarFase(A, 'perfis', 25000);
    await L.escolherPerfil(A, 'Ana');
    R.ok('certificado confiável: conta criada e aberta');
    await L.lerToasts(A);

    // 3) Certificado recusado NO MEIO da sessão (wi-fi de hotel, relógio errado)
    certificado(false);
    await w.evaluate(() => window.cc.cortes.criar({ cliente: 'Cliente Cert', referencia: 'C-1', total_pecas: 10, data_entrada: window.UI.hoje() }));
    await w.waitForFunction(() => /Offline/.test(document.querySelector('.sync').textContent), null, { timeout: 20000 }).catch(() => {});
    let s = await w.evaluate(() => window.cc.sync.estado());
    conferir(s.online === false && s.erro === 'NUVEM_INSEGURA' && s.pendentes === 1, 'sessão com certificado recusado: offline, NUVEM_INSEGURA, 1 pendente', 'sessão com certificado recusado: ' + JSON.stringify({ online: s.online, erro: s.erro, pend: s.pendentes }));
    await L.esperar(500);
    let t = await L.lerToasts(A);
    conferir(t.some((x) => /certificado/.test(x)) && !t.some((x) => /^Sem internet/.test(x)), 'aviso da queda fala do certificado', 'aviso da queda: ' + JSON.stringify(t));
    let b = await barra();
    conferir(/Offline · 1 pendente/.test(b.txt) && /conexão segura/.test(b.title) && !/Sem internet/.test(b.title), 'barra: "' + b.txt + '" / dica fala da conexão segura', 'barra: ' + JSON.stringify(b));
    await w.click('.sync');
    await w.waitForFunction(() => !document.querySelector('.sync').classList.contains('girando'), null, { timeout: 20000 });
    t = await L.lerToasts(A);
    conferir(t.length === 1 && /certificado/.test(t[0]), 'clique em sincronizar: aviso do certificado', 'clique em sincronizar: ' + JSON.stringify(t));

    // Configurações → Perfis com o certificado recusado: a lista do cache (antes: "Não foi possível carregar").
    await L.irConfig(A, 'perfis');
    await w.waitForSelector('.config-conteudo .estado-vazio, .config-conteudo :text("Ana")', { timeout: 10000 }).catch(() => {});
    await L.esperar(800);
    const cfg = await w.evaluate(() => (document.querySelector('.config-conteudo') || document.querySelector('#raiz')).innerText);
    conferir(/Ana/.test(cfg) && !/Não foi possível carregar/.test(cfg), 'Configurações → Perfis com o certificado recusado: lista do cache', 'Configurações → Perfis com o certificado recusado: ' + cfg.replace(/\s+/g, ' ').slice(0, 200));
    await w.click('.aba[data-aba=home]');
    await L.lerToasts(A);

    // 4) Certificado bom de novo: o pendente sobe
    certificado(true);
    await w.click('.sync');
    await w.waitForFunction(() => /^Sincronizado/.test(document.querySelector('.sync').textContent.trim()), null, { timeout: 20000 }).catch(() => {});
    s = await w.evaluate(() => window.cc.sync.estado());
    conferir(s.online && !s.erro && !s.pendentes, 'certificado bom de novo: sincronizado, nada pendente', 'depois do certificado bom: ' + JSON.stringify({ online: s.online, erro: s.erro, pend: s.pendentes }));
    t = await L.lerToasts(A);
    conferir(t.some((x) => /restabelecida/.test(x)), 'aviso "Conexão restabelecida"', 'sem aviso de volta: ' + JSON.stringify(t));

    // 5) A rede cai e volta: sincroniza sozinha
    derrubar = true; for (const so of conexoes) so.destroy();
    await w.evaluate(() => window.cc.cortes.criar({ cliente: 'Cliente Cert', referencia: 'C-2', total_pecas: 5, data_entrada: window.UI.hoje() }));
    await w.waitForFunction(() => /Offline/.test(document.querySelector('.sync').textContent), null, { timeout: 20000 }).catch(() => {});
    s = await w.evaluate(() => window.cc.sync.estado());
    t = await L.lerToasts(A);
    conferir(s.erro === 'SEM_INTERNET' && t.some((x) => /^Sem internet/.test(x)), 'rede fora: "Sem internet" (não o aviso do certificado)', 'rede fora: ' + JSON.stringify({ erro: s.erro, t }));
    derrubar = false;
    const t0 = Date.now();
    let voltou = false;
    while (!voltou && Date.now() - t0 < 90000) {
      await L.esperar(1000);
      s = await w.evaluate(() => window.cc.sync.estado());
      voltou = s.online && !s.erro && !s.pendentes;
    }
    conferir(voltou, `rede voltou: sincronizou sozinha em ${Math.round((Date.now() - t0) / 1000)} s`, 'rede voltou: não sincronizou sozinha em 90 s');
    const naNuvem = await L.api(amb, 'GET', '/v1/sync?desde=0', null, (await L.entrarApi(amb, U, SENHA, 'conferir')).token);
    const refs = (naNuvem.corpo.cortes || []).map((c) => c.referencia).sort().join(',');
    conferir(refs === 'C-1,C-2', 'na nuvem: C-1 e C-2', 'na nuvem: ' + refs);

    // 6) Entrar de novo (círculo da conta + senha) com o certificado recusado
    await w.evaluate(() => window.cc.fecharConta());
    await w.reload();
    await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial');
    certificado(false);
    await L.entrarUI(A, U, SENHA);
    await w.waitForFunction(() => [...document.querySelectorAll('.msg-erro')].some((e) => !e.hidden && e.textContent.trim()), null, { timeout: 15000 }).catch(() => {});
    e = await L.erroNaTela(A);
    conferir(/certificado de segurança/.test(e), 'entrar com a senha + certificado recusado: mensagem do certificado', 'entrar com a senha + certificado recusado: "' + e + '"');

    for (const pc of amb.apps) {
      const er = pc.erros.filter((x) => !/Failed to load resource|net::ERR/.test(x));
      conferir(!er.length, `${pc.nome}: nenhum erro no console`, `${pc.nome}: ${er.length} erro(s): ${er.slice(0, 4).join(' | ')}`);
    }
  } catch (err) {
    R.bug('o roteiro parou: ' + (err && err.stack || err));
  } finally {
    await L.encerrarTudo(amb);
    if (proxy) { for (const so of conexoes) so.destroy(); proxy.close(); }
    console.log('\nRESUMO: ' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' BUG(s)');
    process.exit(0);
  }
})();
