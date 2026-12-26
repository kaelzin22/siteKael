'use strict';
// QA6 — aba Clientes do super admin numa nuvem NOVA (sem nenhuma conta de cliente: estado vazio), depois com
// uma conta de nome longo (80), 3 perfis de 40 e observação de 300 caracteres, em 1024x640: textos (plural,
// datas), layout, modais de ação e uso só pelo teclado (Tab até "+1 mês", Enter, senha, Enter).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa6-admin.js
const crypto = require('node:crypto');
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'qa6a' + suf;
const SENHA = 'senha123', ADM = 'mickael2254';
const NOME80 = ('Lavanderia e Confecções Boa Esperança do Vale do Itajaí Indústria e Comércio ' + 'Z'.repeat(80)).slice(0, 80);
const PERFIS = ['Maria Aparecida dos Santos Oliveira Sou', 'José Carlos da Silva Pereira Rodrigues F', 'Ana Beatriz Fernandes Gonçalves Almeida']; // 39-40

async function varrer(w, onde) {
  return w.evaluate((onde) => {
    const out = [];
    const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
    const txt = document.body.innerText;
    for (const [re, nome] of [
      [/\b1 (cortes|perfis|computadores|PCs|dias)\b/, 'plural com 1'],
      [/(^|[^\d.,])(0|[2-9]|\d{2,}) (corte|perfil|computador|dia)(?![a-zçõs])/m, 'singular com 0/2+'],
      [/NaN|undefined|\bnull\b|\[object/, 'valor quebrado'],
      [/\b\d{4}-\d{2}-\d{2}\b/, 'data ISO na tela'],
    ]) { const m = re.exec(txt); if (m) out.push(`${onde}: ${nome}: "${txt.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, ' ')}"`); }
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[hidden]')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right > W + 1 && !el.closest('.fora-da-tela')) out.push(`${onde}: fora da janela: ${el.tagName}.${el.className} "${(el.textContent || '').trim().slice(0, 30)}"`);
      if (el.classList.contains('modal') && (r.bottom > H + 1 || r.top < -1)) out.push(`${onde}: modal sai da janela`);
    }
    for (const el of document.querySelectorAll('.rolagem, .modal-corpo, html, .tabela-linha, .conta-cel')) if (el.scrollWidth > el.clientWidth + 1) out.push(`${onde}: transborda na horizontal: ${el.className || el.tagName} (${el.scrollWidth}>${el.clientWidth})`);
    return [...new Set(out)].slice(0, 12);
  }, onde);
}
async function conferir(M, amb, onde) {
  const p = await varrer(M.w, onde);
  await L.foto(amb, M, (p.length ? 'bug-' : '') + onde.replace(/\W+/g, '-'));
  if (p.length) p.forEach((x) => R.bug(x)); else R.ok(`${onde}: textos e layout ok`);
}

