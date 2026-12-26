'use strict';
// QA15 — Enter SEGURADO (repetição automática do teclado) num botão que abre uma confirmação.
// O 1º Enter abre a confirmação com o foco no botão de confirmar; a repetição do mesmo Enter (a pessoa ainda não soltou
// a tecla) caía nesse botão e CONFIRMAVA sozinha: excluía o corte, excluía o perfil, desconectava o computador.
// Um Enter de verdade (soltou e apertou de novo) continua confirmando.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa15-repeticao.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa15r' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const amb = L.criarAmbiente('qa15-repeticao');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Repeticao QA15', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    const t = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, t);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, t);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Bia' }, t);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Caio' }, t);
    // Outros dois computadores na conta (para "Remover" em Computadores).
    await L.entrarApi(amb, U, SENHA, 'PC-VELHO');
    await L.entrarApi(amb, U, SENHA, 'PC-OUTRO');
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768 });
    const w = P.w;
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    await L.tornarPrincipal(P, U, SENHA); // QA 17: só o computador principal vê e remove os outros
    const hoje = await w.evaluate(() => window.UI.hoje());
    await w.evaluate(async (d) => {
      for (let i = 1; i <= 4; i++) await window.cc.cortes.criar({ cliente: 'Hotel Mar', referencia: 'RP-' + i, total_pecas: i, valor_peca_centavos: 100, data_entrada: d, observacao: '' });
    }, hoje);
    const vivos = () => w.evaluate(async () => (await window.cc.cortes.pesquisar({ limite: 500 })).length);

    // Enter segurado: keydown, keydown repetido (repeat: true), keyup.
    async function enterSegurado() {
      await w.keyboard.down('Enter');
      await L.esperar(350); // a repetição do Windows começa ~0,5 s depois e vem a cada ~30 ms; aqui uma basta
      await w.keyboard.down('Enter'); // Playwright manda repeat: true (a tecla não foi solta)
      await L.esperar(80);
      await w.keyboard.down('Enter');
      await w.keyboard.up('Enter');
      await L.esperar(500);
    }

    // ---------- 1) Detalhe do corte: Enter segurado em "Excluir" ----------
    await w.click('.aba[data-aba=pesquisa]');
    await w.waitForSelector('.tab-pesquisa .tabela-linha:has-text("RP-4")');
    await w.click('.tab-pesquisa .tabela-linha:has-text("RP-4")');
    await w.waitForSelector('.modal button:has-text("Excluir")');
    await L.esperar(250);
    await w.focus('.modal button:has-text("Excluir")');
    const a1 = await vivos();
    await enterSegurado();
    const d1 = await vivos();
    const conf1 = await w.evaluate(() => !!document.querySelector('.modal-perigo'));
    R[d1 === a1 ? 'ok' : 'bug'](`detalhe → Enter segurado em "Excluir": ${a1} → ${d1} cortes (confirmação ${conf1 ? 'aberta, esperando' : 'fechada'})`);
    // Um Enter novo (soltou e apertou) confirma: a confirmação continua funcionando pelo teclado.
    if (conf1) {
      await w.keyboard.press('Enter');
      await L.esperar(600);
      const e1 = await vivos();
      R[e1 === a1 - 1 ? 'ok' : 'bug'](`Enter de novo na confirmação exclui: ${a1} → ${e1}`);
    }
    while (await w.evaluate(() => window.UI.temModalAberto())) { await w.keyboard.press('Escape'); await L.esperar(250); }

    // ---------- 2) Configurações → Perfis: Enter segurado em "Excluir" de um perfil ----------
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfil-linha:has-text("Caio")');
    await w.focus('.perfil-linha:has-text("Caio") button:has-text("Excluir")');
    await enterSegurado();
    const perfis = await w.$$eval('.perfil-linha strong', (l) => l.map((x) => x.textContent));
    R[perfis.includes('Caio') ? 'ok' : 'bug'](`Perfis → Enter segurado em "Excluir" (Caio): perfis ${JSON.stringify(perfis)}`);
    while (await w.evaluate(() => window.UI.temModalAberto())) { await w.keyboard.press('Escape'); await L.esperar(250); }

    // ---------- 3) Configurações → Computadores: Enter segurado em "Remover" ----------
    await w.click('.config-item[data-secao=computadores]');
    await w.waitForSelector('.aparelho:has-text("PC-VELHO") button:has-text("Remover")');
    await w.focus('.aparelho:has-text("PC-VELHO") button:has-text("Remover")');
    await enterSegurado();
    const nomes = (await L.aparelhosDaConta(amb, U)).map((x) => x.nome); // QA 17: só o principal vê todos pela conta
    R[Array.isArray(nomes) && nomes.includes('PC-VELHO') ? 'ok' : 'bug'](`Computadores → Enter segurado em "Remover" (PC-VELHO): na nuvem ${JSON.stringify(nomes)}`);
    while (await w.evaluate(() => window.UI.temModalAberto())) { await w.keyboard.press('Escape'); await L.esperar(250); }

    // ---------- 4) Home: Enter segurado no formulário não registra duas vezes ----------
    await w.click('.aba[data-aba=home]');
    await w.waitForSelector('form.reg-form');
    await L.esperar(200);
    await w.fill('.reg-form [name=cliente]', 'Loja Bela');
    await w.fill('.reg-form [name=referencia]', 'RP-HOME');
    await w.fill('.reg-form [name=total_pecas]', '5');
    await w.fill('.reg-form [name=valor_peca]', '1,00');
    await w.focus('.reg-form [name=referencia]');
    const a4 = await vivos();
    await enterSegurado();
    const d4 = await vivos();
    R[d4 === a4 + 1 ? 'ok' : 'bug'](`Home → Enter segurado no formulário: ${a4} → ${d4} cortes (registra 1)`);
    await L.foto(amb, P, 'fim');
  } catch (e) {
    R.bug('ERRO NO SCRIPT: ' + (e.stack || e).toString().slice(0, 800));
  } finally {
    if (P) P.erros.forEach((e) => R.bug('console/erro: ' + e));
    amb.log.forEach((e) => R.bug(e));
    await L.encerrarTudo(amb);
    const b = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n== ${R.linhas.length - b} ok/info, ${b} bug(s) ==`);
    process.exit(b ? 1 : 0);
  }
})();
