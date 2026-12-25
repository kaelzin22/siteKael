'use strict';
// QA14 — clique duplo (costume do Windows: "abrir" = dois cliques) numa linha ou num círculo que abre um modal.
// O 1º clique abre o modal na hora; o 2º clique cai DENTRO do modal novo (no que estiver naquele ponto) ou no fundo
// escuro (que fecha o modal). Antes: dois cliques numa linha da Pesquisa podiam DAR BAIXA no corte (o 2º clique caía
// no botão "Dar baixa" do detalhe) e, fora da caixa do modal, o detalhe / a senha da conta abria e fechava sozinho.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa14-duplo.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa14d' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const amb = L.criarAmbiente('qa14-duplo');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Duplo QA14', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    const t = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, t);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, t);
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768 });
    const w = P.w;
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    const hoje = await w.evaluate(() => window.UI.hoje());
    await w.evaluate(async (d) => {
      for (let i = 1; i <= 30; i++) await window.cc.cortes.criar({ cliente: 'Cliente ' + (i % 4), referencia: 'DP-' + i, total_pecas: i, valor_peca_centavos: 150, data_entrada: d, observacao: '' });
    }, hoje);
    const emEstoque = () => w.evaluate(async () => (await window.cc.cortes.pesquisar({ status: 'estoque', limite: 500 })).length);

    // ---------- 1) Pesquisa: dois cliques numa linha no ponto onde fica o "Dar baixa" do detalhe ----------
    await w.click('.aba[data-aba=pesquisa]');
    await w.waitForSelector('.tab-pesquisa .tabela-linha:has-text("DP-30")');
    await w.click('.tab-pesquisa .tabela-linha >> nth=0');
    await w.waitForSelector('.modal button:has-text("Dar baixa")');
    await L.esperar(250); // animação
    const alvo = await w.$eval('.modal button:has-text("Dar baixa")', (b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await w.keyboard.press('Escape');
    await L.esperar(300);
    // Linha da lista que está debaixo desse ponto (rola a lista até ter uma).
    let linha = null;
    for (let i = 0; i < 20 && !linha; i++) {
      linha = await w.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        const l = el && el.closest('.tab-pesquisa .tabela-linha');
        return l ? l.querySelector('span:nth-child(3)').textContent : null;
      }, alvo);
      if (!linha) { await w.mouse.move(alvo.x, alvo.y); await w.mouse.wheel(0, 60); await L.esperar(150); }
    }
    R.info(`ponto do "Dar baixa": ${Math.round(alvo.x)},${Math.round(alvo.y)} · linha debaixo dele: ${linha}`);
    const antes = await emEstoque();
    await w.mouse.dblclick(alvo.x, alvo.y);
    await L.esperar(600);
    const depois = await emEstoque();
    const aberto1 = await w.evaluate(() => window.UI.temModalAberto());
    if (!linha) R.info('nenhuma linha no ponto do botão (tela pequena?) — teste 1 não aplicável');
    else if (depois === antes) R.ok(`dois cliques na linha ${linha}: nenhuma baixa (${depois} em estoque), detalhe ${aberto1 ? 'aberto' : 'fechado'}`);
    else R.bug(`dois cliques na linha ${linha} DERAM BAIXA sem querer (${antes} → ${depois} em estoque)`);
    if (linha && !aberto1) R.bug('dois cliques na linha: o detalhe abriu e fechou');
    await w.keyboard.press('Escape'); await L.esperar(300);

    // ---------- 2) dois cliques na linha FORA da caixa do modal (coluna da esquerda) ----------
    const r2 = await w.$eval('.tab-pesquisa .tabela-linha >> nth=2', (l) => { const r = l.getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; });
    await w.mouse.dblclick(r2.x, r2.y);
    await L.esperar(500);
    const aberto2 = await w.evaluate(() => window.UI.temModalAberto());
    R[aberto2 ? 'ok' : 'bug'](`dois cliques na linha (lado esquerdo, fora do modal): detalhe ${aberto2 ? 'continua aberto' : 'abriu e FECHOU sozinho'}`);
    await w.keyboard.press('Escape'); await L.esperar(300);

    // ---------- 3) Home: dois cliques numa linha de "Últimos lançamentos" ----------
    await w.click('.aba[data-aba=home]');
    await w.waitForSelector('.mov-linha');
    const r3 = await w.$eval('.mov-linha >> nth=0', (l) => { l.scrollIntoView({ block: 'center' }); const r = l.getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; });
    await w.mouse.dblclick(r3.x, r3.y);
    await L.esperar(500);
    const aberto3 = await w.evaluate(() => window.UI.temModalAberto());
    R[aberto3 ? 'ok' : 'bug'](`Home: dois cliques numa linha: detalhe ${aberto3 ? 'continua aberto' : 'abriu e FECHOU sozinho'}`);
    // Um clique simples depois (fora da caixa) continua fechando o modal.
    await L.esperar(700);
    await w.mouse.click(15, 400);
    await L.esperar(400);
    const fechouFora = !(await w.evaluate(() => window.UI.temModalAberto()));
    R[fechouFora ? 'ok' : 'bug']('clique simples no fundo escuro continua fechando o detalhe');
    if (!fechouFora) { await w.keyboard.press('Escape'); await L.esperar(300); }

    // ---------- 4) Detalhe: o "Dar baixa" funciona com UM clique logo depois de abrir ----------
    const id4 = await w.evaluate(async () => (await window.cc.cortes.pesquisar({ status: 'estoque', limite: 1 }))[0].id);
    await w.click(`.mov-linha[data-chave="entrada:${id4}"]`);
    await w.waitForSelector('.modal button:has-text("Dar baixa")');
    const a4 = await emEstoque();
    await w.click('.modal button:has-text("Dar baixa")');
    await w.waitForSelector('.modal', { state: 'detached' });
    const d4 = await emEstoque();
    R[d4 === a4 - 1 ? 'ok' : 'bug'](`um clique em "Dar baixa" logo depois de abrir: ${a4} → ${d4} em estoque`);

    // ---------- 4b) clique duplo de verdade DENTRO do modal continua valendo (selecionar uma palavra) ----------
    await w.click(`.mov-linha[data-chave="entrada:${id4}"]`);
    await w.waitForSelector('.modal button:has-text("Editar")');
    await w.click('.modal button:has-text("Editar")');
    await w.waitForSelector('.modal [name=cliente]');
    await L.esperar(700);
    await w.dblclick('.modal [name=cliente]', { position: { x: 60, y: 10 } });
    const sel = await w.evaluate(() => { const i = document.querySelector('.modal [name=cliente]'); return i.value.slice(i.selectionStart, i.selectionEnd); });
    R[sel ? 'ok' : 'bug'](`clique duplo dentro do modal seleciona a palavra ("${sel}")`);
    await w.keyboard.press('Escape'); await L.esperar(300);
    if (await w.evaluate(() => window.UI.temModalAberto())) { await w.keyboard.press('Escape'); await L.esperar(300); }

    // ---------- 5) Tela inicial: dois cliques no círculo da conta ----------
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(P, 'inicial');
    await w.waitForSelector(`.perfil-circulo[data-usuario="${U}"]`);
    const r5 = await w.$eval(`.perfil-circulo[data-usuario="${U}"]`, (b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 12 }; });
    await w.mouse.dblclick(r5.x, r5.y);
    await L.esperar(500);
    const aberto5 = await w.evaluate(() => !!document.querySelector('.modal-login') && window.UI.temModalAberto());
    const foco5 = await w.evaluate(() => document.activeElement && document.activeElement.name);
    R[aberto5 ? 'ok' : 'bug'](`dois cliques no círculo da conta: pedido de senha ${aberto5 ? 'continua aberto (foco em ' + foco5 + ')' : 'abriu e FECHOU sozinho'}`);
    await L.foto(amb, P, 'circulo-duplo');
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