(async () => {
  const amb = L.criarAmbiente('qa6-admin');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const M = await L.abrir(amb, 'M', { largura: 1024, altura: 640 });
    const w = M.w;
    await L.entrarUI(M, ADM, ADM);
    await L.escolherPerfil(M, 'Admin');
    await w.click('.aba[data-aba=clientes]');
    await w.waitForSelector('.tab-clientes .vazio, .tab-clientes .tabela-linha');
    R.info('Clientes numa nuvem nova: ' + (await w.textContent('.tab-clientes .tabela-corpo')).replace(/\s+/g, ' ').slice(0, 200) + ' | cards: ' + (await w.textContent('.stats')).replace(/\s+/g, ' '));
    await conferir(M, amb, 'clientes-vazio');
    await w.fill('.busca-admin input', 'nada');
    R.info('busca sem resultado: ' + (await w.textContent('.tab-clientes .tabela-corpo')).replace(/\s+/g, ' '));
    await w.fill('.busca-admin input', '');

    // conta de cliente com nomes longos (pela API), 1 corte, 3 perfis, observação longa
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: NOME80, usuario: U, senha: SENHA, device_id: crypto.randomUUID(), device_nome: 'PC da recepção com um nome de computador bem comprido' });
    if (reg.status >= 300) throw new Error('registrar: ' + JSON.stringify(reg.corpo));
    await L.admin(amb, 'mais_um_mes', U);
    const C = await L.abrir(amb, 'C', { largura: 1024, altura: 640 });
    await L.entrarUI(C, U, SENHA);
    for (const p of PERFIS) await L.escolherPerfil(C, p).then(() => C.w.evaluate(() => window.UI.app.trocarPerfil()));
    await L.escolherPerfil(C, PERFIS[0]);
    const hojeC = await C.w.evaluate(() => window.UI.hoje());
    await C.w.evaluate((d) => window.cc.cortes.criar({ cliente: 'X', referencia: 'Y', total_pecas: 1, valor_peca_centavos: 100, data_entrada: d }), L.diaAntes(hojeC, 24));
    await C.w.evaluate(() => window.cc.sync.agora());
    await L.admin(amb, 'observacao', U, { observacao: 'Combinou pagar sempre no dia 10; ligar antes. '.repeat(7).slice(0, 300) });

    await w.click('button:has-text("Atualizar")');
    await w.waitForSelector(`.tab-clientes .tabela-linha:has-text("@${U}")`);
    const linha = `.tab-clientes .tabela-linha:has-text("@${U}")`;
    R.info('linha: ' + (await w.textContent(linha)).replace(/\s+/g, ' '));
    await conferir(M, amb, 'clientes-longo');

    // ---------- Teclado: Tab da busca até "+1 mês" da conta, Enter, senha, Enter ----------
    await w.focus('.busca-admin input');
    let chegou = false;
    for (let i = 0; i < 12 && !chegou; i++) {
      await w.keyboard.press('Tab');
      chegou = await w.evaluate(() => (document.activeElement.textContent || '').includes('+1 mês'));
    }
    if (!chegou) R.bug('Tab não chega ao "+1 mês"');
    else {
      await w.keyboard.press('Enter');
      await w.waitForSelector('.modal [name=senha_admin]');
      await conferir(M, amb, 'modal-mais-um-mes');
      await L.esperar(100);
      await w.keyboard.type(ADM);
      await w.keyboard.press('Enter');
      await w.waitForSelector('.toast:has-text("acesso até")', { timeout: 8000 }).then(async () => R.ok('teclado: +1 mês → ' + await w.textContent('.toast:has-text("acesso até")')), () => R.bug('teclado: +1 mês não confirmou'));
      await L.esperar(400);
      const foco = await w.evaluate(() => (document.activeElement.textContent || document.activeElement.tagName).trim());
      if (/\+1 mês/.test(foco)) R.ok('foco voltou ao "+1 mês"'); else R.bug('foco depois do +1 mês: ' + foco);
    }
    // vencimento e observação pelo lápis
    await w.click(`${linha} .btn-icone`);
    await w.waitForSelector('.modal .opcao');
    await conferir(M, amb, 'modal-mais-acoes');
    // Tab: X (Fechar) → Definir vencimento → Observação interna
    for (let i = 0; i < 3; i++) await w.keyboard.press('Tab');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal textarea[name=observacao]').then(() => R.ok('teclado: Observação interna abre'), () => R.bug('teclado: Tab+Tab+Enter não abriu a observação'));
    await conferir(M, amb, 'modal-observacao');
    await w.keyboard.press('Escape'); await L.esperar(300);
    // bloquear com o nome longo
    await w.click(`${linha} button:has-text("Bloquear")`);
    await w.waitForSelector('.modal-perigo');
    await conferir(M, amb, 'modal-bloquear');
    await w.keyboard.press('Escape'); await L.esperar(300);
    // filtros
    for (const f of ['ativa', 'vencida', 'pendente', 'bloqueada']) {
      await w.click(`.seg-btn[data-v=${f}]`);
      await L.esperar(150);
      R.info(`filtro ${f}: ` + (await w.textContent('.tab-clientes .tabela-corpo')).replace(/\s+/g, ' ').slice(0, 90));
    }
    await w.click('.seg-btn[data-v=todos]');
    // Configurações do admin: computadores e assinatura
    for (const s of ['computadores', 'assinatura', 'perfis']) {
      await w.click('.aba-config'); await w.click(`.config-item[data-secao=${s}]`); await L.esperar(600);
      R.info(`admin config ${s}: ` + (await w.textContent('.config-conteudo')).replace(/\s+/g, ' ').slice(0, 160));
      await conferir(M, amb, 'admin-config-' + s);
    }
    // cliente: Configurações → Computadores e Perfis com nomes longos
    for (const s of ['computadores', 'perfis', 'conta']) {
      await C.w.click('.aba-config'); await C.w.click(`.config-item[data-secao=${s}]`); await L.esperar(600);
      await conferir(C, amb, 'cliente-config-' + s);
    }
    await C.w.click('.barra-perfil'); await L.esperar(200);
    await conferir(C, amb, 'cliente-menu');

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
