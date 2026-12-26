'use strict';
// QA10 — app REAL com a pasta das contas (userData/contas) num tmpfs que o teste deixa SÓ LEITURA (EROFS) ou CHEIO
// (ENOSPC), como um disco cheio / pasta travada por antivírus. Cada gravação que falha tem de: mostrar a mensagem
// ERRO_DISCO em pt-BR no lugar certo da tela (no formulário/modal, ou aviso), não fechar o modal nem apagar o que foi
// digitado, e não deixar a alteração aparecendo (o núcleo desfaz). Cobre lançar, editar, dar baixa, desfazer baixa,
// excluir, carregar backup, criar perfil, trocar perfil; depois o disco volta e tudo funciona.
// Por fim: dados.json ilegível (aqui, um diretório no lugar do arquivo → EISDIR) → ao abrir a conta, ARQUIVO_OCUPADO
// aparece no modal da senha, e a conta abre normalmente depois que o arquivo volta.
// Precisa de root (mount tmpfs). Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa10-disco.js
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'qa10d' + suf;
const SENHA = 'senha123';
const MSG_DISCO = /Não foi possível gravar neste computador/;
const MSG_OCUPADO = /Não foi possível abrir os dados desta conta/;

const toasts = (w) => w.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim()));
const limparToasts = (w) => w.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const erroVisivel = (w, sel) => w.evaluate((s) => { const e = document.querySelector(s); return e && !e.hidden ? e.textContent : ''; }, sel);

async function lancar(w, cli, ref) {
  await w.fill('.reg-form [name=cliente]', cli);
  await w.fill('.reg-form [name=referencia]', ref);
  await w.fill('.reg-form [name=total_pecas]', '10');
  await w.fill('.reg-form [name=valor_peca]', '2,50');
  await w.click('.reg-form button[type=submit]');
}
async function abrirCorte(w, ref) {
  await w.evaluate(() => window.UI.app.irPara('pesquisa'));
  await w.waitForSelector(`.tabela-linha:has-text("${ref}")`);
  await w.click(`.tabela-linha:has-text("${ref}")`);
  await w.waitForSelector('.modal');
}
async function lerLocal(ud, usuario) {
  return JSON.parse(fs.readFileSync(path.join(ud, 'contas', usuario, 'dados.json'), 'utf8'));
}

