'use strict';
// QA5 — a assinatura no dia a dia (app REAL): faltando 2 dias aparece o aviso pequeno "2 dias para vencer" no canto;
// no outro dia "1 dia para vencer"; depois "Vence hoje". Clicar abre o pagamento (antecipado soma +1 mês ao período).
// Vence (admin põe o vencimento para ontem, como depois das 23:59:59 de Brasília) → trava na tela de pagamento;
// paga na manhã seguinte → libera sozinho com +1 mês a partir de hoje. Admin bloqueia → trava em até ~30 s
// ("Sua conta está bloqueada") → o cliente paga → volta sozinho (decisão do dono).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa5-venc.js
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'venc' + suf;
const SENHA = 'senha123';
const limpo = (t) => String(t).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const hojeBR = (desloc = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + desloc * 86400_000));
const br = (iso) => iso.split('-').reverse().join('/');
function maisUmMes(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m, 1));
  const ult = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ult));
  return alvo.toISOString().slice(0, 10);
}
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));

(async () => {
  const amb = L.criarAmbiente('qa5-venc');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A', { largura: 1366, altura: 768 });
    const w = A.w;
    await L.registrarUI(A, 'Lavanderia Boa Esperança', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Moacir');
    await w.evaluate(() => window.cc.cortes.criar({ cliente: 'Cliente Venc', referencia: 'V-1', total_pecas: 5, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) }));
    if (await w.$eval('.faixa', (f) => f.hidden)) R.ok('com 31 dias: sem aviso de vencimento'); else R.bug('aviso aparece com 31 dias');

    // ---------- 2 dias / 1 dia / hoje ----------
    for (const [d, txt] of [[2, '2 dias para vencer'], [1, '1 dia para vencer'], [0, 'Vence hoje']]) {
      await L.admin(amb, 'definir_vencimento', U, { pago_ate: hojeBR(d) });
      await syncAgora(A);
      const ok = await w.waitForFunction((t) => { const f = document.querySelector('.faixa'); return f && !f.hidden && f.textContent === t; }, txt, { timeout: 15000 }).then(() => true, () => false);
      if (ok) R.ok(`aviso: "${txt}"`); else R.bug(`aviso esperado "${txt}", tela: "${await w.$eval('.faixa', (f) => (f.hidden ? '(escondido)' : f.textContent))}"`);
    }
    // posição: canto inferior direito, pequeno
    const pos = await w.$eval('.faixa', (f) => { const b = f.getBoundingClientRect(); return { dir: window.innerWidth - b.right, baixo: window.innerHeight - b.bottom, w: b.width, h: b.height, cor: getComputedStyle(f).backgroundColor }; });
    if (pos.dir < 40 && pos.baixo < 40 && pos.w < 260 && pos.h < 50) R.ok('aviso pequeno no canto inferior direito ' + JSON.stringify(pos)); else R.bug('aviso posição/tamanho ' + JSON.stringify(pos));
    await L.foto(amb, A, 'aviso-hoje');
    // a Configurações → Assinatura concorda
    await w.click('.aba-config'); await w.click('.config-item[data-secao=assinatura]');
    await w.waitForSelector('.contagem-txt strong');
    const cont = limpo(await w.textContent('.contagem'));
    if (/^0Vence hojePago até /.test(cont) && cont.includes(br(hojeBR()))) R.ok('Assinatura: ' + cont); else R.bug('Assinatura: ' + cont);
    // 2 dias: clicar no aviso, pagar antes
    await L.admin(amb, 'definir_vencimento', U, { pago_ate: hojeBR(2) });
    await syncAgora(A);
    await w.waitForFunction(() => document.querySelector('.faixa').textContent === '2 dias para vencer');
    await w.click('.faixa');
    await L.esperarFase(A, 'pagamento');
    await w.waitForSelector('.pag-status');
    const tit = await w.textContent('.pag-h1');
    const st = limpo(await w.textContent('.pag-status'));
    if (tit === 'Pagar mensalidade' && st.includes(br(hojeBR(2))) && /faltam 2 dias/.test(st)) R.ok(`pagamento antecipado: "${tit}" · ${st}`); else R.bug(`pagamento antecipado: "${tit}" / ${st}`);
    if (await w.$('button:has-text("Voltar ao sistema")')) R.ok('pagamento antecipado tem "Voltar ao sistema"'); else R.bug('sem Voltar ao sistema');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await w.waitForSelector('.pag-ok', { timeout: 15000 });
    const esperado = maisUmMes(hojeBR(2));
    const okTxt = limpo(await w.textContent('.pag-ok p'));
    if (okTxt === `Sistema liberado até ${br(esperado)}.`) R.ok('antecipado soma ao período: ' + okTxt); else R.bug(`antecipado: "${okTxt}" esperado até ${br(esperado)}`);
    await L.esperarFase(A, 'app', 10000);
    await L.esperar(500);
    if (await w.$eval('.faixa', (f) => f.hidden)) R.ok('aviso some depois de pagar'); else R.bug('aviso continua depois de pagar: ' + await w.textContent('.faixa'));

    // ---------- venceu (ontem) com o app aberto ----------
    await L.admin(amb, 'definir_vencimento', U, { pago_ate: hojeBR(-1) });
    await syncAgora(A);
    await L.esperarFase(A, 'pagamento', 40000).then(() => R.ok('venceu: app travou na tela de pagamento'), () => R.bug('venceu: app não travou'));
    await w.waitForSelector('.pag-status');
    const tit2 = await w.textContent('.pag-h1');
    const st2 = limpo(await w.textContent('.pag-status'));
    const alerta = (await w.$('.pag-alerta')) ? limpo(await w.textContent('.pag-alerta')) : '';
    if (tit2 === 'Sua assinatura venceu' && /Vencida/.test(st2) && /venceu ontem/.test(st2) && /travado/.test(alerta)) R.ok(`vencida: "${tit2}" · ${st2}`); else R.bug(`vencida: "${tit2}" / ${st2} / ${alerta}`);
    if (!(await w.$('button:has-text("Voltar ao sistema")'))) R.ok('vencida: sem "Voltar ao sistema"'); else R.bug('vencida tem Voltar ao sistema');
    const bloqueou = await w.evaluate(() => window.cc.cortes.pesquisar({}).then(() => 'passou', (e) => e.codigo));
    if (bloqueou === 'ASSINATURA_INATIVA') R.ok('vencida: cortes travados'); else R.bug('vencida cortes: ' + bloqueou);
    await L.foto(amb, A, 'vencida');
    // paga na manhã seguinte: +1 mês a partir de hoje
    await w.click('button:has-text("Simular pagamento (teste)")');
    await w.waitForSelector('.pag-ok', { timeout: 15000 });
    const okTxt2 = limpo(await w.textContent('.pag-ok p'));
    if (okTxt2 === `Sistema liberado até ${br(maisUmMes(hojeBR()))}.`) R.ok('pagou depois de vencer: ' + okTxt2); else R.bug(`pagou depois: "${okTxt2}" esperado ${br(maisUmMes(hojeBR()))}`);
    await L.esperarFase(A, 'app', 10000).then(() => R.ok('liberou sozinho e voltou ao app (perfil mantido)'), async () => R.bug('não voltou ao app: fase ' + await L.fase(A)));

    // ---------- bloqueio pelo admin ----------
    await L.admin(amb, 'bloquear', U);
    const t0 = Date.now();
    await L.esperarFase(A, 'pagamento', 45000).then(() => R.ok(`bloqueio: travou em ${Date.now() - t0} ms (sync a cada 30 s)`), () => R.bug('bloqueio: não travou em 45 s'));
    await w.waitForSelector('.pag-status');
    await L.esperar(500);
    const tit3 = await w.textContent('.pag-h1');
    const st3 = limpo(await w.textContent('.pag-status'));
    if (tit3 === 'Sua conta está bloqueada' && /Bloqueada/.test(st3)) R.ok(`bloqueada: "${tit3}" · ${st3}`); else R.bug(`bloqueada: "${tit3}" / ${st3}`);
    await L.foto(amb, A, 'bloqueada');
    // o cliente paga → volta sozinho
    await w.click('button:has-text("Simular pagamento (teste)")');
    const voltou = await w.waitForSelector('.pag-ok', { timeout: 20000 }).then(() => true, () => false);
    if (voltou) R.ok('bloqueada + pagamento: liberou sozinho (' + limpo(await w.textContent('.pag-ok p')) + ')'); else R.bug('bloqueada + pagamento: não liberou');
    await L.esperarFase(A, 'app', 10000).catch(() => {});
    // admin desbloqueia uma conta vencida e bloqueada: continua travada
    await L.admin(amb, 'bloquear', U);
    await L.admin(amb, 'definir_vencimento', U, { pago_ate: hojeBR(-3) });
    await L.admin(amb, 'desbloquear', U);
    await syncAgora(A);
    await L.esperarFase(A, 'pagamento', 40000);
    await w.waitForSelector('.pag-status'); await L.esperar(400);
    const tit4 = await w.textContent('.pag-h1');
    const st4 = limpo(await w.textContent('.pag-status'));
    if (/venceu/.test(tit4) && /venceu há 3 dias/.test(st4)) R.ok(`desbloqueada mas vencida: "${tit4}" · ${st4}`); else R.bug(`desbloqueada vencida: "${tit4}" / ${st4}`);
    // admin dá +1 mês → libera sozinho
    await L.admin(amb, 'mais_um_mes', U);
    const lib = await w.waitForSelector('.pag-ok', { timeout: 20000 }).then(() => true, () => false);
    if (lib) R.ok('admin +1 mês: liberou sozinho (' + limpo(await w.textContent('.pag-ok p')) + ')'); else R.bug('admin +1 mês: não liberou');
    await L.esperarFase(A, 'app', 10000).catch(() => {});
    // Histórico de pagamentos
    await w.click('.aba-config'); await w.click('.config-item[data-secao=assinatura]');
    await w.waitForSelector('.hist-linha');
    const hist = await w.$$eval('.hist-linha', (l) => l.map((x) => x.textContent.replace(/\u00a0/g, ' ')));
    R.info('histórico: ' + hist.join(' | '));
    if (hist.length >= 4) R.ok(`histórico com ${hist.length} pagamentos`); else R.bug('histórico: ' + hist.length);

    const erros = amb.apps.flatMap((p) => p.erros);
    if (!erros.length) R.ok('sem erros no console/processo principal'); else R.bug('erros: ' + erros.slice(0, 6).join(' || '));
    if (amb.log.length) R.bug('nuvem: ' + amb.log.slice(0, 3).join(' | '));
  } catch (e) {
    R.bug('EXCEÇÃO: ' + (e && e.stack || e));
    for (const p of amb.apps) await L.foto(amb, p, 'excecao-' + p.nome);
  } finally {
    await L.encerrarTudo(amb);
    console.log('\n' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' bug(s)');
  }
})();
