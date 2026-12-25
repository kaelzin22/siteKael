'use strict';
// QA11 — conta com o arquivo de dados ilegível (travado por antivírus/OneDrive; aqui um diretório no lugar do
// dados.json → EISDIR) na tela inicial, depois da rodada 9 (o círculo continua aparecendo, com o nome da pasta):
//  - o círculo aparece para as duas contas (uma comum e outra com pasta codificada: usuário com maiúscula e ponto
//    no fim, "Q11x.") e abre a caixa de senha;
//  - senha certa → aviso de arquivo em uso no próprio modal, fica na tela inicial, nada gravado por cima;
//  - Gerenciar contas → Remover deste computador → o aviso aparece no modal e a conta NÃO sai da lista;
//  - arquivo de volta → a mesma caixa (senha ainda no campo) abre a conta e os cortes de antes aparecem.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa11-trava-conta.js
const fs = require('node:fs');
const path = require('node:path');
const L = require('./qa2-lib');
const { nomePasta } = require('../../lib/store');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const CONTAS = [{ u: 'qa11t' + suf, nome: 'Conta Trava' }, { u: 'Q11x' + suf + '.', nome: 'Conta Ponto' }];
const SENHA = 'senha123';
const MSG_OCUPADO = /Não foi possível abrir os dados desta conta/;
const erroVisivel = (w, sel) => w.evaluate((s) => { const e = document.querySelector(s); return e && !e.hidden ? e.textContent : ''; }, sel);

