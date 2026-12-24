'use strict';
// QA5 — o dia a dia na tela (app REAL, 1024x640): conta nova vazia (telas vazias), autocompletar com setas + Enter
// (não registra sem querer), trocar de perfil (quem lançou/quem deu baixa), editar a data de saída, desfazer baixa e
// excluir pela tela (com confirmação), nomes enormes e valores grandes sem quebrar o layout, Ctrl+1..3, e o
// Estoque aberto que se atualiza sozinho quando outro computador mexe.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa5-dia.js
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'dia' + suf;
const SENHA = 'senha123';
const limpo = (t) => String(t).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const diasAtras = (n) => { const d = new Date(hoje() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const br = (iso) => iso.split('-').reverse().join('/');
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));

async function overflow(w) {
  return w.evaluate(() => {
    const r = [];
    const doc = document.scrollingElement;
    if (doc.scrollWidth > doc.clientWidth + 1) r.push('página rola na horizontal ' + doc.scrollWidth);
    for (const el of document.querySelectorAll('#raiz *, .modal *')) {
      const cs = getComputedStyle(el);
      if (!el.getClientRects().length) continue;
      if (el.children.length === 0 && el.textContent.trim() && el.scrollWidth > el.clientWidth + 2 && cs.textOverflow !== 'ellipsis' && cs.overflow !== 'visible' && el.clientWidth > 0 && !['TEXTAREA', 'INPUT'].includes(el.tagName)) r.push('texto cortado: ' + el.className + ' "' + el.textContent.slice(0, 30) + '"');
      const b = el.getBoundingClientRect();
      const pai = el.parentElement && el.parentElement.getBoundingClientRect();
      if (b.right > window.innerWidth + 1 && cs.position !== 'fixed') r.push('passa da janela: ' + el.tagName + '.' + el.className + ' ' + Math.round(b.right));
      if (pai && el.parentElement.id !== 'raiz' && b.width > 0 && b.right > pai.right + 2 && getComputedStyle(el.parentElement).overflow === 'visible' && !el.closest('.auto-lista')) r.push('sai do pai: ' + el.tagName + '.' + el.className + ' "' + el.textContent.slice(0, 25) + '" ' + Math.round(b.right) + '>' + Math.round(pai.right));
    }
    return [...new Set(r)].slice(0, 6);
  });
}