(async () => {
  const amb = L.criarAmbiente('qa10-disco');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const ud = path.join(amb.dir, 'ud-A');
  const contas = path.join(ud, 'contas');
  fs.mkdirSync(contas, { recursive: true });
  execFileSync('mount', ['-t', 'tmpfs', '-o', 'size=8m', 'tmpfs', contas]);
  const ro = (sim) => execFileSync('mount', ['-o', 'remount,' + (sim ? 'ro' : 'rw'), contas]);
  try {
    const A = await L.abrir(amb, 'A');
    const w = A.w;
    await L.registrarUI(A, 'Conta Disco', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Ana');
    await L.esperar(800);
    await lancar(w, 'Cliente Disco', 'D-1'); await w.waitForSelector('.mov-linha:has-text("D-1")');
    await lancar(w, 'Cliente Disco', 'D-2'); await w.waitForSelector('.mov-linha:has-text("D-2")');
    // D-2 com baixa (para "Desfazer baixa")
    await abrirCorte(w, 'D-2');
    await w.click('.modal button:has-text("Dar baixa")');
    await w.waitForSelector('.modal', { state: 'detached' });
    await L.esperar(500);
    // Backup para carregar depois: o arquivo baixado + um corte que não existe aqui
    const arqBackup = path.join(amb.dir, 'backup.json');
    await A.app.evaluate(({ dialog }, a) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: a }); }, arqBackup);
    await w.evaluate(() => window.UI.app.irPara('configuracoes'));
    await w.click('.config-item[data-secao=backup]');
    await w.click('button:has-text("Baixar backup")');
    await L.esperar(1000);
    const bk = JSON.parse(fs.readFileSync(arqBackup, 'utf8'));
    const lista = Array.isArray(bk.cortes) ? bk.cortes : Object.values(bk.cortes || {});
    R.info(`backup com ${lista.length} corte(s), chaves: ${Object.keys(bk).join(',')}`);
    if (lista.length) {
      const novo = { ...lista[0], id: require('node:crypto').randomUUID(), referencia: 'D-BK', data_saida: null, saida_por: null };
      delete novo.base;
      if (Array.isArray(bk.cortes)) bk.cortes.push(novo); else bk.cortes[novo.id] = novo;
      fs.writeFileSync(arqBackup, JSON.stringify(bk));
    }
    await w.evaluate(() => window.UI.app.irPara('home'));
    await L.esperar(500);
    const antes = await lerLocal(ud, U);

    // ================= Disco só leitura =================
    ro(true);
    await limparToasts(w);
    // 1) Lançar
    await lancar(w, 'Cliente Disco', 'D-RO');
    await L.esperar(1200);
    let e = await erroVisivel(w, '.reg-form .msg-erro');
    let ficou = await w.evaluate(() => ({ cli: document.querySelector('.reg-form [name=referencia]').value, lin: !!document.querySelector('.mov-linha.novo, .mov-linha[data-chave]') && [...document.querySelectorAll('.mov-linha')].some((l) => /D-RO/.test(l.textContent)) }));
    R[MSG_DISCO.test(e) && ficou.cli === 'D-RO' && !ficou.lin ? 'ok' : 'bug'](`lançar com disco só leitura: erro "${e.slice(0, 70)}", referência ainda no campo: ${ficou.cli === 'D-RO'}, linha nova na lista: ${ficou.lin}`);
    R.info('avisos: ' + JSON.stringify(await toasts(w)));
    await w.click('.reg-form .link-claro'); // Limpar campos

    // 2) Editar
    await abrirCorte(w, 'D-1');
    await w.click('.modal button:has-text("Editar")');
    await w.waitForSelector('#f-editar-corte');
    await w.fill('#f-editar-corte [name=total_pecas]', '99');
    await w.click('.modal button:has-text("Salvar alterações")');
    await L.esperar(1200);
    e = await erroVisivel(w, '#f-editar-corte .msg-erro');
    R[MSG_DISCO.test(e) && await w.$('#f-editar-corte') ? 'ok' : 'bug'](`editar com disco só leitura: erro no modal "${e.slice(0, 70)}", modal aberto: ${!!await w.$('#f-editar-corte')}`);
    await w.click('.modal button:has-text("Cancelar")');
    await L.esperar(300);
    // o detalhe reaberto (Cancelar volta ao detalhe) mostra o valor antigo
    const pecas = await w.evaluate(() => { const i = [...document.querySelectorAll('.modal .info')].find((x) => /Total de itens/.test(x.textContent)); return i ? i.querySelector('strong').textContent : null; });
    R[pecas === '10' ? 'ok' : 'bug'](`depois do erro, o detalhe mostra ${pecas} peças (antes: 10)`);

    // 3) Dar baixa (no detalhe aberto de D-1)
    await w.click('.modal button:has-text("Dar baixa")');
    await L.esperar(1200);
    e = await erroVisivel(w, '.modal .detalhe .msg-erro');
    R[MSG_DISCO.test(e) && await w.$('.modal .caixa-baixa') ? 'ok' : 'bug'](`dar baixa com disco só leitura: erro "${e.slice(0, 70)}", modal continua: ${!!await w.$('.modal .caixa-baixa')}`);
    await w.keyboard.press('Escape'); await L.esperar(300);

    // 4) Excluir (D-1)
    await limparToasts(w);
    await abrirCorte(w, 'D-1');
    await w.click('.modal button:has-text("Excluir")');
    await w.click('.modal button:has-text("Excluir produto")');
    await L.esperar(1200);
    let t = await toasts(w);
    R[t.some((x) => MSG_DISCO.test(x)) ? 'ok' : 'bug'](`excluir com disco só leitura: avisos ${JSON.stringify(t).slice(0, 160)}`);
    await w.evaluate(() => window.UI.fecharTodosModais()); await L.esperar(300);
    await w.evaluate(() => window.UI.app.irPara('pesquisa')); await L.esperar(800);
    R[await w.$('.tabela-linha:has-text("D-1")') ? 'ok' : 'bug']('D-1 continua na Pesquisa depois da exclusão que falhou');

    // 5) Desfazer baixa (D-2)
    await limparToasts(w);
    await abrirCorte(w, 'D-2');
    await w.click('.modal button:has-text("Desfazer baixa")');
    await w.click('.modal-p button:has-text("Desfazer baixa")');
    await L.esperar(1200);
    t = await toasts(w);
    R[t.some((x) => MSG_DISCO.test(x)) ? 'ok' : 'bug'](`desfazer baixa com disco só leitura: avisos ${JSON.stringify(t).slice(0, 160)}`);
    await w.evaluate(() => window.UI.fecharTodosModais()); await L.esperar(300);

    // 6) Carregar backup
    await limparToasts(w);
    await A.app.evaluate(({ dialog }, a) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [a] }); }, arqBackup);
    await w.evaluate(() => window.UI.app.irPara('configuracoes'));
    await w.click('.config-item[data-secao=backup]');
    await w.click('button:has-text("Carregar backup")');
    await w.click('.modal button:has-text("Escolher arquivo")');
    await L.esperar(1500);
    t = await toasts(w);
    R[t.some((x) => MSG_DISCO.test(x)) ? 'ok' : 'bug'](`carregar backup com disco só leitura: avisos ${JSON.stringify(t).slice(0, 160)}`);

    // 7) Criar perfil (Configurações → Perfis)
    await limparToasts(w);
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfis-conta .perfil-linha, .perfis-conta .vazio');
    R.info('Perfis com disco só leitura: ' + (await w.evaluate(() => document.querySelector('.config-conteudo').innerText)).replace(/\s+/g, ' ').slice(0, 200));
    // Perfis → listar grava a lista recebida da nuvem: com o disco só leitura a seção mostra o erro de disco.
    if (await w.$('.perfis-acoes button:has-text("Criar perfil")')) {
      await w.click('.perfis-acoes button:has-text("Criar perfil")');
      await w.fill('.modal [name=nome]', 'Bia');
      await w.keyboard.press('Enter');
      await L.esperar(1500);
      e = await erroVisivel(w, '.modal .msg-erro');
      t = await toasts(w);
      R.info(`criar perfil com disco só leitura: erro no modal "${e.slice(0, 80)}", avisos ${JSON.stringify(t).slice(0, 120)}`);
      await w.evaluate(() => window.UI.fecharTodosModais()); await L.esperar(500);
    } else {
      const txt = await w.evaluate(() => document.querySelector('.perfis-conta').innerText);
      R[MSG_DISCO.test(txt) ? 'ok' : 'bug']('Configurações → Perfis com disco só leitura mostra o erro de disco na lista');
    }

    // 8) Trocar perfil → escolher (grava o último perfil)
    await limparToasts(w);
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Trocar perfil")');
    await L.esperarFase(A, 'perfis');
    await w.waitForSelector('.perfis-lista');
    await w.click('.perfil-circulo:has-text("Ana")');
    await L.esperar(1500);
    t = await toasts(w);
    const f = await L.fase(A);
    R.info(`escolher perfil com disco só leitura: fase ${f}, avisos ${JSON.stringify(t).slice(0, 160)}`);
    if (f === 'perfis') {
      const hab = await w.evaluate(() => [...document.querySelectorAll('.perfil-circulo')].every((b) => !b.disabled));
      R[hab && t.some((x) => MSG_DISCO.test(x)) ? 'ok' : 'bug'](`perfil não escolhido: círculos habilitados ${hab}, aviso de disco ${t.some((x) => MSG_DISCO.test(x))}`);
    }
    if (f === 'app') {
      // 9) Sincronizar agora (a rodada grava o que recebe) e mudar o nome da conta
      await limparToasts(w);
      await w.click('.sync');
      await L.esperar(3000);
      t = await toasts(w);
      const bt = (await w.textContent('.sync')).trim();
      R[!t.some((x) => /Sincronizado com a nuvem/.test(x)) && bt !== 'Sincronizado' ? 'ok' : 'bug'](`"Sincronizar agora" com disco só leitura: avisos ${JSON.stringify(t).slice(0, 160)}, botão "${bt}"`);
      await limparToasts(w);
      await w.evaluate(() => window.UI.app.irPara('configuracoes'));
      await w.click('.config-item[data-secao=conta]');
      await w.fill('.config-conteudo [name=nome]', 'Conta Disco 2');
      await w.click('.config-conteudo button:has-text("Salvar nome")');
      await L.esperar(2000);
      e = await erroVisivel(w, '.config-conteudo form .msg-erro');
      t = await toasts(w);
      R.info(`mudar nome da conta com disco só leitura: erro "${e.slice(0, 80)}", avisos ${JSON.stringify(t).slice(0, 120)}, barra "${await w.textContent('.barra-perfil-conta')}"`);
    }
    R.info('main (stderr) com "disco": '+ A.saida.join('').split('\n').filter((l) => /disco|EROFS/i.test(l)).slice(0, 5).join(' | '));

    // ================= Disco volta =================
    ro(false);
    if (await L.fase(A) === 'perfis') { await w.click('.perfil-circulo:has-text("Ana")'); await L.esperarFase(A, 'app'); }
    await w.evaluate(() => window.UI.app.irPara('home')); await L.esperar(500);
    await limparToasts(w);
    await lancar(w, 'Cliente Disco', 'D-OK');
    await w.waitForSelector('.mov-linha:has-text("D-OK")', { timeout: 5000 }).then(() => R.ok('disco de volta: lançar funciona'), () => R.bug('disco de volta: lançar não funcionou'));
    await L.esperar(1500);
    const depois = await lerLocal(ud, U);
    const refs = (d) => (Array.isArray(d.cortes) ? d.cortes : Object.values(d.cortes || {})).map((c) => c.referencia + (c.data_saida ? '(saiu)' : '') + ':' + c.total_pecas).sort();
    R.info('antes: ' + refs(antes).join(', ') + ' · depois: ' + refs(depois).join(', '));
    const okDados = !refs(depois).some((r) => /D-RO|D-BK|:99/.test(r)) && refs(depois).includes('D-1:10') && refs(depois).includes('D-2(saiu):10');
    R[okDados ? 'ok' : 'bug']('dados gravados depois do disco voltar: nada das tentativas que falharam ficou');

    await w.click('.sync');
    await w.waitForFunction(() => document.querySelector('.sync').textContent.trim() === 'Sincronizado', null, { timeout: 15000 })
      .then(() => R.ok('disco de volta: "Sincronizar agora" volta a mostrar "Sincronizado"'), async () => R.bug('disco de volta: botão "' + await w.textContent('.sync') + '"'));

    // ================= Disco cheio (ENOSPC) =================
    const filler = path.join(contas, 'enche.bin');
    try { execFileSync('dd', ['if=/dev/zero', 'of=' + filler, 'bs=1M', 'count=20'], { stdio: 'ignore' }); } catch { /* enche até o limite */ }
    await limparToasts(w);
    await lancar(w, 'Cliente Disco', 'D-CHEIO');
    await L.esperar(1200);
    e = await erroVisivel(w, '.reg-form .msg-erro');
    R[MSG_DISCO.test(e) ? 'ok' : 'bug'](`lançar com disco cheio: erro "${e.slice(0, 80)}"`);
    fs.rmSync(filler, { force: true });
    await w.click('.reg-form button[type=submit]');
    await w.waitForSelector('.mov-linha:has-text("D-CHEIO")', { timeout: 5000 }).then(() => R.ok('espaço liberado: o mesmo formulário lança'), () => R.bug('espaço liberado: o formulário não lançou'));

    // ================= ARQUIVO_OCUPADO ao abrir a conta =================
    // Programa fechado e aberto de novo (a conta aberta antes fica na memória do processo): o dados.json não pode
    // ser lido (aqui um diretório no lugar dele → EISDIR; no Windows, arquivo travado → EBUSY/EPERM).
    await L.esperar(1500);
    await L.fecharJanela(A);
    const dj = path.join(contas, U, 'dados.json');
    fs.renameSync(dj, dj + '.guardado');
    fs.mkdirSync(dj);
    const A2 = await L.abrir(amb, 'A');
    const w2 = A2.w;
    await L.esperar(1000);
    R.info('tela inicial com o arquivo ilegível: ' + (await w2.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 120));
    await L.entrarUI(A2, U, SENHA);
    await L.esperar(3000);
    e = await erroVisivel(w2, '.modal-login .msg-erro') || await erroVisivel(w2, 'form.form-auth .msg-erro');
    R[MSG_OCUPADO.test(e) && await L.fase(A2) === 'inicial' ? 'ok' : 'bug'](`abrir a conta com dados.json ilegível: erro "${e.slice(0, 90)}", fase ${await L.fase(A2)}`);
    R[fs.statSync(dj).isDirectory() && fs.existsSync(dj + '.guardado') ? 'ok' : 'bug']('nada foi gravado por cima dos dados');
    fs.rmdirSync(dj); fs.renameSync(dj + '.guardado', dj);
    await w2.keyboard.press('Enter'); // a senha continua no campo
    await L.esperarFase(A2, 'perfis').then(() => R.ok('arquivo de volta: a conta abre'), () => R.bug('arquivo de volta: a conta não abriu'));
    await L.escolherPerfil(A2, 'Ana');
    await w2.waitForSelector('.mov-linha:has-text("D-CHEIO")', { timeout: 8000 }).then(() => R.ok('cortes de antes aparecem'), () => R.bug('cortes de antes não aparecem'));

    const erros = [...A.erros, ...A2.erros].filter((x) => !/Erro de disco em|EROFS|ENOSPC/.test(x));
    if (erros.length) erros.slice(0, 8).forEach((x) => R.bug('console/main: ' + x)); else R.ok('sem erros inesperados no console/processo');
    await L.foto(amb, A, 'fim');
  } catch (err) {
    R.bug('falhou: ' + (err.stack || err.message));
    if (amb.apps[0]) await L.foto(amb, amb.apps[0], 'falha');
  } finally {
    await L.encerrarTudo(amb);
    try { execFileSync('umount', [contas]); } catch (e2) { console.log('umount falhou:', e2.message); }
    console.log('\n' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' BUG(s)');
  }
})();