(async () => {
  const amb = L.criarAmbiente('qa11-trava');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    // Cria as duas contas neste computador, com 1 corte cada.
    let A = await L.abrir(amb, 'A');
    for (const [i, c] of CONTAS.entries()) {
      if (i > 0) { await A.w.click('.perfil-mais'); await A.w.click('.opcao:has-text("Criar conta nova")'); await A.w.waitForSelector('form.form-auth [name=nome]'); await A.w.fill('[name=nome]', c.nome); await A.w.fill('[name=usuario]', c.u); await A.w.fill('[name=senha]', SENHA); await A.w.fill('[name=senha2]', SENHA); await A.w.click('button:has-text("Criar conta e continuar")'); }
      else await L.registrarUI(A, c.nome, c.u, SENHA);
      await L.esperarFase(A, 'pagamento').catch(async () => { throw new Error('registrar ' + c.u + ': ' + await erroVisivel(A.w, '.msg-erro')); });
      await A.w.click('button:has-text("Simular pagamento (teste)")');
      await L.escolherPerfil(A, 'Ana');
      await A.w.fill('.reg-form [name=cliente]', 'Cliente ' + i); await A.w.fill('.reg-form [name=referencia]', 'TRV-' + i);
      await A.w.fill('.reg-form [name=total_pecas]', '2'); await A.w.fill('.reg-form [name=valor_peca]', '1,00');
      await A.w.click('.reg-form button[type=submit]');
      await A.w.waitForSelector(`.mov-linha:has-text("TRV-${i}")`);
      await A.w.evaluate(() => window.cc.sync.agora());
      await A.w.click('.barra-perfil'); await A.w.click('.menu-item:has-text("Sair da conta")');
      await L.esperarFase(A, 'inicial');
      await A.w.waitForSelector('.perfil-circulo');
    }
    await L.fecharJanela(A);

    const pastas = CONTAS.map((c) => path.join(A.ud, 'contas', nomePasta(c.u), 'dados.json'));
    R.info('pastas: ' + pastas.map((p) => path.basename(path.dirname(p))).join(', '));
    for (const dj of pastas) { fs.renameSync(dj, dj + '.guardado'); fs.mkdirSync(dj); }

    A = await L.abrir(amb, 'A');
    const w = A.w;
    await w.waitForSelector('.perfil-circulo');
    const circ = await w.$$eval('.perfil-circulo:not(.perfil-mais)', (l) => l.map((b) => ({ u: b.dataset.usuario, nome: b.querySelector('.perfil-nome').textContent })));
    R.info('círculos: ' + JSON.stringify(circ));
    for (const [i, c] of CONTAS.entries()) {
      const meu = circ.find((x) => x.u && x.u.toLowerCase() === c.u.toLowerCase());
      R[meu ? 'ok' : 'bug'](`arquivo ilegível: círculo de "${c.u}" aparece (${JSON.stringify(meu)})`);
      if (!meu) continue;
      await w.click(`.perfil-circulo[data-usuario="${meu.u}"]`);
      await w.waitForSelector('.modal-login [name=senha]');
      await w.fill('.modal-login [name=senha]', SENHA); await w.keyboard.press('Enter');
      await w.waitForSelector('.modal-login .msg-erro:not([hidden])', { timeout: 15000 }).catch(() => {});
      const e = await erroVisivel(w, '.modal-login .msg-erro');
      R[MSG_OCUPADO.test(e) && await L.fase(A) === 'inicial' ? 'ok' : 'bug'](`"${c.u}": senha certa com arquivo ilegível → "${e.slice(0, 80)}" (fase ${await L.fase(A)})`);
      const bt = await w.evaluate(() => { const b = document.querySelector('.modal-login button[type=submit]'); return b && !b.disabled; });
      R[bt ? 'ok' : 'bug'](`"${c.u}": botão Abrir conta livre de novo`);
      await w.keyboard.press('Escape');
      await w.waitForSelector('.modal', { state: 'detached' });
      // Remover deste computador
      await w.click('button:has-text("Gerenciar contas")');
      await w.waitForSelector('.gerenciar-item');
      const item = w.locator('.gerenciar-item', { hasText: '@' + meu.u });
      await item.locator('button:has-text("Remover deste computador")').click();
      await w.fill('.modal:last-of-type [name=senha]', SENHA).catch(async () => { await w.locator('.modal [name=senha]').last().fill(SENHA); });
      await w.keyboard.press('Enter');
      await L.esperar(1500);
      const eRem = await w.evaluate(() => { const l = [...document.querySelectorAll('.modal .msg-erro')].filter((x) => !x.hidden); return l.map((x) => x.textContent).join(' | '); });
      const aindaLista = await w.locator('.gerenciar-item', { hasText: '@' + meu.u }).count();
      R[MSG_OCUPADO.test(eRem) && aindaLista === 1 && fs.statSync(pastas[i]).isDirectory() && fs.existsSync(pastas[i] + '.guardado') ? 'ok' : 'bug'](`"${c.u}": remover com arquivo ilegível → "${eRem.slice(0, 80)}", na lista: ${aindaLista}, dados intactos: ${fs.existsSync(pastas[i] + '.guardado')}`);
      await w.keyboard.press('Escape'); await L.esperar(200);
      await w.keyboard.press('Escape'); await L.esperar(300);
    }

    // Arquivos de volta: abre normalmente
    for (const dj of pastas) { fs.rmdirSync(dj); fs.renameSync(dj + '.guardado', dj); }
    await w.reload(); // a tela recarregada lista de novo (a lista anterior já tinha as contas)
    await w.waitForSelector('.perfil-circulo');
    const circ2 = await w.$$eval('.perfil-circulo:not(.perfil-mais)', (l) => l.map((b) => ({ u: b.dataset.usuario, nome: b.querySelector('.perfil-nome').textContent })));
    R.info('círculos com os arquivos de volta: ' + JSON.stringify(circ2));
    for (const [i, c] of CONTAS.entries()) {
      const meu = circ2.find((x) => x.u && x.u.toLowerCase() === c.u.toLowerCase());
      R[meu && meu.nome === c.nome ? 'ok' : 'bug'](`arquivo de volta: círculo "${meu && meu.nome}" (esperado "${c.nome}")`);
      if (!meu) continue;
      await L.entrarUI(A, meu.u, SENHA);
      await L.esperarFase(A, 'perfis').then(() => R.ok(`"${c.u}" abre`), async () => R.bug(`"${c.u}" não abriu: ${await erroVisivel(w, '.modal-login .msg-erro')}`));
      if (await L.fase(A) !== 'perfis') { await w.keyboard.press('Escape'); continue; }
      await L.escolherPerfil(A, 'Ana');
      await w.waitForSelector(`.mov-linha:has-text("TRV-${i}")`, { timeout: 8000 }).then(() => R.ok(`"${c.u}": corte de antes aparece`), () => R.bug(`"${c.u}": corte de antes sumiu`));
      await w.click('.barra-perfil'); await w.click('.menu-item:has-text("Sair da conta")');
      await L.esperarFase(A, 'inicial'); await w.waitForSelector('.perfil-circulo');
    }
    const erros = A.erros.filter((x) => !/EISDIR|ARQUIVO_OCUPADO|Não foi possível abrir os dados/.test(x));
    if (erros.length) erros.slice(0, 6).forEach((x) => R.bug('console/main: ' + x)); else R.ok('sem erros inesperados no console/processo');
  } catch (err) {
    R.bug('falhou: ' + (err.stack || err.message));
    if (amb.apps.length) await L.foto(amb, amb.apps[amb.apps.length - 1], 'falha');
  } finally {
    await L.encerrarTudo(amb);
    const n = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log('\n' + n + ' BUG(s)');
    process.exit(n ? 1 : 0);
  }
})();
