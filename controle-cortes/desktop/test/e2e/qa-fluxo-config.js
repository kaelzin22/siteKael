'use strict';
// Configurações no app real: Conta (nome 80 chars, senha), Perfis (renomear/excluir/criar, limite, nome 40),
// Backup (baixar/carregar com diálogo simulado), Computadores (remover outro), Assinatura (contador, histórico,
// pagar antecipado), e robustez (abas rápidas, cliques duplos, Esc, Ctrl+N, 1024x768).
const fs = require('node:fs');
const path = require('node:path');
const L = require('./qa-fluxo-lib');
const assert = require('node:assert');

const USU = process.env.QA_USU;
const SENHA = process.env.QA_SENHA || 'senha123';
const NOME80 = 'Lavanderia e Costura Industrial Boa Esperança do Vale do Rio Grande Ltda ME 1234'.slice(0, 80);
const NOME40 = 'Maria Aparecida dos Santos Oliveira Lima'.slice(0, 40);
const ok = (t) => console.log('OK  ' + t);
const toastTxt = (w) => w.$$eval('.toast', (l) => l.map((x) => x.textContent).join(' | '));

async function abrirConta(w, senha = SENHA) {
  await w.click(`.perfil-circulo[data-usuario="${USU}"]`);
  await w.fill('.modal-login [name=senha]', senha);
  await w.keyboard.press('Enter');
}

