'use strict';
// QA15 — clique duplo (costume do Windows) nas opções da tela inicial que TROCAM a tela debaixo do ponteiro:
// "Criar conta" / "Entrar" (boas-vindas), "Entrar em outra conta" / "Criar conta nova" (círculo "+"), os links
// "Entrar" / "Criar conta" dos formulários e "Voltar". O 2º clique não pode agir na tela nova (trocar de tela de novo,
// clicar num botão dela). Mede o que fica debaixo do ponteiro e confere a tela e o foco depois dos dois cliques.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa15-inicial.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa15i' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const amb = L.criarAmbiente('qa15-inicial');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Inicial QA15', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, reg.corpo.access_token);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, reg.corpo.access_token);
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768 });
    const w = P.w;
    const tela = () => w.evaluate(() => {
      const h = document.querySelector('.auth-cartao h2, .perfis-meio h1');
      const m = window.UI.temModalAberto() ? (document.querySelector('.modal h2') || {}).textContent : null;
      return (h ? h.textContent : '?') + (m ? ' + modal "' + m + '"' : '');
    });
    const centro = (sel) => w.$eval(sel, (b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    async function duplo({ x, y }, intervalo) {
      await w.mouse.move(x, y);
      await w.mouse.down({ clickCount: 1 }); await w.mouse.up({ clickCount: 1 });
      await L.esperar(intervalo);
      await w.mouse.down({ clickCount: 2 }); await w.mouse.up({ clickCount: 2 });
      await L.esperar(600);
    }
    // Mede o que fica no ponto depois de UM clique (a tela nova) e volta; depois faz o clique duplo.
    async function caso(nome, preparar, sel, esperado) {
      for (const intervalo of [60, 250]) {
        await preparar();
        const p = await centro(sel);
        await duplo(p, intervalo);
        const t = await tela();
        const foco = await w.evaluate(() => { const a = document.activeElement; return a ? (a.name || a.className || a.tagName) : null; });
        R[t === esperado ? 'ok' : 'bug'](`${nome} (2 cliques, ${intervalo} ms) → tela "${t}" (esperado "${esperado}"), foco ${foco}`);
      }
    }
    const boasVindas = async () => {
      while (await w.evaluate(() => window.UI.temModalAberto())) { await w.keyboard.press('Escape'); await L.esperar(250); }
      await w.evaluate(() => window.UI.app.mostrarInicial()); await w.waitForSelector('.opcao, .perfil-circulo'); await L.esperar(300);
    };

    // ---------- Boas-vindas (nenhuma conta neste computador) ----------
    await caso('Boas-vindas → "Criar conta"', boasVindas, '.opcao:has-text("Criar conta")', 'Criar conta');
    await caso('Boas-vindas → "Entrar"', boasVindas, '.opcao:has-text("Entrar")', 'Entrar');
    await caso('Criar conta → link "Entrar"', async () => { await boasVindas(); await w.click('.opcao:has-text("Criar conta")'); await L.esperar(300); }, '.auth-troca .link', 'Entrar');
    await caso('Entrar → link "Criar conta"', async () => { await boasVindas(); await w.click('.opcao:has-text("Entrar")'); await L.esperar(300); }, '.auth-troca .link', 'Criar conta');
    await caso('Entrar → "Voltar"', async () => { await boasVindas(); await w.click('.opcao:has-text("Entrar")'); await L.esperar(300); }, '.link-voltar', 'Bem-vindo');

    // ---------- Com uma conta salva: círculo "+" → opções ----------
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    await w.click('.barra-perfil'); await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(P, 'inicial');
    const contas = async () => { await boasVindas(); await w.click('.perfil-mais'); await w.waitForSelector('.modal .opcao'); await L.esperar(300); };
    await caso('"+" → "Entrar em outra conta"', contas, '.modal .opcao:has-text("Entrar em outra conta")', 'Entrar');
    await caso('"+" → "Criar conta nova"', contas, '.modal .opcao:has-text("Criar conta nova")', 'Criar conta');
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
