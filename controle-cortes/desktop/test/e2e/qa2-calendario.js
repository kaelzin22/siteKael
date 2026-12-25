'use strict';
// QA2 — o ícone de calendário abre o seletor de data NATIVO? Captura a tela inteira do Xvfb (import -window root)
// porque o popup do seletor é uma janela à parte e não sai no screenshot da página.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa2-calendario.js
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const L = require('./qa2-lib');

const R = L.relatorio();
const USU = 'qa2cal' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';

function telaToda(amb, nome) {
  const arq = path.join(amb.dir, 'shots', nome + '.png');
  execFileSync('import', ['-window', 'root', arq]);
  return arq;
}
/** Diferença de pixels entre duas capturas da tela toda (região fora da janela do app conta como popup). */
function pixelsDiferentes(a, b) {
  try { execFileSync('compare', ['-metric', 'AE', '-fuzz', '5%', a, b, '/dev/null'], { stdio: 'pipe' }); return 0; }
  catch (e) { return Number(String(e.stderr).trim().split(' ')[0]) || -1; }
}

async function testarCalendario(amb, pc, seletorBotao, nome) {
  const w = pc.w;
  await w.waitForSelector(seletorBotao);
  const box = await (await w.$(seletorBotao)).boundingBox();
  // posição da janela na tela
  const jan = await pc.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentBounds());
  const antes = telaToda(amb, nome + '-antes');
  const isoAntes = await w.evaluate((s) => { const b = document.querySelector(s); const i = b.parentNode.querySelector('.data-iso'); return i.value; }, seletorBotao);
  // Clique REAL do mouse no centro do ícone (o que o usuário faz)
  await w.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await L.esperar(900);
  const depois = telaToda(amb, nome + '-depois');
  const dif = pixelsDiferentes(antes, depois);
  const focado = await w.evaluate(() => document.activeElement && (document.activeElement.className + '/' + document.activeElement.type));
  console.log(`${nome}: ícone em (${Math.round(box.x)},${Math.round(box.y)}) janela ${JSON.stringify(jan)} | pixels diferentes=${dif} | foco=${focado}`);
  // Pressiona Enter para escolher a data destacada (hoje) e Esc para fechar
  await w.keyboard.press('Escape');
  await L.esperar(300);
  return { dif, antes, depois, isoAntes };
}

(async () => {
  const amb = L.criarAmbiente('calendario');
  await L.iniciarNuvem(amb);
  let A;
  try {
    A = await L.abrir(amb, 'A', { largura: 1300, altura: 820 });
    await A.app.evaluate(({ BrowserWindow }) => { const j = BrowserWindow.getAllWindows()[0]; j.setPosition(0, 0); j.focus(); });
    await L.registrarUI(A, 'Calendario QA2', USU, SENHA);
    await L.esperarFase(A, 'pagamento');
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Ana');
    await L.esperar(800);

    // 1) Home: data de entrada
    const r1 = await testarCalendario(amb, A, '.painel-registro .data-cal', 'home');
    if (r1.dif > 2000) R.ok(`Home: clicar no ícone abre o calendário (${r1.dif} px mudaram na tela) → ${r1.depois}`);
    else R.bug(`Home: clicar no ícone do calendário NÃO abriu o seletor (${r1.dif} px mudaram) → ${r1.depois}`);

    // teclado: Tab até o botão e Enter
    await A.w.focus('.painel-registro .data-cal');
    const antesK = telaToda(amb, 'home-teclado-antes');
    await A.w.keyboard.press('Enter');
    await L.esperar(900);
    const depoisK = telaToda(amb, 'home-teclado-depois');
    const difK = pixelsDiferentes(antesK, depoisK);
    if (difK > 2000) R.ok(`Home: Enter no botão do calendário abre o seletor (${difK} px)`); else R.bug(`Home: Enter no botão do calendário não abriu (${difK} px) → ${depoisK}`);
    await A.w.keyboard.press('Escape');

    // escolher uma data pelo seletor: abre e confirma com Enter → o texto dd/mm/aaaa deve continuar válido
    await A.w.fill('.painel-registro .data-txt', '');
    await A.w.type('.painel-registro .data-txt', '01022024');
    const v = await A.w.evaluate(() => [document.querySelector('.painel-registro .data-txt').value, document.querySelector('.painel-registro .data-iso').value]);
    if (v[0] === '01/02/2024' && v[1] === '2024-02-01') R.ok('digitar 01022024 → 01/02/2024 (ISO 2024-02-01)'); else R.bug('máscara da data: ' + JSON.stringify(v));

    // A entrada pode ser de no máximo 12 meses atrás (regra do produto, dez/2026): lança com a data de hoje.
    await A.w.evaluate(() => window.UI.definirData(document.querySelector('.painel-registro .data-iso'), window.UI.hoje()));
    // 2) Dar baixa (modal)
    await A.w.fill('[name=cliente]', 'Cal Cliente'); await A.w.fill('[name=referencia]', 'CAL-1');
    await A.w.fill('[name=total_pecas]', '3'); await A.w.fill('[name=valor_peca]', '1,00');
    await A.w.keyboard.press('Escape');
    await A.w.click('button:has-text("Registrar entrada")');
    await A.w.waitForSelector('.mov-linha:has-text("Cal Cliente")');
    await A.w.click('.mov-linha:has-text("Cal Cliente")');
    await L.esperar(500);
    // A baixa é sempre no dia do clique (regra do produto, dez/2026): o detalhe não tem data nem calendário na baixa.
    const temCal = await A.w.$('.modal .caixa-baixa .data-cal, .modal .caixa-baixa input');
    if (!temCal && (await A.w.$('.modal button:has-text("Dar baixa")'))) R.ok('Modal "Dar baixa": sem campo de data (baixa no dia do clique)'); else R.bug('Modal "Dar baixa": ainda tem campo/calendário de data');
    // Escape fecha o popup e talvez o modal; garante o modal aberto
    if (!(await A.w.$('.modal'))) { await A.w.click('.mov-linha:has-text("Cal Cliente")'); await L.esperar(400); }
    // 3) Editar (modal)
    await A.w.click('.modal button:has-text("Editar")');
    await L.esperar(500);
    const r3 = await testarCalendario(amb, A, '.modal .form-corte-editar .data-cal', 'editar');
    if (r3.dif > 2000) R.ok(`Modal "Editar corte": ícone abre o calendário (${r3.dif} px)`); else R.bug(`Modal "Editar corte": ícone NÃO abriu (${r3.dif} px) → ${r3.depois}`);
    console.log('ERROS:', A.erros);
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
    if (A) await L.foto(amb, A, 'falha');
  } finally {
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
