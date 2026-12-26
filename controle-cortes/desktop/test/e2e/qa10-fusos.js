'use strict';
// QA10 — datas digitadas e contas de assinatura em fusos extremos, na demonstração (mock-cc.js) com o relógio da
// página controlado (page.clock):
//  - o campo de data (dd/mm/aaaa) aceita a data digitada em UTC+14 (Kiritimati), UTC+13 (Auckland no verão),
//    UTC−12 e Brasília (antes, "T12:00 local" virava outro dia em UTC e toda data digitada era "inválida");
//  - corte lançado com data digitada entra com essa data;
//  - admin "+1 mês" em conta paga até 31/01: a mensagem e o resultado batem com a nuvem (QA 27: +30 dias → 02/03);
//  - computador em Manaus (UTC−4): às 00:30 de Brasília (23:30 local) a lista de Clientes aberta já conta o dia novo.
// Rodar: cd desktop && node test/e2e/qa10-fusos.js
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
require('./qa2-lib').vigiarBugs(); // QA 29: terminou com BUG → código de saída 1

const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const R = { n: 0, ok: (t) => console.log('OK   ' + t), bug: (t) => { R.n++; console.log('BUG  ' + t); }, info: (t) => console.log('INFO ' + t) };

async function entrar(page, usuario = null, senha = '123456') {
  await page.clock.runFor(2000);
  await page.click(usuario ? `.perfil-circulo[data-usuario="${usuario}"]` : '.perfil-circulo[data-usuario]');
  await page.clock.runFor(500);
  await page.fill('.modal-login [name=senha]', senha);
  await page.keyboard.press('Enter');
  await page.clock.runFor(3000);
  if (await page.evaluate(() => window.UI.app.estado.fase) !== 'perfis') throw new Error('não chegou à escolha de perfil');
  await page.click('.perfil-circulo:not(.perfil-mais) >> nth=0');
  await page.clock.runFor(3000);
  if (await page.evaluate(() => window.UI.app.estado.fase) !== 'app') throw new Error('não entrou no app');
}

