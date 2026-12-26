'use strict';
// QA13 — confirma no app REAL o que a leitura linha a linha do renderer apontou:
//  1) Estoque → "Por cliente": o núcleo junta "Hotel Mar" e "hotel mar" num grupo só (nome do 1º corte). Dando baixa
//     no corte que dava o nome ao grupo, o filtro escolhido não pode sumir (a lista voltava a mostrar todos).
//  2) Home: aviso de "já existe em estoque" com o cliente digitado com espaço duplo ("Loja  Bela") — o núcleo grava
//     "Loja Bela" (espaços juntados), então o aviso tem de aparecer.
//  2b) Home/Pesquisa: o foco automático no 1º campo (50 ms depois) não tira o foco de um campo que a pessoa já clicou.
//  3) Números grandes de dias (vencimento 31/12/2999) com separador de milhar como o resto do app ("faltam 356.000 dias").
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa13-leitura.js
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'qa13l' + suf;
const SENHA = 'senha123', ADM = 'mickael2254';

(async () => {
  const amb = L.criarAmbiente('qa13-leitura');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    P = await L.abrir(amb, 'P');
    const w = P.w;
    await L.registrarUI(P, 'Conta QA13', U, SENHA);
    await L.esperarFase(P, 'pagamento');
    await w.waitForSelector('button:has-text("Simular pagamento (teste)")');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(P, 'Ana');
    await w.waitForSelector('form.reg-form');

    // ---------- dados ----------
    const hoje = await w.evaluate(() => window.UI.hoje());
    await w.evaluate(async (d) => {
      const c = (cliente, referencia) => window.cc.cortes.criar({ cliente, referencia, total_pecas: 10, valor_peca_centavos: 100, data_entrada: d, observacao: '' });
      await c('Hotel Mar', 'R-1'); // dá o nome ao grupo
      await c('hotel mar', 'R-2');
      await c('Loja Bela', 'Z-9');
    }, hoje);

    // ---------- 1) filtro por cliente com nomes que só diferem em maiúsculas ----------
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.porcli-linha');
    const grupos = await w.$$eval('.porcli-linha .porcli-nome', (l) => l.map((x) => x.textContent));
    R.info('grupos: ' + JSON.stringify(grupos));
    await w.click('.porcli-linha:has-text("Hotel Mar")');
    await w.waitForFunction(() => document.querySelectorAll('.tab-estoque .tabela-linha').length === 2);
    await w.click('.tab-estoque .tabela-linha:has-text("R-1")');
    await w.waitForSelector('.modal button:has-text("Dar baixa")');
    await w.click('.modal button:has-text("Dar baixa")');
    await w.waitForSelector('.modal', { state: 'detached' });
    await L.esperar(800);
    const depois = await w.evaluate(() => ({
      filtro: !document.querySelector('.filtro-ativo').hidden,
      titulo: document.querySelector('.tab-estoque').closest('.cartao').querySelector('h2').textContent,
      linhas: [...document.querySelectorAll('.tab-estoque .tabela-linha')].map((x) => x.textContent.replace(/\s+/g, ' ').slice(0, 40)),
      sel: [...document.querySelectorAll('.porcli-linha.sel')].map((x) => x.textContent.slice(0, 20)),
    }));
    if (depois.filtro && depois.linhas.length === 1 && /R-2/.test(depois.linhas[0]) && depois.sel.length === 1) R.ok('baixa no corte que dava nome ao grupo: filtro continua (' + depois.titulo + ')');
    else R.bug('baixa no corte que dava nome ao grupo: filtro perdido ' + JSON.stringify(depois));

    // ---------- 2) aviso de duplicado com espaço duplo ----------
    await w.click('.aba[data-aba=home]');
    await w.waitForSelector('form.reg-form');
    await L.esperar(200);
    await w.fill('form.reg-form [name=cliente]', 'Loja  Bela');
    await w.keyboard.press('Escape');
    await w.fill('form.reg-form [name=referencia]', 'Z-9');
    await L.esperar(1000);
    const aviso = await w.evaluate(() => !document.querySelector('.reg-aviso').hidden);
    R[aviso ? 'ok' : 'bug']('Home: "Loja  Bela" (espaço duplo) + Z-9 ' + (aviso ? 'mostra' : 'NÃO mostra') + ' o aviso de corte já em estoque');
    await w.click('button:has-text("Limpar campos")');

    // ---------- 2b) foco: a pessoa já clicou num campo antes do foco automático (50 ms) ----------
    for (const [aba, campo] of [['pesquisa', 'referencia'], ['home', 'valor_peca']]) {
      await w.evaluate(([a, c]) => { window.UI.app.irPara(a); document.querySelector(`#conteudo [name=${c}]`).focus(); }, [aba, campo]);
      await L.esperar(300);
      const ativo = await w.evaluate(() => document.activeElement && document.activeElement.name);
      R[ativo === campo ? 'ok' : 'bug'](`${aba}: campo clicado logo ao abrir mantém o foco (foco em "${ativo}")`);
    }

    // ---------- 3) dias com separador de milhar ----------
    const r = await L.admin(amb, 'definir_vencimento', U, { pago_ate: '2999-12-31' });
    R.info('admin definir_vencimento: ' + r.status);
    await w.click('.sync');
    await L.esperar(2500);
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=assinatura]');
    await w.waitForSelector('.contagem-txt strong');
    await L.esperar(300); await L.foto(amb, P, 'assinatura-2999');
    const cont = await w.evaluate(() => [document.querySelector('.contagem-num').textContent, document.querySelector('.contagem-txt strong').textContent]);
    R[/^\d{1,3}(\.\d{3})+$/.test(cont[0]) && /Faltam \d{1,3}(\.\d{3})+ dias/.test(cont[1]) ? 'ok' : 'bug']('Assinatura com 2999: ' + JSON.stringify(cont));
    await w.click('button:has-text("Pagar agora")');
    await L.esperarFase(P, 'pagamento');
    await w.waitForSelector('.pag-dias');
    const pd = await w.textContent('.pag-dias');
    R[/faltam \d{1,3}(\.\d{3})+ dias/.test(pd) ? 'ok' : 'bug']('Pagar mensalidade com 2999: "' + pd + '"');
    await w.click('button:has-text("Voltar ao sistema")');
    await L.esperarFase(P, 'app');

    // Admin: a linha da conta
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(P, 'inicial');
    await L.entrarUI(P, ADM, ADM);
    await L.escolherPerfil(P, 'Admin');
    await w.click('.aba[data-aba=clientes]');
    const linha = `.tab-clientes .tabela-linha:has-text("@${U}")`;
    await w.waitForSelector(linha);
    const txt = (await w.textContent(linha + ' .cel-2l')).replace(/\s+/g, ' ');
    R[/faltam \d{1,3}(\.\d{3})+ dias/.test(txt) ? 'ok' : 'bug']('Clientes com 2999: "' + txt + '"');
    await L.foto(amb, P, 'clientes-2999');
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
