'use strict';
// QA15 — perfis mudados em OUTRO computador (chegam pela sincronização) com a tela aberta:
//  1) "Quem está usando?" (escolher perfil): perfil excluído, renomeado ou criado em outro computador aparece
//     (antes a tela ficava com os círculos velhos até sair e voltar); o nome da conta no topo também.
//  2) Clicar num perfil que já não existe (NAO_ENCONTRADO) recarrega a lista (antes: só o aviso, o círculo ficava).
//  3) Configurações → Perfis aberta: a lista acompanha (antes ficava com os nomes velhos; "Excluir" num perfil já
//     excluído dava "Perfil não encontrado" e a linha continuava lá).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa15-perfis.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa15p' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const amb = L.criarAmbiente('qa15-perfis');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Perfis QA15', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    const t = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, t);
    const id = {};
    for (const n of ['Ana', 'Bia', 'Caio']) id[n] = (await L.api(amb, 'POST', '/v1/perfis', { nome: n }, t)).corpo.id;
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768 });
    const w = P.w;
    await L.entrarUI(P, U, SENHA);
    await L.esperarFase(P, 'perfis');
    await w.waitForSelector('.perfis-lista');
    const sincronizar = async () => { await w.evaluate(() => window.cc.sync.agora()); await L.esperar(800); };
    const circulos = () => w.$$eval('.perfis-lista .perfil-circulo:not(.perfil-mais) .perfil-nome', (l) => l.map((x) => x.textContent));

    // ---------- 1) Escolher perfil: mudanças de outro computador ----------
    await L.api(amb, 'DELETE', '/v1/perfis/' + id.Bia, null, t);
    await L.api(amb, 'PUT', '/v1/perfis/' + id.Caio, { nome: 'Caio Lima' }, t);
    await L.api(amb, 'PUT', '/v1/conta', { nome: 'Perfis QA15 Novo' }, t);
    await sincronizar();
    const c1 = await circulos();
    const chip = await w.$eval('.conta-chip strong', (x) => x.textContent);
    R[JSON.stringify(c1) === JSON.stringify(['Ana', 'Caio Lima']) ? 'ok' : 'bug'](`Escolher perfil depois da sincronização: ${JSON.stringify(c1)} (esperado ["Ana","Caio Lima"])`);
    R[chip === 'Perfis QA15 Novo' ? 'ok' : 'bug'](`Escolher perfil: nome da conta no topo "${chip}"`);
    id.Dani = (await L.api(amb, 'POST', '/v1/perfis', { nome: 'Dani' }, t)).corpo.id;
    await sincronizar();
    const c1b = await circulos();
    R[c1b.includes('Dani') ? 'ok' : 'bug'](`Escolher perfil: perfil criado em outro computador aparece ${JSON.stringify(c1b)}`);

    // ---------- 2) Clicar num perfil que já não existe ----------
    // A lista local é atualizada sem evento (outra tela pediu a lista): a tela fica velha e o clique dá NAO_ENCONTRADO.
    // (Se a tela não acompanha a sincronização, a "Bia" excluída lá em cima já está velha na tela: serve também.)
    await L.api(amb, 'DELETE', '/v1/perfis/' + id.Dani, null, t);
    await w.evaluate(() => window.cc.perfis.listar());
    const alvo2 = (await circulos()).includes('Dani') ? 'Dani' : (await circulos()).includes('Bia') ? 'Bia' : null;
    if (alvo2) {
      await w.click(`.perfil-circulo:has-text("${alvo2}")`);
      await L.esperar(800);
      const c2 = await circulos();
      const f2 = await L.fase(P);
      R[f2 === 'perfis' && !c2.includes(alvo2) ? 'ok' : 'bug'](`clique num perfil excluído (${alvo2}): fase ${f2}, círculos ${JSON.stringify(c2)}`);
    } else R.bug('nenhum círculo velho para clicar (o teste não se aplicou)');

    // ---------- 3) Configurações → Perfis aberta ----------
    await w.click('.perfil-circulo:has-text("Ana")');
    await L.esperarFase(P, 'app');
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfil-linha:has-text("Caio Lima")');
    const linhas = () => w.$$eval('.perfil-linha strong', (l) => l.map((x) => x.textContent));
    await L.api(amb, 'PUT', '/v1/perfis/' + id['Caio'], { nome: 'Caio Souza' }, t);
    id.Eva = (await L.api(amb, 'POST', '/v1/perfis', { nome: 'Eva' }, t)).corpo.id;
    await sincronizar();
    const l3 = await linhas();
    R[JSON.stringify(l3) === JSON.stringify(['Ana', 'Caio Souza', 'Eva']) ? 'ok' : 'bug'](`Configurações → Perfis depois da sincronização: ${JSON.stringify(l3)}`);
    await L.api(amb, 'DELETE', '/v1/perfis/' + id.Eva, null, t);
    await sincronizar();
    const l3b = await linhas();
    if (!l3.includes('Eva')) R.info('Eva não chegou a aparecer: o teste de exclusão vale só como "não quebrou"');
    if (l3b.includes('Eva')) {
      // Ainda na tela: "Excluir" nele dá "Perfil não encontrado" — a lista precisa se corrigir.
      await w.click('.perfil-linha:has-text("Eva") button:has-text("Excluir")');
      await w.click('.modal button:has-text("Excluir perfil")');
      await L.esperar(800);
      R.bug(`Configurações → Perfis: perfil excluído em outro computador continuou na lista; depois de "Excluir": ${JSON.stringify(await linhas())}`);
    } else R.ok(`Configurações → Perfis: excluído em outro computador some ${JSON.stringify(l3b)}`);
    // O formulário de criar perfil (3 de 3 → 2 de 3) volta.
    const cont = await w.$eval('.config-conteudo .contador', (x) => x.textContent);
    const podeCriar = !!(await w.$('.perfis-acoes button:has-text("Criar perfil")'));
    R[cont === '2 de 3 perfis' && podeCriar ? 'ok' : 'bug'](`Configurações → Perfis: contador "${cont}", botão Criar perfil ${podeCriar ? 'visível' : 'ausente'}`);
    // "Excluir" num perfil que outro computador acabou de excluir (ainda sem sincronizar): a nuvem diz NAO_ENCONTRADO
    // e a lista se corrige (antes o aviso aparecia e a linha continuava lá).
    id.Fabi = (await L.api(amb, 'POST', '/v1/perfis', { nome: 'Fabi' }, t)).corpo.id;
    await sincronizar();
    await w.waitForSelector('.perfil-linha:has-text("Fabi")');
    await L.api(amb, 'DELETE', '/v1/perfis/' + id.Fabi, null, t);
    await w.click('.perfil-linha:has-text("Fabi") button:has-text("Excluir")');
    await w.click('.modal button:has-text("Excluir perfil")');
    await L.esperar(1000);
    const l4 = await linhas();
    R[!l4.includes('Fabi') ? 'ok' : 'bug'](`Configurações → Perfis: "Excluir" num perfil já excluído em outro computador → lista ${JSON.stringify(l4)}`);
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
