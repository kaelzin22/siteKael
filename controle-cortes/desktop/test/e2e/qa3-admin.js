'use strict';
// QA3 — aba Clientes do super admin (app REAL do admin + app REAL do cliente): lista (situação, "de 5 PCs", usando),
// toda ação pede a senha do admin (errada não muda nada), +1 mês, definir vencimento (31/12/2999 aceito,
// 01/01/3000 recusado com mensagem clara), bloquear/desbloquear chegando no app do cliente, observação,
// Esc/Enter nos modais e o limite de senhas erradas (5 em 15 min) por último.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa3-admin.js
const crypto = require('node:crypto');
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'qa3c' + suf, P = 'qa3p' + suf;
const SENHA = 'senha123', ADM = 'mickael2254';
const hojeBR = (desloc = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + desloc * 86400_000));
const br = (iso) => iso.split('-').reverse().join('/');

(async () => {
  const amb = L.criarAmbiente('qa3-admin');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    // cliente no app real + 1 computador pela API
    const C = await L.abrir(amb, 'C');
    await L.registrarUI(C, 'Cliente Admin QA3', U, SENHA);
    await L.esperarFase(C, 'pagamento');
    await C.w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(C, 'perfis', 20000);
    await L.escolherPerfil(C, 'Carlos');
    const extra = await L.entrarApi(amb, U, SENHA, 'API-extra');
    await L.api(amb, 'GET', '/v1/sync?desde=0', null, extra.token);
    // conta pendente (nunca pagou)
    await L.api(amb, 'POST', '/v1/registrar', { nome: 'Pendente QA3', usuario: P, senha: SENHA, device_id: crypto.randomUUID(), device_nome: 'x' });

    const M = await L.abrir(amb, 'M');
    const w = M.w;
    await L.entrarUI(M, ADM, ADM);
    await L.escolherPerfil(M, 'Admin');
    await w.click('.aba[data-aba=clientes]');
    await w.waitForSelector('.tab-clientes .tabela-linha');
    const lista = (await w.evaluate(() => window.cc.admin.clientes()));
    const cid = lista.find((x) => x.usuario === U).conta_id;
    const linha = `.tabela-linha[data-conta="${cid}"]`;
    const txt = await w.textContent(linha);
    if (/Ativa/.test(txt) && /2 de 5 PCs/.test(txt) && /2 usando/.test(txt)) R.ok('linha do cliente: Ativa · 2 de 5 PCs · 2 usando'); else R.bug('linha do cliente: ' + txt.replace(/\s+/g, ' '));
    const txtP = await w.textContent(`.tabela-linha:has-text("@${P}")`);
    if (/Pendente/.test(txtP)) R.ok('conta que nunca pagou: Pendente'); else R.bug('conta pendente: ' + txtP.replace(/\s+/g, ' '));
    await L.foto(amb, M, 'clientes');
    const pagoAte = async () => (await w.evaluate(() => window.cc.admin.clientes())).find((x) => x.usuario === U).pago_ate;
    const p0 = await pagoAte();

    // ---------- +1 mês: Esc cancela, senha errada não muda nada, certa muda e chega ao cliente ----------
    await w.click(`${linha} button:has-text("+1 mês")`);
    await w.waitForSelector('.modal [name=senha_admin]');
    await L.esperar(200);
    const foco = await w.evaluate(() => document.activeElement && document.activeElement.name);
    if (foco === 'senha_admin') R.ok('+1 mês: foco na senha do admin'); else R.bug('+1 mês: foco em ' + foco);
    await w.keyboard.press('Escape');
    await w.waitForSelector('.modal', { state: 'detached' });
    R.ok('Esc fecha o modal de ação');
    await w.click(`${linha} button:has-text("+1 mês")`);
    await w.fill('.modal [name=senha_admin]', 'errada1');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal .msg-erro:not([hidden])');
    const e1 = await w.textContent('.modal .msg-erro');
    if (/Senha incorreta/.test(e1) && (await pagoAte()) === p0) R.ok('senha errada: "' + e1 + '" e nada mudou'); else R.bug('senha errada: ' + e1);
    await w.fill('.modal [name=senha_admin]', ADM);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal', { state: 'detached' });
    const p1 = await pagoAte();
    if (p1 > p0) R.ok(`+1 mês: ${p0} → ${p1}`); else R.bug(`+1 mês não mudou: ${p0} → ${p1}`);
    let t0 = Date.now();
    await C.w.waitForFunction((x) => window.UI.app.estado.login.conta.pago_ate === x, p1, { timeout: 40000, polling: 250 })
      .then(() => R.ok(`cliente recebeu o novo vencimento em ${Date.now() - t0} ms`), () => R.bug('cliente não recebeu o +1 mês em 40 s'));

    // ---------- definir vencimento: 31/12/2999 aceito, 01/01/3000 recusado ----------
    async function definirVenc(ddmmaaaa, senha = ADM) {
      await w.waitForFunction(() => !document.querySelector('.modal-fundo')); // o modal anterior some depois da animação
      await w.click(`${linha} .btn-icone`);
      await w.click('.modal .opcao:has-text("Definir vencimento")');
      await w.waitForSelector('.modal .data-txt');
      await w.fill('.modal .data-txt', '');
      await w.type('.modal .data-txt', ddmmaaaa.replace(/\//g, ''));
      await w.fill('.modal [name=senha_admin]', senha);
      await w.keyboard.press('Enter');
      await L.esperar(900);
      const aberto = await w.$('.modal [name=senha_admin]');
      const erro = aberto ? await w.$eval('.modal .msg-erro', (e) => (e.hidden ? '' : e.textContent)) : '';
      if (aberto) { await w.keyboard.press('Escape'); await L.esperar(250); }
      return erro;
    }
    let er = await definirVenc('31/12/2999');
    if (!er && (await pagoAte()) === '2999-12-31') R.ok('vencimento 31/12/2999 aceito'); else R.bug('31/12/2999: ' + er + ' ' + await pagoAte());
    await L.esperar(300);
    const txt2999 = await w.textContent(linha);
    if (/31\/12\/2999/.test(txt2999)) R.ok('linha mostra 31/12/2999'); else R.bug('linha depois de 2999: ' + txt2999.replace(/\s+/g, ' '));
    er = await definirVenc('01/01/3000');
    if (/31\/12\/2999/.test(er) && (await pagoAte()) === '2999-12-31') R.ok('01/01/3000 recusado: "' + er + '"'); else R.bug('01/01/3000: "' + er + '" pago_ate=' + await pagoAte());
    // cliente com vencimento em 2999: sem aviso de vencimento, app normal
    await C.w.evaluate(() => window.cc.sync.agora());
    await L.esperar(800);
    if (await C.w.$('.faixa:not([hidden])')) R.bug('cliente com 2999 mostra aviso de vencimento');
    // ontem → vencida, "venceu ontem"; cliente vai ao pagamento
    er = await definirVenc(br(hojeBR(-1)));
    await L.esperar(300);
    const txtV = await w.textContent(linha);
    if (/Vencida/.test(txtV) && /venceu ontem/.test(txtV)) R.ok('vencimento ontem: Vencida · venceu ontem'); else R.bug('vencimento ontem: ' + er + ' ' + txtV.replace(/\s+/g, ' '));
    t0 = Date.now();
    await L.esperarFase(C, 'pagamento', 40000).then(() => R.ok(`cliente vencido → pagamento em ${Date.now() - t0} ms`), async () => R.bug('cliente vencido: fase ' + await L.fase(C)));
    er = await definirVenc(br(hojeBR(20)));
    t0 = Date.now();
    await L.esperarFase(C, 'app', 40000).then(() => R.ok(`novo vencimento → cliente liberado sozinho em ${Date.now() - t0} ms`), async () => R.bug('cliente não liberou: fase ' + await L.fase(C)));

    // ---------- bloquear / desbloquear ----------
    await w.click(`${linha} button:has-text("Bloquear")`);
    await w.fill('.modal [name=senha_admin]', ADM);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal', { state: 'detached' });
    await L.esperar(400);
    if (/Bloqueada/.test(await w.textContent(linha))) R.ok('bloquear: linha "Bloqueada"'); else R.bug('bloquear: linha ' + (await w.textContent(linha)).replace(/\s+/g, ' '));
    t0 = Date.now();
    await L.esperarFase(C, 'pagamento', 45000).then(() => R.ok(`bloqueio chegou ao cliente em ${Date.now() - t0} ms`), async () => R.bug('bloqueio não chegou em 45 s: ' + await L.fase(C)));
    const titC = await C.w.textContent('.pag-h1').catch(() => '');
    await L.esperar(1500);
    const titC2 = await C.w.textContent('.pag-h1').catch(() => '');
    if (/bloqueada/i.test(titC2)) R.ok('cliente vê "' + titC2 + '"'); else R.bug(`cliente bloqueado vê "${titC}" → "${titC2}"`);
    await L.foto(amb, C, 'cliente-bloqueado');
    await w.click(`${linha} button:has-text("Desbloquear")`);
    const msgDes = await w.textContent('.modal .texto-modal');
    if (/volta a ter acesso/.test(msgDes)) R.ok('desbloquear com dias pagos: "' + msgDes + '"'); else R.bug('mensagem de desbloquear: ' + msgDes);
    await w.fill('.modal [name=senha_admin]', ADM);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal', { state: 'detached' });
    t0 = Date.now();
    await L.esperarFase(C, 'app', 40000).then(() => R.ok(`desbloquear → cliente volta sozinho em ${Date.now() - t0} ms`), async () => R.bug('desbloquear: cliente em ' + await L.fase(C)));
    // bloqueada + pagamento → volta sozinha (decisão do dono)
    await L.admin(amb, 'bloquear', U);
    await L.esperarFase(C, 'pagamento', 45000);
    await C.w.click('button:has-text("Simular pagamento (teste)")');
    t0 = Date.now();
    await L.esperarFase(C, 'app', 30000).then(() => R.ok(`bloqueada + pagamento → libera sozinha em ${Date.now() - t0} ms`), async () => R.bug('bloqueada + pagamento: ' + await L.fase(C)));

    // ---------- observação ----------
    await w.click('button:has-text("Atualizar")');
    await L.esperar(500);
    await w.click(`${linha} .btn-icone`);
    await w.click('.modal .opcao:has-text("Observação interna")');
    await w.waitForSelector('.modal [name=observacao]');
    await L.esperar(200);
    const focoObs = await w.evaluate(() => document.activeElement && document.activeElement.name);
    if (focoObs !== 'observacao') R.bug('observação: foco em ' + focoObs);
    await w.fill('.modal [name=observacao]', 'Combinou pagar dia 10 <b>x</b>');
    await w.fill('.modal [name=senha_admin]', ADM);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal', { state: 'detached' });
    await L.esperar(400);
    const obs = await w.textContent(`${linha} .conta-obs`).catch(() => '');
    if (obs.includes('Combinou pagar dia 10 <b>x</b>')) R.ok('observação salva e mostrada como texto'); else R.bug('observação: ' + obs);
    // Enter numa textarea não envia (quebra linha)? — só registra
    // ---------- filtros ----------
    await w.click('.seg-btn[data-v=pendente]');
    const nPend = await w.$$eval('.tab-clientes .tabela-linha', (l) => l.length);
    if (nPend === 1) R.ok('filtro Pendentes: 1'); else R.bug('filtro Pendentes: ' + nPend);
    await w.click('.seg-btn[data-v=todos]');
    await w.fill('.busca-admin input', 'carlos');
    const nBusca = await w.$$eval('.tab-clientes .tabela-linha', (l) => l.length);
    if (nBusca === 1) R.ok('busca pelo nome do perfil ("carlos"): 1'); else R.bug('busca por perfil: ' + nBusca);
    await w.fill('.busca-admin input', '');

    // ---------- limite de senhas erradas (por último: trava as ações por 15 min) ----------
    const msgs = [];
    for (let i = 0; i < 6; i++) {
      await w.click(`${linha} button:has-text("+1 mês")`);
      await w.fill('.modal [name=senha_admin]', 'errada' + i);
      await w.keyboard.press('Enter');
      await w.waitForSelector('.modal .msg-erro:not([hidden])');
      await L.esperar(200);
      msgs.push(await w.textContent('.modal .msg-erro'));
      await w.keyboard.press('Escape');
      await L.esperar(250);
    }
    R.info('senhas erradas seguidas: ' + msgs.map((m, i) => `${i + 1}:"${m}"`).join(' '));
    if (/Muitas tentativas/i.test(msgs[msgs.length - 1])) R.ok('limite de senhas erradas do admin → "Muitas tentativas"'); else R.bug('sem limite de senhas erradas: ' + msgs[msgs.length - 1]);
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'falha-' + pc.nome);
  } finally {
    const erros = amb.apps.flatMap((p) => p.erros);
    console.log('\nERROS DE CONSOLE/MAIN:\n' + (erros.join('\n') || '(nenhum)'));
    console.log('NUVEM:', amb.log.join('\n') || '(nada)');
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
