'use strict';
// QA6 — app REAL numa janela pequena (1024x640): conta NOVA sem cortes (estados vazios de Home, Pesquisa e
// Estoque), nomes longos (cliente 120, referência 60) nas listas, no detalhe, na edição e nos toasts, valores
// R$ 0,00 e enormes (9.999.999 peças × R$ 1.000.000,00), e varredura dos textos visíveis de cada tela
// (plural "1 cortes"/"2 corte", "NaN", "undefined", "null", datas fora de dd/mm/aaaa).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa6-textos.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa6t' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const CLI = 'Confecções ' + 'Á'.repeat(5) + ' Indústria e Comércio de Roupas Femininas e Masculinas Ltda ' + 'X'.repeat(120);
const CLI120 = CLI.slice(0, 120);
const REF60 = ('REF-MUITO-LONGA-' + 'Ç9'.repeat(40)).slice(0, 60);

// Problemas de texto e de layout da tela inteira (raiz + modais + toasts).
async function varrer(w, onde) {
  return w.evaluate((onde) => {
    const out = [];
    const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
    const txt = document.body.innerText;
    const regras = [
      [/\b1 (cortes|peças|clientes|resultados|dias|perfis|computadores|ignorados)\b/, 'plural com 1'],
      [/(^|[^\d.,])(0|[2-9]|\d{2,}) (corte|peça|cliente|resultado|perfil|computador|ignorado)(?![a-zçõ])/m, 'singular com 0/2+'],
      [/NaN|undefined|\bnull\b|\[object/, 'valor quebrado'],
      [/\b\d{4}-\d{2}-\d{2}\b/, 'data ISO na tela'],
      [/\b\d{1,2}\/\d{1,2}\/\d{2}\b(?!\d)/, 'data com ano de 2 dígitos'],
      [/R\$\s*-/, 'valor negativo'],
    ];
    for (const [re, nome] of regras) { const m = re.exec(txt); if (m) out.push(`${onde}: ${nome}: "${txt.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, ' ')}"`); }
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[hidden]')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const corta = el.parentElement && el.children.length === 0 && (el.textContent || '').trim() ? el.closest('.cartao, .modal, .stat') : null;
      if (corta && cs.textOverflow !== 'ellipsis' && r.right > corta.getBoundingClientRect().right + 1) out.push(`${onde}: texto passa da borda do cartão: ${el.tagName}.${el.className} "${(el.textContent || '').trim().slice(0, 30)}"`);
      if (r.right > W + 1 && !el.closest('.fora-da-tela')) out.push(`${onde}: fora da janela (${Math.round(r.right)}>${W}): ${el.tagName}.${el.className} "${(el.textContent || '').trim().slice(0, 30)}"`);
      // texto cortado sem reticências
      if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(cs.overflowX + cs.overflow) && cs.textOverflow !== 'ellipsis' && el.tagName !== 'TEXTAREA' && el.tagName !== 'INPUT') out.push(`${onde}: texto cortado sem "...": ${el.tagName}.${el.className} "${(el.textContent || '').trim().slice(0, 30)}"`);
      // modal maior que a janela sem rolagem
      if (el.classList.contains('modal') && (r.bottom > H + 1 || r.top < -1)) out.push(`${onde}: modal sai da janela (${Math.round(r.top)}..${Math.round(r.bottom)} de ${H})`);
    }
    for (const el of document.querySelectorAll('.rolagem, .modal-corpo, html')) if (el.scrollWidth > el.clientWidth + 1) out.push(`${onde}: rolagem horizontal em ${el.className || el.tagName} (${el.scrollWidth}>${el.clientWidth})`);
    return [...new Set(out)].slice(0, 12);
  }, onde);
}
async function conferir(W, amb, onde) {
  const p = await varrer(W.w, onde);
  await L.foto(amb, W, (p.length ? 'bug-' : '') + onde.replace(/\W+/g, '-'));
  if (p.length) p.forEach((x) => R.bug(x)); else R.ok(`${onde}: textos e layout ok`);
}

