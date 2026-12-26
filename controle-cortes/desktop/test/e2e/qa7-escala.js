'use strict';
// QA7 — app REAL com escala de texto do Windows em 125% (--force-device-scale-factor=1.25) na janela mínima
// (1024x640), numa área ainda menor (notebook 1366x768 a 125% = 1093x~580 úteis: a janela pode ficar menor que o
// mínimo quando maximizada) e janela redimensionada COM modais abertos (detalhe, edição, confirmar, senha, perfil).
// Em cada parada: nada fora da janela, sem rolagem lateral, modal inteiro dentro da janela (rolando por dentro),
// botões do rodapé do modal visíveis.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa7-escala.js
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { _electron } = require('playwright');
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa7e' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const CLI = 'Confecções Indústria e Comércio de Roupas Femininas e Masculinas Ltda ' + 'X'.repeat(60); // 120+ (cortado abaixo)

async function abrirEscala(amb, nome, escala) {
  const ud = path.join(amb.dir, 'ud-' + nome); const home = path.join(amb.dir, 'home-' + nome);
  fs.mkdirSync(home, { recursive: true });
  const app = await _electron.launch({
    executablePath: path.join(L.DESKTOP, 'node_modules/electron/dist/electron'),
    args: [L.DESKTOP, '--no-sandbox', '--user-data-dir=' + ud, '--force-device-scale-factor=' + escala],
    env: { ...process.env, CC_NUVEM_URL: amb.url, CC_LICENCA_PUBLICA: path.join(amb.dataDir, 'licenca-publica.pem'), HOME: home },
  });
  const w = await app.firstWindow();
  const pc = { nome, app, w, ud, erros: [], pid: app.process().pid, amb }; // amb: o entrarUI autoriza o computador novo pelo e-mail
  w.on('pageerror', (e) => pc.erros.push(`[${nome}] pageerror: ${e.message}`));
  w.on('console', (m) => { if (m.type() === 'error') pc.erros.push(`[${nome}] console.error: ${m.text().slice(0, 300)}`); });
  await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial', null, { timeout: 20000 });
  amb.apps.push(pc);
  return pc;
}
async function tamanho(pc, l, a, { forcar = false } = {}) {
  await pc.app.evaluate(({ BrowserWindow }, [l, a, forcar]) => { const j = BrowserWindow.getAllWindows()[0]; if (forcar) j.setMinimumSize(600, 400); j.setContentSize(l, a); }, [l, a, forcar]);
  await L.esperar(250);
  return pc.w.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
}

async function varrer(w, onde) {
  return w.evaluate((onde) => {
    const out = [];
    const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[hidden]') || el.closest('.fora-da-tela')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right > W + 1 && !el.closest('.rolagem-x')) {
        // dentro de algo que rola na horizontal (tabela larga) não conta
        let rola = false; for (let p = el.parentElement; p; p = p.parentElement) { const c = getComputedStyle(p); if (/auto|scroll/.test(c.overflowX) && p.scrollWidth > p.clientWidth) { rola = true; break; } if (/hidden|clip/.test(c.overflowX) && p.getBoundingClientRect().right <= W + 1) { rola = true; break; } }
        if (!rola) out.push(`${onde}: fora da janela (${Math.round(r.right)}>${W}): ${el.tagName}.${String(el.className).split(' ')[0]} "${(el.textContent || '').trim().slice(0, 30)}"`);
      }
      if (el.classList.contains('modal') && (r.bottom > H + 1 || r.top < -1 || r.right > W + 1 || r.left < -1)) out.push(`${onde}: modal sai da janela (${Math.round(r.left)},${Math.round(r.top)}..${Math.round(r.right)},${Math.round(r.bottom)} de ${W}x${H})`);
    }
    for (const b of document.querySelectorAll('.modal-rodape button')) { const r = b.getBoundingClientRect(); if (r.bottom > H + 1 || r.top < 0) out.push(`${onde}: botão do modal fora da janela: "${b.textContent.trim()}"`); }
    for (const el of document.querySelectorAll('.modal-corpo, html, body')) if (el.scrollWidth > el.clientWidth + 1) out.push(`${onde}: rolagem horizontal em ${el.className || el.tagName} (${el.scrollWidth}>${el.clientWidth})`);
    return [...new Set(out)].slice(0, 10);
  }, onde);
}
async function conferir(pc, amb, onde) {
  const p = await varrer(pc.w, onde);
  await L.foto(amb, pc, (p.length ? 'bug-' : '') + onde.replace(/\W+/g, '-'));
  if (p.length) p.forEach((x) => R.bug(x)); else R.ok(`${onde}: layout ok`);
}

