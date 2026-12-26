'use strict';
// QA25 — ESTORNO e CONTESTAÇÃO no app REAL (Electron) contra uma nuvem local de verdade (modo teste, pagamento
// simulado; e-mails em arquivo). O aviso do Asaas chega pelo webhook com o token que a nuvem de teste espera
// (ASAAS_WEBHOOK_TOKEN falso, só deste teste).
//  1. Conta nova → "Simular pagamento (teste)" → liberado → estorno (PAYMENT_REFUNDED) pelo webhook → o app aberto
//     trava sozinho dentro do intervalo da sincronização (30 s) com "Pagamento estornado. Para continuar usando, faça
//     um novo pagamento." → paga de novo → liberado → Configurações → Assinatura: o 1º pagamento "· estornado", o 2º não.
//  2. Contestação (PAYMENT_CHARGEBACK_REQUESTED) do 2º → trava; admin (aba Clientes) vê o selo "Estornado"; fechar e
//     abrir o programa de novo continua com a mensagem do estorno; contestação ganha (PAYMENT_AWAITING_CHARGEBACK_REVERSAL)
//     → libera sozinho (consulta do pagamento a cada 5 s) e o selo some.
//  Também: webhook sem token / com token errado → 401 e nada muda; o mesmo aviso repetido não faz nada.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa25-estorno.js
const TOKEN = 'tok-e2e-qa25-falso'; // valor falso óbvio (CLAUDE.md): só a nuvem local deste teste usa
process.env.ASAAS_WEBHOOK_TOKEN = TOKEN;
process.env.ASAAS_API_KEY = ''; // modo teste (Simular pagamento)
delete process.env.NODE_ENV;
delete process.env.RENDER;
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa25e' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const ADM = 'mickael2254';
const MSG = 'Pagamento estornado. Para continuar usando, faça um novo pagamento.';
const LIMITE_SYNC_MS = 30_000 + 8_000; // intervalo da sincronização + folga (rede local, máquina carregada)
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));

async function webhook(amb, evento, pagamentoId, { token = TOKEN, id } = {}) {
  const r = await fetch(amb.url + '/v1/webhooks/asaas', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token != null ? { 'asaas-access-token': token } : {}) },
    body: JSON.stringify({ id: id || `evt_${evento}_${pagamentoId}`, event: evento, payment: { id: pagamentoId, billingType: 'PIX' } }),
  });
  let corpo; try { corpo = await r.json(); } catch { corpo = null; }
  return { status: r.status, corpo };
}
const estadoPag = (pc) => pc.w.evaluate(() => window.cc.pagamento.estado());
const textoDe = (w, sel) => w.$eval(sel, (e) => e.textContent.trim()).catch(() => '');

// `jaNoPagamento`: a pessoa estava na tela "Pagar agora" (pagamento adiantado, com "Voltar ao sistema"): ela tem de
// virar a tela de pagamento obrigatória (sem "Voltar") com a mensagem do estorno.
async function esperarTrava(pc, onde, { jaNoPagamento = false } = {}) {
  const t0 = Date.now();
  try {
    if (jaNoPagamento) {
      await pc.w.waitForFunction((m) => (document.querySelector('.pag-alerta strong') || {}).textContent === m
        && ![...document.querySelectorAll('button')].some((b) => /Voltar ao sistema/.test(b.textContent)), MSG, { timeout: LIMITE_SYNC_MS, polling: 200 });
    } else await L.esperarFase(pc, 'pagamento', LIMITE_SYNC_MS);
    R.ok(`${onde}: o app aberto travou sozinho em ${((Date.now() - t0) / 1000).toFixed(1)} s (sincronização a cada 30 s)`);
  } catch {
    R.bug(`${onde}: o app não travou em ${LIMITE_SYNC_MS / 1000} s (fase ${await L.fase(pc)})`);
    return false;
  }
  await pc.w.waitForSelector('.pag-alerta strong', { timeout: 8000 }).catch(() => {});
  const alerta = await textoDe(pc.w, '.pag-alerta strong');
  const titulo = await textoDe(pc.w, '.pag-h1');
  conferir(alerta === MSG, `${onde}: aviso "${alerta}"`, `${onde}: aviso da tela de pagamento "${alerta}" (esperado "${MSG}")`);
  conferir(titulo === 'Pagamento estornado', `${onde}: título "${titulo}"`, `${onde}: título "${titulo}"`);
  // Situação no resumo (depois da consulta à nuvem).
  await pc.w.waitForFunction(() => /Pagamento estornado/.test((document.querySelector('.pag-status') || {}).textContent || ''), null, { timeout: 10000 })
    .then(() => R.ok(`${onde}: situação "Pagamento estornado" no resumo`), async () => R.bug(`${onde}: situação no resumo: "${await textoDe(pc.w, '.pag-status')}"`));
  // O núcleo recusa tudo com a mesma mensagem (nada de "Assinatura vencida").
  const e = await pc.w.evaluate(() => window.cc.perfis.criar('Zé').then(() => 'aceitou', (x) => `${x.codigo}|${x.message}`));
  conferir(e === `ASSINATURA_INATIVA|${MSG}`, `${onde}: núcleo recusa com ASSINATURA_INATIVA e a mesma mensagem`, `${onde}: núcleo: ${e}`);
  return true;
}