(async () => {
  const amb = L.criarAmbiente('qa6-textos');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const W = await L.abrir(amb, 'W', { largura: 1024, altura: 640 });
    const w = W.w;
    const vp = await w.evaluate(() => [innerWidth, innerHeight]);
    R.info('janela: ' + vp.join('x'));
    await conferir(W, amb, 'boas-vindas');
    await L.registrarUI(W, 'Conta QA6 ' + 'N'.repeat(60), U, SENHA);
    await L.esperarFase(W, 'pagamento');
    await w.waitForSelector('button:has-text("Simular pagamento (teste)")');
    await conferir(W, amb, 'pagamento-nova-conta');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(W, 'perfis');
    await w.waitForSelector('form.primeiro-perfil');
    await conferir(W, amb, 'primeiro-perfil');
    await L.escolherPerfil(W, 'Maria Aparecida dos Santos Oliveira Sou');

    // ---------- Conta nova: estados vazios ----------
    await w.waitForSelector('.mov-lista .vazio');
    R.info('Home vazia: ' + (await w.textContent('.mov-lista')).replace(/\s+/g, ' '));
    R.info('Home total: ' + (await w.textContent('.reg-total')).replace(/\s+/g, ' '));
    await conferir(W, amb, 'home-vazia');
    await w.click('.aba[data-aba=pesquisa]');
    await w.waitForSelector('.tab-pesquisa .vazio');
    R.info('Pesquisa vazia: ' + (await w.textContent('.tab-pesquisa .tabela-corpo')).replace(/\s+/g, ' ') + ' | info="' + await w.textContent('.res-info') + '"');
    await conferir(W, amb, 'pesquisa-vazia');
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.tab-estoque .vazio');
    R.info('Estoque vazio: cards=' + (await w.textContent('.stats')).replace(/\s+/g, ' ') + ' | ' + (await w.textContent('.porcli')).replace(/\s+/g, ' ') + ' | ' + (await w.textContent('.tabela-cartao .cartao-topo')).replace(/\s+/g, ' '));
    await conferir(W, amb, 'estoque-vazio');

    // ---------- Registro pela Home com nomes longos e valor enorme ----------
    await w.click('.aba[data-aba=home]');
    await w.waitForSelector('form.reg-form');
    await L.esperar(150); // a Home põe o foco no Cliente 50 ms depois de abrir
    await w.fill('.reg-form [name=cliente]', CLI);
    const cliLen = (await w.inputValue('.reg-form [name=cliente]')).length;
    if (cliLen !== 120) R.bug('campo cliente aceitou ' + cliLen + ' caracteres'); else R.ok('campo cliente limita em 120');
    await w.fill('.reg-form [name=referencia]', REF60 + 'ZZZ');
    await w.fill('.reg-form [name=total_pecas]', '9999999');
    await w.fill('.reg-form [name=valor_peca]', '1.000.000,00');
    await L.esperar(200);
    R.info('campos antes: ' + await w.evaluate(() => [...document.querySelectorAll('.reg-form input')].map((i) => i.name + '=' + i.value.slice(0, 20)).join(' | ')));
    R.info('total enorme: "' + (await w.textContent('.reg-total-valor')) + '" / ' + await w.textContent('.reg-total-det'));
    await conferir(W, amb, 'home-total-enorme');
    // valor por peça acima do máximo da nuvem (R$ 1.000.000,00)
    await w.fill('.reg-form [name=valor_peca]', '99999999,99');
    await w.click('.reg-form button[type=submit]');
    await w.waitForSelector('.reg-form .msg-erro:not([hidden])', { timeout: 5000 });
    const msgMax = await w.textContent('.reg-form .msg-erro');
    if (/^Campo "/.test(msgMax) || !/1\.000\.000/.test(msgMax)) R.bug('valor por peça acima do máximo: mensagem "' + msgMax + '"'); else R.ok('valor por peça acima do máximo: ' + msgMax);
    if (/referência/.test(msgMax)) R.info("campos: " + await w.evaluate(() => [...document.querySelectorAll(".reg-form input")].map((i) => i.name + "=" + i.value.slice(0, 20)).join(" | ")));
    await w.fill('.reg-form [name=valor_peca]', '1.000.000,00');
    await w.click('.reg-form button[type=submit]');
    await w.waitForSelector('.toast:has-text("Entrada registrada")', { timeout: 8000 });
    await conferir(W, amb, 'home-toast-longo');
    // valor zero
    // Datas relativas ao dia do app (data fixa deixa de valer com a regra dos 12 meses; o dia em UTC pode ser amanhã aqui).
    const hojeX = await w.evaluate(() => window.UI.hoje());
    await w.evaluate((d) => window.cc.cortes.criar({ cliente: 'Cliente Grátis', referencia: 'ZERO-1', total_pecas: 1, valor_peca_centavos: 0, data_entrada: d }), hojeX);
    await w.evaluate((d) => window.cc.cortes.criar({ cliente: 'Cliente Grátis', referencia: 'ZERO-2', total_pecas: 2, valor_peca_centavos: 1, data_entrada: d }), L.diaAntes(hojeX, 300));
    await w.click('.aba[data-aba=pesquisa]'); await w.click('.aba[data-aba=home]');
    await w.waitForSelector('.mov-linha');
    await conferir(W, amb, 'home-lista-longa');
    const val = await w.$$eval('.mov-linha .mov-valor', (l) => l.map((e) => e.textContent));
    R.info('valores na Home: ' + val.join(' | '));

    // detalhe e edição do corte longo
    await w.click('.mov-linha:has-text("REF-MUITO")');
    await w.waitForSelector('.modal .detalhe');
    await conferir(W, amb, 'detalhe-longo');
    if (await w.$('.modal .detalhe-alterado')) R.bug('corte recém-lançado (nunca alterado) mostra "Última alteração"'); else R.ok('corte recém-lançado: sem "Última alteração" (quem lançou já aparece)');
    await w.click('.modal button:has-text("Editar")');
    await w.waitForSelector('.modal form.form-corte-editar');
    await conferir(W, amb, 'editar-longo');
    await w.keyboard.press('Escape'); await L.esperar(300);
    // baixa e detalhe de saído
    await w.click('.mov-linha:has-text("ZERO-2")');
    await w.waitForSelector('.modal .detalhe');
    await w.click('.modal button:has-text("Dar baixa")');
    await w.waitForSelector('.toast:has-text("Baixa registrada")');
    await w.click('.mov-linha:has-text("ZERO-2") >> nth=0');
    await w.waitForSelector('.modal .detalhe');
    R.info('detalhe saído: ' + (await w.textContent('.modal .detalhe-status')).replace(/\s+/g, ' '));
    await conferir(W, amb, 'detalhe-saiu');
    await w.keyboard.press('Escape'); await L.esperar(300);

    // Pesquisa e Estoque com os longos
    await w.click('.aba[data-aba=pesquisa]');
    await w.waitForSelector('.tab-pesquisa .tabela-linha');
    R.info('Pesquisa info: ' + await w.textContent('.res-info'));
    await conferir(W, amb, 'pesquisa-longa');
    await w.fill('[name=cliente]', 'grátis');
    await L.esperar(600);
    R.info('Pesquisa filtrada: ' + await w.textContent('.res-info'));
    await w.click('.seg-btn[data-v=saiu]'); await L.esperar(400);
    R.info('Pesquisa saíram: ' + await w.textContent('.res-info'));
    await conferir(W, amb, 'pesquisa-filtro');
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.tab-estoque .tabela-linha');
    R.info('Estoque cards: ' + (await w.textContent('.stats')).replace(/\s+/g, ' '));
    await conferir(W, amb, 'estoque-longo');
    await w.click('.porcli-linha >> nth=0');
    await L.esperar(500);
    R.info('Estoque filtro: ' + (await w.textContent('.tabela-cartao .cartao-topo')).replace(/\s+/g, ' ').slice(0, 260));
    await conferir(W, amb, 'estoque-filtro');
    await w.click('.porcli-linha:has-text("Confecções")');
    await L.esperar(500);
    await w.evaluate(() => { document.querySelectorAll('.toast').forEach((t) => t.remove()); document.querySelector('.tabela-cartao').scrollIntoView(); });
    const chip = await w.evaluate(() => { const x = document.querySelector('.filtro-x'), t = document.querySelector('.filtro-txt'), s = t.querySelector('span'); return { x: Math.round(x.getBoundingClientRect().height), t: Math.round(s.getBoundingClientRect().height), txt: t.textContent }; });
    if (chip.x > 34 || chip.t > 24) R.bug(`Estoque: filtro do cliente quebra em várias linhas (Ver todos ${chip.x}px, texto ${chip.t}px, "${chip.txt}")`); else R.ok('Estoque: filtro do cliente em uma linha: ' + chip.txt);
    await conferir(W, amb, 'estoque-filtro-longo');

    // Configurações (todas as seções)
    for (const s of ['conta', 'perfis', 'backup', 'computadores', 'assinatura']) {
      await w.click('.aba-config'); await w.click(`.config-item[data-secao=${s}]`);
      await L.esperar(700);
      await conferir(W, amb, 'config-' + s);
    }
    // menu do perfil
    await w.click('.barra-perfil'); await L.esperar(200);
    await conferir(W, amb, 'menu-perfil');
    await w.keyboard.press('Escape');

    // excluir: mensagem de confirmação com o nome longo
    await w.click('.aba[data-aba=home]');
    await w.click('.mov-linha:has-text("REF-MUITO")');
    await w.waitForSelector('.modal .detalhe');
    await w.click('.modal button:has-text("Excluir")');
    await w.waitForSelector('.modal-perigo');
    await conferir(W, amb, 'confirmar-excluir-longo');
    await w.keyboard.press('Escape'); await L.esperar(200); await w.keyboard.press('Escape');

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
