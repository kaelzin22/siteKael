'use strict';
// QA12 — nomes LONGOS SEM ESPAÇO (conta de 80 "W", perfis de 40 "W", cliente 120, referência 60) e valores máximos
// (9.999.999 peças × R$ 1.000.000,00) em 1024x560: cada lista, linha, modal e menu onde o nome aparece. Procura
// texto que sai da janela, passa por cima de botões, ou abre rolagem lateral.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa12-largos.js
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'qa12l' + suf;
const SENHA = 'senha123', ADM = 'mickael2254';
const CONTA = 'W'.repeat(80);
const PERFIS = ['W'.repeat(40), 'M'.repeat(40), '😀'.repeat(20)];

async function varrer(w, onde) {
  return w.evaluate((onde) => {
    const out = [];
    const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
    const txt = document.body.innerText;
    for (const [rx, nome] of [[/NaN|undefined|\bnull\b|\[object/, 'valor quebrado'], [/Erro inesperado|Algo deu errado/i, 'erro genérico']]) {
      const m = rx.exec(txt); if (m) out.push(`${onde}: ${nome}: "${txt.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, ' ')}"`);
    }
    const vis = (el) => { const cs = getComputedStyle(el); return cs.display !== 'none' && cs.visibility !== 'hidden' && !el.closest('[hidden]'); };
    const desc = (el) => `${el.tagName}.${String(el.className && el.className.baseVal != null ? el.className.baseVal : el.className).split(' ')[0]} "${(el.textContent || '').trim().slice(0, 24)}"`;
    for (const el of document.querySelectorAll('body *')) {
      if (!vis(el) || el.closest('svg')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right > W + 1 && !el.closest('.fora-da-tela')) out.push(`${onde}: fora da janela (${Math.round(r.right)}>${W}): ${desc(el)}`);
      if (el.classList.contains('modal') && (r.bottom > H + 1 || r.top < -1)) out.push(`${onde}: modal sai da janela`);
      // texto (folha) que passa da caixa de quem o contém, sem estar cortado com "..."
      if (el.children.length === 0 && (el.textContent || '').trim() && !/INPUT|TEXTAREA/.test(el.tagName)) {
        let p = el.parentElement;
        while (p && getComputedStyle(p).overflow === 'visible' && getComputedStyle(p).display.includes('inline')) p = p.parentElement;
        if (p) {
          const rp = p.getBoundingClientRect();
          const cs = getComputedStyle(el);
          if (r.right > rp.right + 2 && cs.textOverflow !== 'ellipsis' && getComputedStyle(p).overflow === 'visible') out.push(`${onde}: texto passa da caixa (${Math.round(r.right)}>${Math.round(rp.right)}): ${desc(el)} em ${desc(p)}`);
        }
      }
    }
    // Elementos irmãos que se sobrepõem na horizontal (texto por cima de botão)
    for (const box of document.querySelectorAll('.perfil-linha, .gerenciar-item, .aparelho, .tabela-linha, .mov-linha, .menu-cab, .config-menu-perfil, .conta-chip, .barra-perfil, .senha-perfil-topo')) {
      if (!vis(box)) continue;
      const kids = [...box.children].filter((k) => vis(k) && k.getBoundingClientRect().width);
      for (let i = 0; i + 1 < kids.length; i++) {
        const a = kids[i].getBoundingClientRect(), b = kids[i + 1].getBoundingClientRect();
        if (Math.abs(a.top - b.top) < a.height && a.right > b.left + 2) out.push(`${onde}: ${desc(kids[i])} sobrepõe ${desc(kids[i + 1])}`);
      }
      if (box.scrollWidth > box.clientWidth + 1) out.push(`${onde}: transborda: ${desc(box)} (${box.scrollWidth}>${box.clientWidth})`);
    }
    for (const el of document.querySelectorAll('.rolagem, .modal-corpo, html')) if (el.scrollWidth > el.clientWidth + 1) out.push(`${onde}: rolagem horizontal em ${el.className || el.tagName}`);
    return [...new Set(out)].slice(0, 14);
  }, onde);
}
async function conferir(P, amb, onde) {
  const p = await varrer(P.w, onde);
  await L.foto(amb, P, (p.length ? 'bug-' : '') + onde.replace(/\W+/g, '-'));
  if (p.length) p.forEach((x) => R.bug(x)); else R.ok(`${onde}: layout ok`);
}

(async () => {
  const amb = L.criarAmbiente('qa12-largos');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    P = await L.abrir(amb, 'P', { largura: 1024, altura: 560 });
    const w = P.w;
    await L.registrarUI(P, CONTA, U, SENHA);
    await L.esperarFase(P, 'pagamento');
    await w.waitForSelector('button:has-text("Simular pagamento (teste)")');
    await conferir(P, amb, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(P, 'perfis');
    await w.waitForSelector('form.primeiro-perfil');
    await conferir(P, amb, 'primeiro-perfil');
    for (const [i, nome] of PERFIS.entries()) {
      if (i === 0) { await w.fill('form.primeiro-perfil [name=nome]', nome); await w.click('form.primeiro-perfil button[type=submit]'); }
      else { await w.click('.perfil-mais'); await w.waitForSelector('.modal [name=nome]'); await w.fill('.modal [name=nome]', nome); await w.keyboard.press('Enter'); }
      await w.waitForSelector(`.perfil-circulo[title="Entrar como ${nome}"]`);
    }
    await conferir(P, amb, 'perfis-3-longos');
    await w.click(`.perfil-circulo[title="Entrar como ${PERFIS[0]}"]`);
    await L.esperarFase(P, 'app');
    await w.waitForSelector('form.reg-form');
    await L.esperar(200); // a Home põe o foco no Cliente 50 ms depois de abrir: o fill da referência caía no Cliente
    const reg = async (c) => {
      for (const [k, v] of Object.entries(c)) await w.fill(`form.reg-form [name=${k}]`, v);
      await w.keyboard.press('Escape');
      await w.click('form.reg-form button[type=submit]');
      await w.waitForFunction(() => !document.querySelector('form.reg-form [name=cliente]').value);
    };
    await reg({ cliente: 'W'.repeat(120), referencia: 'W'.repeat(60), total_pecas: '9999999', valor_peca: '1.000.000,00' });
    await reg({ cliente: 'Ana', referencia: 'R-1', total_pecas: '1', valor_peca: '0,01' });
    await w.waitForSelector('.mov-linha >> nth=1');
    // Autocompletar do Cliente com o nome de 120 sem espaço
    await w.click('form.reg-form [name=cliente]');
    await w.type('form.reg-form [name=cliente]', 'WW');
    await w.waitForSelector('.auto-lista:not([hidden]) li');
    const auto = await w.$eval('.auto-lista', (e) => [e.scrollWidth, e.clientWidth]);
    R[auto[0] > auto[1] + 1 ? 'bug' : 'ok'](`autocompletar com cliente de 120 sem espaço: ${auto[0]}>${auto[1]}`);
    await conferir(P, amb, 'autocompletar');
    await w.keyboard.press('Escape');
    await w.fill('form.reg-form [name=cliente]', '');
    await w.evaluate(() => document.querySelector('.mov-cartao').scrollIntoView());
    await L.esperar(300);
    await conferir(P, amb, 'home-lista');
    await w.click('.mov-linha >> nth=1');
    await w.waitForSelector('.modal');
    await conferir(P, amb, 'detalhe');
    await w.keyboard.press('Escape');
    for (const aba of ['pesquisa', 'estoque']) {
      await w.click(`.aba[data-aba=${aba}]`);
      await w.waitForSelector(`.tab-${aba} .tabela-linha`);
      await L.esperar(300);
      await conferir(P, amb, aba);
    }
    await w.click('.porcli-linha >> nth=0');
    await L.esperar(400);
    await conferir(P, amb, 'estoque-filtro');
    await w.click('.barra-perfil');
    await conferir(P, amb, 'menu-perfil');
    await w.keyboard.press('Escape');
    await w.click('.aba-config');
    await w.waitForSelector('.form-config');
    await conferir(P, amb, 'config-conta');
    for (const s of ['perfis', 'computadores', 'assinatura', 'backup']) {
      await w.click(`.config-item[data-secao=${s}]`);
      await L.esperar(700);
      await conferir(P, amb, 'config-' + s);
    }
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfil-linha');
    await w.click('.perfil-linha >> nth=1 >> button:has-text("Excluir")');
    await w.waitForSelector('.modal');
    await conferir(P, amb, 'excluir-perfil-modal');
    await w.keyboard.press('Escape');
    await L.esperar(300);
    await w.click('.perfil-linha >> nth=1 >> button:has-text("Renomear")');
    await w.waitForSelector('.modal [name=nome]');
    await conferir(P, amb, 'renomear-perfil-modal');
    await w.keyboard.press('Escape');
    await L.esperar(300);

    // Tela inicial: círculo, senha, gerenciar contas
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(P, 'inicial');
    await w.waitForSelector('.perfil-circulo');
    await conferir(P, amb, 'contas');
    await w.click('.perfil-circulo:not(.perfil-mais)');
    await w.waitForSelector('.modal-login');
    await conferir(P, amb, 'abrir-conta-modal');
    await w.keyboard.press('Escape');
    await L.esperar(300);
    await w.click('button:has-text("Gerenciar contas")');
    await w.waitForSelector('.gerenciar-item');
    await conferir(P, amb, 'gerenciar-contas');
    await w.click('.gerenciar-item button');
    await w.waitForSelector('.modal [name=senha]');
    await conferir(P, amb, 'remover-conta-modal');
    await w.keyboard.press('Escape'); await L.esperar(200); await w.keyboard.press('Escape'); await L.esperar(300);

    // Admin
    await L.entrarUI(P, ADM, ADM);
    await L.escolherPerfil(P, 'Admin');
    await w.click('.aba[data-aba=clientes]');
    await w.waitForSelector(`.tab-clientes .tabela-linha:has-text("@${U}")`);
    await conferir(P, amb, 'admin-clientes');
    await w.click(`.tab-clientes .tabela-linha:has-text("@${U}") .btn-icone`);
    await w.waitForSelector('.modal .opcao');
    await conferir(P, amb, 'admin-mais-acoes');
    await w.keyboard.press('Escape');
    await L.esperar(300);
    await w.click(`.tab-clientes .tabela-linha:has-text("@${U}") button:has-text("+1 mês")`);
    await w.waitForSelector('.modal [name=senha_admin]');
    await conferir(P, amb, 'admin-mais-um-mes');
    await w.keyboard.press('Escape');
  } catch (e) {
    R.bug('ERRO NO SCRIPT: ' + (e.stack || e).toString().slice(0, 800));
    if (P) await L.foto(amb, P, 'erro-script');
  } finally {
    if (P) P.erros.forEach((e) => R.bug('console/erro: ' + e));
    amb.log.forEach((e) => R.bug(e));
    await L.encerrarTudo(amb);
    const b = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n== ${R.linhas.length - b} ok/info, ${b} bug(s) ==`);
    process.exit(0);
  }
})();
