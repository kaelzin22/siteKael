'use strict';
// QA19 — segurança na DEMONSTRAÇÃO (mock-cc.js no navegador): criar conta com código do e-mail, "Manter conectado",
// sem internet ao abrir, computador novo (Permitir/Bloquear pela "Caixa de entrada de teste"), esqueci minha senha,
// conta antiga sem e-mail, PIN do perfil (errar, travar, esqueci, criar/trocar/remover), Configurações → Computadores
// (principal e não principal, bloquear/desbloquear, tornar principal), Conta (trocar e-mail, desligar "Manter
// conectado"), fim de sessão vindo de outro computador (um aviso só), teclado e 1024×560.
// Rodar: cd desktop && node test/e2e/qa19-demo.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const L = require('./qa2-lib');

const R = L.relatorio();
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const SHOTS = path.join(process.env.QA2_DIR || '/tmp/claude-0/s/645939933485/scratchpad/qa-e2e', 'qa19-demo');
fs.mkdirSync(SHOTS, { recursive: true });

function servir() {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      const p = path.normalize(path.join(RENDERER, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!p.startsWith(RENDERER) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, () => ok(s));
  });
}

// ---------- ajudas ----------
const fase = (w) => w.evaluate(() => window.UI.app.estado.fase);
const esperarFase = (w, f, ms = 10000) => w.waitForFunction((x) => window.UI && window.UI.app.estado.fase === x, f, { timeout: ms });
const textoTela = (w) => w.evaluate(() => document.querySelector('#raiz').innerText);
const erroVisivel = (w, sel = '') => w.evaluate((sel) => [...document.querySelectorAll(sel + ' .msg-erro')].filter((e) => !e.hidden && e.textContent.trim()).map((e) => e.textContent.trim()).join(' | '), sel);
async function toasts(w) { return w.evaluate(() => (window.__toasts || []).splice(0)); }
async function vigiarToasts(w) {
  await w.evaluate(() => {
    window.__toasts = [];
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.textContent.trim()); })))
      .observe(document.body, { childList: true, subtree: true });
  });
}
async function painel(w, abrir = true) {
  await w.evaluate((a) => { const m = document.querySelector('.demo-menu'); if (m) m.style.display = a ? 'block' : 'none'; }, abrir);
}
/** Último código da "Caixa de entrada de teste". */
async function codigoDemo(w) {
  return w.evaluate(() => {
    for (const a of document.querySelectorAll('.demo-email-assunto')) { const m = /código do BN ESTOQUE: (\d{6})/.exec(a.textContent); if (m) return m[1]; }
    return null;
  });
}
/** Clica no botão (Permitir/Bloquear/Confirmar) do e-mail mais novo que o tiver. */
async function linkDemo(w, texto) {
  await painel(w, true);
  const b = await w.$(`.demo-email .demo-link:text-is("${texto}")`);
  if (!b) throw new Error('sem botão ' + texto + ' na caixa de entrada');
  await b.click();
  await painel(w, false);
}
async function itemDemo(w, comeco) {
  await painel(w, true);
  await w.click(`.demo-menu button:has-text("${comeco}")`);
  await painel(w, false);
}
async function semNull(w, onde) {
  const t = await textoTela(w);
  const ruim = /\bnull\b|\bundefined\b|\[object|NaN|[A-Z]{3,}_[A-Z_]{3,}/.exec(t);
  if (ruim) R.bug(`${onde}: texto estranho na tela: "${ruim[0]}"`);
}
async function cabe(w, onde) {
  const r = await w.evaluate(() => {
    const d = document.documentElement;
    const fora = [...document.querySelectorAll('.modal, .auth-cartao, .form-auth, .aguardando')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.right > innerWidth + 1 || b.left < -1); }).length;
    return { hx: d.scrollWidth > innerWidth + 1, fora };
  });
  conferir(!r.hx && !r.fora, `${onde}: cabe em 1024×560 (sem rolagem lateral)`, `${onde}: não cabe em 1024×560 ${JSON.stringify(r)}`);
}
async function entrarCirculo(w, usuario, senha, { manter = false } = {}) {
  await w.click(`.perfil-circulo[data-usuario="${usuario}"]`);
  await w.waitForSelector('.modal-login [name=senha]');
  if (manter && !(await w.$eval('.modal-login [name=manter]', (i) => i.checked))) await w.click('.modal-login label.check');
  await w.fill('.modal-login [name=senha]', senha);
  await w.keyboard.press('Enter');
}
async function sairConta(w) {
  await w.click('.barra-perfil');
  await w.click('.menu-perfil .menu-item:has-text("Sair da conta")');
  const conf = await w.waitForSelector('.modal button:has-text("Sair da conta")', { timeout: 1500 }).catch(() => null);
  if (conf) await conf.click();
  await esperarFase(w, 'inicial');
}
async function irConfig(w, secao) {
  await w.click('.aba[data-aba=configuracoes]').catch(async () => { await w.click('.aba:has-text("Configurações")'); });
  await w.click(`.config-item[data-secao=${secao}]`);
}

