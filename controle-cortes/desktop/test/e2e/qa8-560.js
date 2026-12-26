'use strict';
// QA8 — janela no novo mínimo (área útil 1024x560) e acessibilidade básica (app REAL):
// (1) 1ª vez no programa SÓ PELO TECLADO: boas-vindas → criar conta → pagamento (simular) → 1º perfil → Home;
// (2) cada tela e modal a 1024x560: nada fora da janela, botões do rodapé dos modais visíveis, todo controle
//     alcançável (está na janela ou dentro de algo que rola);
// (3) acessibilidade: campos com rótulo, botões com texto ou aria-label, modais com role=dialog/aria-modal e nome,
//     imagens com alt, ordem do Tab parecida com a ordem visual;
// (4) zoom (Ctrl+= / Ctrl+- / Ctrl+roda) e Ctrl+P: não mudam nem quebram a tela.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa8-560.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa8a' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const W0 = 1024, H0 = 560;

const foco = (w) => L.esperar(120).then(() => w.evaluate(() => { const a = document.activeElement; if (!a || a === document.body) return 'body'; const r = a.getBoundingClientRect(); return `${a.tagName.toLowerCase()}${a.name ? '[' + a.name + ']' : ''}.${String(a.className).split(' ')[0]} "${(a.textContent || a.value || a.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 28)}"${r.bottom > innerHeight + 1 || r.top < -1 ? ` (FORA DA JANELA: ${Math.round(r.top)}..${Math.round(r.bottom)} de ${innerHeight})` : ''}`; }));

// Layout: fora da janela, modal fora, botão do rodapé fora, rolagem lateral, controle inalcançável.
async function layout(w, onde) {
  return w.evaluate((onde) => {
    const out = [];
    const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
    const visivel = (el) => { const cs = getComputedStyle(el); return !(cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[hidden]')); };
    const rolavel = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const c = getComputedStyle(p); if (/auto|scroll/.test(c.overflowY) && p.scrollHeight > p.clientHeight + 1) return true; } const se = document.scrollingElement; return se.scrollHeight > se.clientHeight + 1 && getComputedStyle(document.body).overflowY !== 'hidden'; };
    for (const el of document.querySelectorAll('body *')) {
      if (!visivel(el)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right > W + 1) {
        let rola = false; for (let p = el.parentElement; p; p = p.parentElement) { const c = getComputedStyle(p); if (/auto|scroll/.test(c.overflowX) && p.scrollWidth > p.clientWidth) { rola = true; break; } if (/hidden|clip/.test(c.overflowX) && p.getBoundingClientRect().right <= W + 1) { rola = true; break; } }
        if (!rola) out.push(`${onde}: fora da janela (${Math.round(r.right)}>${W}): ${el.tagName}.${String(el.className).split(' ')[0]} "${(el.textContent || '').trim().slice(0, 30)}"`);
      }
      if (el.classList.contains('modal') && (r.bottom > H + 1 || r.top < -1)) out.push(`${onde}: modal sai da janela (${Math.round(r.top)}..${Math.round(r.bottom)} de ${H})`);
    }
    for (const b of document.querySelectorAll('.modal-rodape button')) { const r = b.getBoundingClientRect(); if (r.bottom > H + 1 || r.top < 0) out.push(`${onde}: botão do modal fora da janela: "${b.textContent.trim()}"`); }
    for (const el of document.querySelectorAll('.modal-corpo, html, body')) if (el.scrollWidth > el.clientWidth + 1) out.push(`${onde}: rolagem horizontal em ${el.className || el.tagName}`);
    // controles abaixo da janela sem nada que role até eles
    for (const el of document.querySelectorAll('button, input:not([type=hidden]), textarea, select, a[href]')) {
      if (!visivel(el) || el.getAttribute('aria-hidden') === 'true' || el.tabIndex < 0) continue;
      const r = el.getBoundingClientRect(); if (!r.width) continue;
      if ((r.top >= H || r.bottom > H + 1) && !rolavel(el)) out.push(`${onde}: inalcançável (abaixo da janela, nada rola): ${el.tagName} "${(el.textContent || el.name || '').trim().slice(0, 30)}"`);
    }
    return [...new Set(out)].slice(0, 10);
  }, onde);
}

