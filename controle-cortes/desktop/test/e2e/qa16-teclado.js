'use strict';
// QA16 — o app REAL só pelo teclado (1024x560), em pontos que as rodadas anteriores não cobriam:
//  1) Data (dd/mm/aaaa): corrigir um dígito no meio com as setas + Backspace. Antes o "2/12/2026" que sobrava virava
//     "02/12/2026", o cursor pulava para o fim e o número digitado em seguida não entrava (campo cheio). Backspace logo
//     depois de uma barra e Delete logo antes dela apagam o número vizinho. Colar "2026-12-05" continua valendo.
//  2) Cliente (autocompletar): seta para baixo com o campo vazio (ou depois do Esc) abre as sugestões, como o clique.
//  3) Editar corte pelo teclado: o modal abre com o foco no Cliente (antes abria sem foco: o que se digitava sumia).
//  4) Configurações → Perfis → "Criar perfil" pelo teclado: o foco não cai no corpo da página depois de criar.
//  5) Sair e abrir OUTRA conta na mesma janela: Configurações começa em "Conta" (não na seção da conta anterior).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa16-teclado.js
const L = require('./qa2-lib');

const R = L.relatorio();
const UA = 'qa16k' + Date.now().toString(36).slice(-5);
const UB = 'qa16l' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const foco = (w) => w.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? 'body' : `${a.tagName.toLowerCase()}.${String(a.className).split(' ')[0]}[${a.name || ''}] "${(a.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 25)}"`; });

