'use strict';
// QA21 — 2.500 produtos (com e sem validade, 40 clientes) no app REAL: quanto tempo cada tela leva para aparecer,
// números certos nos cards, a Pesquisa mostra só 300 (avisa), o alerta de vencimento conta certo, digitar na busca
// não trava, timers não se acumulam (trocar de aba 30 vezes) e nenhum erro no console.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1920x1200x24" node test/e2e/qa21-desempenho.js
const L = require('./qa2-lib');
const Q = require('./qa21-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa21d' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const N = 2500;
const texto = (w, sel) => w.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim()).catch(() => '');

(async () => {
  const amb = L.criarAmbiente('qa21-desempenho');
  console.log('dir:', amb.dir);
  await Q.nuvemLocal(amb);
  try {
    const A = await L.abrir(amb, 'A', { largura: 1366, altura: 768 });
    const w = A.w;
    await L.registrarUI(A, 'Atacado Grande', U, SENHA);
    await L.esperarFase(A, 'pagamento', 20000);
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Caixa');
    const hoje = await w.evaluate(() => window.UI.hoje());
    // 2.500 produtos: 40 clientes; 1 a cada 10 com validade (metade vencida/perto); 1 a cada 7 já saiu.
    let esperado = { estoque: 0, itens: 0, valor: 0, alerta: 0 };
    const cortes = [];
    for (let i = 0; i < N; i++) {
      const entrada = L.diaAntes(hoje, i % 300);
      const c = { cliente: 'Cliente ' + String(i % 40).padStart(2, '0'), referencia: 'R-' + i, total_pecas: 1 + (i % 50), valor_peca_centavos: 100 + (i % 997), data_entrada: entrada };
      if (i % 10 === 0) c.data_validade = L.diaAntes(hoje, (i % 20 === 0) ? 3 : -40); // metade vencida há 3 dias, metade daqui a 40
      if (i % 7 === 0) c.data_saida = hoje;
      cortes.push(c);
      if (!c.data_saida) {
        esperado.estoque++; esperado.itens += c.total_pecas; esperado.valor += c.total_pecas * c.valor_peca_centavos;
        if (c.data_validade && c.data_validade < hoje) esperado.alerta++;
      }
    }
    const t0 = Date.now();
    await L.semearCortes(amb, U, SENHA, cortes);
    R.info(`semeados ${N} produtos em ${Date.now() - t0} ms`);
    const t1 = Date.now();
    await w.evaluate(() => window.cc.sync.agora());
    await w.waitForFunction((n) => window.cc.cortes.pesquisar({ limite: 5000 }).then((l) => l.length >= n), N, { timeout: 60000, polling: 500 });
    R.info(`sincronizou ${N} produtos em ${Date.now() - t1} ms`);

    const medir = async (rotulo, fn, limiteMs) => {
      const t = Date.now(); await fn(); const ms = Date.now() - t;
      conferir(ms < limiteMs, `${rotulo}: ${ms} ms`, `${rotulo}: lento (${ms} ms > ${limiteMs})`);
      return ms;
    };
    await medir('Estoque com 2.500', async () => { await w.click('.aba[data-aba=estoque]'); await w.waitForSelector('.tab-estoque .tabela-linha'); }, 3000);
    const cards = await w.$$eval('.stats .stat', (l) => l.map((s) => s.innerText.replace(/\s+/g, ' ').trim()));
    const fmt = (n) => n.toLocaleString('pt-BR');
    const real = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
    conferir(cards[0].includes(fmt(esperado.estoque)) && cards[0].includes('40 clientes') && cards[1].includes(fmt(esperado.itens)) && cards[2].replace(/\u00a0/g, ' ').includes(real(esperado.valor)),
      `cards: ${fmt(esperado.estoque)} produtos, ${fmt(esperado.itens)} itens, ${real(esperado.valor)}`, `cards: ${JSON.stringify(cards)} esperado ${JSON.stringify(esperado)}`);
    const nLinhas = await w.$$eval('.tab-estoque .tabela-linha', (l) => l.length);
    R.info(`Estoque desenha ${nLinhas} linhas de uma vez`);
    await medir('Estoque: escolher um cliente', async () => { await w.click('.porcli-linha:has-text("Cliente 07")'); await w.waitForFunction(() => /de Cliente 07/.test(document.querySelector('.tabela-cartao h2').textContent)); }, 2000);
    await w.click('.filtro-x');
    await medir('Estoque: ordenar por dias', async () => { await w.click('.cab-ordenar'); await L.esperar(50); await w.waitForSelector('.tab-estoque .tabela-linha'); }, 2500);
    await medir('Vencimentos', async () => { await w.click('.seg-btn[data-vista=validade]'); await w.waitForSelector('.tab-validade .tabela-linha'); }, 2500);
    const alerta = await texto(w, '.alerta-validade');
    conferir(alerta === `${fmt(esperado.alerta)} produtos em vencimento`, 'alerta: ' + alerta, `alerta "${alerta}" esperado ${esperado.alerta}`);
    await w.click('.seg-btn[data-vista=geral]');
    await medir('Pesquisa com 2.500', async () => { await w.click('.aba[data-aba=pesquisa]'); await w.waitForSelector('.tab-pesquisa .tabela-linha'); }, 2500);
    const info = await texto(w, '.res-info');
    conferir(/^Mostrando os 300 mais recentes/.test(info), 'Pesquisa: ' + info, 'Pesquisa info: ' + info);
    // digitar rápido na busca
    const tDig = Date.now();
    await w.click('.busca-cartao [name=referencia]');
    await w.keyboard.type('R-123', { delay: 30 });
    await w.waitForFunction(() => /resultado/.test(document.querySelector('.res-info').textContent) && !/Mostrando/.test(document.querySelector('.res-info').textContent), null, { timeout: 5000 });
    const info2 = await texto(w, '.res-info');
    R.info(`busca "R-123": ${info2} (${Date.now() - tDig} ms)`);
    conferir(/^11 resultados/.test(info2), 'busca "R-123" acha R-123 e R-1230..R-1239 (11)', 'busca R-123: ' + info2);
    await medir('Home com 2.500', async () => { await w.click('.aba[data-aba=home]'); await w.waitForSelector('.mov-linha'); }, 2500);
    // lançar com 2.500 (aviso de duplicado + lista)
    await medir('registrar 1 produto com 2.500 na conta', async () => {
      await Q.lancarUI(w, { cliente: 'Cliente 01', referencia: 'NOVO-1', itens: 2, valor: '1,00' });
      await w.waitForSelector('.mov-linha:has-text("NOVO-1")');
    }, 3000);

    // timers: trocar de aba 30 vezes não acumula intervalos
    const contarTimers = () => w.evaluate(() => window.__timersVivos ? window.__timersVivos.size : -1);
    await w.evaluate(() => {
      if (window.__timersVivos) return;
      const vivos = new Set(); window.__timersVivos = vivos;
      const si = window.setInterval, ci = window.clearInterval;
      window.setInterval = function (...a) { const id = si.apply(this, a); vivos.add(id); return id; };
      window.clearInterval = function (id) { vivos.delete(id); return ci.call(this, id); };
    });
    const base = await contarTimers();
    for (let i = 0; i < 10; i++) {
      for (const aba of ['pesquisa', 'estoque', 'configuracoes', 'home']) { await w.click(`.aba[data-aba=${aba}]`); await L.esperar(60); }
      await w.click('.config-item[data-secao=computadores]').catch(() => {});
    }
    await w.click('.aba[data-aba=configuracoes]');
    for (const s of ['conta', 'perfis', 'backup', 'computadores', 'assinatura', 'conta']) { await w.click(`.config-item[data-secao=${s}]`); await L.esperar(100); }
    await w.click('.aba[data-aba=home]');
    await L.esperar(500);
    const depois = await contarTimers();
    conferir(depois - base <= 1, `timers: ${base} → ${depois} depois de 40 trocas de aba`, `timers acumulando: ${base} → ${depois}`);
    // trocar de perfil e voltar 5 vezes
    for (let i = 0; i < 5; i++) {
      await w.click('.barra-perfil'); await w.click('.menu-item:has-text("Trocar perfil")');
      await L.esperarFase(A, 'perfis'); await w.click('.perfil-circulo:has-text("Caixa")'); await L.esperarFase(A, 'app');
    }
    await L.esperar(500);
    const depois2 = await contarTimers();
    conferir(depois2 - base <= 1, `timers depois de trocar de perfil 5 vezes: ${depois2}`, `timers acumulando ao trocar de perfil: ${base} → ${depois2}`);
    const mem = await w.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : -1);
    R.info('memória da tela: ' + mem + ' MB');

    for (const pc of amb.apps) {
      const e = pc.erros.filter((x) => !/Failed to load resource|net::ERR/.test(x));
      conferir(!e.length, `${pc.nome}: nenhum erro no console`, `${pc.nome}: ${e.length} erro(s): ${e.slice(0, 4).join(' | ')}`);
    }
  } catch (e) {
    R.bug('o roteiro parou: ' + (e && e.stack || e));
  } finally {
    for (const pc of amb.apps) { try { await Promise.race([pc.app.close(), L.esperar(5000)]); } catch { /* */ } L.matar(pc); }
    await amb.nuvemObj.fechar().catch(() => {});
    console.log('\nRESUMO: ' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' BUG(s)');
  }
})();
