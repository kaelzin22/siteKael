'use strict';
// QA3 — ciclo de vida da conta num computador REAL: criar → pagamento → simular → perfis (criar até 3, 4º recusado,
// renomear, excluir) → sair → senha errada/certa → 2ª conta no MESMO computador (nada vaza: perfis, cortes,
// filtros de Pesquisa/Estoque, aviso de vencimento, pasta de backup) → remover conta pela engrenagem → entrar de novo.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa3-contas.js
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const UX = 'qa3x' + suf, UY = 'qa3y' + suf;
const SENHA = 'senha123';
const hojeBR = (desloc = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + desloc * 86400_000));

async function criarPerfilNaTela(pc, nome) {
  const w = pc.w;
  if (await w.$('form.primeiro-perfil')) {
    await w.fill('form.primeiro-perfil [name=nome]', nome);
    await w.click('form.primeiro-perfil button[type=submit]');
  } else {
    await w.click('.perfil-mais');
    await w.fill('.modal [name=nome]', nome);
    await w.keyboard.press('Enter');
  }
  await w.waitForSelector(`.perfil-circulo:has-text("${nome}")`, { timeout: 8000 });
}
async function sair(pc) {
  await pc.w.click('.barra-perfil');
  await pc.w.click('.menu-item:has-text("Sair da conta")');
  await L.esperarFase(pc, 'inicial');
  await pc.w.waitForSelector('.perfil-circulo, .opcao');
}
async function config(pc, secao) {
  await pc.w.click('.aba-config');
  await pc.w.click(`.config-item[data-secao=${secao}]`);
}

