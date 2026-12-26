'use strict';
// QA5 — backup como a dona usaria (app REAL): o backup automático existe em Documentos e é atualizado a cada
// alteração (a tela mostra "Último salvo"); ela baixa uma cópia para o "pen drive"; a semana segue (exclui, edita,
// dá baixa, lança mais); ela carrega a cópia antiga (nada do que mudou depois pode voltar atrás); num computador
// novo, entra na conta e carrega a cópia; e por fim um "desastre": a nuvem perde um corte que só o backup tem.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa5-backup.js
const fs = require('node:fs');
const path = require('node:path');
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'bkp' + suf;
const SENHA = 'senha123';
const limpo = (t) => String(t).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const diasAtras = (n) => { const d = new Date(hoje() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));
const pesquisar = (pc, f = {}) => pc.w.evaluate((x) => window.cc.cortes.pesquisar({ limite: 5000, ...x }), f);

async function ultimoToast(w) {
  await w.waitForSelector('.toast', { timeout: 10000 });
  await L.esperar(300);
  return w.$$eval('.toast', (l) => l[l.length - 1].textContent.replace(/\u00a0/g, ' '));
}
async function carregarUI(pc, arquivo) {
  const w = pc.w;
  await w.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  await pc.app.evaluate(({ dialog }, a) => { dialog.showOpenDialog = async () => ({ canceled: !a, filePaths: a ? [a] : [] }); }, arquivo);
  await w.click('button:has-text("Carregar backup")');
  await w.waitForSelector('.modal:has-text("Carregar um backup?")');
  await w.click('.modal button:has-text("Escolher arquivo")');
  return ultimoToast(w);
}
async function irBackup(w) {
  await w.click('.aba-config'); await w.click('.config-item[data-secao=backup]');
  await w.waitForSelector('.backup-info .info-linha');
}