(async () => {
  const { app, w } = await L.abrir('jornada-' + USU);
  try {
    await abrirConta(w);
    await L.esperarFase(w, 'perfis');
    await w.click('.perfil-circulo >> nth=0');
    await L.esperarFase(w, 'app');
    const perfilEu = await w.textContent('.barra-perfil-nome');

    // ---------- Conta: nome ----------
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=conta]');
    const nomeAntigo = await w.inputValue('[name=nome]');
    await w.fill('[name=nome]', '   ');
    await w.click('button:has-text("Salvar nome")');
    await w.waitForSelector('.msg-erro:has-text("Informe o nome")');
    await w.fill('[name=nome]', nomeAntigo);
    await w.click('button:has-text("Salvar nome")');
    await w.waitForSelector('.msg-erro:has-text("mesmo")');
    await w.fill('[name=nome]', NOME80 + 'XYZ'); // maxlength corta em 80
    assert.strictEqual((await w.inputValue('[name=nome]')).length, 80);
    await w.dblclick('button:has-text("Salvar nome")'); // clique duplo
    await L.esperarToast(w, 'Nome da conta atualizado');
    assert.strictEqual(await w.textContent('.barra-perfil-conta'), NOME80);
    await L.foto(w, 'c01-conta-nome80');
    console.log('   layout 1366:', await L.problemasLayout(w));
    ok('nome da conta: vazio/igual recusados, 80 chars salvo (clique duplo), barra atualizada');

    // ---------- Conta: senha ----------
    const fs1 = async (a, n, n2, esperado) => {
      await w.fill('[name=atual]', a); await w.fill('[name=nova]', n); await w.fill('[name=nova2]', n2);
      await w.click('button:has-text("Mudar senha")');
      await w.waitForSelector(`form:has([name=atual]) .msg-erro:has-text("${esperado}")`, { timeout: 5000 });
    };
    await fs1('', 'x', 'x', 'senha atual');
    await fs1(SENHA, '123', '123', 'pelo menos 6');
    await fs1(SENHA, 'nova4567', 'nova4568', 'confirmação');
    await fs1(SENHA, SENHA, SENHA, 'igual');
    await w.fill('[name=atual]', 'errada99'); await w.fill('[name=nova]', 'nova4567'); await w.fill('[name=nova2]', 'nova4567');
    await w.click('button:has-text("Mudar senha")');
    await w.waitForSelector('form:has([name=atual]) .msg-erro:not([hidden])');
    console.log('   senha atual errada →', await w.textContent('form:has([name=atual]) .msg-erro'), '| fase:', await L.fase(w));
    assert.strictEqual(await L.fase(w), 'app', 'senha atual errada não pode derrubar a sessão');
    await w.fill('[name=atual]', SENHA); await w.fill('[name=nova]', 'nova4567'); await w.fill('[name=nova2]', 'nova4567');
    await w.click('button:has-text("Mudar senha")');
    await L.esperarToast(w, 'Senha da conta alterada');
    ok('senha: validações locais, senha atual errada recusada sem sair, troca ok');

    // efeito real: sair e entrar com a antiga falha, nova funciona
    await w.click('.barra-perfil'); await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(w, 'inicial');
    await w.waitForSelector(`.perfil-circulo[data-usuario="${USU}"]:has-text("${NOME80.slice(0, 20)}")`);
    await L.foto(w, 'c02-circulo-nome80');
    console.log('   layout círculos:', await L.problemasLayout(w));
    await abrirConta(w, SENHA);
    await w.waitForSelector('.modal-login .msg-erro:not([hidden])');
    await w.fill('.modal-login [name=senha]', 'nova4567'); await w.keyboard.press('Enter');
    await L.esperarFase(w, 'perfis');
    await L.foto(w, 'c03-perfis-nome80');
    ok('senha antiga recusada, nova aceita; círculo mostra o nome novo');
    await w.click(`.perfil-circulo:has-text("${perfilEu}")`);
    await L.esperarFase(w, 'app');
    await w.click('.aba-config'); await w.click('.config-item[data-secao=conta]');
    await w.fill('[name=atual]', 'nova4567'); await w.fill('[name=nova]', SENHA); await w.fill('[name=nova2]', SENHA);
    await w.click('button:has-text("Mudar senha")');
    await L.esperarToast(w, 'Senha da conta alterada');

    // ---------- Perfis ----------
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfil-linha');
    const nPerfis = await w.$$eval('.perfil-linha', (l) => l.length);
    console.log('   perfis:', nPerfis, '|', await w.textContent('.perfis-acoes'));
    assert.ok(await w.$eval('.perfil-eu button:has-text("Excluir")', (b) => b.disabled), 'não exclui o próprio perfil');
    // renomear um outro para um nome que já existe
    const outro = await w.$eval('.perfil-linha:not(.perfil-eu) strong', (e) => e.textContent);
    await w.click('.perfil-linha:not(.perfil-eu) button:has-text("Renomear")');
    await w.fill('.modal [name=nome]', perfilEu.toUpperCase());
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal .msg-erro:not([hidden])');
    console.log('   renomear p/ nome existente →', await w.textContent('.modal .msg-erro'));
    await w.fill('.modal [name=nome]', NOME40 + 'ZZ');
    assert.strictEqual((await w.inputValue('.modal [name=nome]')).length, 40);
    await w.keyboard.press('Enter');
    await L.esperarToast(w, 'Perfil renomeado');
    await w.waitForSelector(`.perfil-linha strong:has-text("${NOME40}")`);
    await L.foto(w, 'c04-perfis-nome40');
    console.log('   layout perfis:', await L.problemasLayout(w));
    // Esc fecha modal de renomear sem salvar
    await w.click('.perfil-linha.perfil-eu button:has-text("Renomear")');
    await w.fill('.modal [name=nome]', 'Nao salvar');
    await w.keyboard.press('Escape');
    await w.waitForTimeout(300);
    assert.strictEqual(await w.$$eval('.modal-fundo', (l) => l.length), 0);
    assert.strictEqual(await w.textContent('.barra-perfil-nome'), perfilEu);
    // renomear o próprio perfil atualiza a barra
    await w.click('.perfil-linha.perfil-eu button:has-text("Renomear")');
    await w.fill('.modal [name=nome]', perfilEu + ' QA');
    await w.click('.modal button:has-text("Salvar")');
    await L.esperarToast(w, 'Perfil renomeado');
    await w.waitForSelector(`.barra-perfil-nome:has-text("${perfilEu} QA")`);
    // excluir o de nome longo e criar de novo
    await w.click(`.perfil-linha:has-text("${NOME40}") button:has-text("Excluir")`);
    await w.click('.modal button:has-text("Excluir perfil")');
    await L.esperarToast(w, 'Perfil excluído');
    await w.waitForSelector('.perfis-acoes button:has-text("Criar perfil")');
    await w.click('.perfis-acoes button:has-text("Criar perfil")');
    await w.fill('.modal [name=nome]', outro);
    await w.keyboard.press('Enter');
    await L.esperarToast(w, "criado.");
    await w.waitForSelector('.perfis-acoes:has-text("limite")');
    // volta o nome do próprio perfil
    await w.click('.perfil-linha.perfil-eu button:has-text("Renomear")');
    await w.fill('.modal [name=nome]', perfilEu);
    await w.keyboard.press('Enter');
    await L.esperarToast(w, 'Perfil renomeado');
    ok('perfis: não exclui o próprio, nome repetido recusado, 40 chars, Esc cancela, renomear o próprio atualiza a barra, excluir/criar, limite 3');

    // ---------- Backup ----------
    await w.click('.config-item[data-secao=backup]');
    await w.waitForSelector('.backup-info code');
    const destino = path.join(L.QA_DIR, 'backup-baixado-' + Date.now() + '.json');
    await app.evaluate(({ dialog }, arq) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: arq });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [arq] });
    }, destino);
    await w.click('button:has-text("Baixar backup")');
    await L.esperarToast(w, 'Backup salvo');
    const bk = JSON.parse(fs.readFileSync(destino, 'utf8'));
    console.log('   backup baixado:', Object.keys(bk).join(','), '| cortes:', (bk.cortes || []).length);
    await w.click('button:has-text("Carregar backup")');
    await w.click('.modal button:has-text("Escolher arquivo")');
    await w.waitForSelector('.toast:has-text("Backup restaurado")', { timeout: 8000 });
    console.log('   carregar →', await toastTxt(w));
    // arquivo inválido
    fs.writeFileSync(destino + '.ruim.json', '{"nada":1}');
    await app.evaluate(({ dialog }, arq) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [arq] }); }, destino + '.ruim.json');
    await w.click('button:has-text("Carregar backup")');
    await w.click('.modal button:has-text("Escolher arquivo")');
    await w.waitForSelector('.toast-erro', { timeout: 8000 });
    console.log('   backup inválido →', await w.textContent('.toast-erro'));
    // cancelado
    await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); });
    await w.click('button:has-text("Baixar backup")');
    await w.waitForTimeout(500);
    await L.foto(w, 'c05-backup');
    ok('backup: info, baixar (arquivo válido), carregar, arquivo inválido com erro, cancelar sem erro');

    // ---------- Computadores ----------
    await w.click('.config-item[data-secao=computadores]');
    await w.waitForSelector('.aparelho');
    const aps = await w.$$eval('.aparelho', (l) => l.map((x) => x.textContent.replace(/\s+/g, ' ')));
    console.log('   computadores:', aps, '|', await w.textContent('.config-conteudo .contador'));
    assert.strictEqual(await w.$$eval('.aparelho.atual', (l) => l.length), 1);
    if (aps.length > 1) {
      await w.click('.aparelho:not(.atual) button:has-text("Remover")');
      await w.click('.modal button:has-text("Desconectar")');
      await L.esperarToast(w, 'Computador desconectado');
      await w.waitForTimeout(500);
      assert.strictEqual(await w.$$eval('.aparelho', (l) => l.length), aps.length - 1);
    }
    await L.foto(w, 'c06-computadores');
    ok('computadores: "Este computador" marcado, remover outro');

    // ---------- Assinatura ----------
    await w.click('.config-item[data-secao=assinatura]');
    await w.waitForSelector('.contagem-num');
    const num = Number(await w.textContent('.contagem-num'));
    const pagoAte = await w.evaluate(() => window.UI.app.estado.login.conta.pago_ate);
    const hojeBr = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    const diasEsperados = Math.round((Date.parse(pagoAte) - Date.parse(hojeBr)) / 86400e3);
    console.log('   contador:', num, '| esperado:', diasEsperados, '| pago_ate', pagoAte, '|', (await w.textContent('.assin-topo')).replace(/\s+/g, ' '));
    assert.strictEqual(num, diasEsperados);
    const nHist = await w.$$eval('.hist-linha', (l) => l.length);
    console.log('   histórico:', nHist, 'linhas;', await w.$$eval('.hist-linha', (l) => l.slice(0, 2).map((x) => x.textContent)));
    await L.foto(w, 'c07-assinatura');
    // pagar antecipado
    await w.click('button:has-text("Pagar agora")');
    await L.esperarFase(w, 'pagamento');
    await w.waitForSelector('button:has-text("Voltar ao sistema")');
    await L.foto(w, 'c08-pagar-antecipado');
    await w.click('button:has-text("Simular pagamento (teste)")');
    const t0 = Date.now();
    await w.waitForSelector('text=Pagamento confirmado', { timeout: 12000 });
    console.log('   antecipado confirmado em', Date.now() - t0, 'ms');
    await L.esperarFase(w, 'app', 8000);
    await w.click('.aba-config'); await w.click('.config-item[data-secao=assinatura]');
    await w.waitForSelector('.contagem-num');
    const num2 = Number(await w.textContent('.contagem-num'));
    console.log('   depois de pagar antecipado: contador', num2, '| histórico', await w.$$eval('.hist-linha', (l) => l.length));
    assert.ok(num2 >= num + 28, 'mês somado ao fim do período');
    assert.strictEqual(await w.$$eval('.hist-linha', (l) => l.length), nHist + 1);
    ok('assinatura: contador certo, histórico, pagar antecipado soma 1 mês e volta ao app');

    // ---------- Robustez ----------
    const abas = ['home', 'pesquisa', 'estoque', 'configuracoes'];
    for (let i = 0; i < 40; i++) {
      const a = abas[i % 4];
      await w.click(a === 'configuracoes' ? '.aba-config' : `.aba[data-aba=${a}]`, { delay: 0 });
    }
    await w.waitForTimeout(800);
    for (let i = 1; i <= 3; i++) { await w.keyboard.press('Control+' + i); await w.waitForTimeout(150); }
    assert.strictEqual(await w.evaluate(() => window.UI.app.estado.aba), 'estoque');
    // Esc / Enter em modal de confirmação (Excluir corte não; usa o menu do perfil)
    await w.click('.barra-perfil'); await w.keyboard.press('Escape');
    assert.ok(await w.$eval('.menu-perfil', (m) => m.hidden));
    // 1024x768 em todas as abas
    await L.tamanho(app, 1024, 768);
    for (const a of abas) {
      await w.click(a === 'configuracoes' ? '.aba-config' : `.aba[data-aba=${a}]`);
      await w.waitForTimeout(700);
      const p = await L.problemasLayout(w);
      if (p.length) console.log(`   layout 1024 ${a}:`, p);
      await L.foto(w, 'c1024-' + a);
    }
    for (const s of ['conta', 'perfis', 'backup', 'computadores', 'assinatura']) {
      await w.click(`.config-item[data-secao=${s}]`); await w.waitForTimeout(600);
      const p = await L.problemasLayout(w);
      if (p.length) console.log(`   layout 1024 config/${s}:`, p);
      await L.foto(w, 'c1024-config-' + s);
    }
    // Tab percorre a barra
    await w.click('.aba[data-aba=home]');
    await w.focus('.barra-perfil');
    const focos = [];
    for (let i = 0; i < 7; i++) { await w.keyboard.press('Tab'); focos.push(await w.evaluate(() => { const e = document.activeElement; return (e.className || e.tagName) + ':' + (e.textContent || e.name || '').trim().slice(0, 15); })); }
    console.log('   ordem do Tab:', focos.join(' → '));
    // restaura o nome da conta
    await L.tamanho(app, 1366, 768);
    await w.click('.aba-config'); await w.click('.config-item[data-secao=conta]');
    await w.fill('[name=nome]', nomeAntigo); await w.click('button:has-text("Salvar nome")');
    await L.esperarToast(w, 'Nome da conta atualizado');
    console.log('ERROS DE CONSOLE:', w.erros);
    assert.deepStrictEqual(w.erros, []);
    ok('robustez: 40 cliques rápidos nas abas, Ctrl+1..3, Esc no menu, 1024x768, Tab; console limpo');
  } catch (e) {
    await L.foto(w, 'c99-falha').catch(() => {});
    console.error('FALHOU:', e);
    console.log('ERROS DE CONSOLE:', w.erros);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
})();
