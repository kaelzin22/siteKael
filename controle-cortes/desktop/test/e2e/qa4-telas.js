'use strict';
// QA4 — app REAL em 1366x768, 1280x800, 1024x768 e 1024x640: todas as abas e seções, detalhe e edição do corte,
// aviso de vencimento (2 dias), pagamento antecipado. Confere: rolagem horizontal, modal cabendo na tela (rodapé
// visível), aviso sem cobrir o último botão da página, nome BN ESTOQUE pequeno, erros de console e do processo main.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa4-telas.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa4t' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const hojeBR = (desloc = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + desloc * 86400_000));

(async () => {
  const amb = L.criarAmbiente('qa4-telas');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const W = await L.abrir(amb, 'W');
    const w = W.w;
    await L.registrarUI(W, 'Telas QA4 com um nome de conta bem comprido para ver o corte', U, SENHA);
    await L.esperarFase(W, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(W, 'Maria Aparecida dos Santos');
    for (let i = 1; i <= 30; i++) await w.evaluate((n) => window.cc.cortes.criar({ cliente: 'Cliente com nome comprido número ' + (n % 4), referencia: 'REF-LONGA-' + n + '-ABCDEFGHIJ', total_pecas: n * 1000, valor_peca_centavos: 123456, observacao: 'obs '.repeat(n), data_entrada: new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10) }), i);
    await L.admin(amb, 'definir_vencimento', U, { pago_ate: hojeBR(2) });
    await w.evaluate(() => window.cc.sync.agora());
    await w.waitForSelector('.faixa:not([hidden])', { timeout: 10000 }).then(() => R.ok('aviso de vencimento aparece'), () => R.bug('aviso de 2 dias não apareceu'));

    for (const [lg, al] of [[1366, 768], [1280, 800], [1024, 768], [1024, 640]]) {
      const tam = `${lg}x${al}`;
      await W.app.evaluate(({ BrowserWindow }, [l, a]) => { const j = BrowserWindow.getAllWindows()[0]; j.unmaximize(); j.setContentSize(l, a); }, [lg, al]);
      await L.esperar(400);
      const vp = await w.evaluate(() => [innerWidth, innerHeight]);
      if (vp[0] !== lg || vp[1] !== al) R.info(`${tam}: janela ficou ${vp.join('x')}`);
      const telas = [['home', '.aba[data-aba=home]'], ['pesquisa', '.aba[data-aba=pesquisa]'], ['estoque', '.aba[data-aba=estoque]']];
      for (const s of ['conta', 'perfis', 'backup', 'computadores', 'assinatura']) telas.push(['config-' + s, null, s]);
      for (const [nome, sel, secao] of telas) {
        if (sel) await w.click(sel); else { await w.click('.aba-config'); await w.click(`.config-item[data-secao=${secao}]`); }
        await L.esperar(500);
        const o = await w.evaluate(() => {
          const r = document.querySelector('.rolagem');
          // elementos que saem da tela pela direita
          const fora = [...document.querySelectorAll('#raiz *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && b.right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed'; }).slice(0, 3).map((e) => e.className || e.tagName);
          return { sw: r.scrollWidth, cw: r.clientWidth, fora };
        });
        if (o.sw > o.cw + 1 || o.fora.length) R.bug(`${tam} ${nome}: transborda na horizontal ${JSON.stringify(o)}`);
        // aviso de vencimento não cobre um botão/linha no fim da página
        const cobre = await w.evaluate(() => {
          const r = document.querySelector('.rolagem'); r.scrollTop = r.scrollHeight;
          const f = document.querySelector('.faixa'); if (!f || f.hidden) return null;
          const b = f.getBoundingClientRect();
          f.style.visibility = 'hidden';
          const pts = [[b.left + 2, b.top + 2], [b.right - 2, b.bottom - 2], [b.left + b.width / 2, b.top + b.height / 2]];
          const sob = pts.map(([x, y]) => document.elementFromPoint(x, y)).map((e) => e && e.closest('button, a, input, .tabela-linha, .mov-linha')).filter((e) => e && e !== f);
          f.style.visibility = '';
          return sob.map((e) => { const r = e.getBoundingClientRect(); return `${e.className} (fundo ${Math.round(r.bottom)} / aviso ${Math.round(b.top)}-${Math.round(b.bottom)})`; }).slice(0, 2);
        });
        if (cobre && cobre.length) R.bug(`${tam} ${nome}: o aviso de vencimento cobre ${JSON.stringify(cobre)} no fim da página`);
      }
      // nome do programa pequeno na barra
      const marca = await w.$eval('.barra-marca', (e) => { const r = e.getBoundingClientRect(); return { w: Math.round(r.width), vis: r.width > 0 && getComputedStyle(e).display !== 'none', fs: getComputedStyle(e.querySelector('.barra-nome') || e).fontSize }; }).catch(() => null);
      R.info(`${tam}: marca na barra ${JSON.stringify(marca)}`);
      // detalhe e edição do corte cabem
      await w.click('.aba[data-aba=estoque]');
      await w.click('.tab-estoque .tabela-linha >> nth=0');
      for (const passo of ['detalhe', 'edição']) {
        if (passo === 'edição') await w.click('.modal button:has-text("Editar")');
        await L.esperar(300);
        const m = await w.evaluate(() => { const r = document.querySelector('.modal-rodape').getBoundingClientRect(); const t = document.querySelector('.modal-topo').getBoundingClientRect(); return { topo: Math.round(t.top), rod: Math.round(r.bottom), h: innerHeight }; });
        if (m.topo < 0 || m.rod > m.h) R.bug(`${tam}: ${passo} do corte não cabe ${JSON.stringify(m)}`);
      }
      await L.foto(amb, W, 'edicao-' + tam);
      await w.keyboard.press('Escape');
      // pagamento antecipado pelo aviso
      await w.click('.faixa');
      await L.esperarFase(W, 'pagamento');
      await w.waitForSelector('.pag-resumo .pag-plano');
      await L.esperar(300);
      const pg = await w.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: innerWidth }));
      if (pg.sw > pg.w + 1) R.bug(`${tam}: pagamento transborda ${JSON.stringify(pg)}`);
      await L.foto(amb, W, 'pagamento-' + tam);
      await w.click('button:has-text("Voltar ao sistema")');
      await L.esperarFase(W, 'app');
      R.ok(`${tam}: percorrido`);
    }
    const t = (await w.textContent('.faixa')).trim();
    if (t === '2 dias para vencer') R.ok('aviso: "' + t + '"'); else R.bug('aviso: ' + t);
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'falha-' + pc.nome);
  } finally {
    const erros = amb.apps.flatMap((p) => p.erros);
    console.log('\nERROS DE CONSOLE/MAIN:\n' + (erros.join('\n') || '(nenhum)'));
    if (erros.length) R.bug('erros de console/main: ' + erros.length); else R.ok('nenhum erro de console nem do processo main');
    console.log('NUVEM:', amb.log.join('\n') || '(nada)');
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
