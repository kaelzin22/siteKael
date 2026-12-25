'use strict';
// QA11 — campos de data e prévia do "+1 mês" depois da rodada 9, na demonstração (mock-cc.js) no Chromium,
// em 3 fusos (São Paulo, UTC+14 e UTC−12):
//  - campo de data: data parcial, 31/02, 29/02 (bissexto e não), ano com 2 dígitos, colar "2026-12-05",
//    valor escolhido no calendário (input date) aparece no texto, data válida apagando um dígito;
//  - Home: a data inválida não lança nada e mostra o erro; data bissexta válida lança com a data certa;
//  - Clientes (admin): para cada fim de mês, a prévia do "+1 mês" é igual ao que a conta recebe e ao cálculo
//    da nuvem (31/01 → 28/02 ou 29/02, 31/03 → 30/04, 31/12 → 31/01);
//  - sem erros no console (CSP).
// Rodar: cd desktop && node test/e2e/qa11-datas.js
const path = require('node:path');
const { chromium } = require('playwright');

const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const URL_DEMO = 'file://' + path.join(RENDERER, 'index.html');
const R = { n: 0, ok: (t) => console.log('OK   ' + t), bug: (t) => { R.n++; console.log('BUG  ' + t); }, info: (t) => console.log('INFO ' + t) };
const checa = (cond, t) => R[cond ? 'ok' : 'bug'](t);

// Mesmo cálculo da nuvem (nuvem/lib/util.js somarMeses).
function somarMesesNuvem(data, meses) {
  const [a, m, d] = data.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimoDia));
  return alvo.toISOString().slice(0, 10);
}
const br = (iso) => iso.split('-').reverse().join('/');

