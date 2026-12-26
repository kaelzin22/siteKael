'use strict';
// QA2 — casos de borda do limite de uso: troca de senha (as vagas dos derrubados), remover a conta do computador
// (engrenagem da tela inicial) libera o cadastro, bloqueado continua bloqueado ao abrir sem internet e libera
// quando volta, fechar o app na tela de espera.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa2-diversos.js
const L = require('./qa2-lib');

const R = L.relatorio();
const USU = 'qa2dv' + Date.now().toString(36).slice(-5);
let SENHA = 'senha123';

(async () => {
  const amb = L.criarAmbiente('diversos');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const pcs = {};
  try {
    const A = pcs.A = await L.abrir(amb, 'A');
    await L.registrarUI(A, 'Diversos QA2', USU, SENHA);
    await L.esperarFase(A, 'pagamento');
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Ana');
    for (const n of ['B', 'C']) { pcs[n] = await L.abrir(amb, n); await L.entrarUI(pcs[n], USU, SENHA); await L.escolherPerfil(pcs[n], 'Ana'); }
    const { B, C } = pcs;
    const olheiro = await L.entrarApi(amb, USU, SENHA, 'olheiro'); // 4º cadastro, nunca sincroniza
    const lista = async () => (await L.api(amb, 'GET', '/v1/aparelhos', null, olheiro.token)).corpo;
    let l = await lista();
    const [idA, idB, idC] = l.map((a) => a.id);
    console.log('em uso:', l.map((a) => a.em_uso).join(','));

    // ---- (a) troca de senha em A derruba B e C: as vagas deles ficam presas? ----
    await A.w.click('.aba-config');
    await A.w.click('.config-item[data-secao=conta]');
    await A.w.fill('[name=atual]', SENHA);
    await A.w.fill('[name=nova]', 'outraSenha1'); await A.w.fill('[name=nova2]', 'outraSenha1');
    await A.w.click('button:has-text("Mudar senha")');
    await A.w.waitForSelector('.toast:has-text("Senha da conta alterada")', { timeout: 8000 });
    SENHA = 'outraSenha1';
    await Promise.all([L.esperarFase(B, 'inicial', 45000), L.esperarFase(C, 'inicial', 45000)]).then(() => R.ok('senha trocada: B e C voltaram ao início'), () => R.bug('B/C não foram derrubados'));
    // o olheiro também foi derrubado (sessão revogada) — entra de novo (mesmo device não: novo cadastro). Usa A pela ponte.
    l = await A.w.evaluate(() => window.cc.aparelhos.listar());
    const presos = l.filter((a) => (a.id === idB || a.id === idC) && a.em_uso).length;
    console.log('após troca de senha, em uso:', l.map((a) => `${a.id.slice(0, 4)}:${a.em_uso}`).join(' '));
    if (presos) R.bug(`troca de senha: ${presos} computador(es) derrubado(s) (B/C) continuam "Usando agora" na nuvem por até 3 min — as vagas não são liberadas ao revogar as sessões`);
    else R.ok('troca de senha libera as vagas de B e C');
    // um computador novo D agora: só A está usando de verdade
    const D = pcs.D = await L.abrir(amb, 'D');
    await L.entrarUI(D, USU, SENHA);
    await L.esperar(4000);
    const fD = await L.fase(D);
    if (fD === 'limite') { R.bug('após troca de senha, D (só A usando de verdade) caiu na tela "3 computadores já estão usando" por causa das vagas presas de B/C'); await L.foto(amb, D, 'D-limite-apos-senha'); }
    else R.ok('D entrou normalmente depois da troca de senha (fase ' + fD + ')');

    // ---- (b) "Remover deste computador" (engrenagem) libera o cadastro na nuvem ----
    l = await A.w.evaluate(() => window.cc.aparelhos.listar());
    const nAntes = l.length;
    await C.w.click('button:has-text("Gerenciar contas")');
    await C.w.click('.gerenciar-item button:has-text("Remover deste computador")');
    await C.w.fill('.modal [type=password]', SENHA);
    await C.w.click('.modal button:has-text("Remover deste computador") >> nth=-1');
    await C.w.waitForSelector('.toast:has-text("Conta removida deste computador")', { timeout: 10000 }).catch(() => R.bug('remover conta do computador: toast não apareceu'));
    await L.esperar(2500);
    l = await A.w.evaluate(() => window.cc.aparelhos.listar());
    if (!l.some((a) => a.id === idC) && l.length === nAntes - 1) R.ok('remover a conta do computador C apagou o cadastro de C na nuvem');
    else R.bug(`remover conta do computador: cadastro de C continua na nuvem (${nAntes} → ${l.length})`);

    // ---- (c) bloqueado → abre sem internet → continua bloqueado; nuvem volta → libera ----
    // Ocupa 3 vagas: A, D (se entrou) e B de volta
    if ((await L.fase(D)) === 'limite') { await L.esperarFase(D, 'perfis', 4 * 60_000).catch(() => {}); }
    if ((await L.fase(D)) === 'perfis') await L.escolherPerfil(D, 'Ana');
    await L.entrarUI(B, USU, SENHA);
    await L.esperar(3000);
    if ((await L.fase(B)) === 'limite') await L.esperarFase(B, 'perfis', 4 * 60_000).catch(() => {});
    if ((await L.fase(B)) === 'perfis') await L.escolherPerfil(B, 'Ana');
    const E = pcs.E = await L.abrir(amb, 'E');
    await L.entrarUI(E, USU, SENHA);
    await L.esperarFase(E, 'limite', 20000).then(() => R.ok('E (4º) bloqueado'), async () => R.bug('E não ficou bloqueado; fase ' + await L.fase(E)));
    // fechar na tela de espera não trava
    const fe = await L.fecharJanela(E);
    if (fe.r === 'saiu' && fe.ms < 4000) R.ok(`fechar na tela de espera: saiu em ${fe.ms} ms`); else R.bug(`fechar na tela de espera: ${fe.r} ${fe.ms} ms`);
    amb.apps = amb.apps.filter((p) => p !== E);
    // nuvem para; E abre sem internet com a senha → QA 17: abrir a conta precisa de internet (não abre, nem a espera)
    await L.pararNuvem(amb);
    const E2 = pcs.E2 = await L.abrir(amb, 'E');
    await L.entrarUI(E2, USU, SENHA, { aprovar: false });
    await E2.w.waitForFunction(() => /Sem internet\. Para abrir a conta é preciso estar conectado\./.test(document.body.innerText), null, { timeout: 20000 })
      .then(() => R.ok('E sem internet depois de "sem vaga": "Sem internet. Para abrir a conta é preciso estar conectado."'), async () => R.bug('E abriu sem internet: fase ' + await L.fase(E2)));
    const podeLer = await E2.w.evaluate(() => window.cc.cortes.pesquisar({}).then(() => 'PERMITIU', (e) => e.codigo));
    if (podeLer === 'PERMITIU') R.bug('E sem internet (conta fechada) leu os cortes');
    // nuvem volta → "Tentar de novo" → espera (3 usando); D sai da conta → E libera sozinho
    await L.iniciarNuvem(amb);
    await L.esperar(1500);
    await E2.w.click('button:has-text("Tentar de novo")');
    await L.esperarFase(E2, 'limite', 20000).then(() => R.ok('nuvem voltou + "Tentar de novo" → E na espera (3 usando)'), async () => R.bug('E depois de "Tentar de novo": fase ' + await L.fase(E2)));
    await D.w.click('.barra-perfil'); await D.w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(D, 'inicial');
    const t0 = Date.now();
    await L.esperarFase(E2, 'perfis', 50000).then(() => R.ok(`D saiu → E liberou sozinho em ${Date.now() - t0} ms`), async () => R.bug('E não liberou em 50 s; fase ' + await L.fase(E2)));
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