(async () => {
  const amb = L.criarAmbiente('qa7-escala');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Lavanderia ' + 'Boa Esperança '.repeat(4).trim(), usuario: U, senha: SENHA, device_id: crypto.randomUUID(), device_nome: 'PC' });
    if (reg.status >= 300) throw new Error('registrar: ' + JSON.stringify(reg.corpo));
    await L.admin(amb, 'mais_um_mes', U);
    const P = await abrirEscala(amb, 'P', 1.25);
    const w = P.w;
    R.info('janela 1024x640 a 125%: ' + (await tamanho(P, 1024, 640)).join(' / '));
    await conferir(P, amb, 'inicial-125');
    await L.entrarUI(P, U, SENHA);
    await L.esperar(300);
    await L.escolherPerfil(P, 'Maria Aparecida dos Santos');
    const hojeE = await w.evaluate(() => window.UI.hoje());
    await w.evaluate(async ([cli, dias]) => {
      for (let i = 0; i < 12; i++) await window.cc.cortes.criar({ cliente: i % 2 ? cli.slice(0, 120) : 'Loja B', referencia: 'REF-' + 'Ç'.repeat(20) + i, total_pecas: 1000 + i, valor_peca_centavos: 99999999, data_entrada: dias[i % 9], observacao: 'obs '.repeat(100) });
    }, [CLI, [0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => L.diaAntes(hojeE, 24 - k))]);
    for (const aba of ['home', 'pesquisa', 'estoque', 'configuracoes']) {
      await w.evaluate((a) => window.UI.app.irPara(a), aba); await L.esperar(700);
      await conferir(P, amb, aba + '-125');
    }

    // ---------- Área menor que o mínimo (maximizada num notebook 1366x768 a 125%) ----------
    R.info('área 1093x574: ' + (await tamanho(P, 1093, 574, { forcar: true })).join(' / '));
    for (const aba of ['home', 'pesquisa', 'estoque']) {
      await w.evaluate((a) => window.UI.app.irPara(a), aba); await L.esperar(700);
      await conferir(P, amb, aba + '-1093x574');
    }

    // ---------- Modais abertos e janela redimensionada ----------
    await tamanho(P, 1280, 800);
    await w.evaluate(() => window.UI.app.irPara('home')); await L.esperar(600);
    await w.click('.mov-linha >> nth=1');
    await w.waitForSelector('.modal .detalhe');
    await conferir(P, amb, 'detalhe-1280');
    for (const [l, a] of [[1024, 640], [1093, 574], [1024, 540]]) { await tamanho(P, l, a, { forcar: true }); await conferir(P, amb, `detalhe-redim-${l}x${a}`); }
    await tamanho(P, 1280, 800);
    await w.click('.modal button:has-text("Editar")');
    await w.waitForSelector('.modal form.form-corte-editar');
    for (const [l, a] of [[1024, 640], [1093, 574], [1024, 540]]) { await tamanho(P, l, a, { forcar: true }); await conferir(P, amb, `editar-redim-${l}x${a}`); }
    // campo de baixo do modal de edição alcançável (rola por dentro) e o rodapé visível
    const alcanca = await w.evaluate(() => { const c = document.querySelector('.modal [name=observacao]') || [...document.querySelectorAll('.modal textarea, .modal input')].pop(); c.scrollIntoView({ block: 'nearest' }); const r = c.getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0; });
    R[alcanca ? 'ok' : 'bug']('edição a 1024x540: último campo ' + (alcanca ? 'alcançável' : 'fora da janela'));
    await w.keyboard.press('Escape'); await L.esperar(300);
    await w.keyboard.press('Escape'); await L.esperar(300);
    // confirmar excluir com referência enorme e janela encolhendo
    await tamanho(P, 1280, 800);
    await w.click('.mov-linha >> nth=1'); await w.waitForSelector('.modal .detalhe');
    await w.click('.modal button:has-text("Excluir")'); await w.waitForSelector('.modal-perigo');
    await tamanho(P, 1024, 540, { forcar: true });
    await conferir(P, amb, 'confirmar-1024x540');
    await w.keyboard.press('Escape'); await L.esperar(200); await w.keyboard.press('Escape'); await L.esperar(300);
    // Configurações → Conta → trocar senha (modal com 3 campos)
    await tamanho(P, 1024, 640);
    await w.evaluate(() => window.UI.app.irPara('configuracoes')); await L.esperar(500);
    await w.click('.config-item[data-secao=perfis]'); await w.waitForSelector('button:has-text("Criar perfil")');
    await w.click('button:has-text("Criar perfil")'); await w.waitForSelector('.modal [name=nome]');
    await tamanho(P, 1024, 540, { forcar: true });
    await conferir(P, amb, 'criar-perfil-1024x540');
    await w.keyboard.press('Escape'); await L.esperar(300);
    // Pagamento (tela cheia) a 1024x540 e 1024x640
    await w.evaluate(() => window.UI.app.mostrarPagamento({ podeVoltar: true })); await L.esperar(1200);
    await conferir(P, amb, 'pagamento-1024x540');
    await tamanho(P, 1024, 640); await conferir(P, amb, 'pagamento-1024x640-125');
    await w.evaluate(() => window.UI.app.mostrarApp()); await L.esperar(500);
    // Escolher perfil com 3 perfis a 1024x640/125%
    await w.evaluate(() => window.UI.app.trocarPerfil());
    await L.escolherPerfil(P, 'José Carlos Pereira da Silva Junior');
    await w.evaluate(() => window.UI.app.trocarPerfil());
    await L.escolherPerfil(P, 'Kátia Regina Albuquerque Monteiro');
    await w.evaluate(() => window.UI.app.trocarPerfil()); await L.esperar(600);
    await conferir(P, amb, 'perfis-3-125');
    await tamanho(P, 1024, 540, { forcar: true }); await conferir(P, amb, 'perfis-3-1024x540');

    if (P.erros.length) P.erros.forEach((e) => R.bug(e)); else R.ok('sem erros no console');
  } catch (e) {
    R.bug('falhou: ' + (e.stack || e.message));
    for (const p of amb.apps) await L.foto(amb, p, 'excecao-' + p.nome);
  } finally {
    for (const l of amb.log) R.bug(l);
    await L.encerrarTudo(amb);
    console.log('\n' + R.linhas.filter((x) => x.startsWith('BUG')).length + ' BUG(s)');
  }
})();