// Acessibilidade básica.
async function acess(w, onde) {
  return w.evaluate((onde) => {
    const out = [];
    const visivel = (el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return !(cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[hidden]')) && r.width > 0; };
    const nomeDe = (el) => {
      const a = el.getAttribute('aria-label'); if (a && a.trim()) return a.trim();
      const lb = el.getAttribute('aria-labelledby'); if (lb) { const t = lb.split(/\s+/).map((id) => (document.getElementById(id) || {}).textContent || '').join(' ').trim(); if (t) return t; }
      if (el.labels && el.labels.length) { const t = [...el.labels].map((l) => l.textContent).join(' ').trim(); if (t) return t; }
      if (/^(BUTTON|A)$/.test(el.tagName)) { const t = (el.innerText || el.textContent || '').trim(); if (t) return t; }
      const t = el.getAttribute('title'); if (t && t.trim()) return t.trim();
      return '';
    };
    const desc = (el) => `${el.tagName.toLowerCase()}${el.name ? '[' + el.name + ']' : ''}.${String(el.className).split(' ')[0]}`;
    for (const el of document.querySelectorAll('input:not([type=hidden]), textarea, select')) {
      if (!visivel(el) || el.getAttribute('aria-hidden') === 'true') continue;
      if (!nomeDe(el)) out.push(`${onde}: campo sem rótulo: ${desc(el)} placeholder="${el.placeholder || ''}"`);
    }
    for (const el of document.querySelectorAll('button, a[href], [role=button], [role=menuitem], [role=switch]')) {
      if (!visivel(el) || el.getAttribute('aria-hidden') === 'true') continue;
      if (!nomeDe(el)) out.push(`${onde}: botão sem nome: ${desc(el)}`);
    }
    for (const m of document.querySelectorAll('.modal')) {
      if (m.getAttribute('role') !== 'dialog' || m.getAttribute('aria-modal') !== 'true') out.push(`${onde}: modal sem role=dialog/aria-modal`);
      if (!nomeDe(m)) out.push(`${onde}: modal sem nome acessível (aria-label/aria-labelledby): "${(m.querySelector('h2') || {}).textContent || ''}"`);
    }
    for (const img of document.querySelectorAll('img')) if (visivel(img) && !img.hasAttribute('alt')) out.push(`${onde}: imagem sem alt`);
    for (const s of document.querySelectorAll('svg')) if (visivel(s) && !s.closest('[aria-hidden=true]') && s.getAttribute('aria-hidden') !== 'true' && !s.getAttribute('role') && !s.closest('button, a, [aria-label]')) { out.push(`${onde}: ícone svg fora de botão sem aria-hidden (lido pelo leitor de tela)`); break; }
    // Ordem do Tab x ordem visual (dentro do modal de cima, se houver): saltos para TRÁS grandes
    const escopo = [...document.querySelectorAll('.modal')].pop() || document.body;
    const tab = [...escopo.querySelectorAll('button, input, textarea, select, a[href], [tabindex]')].filter((el) => el.tabIndex >= 0 && !el.disabled && visivel(el) && el.getAttribute('aria-hidden') !== 'true');
    const pos = tab.map((el) => { const r = el.getBoundingClientRect(); return { el, y: r.top + scrollY, x: r.left, b: r.bottom + scrollY }; });
    for (let i = 1; i < pos.length; i++) {
      const a = pos[i - 1], b = pos[i];
      // b vem depois no Tab, mas está claramente ACIMA de a (e não na mesma linha)
      if (b.b < a.y - 8 && !a.el.closest('.barra, header, aside, nav') && !b.el.closest('.barra, header, aside, nav')) out.push(`${onde}: ordem do Tab sobe na tela: ${desc(a.el)} "${(a.el.textContent || '').trim().slice(0, 20)}" → ${desc(b.el)} "${(b.el.textContent || '').trim().slice(0, 20)}"`);
    }
    return [...new Set(out)].slice(0, 12);
  }, onde);
}

const achados = new Map(); // a11y: agrupa o mesmo problema em várias telas
async function conferir(pc, amb, onde) {
  const p = await layout(pc.w, onde);
  await L.foto(amb, pc, (p.length ? 'bug-' : '') + onde.replace(/\W+/g, '-'));
  if (p.length) p.forEach((x) => R.bug(x)); else R.ok(`${onde}: layout ok`);
  for (const x of await acess(pc.w, onde)) { const k = x.replace(/^[^:]+: /, ''); if (!achados.has(k)) achados.set(k, []); achados.get(k).push(onde); }
}

(async () => {
  const amb = L.criarAmbiente('qa8-560');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const P = await L.abrir(amb, 'P', { largura: W0, altura: H0 });
    const w = P.w;
    const k = (t) => w.keyboard.press(t);
    R.info('área útil: ' + (await w.evaluate(() => [innerWidth, innerHeight])).join('x'));
    // a janela não encolhe abaixo do mínimo
    const minimo = await P.app.evaluate(({ BrowserWindow }) => { const j = BrowserWindow.getAllWindows()[0]; j.setContentSize(900, 480); return j.getContentSize(); });
    R[minimo[0] >= 1024 && minimo[1] >= 560 ? 'ok' : 'bug']('janela não fica menor que 1024x560: ' + minimo.join('x'));
    await P.app.evaluate(({ BrowserWindow }, [l, a]) => BrowserWindow.getAllWindows()[0].setContentSize(l, a), [W0, H0]); await L.esperar(300);

    // ================= 1ª vez, só teclado =================
    await w.waitForSelector('.opcao');
    await conferir(P, amb, 'boas-vindas');
    let f = await foco(w);
    R[/Criar conta/.test(f) ? 'ok' : 'bug']('boas-vindas: foco inicial em ' + f);
    await k('Enter');
    await w.waitForSelector('form.form-auth [name=nome]');
    await conferir(P, amb, 'criar-conta');
    f = await foco(w); R[/\[nome\]/.test(f) ? 'ok' : 'bug']('criar conta: foco inicial em ' + f);
    const ordem = [];
    await w.keyboard.type('Conta Teclado');
    await k('Tab'); ordem.push(await foco(w)); await w.keyboard.type(U);
    await k('Tab'); ordem.push(await foco(w)); await w.keyboard.type(L.emailDe(U)); // QA 17: e-mail da empresa
    await k('Tab'); ordem.push(await foco(w)); await w.keyboard.type(SENHA);
    await k('Tab'); ordem.push(await foco(w)); await w.keyboard.type(SENHA);
    await k('Tab'); ordem.push(await foco(w)); // "Manter conectado neste computador"
    await k('Tab'); ordem.push(await foco(w));
    R[/\[usuario\]/.test(ordem[0]) && /\[email\]/.test(ordem[1]) && /\[senha\]/.test(ordem[2]) && /\[senha2\]/.test(ordem[3]) && /\[manter\]/.test(ordem[4]) && /Criar conta e continuar/.test(ordem[5]) ? 'ok' : 'bug']('criar conta: ordem do Tab ' + ordem.join(' → '));
    if (ordem.some((x) => /FORA DA JANELA/.test(x))) R.bug('criar conta a 560: um campo focado ficou fora da janela: ' + ordem.join(' → '));
    await k('Enter');
    await w.waitForSelector('form.form-auth [name=codigo]', { timeout: 15000 });
    await conferir(P, amb, 'codigo-email');
    f = await foco(w); R[/\[codigo\]/.test(f) ? 'ok' : 'bug']('código do e-mail: foco no campo do código (' + f + ')');
    await w.keyboard.type(await L.ultimoCodigo(amb, L.emailDe(U))); // o 6º número envia
    await L.esperarFase(P, 'pagamento', 15000);
    await w.waitForSelector('button:has-text("Simular pagamento (teste)")');
    await conferir(P, amb, 'pagamento-escolha');
    f = await foco(w); R.info('pagamento: foco inicial em ' + f);
    // Tab até "Simular pagamento (teste)"
    const passos = [];
    for (let i = 0; i < 15; i++) { await k('Tab'); const x = await foco(w); passos.push(x); if (/Simular pagamento/.test(x)) break; }
    const chegou = /Simular pagamento/.test(passos[passos.length - 1]);
    R[chegou ? 'ok' : 'bug'](`pagamento pelo teclado: ${passos.length} Tab(s) até "Simular": ` + passos.join(' → '));
    if (passos.some((x) => /FORA DA JANELA/.test(x))) { R.bug('pagamento a 560: foco num controle fora da janela (não rolou até ele)'); await L.foto(amb, P, 'bug-foco-fora-pagamento'); }
    // cobrança Pix gerada (QR) a 560 — pelo teclado: volta até o CPF
    await w.fill('[name=cpf_cnpj]', '52998224725');
    await w.focus('[name=cpf_cnpj]'); await k('Enter');
    await w.waitForSelector('.cob-topo', { timeout: 10000 }).then(() => conferir(P, amb, 'pagamento-cobranca-pix'), () => R.info('cobrança Pix não gerada (modo teste?)'));
    for (let i = 0; i < 20; i++) { await k('Tab'); if (/Simular pagamento/.test(await foco(w))) break; }
    f = await foco(w);
    R[/Simular pagamento/.test(f) ? 'ok' : 'bug']('cobrança gerada: "Simular" alcançável pelo Tab (' + f + ')');
    await k('Enter');
    await w.waitForSelector('.pag-ok', { timeout: 15000 });
    await conferir(P, amb, 'pagamento-confirmado');
    f = await foco(w); R[/Continuar/.test(f) ? 'ok' : 'bug']('pagamento confirmado: foco em ' + f);
    await k('Enter');
    await L.esperarFase(P, 'perfis', 8000);
    await w.waitForSelector('form.primeiro-perfil [name=nome]');
    await L.esperar(200);
    await conferir(P, amb, 'primeiro-perfil');
    f = await foco(w); R[/\[nome\]/.test(f) ? 'ok' : 'bug']('1º perfil: foco em ' + f);
    await w.keyboard.type('Ana'); await k('Enter');
    // criado: a lista aparece com o foco no perfil novo; Enter entra
    await w.waitForSelector('.perfil-circulo:has-text("Ana")'); await L.esperar(200);
    f = await foco(w); R[/Ana/.test(f) ? 'ok' : 'bug']('perfil criado: foco em ' + f);
    await k('Enter');
    await L.esperarFase(P, 'app', 10000).then(() => R.ok('1ª vez só pelo teclado: chegou à Home'), async () => R.bug('1ª vez só pelo teclado: parou na fase ' + await L.fase(P)));
    await L.esperar(600);
    f = await foco(w); R.info('Home: foco inicial em ' + f);

    // ================= Telas do app a 560 =================
    const hoje560 = await w.evaluate(() => window.UI.hoje());
    await w.evaluate(async (dias) => {
      for (let i = 0; i < 14; i++) await window.cc.cortes.criar({ cliente: ['Loja A', 'Loja B', 'Confecção Muito Comprida de Nome'][i % 3], referencia: 'R-' + i, total_pecas: 10 + i, valor_peca_centavos: 250, data_entrada: dias[i % 9], observacao: i % 4 ? '' : 'observação '.repeat(20) });
    }, [0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => L.diaAntes(hoje560, 24 - k)));
    for (const aba of ['home', 'pesquisa', 'estoque']) {
      await w.evaluate((a) => window.UI.app.irPara(a), aba); await L.esperar(700);
      await conferir(P, amb, aba + '-560');
    }
    // menu do perfil aberto
    await w.click('.barra-perfil'); await L.esperar(200); await conferir(P, amb, 'menu-perfil-560'); await k('Escape');
    // detalhe, editar, confirmar excluir, baixa
    await w.evaluate(() => window.UI.app.irPara('home')); await L.esperar(500);
    await w.click('.mov-linha >> nth=0'); await w.waitForSelector('.modal .detalhe');
    await conferir(P, amb, 'detalhe-560');
    await w.click('.modal button:has-text("Excluir")'); await w.waitForSelector('.modal-perigo');
    await conferir(P, amb, 'confirmar-excluir-560');
    await k('Escape'); await L.esperar(300);
    if (await w.$('.modal')) { await k('Escape'); await L.esperar(300); }
    await w.click('.mov-linha >> nth=0'); await w.waitForSelector('.modal .detalhe');
    await w.click('.modal button:has-text("Editar")'); await w.waitForSelector('.modal form.form-corte-editar');
    await conferir(P, amb, 'editar-560');
    await k('Escape'); await L.esperar(300);
    if (await w.$('.modal')) { await k('Escape'); await L.esperar(300); }
    // Estoque: detalhe aberto a partir da lista
    await w.evaluate(() => window.UI.app.irPara('estoque')); await L.esperar(600);
    const linhaE = await w.$('.conteudo .mov-linha, .conteudo .tabela-linha:not(.linha-estatica)');
    if (linhaE) { await linhaE.click(); await L.esperar(400); if (await w.$('.modal')) { await conferir(P, amb, 'estoque-modal-560'); await k('Escape'); await L.esperar(300); } }
    // Configurações: cada seção e seus modais
    await w.evaluate(() => window.UI.app.irPara('configuracoes')); await L.esperar(500);
    for (const s of ['conta', 'perfis', 'backup', 'computadores', 'assinatura']) {
      await w.click(`.config-item[data-secao=${s}]`); await L.esperar(700);
      await conferir(P, amb, 'config-' + s + '-560');
    }
    await w.click('.config-item[data-secao=perfis]'); await L.esperar(400);
    await w.click('button:has-text("Criar perfil")'); await w.waitForSelector('.modal [name=nome]');
    await conferir(P, amb, 'criar-perfil-560'); await k('Escape'); await L.esperar(250);
    await w.click('.config-item[data-secao=backup]'); await L.esperar(400);
    const bCarregar = await w.$('button:has-text("Carregar")');
    if (bCarregar) R.info('backup: botão "Carregar" existe (abre diálogo do sistema — não testado aqui)');
    // Pagar adiantado (tela cheia) a 560
    await w.evaluate(() => window.UI.app.mostrarPagamento({ podeVoltar: true })); await L.esperar(1200);
    await conferir(P, amb, 'pagar-adiantado-560');
    await w.evaluate(() => window.UI.app.mostrarApp()); await L.esperar(500);
    // Trocar perfil (lista) e novo perfil
    await w.evaluate(() => window.UI.app.trocarPerfil()); await L.esperar(700);
    await conferir(P, amb, 'perfis-lista-560');
    await w.click('.perfil-mais'); await w.waitForSelector('.modal [name=nome]');
    await conferir(P, amb, 'novo-perfil-modal-560'); await k('Escape'); await L.esperar(250);
    await L.escolherPerfil(P, 'Ana');

    // ================= Zoom e imprimir =================
    const zoomAntes = await P.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
    for (const t of ['Control+Equal', 'Control+Shift+Equal', 'Control+Minus', 'Control+0', 'Control+p']) { await k(t); await L.esperar(200); }
    await w.mouse.move(500, 300); await w.keyboard.down('Control'); await w.mouse.wheel(0, -300); await w.keyboard.up('Control'); await L.esperar(300);
    const zoomDepois = await P.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
    const janelas = await P.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    R.info(`zoom: antes ${zoomAntes}, depois de Ctrl+=/−/0/roda ${zoomDepois}; janelas abertas depois do Ctrl+P: ${janelas}`);
    if (zoomDepois !== zoomAntes) await conferir(P, amb, 'zoom-' + zoomDepois);
    await conferir(P, amb, 'depois-atalhos');

    // ================= Telas de fora (contas, entrar, admin) =================
    await w.evaluate(() => window.UI.app.sairDaConta()); await L.esperarFase(P, 'inicial');
    await w.waitForSelector('.perfil-circulo'); await L.esperar(300);
    await conferir(P, amb, 'contas-560');
    await w.click(`.perfil-circulo[data-usuario="${U}"]`); await w.waitForSelector('.modal-login [name=senha]');
    await conferir(P, amb, 'abrir-conta-modal-560'); await k('Escape'); await L.esperar(250);
    await w.click('.perfil-mais'); await L.esperar(300); await conferir(P, amb, 'outra-conta-modal-560');
    await w.click('.opcao:has-text("Entrar em outra conta")'); await w.waitForSelector('form.form-auth [name=usuario]');
    await conferir(P, amb, 'entrar-560');
    await w.click('.link-voltar'); await L.esperar(300);
    await w.click('button:has-text("Gerenciar contas")'); await L.esperar(300); await conferir(P, amb, 'gerenciar-contas-560');
    await w.click('.modal button:has-text("Remover deste computador")'); await L.esperar(300); await conferir(P, amb, 'remover-conta-senha-560');
    await k('Escape'); await L.esperar(200); await k('Escape'); await L.esperar(250);
    // admin
    await L.entrarUI(P, 'mickael2254', 'mickael2254');
    await L.escolherPerfil(P, 'Admin');
    await w.evaluate(() => window.UI.app.irPara('clientes')); await w.waitForSelector('.tabela-linha', { timeout: 10000 }); await L.esperar(400);
    await conferir(P, amb, 'clientes-560');
    await w.click('.tabela-linha button:has-text("+1 mês") >> nth=0'); await w.waitForSelector('.modal [name=senha_admin]');
    await conferir(P, amb, 'admin-mais-mes-560'); await k('Escape'); await L.esperar(250);
    await w.click('.tabela-linha .btn-icone >> nth=0'); await L.esperar(300);
    await w.click('.modal .opcao:has-text("Observação interna")'); await w.waitForSelector('.modal [name=observacao]');
    await conferir(P, amb, 'admin-observacao-560'); await k('Escape'); await L.esperar(250);
    await w.click('.tabela-linha .btn-icone >> nth=0'); await L.esperar(300);
    await w.click('.modal .opcao:has-text("Definir vencimento")'); await w.waitForSelector('.modal .data-txt');
    await conferir(P, amb, 'admin-vencimento-560');
    await k('Escape'); await L.esperar(300);

    // ---------- Acessibilidade (agrupado) ----------
    if (!achados.size) R.ok('acessibilidade básica: nada encontrado');
    for (const [k2, onde] of achados) R.info(`a11y: ${k2}  [${onde.length} tela(s): ${onde.slice(0, 4).join(', ')}${onde.length > 4 ? '...' : ''}]`);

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
