'use strict';
// QA2 — fechar o programa quando a nuvem NÃO responde (conexão aceita mas sem resposta, ex.: wi-fi ruim) e
// quando a nuvem está fora do ar (conexão recusada). Não pode travar: deve sair em ~2-3 s.
// Um proxy local fica entre o app e a nuvem e pode passar a "engolir" as requisições.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa2-fechar-travado.js
const http = require('node:http');
const L = require('./qa2-lib');

const R = L.relatorio();
const USU = 'qa2ft' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';

(async () => {
  const amb = L.criarAmbiente('fechar');
  await L.iniciarNuvem(amb);
  const urlNuvem = amb.url;
  let modo = 'passar';
  const pedidos = [];
  const proxy = http.createServer((req, res) => {
    pedidos.push(`${Date.now() % 100000} ${modo} ${req.method} ${req.url}`);
    if (modo === 'engolir') return; // nunca responde
    const p = http.request(urlNuvem + req.url, { method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(p);
  });
  await new Promise((ok) => proxy.listen(0, ok));
  amb.url = `http://localhost:${proxy.address().port}`; // o app fala com o proxy
  try {
    for (const [nome, cenario] of [['A', 'engolir'], ['B', 'engolir-durante-sync']]) {
      modo = 'passar';
      const pc = await L.abrir(amb, nome);
      if (nome === 'A') {
        await L.registrarUI(pc, 'Fechar QA2', USU, SENHA);
        await L.esperarFase(pc, 'pagamento');
        await pc.w.click('button:has-text("Simular pagamento (teste)")');
        await L.esperarFase(pc, 'perfis', 20000);
      } else {
        await L.entrarUI(pc, USU, SENHA);
      }
      await L.escolherPerfil(pc, 'Ana');
      await L.esperar(1500);
      modo = 'engolir';
      if (cenario === 'engolir-durante-sync') { pc.w.evaluate(() => window.cc.sync.agora()).catch(() => {}); await L.esperar(300); }
      const n0 = pedidos.length;
      const f = await L.fecharJanela(pc, 20000);
      console.log(`${nome} (${cenario}): ${f.r} em ${f.ms} ms; últimos pedidos:`, pedidos.slice(Math.max(0, n0 - 4)), 'n0=', n0, 'fim', Date.now() % 100000);
      if (f.r === 'saiu' && f.ms <= 3500) R.ok(`${nome}: nuvem sem responder (${cenario}) → fechou em ${f.ms} ms`);
      else R.bug(`${nome}: nuvem sem responder (${cenario}) → ${f.r} em ${f.ms} ms`);
      amb.apps = amb.apps.filter((p) => p !== pc);
    }
    // conexão recusada (proxy fechado)
    modo = 'passar';
    const C = await L.abrir(amb, 'C');
    await L.entrarUI(C, USU, SENHA);
    await L.escolherPerfil(C, 'Ana');
    await L.esperar(1000);
    await new Promise((ok) => { proxy.close(ok); proxy.closeAllConnections(); });
    const f = await L.fecharJanela(C, 20000);
    if (f.r === 'saiu' && f.ms <= 3500) R.ok(`C: nuvem fora do ar (conexão recusada) → fechou em ${f.ms} ms`); else R.bug(`C: conexão recusada → ${f.r} em ${f.ms} ms`);
    amb.apps = amb.apps.filter((p) => p !== C);
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
  } finally {
    try { proxy.close(); proxy.closeAllConnections(); } catch { /* */ }
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