(async () => {
  const amb = L.criarAmbiente('qa3-contas');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A');
    const w = A.w;
    // ---------- criar conta X ----------
    await L.registrarUI(A, 'Conta Xis', UX, SENHA);
    await L.esperarFase(A, 'pagamento');
    const tit = await w.textContent('.pag-h1');
    if (/Ative sua assinatura/.test(tit)) R.ok('nova conta → pagamento "' + tit.trim() + '"'); else R.bug('título do pagamento da conta nova: ' + tit);
    if (await w.$('button:has-text("Voltar ao sistema")')) R.bug('pagamento obrigatório da conta nova mostra "Voltar ao sistema"');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    R.ok('simular pagamento → escolher perfil');
    // ---------- perfis: 3 e o 4º recusado ----------
    for (const n of ['Ana', 'Bruno', 'Carla']) await criarPerfilNaTela(A, n);
    if (await w.$('.perfil-mais')) R.bug('com 3 perfis ainda aparece "+ Novo perfil"'); else R.ok('3 perfis: o "+" some');
    const cont = await w.textContent('.contador-perfis');
    if (/3 de 3/.test(cont) && /limite/.test(cont)) R.ok('contador "' + cont.trim() + '"'); else R.bug('contador de perfis: ' + cont);
    const quarto = await w.evaluate(() => window.cc.perfis.criar('Quarto').then(() => 'CRIOU', (e) => e.codigo));
    if (quarto === 'LIMITE_PERFIS') R.ok('4º perfil pela ponte → LIMITE_PERFIS'); else R.bug('4º perfil → ' + quarto);
    await w.click('.perfil-circulo:has-text("Ana")');
    await L.esperarFase(A, 'app');
    // renomear Bruno, excluir Carla, recriar
    await config(A, 'perfis');
    await w.waitForSelector('.perfil-linha:has-text("Bruno")');
    if (await w.$eval('.perfil-linha.perfil-eu button:has-text("Excluir")', (b) => b.disabled)) R.ok('não dá para excluir o próprio perfil (botão desativado)'); else R.bug('Excluir do próprio perfil está ativo');
    await w.click('.perfil-linha:has-text("Bruno") button:has-text("Renomear")');
    await w.fill('.modal [name=nome]', 'Bruno Lima');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Bruno Lima")', { timeout: 8000 });
    // nome repetido
    await w.click('.perfil-linha:has-text("Bruno Lima") button:has-text("Renomear")');
    await w.fill('.modal [name=nome]', 'ana');
    await w.keyboard.press('Enter');
    await L.esperar(800);
    const erroRep = await w.$eval('.modal .msg-erro', (e) => (e.hidden ? '' : e.textContent)).catch(() => '');
    if (erroRep) R.ok('renomear para nome repetido: "' + erroRep + '"'); else R.bug('renomear para nome repetido ("ana") não mostrou erro');
    await w.keyboard.press('Escape');
    await w.click('.perfil-linha:has-text("Carla") button:has-text("Excluir")');
    await w.click('.modal button:has-text("Excluir perfil")');
    await w.waitForSelector('.perfil-linha:has-text("Carla")', { state: 'detached', timeout: 8000 });
    const contCfg = await w.textContent('.config-cartao .contador');
    if (/2 de 3/.test(contCfg) && await w.$('button:has-text("Criar perfil")')) R.ok('excluir Carla: "' + contCfg + '" e o botão Criar perfil volta'); else R.bug('depois de excluir: ' + contCfg);
    // ---------- cortes e filtros da conta X ----------
    await w.evaluate(async () => {
      for (const [cli, ref] of [['Hotel Xis', 'X-1'], ['Hotel Xis', 'X-2'], ['Pousada Xis', 'X-3']]) await window.cc.cortes.criar({ cliente: cli, referencia: ref, total_pecas: 10, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) });
    });
    await w.click('.aba[data-aba=pesquisa]');
    await w.fill('[name=cliente]', 'Hotel');
    await w.click('.seg-btn[data-v=estoque]');
    await L.esperar(600);
    await w.click('.aba[data-aba=estoque]');
    await w.click('.porcli-linha:has-text("Pousada Xis")');
    await L.esperar(600);
    // aviso de vencimento visível em X (2 dias)
    await L.admin(amb, 'definir_vencimento', UX, { pago_ate: hojeBR(2) });
    await w.evaluate(() => window.cc.sync.agora());
    await w.waitForSelector('.faixa:not([hidden])', { timeout: 8000 }).then(() => R.ok('X: aviso "2 dias para vencer" aparece'), () => R.bug('X: aviso de 2 dias não apareceu'));
    const pastaX = (await w.evaluate(() => window.cc.backup.info())).pasta;
    await sair(A);

    // ---------- senha errada / certa ----------
    await w.click(`.perfil-circulo[data-usuario="${UX}"]`);
    await w.fill('.modal-login [name=senha]', 'errada999');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal-login .msg-erro:not([hidden])', { timeout: 8000 });
    const msgErr = await w.textContent('.modal-login .msg-erro');
    const sel = await w.evaluate(() => { const i = document.querySelector('.modal-login [name=senha]'); return document.activeElement === i && i.selectionStart === 0 && i.selectionEnd === i.value.length; });
    R.ok('senha errada: "' + msgErr + '"' + (sel ? ' (senha selecionada para redigitar)' : ''));
    if (!sel) R.bug('senha errada: o campo não fica selecionado/focado');
    await w.fill('.modal-login [name=senha]', SENHA);
    await w.keyboard.press('Enter');
    await L.esperarFase(A, 'perfis');
    const ult = await w.$('.perfil-ultimo:has-text("Ana")');
    if (ult) R.ok('perfil "Ana" marcado como último usado'); else R.info('perfil último usado não marcado');
    await w.click('.perfil-circulo:has-text("Ana")');
    await L.esperarFase(A, 'app');
    await sair(A);

    // ---------- 2ª conta (Y) no mesmo computador ----------
    await w.click('.perfil-mais');
    await w.click('.opcao:has-text("Criar conta nova")');
    await w.waitForSelector('form.form-auth [name=nome]');
    await w.fill('[name=nome]', 'Conta Ypsilon');
    await w.fill('[name=usuario]', UY);
    await w.fill('[name=senha]', SENHA);
    await w.fill('[name=senha2]', SENHA);
    await w.click('button:has-text("Criar conta e continuar")');
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    const perfisY = await w.$$eval('.perfil-circulo', (l) => l.map((b) => b.textContent));
    if (perfisY.length) R.bug('conta Y nova mostra perfis: ' + perfisY.join('|')); else R.ok('conta Y nova: sem perfis da conta X');
    await criarPerfilNaTela(A, 'Yuri');
    await w.click('.perfil-circulo:has-text("Yuri")');
    await L.esperarFase(A, 'app');
    const movsY = await w.$$eval('.mov-linha', (l) => l.length);
    if (movsY) R.bug('Home da conta Y mostra ' + movsY + ' movimentos da conta X'); else R.ok('Home da conta Y vazia');
    if (await w.$('.faixa:not([hidden])')) R.bug('conta Y (paga há pouco) mostra o aviso de vencimento da conta X'); else R.ok('conta Y sem aviso de vencimento');
    await w.click('.aba[data-aba=pesquisa]');
    await L.esperar(500);
    const pesqY = await w.evaluate(() => ({ cli: document.querySelector('[name=cliente]').value, status: document.querySelector('.seg-btn.ativo').dataset.v }));
    if (pesqY.cli || pesqY.status !== 'todos') R.bug(`Pesquisa da conta Y herdou o filtro da conta X: cliente="${pesqY.cli}" situação=${pesqY.status}`); else R.ok('Pesquisa da conta Y começa limpa');
    await w.click('.aba[data-aba=estoque]');
    await L.esperar(500);
    const filtroY = await w.evaluate(() => !document.querySelector('.filtro-ativo').hidden);
    if (filtroY) R.bug('Estoque da conta Y com filtro de cliente da conta X'); else R.ok('Estoque da conta Y sem filtro');
    const pastaY = (await w.evaluate(() => window.cc.backup.info())).pasta;
    if (pastaX && pastaY && pastaX !== pastaY && pastaY.includes(UY)) R.ok('pasta de backup separada por conta'); else R.bug(`pastas de backup: X=${pastaX} Y=${pastaY}`);
    await w.evaluate(() => window.cc.cortes.criar({ cliente: 'Cliente Y', referencia: 'Y-1', total_pecas: 3, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) }));
    await w.evaluate(() => window.cc.sync.agora());
    await sair(A);

    // ---------- volta para X: dados e filtros de X ----------
    await L.entrarUI(A, UX, SENHA);
    await L.esperarFase(A, 'perfis');
    const perfisX = await w.$$eval('.perfil-circulo:not(.perfil-mais) .perfil-nome', (l) => l.map((b) => b.textContent).join(','));
    if (perfisX === 'Ana,Bruno Lima') R.ok('conta X: perfis Ana, Bruno Lima'); else R.bug('perfis da conta X: ' + perfisX);
    await w.click('.perfil-circulo:has-text("Ana")');
    await L.esperarFase(A, 'app');
    const cortesX = await w.evaluate(() => window.cc.cortes.pesquisar({}).then((l) => l.map((c) => c.referencia).sort().join(',')));
    if (cortesX === 'X-1,X-2,X-3') R.ok('conta X: só os cortes de X'); else R.bug('cortes da conta X: ' + cortesX);
    await sair(A);

    // ---------- engrenagem: remover Y (senha errada, depois certa) e entrar de novo ----------
    await w.click('button:has-text("Gerenciar contas")');
    await w.click(`.gerenciar-item:has-text("@${UY}") button:has-text("Remover deste computador")`);
    await w.fill('.modal [type=password] >> nth=-1', 'erradaaa');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal .msg-erro:not([hidden])', { timeout: 8000 });
    R.ok('remover com senha errada: "' + (await w.textContent('.modal .msg-erro:not([hidden])')) + '"');
    await w.fill('.modal [type=password] >> nth=-1', SENHA);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.toast:has-text("Conta removida deste computador")', { timeout: 10000 });
    await w.keyboard.press('Escape');
    await L.esperar(600);
    const circ = await w.$$eval('.perfil-circulo[data-usuario]', (l) => l.map((b) => b.dataset.usuario));
    if (circ.length === 1 && circ[0] === UX) R.ok('depois de remover Y, só X na tela inicial'); else R.bug('círculos depois de remover Y: ' + circ.join(','));
    await L.entrarUI(A, UY, SENHA);
    await L.esperarFase(A, 'perfis', 15000);
    await w.click('.perfil-circulo:has-text("Yuri")');
    await L.esperarFase(A, 'app');
    let cy = [];
    for (let i = 0; i < 20 && !cy.length; i++) { await L.esperar(500); cy = await w.evaluate(() => window.cc.cortes.pesquisar({})); }
    if (cy.length === 1 && cy[0].referencia === 'Y-1') R.ok('Y entrou de novo: o corte Y-1 voltou da nuvem'); else R.bug('Y depois de re-adicionar: ' + JSON.stringify(cy.map((c) => c.referencia)));
    const ap = await w.evaluate(() => window.cc.aparelhos.listar());
    if (ap.length === 1) R.ok('Y: 1 computador na conta (o cadastro antigo foi apagado ao remover)'); else R.bug('Y: ' + ap.length + ' computadores depois de remover/re-adicionar no mesmo PC');
    await L.foto(amb, A, 'Y-final');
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