async function pagarPelaTela(pc, onde) {
  const w = pc.w;
  await w.waitForSelector('button:has-text("Simular pagamento (teste)")', { timeout: 15000 });
  const t0 = Date.now();
  await w.click('button:has-text("Simular pagamento (teste)")');
  await w.waitForFunction(() => ['app', 'perfis'].includes(window.UI.app.estado.fase), null, { timeout: 20000, polling: 100 })
    .then(() => R.ok(`${onde}: pagou → liberado em ${Date.now() - t0} ms`), async () => R.bug(`${onde}: pagou e continua na fase ${await L.fase(pc)}`));
  if (await L.fase(pc) === 'perfis') await L.escolherPerfil(pc, 'Ana');
}

async function historicoConfig(pc) {
  await L.irConfig(pc, 'assinatura');
  await pc.w.waitForSelector('.hist-linha', { timeout: 10000 });
  return {
    linhas: await pc.w.$$eval('.hist-linha', (l) => l.map((x) => [...x.children].map((c) => c.textContent.trim()))),
    forte: await textoDe(pc.w, '.contagem-txt strong'),
  };
}

async function seloAdmin(M, usuario) {
  const w = M.w;
  // Recarrega a lista (sai e volta para a aba).
  await w.click('.aba[data-aba=home]').catch(() => {});
  await w.click('.aba[data-aba=clientes]');
  const sel = `.tabela-linha:has-text("@${usuario}")`;
  await w.waitForSelector(sel, { timeout: 15000 });
  return textoDe(w, `${sel} .selo`);
}

