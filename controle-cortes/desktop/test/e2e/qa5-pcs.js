'use strict';
// QA5 — vida real com VÁRIOS computadores (apps REAIS): a dona instala em 3 PCs, depois no 4º (espera vaga e
// libera quando um fecha) e no 5º; o 6º vê o aviso de limite, ela remove um PC velho e ele entra. No meio:
// a internet de um PC cai por um tempo (proxy derrubado) enquanto os outros trabalham; duas pessoas mexem no
// mesmo corte; alguém renomeia um perfil; a dona troca a senha (os outros voltam para a tela inicial).
// No fim o admin (mickael2254) confere a linha da conta em Clientes.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa5-pcs.js
const net = require('node:net');
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'lavboa' + suf;
let SENHA = 'boaesp2026';
const limpo = (t) => String(t).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const syncAgora = (pc) => pc.w.evaluate(() => window.cc.sync.agora().catch((e) => ({ erro: e.codigo })));
const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

// Proxy TCP para derrubar a "internet" de um computador.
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
  const amb = L.criarAmbiente('qa5-pcs');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const px = await proxy(amb.porta);
  try {
    // ---------- PC1 (escritório): cria a conta e paga ----------
    const P1 = await L.abrir(amb, 'P1');
    await L.registrarUI(P1, 'Lavanderia Boa Esperança', U, SENHA);
    await L.esperarFase(P1, 'pagamento');
    await P1.w.click('button:has-text("Simular pagamento (teste)")');
    await L.escolherPerfil(P1, 'Moacir');
    for (const n of ['Mikael', 'Kátia']) await P1.w.evaluate((x) => window.cc.perfis.criar(x), n);
    // ---------- PC2 e PC3 (PC3 passa pelo proxy: é o que perde a internet) ----------
    const P2 = await L.abrir(amb, 'P2');
    await L.entrarUI(P2, U, SENHA); await L.escolherPerfil(P2, 'Mikael');
    const P3 = await L.abrir(amb, 'P3', { env: { CC_NUVEM_URL: px.url } });
    await L.entrarUI(P3, U, SENHA); await L.escolherPerfil(P3, 'Kátia');
    R.ok('3 computadores usando (Moacir, Mikael, Kátia)');

    // ---------- PC4: espera vaga ----------
    const P4 = await L.abrir(amb, 'P4');
    await L.entrarUI(P4, U, SENHA);
    await L.esperarFase(P4, 'limite', 20000);
    const tit = await P4.w.textContent('.limite-uso-cartao h1');
    const usando = await P4.w.$$eval('.limite-uso-lista li', (l) => l.length);
    // QA 17: P4 não é o principal → a nuvem não mostra os outros computadores; a tela explica.
    const txtLista = await P4.w.textContent('.limite-uso-lista');
    if (/3 computadores já estão usando/.test(tit) && usando === 1 && /Só o computador principal/.test(txtLista)) R.ok('PC4: tela de espera ("Só o computador principal da conta vê quais computadores estão usando agora.")'); else R.bug(`PC4 espera: "${tit}" lista ${usando}: ${txtLista}`);
    await P4.w.click('button:has-text("Tentar agora")');
    await P4.w.waitForSelector('.toast:has-text("Ainda não há vaga")');
    R.ok('PC4: "Tentar agora" sem vaga avisa');
    // Cortes travados enquanto espera
    const trav = await P4.w.evaluate(() => window.cc.cortes.pesquisar({}).then(() => 'passou', (e) => e.codigo));
    if (trav === 'LIMITE_EM_USO' || trav === 'PERFIL_NAO_ESCOLHIDO') R.ok('PC4: cortes travados na espera (' + trav + ')'); else R.bug('PC4 cortes na espera: ' + trav);
    // PC2 fecha o programa → PC4 libera
    const f2 = await L.fecharJanela(P2);
    if (f2.r === 'saiu' && f2.ms < 8000) R.ok(`PC2 fechou em ${f2.ms} ms`); else R.bug('PC2 fechar: ' + JSON.stringify(f2));
    const t0 = Date.now();
    await P4.w.click('button:has-text("Tentar agora")');
    await L.esperarFase(P4, 'perfis', 40000);
    R.ok(`PC4 liberado ${Date.now() - t0} ms depois de PC2 fechar`);
    await L.escolherPerfil(P4, 'Mikael');

    // ---------- PC5 (5º cadastrado): espera, depois fecha ----------
    const P5 = await L.abrir(amb, 'P5');
    await L.entrarUI(P5, U, SENHA);
    await L.esperarFase(P5, 'limite', 20000);
    R.ok('PC5 (5º cadastrado) espera vaga');
    await P5.w.click('.tela-limite-uso button:has-text("Sair da conta")');
    await L.esperarFase(P5, 'inicial');
    await L.fecharJanela(P5);

    // ---------- PC6: limite de 5 computadores ----------
    const P6 = await L.abrir(amb, 'P6');
    await L.entrarUI(P6, U, 'senhaerrada');
    await P6.w.waitForSelector('form.form-auth .msg-erro:not([hidden])');
    const errSenha = await P6.w.textContent('form.form-auth .msg-erro');
    if (!/5 computadores/.test(errSenha)) R.ok('PC6: senha errada não revela o limite (' + errSenha + ')'); else R.bug('PC6 senha errada mostra limite');
    await P6.w.fill('[name=senha]', SENHA);
    await P6.w.click('form.form-auth button[type=submit]');
    await P6.w.waitForSelector('.modal:has-text("Limite de 5 computadores")', { timeout: 15000 });
    const passos = limpo(await P6.w.textContent('.modal .limite-passos'));
    if (/Configurações → Computadores/.test(passos) && /Remover/.test(passos)) R.ok('PC6: aviso de limite com passo a passo'); else R.bug('PC6 passos: ' + passos);
    await P6.w.keyboard.press('Enter'); // "Entendi"
    await L.esperar(300);
    if (!(await P6.w.$('.modal'))) R.ok('PC6: Enter fecha o aviso'); else R.bug('PC6: Enter não fecha o aviso');

    // ---------- PC1: Configurações → Computadores ----------
    const w1 = P1.w;
    await w1.click('.aba-config');
    await w1.click('.config-item[data-secao=computadores]');
    await w1.waitForSelector('.aparelho');
    const contTxt = limpo(await w1.textContent('.config-conteudo .contador'));
    const nAp = await w1.$$eval('.aparelho', (l) => l.length);
    const nUsando = await w1.$$eval('.aparelho-usando', (l) => l.length);
    if (nAp === 5 && /^5 de 5 computadores · 3 de 3 usando agora$/.test(contTxt) && nUsando === 3) R.ok('Computadores: ' + contTxt); else R.bug(`Computadores: "${contTxt}" ${nAp} itens, ${nUsando} usando`);
    // remove um que não está usando (PC2 ou PC5)
    const btnRem = w1.locator('.aparelho:not(:has(.aparelho-usando)) button:has-text("Remover")').first();
    await btnRem.click();
    await w1.waitForSelector('.modal:has-text("Remover")');
    await w1.click('.modal button:has-text("Remover")');
    await w1.waitForSelector('.toast:has-text("Computador removido")');
    await L.esperar(500);
    const contTxt2 = limpo(await w1.textContent('.config-conteudo .contador'));
    if (/^4 de 5 computadores/.test(contTxt2)) R.ok('Depois de remover: ' + contTxt2); else R.bug('Depois de remover: ' + contTxt2);
    // PC6 entra (mas 3 usando → espera); PC4 sai da conta → PC6 libera
    await L.entrarUI(P6, U, SENHA);
    await L.esperarFase(P6, 'limite', 20000);
    R.ok('PC6 entrou (cadastrado) e espera vaga de uso');
    await P4.w.click('.barra-perfil');
    await P4.w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(P4, 'inicial');
    await P6.w.click('button:has-text("Tentar agora")');
    await L.esperarFase(P6, 'perfis', 30000);
    R.ok('PC6 liberado depois que PC4 saiu da conta');
    await L.escolherPerfil(P6, 'Mikael');

    // ---------- Internet cai no PC3 por um tempo ----------
    const w3 = P3.w, w6 = P6.w;
    px.cair();
    await syncAgora(P3);
    await w3.waitForSelector('.sync-off', { timeout: 40000 });
    const offTxt = limpo(await w3.textContent('.sync'));
    R.ok('PC3 sem internet: ' + offTxt);
    // Kátia continua lançando offline
    const offIds = await w3.evaluate(async (d) => {
      const ids = [];
      for (let i = 1; i <= 5; i++) ids.push((await window.cc.cortes.criar({ cliente: 'Malharia Offline', referencia: 'OFF-' + i, total_pecas: 10 * i, valor_peca_centavos: 150, data_entrada: d })).id);
      return ids;
    }, hoje());
    await L.esperar(300);
    const pend = limpo(await w3.textContent('.sync'));
    if (/Offline · 5 pendentes/.test(pend)) R.ok('PC3: ' + pend); else R.bug('PC3 pendentes: ' + pend);
    // Outros continuam: Moacir lança, Mikael dá baixa
    const c1 = await w1.evaluate((d) => window.cc.cortes.criar({ cliente: 'Ateliê Bom Fio', referencia: 'ON-1', total_pecas: 50, valor_peca_centavos: 300, data_entrada: d }), hoje());
    await syncAgora(P1); await syncAgora(P6);
    await w6.evaluate((id) => window.cc.cortes.darBaixa(id), c1.id);
    await syncAgora(P6);
    // mesmo corte: Kátia (offline) muda as peças de ON-1? ela não tem ON-1 (offline). Usa OFF-1 depois.
    // Conflito: Moacir muda peças e Mikael muda valor do mesmo corte ao mesmo tempo
    const c2 = await w1.evaluate((d) => window.cc.cortes.criar({ cliente: 'Kátia Modas', referencia: 'DUP-1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: d }), hoje());
    await syncAgora(P1); await syncAgora(P6);
    await w1.evaluate((id) => window.cc.cortes.editar(id, { total_pecas: 99 }), c2.id);
    await w6.evaluate((id) => window.cc.cortes.editar(id, { valor_peca_centavos: 777 }), c2.id);
    await syncAgora(P1); await syncAgora(P6); await syncAgora(P1);
    const v1 = await w1.evaluate((id) => window.cc.cortes.pesquisar({ referencia: 'DUP-1' }).then((l) => l[0]), c2.id);
    const v6 = await w6.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'DUP-1' }).then((l) => l[0]));
    if (v1.total_pecas === 99 && v1.valor_peca_centavos === 777 && v6.total_pecas === 99 && v6.valor_peca_centavos === 777) R.ok('mesmo corte: peças (Moacir) + valor (Mikael) mesclados nos 2 PCs'); else R.bug('mescla DUP-1: ' + JSON.stringify([v1.total_pecas, v1.valor_peca_centavos, v6.total_pecas, v6.valor_peca_centavos]));
    // Detalhe aberto em PC1 enquanto PC6 dá baixa: ao fechar, a Home mostra a saída
    await w1.click('.aba[data-aba=home]');
    await w1.waitForSelector('.mov-linha');
    await w1.click('.mov-linha:has-text("DUP-1")');
    await w1.waitForSelector('.modal .caixa-baixa');
    await w6.evaluate((id) => window.cc.cortes.darBaixa(id), c2.id);
    await syncAgora(P6); await syncAgora(P1);
    await L.esperar(300);
    // Moacir, com o detalhe velho, tenta dar baixa também
    await w1.click('.modal button:has-text("Dar baixa")');
    await L.esperar(800);
    const toastsB = await w1.$$eval('.toast', (l) => l.map((t) => t.textContent));
    R.info('PC1 dar baixa em corte já baixado por outro PC: ' + (toastsB.slice(-1)[0] || '(nenhum toast)') + ' / erro: ' + ((await w1.$('.modal .msg-erro:not([hidden])')) ? await w1.textContent('.modal .msg-erro') : '-'));
    if (await w1.$('.modal')) await w1.keyboard.press('Escape');
    await L.esperar(400);
    const saidaDup = await w1.$$eval('.mov-linha', (l) => l.filter((b) => /DUP-1/.test(b.textContent) && /Saída/.test(b.textContent)).length);
    if (saidaDup === 1) R.ok('Home PC1: uma saída de DUP-1 (sem duplicar)'); else R.bug('Home PC1 saídas DUP-1: ' + saidaDup);

    // ---------- Renomear perfil: Moacir renomeia "Mikael" → "Mikael Souza" (PC6 está como Mikael) ----------
    await w1.click('.aba-config');
    await w1.click('.config-item[data-secao=perfis]');
    await w1.waitForSelector('.perfil-linha');
    await w1.click('.perfil-linha:has-text("Mikael") button:has-text("Renomear")');
    await w1.waitForSelector('.modal [name=nome]');
    await w1.fill('.modal [name=nome]', 'Kátia'); await w1.keyboard.press('Enter');
    await w1.waitForSelector('.modal .msg-erro:not([hidden])');
    R.info('renomear para nome existente: ' + await w1.textContent('.modal .msg-erro'));
    await w1.fill('.modal [name=nome]', 'Mikael Souza'); await w1.keyboard.press('Enter');
    await w1.waitForSelector('.toast:has-text("Perfil renomeado")');
    await syncAgora(P6);
    await w6.waitForFunction(() => document.querySelector('.barra-perfil-nome').textContent === 'Mikael Souza', null, { timeout: 40000 }).then(() => R.ok('PC6: barra mostra "Mikael Souza" (renomeado em outro PC)'), () => R.bug('PC6 não atualizou o nome do perfil'));
    await w6.click('.aba[data-aba=home]');
    const ola6 = await w6.textContent('.pagina-topo h1');
    if (ola6 === 'Olá, Mikael') R.ok('PC6 Home: ' + ola6); else R.bug('PC6 Home: ' + ola6);
    const novoMik = await w6.evaluate((d) => window.cc.cortes.criar({ cliente: 'Teste Nome', referencia: 'NOME-1', total_pecas: 1, valor_peca_centavos: 1, data_entrada: d }), hoje());
    if (novoMik.entrada_por === 'Mikael Souza') R.ok('corte novo gravado com o nome novo do perfil'); else R.bug('entrada_por = ' + novoMik.entrada_por);

    // ---------- Internet volta no PC3 ----------
    px.voltar();
    await syncAgora(P3); await L.esperar(300); await syncAgora(P3);
    await w3.waitForSelector('.sync-ok', { timeout: 40000 }).then(() => R.ok('PC3 de volta: Sincronizado'), async () => R.bug('PC3 não voltou: ' + limpo(await w3.textContent('.sync'))));
    await syncAgora(P1);
    const nOff = await w1.evaluate(() => window.cc.cortes.pesquisar({ cliente: 'Malharia Offline' }).then((l) => l.length));
    if (nOff === 5) R.ok('PC1 recebeu os 5 cortes lançados offline no PC3'); else R.bug('PC1 cortes offline: ' + nOff);
    const temOn = await w3.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'ON-1' }).then((l) => l[0] && l[0].data_saida));
    if (temOn) R.ok('PC3 recebeu a baixa feita enquanto estava sem internet'); else R.bug('PC3 sem a baixa de ON-1');
    void offIds;

    // ---------- Dona troca a senha no PC1: PC3 e PC6 voltam para a tela inicial ----------
    const NOVA = 'novasenha77';
    await w1.click('.config-item[data-secao=conta]');
    await w1.waitForSelector('[name=atual]');
    await w1.fill('[name=atual]', 'errada123'); await w1.fill('[name=nova]', NOVA); await w1.fill('[name=nova2]', NOVA);
    await w1.click('button:has-text("Mudar senha")');
    await w1.waitForSelector('form .msg-erro:not([hidden])');
    R.info('senha atual errada: ' + await w1.textContent('form .msg-erro:not([hidden])'));
    await w1.fill('[name=atual]', SENHA);
    await w1.click('button:has-text("Mudar senha")');
    await w1.waitForSelector('.toast:has-text("Senha da conta alterada")');
    SENHA = NOVA;
    await syncAgora(P3); await syncAgora(P6);
    for (const P of [P3, P6]) {
      await L.esperarFase(P, 'inicial', 40000).then(() => R.ok(`${P.nome}: voltou para a tela inicial depois da troca de senha`), () => R.bug(`${P.nome} continuou aberto depois da troca de senha`));
    }
    if (await L.fase(P1) === 'app') R.ok('PC1 (quem trocou) continua aberto'); else R.bug('PC1 saiu depois de trocar a senha');
    await L.entrarUI(P6, U, 'boaesp2026');
    await P6.w.waitForSelector('.modal-login .msg-erro:not([hidden]), form.form-auth .msg-erro:not([hidden])');
    R.ok('PC6: senha antiga recusada');
    if (await P6.w.$('.modal-login')) await P6.w.keyboard.press('Escape');
    await L.entrarUI(P6, U, NOVA);
    await L.esperarFase(P6, 'perfis', 20000);
    R.ok('PC6: entra com a senha nova');
    await L.escolherPerfil(P6, 'Kátia');

    // ---------- Admin confere a conta ----------
    const ADM = await L.abrir(amb, 'ADM');
    await L.entrarUI(ADM, 'mickael2254', 'mickael2254');
    await L.escolherPerfil(ADM, 'Admin');
    const wa = ADM.w;
    await wa.click('.aba[data-aba=clientes]');
    await wa.waitForSelector(`.tabela-linha:has-text("@${U}")`);
    const linha = limpo(await wa.textContent(`.tabela-linha:has-text("@${U}")`));
    await syncAgora(P1);
    const nCortes = await w1.evaluate(() => window.cc.cortes.pesquisar({ limite: 5000 }).then((l) => l.length));
    const aps = await w1.evaluate(() => window.cc.aparelhos.listar());
    const nUsandoReal = aps.filter((a) => a.em_uso).length;
    const espUso = `${nCortes} produtos · ${aps.length} de 5 PCs · ${nUsandoReal} usando`;
    if (linha.includes(espUso)) R.ok('Admin Clientes: ' + espUso); else R.bug(`Admin linha: "${linha}" esperado "${espUso}"`);
    if (/Moacir, Mikael Souza, Kátia \(3 de 3\)/.test(linha) || /Mikael Souza/.test(linha)) R.ok('Admin: perfis atualizados'); else R.bug('Admin perfis: ' + linha);
    const hojeBr = hoje().split('-').reverse().join('/');
    if (/Ativa/.test(linha) && linha.includes(hojeBr)) R.ok('Admin: Ativa, último pagamento ' + hojeBr); else R.bug('Admin situação/pagamento: ' + linha);
    // Ação pede senha
    await wa.click(`.tabela-linha:has-text("@${U}") button:has-text("Bloquear")`);
    await wa.waitForSelector('.modal [name=senha_admin]');
    await wa.keyboard.press('Enter');
    const eAdm = await wa.textContent('.modal .msg-erro');
    if (/Digite sua senha/.test(eAdm)) R.ok('Admin: bloquear sem senha recusado'); else R.bug('Admin sem senha: ' + eAdm);
    await wa.fill('.modal [name=senha_admin]', 'errada'); await wa.keyboard.press('Enter');
    await wa.waitForFunction(() => /Senha incorreta/.test(document.querySelector('.modal .msg-erro').textContent));
    R.ok('Admin: senha errada → nada muda');
    await wa.keyboard.press('Escape');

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
