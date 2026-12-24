'use strict';
// QA5 — internet cai por muito tempo num computador (PC3): ele continua lançando; a vaga de uso dele expira (3 min)
// e um 4º computador entra no lugar. Quando a internet volta, o PC3 fica na espera COM alterações pendentes; elas
// não podem se perder: sobem quando a vaga volta. Também: "Sair da conta" na espera com pendências e abrir de novo.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa5-offline.js   (~5 min)
const net = require('node:net');
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'off' + suf;
const SENHA = 'senha123';
const limpo = (t) => String(t).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));

function proxy(portaDestino) {
  const conexoes = new Set();
  let ligado = true;
  const srv = net.createServer((c) => {
    if (!ligado) { c.destroy(); return; }
    const s = net.connect(portaDestino, '127.0.0.1');
    conexoes.add(c); conexoes.add(s);
    c.pipe(s); s.pipe(c);
    const fim = () => { c.destroy(); s.destroy(); conexoes.delete(c); conexoes.delete(s); };
    c.on('error', fim); s.on('error', fim); c.on('close', fim); s.on('close', fim);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({
    url: 'http://localhost:' + srv.address().port,
    cair() { ligado = false; for (const c of conexoes) c.destroy(); },
    voltar() { ligado = true; },
    fechar() { ligado = false; for (const c of conexoes) c.destroy(); srv.close(); },
  })));
}

