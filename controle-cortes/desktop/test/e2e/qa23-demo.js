'use strict';
// QA23 — DEMONSTRAÇÃO (mock-cc.js no navegador): todas as abas e seções de Configurações, todas as opções do painel
// "Demonstração" (validade, vencimento, teste grátis, principal, limite de uso, computador novo + "Permitir" na caixa de
// entrada de teste, senha trocada, bloqueado, sem internet, conta sem e-mail, 5 computadores), os cenários da URL e
// nenhum erro no console. Também: "Fazer a assinatura vencer" com um teste grátis em andamento trava a conta (antes
// dizia "Assinatura vencida." e continuava liberada pelo teste).
// Rodar: cd desktop && node test/e2e/qa23-demo.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('./qa2-lib').vigiarBugs(); // QA 29: terminou com BUG → código de saída 1
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const SHOTS = path.join(process.env.QA2_DIR || '/tmp/claude-0/s/645939933485/scratchpad/qa-e2e', 'qa23-demo-' + Date.now().toString(36));
fs.mkdirSync(SHOTS, { recursive: true });
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const linhas = [];
const ok = (t) => { linhas.push('OK   ' + t); console.log('OK   ' + t); };
const bug = (t) => { linhas.push('BUG  ' + t); console.log('BUG  ' + t); };
const info = (t) => console.log('INFO ' + t);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function servir() {
  return new Promise((r) => {
    const s = http.createServer((req, res) => {
      const p = path.normalize(path.join(RENDERER, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!p.startsWith(RENDERER) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, () => r(s));
  });
}

(async () => {
  const srv = await servir();
  const base = `http://localhost:${srv.address().port}/index.html`;
  const nav = await chromium.launch();
  const erros = [];
  let n = 0;
  async function pagina(q = '') {
    const ctx = await nav.newContext({ viewport: { width: 1366, height: 768 } });
    const w = await ctx.newPage();
    w.on('pageerror', (e) => erros.push(`[${q}] pageerror: ${e.message}`));
    w.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') erros.push(`[${q}] console.${m.type()}: ${m.text().slice(0, 200)}`); });
    await w.goto(base + q);
    await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial');
    return w;
  }
  const fase = (w) => w.evaluate(() => window.UI.app.estado.fase);
  const esperarFase = (w, f, ms = 15000) => w.waitForFunction((x) => window.UI.app.estado.fase === x, f, { timeout: ms });
  const foto = (w, nome) => w.screenshot({ path: path.join(SHOTS, String(++n).padStart(2, '0') + '-' + nome + '.png') }).catch(() => {});
  const painel = (w, a = true) => w.evaluate((x) => { document.querySelector('.demo-menu').style.display = x ? 'block' : 'none'; }, a);
  const opcao = async (w, re) => { await painel(w, true); const b = w.locator('.demo-menu button', { hasText: re }).first(); await b.click(); await esperar(400); const t = await w.evaluate(() => document.querySelector('.demo-menu > div:last-child').textContent); await painel(w, false); return t; };
  const fecharModais = async (w) => { for (let i = 0; i < 4; i++) { if (!(await w.$('.modal'))) return; await w.keyboard.press('Escape'); await esperar(250); } };

  async function entrar(w, usuario, senha, perfil) {
    await w.click(`.perfil-circulo[data-usuario="${usuario}"]`);
    const r = await Promise.race([
      w.waitForSelector('.modal-login [name=senha]', { timeout: 6000 }).then(() => 'senha'),
      esperarFase(w, 'perfis', 6000).then(() => 'perfis'),
      esperarFase(w, 'pagamento', 6000).then(() => 'pagamento'),
    ]).catch(() => 'nada');
    if (r === 'senha') { await w.fill('.modal-login [name=senha]', senha); await w.keyboard.press('Enter'); }
    const f = await Promise.race([esperarFase(w, 'perfis').then(() => 'perfis'), esperarFase(w, 'pagamento').then(() => 'pagamento')]).catch(() => 'nada');
    if (f === 'perfis' && perfil) {
      await w.waitForSelector('.perfis-lista, form.primeiro-perfil');
      await w.click(`.perfil-circulo:has-text("${perfil}")`);
      await esperarFase(w, 'app');
    }
    return fase(w);
  }

  try {
    // ---------- cenário padrão: todas as telas ----------
    let w = await pagina('');
    await foto(w, 'inicial');
    const f = await entrar(w, 'boaesperanca', '123456', 'Moacir').catch((e) => 'erro ' + e.message);
    info('entrar boaesperanca → ' + f);
    if (await fase(w) !== 'app') {
      // perfis: pega o primeiro sem PIN
      const nomes = await w.$$eval('.perfil-circulo', (l) => l.map((e) => e.textContent.trim()));
      info('perfis: ' + nomes.join(' | '));
      await w.click('.perfil-circulo:not(.perfil-com-pin)');
      await esperarFase(w, 'app');
    }
    ok('demo: conta aberta');
    const abas = await w.$$eval('.aba[data-aba]', (l) => l.map((e) => e.dataset.aba));
    info('abas: ' + abas.join(','));
    for (const a of abas) {
      await w.click(`.aba[data-aba="${a}"]`); await esperar(600); await foto(w, 'aba-' + a);
      if (a === 'configuracoes') {
        const secoes = await w.$$eval('.config-item', (l) => l.map((e) => e.dataset.secao));
        for (const s of secoes) { await w.click(`.config-item[data-secao="${s}"]`); await esperar(500); await foto(w, 'config-' + s); }
        info('seções: ' + secoes.join(','));
      }
    }
    // botões principais da Home / modais
    await w.click('.aba[data-aba="home"]');
    const botoesHome = await w.$$eval('#raiz .conteudo button', (l) => [...new Set(l.map((b) => b.textContent.trim()).filter(Boolean))].slice(0, 15));
    info('botões home: ' + botoesHome.join(' | '));
    for (const t of botoesHome.slice(0, 6)) {
      const b = w.locator('#raiz .conteudo button', { hasText: t }).first();
      if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await esperar(500); await foto(w, 'home-' + t.slice(0, 12).replace(/\W+/g, '_')); await fecharModais(w); }
    }
    await w.click('.sync').catch(() => {}); await esperar(1500);

    // ---------- opções do painel ----------
    const opcoes = await w.$$eval('.demo-menu button', (l) => l.map((b) => b.textContent.trim()));
    info('painel: ' + opcoes.length + ' botões');
    for (const re of [/Validade: produtos vencendo/, /Faltar 2 dias/, /Teste grátis: faltam 5 horas/, /não é o principal/]) {
      const t = await opcao(w, re); info(`${re.source}: "${t}"`); await foto(w, 'op-' + re.source.slice(0, 14).replace(/\W+/g, '_'));
    }
    await w.click('.aba[data-aba="configuracoes"]'); await w.click('.config-item[data-secao="computadores"]'); await esperar(600); await foto(w, 'computadores-nao-principal');
    await opcao(w, /não é o principal/);
    // limite de uso
    let t = await opcao(w, /Simular 3 outros/); await esperar(800); await foto(w, 'limite-uso');
    if (await fase(w) === 'limite') ok('3 outros usando → tela de espera'); else bug('3 outros usando: fase ' + await fase(w));
    t = await opcao(w, /Fechar o programa em um dos outros/); await esperar(4500); await foto(w, 'limite-liberou');
    if (await fase(w) === 'app') ok('um dos outros fechou → libera'); else bug('um dos outros fechou: fase ' + await fase(w));
    // vencer em 10 s
    t = await opcao(w, /vencer em 10 segundos/); await esperar(11500); await foto(w, 'venceu-10s');
    if (await fase(w) === 'pagamento') ok('"Fazer vencer em 10 segundos" com teste grátis em andamento → pagamento'); else bug('"Fazer vencer em 10 segundos" com teste grátis em andamento: continuou em ' + await fase(w));
    if (await fase(w) === 'pagamento') {
      const sim = w.locator('button', { hasText: /Gerar cobrança/ }).first();
      if (await sim.isVisible().catch(() => false)) { await sim.click(); await esperar(1500); await foto(w, 'cobranca'); }
      const simular = w.locator('button', { hasText: /Simular pagamento/ }).first();
      if (await simular.isVisible().catch(() => false)) { await simular.click(); await esperar(2500); }
      info('depois de pagar: fase=' + await fase(w));
      await esperarFase(w, 'app', 20000).catch(async () => { const p = await fase(w); if (p === 'perfis') { await w.click('.perfil-circulo:not(.perfil-com-pin)'); await esperarFase(w, 'app'); } });
    }
    t = await opcao(w, /Teste grátis: acabar em 10/); await esperar(11500); await foto(w, 'teste-acabou');
    if (await fase(w) === 'pagamento' && /teste grátis acabou/i.test(await w.textContent('#raiz'))) ok('teste grátis acabou → pagamento "Seu teste grátis acabou"'); else bug('teste grátis acabou: fase ' + await fase(w));
    await w.close();

    // ---------- teste grátis em andamento + "Fazer a assinatura vencer agora" ----------
    w = await pagina('');
    await entrar(w, 'boaesperanca', '123456', 'Moacir');
    if (await fase(w) === 'perfis') { await w.click('.perfil-circulo:not(.perfil-com-pin)'); await esperarFase(w, 'app'); }
    await opcao(w, /Teste grátis: faltam 5 horas/);
    t = await opcao(w, /assinatura vencer agora/);
    await esperarFase(w, 'pagamento', 8000).then(() => ok('teste grátis + "vencer agora" → pagamento'), async () => bug('teste grátis + "vencer agora": continuou em ' + await fase(w) + ' ("' + t + '")'));
    await w.close();

    // ---------- computador novo + caixa de entrada (Permitir) ----------
    w = await pagina('');
    await opcao(w, /computador novo/);
    await w.click('.perfil-circulo[data-usuario="silva"]');
    await w.waitForSelector('.modal-login [name=senha]'); await w.fill('.modal-login [name=senha]', '123456'); await w.keyboard.press('Enter');
    await w.waitForSelector('.aguardando', { timeout: 8000 }).then(() => ok('computador novo: tela de autorização'), () => bug('computador novo: sem tela de espera'));
    await foto(w, 'aguardando');
    await painel(w, true);
    const emails = await w.$$eval('.demo-email', (l) => l.map((e) => e.innerText.slice(0, 80)));
    info('caixa: ' + JSON.stringify(emails));
    const permitir = w.locator('.demo-link', { hasText: 'Permitir' }).first();
    if (await permitir.count()) { await permitir.click(); ok('caixa de entrada: Permitir clicado'); } else bug('caixa de entrada sem "Permitir"');
    await painel(w, false);
    const fp = await Promise.race([esperarFase(w, 'perfis', 15000).then(() => 'perfis'), esperarFase(w, 'app', 15000).then(() => 'app')]).catch(() => 'nada');
    if (fp !== 'nada') ok('depois do Permitir: ' + fp); else bug('Permitir não liberou');
    await foto(w, 'permitido');
    // Outro computador bloqueou este / senha trocada
    if (fp === 'perfis') { await w.click('.perfil-circulo:not(.perfil-com-pin)'); await esperarFase(w, 'app'); }
    await opcao(w, /Senha trocada/); await esperar(1200); await foto(w, 'senha-trocada');
    if (await fase(w) === 'inicial') ok('senha trocada → tela inicial'); else bug('senha trocada: fase ' + await fase(w));
    await entrar(w, 'boaesperanca', '123456', null);
    if (await fase(w) === 'perfis') { await w.click('.perfil-circulo:not(.perfil-com-pin)'); await esperarFase(w, 'app'); }
    await opcao(w, /bloqueou este/); await esperar(1200); await foto(w, 'bloqueado');
    if (await fase(w) === 'inicial') ok('bloqueado → tela inicial'); else bug('bloqueado: fase ' + await fase(w));
    await fecharModais(w);
    // sem internet ao abrir
    await opcao(w, /Sem internet ao abrir/);
    await w.click('.perfil-circulo[data-usuario="silva"]');
    await w.waitForSelector('.modal-login [name=senha]'); await w.fill('.modal-login [name=senha]', '123456'); await w.keyboard.press('Enter');
    await esperar(1200); await foto(w, 'sem-internet-abrir');
    const semNet = await w.evaluate(() => document.body.innerText);
    if (/Sem internet\. Para abrir a conta é preciso estar conectado\./.test(semNet)) ok('"Sem internet ao abrir": mensagem do programa'); else bug('"Sem internet ao abrir": sem a mensagem');
    await fecharModais(w);
    await opcao(w, /Sem internet ao abrir/);
    // conta sem e-mail / 5 computadores
    await opcao(w, /conta antiga sem e-mail/);
    await w.click('.perfil-circulo[data-usuario="silva"]'); const ms = await w.waitForSelector('.modal-login [name=senha]', { timeout: 4000 }).then(() => true, () => false);
    if (ms) { await w.fill('.modal-login [name=senha]', '123456'); await w.keyboard.press('Enter'); }
    await esperar(1500); await foto(w, 'sem-email');
    if (/Informe o e-mail da empresa/.test(await w.textContent('#raiz'))) ok('conta antiga sem e-mail → "Informe o e-mail da empresa"'); else bug('conta sem e-mail: tela errada');
    await w.close();

    w = await pagina('');
    await opcao(w, /já em 5 computadores/);
    await w.click('.perfil-circulo[data-usuario="silva"]'); await w.waitForSelector('.modal-login [name=senha]'); await w.fill('.modal-login [name=senha]', '123456'); await w.keyboard.press('Enter');
    await esperar(1500); await foto(w, '5-computadores');
    const m5 = await w.$$eval('.modal', (l) => l.map((m) => m.innerText).join(' '));
    if (/Limite de 5 computadores/.test(m5)) ok('5 computadores → aviso do limite'); else bug('5 computadores: ' + m5.slice(0, 120));
    await w.close();

    // ---------- cenários ----------
    for (const q of ['?cenario=novo', '?cenario=pagar', '?cenario=admin', '?offline=1', '#cenario-vencendo']) {
      w = await pagina(q);
      await foto(w, 'cen-' + q.replace(/\W+/g, '_'));
      if (q === '?cenario=admin') {
        await entrar(w, 'mickael2254', 'mickael2254', null);
        if (await fase(w) === 'perfis') { await w.click('.perfil-circulo:not(.perfil-com-pin)'); await esperarFase(w, 'app'); }
        await w.click('.aba[data-aba="clientes"]').catch(() => bug('admin sem aba Clientes')); await esperar(800); await foto(w, 'clientes');
        const linhaCli = await w.$('.cliente-linha, .tabela-clientes tbody tr, .clientes-lista > *');
        if (linhaCli) { await linhaCli.click().catch(() => {}); await esperar(600); await foto(w, 'cliente-detalhe'); await fecharModais(w); }
      }
      if (q === '?cenario=novo') {
        await w.click('.opcao:has-text("Criar conta")');
        await w.fill('[name=nome]', 'Demo Nova'); await w.fill('[name=usuario]', 'demonova'); await w.fill('[name=email]', 'demo@empresa.teste'); await w.fill('[name=senha]', 'senha123'); await w.fill('[name=senha2]', 'senha123');
        await w.click('button:has-text("Criar conta e continuar")');
        await w.waitForSelector('form.form-auth [name=codigo]');
        await painel(w, true);
        const tx = await w.$$eval('.demo-email', (l) => l.map((e) => e.innerText));
        await painel(w, false);
        const cod = tx.map((x) => /Código: (\d{6})/.exec(x)).find(Boolean);
        if (cod) { await w.fill('form.form-auth [name=codigo]', cod[1]); ok('novo: código da caixa de entrada'); } else bug('novo: sem código na caixa');
        await esperarFase(w, 'pagamento').then(() => ok('novo → pagamento'), () => bug('novo não foi ao pagamento'));
        await foto(w, 'novo-pagamento');
      }
      if (q === '?cenario=pagar') { await entrar(w, 'boaesperanca', '123456', null); await foto(w, 'pagar'); if (await fase(w) === 'pagamento') ok('cenário pagar → pagamento'); else bug('cenário pagar: ' + await fase(w)); }
      if (q === '?offline=1') { await entrar(w, 'boaesperanca', '123456', null).catch(() => {}); await esperar(800); info('offline: fase=' + await fase(w) + ' ' + JSON.stringify(await w.$$eval('.modal', (l) => l.map((m) => m.innerText.slice(0, 100))))); }
      if (q === '#cenario-vencendo') { await entrar(w, 'boaesperanca', '123456', 'Moacir').catch(() => {}); if (await fase(w) === 'perfis') { await w.click('.perfil-circulo:not(.perfil-com-pin)'); await esperarFase(w, 'app'); } await esperarFase(w, 'pagamento', 40000).then(() => ok('cenário vencendo → pagamento ao vivo'), async () => bug('cenário vencendo: ' + await fase(w))); await foto(w, 'vencendo'); }
      await w.close();
    }
    // Recomeçar
    w = await pagina('');
    await opcao(w, /Recomeçar/).catch(() => {}); await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial'); ok('Recomeçar recarrega');
    await w.close();

    const er = erros.filter((x) => !/favicon/.test(x));
    if (!er.length) ok('demo: nenhum erro no console'); else bug('demo: erros no console: ' + er.slice(0, 8).join(' | '));
  } catch (e) {
    bug('parou: ' + (e && e.stack || e));
    console.log('erros até aqui: ' + erros.slice(0, 5).join(' | '));
  } finally {
    await nav.close(); srv.close();
    console.log('\nRESUMO: ' + linhas.filter((l) => l.startsWith('BUG')).length + ' BUG(s)');
  }
})();