async function demo() {
  const s = await servir();
  const nav = await chromium.launch();
  const erros = [];
  try {
    const w = await nav.newPage({ viewport: { width: 1300, height: 820 } });
    w.on('pageerror', (e) => erros.push(e.message));
    w.on('console', (m) => { if (m.type() === 'error') erros.push(m.text()); });
    await w.goto(`http://localhost:${s.address().port}/index.html`);
    await esperarFase(w, 'inicial');
    await vigiarToasts(w);
    await w.waitForSelector('.perfil-circulo[data-usuario="boaesperanca"]');

    // ---- 1) Entrar com "Manter conectado" (círculo) ----
    await entrarCirculo(w, 'boaesperanca', '123456', { manter: true });
    await esperarFase(w, 'perfis');
    R.ok('entrar com "Manter conectado" marcado → perfis');
    await w.waitForSelector('.perfis-lista .perfil-circulo');
    // Kátia tem PIN: cadeado no círculo
    const cad = await w.$$eval('.perfil-circulo', (l) => l.map((b) => [b.querySelector('.perfil-nome').textContent, !!b.querySelector('.perfil-cadeado')]));
    conferir(JSON.stringify(cad) === JSON.stringify([['Moacir', false], ['Mikael', false], ['Kátia', true]]), 'perfis: cadeado só no perfil com PIN (Kátia)', 'perfis: cadeados ' + JSON.stringify(cad));

    // ---- 2) PIN: errar (Enter automático no 6º número), Esc volta o foco ao círculo, acertar ----
    await w.click('.perfil-circulo:has-text("Kátia")');
    await w.waitForSelector('.modal-pin [name=pin]');
    await w.keyboard.type('000000');
    await w.waitForFunction(() => /PIN incorreto/.test(document.querySelector('.modal-pin .msg-erro').textContent));
    let e = await erroVisivel(w, '.modal-pin');
    conferir(/PIN incorreto\. Restam 4 tentativas\./.test(e), 'PIN errado: "PIN incorreto. Restam 4 tentativas."', 'PIN errado: ' + e);
    const vazio = await w.$eval('.modal-pin [name=pin]', (i) => i.value === '' && document.activeElement === i);
    conferir(vazio, 'PIN errado: campo limpo e com o foco', 'PIN errado: campo/foco');
    await w.keyboard.press('Escape');
    await w.waitForSelector('.modal-pin', { state: 'detached' });
    const foco = await w.evaluate(() => document.activeElement && document.activeElement.textContent);
    conferir(/Kátia/.test(foco || ''), 'PIN: Esc fecha e o foco volta ao círculo da Kátia', 'PIN: foco depois do Esc em ' + foco);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal-pin [name=pin]');
    // repetir Enter/duplo clique não manda duas vezes
    await w.fill('.modal-pin [name=pin]', '135790');
    await esperarFase(w, 'app');
    R.ok('PIN certo (6º número envia sozinho) → entra no perfil');
    await toasts(w);

    // ---- 3) Configurações → Perfis: criar / trocar / remover PIN ----
    await irConfig(w, 'perfis');
    await w.waitForSelector('.perfil-linha');
    const linhas = await w.$$eval('.perfil-linha', (l) => l.map((x) => [x.querySelector('strong').textContent, [...x.querySelectorAll('button')].map((b) => b.textContent.trim())]));
    const kat = linhas.find((l) => /Kátia/.test(l[0])), moa = linhas.find((l) => /Moacir/.test(l[0]));
    conferir(kat && kat[1].includes('Trocar PIN') && kat[1].includes('Remover PIN') && /PIN/.test(kat[0]), 'Perfis: Kátia com selo PIN + Trocar/Remover PIN', 'Perfis: Kátia ' + JSON.stringify(kat));
    conferir(moa && moa[1].includes('Criar PIN'), 'Perfis: Moacir (sem PIN) com "Criar PIN"', 'Perfis: Moacir ' + JSON.stringify(moa));
    await w.click('.perfil-linha:has-text("Moacir") button:has-text("Criar PIN")');
    await w.fill('.modal [name=pin_novo]', '111111');
    await w.fill('.modal [name=pin_novo2]', '222222');
    await w.keyboard.press('Enter');
    e = await erroVisivel(w, '.modal');
    conferir(/não são iguais/.test(e), 'Criar PIN: confirmação diferente avisa', 'Criar PIN: ' + e);
    await w.fill('.modal [name=pin_novo2]', '111111');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Moacir") button:has-text("Trocar PIN")');
    conferir((await toasts(w)).some((t) => /PIN do perfil "Moacir" criado/.test(t)), 'Criar PIN: aviso e a linha muda para Trocar/Remover', 'Criar PIN: sem aviso');
    // trocar com a senha da conta (senha errada primeiro)
    await w.click('.perfil-linha:has-text("Moacir") button:has-text("Trocar PIN")');
    await w.click('.modal button:has-text("Usar a senha da conta")');
    await w.fill('.modal [name=senha]', 'errada1');
    await w.fill('.modal [name=pin_novo]', '333333');
    await w.fill('.modal [name=pin_novo2]', '333333');
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => /senha da conta está incorreta/.test(document.querySelector('.modal .msg-erro').textContent));
    await w.fill('.modal [name=senha]', '123456');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal', { state: 'detached' });
    conferir((await toasts(w)).some((t) => /trocado/.test(t)), 'Trocar PIN com a senha da conta (senha errada avisa antes)', 'Trocar PIN: sem aviso');
    // remover com o PIN atual (errado primeiro)
    await w.click('.perfil-linha:has-text("Moacir") button:has-text("Remover PIN")');
    await w.fill('.modal [name=pin_atual]', '999999');
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => /PIN atual está incorreto/.test(document.querySelector('.modal .msg-erro').textContent));
    await w.fill('.modal [name=pin_atual]', '333333');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Moacir") button:has-text("Criar PIN")');
    R.ok('Remover PIN com o PIN atual (errado avisa "O PIN atual está incorreto")');
    await semNull(w, 'Configurações → Perfis');

    // ---- 4) Computadores (principal) ----
    await irConfig(w, 'computadores');
    await w.waitForSelector('.aparelho');
    let pcs = await w.$$eval('.aparelhos', (ls) => ls.map((l) => [...l.querySelectorAll('.aparelho')].map((a) => a.innerText.replace(/\s+/g, ' '))));
    conferir(pcs[0].length === 3 && /Principal/.test(pcs[0][0]) && /Este computador/.test(pcs[0][0]) && pcs[1].length === 1, 'Computadores (principal): 3 na conta (este com "Principal") e 1 bloqueado', 'Computadores: ' + JSON.stringify(pcs));
    const cont = await w.textContent('.config-cartao .contador');
    conferir(/3 de 5 computadores/.test(cont), 'Computadores: contador "3 de 5 computadores"', 'Computadores: contador ' + cont);
    await w.click('.aparelho:has-text("CAIXA-LOJA") button:has-text("Bloquear")');
    const msgB = await w.textContent('.modal');
    conferir(/nem com a senha certa/.test(msgB), 'Bloquear: confirmação explica o que acontece', 'Bloquear: ' + msgB);
    await w.click('.modal button:has-text("Bloquear")');
    await w.waitForFunction(() => document.querySelectorAll('.aparelho.bloqueado').length === 2);
    R.ok('Bloquear: CAIXA-LOJA foi para "Computadores bloqueados"');
    await w.click('.aparelho.bloqueado:has-text("PC-DESCONHECIDO") button:has-text("Desbloquear")');
    await w.click('.modal button:has-text("Desbloquear")');
    await w.waitForFunction(() => document.querySelectorAll('.aparelho.bloqueado').length === 1);
    R.ok('Desbloquear: PC-DESCONHECIDO saiu da lista de bloqueados');
    await w.click('.aparelho:has-text("NOTEBOOK-KATIA") button:has-text("Remover")');
    await w.click('.modal button:has-text("Remover")');
    await w.waitForFunction(() => ![...document.querySelectorAll('.aparelho')].some((a) => /NOTEBOOK-KATIA/.test(a.textContent)));
    conferir((await toasts(w)).some((t) => /Computador removido/.test(t)), 'Remover: aviso "Computador removido." e a linha some', 'Remover: sem aviso');
    await semNull(w, 'Configurações → Computadores');

    // ---- 5) Não principal: visão só deste computador e "Tornar este computador o principal" ----
    await itemDemo(w, 'Este computador não é o principal');
    await w.waitForFunction(() => /Só o computador principal pode ver e bloquear/.test(document.body.innerText));
    await w.waitForSelector('.aparelho');
    pcs = await w.$$eval('.aparelho', (l) => l.length);
    conferir(pcs === 1, 'não principal: vê só este computador + aviso', 'não principal: ' + pcs + ' computadores');
    await w.click('button:has-text("Tornar este computador o principal")');
    await w.fill('.modal [name=senha]', '123456');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.aviso-espera:not([hidden])');
    await linkDemo(w, 'Confirmar');
    await w.waitForFunction(() => /3 de 5|2 de 5|computadores ·/.test(document.querySelector('.config-cartao .contador') ? document.querySelector('.config-cartao .contador').textContent : ''), null, { timeout: 8000 });
    conferir((await toasts(w)).some((t) => /agora é o principal/.test(t)), '"Confirmar" no e-mail: a tela vira a do principal sozinha', 'tornar principal: sem aviso');

    // ---- 6) Conta: trocar e-mail (código no e-mail novo) e "Manter conectado" ----
    await irConfig(w, 'conta');
    let em = await w.textContent('.email-txt strong');
    conferir(em === 'c***@boaesperanca.com.br', 'Conta: e-mail escondido (c***@boaesperanca.com.br)', 'Conta: e-mail ' + em);
    await w.click('button:has-text("Trocar e-mail")');
    await w.fill('.modal [name=email]', 'novo@empresa.com');
    await w.fill('.modal [name=senha]', '123456');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal [name=codigo]');
    const para = await w.textContent('.modal .codigo-para');
    conferir(/n\*\*\*@empresa\.com/.test(para), 'Trocar e-mail: código vai para o e-mail NOVO (n***@empresa.com)', 'Trocar e-mail: ' + para);
    await w.fill('.modal [name=codigo]', '000000');
    await w.waitForFunction(() => /Código incorreto\. Restam 4 tentativas/.test(document.querySelector('.modal .msg-erro').textContent));
    await w.fill('.modal [name=codigo]', await codigoDemo(w));
    await w.waitForSelector('.modal', { state: 'detached' });
    em = await w.textContent('.email-txt strong');
    conferir(em === 'n***@empresa.com', 'Trocar e-mail: código certo troca (código errado avisava "Restam 4 tentativas")', 'Trocar e-mail depois: ' + em);
    let manter = await w.textContent('.manter-linha');
    conferir(/Ligado/.test(manter), 'Conta: "Manter conectado" aparece Ligado', 'Conta: manter ' + manter);

    // ---- 7) Sair da conta com "Manter conectado": a confirmação avisa ----
    await w.click('.barra-perfil');
    await w.click('.menu-perfil .menu-item:has-text("Sair da conta")');
    await w.waitForSelector('.modal');
    const txtSair = await w.textContent('.modal');
    conferir(/Manter conectado/.test(txtSair) && /feche o programa/.test(txtSair), 'Sair da conta: a confirmação diz que o "Manter conectado" é desligado', 'Sair: ' + txtSair);
    await w.keyboard.press('Escape');
    await w.waitForSelector('.modal', { state: 'detached' });
    conferir(await fase(w) === 'app', 'Sair da conta: Esc cancela', 'Sair: Esc saiu da conta');
    // recarregar a página = fechar o programa: continua conectado
    await w.reload();
    await esperarFase(w, 'inicial');
    await vigiarToasts(w);
    // (a demonstração recomeça do zero ao recarregar: o círculo volta sem "Conectado")
    R.info('demonstração recarregada (estado em memória volta ao início)');

    // ---- 8) Manter conectado → abre sem senha; sem internet ao abrir ----
    await entrarCirculo(w, 'boaesperanca', '123456', { manter: true });
    await esperarFase(w, 'perfis');
    await w.click('button:has-text("Sair da conta")');
    const conf = await w.waitForSelector('.modal button:has-text("Sair da conta")');
    await conf.click();
    await esperarFase(w, 'inicial');
    let conectado = await w.$('.perfil-circulo[data-usuario="boaesperanca"] .perfil-conectado');
    conferir(!conectado, '"Sair da conta" desliga o "Manter conectado" (círculo sem "Conectado")', '"Sair da conta" manteve conectado');
    await entrarCirculo(w, 'boaesperanca', '123456', { manter: true });
    await esperarFase(w, 'perfis');
    // fechar a conta sem sair (como fechar o programa) e voltar
    await w.evaluate(async () => { await window.cc.fecharConta(); window.UI.app.mostrarInicial(); });
    await w.waitForSelector('.perfil-circulo[data-usuario="boaesperanca"] .perfil-conectado');
    R.ok('fechar sem sair: o círculo mostra "Conectado"');
    await itemDemo(w, 'Sem internet ao abrir');
    await w.click('.perfil-circulo[data-usuario="boaesperanca"]');
    await w.waitForSelector('.modal');
    const semNet = await w.textContent('.modal');
    conferir(/Sem internet\. Para abrir a conta é preciso estar conectado\./.test(semNet) && /Tentar de novo/.test(semNet), 'sem internet ao abrir: mensagem exata + "Tentar de novo"', 'sem internet: ' + semNet);
    await itemDemo(w, 'Sem internet ao abrir');
    await w.click('.modal button:has-text("Tentar de novo")');
    await esperarFase(w, 'perfis');
    R.ok('"Tentar de novo" com internet: abre sem pedir a senha (Manter conectado)');
    await w.click('.perfil-circulo:has-text("Moacir")');
    await esperarFase(w, 'app');

    // ---- 9) Fim de sessão vindo de outro computador: UM aviso ----
    await toasts(w);
    await itemDemo(w, 'Senha trocada em outro computador');
    await esperarFase(w, 'inicial');
    await L.esperar(600);
    let t = await toasts(w);
    conferir(t.length === 1 && t[0] === 'A senha foi trocada ou este computador foi removido da conta. Entre de novo.', 'sessão encerrada (senha trocada): um aviso só, com a mensagem certa', 'sessão encerrada: ' + JSON.stringify(t));

    // ---- 10) Computador novo: espera, Reenviar com espera, Permitir ----
    await itemDemo(w, 'Próximo login: computador novo');
    await entrarCirculo(w, 'boaesperanca', '123456');
    await w.waitForSelector('.aguardando');
    const esp = await w.textContent('.aguardando');
    conferir(/Este computador precisa ser autorizado\. Enviamos um e-mail para c\*\*\*@boaesperanca\.com\.br\. Abra o e-mail e clique em Permitir\./.test(esp.replace(/\s+/g, ' ')),
      'computador novo: tela de espera com o texto pedido', 'computador novo: ' + esp);
    const reenviar = await w.$eval('.aguardando button:has-text("Reenviar e-mail")', (b) => [b.disabled, b.textContent]);
    conferir(reenviar[0] && /\(\d+ s\)/.test(reenviar[1]), 'computador novo: "Reenviar e-mail" espera alguns segundos', 'computador novo: reenviar ' + JSON.stringify(reenviar));
    await cabe(w, 'tela de espera (1300×820)');
    await linkDemo(w, 'Permitir');
    await esperarFase(w, 'perfis', 8000);
    conferir((await toasts(w)).some((x) => /Computador autorizado/.test(x)), 'Permitir no e-mail: a tela continua sozinha ("Computador autorizado.")', 'Permitir: sem aviso');
    await w.click('.perfil-circulo:has-text("Moacir")');
    await esperarFase(w, 'app');
    await irConfig(w, 'computadores');
    await w.waitForFunction(() => /Só o computador principal pode ver e bloquear/.test(document.body.innerText));
    R.ok('computador novo aprovado não é o principal (vê só a si mesmo)');
    await sairConta(w);

    // ---- 11) Computador novo bloqueado pelo e-mail ----
    await itemDemo(w, 'Próximo login: computador novo');
    await entrarCirculo(w, 'silva', '123456');
    await w.waitForSelector('.aguardando');
    await linkDemo(w, 'Bloquear');
    await w.waitForSelector('.resultado-ic', { timeout: 8000 });
    conferir(/Computador bloqueado/.test(await textoTela(w)), 'Bloquear no e-mail: a tela de espera mostra "Computador bloqueado"', 'Bloquear: ' + await textoTela(w));
    await w.click('button:has-text("Tentar de novo")');
    const campoS = await w.waitForSelector('.modal-login [name=senha], form.form-auth [name=senha]');
    await campoS.fill('123456');
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => /bloqueado pelo computador principal/.test(document.body.innerText));
    R.ok('computador bloqueado tenta de novo: "Este computador foi bloqueado pelo computador principal da conta."');

    // ---- 12) Criar conta com código ----
    await w.click('.link-voltar').catch(() => {});
    await w.evaluate(() => window.UI.app.mostrarInicial());
    await w.waitForSelector('.perfil-mais');
    await w.click('.perfil-mais');
    await w.click('.opcao:has-text("Criar conta")');
    await w.fill('[name=nome]', 'Mercado Teste');
    await w.fill('[name=usuario]', 'mercado.teste');
    await w.fill('[name=email]', 'email-ruim');
    await w.fill('[name=senha]', 'senha123');
    await w.fill('[name=senha2]', 'senha123');
    await w.keyboard.press('Enter');
    e = await erroVisivel(w);
    conferir(/e-mail/i.test(e), 'Criar conta: e-mail inválido avisa', 'Criar conta: ' + e);
    await w.fill('[name=email]', 'dono@mercado.com');
    await w.keyboard.press('Enter');
    await w.waitForSelector('form.form-auth [name=codigo]');
    const txtCod = (await textoTela(w)).replace(/\s+/g, ' ');
    conferir(/Confirme seu e-mail/.test(txtCod) && /Enviamos um código de 6 números para d\*\*\*@mercado\.com/.test(txtCod) && /vale por mais/.test(txtCod),
      'Criar conta: etapa "Confirme seu e-mail" com e-mail escondido e prazo', 'Criar conta: ' + txtCod.slice(0, 300));
    await w.fill('form.form-auth [name=codigo]', '123123');
    await w.waitForFunction(() => /Código incorreto/.test(document.body.innerText));
    await w.fill('form.form-auth [name=codigo]', await codigoDemo(w));
    await esperarFase(w, 'pagamento');
    conferir((await toasts(w)).some((x) => /Conta criada/.test(x)), 'Criar conta: código certo cria a conta (vai para a assinatura)', 'Criar conta: sem aviso');
    await w.evaluate(() => window.cc.pagamento.simular());
    await esperarFase(w, 'perfis');
    await w.fill('form.primeiro-perfil [name=nome]', 'Dono');
    await w.click('form.primeiro-perfil button:has-text("Criar PIN")');
    await w.fill('form.primeiro-perfil [name=pin_novo]', '121212');
    await w.fill('form.primeiro-perfil [name=pin_novo2]', '121212');
    await w.click('form.primeiro-perfil button[type=submit]');
    await w.waitForSelector('.perfil-circulo:has-text("Dono") .perfil-cadeado');
    R.ok('primeiro perfil criado com PIN (cadeado no círculo)');
    // PIN: 5 erros travam; Esqueci meu PIN destrava
    await w.click('.perfil-circulo:has-text("Dono")');
    for (let i = 0; i < 5; i++) {
      await w.waitForSelector('.modal-pin [name=pin]:not([disabled])');
      await w.fill('.modal-pin [name=pin]', '00000' + i);
      await w.waitForFunction((n) => (window.__n = (window.__n || 0)) >= 0 && document.querySelector('.modal-pin .msg-erro') && !document.querySelector('.modal-pin .msg-erro').hidden && !document.querySelector('.modal-pin button[type=submit]').classList.contains('ocupado'), i);
      await L.esperar(250);
    }
    e = await erroVisivel(w, '.modal-pin');
    const trav = await w.$eval('.modal-pin [name=pin]', (i) => i.disabled);
    conferir(/Perfil travado até \d\d:\d\d/.test(e) && trav, '5 PINs errados: "Perfil travado até hh:mm" e o campo trava', 'PIN travado: ' + e + ' disabled=' + trav);
    const focoEsq = await w.evaluate(() => document.activeElement && document.activeElement.textContent);
    conferir(/Esqueci meu PIN/.test(focoEsq || ''), 'PIN travado: o foco vai para "Esqueci meu PIN"', 'PIN travado: foco em ' + focoEsq);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal [name=codigo]');
    await w.fill('.modal [name=codigo]', await codigoDemo(w));
    await w.fill('.modal [name=pin_novo]', '343434');
    await w.fill('.modal [name=pin_novo2]', '343434');
    await w.keyboard.press('Enter');
    await esperarFase(w, 'app');
    R.ok('Esqueci meu PIN: código do e-mail + PIN novo → entra no perfil (destravado)');
    await sairConta(w);

    // ---- 13) Esqueci minha senha ----
    await w.click('.perfil-mais');
    await w.click('.opcao:has-text("Entrar em outra conta")');
    await w.click('button:has-text("Esqueci minha senha")');
    await w.fill('form.form-auth [name=usuario]', 'silva');
    await w.keyboard.press('Enter');
    await w.waitForSelector('form.form-auth [name=codigo]');
    const txtEsq = (await textoTela(w)).replace(/\s+/g, ' ');
    conferir(/Se a conta existir, enviamos um código para s\*\*\*@confeccoessilva\.com\.br/.test(txtEsq), 'Esqueci minha senha: "Se a conta existir, enviamos um código para s***@..."', 'Esqueci: ' + txtEsq.slice(0, 300));
    await w.fill('form.form-auth [name=nova]', 'novasenha1');
    await w.fill('form.form-auth [name=nova2]', 'novasenha1');
    await w.fill('form.form-auth [name=codigo]', await codigoDemo(w));
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => /bloqueado pelo computador principal/.test(document.body.innerText) || window.UI.app.estado.fase !== 'inicial', null, { timeout: 8000 });
    conferir((await toasts(w)).some((x) => /Senha trocada/.test(x)), 'Esqueci minha senha: senha trocada (e tenta entrar com ela)', 'Esqueci: sem aviso');

    // ---- 14) Conta antiga sem e-mail ----
    await w.evaluate(() => window.UI.app.mostrarInicial());
    await itemDemo(w, 'Próximo login: conta antiga sem e-mail');
    await w.click('.perfil-circulo[data-usuario="boaesperanca"]');
    const pediuSenha = await w.waitForSelector('.modal-login [name=senha]', { timeout: 3000 }).catch(() => null);
    if (!pediuSenha) { await esperarFase(w, 'perfis'); await sairConta(w); await w.click('.perfil-circulo[data-usuario="boaesperanca"]'); await w.waitForSelector('.modal-login [name=senha]'); }
    await w.fill('.modal-login [name=senha]', '123456');
    await w.keyboard.press('Enter');
    await w.waitForSelector('form.form-auth [name=email]');
    await w.fill('form.form-auth [name=email]', 'dono@boaesperanca.com');
    await w.keyboard.press('Enter');
    await w.waitForSelector('form.form-auth [name=codigo]');
    await w.fill('form.form-auth [name=codigo]', await codigoDemo(w));
    await esperarFase(w, 'perfis');
    R.ok('conta antiga sem e-mail: informa o e-mail, confirma o código e abre');

    // ---- 15) Computador bloqueado por outro computador: um aviso ----
    await w.click('.perfil-circulo:has-text("Moacir")');
    await esperarFase(w, 'app');
    await toasts(w);
    await itemDemo(w, 'Outro computador bloqueou este');
    await esperarFase(w, 'inicial');
    await L.esperar(600);
    t = await toasts(w);
    conferir(t.length === 1 && t[0] === 'Este computador foi bloqueado pelo computador principal da conta.', 'bloqueado por outro computador: um aviso só, com a mensagem certa', 'bloqueado: ' + JSON.stringify(t));
    await semNull(w, 'tela inicial depois do bloqueio');
  } finally {
    const reais = erros.filter((x) => !/favicon|ERR_/.test(x));
    conferir(!reais.length, 'demonstração: sem erros no console', 'demonstração: erros ' + JSON.stringify(reais.slice(0, 5)));
    await nav.close();
    s.close();
  }
}

