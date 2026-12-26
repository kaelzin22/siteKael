'use strict';
// QA7 — foco pelo teclado depois das mudanças da rodada 5 (app REAL, 1024x640):
// "Mostrar mais" com mais para mostrar (o botão fica desabilitado durante a carga), "Mostrar menos",
// menu do perfil (Tab dentro, Shift+Tab para fora, Esc), "Ver todos" do filtro de cliente, excluir perfil e
// remover computador só com o teclado, Tab num modal com campo de data (keyup do menu não interfere).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa7-foco.js
const crypto = require('node:crypto');
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa7f' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const foco = (w) => w.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? 'body' : `${a.tagName.toLowerCase()}.${String(a.className).split(' ')[0]} "${(a.textContent || a.value || '').trim().replace(/\s+/g, ' ').slice(0, 30)}"`; });

(async () => {
  const amb = L.criarAmbiente('qa7-foco');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Conta Foco', usuario: U, senha: SENHA, device_id: crypto.randomUUID(), device_nome: 'PC antigo' });
    if (reg.status >= 300) throw new Error('registrar: ' + JSON.stringify(reg.corpo));
    await L.admin(amb, 'mais_um_mes', U);
    const W = await L.abrir(amb, 'W', { largura: 1024, altura: 640 });
    const w = W.w;
    const k = (t) => w.keyboard.press(t);
    await L.entrarUI(W, U, SENHA);
    await L.escolherPerfil(W, 'Ana');
    await w.evaluate(() => window.UI.app.trocarPerfil());
    await L.escolherPerfil(W, 'Beto');
    await L.tornarPrincipal(W, U, SENHA); // QA 17: só o computador principal vê e remove os outros
    // 30 cortes (30 entradas → "Mostrar mais" de 8 → 24 → 40)
    const hojeF = await w.evaluate(() => window.UI.hoje());
    await w.evaluate(async (dias) => {
      for (let i = 0; i < 30; i++) await window.cc.cortes.criar({ cliente: ['Loja A', 'Loja B'][i % 2], referencia: 'R' + i, total_pecas: 10 + i, valor_peca_centavos: 250, data_entrada: dias[i % 9] });
    }, [0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => L.diaAntes(hojeF, 24 - k)));
    await w.evaluate(() => window.UI.app.irPara('home'));
    await w.waitForSelector('.mais-btn:not([hidden])');
    await L.esperar(400); // a Home põe o foco no Cliente 50 ms depois de abrir

    // ---------- Mostrar mais (há mais depois) ----------
    await w.focus('.mais-btn:not(.menos-btn)');
    await k('Enter');
    await L.esperar(600);
    let f = await foco(w);
    if (/Mostrar mais/.test(f)) R.ok('Enter em "Mostrar mais" (ainda há mais): foco continua nele');
    else R.bug('Enter em "Mostrar mais" (ainda há mais): foco foi para ' + f);
    await k('Enter');
    await L.esperar(600);
    f = await foco(w);
    if (/Mostrar menos/.test(f)) R.ok('"Mostrar mais" sumiu: foco foi para "Mostrar menos"');
    else R.bug('"Mostrar mais" sumiu: foco em ' + f);
    await k('Enter');
    await L.esperar(600);
    f = await foco(w);
    if (/Mostrar mais/.test(f)) R.ok('"Mostrar menos": foco foi para "Mostrar mais"');
    else R.bug('"Mostrar menos": foco em ' + f);

    // ---------- Menu do perfil ----------
    await w.focus('.barra-perfil');
    await k('Enter');
    const aberto = () => w.evaluate(() => !document.querySelector('.menu-perfil').hidden);
    if (!(await aberto())) R.bug('Enter no perfil não abriu o menu');
    await k('Tab'); await L.esperar(50);
    if (await aberto()) R.ok('Tab do botão para o 1º item: menu continua aberto (' + (await foco(w)) + ')'); else R.bug('Tab para dentro do menu fechou o menu');
    await k('Shift+Tab'); await L.esperar(50);
    if (await aberto()) R.ok('Shift+Tab de volta ao botão: menu aberto'); else R.bug('Shift+Tab de volta ao botão fechou o menu');
    await k('Shift+Tab'); await L.esperar(50);
    R[(await aberto()) ? 'bug' : 'ok']('Shift+Tab para fora do perfil: menu ' + ((await aberto()) ? 'continua aberto' : 'fechou') + ' (foco: ' + (await foco(w)) + ')');
    // Esc com o foco num item
    await w.focus('.barra-perfil'); await k('Enter'); await k('Tab'); await k('Tab');
    const antesEsc = await foco(w);
    await k('Escape'); await L.esperar(50);
    f = await foco(w);
    R[(await aberto()) ? 'bug' : 'ok']('Esc fecha o menu');
    if (/barra-perfil/.test(f)) R.ok('Esc no item ' + antesEsc + ': foco volta ao botão do perfil');
    else R.bug('Esc num item do menu (' + antesEsc + '): foco foi para ' + f);
    // Depois do Esc, Tab continua de um lugar que faz sentido
    await k('Tab'); await L.esperar(50);
    R.info('Tab depois do Esc: ' + (await foco(w)));
    // Ctrl+Tab / Alt (keyup de Tab com modificador) com o menu aberto e o foco no botão: não fecha
    await w.focus('.barra-perfil'); await k('Enter');
    await w.keyboard.down('Control'); await w.keyboard.up('Control');
    R[(await aberto()) ? 'ok' : 'bug']('tecla Ctrl solta com o menu aberto: ' + ((await aberto()) ? 'continua aberto' : 'fechou'));
    await k('Escape');

    // ---------- Estoque: Por cliente + Ver todos ----------
    await w.evaluate(() => window.UI.app.irPara('estoque'));
    await w.waitForSelector('.porcli-linha');
    await w.focus('.porcli-linha');
    await k('Enter'); await L.esperar(400);
    f = await foco(w);
    if (/Loja/.test(f)) R.ok('Enter num cliente: foco continua na linha'); else R.bug('Enter num cliente: foco em ' + f);
    await w.waitForSelector('.filtro-x');
    await w.focus('.filtro-x'); await k('Enter'); await L.esperar(400);
    f = await foco(w);
    if (/porcli-linha/.test(f)) R.ok('"Ver todos" (teclado): foco na linha do cliente'); else R.bug('"Ver todos": foco em ' + f);
    // Fechado o "Por cliente": Ver todos → título
    await w.focus('.porcli-linha'); await k('Enter'); await L.esperar(300);
    await w.click('.porcli-topo'); await L.esperar(100);
    await w.focus('.filtro-x'); await k('Enter'); await L.esperar(400);
    f = await foco(w);
    if (/porcli-topo/.test(f)) R.ok('"Ver todos" com Por cliente fechado: foco no título'); else R.bug('"Ver todos" (Por cliente fechado): foco em ' + f);
    await w.click('.porcli-topo');

    // ---------- Modal de edição: Tab passa pelo campo de data e volta ao início (menu não interfere) ----------
    await w.click('.tab-estoque .tabela-linha');
    await w.waitForSelector('.modal');
    const bEditar = await w.$('.modal button:has-text("Editar")');
    if (bEditar) {
      await bEditar.click();
      await w.waitForSelector('.modal [name=data_entrada]');
      const vistos = [];
      for (let i = 0; i < 16; i++) { await k('Tab'); await L.esperar(30); vistos.push(await foco(w)); }
      const fora = await w.evaluate(() => !document.activeElement.closest('.modal'));
      if (fora) R.bug('Tab no modal de edição saiu do modal: ' + vistos.join(' → '));
      else R.ok('Tab no modal de edição fica no modal (' + new Set(vistos).size + ' paradas)');
      for (let i = 0; i < 16; i++) { await k('Shift+Tab'); await L.esperar(30); }
      if (await w.evaluate(() => !document.activeElement.closest('.modal'))) R.bug('Shift+Tab saiu do modal');
      else R.ok('Shift+Tab no modal de edição fica no modal');
      await k('Escape'); await L.esperar(250);
    }
    await k('Escape'); await L.esperar(250);

    // ---------- Linha que some da lista depois da ação (teclado): baixa no Estoque, excluir na Home ----------
    await w.evaluate(() => window.UI.app.irPara('estoque'));
    await w.waitForSelector('.tab-estoque .tabela-linha');
    await L.esperar(300);
    await w.focus('.tab-estoque .tabela-linha >> nth=2');
    await k('Enter'); await w.waitForSelector('.modal .detalhe');
    await w.focus('.modal button:has-text("Dar baixa")'); await k('Enter');
    await w.waitForSelector('.toast:has-text("Baixa registrada")');
    await L.esperar(600);
    f = await foco(w);
    if (f === 'body') R.bug('baixa pelo Estoque (teclado): a linha sai da lista e o foco se perde (body)'); else R.ok('baixa pelo Estoque (teclado): foco em ' + f);
    await w.evaluate(() => window.UI.app.irPara('home'));
    await w.waitForSelector('.mov-linha'); await L.esperar(300);
    await w.focus('.mov-linha >> nth=1');
    await k('Enter'); await w.waitForSelector('.modal .detalhe');
    await w.focus('.modal button:has-text("Excluir")'); await k('Enter');
    await w.waitForSelector('.modal-perigo'); await k('Enter');
    await w.waitForSelector('.toast:has-text("Produto excluído")');
    await L.esperar(600);
    f = await foco(w);
    if (f === 'body') R.bug('excluir pela Home (teclado): foco se perde (body)'); else R.ok('excluir pela Home (teclado): foco em ' + f);
    await w.evaluate(() => window.UI.app.irPara('pesquisa'));
    await w.waitForSelector('.tab-pesquisa .tabela-linha'); await L.esperar(300);
    await w.focus('.tab-pesquisa .tabela-linha >> nth=0');
    await k('Enter'); await w.waitForSelector('.modal .detalhe');
    await w.focus('.modal button:has-text("Excluir")'); await k('Enter');
    await w.waitForSelector('.modal-perigo'); await k('Enter');
    await w.waitForSelector('.toast:has-text("Produto excluído")');
    await L.esperar(800);
    f = await foco(w);
    if (f === 'body') R.bug('excluir pela Pesquisa (teclado): foco se perde (body)'); else R.ok('excluir pela Pesquisa (teclado): foco em ' + f);

    // ---------- Configurações → Perfis: excluir só com o teclado ----------
    await w.evaluate(() => window.UI.app.irPara('configuracoes'));
    await w.click('button:has-text("Perfis")');
    await w.waitForSelector('.perfil-linha');
    const bExc = await w.$('.perfil-linha:has-text("Ana") button:has-text("Excluir")');
    await bExc.focus(); await k('Enter');
    await w.waitForSelector('.modal button:has-text("Excluir perfil")');
    await k('Enter'); // botão OK já focado
    await w.waitForFunction(() => !document.querySelector('.perfil-linha strong') || ![...document.querySelectorAll('.perfil-linha strong')].some((x) => x.textContent === 'Ana'), null, { timeout: 8000 });
    await L.esperar(300);
    f = await foco(w);
    if (f === 'body') R.bug('excluir perfil (teclado): foco perdido (body)'); else R.ok('excluir perfil (teclado): foco em ' + f);

    // ---------- Computadores: remover só com o teclado ----------
    // outro computador pela API (registrado na conta)
    const outro = await L.entrarApi(amb, U, SENHA, 'PC da sala');
    if (outro.status >= 300) R.bug('entrar outro PC pela API: ' + JSON.stringify(outro.corpo));
    await w.click('button:has-text("Computadores")');
    await w.waitForSelector('.aparelho button:has-text("Remover")');
    R.info('computadores: ' + (await w.textContent('.aparelhos')).replace(/\s+/g, ' ').slice(0, 200));
    await w.focus('.aparelho button:has-text("Remover")');
    await k('Enter');
    await w.waitForSelector('.modal button:has-text("Remover")');
    await k('Enter');
    await w.waitForSelector('.toast:has-text("Computador removido")', { timeout: 8000 });
    await L.esperar(500);
    f = await foco(w);
    if (f === 'body') R.bug('remover computador (teclado): foco perdido (body)'); else R.ok('remover computador (teclado): foco em ' + f);
    const restantes = await w.$$eval('.aparelho button', (l) => l.length);
    R.info('botões restantes na lista de computadores: ' + restantes);

    if (W.erros.length) W.erros.forEach((e) => R.bug(e)); else R.ok('sem erros no console');
  } catch (e) {
    R.bug('falhou: ' + (e.stack || e.message));
  } finally {
    for (const l of amb.log) R.bug(l);
    await L.encerrarTudo(amb);
    console.log('\n' + R.linhas.filter((x) => x.startsWith('BUG')).length + ' BUG(s)');
  }
})();
