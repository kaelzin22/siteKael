'use strict';
// QA5 — "Um mês de trabalho" no app REAL contra a nuvem local: o dono cria a conta pelo teclado (com erros e
// correções), paga por Pix (simulado), cria Moacir/Mikael/Kátia, lança cortes pelo teclado e ~150 pela ponte,
// dá baixa (UI e ponte) com datas diferentes, edita, exclui, desfaz baixa. Depois confere CADA número mostrado
// (Estoque, Por cliente, Dias em estoque, Pesquisa, Home + "Mostrar mais") contra um cálculo próprio, os textos
// (singular/plural, R$, datas) e o layout em 1366x768 e 1024x640.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa5-mes.js
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'boaesp' + suf;
const SENHA = 'esperanca1';
const CONTA = 'Lavanderia Boa Esperança';

// ----- relógio igual ao do app (fuso do computador) -----
const hojeLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const diasAtras = (n) => { const d = new Date(hojeLocal() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const br = (iso) => iso.split('-').reverse().join('/');
const diasEntre = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const real = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
const num = (n) => n.toLocaleString('pt-BR');
const limpo = (t) => String(t).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

// ----- modelo próprio -----
const modelo = new Map(); // id → corte
const vivos = () => [...modelo.values()].filter((c) => !c.excluido);
let semente = 7;
const rnd = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
const CLIENTES = ['José', 'Jose', 'JOSÉ LTDA', 'Confecções Ária', 'Maria das Graças', 'Malharia São João', 'Ateliê Bom Fio', 'Kátia Modas', 'Textil Ômega', 'Lavanderia Íris'];

(async () => {
  const amb = L.criarAmbiente('qa5-mes');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A', { largura: 1366, altura: 768 });
    const w = A.w;
    const k = w.keyboard;

    // ================= Criar conta pelo teclado =================
    await w.click('.opcao:has-text("Criar conta")');
    await w.waitForSelector('form.form-auth [name=nome]');
    await w.focus('[name=nome]');
    await k.type(CONTA); await k.press('Tab');
    await k.type('boa esp'); await k.press('Tab'); // erro: espaço no usuário
    await k.type(L.emailDe(U)); await k.press('Tab'); // QA 17: e-mail da empresa
    await k.type(SENHA); await k.press('Tab');
    await k.type(SENHA + 'x'); // erro: confirmação diferente
    await k.press('Enter');
    let msg = await w.textContent('.msg-erro');
    if (/Usuário inválido/.test(msg)) R.ok('registro: usuário com espaço recusado'); else R.bug('registro: msg usuário = ' + msg);
    const focado = await w.evaluate(() => document.activeElement.name);
    if (focado === 'usuario') R.ok('registro: foco volta ao usuário'); else R.bug('registro: foco em ' + focado);
    await w.fill('[name=usuario]', U);
    await k.press('Enter');
    msg = await w.textContent('.msg-erro');
    if (/não são iguais/.test(msg)) R.ok('registro: senhas diferentes recusadas'); else R.bug('registro: msg senha = ' + msg);
    await w.fill('[name=senha2]', SENHA);
    await k.press('Enter');
    await w.waitForSelector('form.form-auth [name=codigo]'); // QA 17: código no e-mail (digitado; o 6º envia)
    await w.focus('form.form-auth [name=codigo]');
    await k.type(await L.ultimoCodigo(amb, L.emailDe(U)));
    await L.esperarFase(A, 'pagamento');
    await w.waitForSelector('form.form-pag');
    const titPag = await w.textContent('.pag-h1');
    if (/Ative sua assinatura/.test(titPag)) R.ok('pagamento: título conta nova'); else R.bug('pagamento título: ' + titPag);
    const precoTxt = limpo(await w.textContent('.pag-preco'));
    if (/R\$ 89,90/.test(precoTxt)) R.ok('pagamento: R$ 89,90 / mês'); else R.bug('preço: ' + precoTxt);
    // CPF errado, depois certo; gera Pix
    await w.focus('[name=cpf_cnpj]');
    await k.type('1234567890');
    await k.press('Enter');
    msg = await w.textContent('.form-pag .msg-erro');
    if (/CPF \(11 dígitos\)/.test(msg)) R.ok('pagamento: CPF incompleto recusado'); else R.bug('pagamento: CPF msg ' + msg);
    await k.type('9');
    const cpf = await w.inputValue('[name=cpf_cnpj]');
    if (cpf === '123.456.789-09') R.ok('pagamento: máscara do CPF'); else R.bug('pagamento: máscara ' + cpf);
    await k.press('Enter');
    await w.waitForSelector('.cob-topo', { timeout: 10000 });
    const cobSub = limpo(await w.textContent('.cob-topo .sub'));
    if (/^R\$ 89,90 · vence em \d{2}\/\d{2}\/\d{4}$/.test(cobSub)) R.ok('cobrança Pix: ' + cobSub); else R.bug('cobrança: ' + cobSub);
    await w.click('button:has-text("Simular pagamento (teste)")');
    await w.waitForSelector('.pag-ok', { timeout: 15000 });
    const okTxt = limpo(await w.textContent('.pag-ok'));
    if (/Sistema liberado até \d{2}\/\d{2}\/\d{4}/.test(okTxt)) R.ok('pagamento confirmado: ' + okTxt.slice(0, 60)); else R.bug('pag-ok: ' + okTxt);
    await L.esperarFase(A, 'perfis', 15000);

    // ================= Perfis: Moacir, Mikael, Kátia =================
    await w.waitForSelector('form.primeiro-perfil');
    await w.waitForFunction(() => document.activeElement && document.activeElement.name === 'nome');
    await k.press('Enter'); // vazio
    msg = await w.textContent('form.primeiro-perfil .msg-erro');
    if (/Informe o nome/.test(msg)) R.ok('perfil vazio recusado'); else R.bug('perfil vazio: ' + msg);
    await k.type('Moacir'); await k.press('Enter');
    await w.waitForSelector('.perfil-circulo:has-text("Moacir")');
    for (const nome of ['Mikael', 'Kátia']) {
      await w.click('.perfil-mais');
      await w.waitForSelector('.modal [name=nome]');
      await k.type(nome); await k.press('Enter');
      await w.waitForSelector(`.perfil-circulo:has-text("${nome}")`);
    }
    const cont = limpo(await w.textContent('.contador-perfis'));
    if (cont === '3 de 3 perfis · limite atingido' && !(await w.$('.perfil-mais'))) R.ok('3 perfis: ' + cont); else R.bug('contador perfis: ' + cont);
    await w.click('.perfil-circulo:has-text("Moacir")');
    await L.esperarFase(A, 'app');
    const ola = await w.textContent('.pagina-topo h1');
    if (ola === 'Olá, Moacir') R.ok('Home: Olá, Moacir'); else R.bug('Home: ' + ola);

    // ================= Lançamentos pelo teclado (com erros) =================
    await w.waitForSelector('.reg-form [name=cliente]');
    await w.waitForFunction(() => document.activeElement && document.activeElement.name === 'cliente');
    async function lancarTeclado({ cliente, ref, pecas, valor, data, obs }) {
      await w.focus('.reg-form [name=cliente]');
      await k.type(cliente); await k.press('Tab');
      await k.type(ref); await k.press('Tab');
      await k.type(pecas); await k.press('Tab');
      await k.type(valor); await k.press('Tab');
      // data: o campo já vem com hoje; seleciona tudo e digita
      await k.press('Control+A'); await k.type(data.replace(/\//g, ''));
      if (obs) { await k.press('Tab'); await k.press('Tab'); await k.type(obs); await w.focus('.reg-form .data-txt'); }
      await k.press('Enter');
    }
    // erro 1: letras nas peças (são filtradas → vazio) → erro peças
    await lancarTeclado({ cliente: 'José', ref: 'CAM-01', pecas: 'abc', valor: '2,50', data: br(diasAtras(30)) });
    msg = await w.textContent('.reg-form .msg-erro');
    if (/total de itens/.test(msg)) R.ok('Home: peças com letras recusadas'); else R.bug('Home peças: ' + msg);
    await w.fill('.reg-form [name=total_pecas]', '');
    await w.focus('.reg-form [name=total_pecas]'); await k.type('120');
    // data no futuro
    await w.focus('.reg-form .data-txt'); await k.press('Control+A'); await k.type('31122099'); await k.press('Enter');
    msg = await w.textContent('.reg-form .msg-erro');
    if (/depois de hoje/.test(msg)) R.ok('Home: data futura recusada'); else R.bug('Home data futura: ' + msg);
    // data inválida 31/02
    await k.press('Control+A'); await k.type('31022026'); await k.press('Enter');
    msg = await w.textContent('.reg-form .msg-erro');
    if (/Data de entrada inválida/.test(msg)) R.ok('Home: 31/02 recusado'); else R.bug('Home 31/02: ' + msg);
    await k.press('Control+A'); await k.type(br(diasAtras(30)).replace(/\//g, ''));
    const totalTela = limpo(await w.textContent('.reg-total-valor'));
    const detTela = limpo(await w.textContent('.reg-total-det'));
    if (totalTela === 'R$ 300,00' && detTela === '120 itens × R$ 2,50') R.ok('Home: total ao vivo ' + totalTela + ' (' + detTela + ')'); else R.bug(`Home total: ${totalTela} / ${detTela}`);
    await k.press('Enter');
    await w.waitForSelector('.toast:has-text("Entrada registrada")');
    // conferir pelo id depois; 1 peça → singular?
    await lancarTeclado({ cliente: 'Jose', ref: 'CAM-02', pecas: '1', valor: '1.234,56', data: br(diasAtras(29)) });
    await L.esperar(200);
    // total mostra antes de limpar? o form limpa depois de registrar; checar antes: refazer com Limpar
    await w.waitForSelector('.toast:has-text("CAM-02")');
    await w.focus('.reg-form [name=total_pecas]'); await k.type('1');
    await w.focus('.reg-form [name=valor_peca]'); await k.type('3');
    const det1 = limpo(await w.textContent('.reg-total-det'));
    if (det1 === '1 item × R$ 3,00') R.ok('Home: "1 peça" no singular'); else R.bug('Home: texto do total com 1 peça = "' + det1 + '"');
    await w.click('.reg-form .link-claro'); // Limpar campos
    // valor "12.50" (ponto decimal) e "1.234" (milhar)
    await lancarTeclado({ cliente: 'JOSÉ LTDA', ref: 'BER-10', pecas: '40', valor: '12.50', data: br(diasAtras(28)) });
    await w.waitForSelector('.toast:has-text("BER-10")');
    await lancarTeclado({ cliente: 'Confecções Ária', ref: 'VES-7', pecas: '3', valor: '1.234', data: br(diasAtras(27)), obs: 'Cliente pediu urgência' });
    await w.waitForSelector('.toast:has-text("VES-7")');
    // duplicado: aviso
    await w.focus('.reg-form [name=cliente]'); await k.type('jose'); await k.press('Tab'); await k.type('cam-02');
    await L.esperar(900);
    const dup = await w.$eval('.reg-aviso', (e) => !e.hidden && e.textContent);
    if (dup && /Já existe um produto em estoque/.test(dup)) R.ok('Home: aviso de duplicado (sem acento/maiúsc.)'); else R.bug('Home: sem aviso de duplicado');
    await w.click('.reg-form .link-claro');

    // Lê o que foi lançado pela tela para o modelo
    const iniciais = await w.evaluate(() => window.cc.cortes.pesquisar({ limite: 5000 }));
    for (const c of iniciais) modelo.set(c.id, { id: c.id, cliente: c.cliente, ref: c.referencia, pecas: c.total_pecas, valor: c.valor_peca_centavos, entrada: c.data_entrada, saida: null });
    const esp = { 'CAM-01': [120, 250], 'CAM-02': [1, 123456], 'BER-10': [40, 1250], 'VES-7': [3, 123400] };
    const conf = iniciais.every((c) => esp[c.referencia] && esp[c.referencia][0] === c.total_pecas && esp[c.referencia][1] === c.valor_peca_centavos);
    if (conf && iniciais.length === 4) R.ok('4 cortes digitados gravados com peças/valores certos'); else R.bug('cortes digitados: ' + JSON.stringify(iniciais.map((c) => [c.referencia, c.total_pecas, c.valor_peca_centavos])));

    // ================= ~150 cortes pela ponte (um mês) =================
    const novos = [];
    for (let i = 0; i < 146; i++) {
      const cliente = CLIENTES[Math.floor(rnd() * CLIENTES.length)];
      const d = Math.floor(rnd() * 34);
      novos.push({ cliente, referencia: 'R' + String(1000 + i), total_pecas: 1 + Math.floor(rnd() * 400), valor_peca_centavos: Math.floor(rnd() * 3000), data_entrada: diasAtras(d) });
    }
    // baixas em ~60% com datas variadas. A baixa no app é sempre no dia do clique (regra do produto, dez/2026):
    // as saídas em dias passados vêm de "outro computador" (Moacir no PC do balcão) pela nuvem.
    const pelaPonte = [], saidos = [];
    for (const c of novos) {
      if (rnd() < 0.6) { const max = diasEntre(c.data_entrada, hojeLocal()); saidos.push({ ...c, data_saida: diasAtras(Math.floor(rnd() * (max + 1))), entrada_por: 'Moacir', saida_por: 'Moacir' }); } else pelaPonte.push(c);
    }
    await w.evaluate(async (l) => { for (const x of l) await window.cc.cortes.criar(x); }, pelaPonte);
    await L.semearCortes(amb, U, SENHA, saidos);
    await w.evaluate(() => window.cc.sync.agora());
    await w.waitForFunction((n) => window.cc.cortes.pesquisar({ limite: 5000 }).then((l) => l.length === n), 4 + novos.length, { timeout: 60000, polling: 500 });
    const criados = (await w.evaluate(() => window.cc.cortes.pesquisar({ limite: 5000 }))).filter((c) => /^R1\d{3}$/.test(c.referencia));
    for (const c of criados) modelo.set(c.id, { id: c.id, cliente: c.cliente, ref: c.referencia, pecas: c.total_pecas, valor: c.valor_peca_centavos, entrada: c.data_entrada, saida: c.data_saida || null });
    const ops = [];
    // edições: 15 mudam peças/valor/cliente
    const lv = vivos();
    for (let i = 0; i < 15; i++) {
      const c = lv[Math.floor(rnd() * lv.length)];
      const p = 1 + Math.floor(rnd() * 500); c.pecas = p; ops.push(['editar', c.id, { total_pecas: p }]);
    }
    // desfazer 8 baixas
    const comSaida = vivos().filter((c) => c.saida);
    for (let i = 0; i < 8; i++) { const c = comSaida[i * 3]; c.saida = null; ops.push(['desfazer', c.id]); }
    // excluir 10
    for (let i = 0; i < 10; i++) { const c = vivos()[i * 7 + 2]; c.excluido = true; ops.push(['excluir', c.id]); }
    const errosOps = await w.evaluate(async (l) => {
      const e = [];
      for (const [op, id, x] of l) {
        try {
          if (op === 'editar') await window.cc.cortes.editar(id, x);
          else if (op === 'desfazer') await window.cc.cortes.desfazerBaixa(id);
          else if (op === 'excluir') await window.cc.cortes.excluir(id);
        } catch (err) { e.push(op + ':' + err.message); }
      }
      return e;
    }, ops);
    if (!errosOps.length) R.ok(`${ops.length} operações (edições, desfazer, excluir) sem erro`); else R.bug('operações: ' + errosOps.slice(0, 5).join(' | '));

    // ----- baixa pela UI (Pesquisa → linha → data → Enter) -----
    await w.click('.aba[data-aba=pesquisa]');
    await w.waitForSelector('.tab-pesquisa .tabela-linha');
    await w.click('.seg-btn[data-v=estoque]');
    await w.focus('input[name=referencia]'); await k.type('VES-7');
    await w.waitForFunction(() => document.querySelectorAll('.tab-pesquisa .tabela-linha').length === 1);
    await w.click('.tab-pesquisa .tabela-linha');
    await w.waitForSelector('.modal .caixa-baixa');
    const det = limpo(await w.textContent('.modal .info-grade'));
    if (/Valor por item\s*R\$ 1\.234,00/.test(det) && /Valor total\s*R\$ 3\.702,00/.test(det) && /Lançado por\s*Moacir/.test(det)) R.ok('detalhe VES-7: R$ 1.234,00 × 3 = R$ 3.702,00, lançado por Moacir'); else R.bug('detalhe VES-7: ' + det);
    const diasDet = limpo(await w.textContent('.modal .detalhe-dias'));
    if (diasDet === 'Há 27 dias em estoque') R.ok('detalhe: ' + diasDet); else R.bug('detalhe dias: ' + diasDet);
    if (/Cliente pediu urgência/.test(await w.textContent('.modal .detalhe-obs'))) R.ok('detalhe: observação'); else R.bug('detalhe sem observação');
    // A baixa é no dia do clique: sem campo de data; o botão tem o foco pelo Tab e Enter dá baixa.
    if (!(await w.$('.modal .caixa-baixa input'))) R.ok('baixa sem campo de data'); else R.bug('baixa ainda tem campo de data');
    await w.focus('.modal .caixa-baixa button:has-text("Dar baixa")'); await k.press('Enter');
    await w.waitForSelector(`.toast:has-text("Baixa registrada em ${br(hojeLocal())}: Ref. VES-7")`);
    const ves = iniciais.find((c) => c.referencia === 'VES-7'); modelo.get(ves.id).saida = hojeLocal();
    await L.esperar(400);
    const vazioPesq = await w.$('.tab-pesquisa .vazio');
    if (vazioPesq) R.ok('Pesquisa (em estoque) atualiza depois da baixa'); else R.bug('Pesquisa não atualizou depois da baixa');

    // ----- edição pela UI: CAM-01 valor 2,50 → 2,75 -----
    await w.click('.seg-btn[data-v=todos]');
    await w.fill('input[name=referencia]', ''); await w.focus('input[name=referencia]'); await k.type('cam-01');
    await w.waitForFunction(() => { const l = document.querySelectorAll('.tab-pesquisa .tabela-linha'); return l.length === 1 && /CAM-01/.test(l[0].textContent); });
    await w.click('.tab-pesquisa .tabela-linha');
    await w.click('.modal button:has-text("Editar")');
    await w.waitForSelector('.modal [name=valor_peca]');
    await w.focus('.modal [name=valor_peca]'); await k.press('Control+A'); await k.type('2,75');
    const totEd = limpo(await w.textContent('.modal .total-valor'));
    if (totEd === 'R$ 330,00') R.ok('editar: total ao vivo R$ 330,00'); else R.bug('editar total: ' + totEd);
    await k.press('Enter');
    await w.waitForSelector('.toast:has-text("Alterações salvas")');
    const cam01 = iniciais.find((c) => c.referencia === 'CAM-01'); modelo.get(cam01.id).valor = 275;
    await w.waitForSelector('.modal .info-grade');
    const det2 = limpo(await w.textContent('.modal .detalhe-alterado'));
    if (/Última alteração por Moacir em \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}/.test(det2)) R.ok('detalhe: ' + det2); else R.bug('alterado: ' + det2);
    await k.press('Escape');

    // ================= Conferência: Estoque =================
    await w.click('.aba[data-aba=estoque]');
    await w.waitForSelector('.stat .stat-valor');
    await w.waitForSelector('.tab-estoque .tabela-linha');
    const emEst = vivos().filter((c) => !c.saida);
    const pecas = emEst.reduce((s, c) => s + c.pecas, 0);
    const valor = emEst.reduce((s, c) => s + c.pecas * c.valor, 0);
    const grupos = new Map();
    for (const c of emEst) { const g = grupos.get(norm(c.cliente)) || { cortes: 0, pecas: 0, valor: 0 }; g.cortes++; g.pecas += c.pecas; g.valor += c.pecas * c.valor; grupos.set(norm(c.cliente), g); }
    const stats = await w.$$eval('.stat', (l) => l.map((s) => [s.querySelector('.stat-valor').textContent, s.querySelector('.stat-det').textContent]).map((x) => x.map((t) => t.replace(/\u00a0/g, ' '))));
    const espStats = [[num(emEst.length), `de ${grupos.size} clientes`], [num(pecas), `média de ${num(Math.round(pecas / emEst.length))} por produto`], [real(valor), `média de ${real(Math.round(valor / pecas))} por item`]];
    if (JSON.stringify(stats.map((s) => s[0])) === JSON.stringify(espStats.map((s) => s[0]))) R.ok('Estoque cards: ' + stats.map((s) => s[0]).join(' / ')); else R.bug('Estoque cards: ' + JSON.stringify(stats) + ' esperado ' + JSON.stringify(espStats));
    if (stats[1][1] === espStats[1][1] && stats[2][1] === espStats[2][1]) R.ok('Estoque médias: ' + stats[1][1] + ' / ' + stats[2][1]); else R.bug('médias: ' + JSON.stringify(stats));
    R.info('Estoque detalhe clientes: "' + stats[0][1] + '"');
    const porcli = await w.$$eval('.porcli-linha', (l) => l.map((b) => [...b.children].map((x) => x.textContent.replace(/\u00a0/g, ' '))));
    let okCli = porcli.length === grupos.size;
    for (const [nome, , cortes, pc, v] of porcli) {
      const g = grupos.get(nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim());
      if (!g || num(g.cortes) !== cortes || num(g.pecas) !== pc || real(g.valor) !== v) { okCli = false; R.bug(`Por cliente ${nome}: tela ${cortes}/${pc}/${v} esperado ${g && [g.cortes, g.pecas, real(g.valor)]}`); }
    }
    if (okCli) R.ok(`Por cliente: ${porcli.length} grupos (José/Jose juntos) com cortes/peças/valor certos`);
    const linhasEst = await w.$$eval('.tab-estoque .tabela-linha', (l) => l.map((b) => [...b.children].map((x) => x.textContent.replace(/\u00a0/g, ' '))));
    if (linhasEst.length === emEst.length) R.ok('Lista do estoque: ' + linhasEst.length + ' linhas'); else R.bug(`Lista do estoque ${linhasEst.length} linhas, esperado ${emEst.length}`);
    // ordem: mais dias primeiro
    const diasL = linhasEst.map((x) => parseInt(x[3].replace(/\./g, ''), 10));
    const ordOk = diasL.every((d, i) => i === 0 || diasL[i - 1] >= d);
    if (ordOk) R.ok('Dias em estoque: mais tempo primeiro'); else R.bug('Ordem dias errada: ' + diasL.slice(0, 20).join(','));
    let diasOk = true;
    for (const x of linhasEst) {
      const c = emEst.find((m) => m.ref === x[1]);
      const d = diasEntre(c.entrada, hojeLocal());
      const txt = d === 1 ? '1 dia' : `${d} dias`;
      if (x[3] !== txt || x[2] !== br(c.entrada) || x[4] !== num(c.pecas) || x[5] !== real(c.valor) || x[6] !== real(c.pecas * c.valor)) { diasOk = false; R.bug('linha estoque ' + JSON.stringify(x) + ' esperado ' + [txt, br(c.entrada), c.pecas, real(c.valor)]); break; }
    }
    if (diasOk) R.ok('Cada linha do estoque: entrada, dias, peças, valor por peça e total certos');
    await w.click('.cab-ordenar');
    await L.esperar(300);
    const diasL2 = await w.$$eval('.tab-estoque .tabela-linha', (l) => l.map((b) => parseInt(b.children[3].textContent.replace(/\./g, ''), 10)));
    if (diasL2.every((d, i) => i === 0 || diasL2[i - 1] <= d)) R.ok('Dias em estoque invertido: menos tempo primeiro'); else R.bug('Ordem invertida errada');
    await w.click('.cab-ordenar');
    // filtro por cliente José
    await w.click('.porcli-linha:has-text("Jos") >> nth=0');
    await L.esperar(400);
    const filtro = limpo(await w.textContent('.filtro-ativo'));
    const nomeSel = limpo(await w.textContent('.porcli-linha.sel .porcli-nome'));
    const g = grupos.get(norm(nomeSel));
    const nLinhasF = await w.$$eval('.tab-estoque .tabela-linha', (l) => l.length);
    const espF = `${g.cortes} ${g.cortes === 1 ? 'produto' : 'produtos'} · ${num(g.pecas)} ${g.pecas === 1 ? 'item' : 'itens'} · ${real(g.valor)}`;
    if (nLinhasF === g.cortes && filtro.startsWith(espF)) R.ok(`filtro ${nomeSel}: ${filtro}`); else R.bug(`filtro ${nomeSel}: "${filtro}" linhas ${nLinhasF}, esperado "${espF}"`);
    const subL = limpo(await w.textContent('.tabela-cartao .cartao-topo p'));
    R.info('sub lista filtrada: ' + subL);
    await w.click('.filtro-x');

    // ================= Pesquisa: contagens =================
    await w.click('.aba[data-aba=pesquisa]');
    await w.click('button:has-text("Limpar")');
    await w.waitForSelector('.tab-pesquisa .tabela-linha');
    await L.esperar(300);
    const v = vivos();
    const info = limpo(await w.textContent('.res-info'));
    const est = v.filter((c) => !c.saida).length;
    const espInfo = `${v.length} resultados · ${est} em estoque · ${v.length - est} já saíram`;
    if (info === espInfo) R.ok('Pesquisa todos: ' + info); else R.bug(`Pesquisa info "${info}" esperado "${espInfo}"`);
    await w.focus('input[name=cliente]'); await k.type('jose');
    await L.esperar(500);
    const jose = v.filter((c) => norm(c.cliente).includes('jose'));
    const nJ = await w.$$eval('.tab-pesquisa .tabela-linha', (l) => l.length);
    if (nJ === jose.length) R.ok(`Pesquisa "jose": ${nJ} (José, Jose, JOSÉ LTDA)`); else R.bug(`Pesquisa jose ${nJ} esperado ${jose.length}`);
    await w.click('.seg-btn[data-v=saiu]');
    await L.esperar(400);
    const saiuJ = jose.filter((c) => c.saida).sort((a, b) => b.saida.localeCompare(a.saida));
    const datasSaiu = await w.$$eval('.tab-pesquisa .tabela-linha', (l) => l.map((b) => b.children[0].textContent));
    if (datasSaiu.length === saiuJ.length && datasSaiu.every((t, i) => t.includes(br(saiuJ[i].saida)))) R.ok('Pesquisa jose/saíram: ordem pela data de saída'); else R.bug('Pesquisa saíram: ' + datasSaiu.slice(0, 5) + ' vs ' + saiuJ.slice(0, 5).map((c) => c.saida));
    // dias na pesquisa para quem saiu = dias até a saída
    const diasP = await w.$$eval('.tab-pesquisa .tabela-linha', (l) => l.map((b) => [b.children[2].textContent, b.children[4].textContent]));
    if (diasP.every(([ref, d]) => { const c = saiuJ.find((m) => m.ref === ref); return d === num(diasEntre(c.entrada, c.saida)); })) R.ok('Pesquisa: dias = entrada→saída para quem saiu'); else R.bug('Pesquisa dias: ' + diasP.slice(0, 5));
    // Ref inexistente
    await w.focus('input[name=referencia]'); await k.type('XYZ-NADA');
    await w.waitForSelector('.tab-pesquisa .vazio');
    const vz = limpo(await w.textContent('.tab-pesquisa .vazio'));
    if (/Nenhum produto encontrado/.test(vz) && (await w.textContent('.res-info')) === '') R.ok('Pesquisa vazia: ' + vz.slice(0, 40)); else R.bug('Pesquisa vazia: ' + vz);
    await w.click('button:has-text("Limpar")');
    await w.click('.seg-btn[data-v=todos]');

    // ================= Home: movimentos =================
    await w.click('.aba[data-aba=home]');
    await w.waitForSelector('.mov-linha');
    const movs = [];
    for (const c of v) { movs.push({ t: 'Entrada', d: c.entrada, c }); if (c.saida) movs.push({ t: 'Saída', d: c.saida, c }); }
    movs.sort((a, b) => b.d.localeCompare(a.d));
    async function lerMovs() { return w.$$eval('.mov-linha', (l) => l.map((b) => [...b.children].map((x) => x.textContent.replace(/\u00a0/g, ' ')))); }
    let tela = await lerMovs();
    function confereMovs(tela, n) {
      if (tela.length !== Math.min(n, movs.length)) return `linhas ${tela.length} esperado ${n}`;
      for (let i = 0; i < tela.length; i++) {
        const [tipo, data, cli, ref, pc, val] = tela[i];
        if (data !== br(movs[i].d)) return `linha ${i}: data ${data} esperado ${br(movs[i].d)}`;
        const c = v.find((m) => m.ref === ref);
        if (!c || c.cliente !== cli || num(c.pecas) !== pc || real(c.pecas * c.valor) !== val) return `linha ${i} valores ${tela[i]}`;
        const dataTipo = tipo === 'Entrada' ? c.entrada : c.saida;
        if (dataTipo !== movs[i].d) return `linha ${i} tipo ${tipo} data ${data} não bate`;
      }
      return null;
    }
    let e1 = confereMovs(tela, 8);
    if (!e1) R.ok('Home: 8 últimos movimentos certos'); else R.bug('Home movs: ' + e1);
    await w.click('.mais-btn:not(.menos-btn)'); await L.esperar(500);
    tela = await lerMovs(); e1 = confereMovs(tela, 24);
    if (!e1) R.ok('Home: Mostrar mais → 24 certos'); else R.bug('Home mais: ' + e1);
    for (let i = 0; i < 20 && await w.$('.mais-btn:not(.menos-btn):not([hidden])'); i++) { await w.click('.mais-btn:not(.menos-btn)'); await L.esperar(300); }
    tela = await lerMovs();
    if (tela.length === movs.length && !confereMovs(tela, movs.length)) R.ok(`Home: Mostrar mais até o fim → ${movs.length} movimentos, botão some`); else R.bug(`Home fim: ${tela.length} de ${movs.length} ` + confereMovs(tela, movs.length));
    await w.click('.menos-btn'); await L.esperar(300);
    if ((await lerMovs()).length === 8) R.ok('Home: Mostrar menos volta a 8'); else R.bug('Mostrar menos');

    // ================= Textos e plural =================
    const textos = [];
    for (const aba of ['home', 'pesquisa', 'estoque', 'configuracoes']) {
      await w.click(`[data-aba=${aba}]`); await L.esperar(600);
      textos.push(await w.evaluate(() => document.body.innerText));
    }
    await w.click('[data-aba=estoque]'); await w.click('.porcli-linha >> nth=0'); await L.esperar(300);
    textos.push(await w.evaluate(() => document.body.innerText));
    const tudo = textos.join('\n');
    const ruins = [...new Set((tudo.match(/[^\n]{0,30}(\(s\)|\(es\)|\bNaN\b|undefined|\bnull\b|\b1 (dias|peças|cortes|clientes)\b)[^\n]{0,20}/g) || []))];
    if (!ruins.length) R.ok('Textos: sem "(s)", NaN, undefined, "1 dias"'); else R.bug('Textos estranhos: ' + ruins.slice(0, 8).join(' | '));

    // ================= Layout 1366x768 e 1024x640 =================
    for (const [lg, al] of [[1366, 768], [1024, 640]]) {
      await A.app.evaluate(({ BrowserWindow }, [l, a]) => BrowserWindow.getAllWindows()[0].setContentSize(l, a), [lg, al]);
      await L.esperar(400);
      for (const aba of ['home', 'pesquisa', 'estoque', 'configuracoes']) {
        await w.click(`[data-aba=${aba}]`); await L.esperar(500);
        const ov = await w.evaluate(() => {
          const r = [];
          const doc = document.scrollingElement;
          if (doc.scrollWidth > doc.clientWidth + 1) r.push('página rola na horizontal ' + doc.scrollWidth);
          for (const el of document.querySelectorAll('#raiz *')) {
            const cs = getComputedStyle(el);
            if (!el.getClientRects().length || cs.visibility === 'hidden') continue;
            if (el.children.length === 0 && el.textContent.trim() && el.scrollWidth > el.clientWidth + 2 && cs.textOverflow !== 'ellipsis' && cs.overflow !== 'visible' && el.clientWidth > 0) r.push('texto cortado: ' + el.className + ' "' + el.textContent.slice(0, 30) + '"');
            const b = el.getBoundingClientRect();
            if (b.right > window.innerWidth + 1 && cs.position !== 'fixed' && !el.closest('.tabela, .rolagem-x')) r.push('passa da janela: ' + el.tagName + '.' + el.className + ' ' + Math.round(b.right));
          }
          return [...new Set(r)].slice(0, 6);
        });
        if (!ov.length) R.ok(`layout ${lg}x${al} ${aba}: nada cortado/fora`); else R.bug(`layout ${lg}x${al} ${aba}: ${ov.join(' | ')}`);
        await L.foto(amb, A, `layout-${lg}-${aba}`);
      }
      await w.click('[data-aba=home]'); await w.click('.mov-linha >> nth=0'); await L.esperar(300);
      await L.foto(amb, A, `layout-${lg}-detalhe`);
      const mod = await w.evaluate(() => { const m = document.querySelector('.modal'); const b = m.getBoundingClientRect(); return { cabe: b.bottom <= window.innerHeight + 1 && b.top >= -1, rola: m.scrollHeight > m.clientHeight }; });
      R.info(`detalhe ${lg}x${al}: ${JSON.stringify(mod)}`);
      await k.press('Escape');
    }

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
