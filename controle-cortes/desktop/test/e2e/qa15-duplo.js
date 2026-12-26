'use strict';
// QA15 — clique duplo (costume do Windows) em botões que MUDAM a tela debaixo do ponteiro:
//  1) Home → "Mostrar mais": a lista cresce, o botão desce e o 2º clique caía numa linha nova (abria um corte).
//  2) Confirmação "Excluir produto" com clique duplo mais lento (~250 ms): a confirmação e o detalhe fecham e o 2º clique
//     caía na lista por trás (abria OUTRO corte).
//  3) Escolher perfil: dois cliques no círculo do perfil → o app abre e o 2º clique cai no que estiver ali.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa15-duplo.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa15d' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const amb = L.criarAmbiente('qa15-duplo');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Duplo QA15', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    const t = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, t);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, t);
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768 });
    const w = P.w;
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    const hoje = await w.evaluate(() => window.UI.hoje());
    await w.evaluate(async (d) => {
      for (let i = 1; i <= 10; i++) await window.cc.cortes.criar({ cliente: 'Cliente ' + (i % 3), referencia: 'DQ-' + i, total_pecas: i, valor_peca_centavos: 100, data_entrada: d, observacao: '' });
    }, hoje);
    const modal = () => w.evaluate(() => (window.UI.temModalAberto() ? (document.querySelector('.modal h2') || {}).textContent || '?' : null));
    const fecharModais = async () => { while (await w.evaluate(() => window.UI.temModalAberto())) { await w.keyboard.press('Escape'); await L.esperar(250); } };
    // Clique duplo com intervalo (ms) entre os cliques, como uma pessoa (o Windows aceita até 500 ms).
    async function duplo(x, y, intervalo) {
      await w.mouse.move(x, y);
      await w.mouse.down({ clickCount: 1 }); await w.mouse.up({ clickCount: 1 });
      await L.esperar(intervalo);
      await w.mouse.down({ clickCount: 2 }); await w.mouse.up({ clickCount: 2 });
      await L.esperar(500);
    }

    // ---------- 1) Home → "Mostrar mais" ----------
    await w.click('.aba[data-aba=home]');
    await w.waitForSelector('.mais-btn:not([hidden])');
    // QA23: espera a sincronização dos 10 produtos terminar — com a máquina ocupada ela chegava entre medir o botão e
    // clicar, a Home se redesenhava (rolagem no topo) e o 1º clique caía numa linha (falso BUG).
    for (let i = 0; i < 60; i++) { const s = await w.evaluate(() => window.cc.sync.estado()); if (!s.sincronizando && !s.pendentes) break; await L.esperar(250); }
    await L.esperar(800);
    const pb = await w.$eval('.mais-btn:not([hidden])', (b) => { b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    for (const intervalo of [120]) {
      await duplo(pb.x, pb.y, intervalo);
      const m1 = await modal();
      const linhas = await w.$$eval('.mov-linha', (l) => l.length);
      R[!m1 ? 'ok' : 'bug'](`Home: dois cliques em "Mostrar mais" (${intervalo} ms) → ${linhas} linhas; ${m1 ? 'ABRIU o corte "' + m1 + '"' : 'nenhum corte aberto'}`);
      await fecharModais();
    }

    // ---------- 2) Confirmação "Excluir produto" com clique duplo lento ----------
    await w.click('.aba[data-aba=pesquisa]');
    await w.waitForSelector('.tab-pesquisa .tabela-linha:has-text("DQ-10")');
    // Uma linha da lista que fica debaixo do botão "Excluir produto" da confirmação.
    await w.click('.tab-pesquisa .tabela-linha >> nth=0');
    await w.waitForSelector('.modal button:has-text("Excluir")');
    await L.esperar(250);
    await w.click('.modal button:has-text("Excluir")');
    await w.waitForSelector('.modal-perigo button:has-text("Excluir produto")');
    await L.esperar(250);
    const pc = await w.$eval('.modal-perigo button:has-text("Excluir produto")', (b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const debaixo = await w.evaluate(({ x, y }) => {
      const fundos = [...document.querySelectorAll('.modal-fundo')]; fundos.forEach((f) => { f.style.visibility = 'hidden'; });
      const el = document.elementFromPoint(x, y); fundos.forEach((f) => { f.style.visibility = ''; });
      const l = el && el.closest('.tabela-linha'); return l ? l.textContent.slice(0, 40) : null;
    }, pc);
    R.info('linha debaixo do "Excluir produto": ' + debaixo);
    await duplo(pc.x, pc.y, 260);
    const m2 = await modal();
    R[!m2 ? 'ok' : 'bug'](`Confirmação: dois cliques (260 ms) em "Excluir produto" → ${m2 ? 'ABRIU outro corte "' + m2 + '"' : 'nada abriu por trás'}`);
    await fecharModais();

    // ---------- 2b) Estoque: dois cliques no "Por cliente" (abre/fecha o painel) ----------
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.porcli-topo');
    await L.esperar(300);
    const aberto0 = await w.$eval('.porcli-topo', (b) => b.getAttribute('aria-expanded'));
    const pt = await w.$eval('.porcli-topo', (b) => { const r = b.getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height / 2 }; });
    await duplo(pt.x, pt.y, 150);
    const aberto1 = await w.$eval('.porcli-topo', (b) => b.getAttribute('aria-expanded'));
    R[aberto1 !== aberto0 ? 'ok' : 'bug'](`Estoque: dois cliques em "Por cliente" → painel ${aberto0 === 'true' ? 'aberto' : 'fechado'} → ${aberto1 === 'true' ? 'aberto' : 'fechado'} (o 2º clique ${aberto1 !== aberto0 ? 'não desfez' : 'DESFEZ'} o 1º)`);
    await w.click('.porcli-topo'); await L.esperar(200); // volta como estava (um clique simples continua alternando)
    const aberto2 = await w.$eval('.porcli-topo', (b) => b.getAttribute('aria-expanded'));
    R[aberto2 === aberto0 ? 'ok' : 'bug'](`Estoque: um clique simples depois alterna de novo (${aberto2})`);

    // ---------- 2c) Barra: dois cliques no botão do perfil (abre o menu) ----------
    const pm = await w.$eval('.barra-perfil', (b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await duplo(pm.x, pm.y, 150);
    const menuAberto = await w.$eval('.menu-perfil', (m) => !m.hidden);
    R[menuAberto ? 'ok' : 'bug'](`Barra: dois cliques no perfil → menu ${menuAberto ? 'aberto' : 'abriu e FECHOU'}`);
    await w.keyboard.press('Escape'); await L.esperar(200);

    // ---------- 3) Escolher perfil: dois cliques no círculo ----------
    await L.esperar(600); // longe do clique duplo anterior
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Trocar perfil")');
    await L.esperarFase(P, 'perfis');
    await w.waitForSelector('.perfil-circulo:has-text("Ana")');
    const pp = await w.$eval('.perfil-circulo:has-text("Ana")', (b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await duplo(pp.x, pp.y, 150);
    const fase3 = await L.fase(P);
    const m3 = await modal();
    const foco3 = await w.evaluate(() => { const a = document.activeElement; return a ? a.tagName + '.' + a.className + (a.name ? '[' + a.name + ']' : '') : null; });
    R.info(`perfil: fase ${fase3}, foco ${foco3}`);
    R[fase3 === 'app' && !m3 ? 'ok' : 'bug'](`Escolher perfil: dois cliques no círculo → fase ${fase3}${m3 ? ', ABRIU "' + m3 + '"' : ''}`);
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
