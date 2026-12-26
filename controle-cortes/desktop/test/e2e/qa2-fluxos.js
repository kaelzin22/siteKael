'use strict';
// QA2 — fluxos principais entre 2 computadores REAIS: cortes (criar, baixa, editar, excluir) sincronizando,
// uso sem internet e volta, aviso de vencimento (2/1/0 dias), vencimento/bloqueio com o app aberto e liberação
// pelo pagamento, troca de senha derrubando o outro computador, remover computador.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa2-fluxos.js
const L = require('./qa2-lib');

const R = L.relatorio();
const USU = 'qa2fx' + Date.now().toString(36).slice(-5);
let SENHA = 'senha123';

const hojeBR = (deslocDias = 0) => {
  const d = new Date(Date.now() + deslocDias * 86400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
};
const pesquisar = (pc, f = {}) => pc.w.evaluate((x) => window.cc.cortes.pesquisar(x), f);
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));

async function registrarCorteUI(pc, cliente, ref, pecas, valor) {
  const w = pc.w;
  await w.fill('[name=cliente]', cliente);
  await w.fill('[name=referencia]', ref);
  await w.fill('[name=total_pecas]', String(pecas));
  await w.fill('[name=valor_peca]', valor);
  await w.keyboard.press('Escape');
  await w.click('button:has-text("Registrar entrada")');
  await w.waitForSelector(`.mov-lista :text("${cliente}")`, { timeout: 8000 });
}

