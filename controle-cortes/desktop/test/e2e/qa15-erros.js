'use strict';
// QA15 — erros em Configurações passam por tratarErro (como no resto do app):
//  1) Computadores → "Remover" num computador que outro computador já removeu: a lista se corrige (antes: só o aviso
//     "Computador não encontrado." e a linha continuava lá).
//  2) Computadores → "Remover" depois que a senha foi trocada em outro computador (sessão encerrada): volta para a tela
//     inicial com UM aviso (antes vinha também um 2º aviso vermelho, por cima da tela inicial).
//  3) Assinatura aberta com a sessão já encerrada: idem (um aviso só).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa15-erros.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa15e' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const amb = L.criarAmbiente('qa15-erros');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Erros QA15', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    let t = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, t);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, t);
    const velhoApi = await L.entrarApi(amb, U, SENHA, 'PC-VELHO');
    await L.entrarApi(amb, U, SENHA, 'PC-OUTRO');
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768 });
    const w = P.w;
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    await L.tornarPrincipal(P, U, SENHA); // QA 17: só o computador principal vê e remove os outros
    // Avisos que aparecem daqui em diante (cada toast novo, com o texto).
    await w.evaluate(() => {
      window.__toasts = [];
      new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.className.replace(/.*toast-(\w+).*/, '$1') + ': ' + n.textContent); })))
        .observe(document.body, { childList: true, subtree: true });
    });
    const toasts = () => w.evaluate(() => window.__toasts.splice(0));
    const aparelhos = () => L.aparelhosDaConta(amb, U); // QA 17: só o principal (P) vê todos pela conta

    // ---------- 1) Remover um computador que já foi removido ----------
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=computadores]');
    await w.waitForSelector('.aparelho:has-text("PC-VELHO")');
    const velho = (await aparelhos()).find((a) => a.nome === 'PC-VELHO');
    await L.api(amb, 'DELETE', '/v1/aparelhos/' + velho.id, null, velhoApi.token); // ele mesmo sai (removido em outro lugar)
    await toasts();
    await w.click('.aparelho:has-text("PC-VELHO") button:has-text("Remover")');
    await w.click('.modal button:has-text("Remover")');
    await L.esperar(1000);
    const t1 = await toasts();
    const l1 = await w.$$eval('.aparelho strong', (l) => l.map((x) => x.firstChild.textContent));
    R.info('avisos: ' + JSON.stringify(t1));
    R[!l1.includes('PC-VELHO') ? 'ok' : 'bug'](`Computadores: "Remover" num computador já removido → lista ${JSON.stringify(l1)}`);

    // ---------- 2) Remover com a sessão encerrada (senha trocada em outro computador) ----------
    const ns = 'senha456';
    const tr = await L.api(amb, 'POST', '/v1/conta/senha', { atual: SENHA, nova: ns }, t);
    R.info('senha trocada pela API: ' + tr.status);
    await toasts();
    await w.click('.aparelho:has-text("PC-OUTRO") button:has-text("Remover")');
    await w.click('.modal button:has-text("Remover")');
    await L.esperarFase(P, 'inicial', 10000).catch(() => {});
    await L.esperar(1200);
    const t2 = await toasts();
    const f2 = await L.fase(P);
    R.info('avisos: ' + JSON.stringify(t2));
    R[f2 === 'inicial' && t2.length === 1 ? 'ok' : 'bug'](`Computadores: "Remover" com a sessão encerrada → fase ${f2}, ${t2.length} aviso(s)`);

    // ---------- 3) Assinatura com a sessão encerrada ----------
    await L.entrarUI(P, U, ns);
    await L.escolherPerfil(P, 'Ana');
    t = (await L.entrarApi(amb, U, ns, 'API2')).token;
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=conta]');
    await L.api(amb, 'POST', '/v1/conta/senha', { atual: ns, nova: SENHA }, t);
    await toasts();
    await w.click('.config-item[data-secao=assinatura]');
    await L.esperarFase(P, 'inicial', 10000).catch(() => {});
    await L.esperar(1200);
    const t3 = await toasts();
    const f3 = await L.fase(P);
    R.info('avisos: ' + JSON.stringify(t3));
    R[f3 === 'inicial' && t3.length === 1 ? 'ok' : 'bug'](`Assinatura com a sessão encerrada → fase ${f3}, ${t3.length} aviso(s)`);
    // ---------- 4) "Pagar agora" com a sessão já encerrada ----------
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    t = (await L.entrarApi(amb, U, SENHA, 'API3')).token;
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=assinatura]');
    await w.waitForSelector('button:has-text("Pagar agora")');
    await L.api(amb, 'POST', '/v1/conta/senha', { atual: SENHA, nova: ns }, t);
    await toasts();
    await w.click('button:has-text("Pagar agora")');
    await L.esperarFase(P, 'inicial', 10000).catch(() => {});
    await L.esperar(1200);
    const t4 = await toasts();
    const f4 = await L.fase(P);
    R.info('avisos: ' + JSON.stringify(t4));
    R[f4 === 'inicial' && t4.length === 1 ? 'ok' : 'bug'](`"Pagar agora" com a sessão encerrada → fase ${f4}, ${t4.length} aviso(s)`);
    await L.foto(amb, P, 'fim');
  } catch (e) {
    R.bug('ERRO NO SCRIPT: ' + (e.stack || e).toString().slice(0, 800));
  } finally {
    if (P) P.erros.forEach((e) => R.bug('console/erro: ' + e));
    amb.log.forEach((e) => R.bug(e));
    await L.encerrarTudo(amb);
    const b = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n== ${R.linhas.length - b} ok/info, ${b} bug(s) ==`);
    process.exit(b ? 1 : 0);
  }
})();