(async () => {
  const amb = L.criarAmbiente('qa16-teclado');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    for (const [u, n, d] of [[UA, 'Teclado A', 1], [UB, 'Teclado B', 2]]) {
      const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: n, usuario: u, senha: SENHA, device_id: DEV(d), device_nome: 'API' });
      const t = reg.corpo.access_token;
      await L.api(amb, 'POST', '/v1/pagamento/simular', null, t);
      await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, t);
      await L.api(amb, 'DELETE', '/v1/uso', null, t);
    }
    P = await L.abrir(amb, 'P', { largura: 1024, altura: 560 });
    const w = P.w; const k = (x) => w.keyboard.press(x);
    await L.entrarUI(P, UA, SENHA);
    await L.escolherPerfil(P, 'Ana');
    await L.tornarPrincipal(P, UA, SENHA); // QA 17: só o computador principal vê e remove os outros
    const hoje = await w.evaluate(() => window.UI.hoje());
    const ontem = L.diaAntes(hoje, 1);
    await w.evaluate(async (d) => {
      for (const c of ['Hotel Mar', 'Hotel Sol', 'Loja Bela']) await window.cc.cortes.criar({ cliente: c, referencia: 'R-' + c, total_pecas: 1, valor_peca_centavos: 100, data_entrada: d, observacao: '' });
    }, ontem);
    await w.evaluate(() => window.UI.app.irPara('home'));
    await w.waitForSelector('.mov-linha');
    await L.esperar(300);

    // ---------- 1) Data: corrigir no meio ----------
    const dt = '.reg-form .data-txt';
    const iso = () => w.$eval('.reg-form [name=data_entrada]', (x) => x.value);
    const [a, m, d] = ontem.split('-');
    const preencher = async () => { await w.click(dt); await w.fill(dt, ''); await w.keyboard.type(d + m + a); };
    // dia "dd" → apaga o 2º dígito do dia e digita outro: vira o dia novo (mesmo mês/ano).
    const novoDig = d[1] === '1' ? '2' : '1';
    const esperado = `${d[0]}${novoDig}/${m}/${a}`;
    await preencher();
    await k('Home'); await k('ArrowRight'); await k('ArrowRight');
    await k('Backspace');
    await w.keyboard.type(novoDig);
    let v = await w.inputValue(dt);
    R[v === esperado ? 'ok' : 'bug'](`data ${d}/${m}/${a}: setas + Backspace no dia + "${novoDig}" → "${v}" (esperado "${esperado}")`);
    // Backspace logo depois da 1ª barra apaga o 2º dígito do dia (não fica parado na barra).
    await preencher();
    await k('Home'); for (let i = 0; i < 3; i++) await k('ArrowRight');
    await k('Backspace'); await w.keyboard.type(novoDig);
    v = await w.inputValue(dt);
    R[v === esperado ? 'ok' : 'bug'](`Backspace logo depois da barra + "${novoDig}" → "${v}" (esperado "${esperado}")`);
    // Delete logo antes da barra do ano apaga o 1º dígito do ano (antes ficava parado: a barra voltava sozinha).
    // Digitar o mesmo dígito de volta devolve a data.
    await preencher();
    await k('Home'); for (let i = 0; i < 5; i++) await k('ArrowRight');
    await k('Delete');
    const meio = await w.inputValue(dt);
    await k('ArrowRight'); // passa a barra
    await w.keyboard.type(a[0]);
    v = await w.inputValue(dt);
    R[v === `${d}/${m}/${a}` && meio !== `${d}/${m}/${a}` ? 'ok' : 'bug'](`Delete antes da barra do ano apaga "${a[0]}" ("${meio}") e digitar de volta → "${v}"`);
    // Colar no formato ISO continua virando dd/mm/aaaa.
    await w.click(dt); await w.fill(dt, '');
    await w.evaluate(([sel, val]) => { const x = document.querySelector(sel); x.focus(); document.execCommand('insertText', false, val); }, [dt, ontem]);
    v = await w.inputValue(dt);
    R[v === `${d}/${m}/${a}` && (await iso()) === ontem ? 'ok' : 'bug'](`colar "${ontem}" → "${v}"`);
    // Digitar normal do começo ao fim.
    await preencher();
    v = await w.inputValue(dt);
    R[v === `${d}/${m}/${a}` && (await iso()) === ontem ? 'ok' : 'bug'](`digitar "${d}${m}${a}" → "${v}"`);

    // ---------- 2) Autocompletar com a seta ----------
    const cli = '.reg-form [name=cliente]';
    const abertos = () => w.$$eval('.reg-form .auto-lista:not([hidden]) li', (l) => l.map((x) => x.textContent));
    await w.click(cli); await w.fill(cli, ''); await k('Escape'); await L.esperar(100);
    await k('ArrowDown');
    let l = await abertos();
    R[l.length === 3 ? 'ok' : 'bug'](`Cliente vazio + seta para baixo → sugestões ${JSON.stringify(l)}`);
    await k('ArrowDown'); await k('Enter');
    v = await w.inputValue(cli);
    R[v === l[1] ? 'ok' : 'bug'](`seta, seta, Enter escolhe a 2ª sugestão: "${v}"`);
    await w.fill(cli, 'Hot'); await w.keyboard.type('e'); await L.esperar(100);
    await k('Escape');
    const fechou = (await abertos()).length === 0;
    await k('ArrowDown');
    l = await abertos();
    R[fechou && l.length === 2 ? 'ok' : 'bug'](`"Hote" + Esc fecha (${fechou}) e a seta reabre: ${JSON.stringify(l)}`);
    await k('Escape');
    const regs0 = await w.evaluate(async () => (await window.cc.cortes.pesquisar({ limite: 50 })).length);
    R[regs0 === 3 ? 'ok' : 'bug'](`nada foi registrado sem querer (${regs0} cortes)`);
    await w.click('.link-claro:has-text("Limpar campos")');

    // ---------- 3) Editar pelo teclado ----------
    await w.focus('.mov-linha >> nth=0'); await k('Enter');
    await w.waitForSelector('.modal button:has-text("Editar")'); await L.esperar(200);
    await w.focus('.modal button:has-text("Editar")'); await k('Enter');
    await w.waitForSelector('.modal .form-corte-editar'); await L.esperar(250);
    const f3 = await foco(w);
    R[/\[cliente\]/.test(f3) ? 'ok' : 'bug'](`Editar abre com o foco em: ${f3}`);
    await k('End'); await w.keyboard.type(' Filial');
    const cEdit = await w.inputValue('.modal .form-corte-editar [name=cliente]');
    R[/ Filial$/.test(cEdit) ? 'ok' : 'bug'](`digitar logo depois de abrir vai para o Cliente: "${cEdit}"`);
    await k('Escape'); await L.esperar(300);

    // ---------- 4) Configurações → Perfis → Criar perfil pelo teclado ----------
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfis-acoes button:has-text("Criar perfil")');
    await w.focus('.perfis-acoes button:has-text("Criar perfil")'); await k('Enter');
    await w.waitForSelector('.modal [name=nome]'); await w.keyboard.type('Bia'); await k('Enter');
    await w.waitForSelector('.perfil-linha:has-text("Bia")'); await L.esperar(400);
    const f4 = await foco(w);
    R[f4 !== 'body' ? 'ok' : 'bug'](`depois de criar o perfil pelo teclado, foco em: ${f4}`);
    // Shift+Tab segue de onde estava (o perfil novo, logo acima), não do topo/fim da página.
    await k('Shift+Tab');
    const f4b = await foco(w);
    R[/Excluir|Renomear/.test(f4b) ? 'ok' : 'bug'](`Shift+Tab em seguida vai para: ${f4b}`);
    // deixa Configurações aberta em "Computadores" e sai da conta
    await w.click('.config-item[data-secao=computadores]');
    await L.esperar(300);

    // ---------- 5) Outra conta na mesma janela ----------
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(P, 'inicial');
    await w.waitForSelector('.perfil-mais');
    await L.entrarUI(P, UB, SENHA);
    await L.escolherPerfil(P, 'Ana');
    await w.click('.aba-config');
    const sec = await w.$eval('.config-item.ativo', (x) => x.dataset.secao);
    const titulo = await w.$eval('.config-conteudo h2', (x) => x.textContent);
    R[sec === 'conta' ? 'ok' : 'bug'](`conta B: Configurações abre em "${sec}" (${titulo})`);
    const cliB = await w.evaluate(() => window.UI.corte.clientes());
    R[cliB.length === 0 ? 'ok' : 'bug'](`conta B: sugestões de cliente ${JSON.stringify(cliB)}`);
    await L.foto(amb, P, 'fim');
  } catch (e) {
    R.bug('ERRO NO SCRIPT: ' + (e.stack || e).toString().slice(0, 800));
  } finally {
    if (P) P.erros.forEach((e) => R.bug('console/erro: ' + e));
    amb.log.forEach((e) => R.bug(e));
    await L.encerrarTudo(amb);
    const b = R.linhas.filter((x) => x.startsWith('BUG')).length;
    console.log(`\n== ${R.linhas.length - b} ok/info, ${b} bug(s) ==`);
    process.exit(b ? 1 : 0);
  }
})();