async function rodar(browser, fuso) {
  const ctx = await browser.newContext({ timezoneId: fuso, viewport: { width: 1366, height: 860 } });
  const p = await ctx.newPage();
  const erros = [];
  p.on('pageerror', (e) => erros.push(e.message)); p.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
  p.on('dialog', (d) => { erros.push('dialog: ' + d.message()); d.dismiss(); });
  await p.goto(URL_DEMO);
  await p.waitForSelector('.perfil-circulo');

  async function abrirConta(usuario, senha) {
    if (await p.$(`.perfil-circulo[data-usuario="${usuario}"]`)) {
      await p.click(`.perfil-circulo[data-usuario="${usuario}"]`);
      await p.fill('.modal-login [name=senha]', senha);
      await p.press('.modal-login [name=senha]', 'Enter');
    } else {
      await p.click('.perfil-mais'); await p.click('.opcao:has-text("Entrar em outra conta")');
      await p.fill('form.form-auth [name=usuario]', usuario); await p.fill('form.form-auth [name=senha]', senha);
      await p.click('form.form-auth button[type=submit]');
    }
    await p.waitForSelector('text=Quem está usando?');
    await p.click('.perfil-circulo:not(.perfil-mais) >> nth=0');
    await p.waitForSelector('.barra');
  }
  async function sair() { await p.click('.barra-perfil'); await p.click('.menu-item:has-text("Sair da conta")'); await p.waitForSelector('.perfil-circulo'); }

  // ---------- Campo de data na Home ----------
  await abrirConta('boaesperanca', '123456');
  await p.waitForSelector('.reg-form .data-txt');
  const hojeLocal = await p.evaluate(() => window.UI.hoje());
  const lerCampo = () => p.evaluate(() => ({ txt: document.querySelector('.reg-form .data-txt').value, iso: document.querySelector('.reg-form .data-iso').value }));
  async function digitar(t) { await p.fill('.reg-form .data-txt', ''); await p.type('.reg-form .data-txt', t); return lerCampo(); }
  const casos = [
    ['05/1', '05/1', ''], ['3102' + '2024', '31/02/2024', ''], ['29022024', '29/02/2024', '2024-02-29'], ['29022025', '29/02/2025', ''],
    ['051226', '05/12/26', ''], ['00012026', '00/01/2026', ''], ['01132026', '01/13/2026', ''], ['31122025', '31/12/2025', '2025-12-31'],
    ['01/01/2026', '01/01/2026', '2026-01-01'],
  ];
  for (const [entra, txt, iso] of casos) {
    const v = await digitar(entra);
    checa(v.txt === txt && v.iso === iso, `${fuso}: digitar "${entra}" → "${v.txt}" (ISO "${v.iso}"; esperado "${txt}" / "${iso}")`);
  }
  // Colar datas com separadores (texto de outro programa): viram dd/mm/aaaa
  for (const [colado, txt, iso] of [['2026-12-05', '05/12/2026', '2026-12-05'], ['5/1/2026', '05/01/2026', '2026-01-05'], ['2025-02-29', '29/02/2025', ''], ['31.12.2025', '31/12/2025', '2025-12-31']]) {
    await p.fill('.reg-form .data-txt', '');
    await p.focus('.reg-form .data-txt');
    await p.keyboard.insertText(colado);
    const v = await lerCampo();
    checa(v.txt === txt && v.iso === iso, `${fuso}: colar "${colado}" → "${v.txt}" (ISO "${v.iso}"; esperado "${txt}" / "${iso}")`);
  }
  let v;
  // Calendário (input date): valor escolhido aparece no texto
  await p.evaluate(() => { const i = document.querySelector('.reg-form .data-iso'); i.value = '2024-02-29'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); });
  v = await lerCampo();
  checa(v.txt === '29/02/2024' && v.iso === '2024-02-29', `${fuso}: escolhido no calendário 29/02/2024 → texto "${v.txt}"`);
  // Texto apagado (Backspace) depois do calendário: ISO acompanha
  await p.click('.reg-form .data-txt'); await p.press('.reg-form .data-txt', 'End'); await p.press('.reg-form .data-txt', 'Backspace');
  v = await lerCampo();
  checa(v.iso === '', `${fuso}: apagar um dígito da data → ISO vazio ("${v.txt}" / "${v.iso}")`);
  // Sai do campo com data incompleta: o texto fica (a pessoa vê o que digitou) e o registro recusa
  await p.fill('.reg-form [name=cliente]', 'Cliente Datas'); await p.fill('.reg-form [name=referencia]', 'DT-' + fuso.length);
  await p.fill('.reg-form [name=total_pecas]', '2'); await p.fill('.reg-form [name=valor_peca]', '1,00');
  await digitar('31022024');
  const antes = await p.evaluate(async () => (await window.cc.cortes.pesquisar({ limite: 5000 })).length);
  await p.click('.reg-form button[type=submit]'); await p.waitForTimeout(400);
  const erro1 = await p.evaluate(() => { const e = document.querySelector('.reg-form .msg-erro'); return e && !e.hidden ? e.textContent : ''; });
  const depois1 = await p.evaluate(async () => (await window.cc.cortes.pesquisar({ limite: 5000 })).length);
  checa(/Data de entrada inválida/.test(erro1) && depois1 === antes, `${fuso}: 31/02/2024 recusado ("${erro1}")`);
  // 29/02/2024 é uma data válida, mas a entrada pode ser de no máximo 12 meses atrás (regra do produto, dez/2026).
  await digitar('29022024');
  await p.click('.reg-form button[type=submit]'); await p.waitForTimeout(400);
  const erro12 = await p.evaluate(() => { const e = document.querySelector('.reg-form .msg-erro'); return e && !e.hidden ? e.textContent : ''; });
  const depois12 = await p.evaluate(async () => (await window.cc.cortes.pesquisar({ limite: 5000 })).length);
  checa(/12 meses/.test(erro12) && depois12 === antes, `${fuso}: 29/02/2024 (mais de 12 meses) recusado ("${erro12}")`);
  // Data válida dentro dos 12 meses (40 dias atrás): lançada com essa data.
  const passado = await p.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 40); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); });
  await digitar(passado.split('-').reverse().join(''));
  await p.click('.reg-form button[type=submit]'); await p.waitForTimeout(700);
  const novo = await p.evaluate(async () => (await window.cc.cortes.pesquisar({ limite: 5000 })).find((c) => c.cliente === 'Cliente Datas'));
  checa(novo && novo.data_entrada === passado, `${fuso}: ${br(passado)} (40 dias atrás) lançado com data ${novo && novo.data_entrada}`);
  const ent = await lerCampo();
  checa(ent.iso === hojeLocal && ent.txt === br(hojeLocal), `${fuso}: depois de lançar, a data volta para hoje (${ent.txt})`);
  // Data futura (amanhã) é recusada
  const amanha = await p.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 1); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); });
  await p.fill('.reg-form [name=cliente]', 'Cliente Futuro'); await p.fill('.reg-form [name=referencia]', 'FUT');
  await p.fill('.reg-form [name=total_pecas]', '2'); await p.fill('.reg-form [name=valor_peca]', '1,00');
  await digitar(amanha.split('-').reverse().join(''));
  await p.click('.reg-form button[type=submit]'); await p.waitForTimeout(400);
  const erro2 = await p.evaluate(() => { const e = document.querySelector('.reg-form .msg-erro'); return e && !e.hidden ? e.textContent : ''; });
  checa(/depois de hoje/.test(erro2), `${fuso}: amanhã recusado ("${erro2}")`);
  await sair();

  // ---------- +1 mês para cada fim de mês ----------
  await abrirConta('mickael2254', 'mickael2254');
  await p.click('.aba[data-aba=clientes]');
  await p.waitForSelector('.tabela-linha[data-conta]');
  const conta = await p.evaluate(() => document.querySelector('.tabela-linha[data-conta]').dataset.conta);
  const hojeBr = await p.evaluate(() => window.UI.hojeBrasil());
  const anoBase = Number(hojeBr.slice(0, 4)) + 1; // sempre no futuro (base = pago_ate)
  const bases = [];
  for (let m = 1; m <= 12; m++) bases.push(new Date(Date.UTC(anoBase, m, 0)).toISOString().slice(0, 10)); // último dia de cada mês
  bases.push(`${anoBase}-01-30`, `${anoBase}-01-29`, '2028-01-31', '2028-02-29', '2028-02-28', '2027-02-28');
  async function definir(iso) {
    await p.click(`[data-chave="${conta}:mais"]`);
    await p.click('.opcao:has-text("Definir vencimento")');
    await p.fill('.modal [name=pago_ate] ~ .data-txt, .modal .data-txt', '');
    await p.type('.modal .data-txt', iso.split('-').reverse().join(''));
    await p.fill('.modal [name=senha_admin]', 'mickael2254');
    await p.click('.modal button[type=submit]');
    await p.waitForSelector('.modal', { state: 'detached' });
    await p.waitForTimeout(400);
  }
  for (const base of bases) {
    await definir(base);
    await p.click(`[data-chave="${conta}:mes"]`);
    const msg = await p.textContent('.modal .texto-modal');
    const prev = (/até (\d{2}\/\d{2}\/\d{4})/.exec(msg) || [])[1];
    await p.fill('.modal [name=senha_admin]', 'mickael2254');
    await p.click('.modal button[type=submit]');
    await p.waitForSelector('.modal', { state: 'detached' }); await p.waitForTimeout(400);
    const real = await p.evaluate(async (id) => (await window.cc.admin.clientes()).find((x) => (x.conta_id || x.id) === id).pago_ate, conta);
    const esperado = somarMesesNuvem(base > hojeBr ? base : hojeBr, 1);
    checa(prev === br(esperado) && real === esperado, `${fuso}: +1 mês de ${br(base)} → prévia ${prev}, gravado ${real && br(real)} (nuvem: ${br(esperado)})`);
  }
  // Date fields no modal "Definir vencimento": inválido não salva
  await p.click(`[data-chave="${conta}:mais"]`);
  await p.click('.opcao:has-text("Definir vencimento")');
  await p.fill('.modal .data-txt', ''); await p.type('.modal .data-txt', '30022027');
  await p.fill('.modal [name=senha_admin]', 'mickael2254');
  await p.click('.modal button[type=submit]'); await p.waitForTimeout(300);
  const e3 = await p.evaluate(() => { const e = document.querySelector('.modal .msg-erro'); return e && !e.hidden ? e.textContent : ''; });
  checa(/Data inválida/.test(e3), `${fuso}: vencimento 30/02/2027 recusado ("${e3}")`);
  await p.keyboard.press('Escape');
  await sair();

  checa(!erros.length, `${fuso}: sem erros no console${erros.length ? ': ' + erros.slice(0, 3).join(' | ') : ''}`);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    for (const fuso of ['America/Sao_Paulo', 'Pacific/Kiritimati', 'Etc/GMT+12']) await rodar(browser, fuso);
  } catch (e) { R.bug('exceção: ' + (e && e.stack || e)); }
  await browser.close();
  console.log(R.n ? `\n${R.n} BUG(s)` : '\nNenhum bug');
  process.exit(R.n ? 1 : 0);
})();