// 1024×560: telas de entrar, código, espera e PIN cabem
async function pequeno() {
  const s = await servir();
  const nav = await chromium.launch();
  try {
    const w = await nav.newPage({ viewport: { width: 1024, height: 560 } });
    await w.goto(`http://localhost:${s.address().port}/index.html`);
    await esperarFase(w, 'inicial');
    await w.click('.perfil-mais');
    await w.click('.opcao:has-text("Criar conta")');
    await cabe(w, 'Criar conta');
    const btn = await w.$eval('button:has-text("Criar conta e continuar")', (b) => { b.scrollIntoView(); const r = b.getBoundingClientRect(); return r.bottom <= innerHeight + 1; });
    conferir(btn, 'Criar conta: botão alcançável em 1024×560', 'Criar conta: botão fora da tela');
    await w.evaluate(() => window.UI.app.mostrarInicial());
    await itemDemo(w, 'Próximo login: computador novo');
    await entrarCirculo(w, 'boaesperanca', '123456');
    await w.waitForSelector('.aguardando');
    await cabe(w, 'Autorize este computador');
    const vis = await w.$eval('.aguardando button:has-text("Cancelar")', (b) => { b.scrollIntoView(); const r = b.getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= 0; });
    conferir(vis, 'espera: "Cancelar" alcançável em 1024×560', 'espera: botão fora da tela');
    await w.screenshot({ path: path.join(SHOTS, 'espera-1024x560.png') });
    // Tab chega em Reenviar/Cancelar e Esc não quebra nada
    await w.click('.aguardando button:has-text("Cancelar")');
    await w.waitForSelector('.perfil-circulo[data-usuario="boaesperanca"]');
    R.ok('espera: "Cancelar" volta para as contas');
    await entrarCirculo(w, 'boaesperanca', '123456');
    await esperarFase(w, 'perfis').catch(async () => { await w.waitForSelector('.aguardando'); await linkDemo(w, 'Permitir'); await esperarFase(w, 'perfis'); });
    await w.click('.perfil-circulo:has-text("Kátia")');
    await w.waitForSelector('.modal-pin');
    await cabe(w, 'PIN do perfil');
    const pinOk = await w.$eval('.modal-pin', (m) => { const r = m.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1; });
    conferir(pinOk, 'PIN: a janela inteira cabe na altura de 560', 'PIN: janela passa da altura');
    await w.screenshot({ path: path.join(SHOTS, 'pin-1024x560.png') });
  } finally { await nav.close(); s.close(); }
}

(async () => {
  try { await demo(); } catch (e) { R.bug('ERRO NO SCRIPT (demo): ' + String(e.stack || e).slice(0, 900)); }
  try { await pequeno(); } catch (e) { R.bug('ERRO NO SCRIPT (1024×560): ' + String(e.stack || e).slice(0, 900)); }
  const bugs = R.linhas.filter((l) => l.startsWith('BUG')).length;
  console.log(`\n${R.linhas.length} linhas, ${bugs} BUG`);
  process.exit(bugs ? 1 : 0);
})();
