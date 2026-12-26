'use strict';
// QA9 — o dia vira com o programa aberto (meia-noite / computador que dormiu a noite toda), na demonstração
// (mock-cc.js) com o relógio da página controlado pelo teste (page.clock): a Home aberta passa a lançar com a data
// de hoje (e o calendário aceita hoje), uma data escolhida pela pessoa não é trocada, o corte lançado depois da
// meia-noite entra no dia novo, o Estoque aberto recalcula os dias em estoque e nada quebra (console limpo).
// Rodar: cd desktop && node test/e2e/qa9-dia.js
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('./qa2-lib').vigiarBugs(); // QA 29: terminou com BUG → código de saída 1

const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const R = { n: 0, ok: (t) => console.log('OK   ' + t), bug: (t) => { R.n++; console.log('BUG  ' + t); }, info: (t) => console.log('INFO ' + t) };

async function entrar(page) {
  await page.clock.runFor(2000);
  await page.click('.perfil-circulo[data-usuario]');
  await page.clock.runFor(500);
  await page.fill('.modal-login [name=senha]', '123456');
  await page.keyboard.press('Enter');
  await page.clock.runFor(3000);
  if (await page.evaluate(() => window.UI.app.estado.fase) !== 'perfis') throw new Error('não chegou à escolha de perfil');
  await page.click('.perfil-circulo:not(.perfil-mais) >> nth=0');
  await page.clock.runFor(3000);
  if (await page.evaluate(() => window.UI.app.estado.fase) !== 'app') throw new Error('não entrou no app');
}
const lerHome = (page) => page.evaluate(() => ({
  topo: document.querySelector('.data-hoje').textContent,
  entrada: document.querySelector('.reg-form .data-txt').value,
  max: document.querySelector('.reg-form .data-iso').max,
}));

(async () => {
  const browser = await chromium.launch({ executablePath: fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined });
  const erros = [];
  const nova = async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
    // 23:58 no fuso do computador (o "hoje" do app é sempre o do computador).
    await page.clock.install({ time: new Date(2026, 11, 25, 23, 58, 0) });
    await page.goto('file://' + path.join(RENDERER, 'index.html'));
    await entrar(page);
    return page;
  };
  try {
    // ---------- Home aberta na virada do dia ----------
    let page = await nova();
    let a = await lerHome(page);
    R[a.entrada === '25/12/2026' && a.max === '2026-12-25' ? 'ok' : 'bug'](`23:58: data de entrada ${a.entrada} (máx. ${a.max}), topo "${a.topo}"`);
    await page.clock.runFor(3 * 60_000);
    a = await lerHome(page);
    R[a.entrada === '26/12/2026' && a.max === '2026-12-26' && /26 de dezembro/.test(a.topo) ? 'ok' : 'bug'](`00:01: Home aberta passou para o dia novo: data ${a.entrada} (máx. ${a.max}), topo "${a.topo}"`);
    // lança depois da meia-noite com a data padrão
    await page.fill('.reg-form [name=cliente]', 'Cliente Virada');
    await page.fill('.reg-form [name=referencia]', 'VIR-1');
    await page.fill('.reg-form [name=total_pecas]', '10');
    await page.fill('.reg-form [name=valor_peca]', '2,00');
    await page.click('.reg-form button[type=submit]');
    await page.clock.runFor(2000);
    const lin = await page.evaluate(() => { const l = [...document.querySelectorAll('.mov-linha')].find((x) => /VIR-1/.test(x.textContent)); return l ? l.querySelector('.mov-data').textContent : null; });
    R[lin === '26/12/2026' ? 'ok' : 'bug'](`corte lançado às 00:01 entrou em ${lin}`);
    // Data escolhida pela pessoa (ontem, de propósito) não é trocada por outra virada
    await page.fill('.reg-form .data-txt', '20/12/2026');
    await page.clock.runFor(24 * 3600_000); // o computador dormiu um dia inteiro
    a = await lerHome(page);
    R[a.entrada === '20/12/2026' && a.max === '2026-12-27' && /27 de dezembro/.test(a.topo) ? 'ok' : 'bug'](`dia seguinte com data escolhida pela pessoa: data ${a.entrada} (máx. ${a.max}), topo "${a.topo}"`);
    await page.close();

    // ---------- Estoque aberto na virada: dias em estoque ----------
    page = await nova();
    await page.click('.aba[data-aba=estoque]');
    await page.clock.runFor(2000);
    const dias = () => page.evaluate(() => [...document.querySelectorAll('.tabela-linha')].slice(0, 3).map((l) => l.querySelector('.dias').textContent));
    const d1 = await dias();
    await page.clock.runFor(3 * 60_000);
    const d2 = await dias();
    const mais1 = d1.length && d1.every((t, i) => Number(d2[i].replace(/\D/g, '')) === Number(t.replace(/\D/g, '')) + 1);
    R[mais1 ? 'ok' : 'bug'](`Estoque aberto na virada: dias em estoque ${JSON.stringify(d1)} → ${JSON.stringify(d2)}`);
    // Com um corte aberto (modal), a lista não pisca por trás: atualiza ao fechar
    await page.click('.tabela-linha >> nth=0');
    await page.clock.runFor(500);
    await page.clock.runFor(24 * 3600_000);
    const aberto = await page.evaluate(() => !!document.querySelector('.modal'));
    await page.keyboard.press('Escape');
    await page.clock.runFor(1500);
    const d3 = await dias();
    R[aberto && Number(d3[0].replace(/\D/g, '')) === Number(d2[0].replace(/\D/g, '')) + 1 ? 'ok' : 'bug'](`virada com um corte aberto: modal ${aberto ? 'continuou aberto' : 'fechou'}, ao fechar ${JSON.stringify(d2[0])} → ${JSON.stringify(d3[0])}`);
    await page.close();

    // ---------- Computador em outro fuso: vencimento contado no dia de Brasília ----------
    // 21:00 em Los Angeles = 02:00 do dia seguinte em Brasília. A contagem de Configurações → Assinatura tem de
    // bater com conta.dias_restantes (o núcleo e a nuvem contam em Brasília) e com o aviso do canto.
    const ctxFuso = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: 'America/Los_Angeles' });
    page = await ctxFuso.newPage();
    page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
    await page.clock.install({ time: new Date('2026-12-26T05:00:00Z') });
    await page.goto('file://' + path.join(RENDERER, 'index.html'));
    await entrar(page);
    await page.click('.aba-config');
    await page.clock.runFor(800);
    await page.click('.config-item[data-secao=assinatura]');
    await page.clock.runFor(1500);
    const ass = await page.evaluate(() => ({ txt: document.querySelector('.contagem-txt strong').textContent, num: document.querySelector('.contagem-num').textContent, dr: window.UI.app.estado.login.conta.dias_restantes }));
    R[ass.num === String(ass.dr) && ass.txt === `Faltam ${ass.dr} dias` ? 'ok' : 'bug'](`fuso de Los Angeles às 21:00: Assinatura "${ass.txt}" (${ass.num}) × dias_restantes ${ass.dr}`);
    await ctxFuso.close();

    if (erros.length) erros.forEach((e) => R.bug('console: ' + e)); else R.ok('sem erros no console');
  } catch (e) {
    R.bug('falhou: ' + (e.stack || e.message));
  } finally {
    await browser.close();
    console.log('\n' + R.n + ' BUG(s)');
  }
})();
