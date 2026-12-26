'use strict';
// QA14 — sondas da leitura do renderer no app REAL:
//  1) Configurações → Perfis: cada perfil mostra "Criado em dd/mm/aaaa" (a nuvem manda criado_em; a demonstração mostra),
//     no dia DESTE computador (o app roda num fuso em que o dia local é outro que o dia em UTC agora).
//  2) Estoque → "Por cliente": dois cliques num cliente (costume do Windows) deixam o cliente escolhido (antes o 2º
//     clique desfazia a escolha e a lista voltava a mostrar todos).
//  3) Home: Enter com a lista de sugestões do Cliente aberta registra e a lista não fica aberta sobre o campo vazio.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa14-telas.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa14t' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const amb = L.criarAmbiente('qa14-telas');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Telas QA14', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    const t = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, t);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, t);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Bruno' }, t);
    // Fuso em que o dia local agora é diferente do dia em UTC (criado_em vem em UTC).
    const TZ = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768, env: { TZ } });
    R.info('fuso do app: ' + TZ);
    const w = P.w;
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    const hoje = await w.evaluate(() => window.UI.hoje());
    await w.evaluate(async (d) => {
      for (let i = 1; i <= 6; i++) await window.cc.cortes.criar({ cliente: ['Hotel Mar', 'Pousada Sol', 'Loja Bela'][i % 3], referencia: 'TL-' + i, total_pecas: i, valor_peca_centavos: 100, data_entrada: d, observacao: '' });
    }, hoje);

    // ---------- 1) Configurações → Perfis ----------
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfil-linha');
    const linhas = await w.$$eval('.perfil-linha-txt span', (l) => l.map((x) => x.textContent));
    const hojeBr = await w.evaluate(() => new Date().toLocaleDateString('pt-BR'));
    R.info('dia neste computador: ' + hojeBr + ' · dia em UTC: ' + new Date().toISOString().slice(0, 10));
    R[linhas.length && linhas.every((x) => x === 'Criado em ' + hojeBr) ? 'ok' : 'bug']('Configurações → Perfis: ' + JSON.stringify(linhas));
    // Depois de criar e renomear, a data continua (a lista vem do cache local).
    await w.click('button:has-text("Criar perfil")');
    await w.fill('.modal [name=nome]', 'Carla');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Carla")');
    await w.click('.perfil-linha:has-text("Bruno") button:has-text("Renomear")');
    await w.fill('.modal [name=nome]', 'Bruno Lima');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Bruno Lima")');
    await L.esperar(300);
    const linhas2 = await w.$$eval('.perfil-linha-txt span', (l) => l.map((x) => x.textContent));
    R[linhas2.length === 3 && linhas2.every((x) => x === 'Criado em ' + hojeBr) ? 'ok' : 'bug']('Perfis depois de criar/renomear: ' + JSON.stringify(linhas2));

    // ---------- 2) Estoque → dois cliques num cliente ----------
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.porcli-linha:has-text("Pousada Sol")');
    await w.dblclick('.porcli-linha:has-text("Pousada Sol")');
    await L.esperar(600);
    const e2 = await w.evaluate(() => ({
      sel: [...document.querySelectorAll('.porcli-linha.sel')].map((x) => x.querySelector('.porcli-nome').textContent),
      linhas: document.querySelectorAll('.tab-estoque .tabela-linha').length,
      titulo: document.querySelector('.tab-estoque').closest('.cartao').querySelector('h2').textContent,
    }));
    R[e2.sel.length === 1 && e2.linhas === 2 ? 'ok' : 'bug']('Estoque: dois cliques em "Pousada Sol" → ' + JSON.stringify(e2));
    // Dois cliques separados (um depois do outro, com pausa) continuam desmarcando.
    await w.click('.porcli-linha:has-text("Pousada Sol")');
    await L.esperar(800);
    const e3 = await w.evaluate(() => document.querySelectorAll('.porcli-linha.sel').length);
    R[e3 === 0 ? 'ok' : 'bug']('Estoque: um clique depois (pausa) desmarca o cliente (' + e3 + ' marcado)');

    // ---------- 3) Home: Enter com a lista de sugestões aberta ----------
    await w.click('.aba[data-aba=home]');
    await w.waitForSelector('form.reg-form');
    await L.esperar(200);
    await w.fill('form.reg-form [name=referencia]', 'AU-1');
    await w.fill('form.reg-form [name=total_pecas]', '3');
    await w.fill('form.reg-form [name=valor_peca]', '1,00');
    await w.click('form.reg-form [name=cliente]');
    await w.keyboard.type('Hotel');
    await w.waitForSelector('.auto-lista:not([hidden]) li');
    await L.esperar(100);
    const listaAntes = await w.evaluate(() => !document.querySelector('form.reg-form .auto-lista').hidden);
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => document.querySelector('form.reg-form [name=cliente]').value === '');
    await L.esperar(300);
    const a3 = await w.evaluate(() => ({ aberta: !document.querySelector('form.reg-form .auto-lista').hidden, itens: [...document.querySelectorAll('form.reg-form .auto-lista li')].map((x) => x.textContent), foco: document.activeElement.name }));
    R.info('lista aberta antes do Enter: ' + listaAntes);
    R[!a3.aberta ? 'ok' : 'bug']('Home: depois de registrar com Enter no Cliente, lista de sugestões ' + JSON.stringify(a3));
    await L.foto(amb, P, 'home-auto');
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