(async () => {
  const amb = L.criarAmbiente('qa5-backup');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A');
    const w = A.w;
    await L.registrarUI(A, 'Lavanderia Boa Esperança', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(A, 'Moacir');
    const ids = await w.evaluate(async (datas) => {
      const out = [];
      for (let i = 0; i < 12; i++) out.push((await window.cc.cortes.criar({ cliente: i % 2 ? 'José' : 'Ateliê Bom Fio', referencia: 'BK-' + (i + 1), total_pecas: 10 + i, valor_peca_centavos: 199, data_entrada: datas[i % datas.length] })).id);
      return out;
    }, [diasAtras(10), diasAtras(5), diasAtras(1)]);
    await w.evaluate((id) => window.cc.cortes.darBaixa(id), ids[0]);
    await syncAgora(A);
    await L.esperar(1500);
    // ---------- automático ----------
    const arqAuto = path.join(amb.dir, 'home-A', 'BN Estoque', U, 'backup-bn-estoque.json');
    const existe = fs.existsSync(arqAuto);
    if (existe) R.ok('backup automático em Documentos/BN Estoque/<usuario>/'); else R.bug('backup automático não encontrado em ' + arqAuto + ' : ' + JSON.stringify(fs.readdirSync(path.join(amb.dir, 'home-A'), { recursive: true }).slice(0, 15)));
    const lerAuto = () => JSON.parse(fs.readFileSync(arqAuto, 'utf8'));
    const nAuto = (j) => (Array.isArray(j.cortes) ? j.cortes.length : -1);
    if (existe && nAuto(lerAuto()) === 12) R.ok('backup automático tem os 12 cortes'); else if (existe) R.bug('backup automático: ' + nAuto(lerAuto()) + ' cortes');
    await irBackup(w);
    const info1 = limpo(await w.textContent('.backup-info'));
    if (/Último salvo\s*\d{2}\/\d{2}\/\d{4} às \d{2}:\d{2} \(agora mesmo\)/.test(info1) && info1.includes(U)) R.ok('Backup: ' + info1.slice(info1.indexOf('Último'))); else R.bug('Backup info: ' + info1);
    const m0 = fs.statSync(arqAuto).mtimeMs;
    await w.evaluate((d) => window.cc.cortes.criar({ cliente: 'Kátia Modas', referencia: 'BK-13', total_pecas: 7, valor_peca_centavos: 500, data_entrada: d }), hoje());
    await L.esperar(2000);
    if (fs.statSync(arqAuto).mtimeMs > m0 && nAuto(lerAuto()) === 13) R.ok('backup automático atualiza depois de lançar (13 cortes)'); else R.bug('backup automático não atualizou: ' + nAuto(lerAuto()));

    // ---------- baixar ----------
    const pen = path.join(amb.dir, 'pendrive'); fs.mkdirSync(pen);
    const arqPen = path.join(pen, 'copia-semana1.json');
    await A.app.evaluate(({ dialog }, a) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: a }); }, arqPen);
    await w.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    await w.click('button:has-text("Baixar backup")');
    const tBaixar = await ultimoToast(w);
    if (fs.existsSync(arqPen) && tBaixar.includes(arqPen)) R.ok('Baixar backup: ' + tBaixar); else R.bug('Baixar: ' + tBaixar);
    // cancelar o diálogo: nada acontece
    await A.app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); });
    await w.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    await w.click('button:has-text("Baixar backup")');
    await L.esperar(800);
    if (!(await w.$('.toast'))) R.ok('Baixar cancelado: sem aviso'); else R.bug('Baixar cancelado mostrou: ' + await ultimoToast(w));

    // ---------- a semana segue ----------
    await w.evaluate(async (l) => {
      await window.cc.cortes.excluir(l[1]); await window.cc.cortes.excluir(l[2]);
      await window.cc.cortes.editar(l[3], { total_pecas: 999 });
      await window.cc.cortes.darBaixa(l[4]);
      await window.cc.cortes.desfazerBaixa(l[0]);
    }, ids);
    await syncAgora(A);
    const antes = await pesquisar(A);
    // ---------- carregar a cópia antiga ----------
    const t1 = await carregarUI(A, arqPen);
    R.info('carregar cópia antiga: ' + t1);
    const logo = (await pesquisar(A)).map((c) => c.referencia).filter((r) => !antes.some((x) => x.referencia === r));
    R.info('logo depois de carregar (antes de sincronizar) apareceram: ' + JSON.stringify(logo));
    await syncAgora(A);
    const depois = await pesquisar(A);
    const mapa = (l) => Object.fromEntries(l.map((c) => [c.referencia, [c.total_pecas, c.data_saida || null]]));
    const ma = mapa(antes), md = mapa(depois);
    const diferencas = Object.keys({ ...ma, ...md }).filter((k) => JSON.stringify(ma[k]) !== JSON.stringify(md[k]));
    if (!diferencas.length) R.ok(`cópia antiga não desfaz nada (${depois.length} cortes iguais: excluídos continuam excluídos, edição/baixa/desfazer mantidos)`);
    else R.bug('cópia antiga mudou: ' + diferencas.map((k) => `${k}: ${JSON.stringify(ma[k])} → ${JSON.stringify(md[k])}`).join('; '));
    if (/nenhum produto precisou ser restaurado/.test(t1)) R.ok('mensagem: nenhum restaurado'); else R.bug('mensagem esperava "nenhum": ' + t1);

    // ---------- computador novo ----------
    const B = await L.abrir(amb, 'B');
    await L.entrarUI(B, U, SENHA); await L.escolherPerfil(B, 'Kátia');
    await syncAgora(B);
    const nB = (await pesquisar(B)).length;
    if (nB === antes.length) R.ok(`PC novo recebeu da nuvem os ${nB} cortes`); else R.bug(`PC novo: ${nB} cortes, esperado ${antes.length}`);
    await irBackup(B.w);
    const infoB = limpo(await B.w.textContent('.backup-info'));
    R.info('PC novo, backup: ' + infoB.slice(infoB.indexOf('Último')));
    const t2 = await carregarUI(B, arqPen);
    R.info('PC novo carregou a cópia: ' + t2);
    if ((await pesquisar(B)).length === nB) R.ok('PC novo: cópia antiga não muda nada'); else R.bug('PC novo: cópia mudou a quantidade');

    // ---------- desastre: corte que só existe no backup (de outro arquivo editado à mão: novo id) ----------
    const j = JSON.parse(fs.readFileSync(arqPen, 'utf8'));
    const extra = { ...j.cortes.find((c) => c.referencia === 'BK-6') };
    extra.id = '11111111-2222-4333-8444-' + suf.padStart(12, '0').slice(-12).replace(/[^0-9a-f]/g, 'a');
    extra.referencia = 'BK-SO-NO-BACKUP';
    j.cortes.push(extra);
    const arqDes = path.join(pen, 'copia-extra.json');
    fs.writeFileSync(arqDes, JSON.stringify(j));
    const t3 = await carregarUI(B, arqDes);
    R.info('cópia com 1 corte novo: ' + t3);
    if (/^Backup carregado: 1 produto restaurado/.test(t3)) R.ok('"1 corte restaurado" (singular)'); else R.bug('mensagem 1 restaurado: ' + t3);
    await syncAgora(B); await syncAgora(A);
    const temA = (await pesquisar(A, { referencia: 'BK-SO-NO-BACKUP' })).length;
    if (temA === 1) R.ok('corte restaurado no PC novo chegou ao PC antigo pela nuvem'); else R.bug('corte restaurado não chegou ao PC A');
    // Home do PC B mostra o corte restaurado
    await B.w.click('.aba[data-aba=home]');
    await B.w.waitForSelector('.mov-linha');
    const movB = await B.w.$$eval('.mov-linha', (l) => l.map((x) => x.textContent));
    R.info('Home PC B (1ª linha): ' + movB[0]);

    // ---------- arquivo errado ----------
    await irBackup(B.w);
    const lixo = path.join(pen, 'foto.json'); fs.writeFileSync(lixo, '{"isto": "não é backup"}');
    const t4 = await carregarUI(B, lixo);
    if (/backup|arquivo/i.test(t4) && !/carregado:/.test(t4)) R.ok('arquivo que não é backup: ' + t4); else R.bug('arquivo errado: ' + t4);

    const erros = amb.apps.flatMap((p) => p.erros);
    if (!erros.length) R.ok('sem erros no console/processo principal'); else R.bug('erros: ' + erros.slice(0, 6).join(' || '));
    if (amb.log.length) R.bug('nuvem: ' + amb.log.slice(0, 3).join(' | '));
  } catch (e) {
    R.bug('EXCEÇÃO: ' + (e && e.stack || e));
    for (const p of amb.apps) await L.foto(amb, p, 'excecao-' + p.nome);
  } finally {
    await L.encerrarTudo(amb);
    console.log('\n' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' bug(s)');
  }
})();
