'use strict';
// QA31 — atualização obrigatória no app REAL (Electron + nuvem local), com o atualizador FALSO de teste
// (test/e2e/atualizador-falso.js, injetado por CC_TESTE_ATUALIZADOR — o programa instalado ignora essa variável):
//  1) versão nova ao abrir: caixa por cima da tela inicial, não dá para clicar nem usar o teclado por trás, nada instala
//     sem o clique; "Atualizar agora" → progresso → o programa fecha para instalar (silencioso e abre de novo);
//  2) erro ao procurar (sem internet): nada bloqueia; procura lenta mostra "Procurando atualizações..." e libera;
//  3) em uso: versão nova achada com um formulário aberto espera ele fechar; caixa "Para continuar usando"; sem o clique
//     não instala; erro no download → "Tentar de novo" → instala; o produto registrado antes chegou à nuvem e a vaga
//     do computador foi liberada (salvou tudo antes de fechar).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa31-atualizacao.js
const fs = require('node:fs');
const path = require('node:path');
const L = require('./qa2-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const FALSO = path.join(__dirname, 'atualizador-falso.js');
const U = 'qa31a' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';

function envFalso(cfg) { return { CC_TESTE_ATUALIZADOR: FALSO, CC_TESTE_ATUALIZACAO: JSON.stringify(cfg) }; }
const caixa = (pc) => pc.w.evaluate(() => { const f = document.querySelector('.atualizacao-fundo'); return f ? f.innerText.replace(/\s+/g, ' ') : null; });
function esperarSaida(pc, ms) {
  const proc = pc.app.process();
  return Promise.race([
    new Promise((ok) => { if (proc.exitCode != null) ok('saiu'); else proc.once('exit', () => ok('saiu')); }),
    L.esperar(ms).then(() => 'aberto'),
  ]);
}
const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

(async () => {
  const amb = L.criarAmbiente('qa31-atualizacao');
  console.log('dir:', amb.dir);
  try {
    await L.iniciarNuvem(amb);

    // ---------- 1) Versão nova ao abrir ----------
    const marcador1 = path.join(amb.dir, 'instalou-1.json');
    let A = await L.abrir(amb, 'A', { largura: 1024, altura: 560, env: envFalso({ versao: '9.9.9', marcador: marcador1 }) });
    await A.w.waitForSelector('.atualizacao-fundo h2:has-text("Atualização disponível")', { timeout: 10000 });
    let t = await caixa(A);
    conferir(/Atualização disponível \(versão 9\.9\.9\)/.test(t) && /Para entrar no sistema, atualize agora/.test(t) && /Atualizar agora/.test(t),
      'ao abrir: caixa "Atualização disponível (versão 9.9.9)" com "Atualizar agora"', 'ao abrir: caixa ' + t);
    const bloqueio = await A.w.evaluate(() => {
      const op = document.querySelector('#raiz .opcao, #raiz button');
      const r = op.getBoundingClientRect();
      const noPonto = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { inerte: document.querySelector('#raiz').inert, porCima: !!(noPonto && noPonto.closest('.atualizacao-fundo')) };
    });
    conferir(bloqueio.inerte && bloqueio.porCima, 'ao abrir: a tela inicial fica por trás (inerte, sem clique)', 'ao abrir: tela inicial clicável ' + JSON.stringify(bloqueio));
    for (let i = 0; i < 6; i++) await A.w.keyboard.press('Tab');
    await A.w.keyboard.press('Escape');
    const foco = await A.w.evaluate(() => !!document.activeElement.closest('.atualizacao-fundo') && !!document.querySelector('.atualizacao-fundo'));
    conferir(foco, 'ao abrir: Tab e Esc não saem da caixa', 'ao abrir: o foco saiu da caixa (ou Esc fechou)');
    await L.esperar(2500);
    conferir(!fs.existsSync(marcador1), 'ao abrir: sem o clique nada é instalado', 'ao abrir: instalou sem clique');
    const saida1 = esperarSaida(A, 20000);
    await A.w.click('.atualizacao-fundo button:has-text("Atualizar agora")');
    const viuProgresso = await A.w.waitForSelector('.atualizacao-fundo progress.atualizacao-progresso', { timeout: 5000 }).then(() => true).catch(() => false);
    conferir(viuProgresso, 'clique: mostra o progresso do download', 'clique: sem progresso');
    const r1 = await saida1;
    const inst1 = fs.existsSync(marcador1) ? JSON.parse(fs.readFileSync(marcador1, 'utf8')) : null;
    conferir(r1 === 'saiu' && inst1 && inst1.silencioso === true && inst1.abrirDepois === true,
      'clique: o programa fecha para instalar (silencioso, abre de novo no fim)', `clique: saída=${r1} instalação=${JSON.stringify(inst1)}`);
    amb.apps = amb.apps.filter((p) => p !== A);

    // ---------- 2) Erro ao procurar: não bloqueia ----------
    A = await L.abrir(amb, 'A', { largura: 1024, altura: 560, env: envFalso({ falharVerificacao: true }) });
    await L.esperar(1500);
    conferir(!(await caixa(A)), 'sem internet ao procurar: nenhuma caixa', 'sem internet ao procurar: caixa ' + (await caixa(A)));
    await A.w.click('.opcao:has-text("Criar conta")', { timeout: 3000 }).then(() => R.ok('sem internet ao procurar: a tela inicial funciona'), (e) => R.bug('sem internet ao procurar: tela travada ' + e.message.slice(0, 120)));
    await L.fecharJanela(A);
    amb.apps = amb.apps.filter((p) => p !== A);
    // Procura lenta (sem versão nova): "Procurando atualizações..." e depois libera sozinho.
    A = await L.abrir(amb, 'A', { largura: 1024, altura: 560, env: envFalso({ demoraMs: 2500 }) });
    t = await caixa(A);
    conferir(/Procurando atualizações/.test(t || ''), 'procura lenta: "Procurando atualizações..." por cima da tela inicial', 'procura lenta: ' + t);
    await A.w.waitForFunction(() => !document.querySelector('.atualizacao-fundo'), null, { timeout: 8000 }).then(() => R.ok('procura lenta: sem versão nova, a caixa some sozinha'), () => R.bug('procura lenta: a caixa não sumiu'));
    await L.fecharJanela(A);
    amb.apps = amb.apps.filter((p) => p !== A);

    // ---------- 3) Em uso ----------
    const marcador3 = path.join(amb.dir, 'instalou-3.json');
    A = await L.abrir(amb, 'A', { largura: 1024, altura: 560, env: envFalso({ versao: null, falhasDownload: 1, marcador: marcador3 }) });
    await L.vigiarToasts(A);
    await L.registrarUI(A, 'Mercado QA31', U, SENHA);
    await L.esperarFase(A, 'pagamento', 15000);
    await L.admin(amb, 'mais_um_mes', U);
    await L.esperarFase(A, 'perfis', 30000).catch(async () => { await A.w.click('button:has-text("Já paguei")').catch(() => {}); await L.esperarFase(A, 'perfis', 20000); });
    await L.escolherPerfil(A, 'Dono');
    conferir(!(await caixa(A)), 'em uso: sem versão nova, nenhuma caixa', 'em uso: caixa sem versão nova');
    const ref = 'ATUALIZA-' + Date.now().toString(36);
    await A.w.evaluate(([r, d]) => window.cc.cortes.criar({ cliente: 'Loja QA31', referencia: r, total_pecas: 3, valor_peca_centavos: 250, data_entrada: d }), [ref, hoje()]);
    // Um formulário aberto (aqui, uma confirmação): a caixa espera ele fechar.
    await A.w.evaluate(() => { window.UI.confirmar({ titulo: 'Formulário aberto', mensagem: 'Preenchendo algo' }); });
    await A.app.evaluate(async () => { globalThis.__ccAtualizadorFalso.cfg.versao = '9.9.10'; await globalThis.__ccAtualizacao.verificar(); });
    await L.esperar(800);
    conferir(!(await caixa(A)), 'em uso: com um formulário aberto a caixa espera', 'em uso: a caixa cobriu o formulário aberto');
    await A.w.click('.modal button:has-text("Cancelar")');
    await A.w.waitForSelector('.atualizacao-fundo h2:has-text("Atualização disponível")', { timeout: 5000 }).catch(() => {});
    t = await caixa(A);
    conferir(/versão 9\.9\.10/.test(t || '') && /Para continuar usando/.test(t || '') && /registrou está salvo/.test(t || ''),
      'em uso: formulário fechado → caixa "Atualização disponível" ("Para continuar usando", "está salvo")', 'em uso: caixa ' + t);
    const atras = await A.w.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: '2', ctrlKey: true, bubbles: true })); return window.UI.app.estado.aba; });
    conferir(atras === 'home', 'em uso: atalhos (Ctrl+2) não agem por trás da caixa', 'em uso: atalho trocou a aba para ' + atras);
    await L.esperar(3000);
    conferir(!fs.existsSync(marcador3), 'em uso: nunca reinicia sozinho sem o clique', 'em uso: instalou sem clique');
    await A.w.click('.atualizacao-fundo button:has-text("Atualizar agora")');
    await A.w.waitForSelector('.atualizacao-fundo button:has-text("Tentar de novo")', { timeout: 10000 }).catch(() => {});
    t = await caixa(A);
    conferir(/Não foi possível baixar a atualização/.test(t || '') && /Tentar de novo/.test(t || ''), 'em uso: erro no download → mensagem e "Tentar de novo"', 'em uso: erro no download: ' + t);
    const saida3 = esperarSaida(A, 30000);
    await A.w.click('.atualizacao-fundo button:has-text("Tentar de novo")');
    const r3 = await saida3;
    const inst3 = fs.existsSync(marcador3) ? JSON.parse(fs.readFileSync(marcador3, 'utf8')) : null;
    conferir(r3 === 'saiu' && inst3 && inst3.versao === '9.9.10', 'em uso: "Tentar de novo" baixa e o programa fecha para instalar', `em uso: saída=${r3} ${JSON.stringify(inst3)}`);
    amb.apps = amb.apps.filter((p) => p !== A);
    // Salvou tudo antes de fechar: o produto está na nuvem e este computador não ocupa mais a vaga.
    const s = await L.entrarApi(amb, U, SENHA, 'conferencia');
    const baixa = await L.api(amb, 'GET', '/v1/sync?desde=0', null, s.token);
    const naNuvem = (baixa.corpo.cortes || []).some((c) => c.referencia === ref);
    conferir(naNuvem, 'em uso: o produto registrado antes de atualizar chegou à nuvem', 'em uso: produto não sincronizado ' + JSON.stringify(baixa.corpo).slice(0, 200));
    await L.api(amb, 'POST', '/v1/sair', {}, s.token);
    const aps = await L.aparelhosDaConta(amb, U);
    const doApp = aps.filter((a) => a.nome !== 'conferencia');
    conferir(doApp.length && doApp.every((a) => !a.em_uso), 'em uso: a vaga do computador foi liberada antes de fechar', 'em uso: vaga ocupada ' + JSON.stringify(doApp));

    for (const pc of amb.apps) for (const e of pc.erros) R.bug('erro: ' + e);
  } catch (e) {
    R.bug('roteiro parou: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : e));
  } finally {
    await L.encerrarTudo(amb);
    const bugs = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\nQA31 atualização: ${R.linhas.length - bugs} OK, ${bugs} BUG`);
  }
})();