(async () => {
  const amb = L.criarAmbiente('fluxos');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let A, B;
  try {
    A = await L.abrir(amb, 'A');
    await L.registrarUI(A, 'Fluxos QA2', USU, SENHA);
    await L.esperarFase(A, 'pagamento');
    await L.foto(amb, A, 'A-pagamento-inicial');
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Ana');
    B = await L.abrir(amb, 'B');
    await L.entrarUI(B, USU, SENHA);
    await L.escolherPerfil(B, 'Bia');
    R.ok('A criou conta + pagou; B entrou com perfil novo "Bia"');
    await L.foto(amb, A, 'A-home');

    // ---- cortes entre computadores ----
    await registrarCorteUI(A, 'Cliente Um', 'R-1', 10, '3,00');
    await L.esperar(1200);
    await B.w.click('button.sync');
    await B.w.waitForSelector('.mov-lista :text("Cliente Um")', { timeout: 10000 });
    R.ok('corte criado em A aparece em B');
    // B dá baixa pela tela
    await B.w.click('.mov-linha:has-text("Cliente Um")');
    await B.w.click('.modal button:has-text("Dar baixa")');
    await B.w.waitForSelector('.toast:has-text("Baixa registrada")', { timeout: 8000 });
    await L.esperar(1200);
    await syncAgora(A);
    let c = (await pesquisar(A, { cliente: 'Cliente Um' }))[0];
    if (c && c.data_saida && c.saida_por === 'Bia' && c.entrada_por === 'Ana') R.ok('baixa de B chegou em A (saida_por=Bia, entrada_por=Ana)');
    else R.bug('baixa de B em A: ' + JSON.stringify(c));
    // A edita
    await A.w.evaluate(() => window.UI.app.irPara('home'));
    await A.w.waitForSelector('.mov-linha:has-text("Cliente Um")');
    await A.w.click('.mov-linha:has-text("Cliente Um")');
    await A.w.click('.modal button:has-text("Editar")');
    await A.w.fill('.modal [name=total_pecas]', '77');
    await A.w.click('.modal button:has-text("Salvar alterações")');
    await A.w.waitForSelector('.toast:has-text("Alterações salvas")', { timeout: 8000 });
    await A.w.click('.modal button:has-text("Fechar")').catch(() => {});
    await L.esperar(1200);
    await syncAgora(B);
    c = (await pesquisar(B, { cliente: 'Cliente Um' }))[0];
    if (c && c.total_pecas === 77 && c.alterado_por === 'Ana') R.ok('edição de A chegou em B (77 peças, alterado_por=Ana)'); else R.bug('edição em B: ' + JSON.stringify(c));
    // B exclui
    await B.w.evaluate(() => window.UI.app.irPara('home'));
    await B.w.waitForSelector('.mov-linha:has-text("Cliente Um")');
    await B.w.click('.mov-linha:has-text("Cliente Um")');
    await B.w.click('.modal button:has-text("Excluir")');
    await B.w.click('.modal button:has-text("Excluir produto")');
    await B.w.waitForSelector('.toast:has-text("Produto excluído")', { timeout: 8000 });
    await L.esperar(1200);
    await syncAgora(A);
    c = await pesquisar(A, { cliente: 'Cliente Um' });
    if (!c.length) R.ok('exclusão em B chegou em A'); else R.bug('corte excluído em B ainda existe em A');
    await A.w.waitForTimeout(500);
    const naTelaA = await A.w.$('.mov-lista :text("Cliente Um")');
    if (naTelaA) R.bug('Home de A ainda mostra "Cliente Um" depois do sync que trouxe a exclusão (tela não atualizou)'); else R.ok('Home de A atualizou após exclusão remota');

    // ---- sem internet ----
    await L.pararNuvem(amb);
    await L.esperar(500);
    await syncAgora(A); await syncAgora(B);
    await L.esperar(500);
    await registrarCorteUI(A, 'Offline A', 'OFF-A', 5, '1,00');
    await registrarCorteUI(B, 'Offline B', 'OFF-B', 6, '1,00');
    await L.esperar(800);
    const syncTxt = await A.w.textContent('button.sync');
    await L.foto(amb, A, 'A-offline');
    if (/Offline/.test(syncTxt) && /pendente/.test(syncTxt)) R.ok('A sem internet mostra "' + syncTxt.trim() + '"'); else R.bug('A sem internet: botão sync mostra "' + syncTxt.trim() + '"');
    await L.iniciarNuvem(amb);
    const t0 = Date.now();
    let okOff = false;
    for (let i = 0; i < 80 && !okOff; i++) {
      await L.esperar(1000);
      const a = await pesquisar(A, { cliente: 'Offline B' }); const b = await pesquisar(B, { cliente: 'Offline A' });
      okOff = a.length === 1 && b.length === 1;
    }
    if (okOff) R.ok(`nuvem voltou: os cortes feitos offline trocaram sozinhos em ${Math.round((Date.now() - t0) / 1000)} s`); else R.bug('cortes offline não sincronizaram em 80 s após a nuvem voltar');
    const syncTxt2 = await A.w.textContent('button.sync');
    if (/Sincronizado/.test(syncTxt2)) R.ok('A mostra "Sincronizado"'); else R.info('A depois de voltar: "' + syncTxt2.trim() + '"');

    // ---- aviso de vencimento (2 / 1 / 0 dias) ----
    for (const [dias, esperado] of [[5, null], [2, '2 dias para vencer'], [1, '1 dia para vencer'], [0, 'Vence hoje']]) {
      const r = await L.admin(amb, 'definir_vencimento', USU, { pago_ate: hojeBR(dias) });
      if (r.status !== 200) throw new Error('admin definir_vencimento ' + JSON.stringify(r));
      await syncAgora(A);
      await L.esperar(700);
      const vis = await A.w.evaluate(() => { const f = document.querySelector('.faixa'); return f && !f.hidden ? f.textContent.trim() : null; });
      if (esperado === null ? vis === null : vis === esperado) R.ok(`pago_ate=hoje+${dias}: aviso ${vis === null ? 'oculto' : '"' + vis + '"'}`);
      else R.bug(`pago_ate=hoje+${dias}: aviso mostra ${JSON.stringify(vis)} (esperado ${JSON.stringify(esperado)})`);
      if (dias === 1) {
        await L.foto(amb, A, 'A-aviso-1dia');
        const pos = await A.w.evaluate(() => { const r = document.querySelector('.faixa').getBoundingClientRect(); return { x: r.right, y: r.bottom, W: innerWidth, H: innerHeight, cor: getComputedStyle(document.querySelector('.faixa')).backgroundColor }; });
        console.log('posição aviso:', JSON.stringify(pos));
        if (pos.W - pos.x > 60 || pos.H - pos.y > 60) R.bug('aviso de vencimento não está no canto inferior direito: ' + JSON.stringify(pos));
      }
    }
    // B (outro computador) também deve mostrar
    await syncAgora(B); await L.esperar(500);
    const visB = await B.w.evaluate(() => { const f = document.querySelector('.faixa'); return f && !f.hidden ? f.textContent.trim() : null; });
    if (visB === 'Vence hoje') R.ok('B também mostra "Vence hoje"'); else R.bug('B mostra aviso ' + JSON.stringify(visB));
    // clicar no aviso → pagamento com "Voltar ao sistema"; pagar adiantado soma 1 mês
    await A.w.click('.faixa');
    await L.esperarFase(A, 'pagamento');
    const temVoltar = await A.w.$('button:has-text("Voltar ao sistema")');
    if (temVoltar) R.ok('clicar no aviso abre o pagamento (com "Voltar ao sistema")'); else R.bug('aviso → pagamento sem "Voltar ao sistema"');
    await L.foto(amb, A, 'A-pagamento-adiantado');
    const antes = hojeBR(0);
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await A.w.waitForSelector('text=Pagamento confirmado', { timeout: 15000 }).catch(() => R.bug('pagamento adiantado: "Pagamento confirmado" não apareceu'));
    await L.esperar(3000);
    const est = await A.w.evaluate(() => window.cc.estadoLogin());
    console.log('após pagar adiantado:', est.conta.pago_ate, 'antes', antes, 'fase', await L.fase(A));
    if (est.conta.pago_ate > antes && est.conta.pago_ate.slice(5, 7) !== antes.slice(5, 7)) R.ok(`pagar no dia do vencimento: pago_ate ${antes} → ${est.conta.pago_ate}`); else R.bug('pago_ate após pagar adiantado: ' + est.conta.pago_ate);
    if ((await L.fase(A)) === 'pagamento') {
      const b = await A.w.$('button:has-text("Voltar ao sistema"), button:has-text("Continuar")');
      if (b) await b.click(); else await A.w.evaluate(() => window.UI.app.mostrarApp());
    }
    await L.esperarFase(A, 'app', 8000).catch(() => R.bug('A não voltou ao app depois do pagamento adiantado'));
    await syncAgora(A); await L.esperar(600);
    const visDepois = await A.w.evaluate(() => { const f = document.querySelector('.faixa'); return f && !f.hidden ? f.textContent.trim() : null; });
    if (visDepois === null) R.ok('aviso some depois de pagar'); else R.bug('aviso continua depois de pagar: ' + visDepois);

    // ---- vencimento com o app aberto ----
    await L.admin(amb, 'definir_vencimento', USU, { pago_ate: hojeBR(-1) });
    let t1 = Date.now();
    const [ta, tb] = await Promise.all([L.esperarFase(A, 'pagamento', 45000).catch(() => -1), L.esperarFase(B, 'pagamento', 45000).catch(() => -1)]);
    if (ta >= 0 && tb >= 0) R.ok(`venceu (admin pôs ontem) → A e B travaram em ${ta} / ${tb} ms`); else R.bug(`venceu: A=${ta} B=${tb} (−1 = não travou em 45 s)`);
    await L.foto(amb, B, 'B-vencida');
    const tentar = await B.w.evaluate(() => window.cc.cortes.pesquisar({}).then(() => 'PERMITIU', (e) => e.codigo));
    if (tentar === 'ASSINATURA_INATIVA') R.ok('vencida: cortes recusados (ASSINATURA_INATIVA)'); else R.bug('vencida: cortes.pesquisar → ' + tentar);
    t1 = Date.now();
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    const [pa, pb] = await Promise.all([L.esperarFase(A, 'app', 20000).catch(() => L.esperarFase(A, 'perfis', 1).catch(() => -1)), L.esperarFase(B, 'app', 20000).catch(() => -1)]);
    if (pa >= 0 && pb >= 0) R.ok(`pagou em A → A e B liberaram sozinhos (B em ${Date.now() - t1} ms)`); else R.bug(`pagou: A=${pa} B=${pb} fases ${await L.fase(A)}/${await L.fase(B)}`);

    // ---- bloqueio do admin → pagamento correto libera sozinho ----
    await L.admin(amb, 'bloquear', USU);
    const [ba, bb] = await Promise.all([L.esperarFase(A, 'pagamento', 45000).catch(() => -1), L.esperarFase(B, 'pagamento', 45000).catch(() => -1)]);
    if (ba >= 0 && bb >= 0) R.ok(`admin bloqueou → A e B travaram (${ba}/${bb} ms)`); else R.bug(`bloqueio: A=${ba} B=${bb}`);
    await B.w.click('button:has-text("Simular pagamento (teste)")');
    const [la, lb] = await Promise.all([L.esperarFase(A, 'app', 20000).catch(() => -1), L.esperarFase(B, 'app', 20000).catch(() => -1)]);
    if (la >= 0 && lb >= 0) R.ok('conta bloqueada pelo admin voltou SOZINHA após pagamento'); else R.bug(`bloqueada + pagou: A=${la} B=${lb}; fases ${await L.fase(A)}/${await L.fase(B)}`);
    await L.esperarFase(A, 'app', 5000).catch(() => A.w.evaluate(() => window.UI.app.mostrarApp()));
    await L.esperarFase(B, 'app', 5000).catch(() => B.w.evaluate(() => window.UI.app.mostrarApp()));

    // ---- troca de senha em A derruba B ----
    await A.w.click('.aba-config');
    await A.w.click('.config-item[data-secao=conta]');
    await A.w.fill('[name=atual]', SENHA);
    await A.w.fill('[name=nova]', 'novaSenha9');
    await A.w.fill('[name=nova2]', 'novaSenha9');
    await A.w.click('button:has-text("Mudar senha")');
    await A.w.waitForSelector('.toast:has-text("Senha da conta alterada")', { timeout: 8000 });
    const SENHA_VELHA = SENHA; SENHA = 'novaSenha9';
    t1 = Date.now();
    const tk = await L.esperarFase(B, 'inicial', 45000).catch(() => -1);
    if (tk >= 0) R.ok(`senha trocada em A → B voltou ao início em ${tk} ms`); else R.bug('senha trocada em A, B continua em ' + await L.fase(B));
    if ((await L.fase(A)) === 'app') R.ok('A (quem trocou) continua no app'); else R.bug('A saiu do app após trocar a senha: ' + await L.fase(A));
    await L.entrarUI(B, USU, SENHA_VELHA);
    await B.w.waitForSelector('.modal-login .msg-erro:not([hidden]), .msg-erro:not([hidden])', { timeout: 10000 }).catch(() => {});
    if ((await L.fase(B)) === 'inicial') R.ok('B: senha velha recusada'); else R.bug('B entrou com a senha VELHA, fase=' + await L.fase(B));
    await B.w.keyboard.press('Escape');
    await L.esperar(300);
    // B offline com senha velha não pode abrir: (verificado em outro script)
    await L.entrarUI(B, USU, SENHA);
    await L.escolherPerfil(B, 'Bia');
    R.ok('B entrou com a senha nova');

    // ---- A remove B em Computadores → B é expulso ----
    await A.w.click('.config-item[data-secao=computadores]');
    await A.w.waitForSelector('.aparelho');
    await L.esperar(800);
    const rows = await A.w.$$('.aparelho');
    let removido = false;
    for (const r of rows) { const b = await r.$('button:has-text("Remover")'); if (b) { await b.click(); await A.w.click('.modal button:has-text("Desconectar")'); removido = true; break; } }
    if (!removido) throw new Error('não achou computador para remover');
    await A.w.waitForSelector('.toast:has-text("Computador desconectado")', { timeout: 8000 });
    const tr = await L.esperarFase(B, 'inicial', 45000).catch(() => -1);
    if (tr >= 0) R.ok(`B removido em A → B foi para a tela inicial em ${tr} ms`); else R.bug('B removido mas continua em ' + await L.fase(B));
    const rr = await B.w.evaluate(() => window.cc.cortes.pesquisar({}).then(() => 'PERMITIU', (e) => e.codigo));
    if (rr === 'PERMITIU') R.bug('B removido ainda consegue ler cortes via cc'); else R.ok('B removido: cc.cortes recusado (' + rr + ')');
    await L.entrarUI(B, USU, SENHA);
    await L.escolherPerfil(B, 'Bia').then(() => R.ok('B entrou de novo depois de removido'), () => R.bug('B não conseguiu entrar de novo depois de removido'));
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