(async () => {
  const amb = L.criarAmbiente('qa5-dia');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A', { largura: 1024, altura: 640 });
    const w = A.w, k = w.keyboard;
    await L.registrarUI(A, 'Confecções e Lavanderia Boa Esperança do Vale Ltda', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.waitForSelector('form.form-pag');
    // 1024x640 e 1008 (área útil da janela mínima no Windows): a tela de pagamento rola na vertical, não na horizontal
    for (const lg of [1024, 1008]) {
      await A.app.evaluate(({ BrowserWindow }, l) => { const j = BrowserWindow.getAllWindows()[0]; j.setMinimumSize(600, 400); j.setContentSize(l, 640); }, lg);
      await L.esperar(300);
      const hz = await w.evaluate(() => [document.scrollingElement.scrollWidth, document.documentElement.clientWidth]);
      if (hz[0] <= hz[1]) R.ok(`pagamento ${lg}x640: sem rolagem horizontal`); else R.bug(`pagamento ${lg}x640: rolagem horizontal ${hz[0]} > ${hz[1]}`);
    }
    await A.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 640));
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Kátia Maria');
    // ---------- telas vazias ----------
    await w.waitForSelector('.mov-lista .vazio');
    R.info('Home vazia: ' + limpo(await w.textContent('.mov-lista .vazio')));
    await k.press('Control+3');
    await w.waitForSelector('.stat .stat-valor');
    await L.esperar(400);
    const vaz = await w.$$eval('.stat', (l) => l.map((s) => s.textContent.replace(/\u00a0/g, ' ')));
    if (vaz[0].includes('nenhum cliente com corte') && /Estoque vazio/.test(await w.textContent('.tab-estoque'))) R.ok('Estoque vazio: ' + vaz.join(' | ')); else R.bug('Estoque vazio: ' + vaz.join(' | '));
    const subVazio = limpo(await w.textContent('.tabela-cartao .cartao-topo p'));
    R.info('Estoque vazio, subtítulo: ' + subVazio);
    await k.press('Control+2');
    await w.waitForSelector('.tab-pesquisa .vazio');
    R.info('Pesquisa vazia: ' + limpo(await w.textContent('.tab-pesquisa .vazio')));
    await k.press('Control+1');
    await w.waitForSelector('.reg-form');
    const ola = await w.textContent('.pagina-topo h1');
    if (ola === 'Olá, Kátia') R.ok('Ctrl+1 → Home, "Olá, Kátia"'); else R.bug('Home: ' + ola);

    // ---------- exatamente 8 movimentos: sem "Mostrar mais" que não faz nada ----------
    const oito = await w.evaluate(async (d) => { const ids = []; for (let i = 1; i <= 8; i++) ids.push((await window.cc.cortes.criar({ cliente: 'Teste Oito', referencia: 'O-' + i, total_pecas: 1, valor_peca_centavos: 1, data_entrada: d })).id); return ids; }, hoje());
    await k.press('Control+2'); await k.press('Control+1'); await w.waitForSelector('.mov-linha');
    const m8 = await w.evaluate(() => ({ n: document.querySelectorAll('.mov-linha').length, mais: !document.querySelector('.mais-btn:not(.menos-btn)').hidden }));
    if (m8.n === 8 && !m8.mais) R.ok('Home com exatamente 8 movimentos: sem "Mostrar mais"'); else R.bug('Home 8 movimentos: ' + JSON.stringify(m8));
    await w.evaluate((id) => window.cc.cortes.darBaixa(id), oito[0]);
    await k.press('Control+2'); await k.press('Control+1'); await w.waitForSelector('.mov-linha');
    await L.esperar(300);
    const m9 = await w.evaluate(() => ({ n: document.querySelectorAll('.mov-linha').length, mais: !document.querySelector('.mais-btn:not(.menos-btn)').hidden }));
    if (m9.n === 8 && m9.mais) R.ok('Home com 9 movimentos: 8 + "Mostrar mais"'); else R.bug('Home 9 movimentos: ' + JSON.stringify(m9));
    await w.click('.mais-btn:not(.menos-btn)'); await L.esperar(400);
    const m9b = await w.evaluate(() => ({ n: document.querySelectorAll('.mov-linha').length, mais: !document.querySelector('.mais-btn:not(.menos-btn)').hidden, menos: !document.querySelector('.menos-btn').hidden }));
    if (m9b.n === 9 && !m9b.mais && m9b.menos) R.ok('Mostrar mais → 9, só "Mostrar menos"'); else R.bug('Mostrar mais com 9: ' + JSON.stringify(m9b));
    await w.evaluate(async (ids) => { for (const id of ids) await window.cc.cortes.excluir(id); }, oito);

    // ---------- autocompletar ----------
    await w.evaluate(async (d) => {
      for (const c of ['José da Silva', 'Josefina Modas', 'Ateliê Bom Fio']) await window.cc.cortes.criar({ cliente: c, referencia: 'AC-' + c.slice(0, 3), total_pecas: 1, valor_peca_centavos: 0, data_entrada: d });
    }, hoje());
    await k.press('Control+2'); await k.press('Control+1'); // recarrega a Home (lista de clientes)
    await w.waitForSelector('.reg-form');
    await w.waitForFunction(() => document.activeElement && document.activeElement.name === 'cliente');
    await k.type('jos');
    await w.waitForSelector('.auto-lista:not([hidden]) li');
    const opcoes = await w.$$eval('.auto-lista li', (l) => l.map((x) => x.textContent));
    await k.press('ArrowDown'); await k.press('ArrowDown'); await k.press('Enter');
    const escolhido = await w.inputValue('.reg-form [name=cliente]');
    const nAntes = await w.$$eval('.mov-linha', (l) => l.length);
    await L.esperar(300);
    const nDepois = await w.$$eval('.mov-linha', (l) => l.length);
    const erroVis = await w.$eval('.reg-form .msg-erro', (e) => !e.hidden);
    if (opcoes.length === 2 && escolhido === opcoes[1] && nAntes === nDepois && !erroVis) R.ok(`autocompletar: setas + Enter escolhe "${escolhido}" sem registrar`); else R.bug(`autocompletar: opções ${opcoes} escolhido "${escolhido}" erro=${erroVis}`);
    await k.press('Tab'); await k.type('JS-77'); await k.press('Tab'); await k.type('25'); await k.press('Tab'); await k.type('R$ 4,20'); await k.press('Enter');
    await w.waitForSelector('.toast:has-text("JS-77")');
    R.ok('valor digitado com "R$ 4,20" aceito');
    const js = await w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'JS-77' }).then((l) => l[0]));
    if (js.valor_peca_centavos === 420 && js.entrada_por === 'Kátia Maria') R.ok('JS-77: R$ 4,20, lançado por Kátia Maria'); else R.bug('JS-77: ' + JSON.stringify(js));

    // ---------- trocar de perfil ----------
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Trocar perfil")');
    await L.esperarFase(A, 'perfis');
    await w.waitForSelector('.perfil-circulo');
    const ultimo = await w.$eval('.perfil-ultimo', (b) => b.textContent).catch(() => null);
    R.info('tela de perfis, último usado: ' + ultimo);
    await w.click('.perfil-mais'); await w.fill('.modal [name=nome]', 'Moacir'); await k.press('Enter');
    await w.waitForSelector('.perfil-circulo:has-text("Moacir")');
    await w.click('.perfil-circulo:has-text("Moacir")');
    await L.esperarFase(A, 'app');
    // Moacir dá baixa no JS-77 pela tela, com data de ontem digitada com barras
    await w.click('.mov-linha:has-text("JS-77")');
    await w.waitForSelector('.modal .caixa-baixa');
    await w.focus('.modal .caixa-baixa .data-txt'); await k.press('Control+A'); await k.type(br(hoje()));
    await k.press('Enter');
    await w.waitForSelector('.toast:has-text("Baixa registrada")');
    await w.click('.mov-linha:has-text("Saída"):has-text("JS-77")');
    await w.waitForSelector('.modal .info-grade');
    const det = limpo(await w.textContent('.modal .info-grade'));
    if (/Lançado por\s*Kátia Maria/.test(det) && /Baixa por\s*Moacir/.test(det)) R.ok('detalhe: lançado por Kátia Maria, baixa por Moacir'); else R.bug('detalhe quem: ' + det);
    const diasTxt = limpo(await w.textContent('.modal .detalhe-dias'));
    if (diasTxt === 'Saiu no mesmo dia da entrada') R.ok('detalhe: ' + diasTxt); else R.bug('detalhe dias: ' + diasTxt);
    // editar: data de saída antes da entrada → erro; depois de hoje → erro
    await w.click('.modal button:has-text("Editar")');
    await w.waitForSelector('.modal [name=data_saida]');
    const txtSaida = w.locator('.modal .campo:has-text("Data de saída") .data-txt');
    await txtSaida.focus(); await k.press('Control+A'); await k.type(br(diasAtras(3)).replace(/\//g, '')); await k.press('Enter');
    let msg = await w.textContent('.modal .msg-erro');
    if (/antes da entrada/.test(msg)) R.ok('editar: saída antes da entrada recusada'); else R.bug('editar saída antes: ' + msg);
    const txtEnt = w.locator('.modal .campo:has-text("Data de entrada") .data-txt');
    await txtEnt.focus(); await k.press('Control+A'); await k.type(br(diasAtras(6)).replace(/\//g, ''));
    await k.press('Enter');
    await w.waitForSelector('.toast:has-text("Alterações salvas")');
    await L.esperar(300);
    const dias2 = limpo(await w.textContent('.modal .detalhe-dias'));
    const salvo = await w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'JS-77' }).then((l) => [l[0].data_entrada, l[0].data_saida]));
    if (dias2 === 'Ficou 3 dias em estoque') R.ok('editar entrada e saída: ' + dias2); else R.bug('depois de editar datas: ' + dias2 + ' salvo ' + JSON.stringify(salvo) + ' modais ' + await w.$$eval('.modal h2', (l) => l.map((x) => x.textContent)));
    // desfazer baixa pela tela
    await w.click('.modal button:has-text("Desfazer baixa")');
    await w.waitForSelector('.modal:has-text("Desfazer baixa?")');
    await k.press('Enter');
    await w.waitForSelector('.toast:has-text("Baixa desfeita")');
    await L.esperar(300);
    if (!(await w.$('.modal'))) R.ok('desfazer baixa: modais fecham'); else R.info('desfazer baixa: modal continua aberto');
    const js2 = await w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'JS-77' }).then((l) => l[0]));
    if (!js2.data_saida && js2.data_entrada === diasAtras(6)) R.ok('desfazer baixa: corte voltou ao estoque, entrada editada mantida'); else R.bug('desfazer: ' + JSON.stringify(js2));
    // excluir pela tela
    await w.click('.mov-linha:has-text("AC-Ate")');
    await w.click('.modal button:has-text("Excluir")');
    await w.waitForSelector('.modal:has-text("Excluir este corte?")');
    const conf = limpo(await w.textContent('.modal-perigo .texto-modal'));
    if (/\(1 peça\)/.test(conf)) R.ok('confirmação de exclusão: "(1 peça)"'); else R.bug('confirmação: ' + conf);
    await w.click('.modal button:has-text("Excluir corte")');
    await w.waitForSelector('.toast:has-text("Corte excluído")');
    await L.esperar(300);
    if (!(await w.$('.mov-linha:has-text("AC-Ate")'))) R.ok('excluído some da Home'); else R.bug('excluído continua na Home');

    // ---------- nomes enormes e valores grandes ----------
    const nomeGrande = 'Confecções Industriais Irmãos Albuquerque de Souza e Filhos Comércio de Roupas Ltda ME Unidade Centro Norte';
    await w.evaluate(async ([n, d]) => {
      await window.cc.cortes.criar({ cliente: n, referencia: 'REF-MUITO-LONGA-2026-LOTE-0001-AZUL-MARINHO-TAMANHO-GG-XG', total_pecas: 9999999, valor_peca_centavos: 99999999, data_entrada: d, observacao: 'Observação longa. '.repeat(27) });
      await window.cc.cortes.criar({ cliente: n, referencia: 'R-2', total_pecas: 1234567, valor_peca_centavos: 1999, data_entrada: d });
    }, [nomeGrande, diasAtras(40)]);
    for (const aba of ['home', 'pesquisa', 'estoque']) {
      await w.click(`.aba[data-aba=${aba}]`); await L.esperar(600);
      const ov = await overflow(w);
      if (!ov.length) R.ok(`1024x640 ${aba} com nome/valor enormes: nada sai do lugar`); else R.bug(`1024x640 ${aba} nomes/valores enormes: ${ov.join(' | ')}`);
      await L.foto(amb, A, 'grande-' + aba);
    }
    await w.click('.tab-estoque .tabela-linha >> nth=0');
    await w.waitForSelector('.modal .info-grade');
    const ovm = await overflow(w);
    if (!ovm.length) R.ok('detalhe com valores enormes e observação longa: ok'); else R.bug('detalhe enorme: ' + ovm.join(' | '));
    await L.foto(amb, A, 'grande-detalhe');
    const caber = await w.evaluate(() => { const m = document.querySelector('.modal'); const b = m.getBoundingClientRect(); const r = document.querySelector('.modal-rodape').getBoundingClientRect(); return { topo: b.top, baixo: b.bottom, rodape: r.bottom, h: window.innerHeight }; });
    if (caber.rodape <= caber.h && caber.topo >= 0) R.ok('detalhe cabe em 640 px de altura (botões visíveis)'); else R.bug('detalhe não cabe: ' + JSON.stringify(caber));
    await k.press('Escape');
    // Estoque: card de valor com número enorme
    // valor realista grande (R$ 12.345.678,90) primeiro
    await w.evaluate(async () => { const l = await window.cc.cortes.pesquisar({ referencia: 'REF-MUITO' }); await window.cc.cortes.editar(l[0].id, { total_pecas: 1234567, valor_peca_centavos: 1000 }); });
    await w.click('.aba[data-aba=home]'); await w.click('.aba[data-aba=estoque]'); await w.waitForSelector('.stat-valor'); await L.esperar(400);
    const statR = await w.$$eval('.stat-valor', (l) => l.map((s) => ({ t: s.textContent, cabe: s.scrollWidth <= s.clientWidth + 1 && s.getBoundingClientRect().right <= s.parentElement.getBoundingClientRect().right + 1 })));
    if (statR.every((s) => s.cabe)) R.ok('cards do estoque com valor realista grande cabem: ' + statR.map((s) => s.t.replace(/\u00a0/g, ' ')).join(' / ')); else R.bug('card estoque estoura (realista): ' + JSON.stringify(statR));
    await L.foto(amb, A, 'grande-cards-realista');
    await w.evaluate(async () => { const l = await window.cc.cortes.pesquisar({ referencia: 'REF-MUITO' }); await window.cc.cortes.editar(l[0].id, { total_pecas: 9999999, valor_peca_centavos: 99999999 }); });
    await w.click('.aba[data-aba=home]'); await w.click('.aba[data-aba=estoque]'); await w.waitForSelector('.stat-valor'); await L.esperar(400);
    await L.foto(amb, A, 'grande-cards-extremo');
    const stat = await w.$$eval('.stat-valor', (l) => l.map((s) => ({ t: s.textContent, cabe: s.scrollWidth <= s.clientWidth + 1 && s.getBoundingClientRect().right <= s.parentElement.getBoundingClientRect().right + 1 })));
    if (stat.every((s) => s.cabe)) R.ok('cards do estoque com valores enormes cabem: ' + stat.map((s) => s.t.replace(/\u00a0/g, ' ')).join(' / ')); else R.bug('card estoque estoura: ' + JSON.stringify(stat));

    // ---------- Estoque aberto se atualiza com outro computador ----------
    const B = await L.abrir(amb, 'B');
    await L.entrarUI(B, U, SENHA); await L.escolherPerfil(B, 'Moacir');
    await w.click('.aba[data-aba=estoque]'); await w.waitForSelector('.stat-valor');
    const antes = await w.textContent('.stat-valor');
    await B.w.evaluate((d) => window.cc.cortes.criar({ cliente: 'Do Outro PC', referencia: 'B-1', total_pecas: 3, valor_peca_centavos: 100, data_entrada: d }), hoje());
    await syncAgora(B); await syncAgora(A);
    await w.waitForFunction((a) => document.querySelector('.stat-valor').textContent !== a, antes, { timeout: 15000 }).then(async () => R.ok(`Estoque aberto atualiza sozinho: ${antes} → ${await w.textContent('.stat-valor')}`), () => R.bug('Estoque aberto não atualizou com o corte de outro PC'));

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
