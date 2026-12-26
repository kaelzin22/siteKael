'use strict';
// QA3 — Configurações → Backup em 2 computadores REAIS (A e B na mesma conta): baixar, carregar o mesmo arquivo
// depois de excluir/editar, arquivo com corte novo (vai para B), backup de OUTRA conta, arquivo corrompido,
// arquivo de outro programa, arquivo antigo com baixas de mais de 12 meses e linhas inválidas.
// Os diálogos do Windows são trocados no processo principal por respostas fixas.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa3-backup.js
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'qa3b' + suf;
const SENHA = 'senha123';
const hoje = () => new Date().toISOString().slice(0, 10);
const diasAtras = (n) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);

async function dialogoAbrir(pc, arquivo) {
  await pc.app.evaluate(({ dialog }, a) => { dialog.showOpenDialog = async () => ({ canceled: !a, filePaths: a ? [a] : [] }); }, arquivo);
}
async function dialogoSalvar(pc, arquivo) {
  await pc.app.evaluate(({ dialog }, a) => { dialog.showSaveDialog = async () => ({ canceled: !a, filePath: a || undefined }); }, arquivo);
}
async function ultimoToast(w, ms = 8000) {
  await w.waitForSelector('.toast', { timeout: ms });
  await L.esperar(300);
  return w.$$eval('.toast', (l) => l[l.length - 1].textContent);
}
async function carregarUI(pc, arquivo) {
  const w = pc.w;
  await w.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  await dialogoAbrir(pc, arquivo);
  await w.click('button:has-text("Carregar backup")');
  await w.click('.modal button:has-text("Escolher arquivo")');
  return ultimoToast(w);
}
const pesquisar = (pc, f = {}) => pc.w.evaluate((x) => window.cc.cortes.pesquisar(x), f);
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));

