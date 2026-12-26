'use strict';
// QA6 — o app REAL usado SÓ pelo teclado, do zero (1024x640): criar conta → pagar (simular) → primeiro perfil →
// registrar corte → abrir na lista → dar baixa → Pesquisa (filtro) → Estoque (cliente, ordenar) → Configurações
// → menu do perfil → trocar perfil. Em cada parada do Tab confere se o foco APARECE (contraste do contorno de foco
// com o fundo ≥ 3:1, ou outro sinal: borda/sombra/fundo que muda) e se o elemento focado está visível na janela.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa6-teclado.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa6k' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';

// Informação do elemento focado: descrição, contraste do contorno, visível na janela.
function infoFoco() {
  const a = document.activeElement;
  if (!a || a === document.body) return { desc: 'body', ok: false, motivo: 'foco no body' };
  const lum = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return null;
    const [r, g, b, al = 1] = m[1].split(',').map((x) => Number(x.trim()));
    if (al === 0) return null;
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const fundoDe = (el) => { for (let e = el; e; e = e.parentElement) { const l = lum(getComputedStyle(e).backgroundColor); if (l != null) return l; } return 1; };
  const cs = getComputedStyle(a);
  const desc = `${a.tagName.toLowerCase()}${a.className ? '.' + String(a.className).split(' ').slice(0, 2).join('.') : ''}${a.name ? '[' + a.name + ']' : ''} "${(a.textContent || a.placeholder || a.value || '').trim().replace(/\s+/g, ' ').slice(0, 24)}"`;
  const r = a.getBoundingClientRect();
  const naJanela = r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  let contraste = null;
  if (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) {
    const lo = lum(cs.outlineColor), lf = fundoDe(a.parentElement);
    if (lo != null) contraste = (Math.max(lo, lf) + 0.05) / (Math.min(lo, lf) + 0.05);
  }
  // Outros sinais de foco (campos: borda + sombra; perfil-circulo: anel na bola)
  const outroSinal = (a.matches('input, textarea') && cs.boxShadow !== 'none') || a.matches('.perfil-circulo');
  return { desc, contraste: contraste && Math.round(contraste * 100) / 100, naJanela, ok: naJanela && (outroSinal || (contraste != null && contraste >= 3)) };
}