(async () => {
  const amb = L.criarAmbiente('qa5-offline');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const px = await proxy(amb.porta);
  try {
    const P1 = await L.abrir(amb, 'P1');
    await L.registrarUI(P1, 'Lavanderia Boa Esperança', U, SENHA);
    await L.esperarFase(P1, 'pagamento');
    await P1.w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(P1, 'Moacir');
    const P2 = await L.abrir(amb, 'P2');
    await L.entrarUI(P2, U, SENHA); await L.escolherPerfil(P2, 'Mikael');
    const P3 = await L.abrir(amb, 'P3', { env: { CC_NUVEM_URL: px.url } });
    await L.entrarUI(P3, U, SENHA); await L.escolherPerfil(P3, 'Kátia');
    const w3 = P3.w;
    const base = await P1.w.evaluate((d) => window.cc.cortes.criar({ cliente: 'Comum', referencia: 'C-1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: d }), hoje());
    await syncAgora(P1); await syncAgora(P3); await syncAgora(P2);

    px.cair();
    await syncAgora(P3);
    await w3.waitForSelector('.sync-off', { timeout: 40000 });
    const t0 = Date.now();
    // Kátia trabalha offline pela tela: lança 2 e dá baixa no C-1
    for (const ref of ['K-OFF-1', 'K-OFF-2']) {
      await w3.focus('.reg-form [name=cliente]'); await w3.keyboard.type('Cliente Offline'); await w3.keyboard.press('Tab');
      await w3.keyboard.type(ref); await w3.keyboard.press('Tab'); await w3.keyboard.type('5'); await w3.keyboard.press('Tab'); await w3.keyboard.type('2,00'); await w3.keyboard.press('Enter');
      await w3.waitForSelector(`.toast:has-text("${ref}")`);
    }
    await w3.evaluate((id) => window.cc.cortes.darBaixa(id), base.id);
    await L.esperar(300);
    R.info('PC3 offline: ' + limpo(await w3.textContent('.sync')));
    // Mikael edita o C-1 no PC2 (valor) enquanto o PC3 está fora
    await P2.w.evaluate((id) => window.cc.cortes.editar(id, { valor_peca_centavos: 250 }), base.id);
    await syncAgora(P2);
    // espera a vaga do PC3 expirar (3 min sem sincronizar)
    const falta = 3 * 60_000 + 15_000 - (Date.now() - t0);
    console.log(`esperando ${Math.round(falta / 1000)} s a vaga do PC3 expirar...`);
    const manter = setInterval(() => { syncAgora(P1).catch(() => {}); syncAgora(P2).catch(() => {}); }, 30_000);
    await L.esperar(falta);
    const P4 = await L.abrir(amb, 'P4');
    await L.entrarUI(P4, U, SENHA);
    await L.esperarFase(P4, 'perfis', 20000).then(() => R.ok('PC4 entrou na vaga do PC3 (sem internet há mais de 3 min)'), async () => R.bug('PC4 não entrou: fase ' + await L.fase(P4)));
    await L.escolherPerfil(P4, 'Moacir');
    // internet volta no PC3
    px.voltar();
    await syncAgora(P3);
    const fase3 = await L.esperarFase(P3, 'limite', 40000).then(() => 'limite', async () => L.fase(P3));
    if (fase3 === 'limite') R.ok('PC3 voltou e ficou na espera (3 usando)'); else R.bug('PC3 depois de voltar: fase ' + fase3);
    const txtEsp = limpo(await w3.textContent('#raiz'));
    const avisaPend = /pendente|não foram enviad|ainda não subi/i.test(txtEsp);
    if (avisaPend) R.ok('espera avisa que há alterações não enviadas'); else R.info('espera NÃO menciona as 3 alterações pendentes deste computador');
    await L.foto(amb, P3, 'espera-com-pendentes');
    const pendNuvem = await P1.w.evaluate(async () => { await window.cc.sync.agora().catch(() => {}); return window.cc.cortes.pesquisar({ cliente: 'Cliente Offline' }).then((l) => l.length); });
    R.info('na nuvem (visto do PC1) antes da vaga: ' + pendNuvem + ' cortes do PC3');
    // Sair da conta na espera e abrir de novo (as pendências continuam guardadas?)
    await w3.click('.tela-limite-uso button:has-text("Sair da conta")');
    await L.esperarFase(P3, 'inicial');
    // PC4 fecha → vaga
    await L.fecharJanela(P4);
    await L.entrarUI(P3, U, SENHA);
    await L.esperarFase(P3, 'perfis', 30000).then(() => R.ok('PC3 abriu de novo depois que o PC4 fechou'), async () => R.bug('PC3 reabrir: ' + await L.fase(P3)));
    await L.escolherPerfil(P3, 'Kátia');
    await syncAgora(P3); await L.esperar(500); await syncAgora(P3); await syncAgora(P1);
    const n1 = await P1.w.evaluate(() => window.cc.cortes.pesquisar({ cliente: 'Cliente Offline' }).then((l) => l.length));
    if (n1 === 2) R.ok('os 2 cortes lançados offline chegaram ao PC1 (nada perdido)'); else R.bug('PC1 tem ' + n1 + ' cortes do PC3 offline');
    const c1 = await P1.w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'C-1' }).then((l) => l[0]));
    if (c1.data_saida && c1.valor_peca_centavos === 250 && c1.saida_por === 'Kátia') R.ok('C-1: baixa offline (Kátia) + valor do Mikael mesclados'); else R.bug('C-1: ' + JSON.stringify({ saida: c1.data_saida, valor: c1.valor_peca_centavos, por: c1.saida_por }));
    const sync3 = limpo(await w3.textContent('.sync'));
    if (sync3 === 'Sincronizado') R.ok('PC3: Sincronizado'); else R.bug('PC3 sync: ' + sync3);
    clearInterval(manter);

    const erros = amb.apps.flatMap((p) => p.erros).filter((e) => !/net::ERR_|ECONNREFUSED|ECONNRESET|socket hang up|fetch failed/.test(e));
    if (!erros.length) R.ok('sem erros no console/processo principal'); else R.bug('erros: ' + erros.slice(0, 6).join(' || '));
    if (amb.log.length) R.bug('nuvem: ' + amb.log.slice(0, 3).join(' | '));
  } catch (e) {
    R.bug('EXCEÇÃO: ' + (e && e.stack || e));
    for (const p of amb.apps) await L.foto(amb, p, 'excecao-' + p.nome);
  } finally {
    px.fechar();
    await L.encerrarTudo(amb);
    console.log('\n' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' bug(s)');
  }
})();
