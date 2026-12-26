'use strict';
// QA2 — limite de 5 computadores cadastrados e 3 USANDO ao mesmo tempo, com várias instâncias REAIS do app.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa2-aparelhos.js
const L = require('./qa2-lib');

const R = L.relatorio();
const USU = 'qa2ap' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';

// QA 17: só o computador principal vê os outros pela conta; o teste olha a lista toda pelo administrador.
const aparelhos = (amb) => L.aparelhosDaConta(amb, USU);
const usando = (l) => l.filter((a) => a.em_uso).length;

(async () => {
  const amb = L.criarAmbiente('aparelhos');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let A, B, C, D, F, E;
  try {
    // ---- A: cria a conta, paga (simulado), cria o perfil ----
    A = await L.abrir(amb, 'A');
    await L.registrarUI(A, 'Empresa QA2', USU, SENHA);
    await L.esperarFase(A, 'pagamento');
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Ana');
    R.ok('A: criou conta, simulou pagamento, criou perfil, entrou no app');

    for (const [nome, perfil] of [['B', 'Bia'], ['C', 'Ana']]) {
      const pc = await L.abrir(amb, nome);
      await L.entrarUI(pc, USU, SENHA);
      await L.escolherPerfil(pc, perfil);
      if (nome === 'B') B = pc; else C = pc;
    }
    await L.tornarPrincipal(B, USU, SENHA); // QA 17: B vê e remove os outros em Configurações → Computadores
    R.ok('B e C entraram e estão no app');
    await L.esperar(1500);

    // ---- E: 4º cadastro só pela API (não sincroniza = não usa) ----
    E = await L.entrarApi(amb, USU, SENHA, 'qa-api-E');
    if (E.status !== 200) throw new Error('E entrar ' + E.status + JSON.stringify(E.corpo));
    let l = await aparelhos(amb);
    console.log('aparelhos:', l.map((a) => `${a.id.slice(0, 6)} uso=${a.em_uso} este=${a.este}`).join(' | '));
    if (l.length === 4 && usando(l) === 3) R.ok('nuvem: 4 cadastrados, 3 em uso (A,B,C)'); else R.bug(`esperado 4 cadastrados/3 em uso, veio ${l.length}/${usando(l)}`);
    const idsPorOrdem = l.map((a) => a.id); // A,B,C,E

    // ---- D: 5º cadastro, 4º usando → tela de espera ----
    D = await L.abrir(amb, 'D');
    await L.entrarUI(D, USU, SENHA);
    let t;
    try { t = await L.esperarFase(D, 'limite', 20000); R.ok(`D (4º usando) foi para a tela "limite" em ${t} ms`); }
    catch { R.bug('D (4º usando) NÃO mostrou a tela de limite; fase=' + await L.fase(D)); }
    await L.esperar(1500);
    await L.foto(amb, D, 'D-limite');
    const txtD = await D.w.textContent('#raiz');
    if (/3 computadores já estão usando a conta/.test(txtD)) R.ok('D: título "3 computadores já estão usando a conta"'); else R.bug('D: título da tela de limite ausente');
    const nLista = await D.w.$$eval('.limite-uso-lista li:not(.limite-uso-vazio)', (x) => x.length);
    // QA 17: D não é o principal → a nuvem não mostra os outros; a tela explica em vez de "Nenhum outro…".
    const txtLista = await D.w.textContent('.limite-uso-lista');
    if (nLista === 0 && /Só o computador principal/.test(txtLista)) R.ok('D (não principal): "Só o computador principal da conta vê quais computadores estão usando agora."'); else R.bug(`D: lista "Usando agora" com ${nLista} itens: ${txtLista}`);
    const errosD = await D.w.evaluate(async () => {
      const out = {};
      for (const [k, fn] of Object.entries({
        criar: () => window.cc.cortes.criar({ cliente: 'X', referencia: 'Y', total_pecas: 1, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) }),
        pesquisar: () => window.cc.cortes.pesquisar({}),
        resumo: () => window.cc.estoque.resumo(),
        ultimos: () => window.cc.cortes.ultimosMovimentos({}),
        clientes: () => window.cc.clientes(),
        perfisCriar: () => window.cc.perfis.criar('Intruso'),
      })) { try { await fn(); out[k] = 'PERMITIU'; } catch (e) { out[k] = e.codigo; } }
      return out;
    });
    console.log('D bloqueado, chamadas:', JSON.stringify(errosD));
    for (const k of ['criar', 'pesquisar', 'resumo', 'ultimos', 'clientes']) if (errosD[k] !== 'LIMITE_EM_USO') R.bug(`D bloqueado: cc.${k} → ${errosD[k]} (esperado LIMITE_EM_USO)`);
    if (errosD.perfisCriar === 'PERMITIU') R.bug('D bloqueado (sem vaga) conseguiu CRIAR PERFIL via cc.perfis.criar (só exige licença) — perfil "Intruso" criado');
    else R.ok('D bloqueado: perfis.criar recusado (' + errosD.perfisCriar + ')');

    // ---- os 3 continuam normalmente: A registra corte, B vê ----
    const cli = 'Cliente ' + Date.now().toString(36);
    await A.w.fill('[name=cliente]', cli);
    await A.w.fill('[name=referencia]', 'REF-AP');
    await A.w.fill('[name=total_pecas]', '50');
    await A.w.fill('[name=valor_peca]', '2,50');
    await A.w.keyboard.press('Escape');
    await A.w.click('button:has-text("Registrar entrada")');
    await A.w.waitForSelector(`.mov-lista :text("${cli}")`, { timeout: 8000 });
    await L.esperar(1500);
    await B.w.click('button.sync');
    try { await B.w.waitForSelector(`.mov-lista :text("${cli}")`, { timeout: 10000 }); R.ok('A registrou corte com D bloqueado; B recebeu após sincronizar'); }
    catch { R.bug('B não recebeu o corte de A após sincronizar'); }

    // ---- Configurações → Computadores em B ----
    await B.w.click('.aba-config');
    await B.w.click('.config-item[data-secao=computadores]');
    await B.w.waitForSelector('.aparelho');
    await L.esperar(800);
    const cont = await B.w.textContent('.contador');
    const badges = await B.w.$$eval('.aparelho-usando', (x) => x.length);
    const nAp = await B.w.$$eval('.aparelho', (x) => x.length);
    await L.foto(amb, B, 'B-computadores');
    console.log('B Computadores:', cont, '| badges', badges, '| linhas', nAp);
    if (/5 de 5 computadores · 3 de 3 usando agora/.test(cont)) R.ok('B: contador "' + cont + '"'); else R.bug('B: contador inesperado: "' + cont + '"');
    if (badges === 3) R.ok('B: 3 selos "Usando agora"'); else R.bug(`B: ${badges} selos "Usando agora" (esperado 3)`);

    // ---- F: 6º computador → modal "Limite de 5 computadores" ----
    F = await L.abrir(amb, 'F');
    await L.entrarUI(F, USU, SENHA);
    try {
      await F.w.waitForSelector('.modal:has-text("Limite de 5 computadores")', { timeout: 10000 });
      const passos = await F.w.$$eval('.modal .limite-passos li', (x) => x.map((e) => e.textContent.trim()));
      await L.foto(amb, F, 'F-limite5');
      R.ok('F (6º): modal "Limite de 5 computadores" com ' + passos.length + ' passos');
    } catch { R.bug('F (6º): modal de limite de 5 não apareceu; tela: ' + (await F.w.textContent('#raiz')).slice(0, 200)); }
    l = await aparelhos(amb);
    if (l.length === 5) R.ok('nuvem continua com 5 cadastrados'); else R.bug('nuvem tem ' + l.length + ' cadastrados após o 6º');
    await F.w.click('.modal button:has-text("Entendi")').catch(() => {});

    // ---- B remove E (4ª linha = 4º cadastrado) em Computadores ----
    await B.w.click('.config-item[data-secao=computadores]');
    await L.esperar(1000);
    const alvo = (await B.w.$$('.aparelho'))[3];
    await (await alvo.$('button:has-text("Remover")')).click();
    await B.w.click('.modal button:has-text("Remover")');
    await B.w.waitForSelector('.toast:has-text("Computador removido")', { timeout: 8000 });
    await L.esperar(1000);
    const cont2 = await B.w.textContent('.contador');
    console.log('após remover E, contador B:', cont2);
    if (/4 de 5 computadores/.test(cont2)) R.ok('B removeu E; contador "' + cont2 + '"'); else R.bug('contador após remover: ' + cont2);
    const rE = await L.api(amb, 'GET', '/v1/aparelhos', null, E.token);
    if (rE.status === 401) R.ok('token de E (removido) recusado com 401'); else R.bug('token de E (removido) ainda funciona: ' + rE.status);
    // F entra de novo → agora cabe (5º), mas há 3 usando → tela de limite
    await L.entrarUI(F, USU, SENHA);
    try { await L.esperarFase(F, 'limite', 20000); R.ok('F entrou depois de remover um computador (e foi para a espera: 3 já usando)'); }
    catch {
      const modal = await F.w.$('.modal:has-text("Limite de 5")');
      R.bug('F não entrou após remover um computador; fase=' + await L.fase(F) + (modal ? ' (modal de 5 de novo)' : ''));
    }

    // ---- fechar C pela janela → vaga liberada na hora; D "Tentar agora" ----
    const idC = idsPorOrdem[2];
    // lista pela conta aberta num computador que está no app (A; depois D)
    const listar = () => aparelhos(amb);
    const fc = await L.fecharJanela(C);
    l = await listar();
    const cUso = (l.find((a) => a.id === idC) || {}).em_uso;
    console.log(`fechar C: ${fc.r} em ${fc.ms} ms; em_uso de C logo depois = ${cUso}`);
    if (fc.r !== 'saiu') R.bug('C: fechar a janela não encerrou o processo em 15 s');
    else if (cUso === false) R.ok(`C fechado pela janela (${fc.ms} ms) → vaga liberada na hora (DELETE /v1/uso)`);
    else R.bug('C fechado pela janela mas a nuvem ainda o mostra em_uso=true (vaga não liberada na hora)');
    await D.w.click('button:has-text("Tentar agora")');
    try { await L.esperarFase(D, 'perfis', 10000); R.ok('D: "Tentar agora" liberou → escolher perfil'); }
    catch { R.bug('D: "Tentar agora" não liberou; fase=' + await L.fase(D)); }
    await L.escolherPerfil(D, 'Ana');
    try { await D.w.waitForSelector(`.mov-lista :text("${cli}")`, { timeout: 10000 }); R.ok('D liberado vê os cortes'); } catch { R.bug('D liberado não vê o corte'); }

    // ---- B "Sair da conta" → F libera sozinho (até ~30 s) ----
    await B.w.click('.barra-perfil');
    await B.w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(B, 'inicial');
    const t0 = Date.now();
    l = await listar();
    const idB = idsPorOrdem[1];
    if ((l.find((a) => a.id === idB) || {}).em_uso === false) R.ok('B "Sair da conta" → vaga liberada na hora'); else R.bug('B saiu da conta mas continua em_uso=true na nuvem');
    try { await L.esperarFase(F, 'perfis', 45000); R.ok(`F liberou sozinho ${Date.now() - t0} ms depois de B sair`); }
    catch { R.bug(`F não liberou sozinho em 45 s após B sair; fase=${await L.fase(F)}`); }
    await L.escolherPerfil(F, 'Bia');

    // ---- SIGKILL em A → vaga presa por ~3 min ----
    const idA = idsPorOrdem[0];
    L.matar(A);
    await L.esperar(3000);
    l = await listar();
    console.log('após SIGKILL A:', l.map((a) => `${a.id.slice(0, 6)}:${a.em_uso}`).join(' '));
    if ((l.find((a) => a.id === idA) || {}).em_uso) R.ok('A morto (SIGKILL) continua ocupando a vaga (esperado até 3 min)'); else R.info('A morto já não ocupa a vaga');
    // B volta: é o 4º usando (A morto, D, F) → espera; deve liberar sozinho quando o prazo de A vencer
    await L.entrarUI(B, USU, SENHA);
    const tB = Date.now();
    try { await L.esperarFase(B, 'limite', 20000); R.ok('B voltou e ficou esperando (A morto ainda conta)'); }
    catch { R.info('B não foi para a espera; fase=' + await L.fase(B)); }
    try {
      await L.esperarFase(B, 'perfis', 4.5 * 60_000);
      R.ok(`B liberou sozinho ${Math.round((Date.now() - tB) / 1000)} s depois (vaga do A morto expirou)`);
    } catch { R.bug('B não liberou em 4,5 min depois do SIGKILL em A'); }
    await L.foto(amb, B, 'B-apos-espera');

    // ---- fechar sem internet: não pode travar ----
    await L.pararNuvem(amb);
    await L.esperar(500);
    const fd = await L.fecharJanela(D, 15000);
    if (fd.r === 'saiu' && fd.ms < 4000) R.ok(`D fechado sem internet em ${fd.ms} ms`); else R.bug(`D fechado sem internet: ${fd.r} em ${fd.ms} ms`);
    const ff = await L.fecharJanela(F, 15000);
    if (ff.r === 'saiu' && ff.ms < 4000) R.ok(`F fechado sem internet em ${ff.ms} ms`); else R.bug(`F fechado sem internet: ${ff.r} em ${ff.ms} ms`);
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'falha-' + pc.nome);
  } finally {
    const erros = amb.apps.flatMap((p) => p.erros);
    console.log('\nERROS DE CONSOLE/MAIN:\n' + (erros.join('\n') || '(nenhum)'));
    console.log('NUVEM:', amb.log.join('\n') || '(nada)');
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
