'use strict';
// QA21 — jornada completa de uma empresa pequena em vários dias, no app REAL contra a nuvem real (no próprio script,
// relógio controlável): criar conta (e-mail + código), teste grátis, perfis com e sem PIN, produtos com e sem
// validade e com entrada antiga, pesquisa, edição, baixa, exclusão, Vencimentos + alerta, backup, teste grátis
// acabando ("Seu teste grátis acabou..."), pagamento R$ 89,90, vencimento e renovação. Confere números, telas,
// elementos fixos sobrepostos, layout em 1024×560 e 1920×1080, palavras antigas e erros no console.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1920x1200x24" node test/e2e/qa21-jornada.js
const fs = require('node:fs');
const path = require('node:path');
const L = require('./qa2-lib');
const Q = require('./qa21-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa21j' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const MSG_TESTE = 'Seu teste grátis acabou. Agora assine para continuar usando.';
const texto = (w, sel) => w.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim()).catch(() => '');
const cards = (w) => w.$$eval('.stats .stat', (l) => l.map((s) => s.innerText.replace(/\s+/g, ' ').trim()));

(async () => {
  const amb = L.criarAmbiente('qa21-jornada');
  console.log('dir:', amb.dir);
  await Q.nuvemLocal(amb);
  try {
    const A = await L.abrir(amb, 'A', { largura: 1366, altura: 768 });
    const w = A.w;
    await L.vigiarToasts(A);

    // ================= Dia 1: instalar e criar a conta =================
    await L.registrarUI(A, 'Mercadinho São José', U, SENHA);
    await L.esperarFase(A, 'pagamento', 20000);
    const h1 = await texto(w, '.pag-h1');
    await w.waitForSelector('.pag-preco strong');
    const preco = await texto(w, '.pag-preco strong');
    const gerar = await texto(w, 'button:has-text("Gerar cobrança")');
    conferir(h1 === 'Falta pouco! Ative sua assinatura' && preco === 'R$ 89,90' && /Gerar cobrança de R\$ 89,90/.test(gerar),
      `conta nova → pagamento: "${h1}", ${preco}, "${gerar}"`, `pagamento da conta nova: "${h1}" / "${preco}" / "${gerar}"`);
    const pv = await Q.palavrasVelhas(w);
    conferir(!pv.length, 'pagamento: sem "corte/peça/lote"', 'pagamento com palavras antigas: ' + pv.join(', '));

    // admin dá 24 h de teste: a tela libera sozinha
    const rT = await L.admin(amb, 'teste_gratis', U, { horas: 24 });
    conferir(rT.status === 200, 'admin deu 24 h de teste grátis', 'teste grátis: ' + rT.status + JSON.stringify(rT.corpo));
    await w.waitForSelector('.pag-ok h2', { timeout: 20000 });
    conferir((await texto(w, '.pag-ok h2')) === 'Teste grátis liberado!', 'tela de pagamento → "Teste grátis liberado!"', 'liberação: ' + await texto(w, '.pag-ok h2'));
    await L.esperarFase(A, 'perfis', 15000);

    // ================= Perfis: Moacir sem PIN, Kátia com PIN =================
    await w.waitForSelector('form.primeiro-perfil');
    await w.fill('form.primeiro-perfil [name=nome]', 'Moacir Souza');
    await w.click('form.primeiro-perfil button[type=submit]');
    await w.waitForSelector('.perfil-circulo:has-text("Moacir")');
    await w.click('.perfil-mais');
    await w.fill('.modal [name=nome]', 'Kátia');
    await w.click('.modal button:has-text("Criar PIN")').catch(() => {});
    const temPinCampo = await w.$('.modal [name=pin_novo]');
    if (temPinCampo) {
      await w.fill('.modal [name=pin_novo]', '135790');
      await w.fill('.modal [name=pin_novo2]', '135790');
    }
    await w.keyboard.press('Enter');
    await w.waitForSelector('.perfil-circulo.perfil-com-pin:has-text("Kátia")', { timeout: 10000 })
      .then(() => R.ok('perfil "Kátia" criado com PIN (cadeado)'), () => R.bug('perfil com PIN não apareceu com cadeado'));
    const cont = await texto(w, '.contador-perfis');
    conferir(/2 de 3 perfis/.test(cont), 'contador "2 de 3 perfis"', 'contador de perfis: ' + cont);
    // PIN errado, depois certo
    await w.click('.perfil-circulo:has-text("Kátia")');
    await w.waitForSelector('.modal [name=pin]');
    await w.keyboard.type('111111');
    await w.waitForSelector('.modal .msg-erro:not([hidden])', { timeout: 10000 });
    const ePin = await L.erroNaTela(A, '.modal');
    conferir(/PIN incorreto\. Restam 4 tentativas\./.test(ePin), 'PIN errado: "PIN incorreto. Restam 4 tentativas."', 'PIN errado: ' + ePin);
    await w.keyboard.type('135790');
    await L.esperarFase(A, 'app', 15000);
    const quem = await texto(w, '.quem-lanca strong');
    conferir(quem === 'Kátia', 'entrou como Kátia (PIN certo)', 'Lançando como: ' + quem);
    const faixa = await texto(w, '.faixa');
    conferir(/^Teste grátis: faltam 2[34] horas$/.test(faixa), `aviso do teste no canto: "${faixa}"`, 'aviso do teste: ' + faixa);

    // ================= Produtos =================
    const hoje = await w.evaluate(() => window.UI.hoje());
    const d = (n) => L.diaAntes(hoje, n); // n dias antes (negativo = depois)
    const prods = [
      { cliente: 'Padaria Pão Quente', referencia: 'LEITE-1L', itens: 24, valor: '4,99', validade: Q.br(d(-3)) },
      { cliente: 'Padaria Pão Quente', referencia: 'FARINHA-5KG', itens: 10, valor: '21,50' },
      { cliente: 'Hotel Mar Azul', referencia: 'TOALHA-G', itens: 1200, valor: '1.234,56', entrada: Q.br(d(200)), obs: 'entrada antiga' },
      { cliente: 'Hotel Mar Azul', referencia: 'IOGURTE', itens: 6, valor: '2,5', validade: Q.br(d(1)) },
      { cliente: 'Mercado Bom Preço', referencia: 'QUEIJO', itens: 3, valor: '0,99', validade: Q.br(d(-30)) },
    ];
    for (const p of prods) {
      await Q.lancarUI(w, p);
      await w.waitForSelector(`.mov-linha:has-text("${p.referencia}")`, { timeout: 10000 });
    }
    const erroReg = await L.erroNaTela(A);
    conferir(!erroReg, '5 produtos registrados pela Home (com/sem validade, entrada de 200 dias atrás)', 'erro ao registrar: ' + erroReg);
    // entrada há mais de 12 meses é recusada
    await Q.lancarUI(w, { cliente: 'X', referencia: 'VELHO', itens: 1, valor: '1,00', entrada: Q.br(d(400)) });
    await L.esperar(400);
    const eVelho = await L.erroNaTela(A);
    conferir(/no máximo 12 meses atrás/.test(eVelho), 'entrada de 400 dias atrás recusada: ' + eVelho, 'entrada de 400 dias: ' + eVelho);
    await w.click('form.reg-form .link:has-text("Limpar campos")');

    // Home: últimos movimentos (valores R$)
    const linhasHome = await w.$$eval('.mov-linha', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
    const toalha = linhasHome.find((x) => /TOALHA-G/.test(x)) || '';
    conferir(/1\.200/.test(toalha) && /R\$\s?1\.481\.472,00/.test(toalha), 'Home: TOALHA-G 1.200 itens × R$ 1.234,56 = R$ 1.481.472,00', 'Home linha: ' + toalha);
    conferir(linhasHome.length === 5, 'Home: 5 lançamentos na lista', 'Home: ' + linhasHome.length + ' linhas');

    // alerta de vencimento (canto de baixo, à esquerda): LEITE (3 dias), IOGURTE (vencido ontem), QUEIJO (+30, fora)
    await w.waitForSelector('.alerta-validade:not([hidden])', { timeout: 5000 }).catch(() => {});
    const alerta = await texto(w, '.alerta-validade');
    conferir(alerta === '2 produtos em vencimento', 'alerta: "2 produtos em vencimento"', 'alerta: ' + alerta);
    let fx = await Q.fixos(w);
    conferir(!Q.sobrepoe(fx.alerta, fx.faixa), 'alerta (esq.) e aviso do teste (dir.) não se sobrepõem a 1366', 'alerta e aviso sobrepostos: ' + JSON.stringify(fx));

    // ================= Estoque: números =================
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.stats .stat .stat-valor');
    // total = 24*4,99 + 10*21,50 + 1200*1234,56 + 6*2,50 + 3*0,99 = 119,76 + 215 + 1.481.472 + 15 + 2,97 = 1.481.824,73
    let c = await cards(w);
    conferir(/Produtos em estoque 5 de 3 clientes/.test(c[0]) && /Itens em estoque 1\.243/.test(c[1]) && /R\$\s?1\.481\.824,73/.test(c[2]),
      'Estoque: 5 produtos, 3 clientes, 1.243 itens, R$ 1.481.824,73', 'Estoque cards: ' + JSON.stringify(c));
    const linhasEst = await w.$$eval('.tab-estoque .tabela-linha', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
    conferir(/TOALHA-G/.test(linhasEst[0] || '') && /200 dias/.test(linhasEst[0] || ''), 'Estoque: o mais antigo primeiro (TOALHA-G, 200 dias)', 'Estoque ordem: ' + linhasEst[0]);
    // por cliente
    await w.click('.porcli-linha:has-text("Hotel Mar Azul")');
    await w.waitForFunction(() => document.querySelectorAll('.tab-estoque .tabela-linha').length === 2);
    const filtro = await texto(w, '.filtro-ativo .filtro-txt');
    conferir(/2 produtos · 1\.206 itens · R\$\s?1\.481\.487,00/.test(filtro), 'filtro Hotel Mar Azul: 2 produtos · 1.206 itens · R$ 1.481.487,00', 'filtro: ' + filtro);
    await w.click('.filtro-x');
    // Vencimentos
    await w.click('.seg-btn[data-vista=validade]');
    await w.waitForSelector('.tab-validade .tabela-linha');
    const venc = await w.$$eval('.tab-validade .tabela-linha', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
    const contV = await texto(w, '.venc-contadores');
    conferir(venc.length === 3 && /IOGURTE/.test(venc[0]) && /Vencido há 1 dia/.test(venc[0]) && /LEITE-1L/.test(venc[1]) && /Vence em 3 dias/.test(venc[1]) && /QUEIJO/.test(venc[2]),
      'Vencimentos: IOGURTE (vencido há 1 dia), LEITE (3 dias), QUEIJO (30 dias), nessa ordem', 'Vencimentos: ' + JSON.stringify(venc));
    conferir(contV === '1 vencido · 1 vence em até 7 dias · 2 sem validade', 'contadores: ' + contV, 'contadores: ' + contV);

    // ================= Pesquisa, edição, baixa, exclusão =================
    await w.click('.aba[data-aba=pesquisa]');
    await w.fill('.busca-cartao [name=cliente]', 'padaria');
    await w.waitForFunction(() => document.querySelectorAll('.tab-pesquisa .tabela-linha').length === 2, null, { timeout: 5000 }).catch(() => {});
    const info1 = await texto(w, '.res-info');
    conferir(info1 === '2 resultados · 2 em estoque · 0 já saíram', 'Pesquisa "padaria": ' + info1, 'Pesquisa padaria: ' + info1);
    // editar FARINHA: 10 → 12 itens
    await w.click('.tab-pesquisa .tabela-linha:has-text("FARINHA-5KG")');
    await w.click('.modal button:has-text("Editar")');
    await w.fill('.modal [name=total_pecas]', '12');
    const totEd = await texto(w, '.modal .total-valor');
    conferir(totEd === 'R$ 258,00', 'edição: total ao vivo R$ 258,00', 'edição total: ' + totEd);
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal .info-destaque:has-text("R$ 258,00")', { timeout: 10000 })
      .then(() => R.ok('edição salva: detalhe reabre com R$ 258,00'), () => R.bug('detalhe depois de editar não mostra R$ 258,00'));
    const alterado = await texto(w, '.modal .detalhe-alterado');
    conferir(/Última alteração por Kátia/.test(alterado), 'detalhe: "Última alteração por Kátia ..."', 'alterado: ' + alterado);
    // baixa (hoje)
    await w.click('.modal button:has-text("Dar baixa")');
    await w.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
    const tB = (await L.lerToasts(A)).find((t) => /Baixa registrada/.test(t)) || '';
    conferir(tB.includes('Baixa registrada em ' + Q.br(hoje)), 'baixa com a data de hoje: ' + tB, 'aviso da baixa: ' + tB);
    await L.esperar(500);
    const info2 = await texto(w, '.res-info');
    conferir(info2 === '2 resultados · 1 em estoque · 1 já saiu', 'Pesquisa atualizou: ' + info2, 'Pesquisa não atualizou depois da baixa: ' + info2);
    await w.click('.seg-btn:has-text("Saíram")');
    await w.waitForFunction(() => document.querySelectorAll('.tab-pesquisa .tabela-linha').length === 1, null, { timeout: 5000 }).catch(() => {});
    const saiu = await texto(w, '.tab-pesquisa .tabela-linha');
    conferir(saiu.includes('Saiu em ' + Q.br(hoje)) && /FARINHA/.test(saiu), 'filtro Saíram: FARINHA, saiu hoje', 'Saíram: ' + saiu);
    await w.click('.seg-btn:has-text("Todos")');
    await w.click('.busca-cartao button:has-text("Limpar")');
    // excluir QUEIJO
    await w.fill('.busca-cartao [name=referencia]', 'queijo');
    await w.waitForFunction(() => document.querySelectorAll('.tab-pesquisa .tabela-linha').length === 1, null, { timeout: 5000 });
    await w.click('.tab-pesquisa .tabela-linha');
    await w.click('.modal button:has-text("Excluir")');
    await w.click('.modal-perigo button:has-text("Excluir produto")');
    await w.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
    await w.waitForSelector('.tab-pesquisa .vazio', { timeout: 5000 }).then(() => R.ok('excluir: a Pesquisa ficou sem o QUEIJO'), () => R.bug('Pesquisa não atualizou depois de excluir'));
    await w.click('.busca-cartao button:has-text("Limpar")');

    // Estoque depois: 3 em estoque (LEITE, TOALHA, IOGURTE)
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.tab-validade .tabela-linha, .tab-estoque .tabela-linha');
    c = await cards(w);
    conferir(/Produtos em estoque 3 de 2 clientes/.test(c[0]) && /Itens em estoque 1\.230/.test(c[1]) && /R\$\s?1\.481\.606,76/.test(c[2]),
      'Estoque depois de baixa/exclusão: 3 produtos, 1.230 itens, R$ 1.481.606,76', 'Estoque depois: ' + JSON.stringify(c));
    conferir((await texto(w, '.alerta-validade')) === '2 produtos em vencimento', 'alerta continua 2 (QUEIJO não estava no alerta)', 'alerta: ' + await texto(w, '.alerta-validade'));

    // ================= Layouts =================
    for (const [lw, la] of [[1024, 560], [1920, 1080]]) {
      await Q.tamanho(A, lw, la);
      for (const aba of ['home', 'pesquisa', 'estoque', 'configuracoes']) {
        await w.click(`.aba[data-aba=${aba}]`);
        await L.esperar(500);
        const v = await Q.vazamentos(w);
        conferir(!v.length, `${lw}×${la} ${aba}: nada cortado`, `${lw}×${la} ${aba}: ${v.join(' | ')}`);
        await L.foto(amb, A, `${lw}-${aba}`);
      }
      fx = await Q.fixos(w);
      conferir(!Q.sobrepoe(fx.alerta, fx.faixa), `${lw}×${la}: alerta e aviso do teste lado a lado`, `${lw}×${la}: sobrepostos ${JSON.stringify(fx)}`);
    }
    await Q.tamanho(A, 1366, 768);

    // ================= Backup: exportar e importar =================
    const arq = path.join(amb.dir, 'backup-pen.json');
    await A.app.evaluate(({ dialog }, a) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: a }); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [a] }); }, arq);
    await L.irConfig(A, 'backup');
    await w.click('button:has-text("Baixar backup")');
    await L.esperar(1000);
    const tBk = await L.lerToasts(A);
    conferir(fs.existsSync(arq) && tBk.some((t) => t.includes('Backup salvo em')), 'backup baixado: ' + tBk.join(' | '), 'backup: ' + tBk.join(' | '));
    // exclui um produto e restaura pelo backup
    const idLeite = await w.evaluate(async () => (await window.cc.cortes.pesquisar({ referencia: 'LEITE-1L' }))[0].id);
    await w.evaluate((id) => window.cc.cortes.excluir(id), idLeite);
    await w.click('button:has-text("Carregar backup")');
    await w.click('.modal button:has-text("Escolher arquivo")');
    await L.esperar(1500);
    const tImp = await L.lerToasts(A);
    R.info('importar: ' + tImp.join(' | '));
    const voltou = await w.evaluate(async () => (await window.cc.cortes.pesquisar({ referencia: 'LEITE-1L' })).length);
    // Excluído depois do backup: a exclusão é mais nova → não volta (regra: "excluídos" ignorados). Só informa.
    R.info('LEITE-1L depois de carregar o backup (excluído depois do backup): ' + voltou + ' encontrado(s)');

    // ================= Dia 2: teste grátis acaba =================
    await w.click('.aba[data-aba=home]');
    await Q.relogio(amb, Q.DIA + 5 * 60_000);
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(A, 'pagamento', 30000).then(() => R.ok('teste acabou → tela de pagamento na hora'), () => R.bug('teste acabou e a tela não travou'));
    const h1b = await texto(w, '.pag-h1');
    const al = await texto(w, '.pag-alerta strong');
    conferir(h1b === 'Seu teste grátis acabou' && al === MSG_TESTE, `"${h1b}" / "${al}"`, `teste acabou: "${h1b}" / "${al}"`);
    await w.waitForSelector('.pag-status .selo');
    const sit = await texto(w, '.pag-status .selo');
    conferir(sit === 'Teste grátis acabou', 'situação: Teste grátis acabou', 'situação: ' + sit);
    // gerar cobrança Pix
    await w.fill('form.form-pag [name=cpf_cnpj]', '12345678909');
    await w.click('button:has-text("Gerar cobrança de R$ 89,90")');
    await w.waitForSelector('.cob-topo', { timeout: 10000 });
    const cob = await texto(w, '.cob-topo .sub');
    conferir(/^R\$ 89,90 · vence em \d\d\/\d\d\/\d{4}$/.test(cob), 'cobrança Pix: ' + cob, 'cobrança: ' + cob);
    await w.click('button:has-text("Simular pagamento (teste)")');
    await w.waitForSelector('.pag-ok h2:has-text("Pagamento confirmado")', { timeout: 20000 })
      .then(() => R.ok('pagamento simulado → "Pagamento confirmado!"'), () => R.bug('pagamento não confirmou'));
    const ok = await texto(w, '.pag-ok p');
    R.info('confirmação: ' + ok);
    await L.esperarFase(A, 'app', 15000);
    const faixa2 = await w.evaluate(() => { const f = document.querySelector('.faixa'); return f && !f.hidden ? f.textContent : ''; });
    conferir(!faixa2, 'depois de pagar: sem aviso no canto', 'aviso depois de pagar: ' + faixa2);
    const conta = await w.evaluate(() => window.UI.app.estado.login.conta);
    R.info(`pago até ${conta.pago_ate} (hoje ${await w.evaluate(() => window.UI.hojeBrasil())})`);

    // ================= ~1 mês depois: últimos dias e vencimento =================
    const diasAte = await w.evaluate((pa) => window.UI.diasEntre(window.UI.hojeBrasil(), pa), conta.pago_ate);
    await Q.relogio(amb, Q.DIA + 5 * 60_000 + (diasAte - 1) * Q.DIA);
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperar(1500);
    await w.waitForFunction(() => { const f = document.querySelector('.faixa'); return f && !f.hidden; }, null, { timeout: 35000 }).catch(() => {});
    const faixa3 = await texto(w, '.faixa');
    conferir(faixa3 === '1 dia para vencer', 'na véspera: "1 dia para vencer"', 'véspera do vencimento: "' + faixa3 + '"');
    // o alerta de validade se recontou (o dia virou): IOGURTE e LEITE já vencidos
    await L.esperar(31000);
    const alerta2 = await texto(w, '.alerta-validade');
    R.info('alerta depois de ~1 mês: ' + alerta2 + ' · fase ' + await L.fase(A));
    await Q.relogio(amb, Q.DIA + 5 * 60_000 + (diasAte + 1) * Q.DIA);
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(A, 'pagamento', 30000).then(() => R.ok('venceu → tela de pagamento'), () => R.bug('venceu e não travou'));
    const h1c = await texto(w, '.pag-h1');
    conferir(h1c === 'Sua assinatura venceu', 'título: Sua assinatura venceu', 'título vencida: ' + h1c);
    await w.waitForSelector('.pag-status .selo');
    const sit2 = await texto(w, '.pag-status');
    conferir(/Vencida/.test(sit2) && /venceu ontem/.test(sit2), 'situação: Vencida · venceu ontem', 'situação vencida: ' + sit2);
    await w.click('button:has-text("Simular pagamento (teste)")');
    await w.waitForSelector('.pag-ok h2:has-text("Pagamento confirmado")', { timeout: 20000 })
      .then(() => R.ok('renovou: "Pagamento confirmado!"'), () => R.bug('renovação não confirmou'));
    await L.esperarFase(A, 'app', 15000);
    const n = await w.evaluate(async () => (await window.cc.estoque.listar({})).length);
    conferir(n >= 2, 'depois de renovar os produtos continuam lá (' + n + ')', 'produtos depois de renovar: ' + n);

    await Q.relogio(amb, 0);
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