(async () => {
  const amb = L.criarAmbiente('qa25-estorno');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A');
    const w = A.w;
    await L.vigiarToasts(A);
    await L.registrarUI(A, 'Estorno QA25', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await pagarPelaTela(A, '1º pagamento');
    await L.esperarFase(A, 'app');
    const e1 = await estadoPag(A);
    const ref1 = e1.historico && e1.historico[0] && e1.historico[0].referencia;
    conferir(!!ref1 && e1.licenca_ativa === true && !e1.estornado, `1º pagamento: ref ${ref1}, pago até ${e1.pago_ate}`, '1º pagamento: ' + JSON.stringify(e1).slice(0, 300));

    // ---- webhook sem token / token errado: 401, nada muda ----
    const s1 = await webhook(amb, 'PAYMENT_REFUNDED', ref1, { token: null });
    const s2 = await webhook(amb, 'PAYMENT_REFUNDED', ref1, { token: 'errado' });
    conferir(s1.status === 401 && s2.status === 401, 'webhook sem token / token errado → 401', `webhook sem token ${s1.status}, token errado ${s2.status}`);
    const e1b = await estadoPag(A);
    conferir(e1b.licenca_ativa === true && !e1b.estornado, 'webhook recusado não estorna', 'webhook recusado mudou a conta: ' + JSON.stringify(e1b).slice(0, 200));

    // ---- 1. estorno ----
    const est = await webhook(amb, 'PAYMENT_REFUNDED', ref1);
    conferir(est.status === 200 && est.corpo && est.corpo.estornado === true, 'webhook PAYMENT_REFUNDED → 200 {estornado: true}', 'webhook estorno: ' + JSON.stringify(est));
    await esperarTrava(A, 'estorno');
    await L.foto(amb, A, 'estorno-travado');
    const rep = await webhook(amb, 'PAYMENT_REFUNDED', ref1);
    conferir(rep.status === 200 && rep.corpo && rep.corpo.repetido === true, 'mesmo aviso de estorno repetido → repetido', 'estorno repetido: ' + JSON.stringify(rep));
    // Pagar de novo pela tela de pagamento (travada).
    await pagarPelaTela(A, '2º pagamento (depois do estorno)');
    await L.esperarFase(A, 'app', 10000).catch(() => {});
    const e2 = await estadoPag(A);
    const ref2 = e2.historico && e2.historico[0] && e2.historico[0].referencia;
    conferir(ref2 && ref2 !== ref1 && e2.licenca_ativa === true && !e2.estornado, `2º pagamento: ref ${ref2}, pago até ${e2.pago_ate}, não está mais estornado`, '2º pagamento: ' + JSON.stringify(e2).slice(0, 300));
    const ok2 = await w.evaluate(() => window.cc.perfis.criar('Bia').then(() => 'ok', (x) => x.codigo));
    conferir(ok2 === 'ok', 'liberado de verdade: criar perfil funciona', 'depois de pagar de novo, criar perfil: ' + ok2);
    // Configurações → Assinatura: o estornado marcado, o novo não.
    const h1 = await historicoConfig(A);
    const linhaRef = (h, ref) => h.linhas.find((l) => l.includes(ref));
    const l1 = linhaRef(h1, ref1), l2 = linhaRef(h1, ref2);
    conferir(h1.linhas.length === 2 && l1 && /estornado/.test(l1[1]) && l2 && !/estornado/.test(l2.join(' ')),
      `Configurações → Assinatura: "${l1 && l1[1]}" (1º) e "${l2 && l2[1]}" (2º); topo "${h1.forte}"`,
      'Configurações → Assinatura (histórico): ' + JSON.stringify(h1));
    conferir(/^Faltam \d+ dias$/.test(h1.forte), `Assinatura: "${h1.forte}"`, `Assinatura depois de pagar de novo: "${h1.forte}"`);
    await L.foto(amb, A, 'assinatura-historico');
    await w.click('.aba[data-aba=home]');

    // ---- 2. contestação (chega com a pessoa na tela "Pagar agora", adiantado) + admin ----
    const M = await L.abrir(amb, 'admin');
    await L.entrarUI(M, ADM, ADM);
    await L.escolherPerfil(M, 'Administrador');
    const sAntes = await seloAdmin(M, U);
    conferir(sAntes !== 'Estornado', `admin: antes da contestação o selo é "${sAntes}"`, `admin: selo "${sAntes}" antes da contestação`);
    await L.irConfig(A, 'assinatura');
    await w.click('button:has-text("Pagar agora")');
    await w.waitForSelector('button:has-text("Voltar ao sistema")', { timeout: 10000 });
    const cb = await webhook(amb, 'PAYMENT_CHARGEBACK_REQUESTED', ref2);
    conferir(cb.status === 200 && cb.corpo && cb.corpo.estornado === true, 'webhook PAYMENT_CHARGEBACK_REQUESTED → 200 {estornado: true}', 'webhook contestação: ' + JSON.stringify(cb));
    await esperarTrava(A, 'contestação (na tela "Pagar agora")', { jaNoPagamento: true });
    const sCb = await seloAdmin(M, U);
    conferir(sCb === 'Estornado', 'admin: aba Clientes mostra o selo "Estornado"', `admin: selo "${sCb}" depois da contestação`);
    const filtro = await M.w.evaluate(async (u) => {
      const b = [...document.querySelectorAll('.cartao-topo .seg-btn')].find((x) => /Vencidas/.test(x.textContent));
      if (!b) return 'sem filtro Vencidas';
      b.click(); await new Promise((r) => setTimeout(r, 300));
      const tem = [...document.querySelectorAll('.tab-clientes .tabela-linha')].some((l) => l.textContent.includes('@' + u));
      [...document.querySelectorAll('.cartao-topo .seg-btn')].find((x) => /Todas/.test(x.textContent))?.click();
      return tem ? 'ok' : 'não aparece em Vencidas';
    }, U);
    conferir(filtro === 'ok', 'admin: conta estornada entra no filtro "Vencidas"', 'admin: ' + filtro);
    await L.foto(amb, M, 'admin-estornado');

    // Fechar e abrir de novo enquanto contestado: a mensagem do estorno continua (licença assinada com estornado).
    const f = await L.fecharJanela(A);
    conferir(f.r === 'saiu', `fechar o programa travado: ${f.ms} ms`, 'fechar o programa travado: ' + JSON.stringify(f));
    const A2 = await L.abrir(amb, 'A');
    await L.entrarUI(A2, U, SENHA);
    await L.esperarFase(A2, 'pagamento', 20000).then(() => R.ok('abrir de novo contestado → tela de pagamento'), async () => R.bug('abrir de novo contestado: fase ' + await L.fase(A2)));
    await A2.w.waitForSelector('.pag-alerta strong', { timeout: 8000 }).catch(() => {});
    const al2 = await textoDe(A2.w, '.pag-alerta strong');
    conferir(al2 === MSG, `abrir de novo: aviso "${al2}"`, `abrir de novo contestado: aviso "${al2}"`);

    // Contestação ganha: o mês volta; a tela de pagamento (consulta a cada 5 s) libera sozinha.
    const t0 = Date.now();
    const rv = await webhook(amb, 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL', ref2);
    conferir(rv.status === 200 && rv.corpo && rv.corpo.ok === true, 'webhook PAYMENT_AWAITING_CHARGEBACK_REVERSAL → 200', 'webhook contestação ganha: ' + JSON.stringify(rv));
    await A2.w.waitForFunction(() => ['app', 'perfis'].includes(window.UI.app.estado.fase), null, { timeout: 15000, polling: 100 })
      .then(() => R.ok(`contestação ganha → liberou sozinho em ${((Date.now() - t0) / 1000).toFixed(1)} s`), async () => R.bug('contestação ganha: continua na fase ' + await L.fase(A2)));
    if (await L.fase(A2) === 'perfis') await L.escolherPerfil(A2, 'Ana');
    const e3 = await estadoPag(A2);
    conferir(e3.licenca_ativa === true && !e3.estornado, `contestação ganha: pago até ${e3.pago_ate}`, 'contestação ganha: ' + JSON.stringify(e3).slice(0, 300));
    const h2 = await historicoConfig(A2);
    const m1 = linhaRef(h2, ref1), m2 = linhaRef(h2, ref2);
    conferir(m1 && /estornado/.test(m1[1]) && m2 && !/estornado/.test(m2[1]), `Assinatura depois da contestação ganha: 1º "${m1 && m1[1]}", 2º "${m2 && m2[1]}"`, 'Assinatura depois da contestação ganha: ' + JSON.stringify(h2));
    const sFim = await seloAdmin(M, U);
    conferir(sFim === 'Ativa', `admin: selo volta a "${sFim}"`, `admin: selo "${sFim}" depois da contestação ganha`);
    // Um aviso de contestação atrasado (outro id) para o mesmo pagamento não trava de novo quem ganhou a contestação.
    const atrasado = await webhook(amb, 'PAYMENT_CHARGEBACK_DISPUTE', ref2, { id: 'evt_atrasado_' + ref2 });
    await L.esperar(1500);
    const e4 = await estadoPag(A2);
    if (e4.licenca_ativa === true) R.ok('aviso de contestação atrasado depois da contestação ganha: continua liberado');
    else R.info('aviso de contestação (DISPUTE) depois da contestação ganha travou de novo: ' + JSON.stringify(atrasado.corpo));
    const toasts = await L.lerToasts(A).catch(() => []);
    R.info('avisos (1ª janela): ' + toasts.join(' | '));
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'falha-' + pc.nome);
  } finally {
    const erros = amb.apps.flatMap((p) => p.erros);
    if (erros.length) R.bug('erros de console/main:\n' + erros.join('\n'));
    console.log('NUVEM:', amb.log.join('\n') || '(nada)');
    if (amb.log.length) R.bug('erro interno na nuvem');
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(R.linhas.some((l) => l.startsWith('BUG')) ? 1 : 0);
  }
})();