(async () => {
  const browser = await chromium.launch({ executablePath: fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined });
  const erros = [];
  async function nova(timezoneId, quando, url = '') {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId });
    const page = await ctx.newPage();
    page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/favicon|\[mock-cc\]/.test(m.text())) erros.push(`[${timezoneId}] ${m.text().slice(0, 200)}`); });
    page.on('pageerror', (e) => erros.push(`[${timezoneId}] pageerror: ${e.message}`));
    await page.clock.install({ time: quando });
    await page.goto('file://' + path.join(RENDERER, 'index.html') + url);
    return { ctx, page };
  }
  try {
    // ---------- Data digitada em vários fusos ----------
    for (const tz of ['Pacific/Kiritimati', 'Pacific/Auckland', 'Etc/GMT+12', 'America/Sao_Paulo', 'Asia/Tokyo']) {
      const { ctx, page } = await nova(tz, new Date('2026-12-25T15:00:00Z'));
      await entrar(page);
      const hoje = await page.evaluate(() => window.UI.hoje());
      await page.fill('.reg-form [name=cliente]', 'Cliente Fuso');
      await page.fill('.reg-form [name=referencia]', 'FUSO-' + tz.replace(/\W/g, ''));
      await page.fill('.reg-form [name=total_pecas]', '5');
      await page.fill('.reg-form [name=valor_peca]', '1,00');
      await page.fill('.reg-form .data-txt', '');
      await page.type('.reg-form .data-txt', '20122026');
      const iso = await page.evaluate(() => document.querySelector('.reg-form .data-iso').value);
      await page.click('.reg-form button[type=submit]');
      await page.clock.runFor(2000);
      const r = await page.evaluate(() => {
        const e = document.querySelector('.reg-form .msg-erro');
        const l = [...document.querySelectorAll('.mov-linha')].find((x) => /FUSO-/.test(x.textContent));
        return { erro: e && !e.hidden ? e.textContent : '', data: l ? l.querySelector('.mov-data').textContent : null };
      });
      R[iso === '2026-12-20' && !r.erro && r.data === '20/12/2026' ? 'ok' : 'bug'](`${tz} (hoje ${hoje}): digitou 20/12/2026 → campo "${iso}", erro "${r.erro}", lançado em ${r.data}`);
      await ctx.close();
    }

    // ---------- Admin: +1 mês a partir de 31/01 ----------
    {
      const { ctx, page } = await nova('America/Sao_Paulo', new Date('2026-12-25T15:00:00Z'), '?cenario=admin');
      await entrar(page, 'mickael2254', 'mickael2254');
      await page.click('.aba[data-aba=clientes]');
      await page.clock.runFor(1500);
      const linha = '.tabela-linha:has-text("Lavanderia Tavares")';
      await page.click(`${linha} .btn-icone`);
      await page.clock.runFor(300);
      await page.click('.opcao:has-text("Definir vencimento")');
      await page.clock.runFor(300);
      await page.fill('.modal .data-txt', '');
      await page.type('.modal .data-txt', '31012027');
      await page.fill('.modal [name=senha_admin]', 'mickael2254');
      await page.keyboard.press('Enter');
      await page.clock.runFor(1500);
      const pago = await page.evaluate((s) => { const l = document.querySelector('.tab-clientes .tabela-linha[data-conta="c5"]'); return l ? l.querySelector('.cel-2l strong').textContent : null; }, linha);
      R[pago === '31/01/2027' ? 'ok' : 'bug'](`vencimento definido: ${pago}`);
      await page.click('.tabela-linha[data-conta="c5"] [data-chave="c5:mes"]');
      await page.clock.runFor(300);
      const msg = await page.evaluate(() => document.querySelector('.modal .texto-modal').textContent);
      await page.fill('.modal [name=senha_admin]', 'mickael2254');
      await page.keyboard.press('Enter');
      await page.clock.runFor(1500);
      const depois = await page.evaluate(() => document.querySelector('.tabela-linha[data-conta="c5"] .cel-2l strong').textContent);
      R[/02\/03\/2027/.test(msg) && depois === '02/03/2027' ? 'ok' : 'bug'](`+1 mês (30 dias) a partir de 31/01/2027: mensagem "${msg.slice(0, 60)}…", ficou ${depois} (a nuvem dá 02/03/2027)`);
      await ctx.close();
    }

    // ---------- Manaus: Clientes aberta na virada do dia de Brasília ----------
    {
      // 02:58 UTC = 23:58 em Brasília = 22:58 em Manaus: 3 min depois o dia de Brasília virou e o de Manaus não.
      const { ctx, page } = await nova('America/Manaus', new Date('2026-12-26T02:58:00Z'), '?cenario=admin');
      await entrar(page, 'mickael2254', 'mickael2254');
      await page.click('.aba[data-aba=clientes]');
      await page.clock.runFor(1500);
      const ler = () => page.evaluate(() => { const l = document.querySelector('.tabela-linha[data-conta="c5"]'); return l ? l.querySelectorAll('.cel-2l')[0].textContent : null; });
      const a = await ler();
      await page.clock.runFor(3 * 60_000);
      const b = await ler();
      const n = (t) => Number((/faltam (\d+)/.exec(t || '') || [])[1]);
      R[n(b) === n(a) - 1 ? 'ok' : 'bug'](`Manaus 22:58→23:01 (meia-noite em Brasília), Clientes aberta: "${a}" → "${b}"`);
      await ctx.close();
    }

    if (erros.length) erros.forEach((e) => R.bug('console: ' + e)); else R.ok('sem erros no console');
  } catch (e) {
    R.bug('falhou: ' + (e.stack || e.message));
  } finally {
    await browser.close();
    console.log('\n' + R.n + ' BUG(s)');
  }
})();