(async () => {
  const amb = L.criarAmbiente('qa3-backup');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A');
    await L.registrarUI(A, 'Backup QA3', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Ana');
    const B = await L.abrir(amb, 'B');
    await L.entrarUI(B, U, SENHA);
    await L.escolherPerfil(B, 'Ana');
    const w = A.w;
    await w.evaluate(async () => {
      for (const r of ['B-1', 'B-2', 'B-3']) await window.cc.cortes.criar({ cliente: 'Cliente Backup', referencia: r, total_pecas: 10, valor_peca_centavos: 250, data_entrada: new Date().toISOString().slice(0, 10) });
    });
    await syncAgora(A);
    // ---------- baixar ----------
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=backup]');
    await w.waitForSelector('.backup-info code');
    const arqBaixado = path.join(amb.dir, 'meu-backup.json');
    await dialogoSalvar(A, arqBaixado);
    await w.click('button:has-text("Baixar backup")');
    const tB = await ultimoToast(w);
    const conteudo = fs.existsSync(arqBaixado) ? JSON.parse(fs.readFileSync(arqBaixado, 'utf8')) : null;
    if (conteudo && conteudo.cortes.length === 3 && conteudo.usuario === U) R.ok('baixar backup: "' + tB + '" (3 cortes)'); else R.bug('baixar backup: ' + tB + ' ' + JSON.stringify(conteudo && conteudo.cortes.length));
    // cancelar o diálogo: nada acontece
    await w.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    await dialogoSalvar(A, null);
    await w.click('button:has-text("Baixar backup")');
    await L.esperar(800);
    if (await w.$('.toast')) R.bug('cancelar "Baixar backup" mostrou aviso: ' + await w.textContent('.toast')); else R.ok('cancelar o diálogo de salvar: sem aviso');

    // ---------- excluir + editar, depois carregar o MESMO arquivo ----------
    const l = await pesquisar(A);
    const b1 = l.find((c) => c.referencia === 'B-1'), b2 = l.find((c) => c.referencia === 'B-2');
    await w.evaluate(([i1, i2]) => Promise.all([window.cc.cortes.excluir(i1), window.cc.cortes.editar(i2, { total_pecas: 99 })]), [b1.id, b2.id]);
    await syncAgora(A);
    let t = await carregarUI(A, arqBaixado);
    let depois = await pesquisar(A);
    R.info('carregar o mesmo arquivo depois de excluir/editar: "' + t + '"');
    if (depois.some((c) => c.referencia === 'B-1')) {
      await L.esperar(1200); await syncAgora(A);
      const aindaB1 = (await pesquisar(A)).some((c) => c.referencia === 'B-1');
      if (aindaB1) R.bug('carregar backup ressuscitou o corte excluído B-1 (continua depois de sincronizar)');
      else R.info('carregar backup trouxe de volta B-1 (excluído) por um instante e contou como "restaurado"; a nuvem o apagou de novo na sincronização');
    }
    if (depois.find((c) => c.referencia === 'B-2').total_pecas !== 99) R.bug('carregar backup desfez a edição mais nova de B-2');
    if (/já estavam iguais/.test(t)) R.bug('mensagem diz "já estavam iguais" para cortes excluídos/editados depois do backup: "' + t + '"');

    // ---------- arquivo com 1 corte novo → aparece em B ----------
    const novoId = crypto.randomUUID();
    const base = { app: 'controle-cortes', versao: 1, usuario: U, gerado_em: new Date().toISOString() };
    const corte = (id, ref, extra = {}) => ({ id, cliente: 'Cliente Backup', referencia: ref, total_pecas: 5, valor_peca_centavos: 100, data_entrada: diasAtras(3), data_saida: null, observacao: '', entrada_por: 'Ana', saida_por: '', alterado_por: 'Ana', criado_em: new Date(Date.now() - 3 * 86400_000).toISOString(), alterado_em: new Date(Date.now() - 3 * 86400_000).toISOString(), ...extra });
    const arqNovo = path.join(amb.dir, 'novo.json');
    fs.writeFileSync(arqNovo, JSON.stringify({ ...base, cortes: [corte(novoId, 'NOVO-1')] }));
    t = await carregarUI(A, arqNovo);
    if (/1 produto/.test(t)) R.ok('arquivo com corte novo: "' + t + '"'); else R.bug('arquivo com corte novo: "' + t + '"');
    await L.esperar(1500); await syncAgora(A); await syncAgora(B);
    const emB = await pesquisar(B, { referencia: 'NOVO-1' });
    if (emB.length === 1) R.ok('corte restaurado em A chegou em B'); else R.bug('corte restaurado em A não chegou em B');

    // ---------- backup de OUTRA conta ----------
    const arqOutra = path.join(amb.dir, 'outra.json');
    fs.writeFileSync(arqOutra, JSON.stringify({ ...base, usuario: 'outraempresa', cortes: [corte(crypto.randomUUID(), 'OUTRA-1')] }));
    t = await carregarUI(A, arqOutra);
    const temOutra = (await pesquisar(A, { referencia: 'OUTRA-1' })).length;
    if (/outraempresa/.test(t) && !temOutra) R.ok('backup de outra conta recusado: "' + t + '"'); else R.bug(`backup de outra conta: "${t}" importou=${temOutra}`);
    // ---------- corrompido / outro programa / vazio ----------
    const arqRuim = path.join(amb.dir, 'ruim.json');
    fs.writeFileSync(arqRuim, '{"app":"controle-cortes","versao":1,"cortes":[{');
    t = await carregarUI(A, arqRuim);
    if (/não é um backup válido/i.test(t)) R.ok('arquivo corrompido: "' + t + '"'); else R.bug('arquivo corrompido: "' + t + '"');
    fs.writeFileSync(arqRuim, JSON.stringify({ nome: 'planilha' }));
    t = await carregarUI(A, arqRuim);
    if (/não é um backup/i.test(t)) R.ok('arquivo de outro programa: "' + t + '"'); else R.bug('arquivo de outro programa: "' + t + '"');
    // ---------- antigo: baixa há 13 meses + 1 linha inválida + 1 bom ----------
    const arqAntigo = path.join(amb.dir, 'antigo.json');
    const velho = corte(crypto.randomUUID(), 'VELHO-1', { data_entrada: diasAtras(420), data_saida: diasAtras(400), saida_por: 'Ana' });
    const bom = corte(crypto.randomUUID(), 'BOM-1', { data_entrada: diasAtras(200), data_saida: diasAtras(190), saida_por: 'Ana' });
    const invalido = corte('nao-e-uuid', 'INV-1');
    fs.writeFileSync(arqAntigo, JSON.stringify({ ...base, cortes: [velho, bom, invalido] }));
    t = await carregarUI(A, arqAntigo);
    R.info('arquivo antigo (1 baixa > 12 meses, 1 bom, 1 inválido): "' + t + '"');
    depois = await pesquisar(A);
    const temVelho = depois.some((c) => c.referencia === 'VELHO-1'), temBom = depois.some((c) => c.referencia === 'BOM-1');
    if (!temVelho && temBom) R.ok('baixa de mais de 12 meses não volta; a de 190 dias volta'); else R.bug(`retenção no carregar: velho=${temVelho} bom=${temBom}`);
    if (!/inválid|erro|não puderam/i.test(t)) R.bug('linhas inválidas do arquivo não são mencionadas na mensagem: "' + t + '"');
    // ---------- cancelar o diálogo de abrir ----------
    await w.evaluate(() => document.querySelectorAll('.toast').forEach((x) => x.remove()));
    await dialogoAbrir(A, null);
    await w.click('button:has-text("Carregar backup")');
    await w.click('.modal button:has-text("Escolher arquivo")');
    await L.esperar(800);
    if (await w.$('.toast')) R.bug('cancelar "Carregar backup" mostrou: ' + await w.textContent('.toast')); else R.ok('cancelar o diálogo de abrir: sem aviso');
    const ocupadoBtn = await w.$eval('button:has-text("Carregar backup")', (b) => b.disabled);
    if (ocupadoBtn) R.bug('botão "Carregar backup" ficou desativado depois de cancelar');
    // B recebe tudo
    await L.esperar(1200); await syncAgora(A); await syncAgora(B);
    const nA = (await pesquisar(A)).length, nB = (await pesquisar(B)).length;
    if (nA === nB) R.ok(`A e B com os mesmos ${nA} cortes`); else R.bug(`A tem ${nA} cortes, B tem ${nB}`);
    await L.foto(amb, A, 'backup');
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