(async () => {
  const amb = L.criarAmbiente('qa6-teclado');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const W = await L.abrir(amb, 'W', { largura: 1024, altura: 640 });
    const w = W.w;
    const k = (t) => w.keyboard.press(t);
    const ruins = new Map();
    let etapa = 'início';
    async function anotar() {
      const i = await w.evaluate(infoFoco);
      if (!i.ok && !ruins.has(i.desc)) ruins.set(i.desc, { ...i, etapa });
      return i;
    }
    // Tab até o foco satisfazer o texto/seletor (anota cada parada).
    async function tabAte(alvo, { max = 40, voltar = false } = {}) {
      etapa = 'Tab até ' + alvo;
      for (let n = 0; n < max; n++) {
        await k(voltar ? 'Shift+Tab' : 'Tab');
        await L.esperar(40);
        await anotar();
        const sim = await w.evaluate((a) => { const e = document.activeElement; return !!e && (a.startsWith('css:') ? e.matches(a.slice(4)) : (e.textContent || '').replace(/\s+/g, ' ').includes(a)); }, alvo);
        if (sim) return n + 1;
      }
      throw new Error('Tab não chegou a ' + alvo);
    }
    const tipo = async (t) => { await w.keyboard.type(t, { delay: 5 }); };

    // ---------- Criar conta ----------
    await w.waitForSelector('.opcao');
    await anotar();
    await k('Enter'); // "Criar conta" já focado
    await w.waitForSelector('form.form-auth [name=nome]');
    await L.esperar(100);
    await tipo('Conta Teclado'); await k('Tab'); await tipo(U); await k('Tab'); await tipo(L.emailDe(U)); await k('Tab'); await tipo(SENHA); await k('Tab'); await tipo(SENHA); await k('Enter');
    await w.waitForSelector('form.form-auth [name=codigo]'); // QA 17: código no e-mail, digitado (o 6º número envia)
    await tipo(await L.ultimoCodigo(amb, L.emailDe(U)));
    await L.esperarFase(W, 'pagamento');
    R.ok('criar conta só com o teclado');
    await w.waitForSelector('button:has-text("Simular pagamento (teste)")');
    const nSim = await tabAte('Simular pagamento (teste)', { max: 30 });
    await k('Enter');
    await L.esperarFase(W, 'perfis');
    R.ok(`pagamento: ${nSim} Tabs até "Simular pagamento (teste)"`);
    await w.waitForSelector('form.primeiro-perfil');
    await L.esperar(100);
    await tipo('Teclado'); await k('Enter');
    await w.waitForSelector('.perfil-circulo:not(.perfil-mais)');
    await L.esperar(150);
    await anotar();
    await k('Enter');
    await L.esperarFase(W, 'app');
    R.ok('primeiro perfil e entrar só com o teclado');

    // ---------- Home: registrar ----------
    await w.waitForSelector('form.reg-form');
    await L.esperar(200);
    await tipo('Hotel Teclado'); await k('Tab'); await anotar();
    await tipo('TEC-1'); await k('Tab'); await anotar();
    await tipo('12'); await k('Tab'); await anotar();
    await tipo('3,5'); await k('Tab'); await anotar();
    const nReg = await tabAte('Registrar entrada', { max: 6 });
    await k('Enter');
    await w.waitForSelector('.toast:has-text("Entrada registrada")').then(() => R.ok(`Home: registrar só com o teclado (${nReg} Tabs da data ao botão)`), () => R.bug('Home: Enter em "Registrar entrada" não registrou'));
    const focoDepois = await w.evaluate(() => document.activeElement.name);
    if (focoDepois === 'cliente') R.ok('depois de registrar, foco volta ao Cliente'); else R.bug('foco depois de registrar: ' + focoDepois);
    // até a linha nova e abrir
    await tabAte('css:.mov-linha', { max: 12 });
    await k('Enter');
    await w.waitForSelector('.modal .detalhe');
    await L.esperar(150);
    await anotar();
    // até o botão "Dar baixa" e Enter (a baixa é no dia do clique: não há data de saída para digitar)
    await tabAte('Dar baixa', { max: 12 });
    await k('Enter');
    await w.waitForSelector('.toast:has-text("Baixa registrada")').then(() => R.ok('detalhe: Tab até "Dar baixa" + Enter dá baixa'), () => R.bug('Enter em "Dar baixa" não deu baixa'));
    await L.esperar(300);
    const fAposBaixa = await w.evaluate(() => (document.activeElement === document.body ? 'body' : document.activeElement.className));
    R.info('foco depois da baixa (modal fechou): ' + fAposBaixa);
    if (fAposBaixa === 'body') R.bug('depois de dar baixa pelo teclado o foco fica perdido (body): o próximo Tab recomeça do topo');

    // ---------- Pesquisa ----------
    await k('Control+2');
    await w.waitForSelector('.tab-pesquisa .tabela-linha');
    await L.esperar(150);
    await anotar();
    await tipo('hotel');
    await tabAte('Saíram', { max: 6 });
    await k('Enter');
    await L.esperar(500);
    R.info('Pesquisa pelo teclado: ' + await w.textContent('.res-info'));
    await tabAte('css:.tab-pesquisa .tabela-linha', { max: 6 });
    await k('Enter');
    await w.waitForSelector('.modal .detalhe').then(() => R.ok('Pesquisa: filtro e abrir corte pelo teclado'), () => R.bug('Pesquisa: Enter na linha não abriu'));
    await anotar();
    await k('Escape');
    await L.esperar(250);

    // ---------- Estoque ----------
    const hojeT = await w.evaluate(() => window.UI.hoje());
    await w.evaluate((d) => window.cc.cortes.criar({ cliente: 'Hotel Teclado', referencia: 'TEC-2', total_pecas: 5, valor_peca_centavos: 100, data_entrada: d }), L.diaAntes(hojeT, 24));
    await k('Control+3');
    await w.waitForSelector('.tab-estoque .tabela-linha');
    await L.esperar(200);
    await w.focus('.aba[data-aba=estoque]');
    await tabAte('css:.porcli-linha', { max: 8 });
    await k('Enter');
    await L.esperar(400);
    const fCli = await w.evaluate(() => document.activeElement.className);
    if (/porcli-linha/.test(fCli)) R.ok('Enter num cliente: o foco continua na linha'); else R.bug('Enter num cliente (Estoque): foco foi para ' + (fCli || 'body'));
    R.info('Estoque: cliente pelo teclado → ' + (await w.textContent('.tabela-cartao h2')));
    await tabAte('css:.cab-ordenar', { max: 8 });
    await k('Enter'); await L.esperar(300);
    R.ok('Estoque: filtro por cliente e ordenar pelo teclado');
    await w.focus('.filtro-x'); await k('Enter'); await L.esperar(400);
    const fVer = await w.evaluate(() => document.activeElement.className);
    if (fVer && fVer !== 'filtro-x') R.ok('"Ver todos": foco vai para ' + fVer); else R.bug('"Ver todos" pelo teclado: foco perdido (' + (fVer || 'body') + ')');
    // Home: "Mostrar mais" até o fim e "Mostrar menos"
    for (let i = 0; i < 9; i++) await w.evaluate(([i, d]) => window.cc.cortes.criar({ cliente: 'Lote', referencia: 'L-' + i, total_pecas: 1, valor_peca_centavos: 100, data_entrada: d }), [i, L.diaAntes(hojeT, 23)]);
    await k('Control+1');
    await w.waitForSelector('.mais-btn:not([hidden])');
    await L.esperar(200);
    await w.focus('.mais-btn'); await k('Enter'); await L.esperar(500);
    const fMais = await w.evaluate(() => document.activeElement.textContent.trim());
    if (fMais === 'Mostrar menos') R.ok('"Mostrar mais" até o fim: foco vai para "Mostrar menos"'); else R.bug('"Mostrar mais" sumiu e o foco foi para: ' + (fMais || 'body'));
    await k('Enter'); await L.esperar(500);
    const fMenos = await w.evaluate(() => document.activeElement.textContent.trim());
    if (fMenos === 'Mostrar mais') R.ok('"Mostrar menos": foco vai para "Mostrar mais"'); else R.bug('"Mostrar menos" sumiu e o foco foi para: ' + (fMenos || 'body'));

    // ---------- Configurações ----------
    await w.focus('.aba[data-aba=estoque]');
    await tabAte('css:.aba-config', { max: 4 });
    await k('Enter');
    await w.waitForSelector('.config-item');
    await tabAte('css:.config-item[data-secao=assinatura]', { max: 10 });
    await k('Enter');
    await L.esperar(500);
    if (await w.$('.config-item.ativo[data-secao=assinatura]')) R.ok('Configurações: seção pelo teclado'); else R.bug('Configurações: Enter na seção não abriu');
    await tabAte('Pagar agora', { max: 10 });
    await anotar();

    // ---------- Menu do perfil ----------
    await w.focus('.aba[data-aba=home]');
    await tabAte('css:.barra-perfil', { max: 3, voltar: true });
    await k('Enter');
    await w.waitForSelector('.menu-perfil:not([hidden])');
    await tabAte('Trocar perfil', { max: 3 });
    await k('Enter');
    await L.esperarFase(W, 'perfis').then(() => R.ok('menu do perfil → Trocar perfil pelo teclado'), () => R.bug('menu do perfil pelo teclado não trocou'));
    // Menu aberto e Tab para fora: o menu fica aberto por cima?
    await w.waitForSelector('.perfil-circulo:not(.perfil-mais)');
    await k('Enter');
    await L.esperarFase(W, 'app');
    await L.esperar(200); // a Home põe o foco no Cliente 50 ms depois de abrir
    await w.focus('.barra-perfil'); await k('Enter');
    await w.waitForSelector('.menu-perfil:not([hidden])');
    for (let i = 0; i < 6; i++) await k('Tab');
    const aberto = await w.evaluate(() => ({ menu: !document.querySelector('.menu-perfil').hidden, foco: document.activeElement.className }));
    if (aberto.menu && !(await w.evaluate(() => document.querySelector('.menu-perfil').contains(document.activeElement)))) R.bug(`menu do perfil continua aberto com o foco fora dele (${aberto.foco})`);
    else R.ok('menu do perfil fecha quando o foco sai dele');

    // Configurações → Perfis: excluir pelo teclado (o botão some com a linha; o foco não pode cair no body)
    await w.evaluate(() => window.cc.perfis.criar('Outro Perfil'));
    await w.click('.aba-config'); await w.click('.config-item[data-secao=conta]'); await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfil-linha:has-text("Outro Perfil")');
    await w.focus('.perfil-linha:has-text("Outro Perfil") button:has-text("Excluir")');
    await k('Enter');
    await w.waitForSelector('.modal-perigo');
    await L.esperar(150);
    await k('Enter');
    await w.waitForSelector('.toast:has-text("Perfil excluído")');
    await w.waitForSelector('.perfil-linha:has-text("Outro Perfil")', { state: 'detached' });
    await L.esperar(300);
    const fExc = await w.evaluate(() => (document.activeElement === document.body ? 'body' : document.activeElement.textContent.trim()));
    if (fExc !== 'body') R.ok('excluir perfil pelo teclado: foco vai para "' + fExc + '"'); else R.bug('excluir perfil pelo teclado: foco perdido (body)');

    if (ruins.size) for (const [d, i] of ruins) R.bug(`foco pouco visível: ${d} (contraste ${i.contraste}${i.naJanela ? '' : ', fora da janela'}; ${i.etapa})`);
    else R.ok('foco visível em todas as paradas do Tab');
    const erros = amb.apps.flatMap((p) => p.erros);
    if (!erros.length) R.ok('sem erros no console/processo principal'); else R.bug('erros: ' + erros.slice(0, 6).join(' || '));
  } catch (e) {
    R.bug('EXCEÇÃO: ' + (e && e.stack || e));
    for (const p of amb.apps) await L.foto(amb, p, 'excecao-' + p.nome);
  } finally {
    await L.encerrarTudo(amb);
    console.log('\n' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' bug(s)');
  }
})();
