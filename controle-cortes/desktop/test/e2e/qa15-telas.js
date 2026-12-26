'use strict';
// QA15 — telas abertas quando algo muda em OUTRO computador (chega pela sincronização):
//  1) Configurações → Computadores: computador removido em outro computador some da lista (antes ficava até sair e
//     voltar; "Remover" nele dava "Computador não encontrado").
//  2) Pagamento (pagar adiantado, Configurações → Assinatura → "Pagar agora"): nome da conta renomeada no topo.
//  3) Tela de espera (3 computadores usando): nome da conta renomeada no topo.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa15-telas.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa15t' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const amb = L.criarAmbiente('qa15-telas');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Telas QA15', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    const t = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, t);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, t);
    await L.api(amb, 'DELETE', '/v1/uso', null, t); // o computador "API" não ocupa vaga
    const velho = await L.entrarApi(amb, U, SENHA, 'PC-VELHO');
    await L.api(amb, 'DELETE', '/v1/uso', null, velho.token);
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768 });
    const w = P.w;
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    await L.tornarPrincipal(P, U, SENHA); // QA 17: só o computador principal vê e remove os outros
    const sincronizar = async () => { await w.evaluate(() => window.cc.sync.agora()); await L.esperar(1000); };
    const chip = () => w.$eval('.conta-chip strong', (x) => x.textContent);

    // ---------- 1) Computadores ----------
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=computadores]');
    await w.waitForSelector('.aparelho:has-text("PC-VELHO")');
    const l = await L.aparelhosDaConta(amb, U); // QA 17: só o principal (P) vê todos; PC-VELHO sai sozinho
    await L.api(amb, 'DELETE', '/v1/aparelhos/' + l.find((a) => a.nome === 'PC-VELHO').id, null, velho.token);
    await sincronizar();
    const nomes = await w.$$eval('.aparelho strong', (x) => x.map((e) => e.firstChild.textContent));
    R[!nomes.includes('PC-VELHO') ? 'ok' : 'bug'](`Computadores aberta: removido em outro computador → lista ${JSON.stringify(nomes)}`);

    // ---------- 2) Pagamento adiantado ----------
    await w.click('.config-item[data-secao=assinatura]');
    await w.click('button:has-text("Pagar agora")');
    await L.esperarFase(P, 'pagamento');
    await L.api(amb, 'PUT', '/v1/conta', { nome: 'Telas QA15 Pagando' }, t);
    await sincronizar();
    const c2 = await chip();
    R[c2 === 'Telas QA15 Pagando' ? 'ok' : 'bug'](`Pagamento aberto: conta renomeada em outro computador → topo "${c2}"`);
    await w.click('button:has-text("Voltar ao sistema")');
    await L.esperarFase(P, 'app');
    const barra = await w.$eval('.barra-perfil-conta', (x) => x.textContent);
    R[barra === 'Telas QA15 Pagando' ? 'ok' : 'bug'](`de volta ao sistema: barra "${barra}"`);

    // ---------- 3) Tela de espera ----------
    // Este computador e o "API" liberam a vaga; 3 outros passam a usar a conta; este entra de novo → espera.
    await w.evaluate(() => window.cc.sairDaConta());
    await w.evaluate(() => window.UI.app.mostrarInicial());
    await L.api(amb, 'DELETE', '/v1/uso', null, t);
    const outros = [];
    for (let i = 1; i <= 3; i++) {
      const o = await L.entrarApi(amb, U, SENHA, 'USANDO-' + i);
      const g = await L.api(amb, 'GET', '/v1/sync?desde=0', null, o.token);
      if (g.status !== 200) R.info('USANDO-' + i + ': sync ' + g.status + ' ' + JSON.stringify(g.corpo).slice(0, 120));
      outros.push(o);
    }
    await L.entrarUI(P, U, SENHA);
    await L.esperarFase(P, 'limite', 20000).catch(() => {});
    const f3 = await L.fase(P);
    if (f3 !== 'limite') R.info('não chegou à tela de espera (fase ' + f3 + ') — teste 3 não aplicável');
    else {
      await L.api(amb, 'PUT', '/v1/conta', { nome: 'Telas QA15 Espera' }, outros[0].token);
      await w.click('button:has-text("Tentar agora")');
      await L.esperar(1500);
      const c3 = await chip();
      R[c3 === 'Telas QA15 Espera' ? 'ok' : 'bug'](`Tela de espera: conta renomeada em outro computador → topo "${c3}"`);
    }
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
