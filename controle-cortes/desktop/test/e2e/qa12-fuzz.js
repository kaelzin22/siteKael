'use strict';
// QA12 — fuzz dos campos no app REAL (1024x560) contra uma nuvem local: criar conta, entrar, perfis, registrar corte
// (cliente, referência, peças, valor por peça, data, observação), editar, dar baixa, nome da conta, senha e campos do
// admin (vencimento, observação interna). Valores digitados e COLADOS (área de transferência de verdade): unicode RTL,
// largura zero, emoji, 10 mil caracteres, espaços nas pontas, só espaços, formatos de dinheiro. Envio com Enter e com
// o botão. Confere: nunca "Erro inesperado" nem erro no console, mensagem clara, nada salvo quando inválido e o valor
// salvo igual ao mostrado. Depois varre o layout com os valores extremos guardados (listas, cartões, modais, toasts).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa12-fuzz.js
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'qa12f' + suf;
const SENHA = 'senha123', ADM = 'mickael2254';
const DEZ_MIL = ('Ação 😀 עברית ' + 'x'.repeat(20)).repeat(400); // ~13 mil caracteres
const ZW = '\u200B\u200C\u200D\u2060\uFEFF';
const SURROGATE_SOLTO = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const hojeBR = () => { const d = new Date(); return [String(d.getDate()).padStart(2, '0'), String(d.getMonth() + 1).padStart(2, '0'), d.getFullYear()].join('/'); };
const hojeISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

async function varrer(w, onde) {
  return w.evaluate(([onde, re]) => {
    const solto = new RegExp(re);
    const out = [];
    const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
    const txt = document.body.innerText;
    for (const [rx, nome] of [
      [/NaN|undefined|\bnull\b|\[object/, 'valor quebrado'],
      [/Erro inesperado|Algo deu errado/i, 'erro genérico'],
      [/\b\d{4}-\d{2}-\d{2}\b/, 'data ISO na tela'],
    ]) { const m = rx.exec(txt); if (m) out.push(`${onde}: ${nome}: "${txt.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, ' ')}"`); }
    if (solto.test(txt)) out.push(`${onde}: meio emoji (surrogate solto) na tela`);
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[hidden]')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const tx = (el.textContent || '').trim().slice(0, 30);
      if (r.right > W + 1 && !el.closest('.fora-da-tela')) out.push(`${onde}: fora da janela (${Math.round(r.right)}>${W}): ${el.tagName}.${el.className} "${tx}"`);
      if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(cs.overflowX + cs.overflow) && cs.textOverflow !== 'ellipsis' && !/TEXTAREA|INPUT|svg|path/i.test(el.tagName)) out.push(`${onde}: texto cortado sem "...": ${el.tagName}.${el.className} "${tx}"`);
      const caixa = el.children.length === 0 && tx ? el.closest('.cartao, .modal, .stat, .toast, .perfil-circulo, .barra-perfil') : null;
      if (caixa && cs.textOverflow !== 'ellipsis' && !el.closest('[class*=overflow]')) {
        const rc = caixa.getBoundingClientRect();
        if (r.right > rc.right + 1 && getComputedStyle(caixa).overflow === 'visible') out.push(`${onde}: texto passa da borda de .${caixa.className.split(' ')[0]}: ${el.tagName}.${el.className} "${tx}"`);
      }
      if (el.classList.contains('modal') && (r.bottom > H + 1 || r.top < -1)) out.push(`${onde}: modal sai da janela (${Math.round(r.top)}..${Math.round(r.bottom)} de ${H})`);
    }
    for (const el of document.querySelectorAll('.rolagem, .modal-corpo, html, .tabela-linha, .mov-linha, .toast')) if (el.scrollWidth > el.clientWidth + 1) out.push(`${onde}: transborda na horizontal: ${el.className || el.tagName} (${el.scrollWidth}>${el.clientWidth})`);
    return [...new Set(out)].slice(0, 12);
  }, [onde, SURROGATE_SOLTO.source]);
}
async function conferir(P, amb, onde) {
  const p = await varrer(P.w, onde);
  await L.foto(amb, P, (p.length ? 'bug-' : '') + onde.replace(/\W+/g, '-'));
  if (p.length) p.forEach((x) => R.bug(x)); else R.ok(`${onde}: layout ok`);
}

// Cola de verdade (área de transferência do sistema + Ctrl+V), por cima do que havia no campo.
async function colar(P, sel, texto) {
  await P.app.evaluate(({ clipboard }, t) => clipboard.writeText(t), texto);
  await P.w.click(sel, { clickCount: 3 }).catch(() => P.w.focus(sel));
  await P.w.focus(sel);
  await P.w.keyboard.press('Control+A');
  await P.w.keyboard.press('Control+V');
}
async function por(P, sel, v, modo) {
  if (modo === 'colar') return colar(P, sel, v);
  await P.w.fill(sel, '');
  if (v) await P.w.type(sel, v, { delay: 0 });
}
const valor = (w, sel) => w.$eval(sel, (e) => e.value);
const erroVisivel = (w, raiz = 'body') => w.evaluate((r) => [...document.querySelectorAll(r + ' .msg-erro')].filter((e) => !e.hidden && e.getClientRects().length).map((e) => e.textContent).join(' | '), raiz);
const toasts = (w) => w.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent));
const todos = (w) => w.evaluate(() => window.cc.cortes.pesquisar({ cliente: '', referencia: '', status: 'todos', limite: 5000 }));

(async () => {
  const amb = L.criarAmbiente('qa12-fuzz');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    P = await L.abrir(amb, 'P', { largura: 1024, altura: 560 });
    const w = P.w;
    R.info('janela: ' + (await w.evaluate(() => [innerWidth, innerHeight])).join('x'));
    const semErroGenerico = async (onde) => {
      const t = (await w.evaluate(() => document.body.innerText)) + (await toasts(w)).join(' ');
      if (/Erro inesperado|Algo deu errado|Erro interno/i.test(t)) R.bug(`${onde}: mensagem genérica na tela`);
      const novos = P.erros.splice(0);
      novos.forEach((e) => R.bug(`${onde}: ${e}`));
    };

    // ================= Criar conta =================
    await w.click('.opcao:has-text("Criar conta")');
    await w.waitForSelector('form.form-auth [name=nome]');
    const casosReg = [
      [{ nome: '   ', usuario: U, senha: SENHA, senha2: SENHA }, /Informe o nome da conta/],
      [{ nome: ZW, usuario: U, senha: SENHA, senha2: SENHA }, /nome da conta/i],
      [{ nome: 'Conta', usuario: 'a b c', senha: SENHA, senha2: SENHA }, /Usuário inválido/],
      [{ nome: 'Conta', usuario: 'émile', senha: SENHA, senha2: SENHA }, /Usuário inválido/],
      [{ nome: 'Conta', usuario: 'ab', senha: SENHA, senha2: SENHA }, /Usuário inválido/],
      [{ nome: 'Conta', usuario: U + '\u200B', senha: SENHA, senha2: SENHA }, /Usuário inválido/],
      [{ nome: 'Conta', usuario: U, senha: '12345', senha2: '12345' }, /pelo menos 6/],
      [{ nome: 'Conta', usuario: U, senha: SENHA, senha2: SENHA + ' ' }, /não são iguais/],
    ];
    for (const [i, [d, re]] of casosReg.entries()) {
      for (const k of ['nome', 'usuario', 'senha', 'senha2']) await w.fill(`form.form-auth [name=${k}]`, d[k]);
      await w.fill('form.form-auth [name=email]', L.emailDe(U)); // QA 17: e-mail da empresa obrigatório
      if (i % 2) await w.click('form.form-auth button[type=submit]'); else await w.press('form.form-auth [name=senha2]', 'Enter');
      await L.esperar(250);
      const e = await erroVisivel(w);
      if (re.test(e)) R.ok(`criar conta ${JSON.stringify(d.nome).slice(0, 20)}/${JSON.stringify(d.usuario)}: "${e}"`);
      else R.bug(`criar conta ${JSON.stringify(d)}: esperado ${re}, veio "${e}" (fase ${await L.fase(P)})`);
      await semErroGenerico('criar conta #' + i);
      if ((await L.fase(P)) !== 'inicial') { R.bug('conta criada com dados inválidos: ' + JSON.stringify(d)); break; }
    }
    // Nome colado de 10 mil caracteres: o campo corta em 80.
    await colar(P, 'form.form-auth [name=nome]', DEZ_MIL);
    const nomeCol = await valor(w, 'form.form-auth [name=nome]');
    if (nomeCol.length <= 80 && !SURROGATE_SOLTO.test(nomeCol)) R.ok(`nome da conta colado (10 mil) ficou com ${nomeCol.length} caracteres`); else R.bug(`nome da conta colado: ${nomeCol.length} caracteres, surrogate solto=${SURROGATE_SOLTO.test(nomeCol)}`);
    const NOME_CONTA = '  🧵 Ateliê ‏עברית‏ Costura Ltda 👗  ';
    await w.fill('form.form-auth [name=nome]', NOME_CONTA);
    await w.fill('form.form-auth [name=usuario]', '  ' + U + '  ');
    await w.fill('form.form-auth [name=senha]', SENHA);
    await w.fill('form.form-auth [name=senha2]', SENHA);
    await w.fill('form.form-auth [name=email]', L.emailDe(U));
    await w.press('form.form-auth [name=senha2]', 'Enter');
    await w.waitForSelector('form.form-auth [name=codigo]'); // QA 17: o código chega no e-mail
    await w.fill('form.form-auth [name=codigo]', await L.ultimoCodigo(amb, L.emailDe(U)));
    await L.esperarFase(P, 'pagamento');
    R.ok('conta criada com nome emoji/RTL e usuário com espaços nas pontas');
    await w.waitForSelector('button:has-text("Simular pagamento (teste)")');
    await conferir(P, amb, 'pagamento-conta-emoji');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(P, 'perfis');
    await w.waitForSelector('form.primeiro-perfil');
    await conferir(P, amb, 'primeiro-perfil-conta-emoji');

    // ================= Perfis =================
    for (const [v, re] of [['   ', /Informe o nome do perfil/], [ZW, /nome do perfil|inválid/i]]) {
      await w.fill('form.primeiro-perfil [name=nome]', v);
      await w.press('form.primeiro-perfil [name=nome]', 'Enter');
      await L.esperar(500);
      const e = await erroVisivel(w);
      if (re.test(e)) R.ok(`primeiro perfil ${JSON.stringify(v)}: "${e}"`);
      else R.bug(`primeiro perfil ${JSON.stringify(v)}: esperado ${re}, veio "${e}"; perfis=${JSON.stringify(await w.evaluate(() => window.cc.perfis.listar().then((l) => l.map((p) => p.nome))))}`);
      await semErroGenerico('primeiro perfil');
    }
    if (await w.$('form.primeiro-perfil')) {
      await colar(P, 'form.primeiro-perfil [name=nome]', DEZ_MIL);
      const pv = await valor(w, 'form.primeiro-perfil [name=nome]');
      R[pv.length <= 40 ? 'ok' : 'bug'](`nome do perfil colado (10 mil) → ${pv.length} caracteres`);
      await w.fill('form.primeiro-perfil [name=nome]', ' 😀 Zé  da   Silva ');
      await w.click('form.primeiro-perfil button[type=submit]');
    }
    await w.waitForSelector('.perfil-circulo:not(.perfil-mais)');
    const perfis1 = await w.evaluate(() => window.cc.perfis.listar().then((l) => l.map((p) => p.nome)));
    R.info('perfis: ' + JSON.stringify(perfis1));
    const bola = await w.textContent('.perfil-circulo:not(.perfil-mais) .perfil-bola');
    if (SURROGATE_SOLTO.test(bola) || bola.includes('\uFFFD')) R.bug(`iniciais do perfil "😀 Zé" com meio emoji: ${JSON.stringify(bola)}`); else R.ok(`iniciais do perfil emoji: ${JSON.stringify(bola)}`);
    // 2º perfil (modal) RTL e 3º com 40 caracteres largos
    for (const nome of ['שלום עליכם', 'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW']) {
      await w.click('.perfil-mais');
      await w.waitForSelector('.modal [name=nome]');
      await w.fill('.modal [name=nome]', nome);
      await w.keyboard.press('Enter');
      await w.waitForSelector(`.perfil-circulo[title="Entrar como ${nome}"]`);
    }
    await conferir(P, amb, 'perfis-emoji-rtl-largo');
    await w.click('.perfil-circulo:not(.perfil-mais)');
    await L.esperarFase(P, 'app');
    await w.waitForSelector('form.reg-form');
    await conferir(P, amb, 'home-perfil-emoji');

    // ================= Registrar corte (Home) =================
    const F = 'form.reg-form';
    const S = (n) => `${F} [name=${n}]`;
    const DATA = `${F} .data-txt`;
    async function preencher(c) {
      await por(P, S('cliente'), c.cliente ?? 'Cliente QA', c.modo);
      await w.keyboard.press('Escape'); // fecha o autocompletar
      await por(P, S('referencia'), c.referencia ?? 'REF-1', c.modo);
      await por(P, S('total_pecas'), c.pecas ?? '10', c.modo);
      await por(P, S('valor_peca'), c.valor ?? '1,00', c.modo);
      await por(P, DATA, c.data ?? hojeBR(), c.modo);
      await por(P, S('observacao'), c.obs ?? '', c.modo);
    }
    async function enviar(c, via) {
      if (via === 'enter') await w.press(c.enterEm || S('referencia'), 'Enter');
      else await w.click(`${F} button[type=submit]`);
      await L.esperar(700);
    }
    const errosCorte = [
      { cliente: '', esp: /Informe o cliente/ },
      { cliente: '    ', esp: /Informe o cliente/ },
      { cliente: ZW, esp: /cliente/i },
      { referencia: '   ', esp: /Informe a referência/ },
      { referencia: '\u200B', esp: /referência/i },
      { pecas: '', esp: /total de itens/ },
      { pecas: '0', esp: /total de itens/ },
      { pecas: 'abc', esp: /total de itens/ },
      { pecas: '10.000.001', modo: 'colar', esp: /Total de itens muito alto/ },
      { pecas: '99999999999', esp: /Total de itens muito alto/ },
      { valor: '', esp: /Valor por item inválido/ },
      { valor: 'abc', esp: /Valor por item inválido/ },
      { valor: '-5', esp: /Valor por item inválido/ },
      { valor: '1,234.56', esp: /Valor por item inválido/ },
      { valor: '0,001', esp: /Valor por item inválido/ },
      { valor: '12,345', esp: /Valor por item inválido/ },
      { valor: '0.001', esp: /Valor por item inválido/ },
      { valor: '5e2', esp: /Valor por item inválido/ },
      { valor: '1.2.3', esp: /Valor por item inválido/ },
      { valor: '٥', esp: /Valor por item inválido/ },
      { valor: '1.000.000,01', esp: /muito alto/ },
      { valor: '999999999', esp: /muito alto/ },
      { valor: 'R$ -5,00', esp: /Valor por item inválido/, modo: 'colar' },
      { data: '', esp: /Data de entrada inválida/ },
      { data: '31/02/2026', esp: /Data de entrada inválida/ },
      { data: '99/99/9999', esp: /Data de entrada inválida/ },
      { data: '2026-13-01', esp: /Data de entrada inválida/, modo: 'colar' },
      { data: '01/01/2099', esp: /depois de hoje/ },
      { data: '00/00/0000', esp: /Data de entrada inválida/ },
    ];
    let n0 = (await todos(w)).length;
    for (const [i, c] of errosCorte.entries()) {
      await preencher(c);
      const via = i % 2 ? 'botao' : 'enter';
      await enviar(c, via);
      const e = await erroVisivel(w, F);
      const n = (await todos(w)).length;
      const nome = `corte inválido ${JSON.stringify(Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'esp')))} (${via})`;
      if (n !== n0) { R.bug(`${nome}: SALVOU (${n0}→${n}); erro="${e}"`); n0 = n; }
      else if (!c.esp.test(e)) R.bug(`${nome}: esperado ${c.esp}, veio "${e}"`);
      else R.ok(`${nome}: "${e}"`);
      await semErroGenerico(nome);
    }

    // Válidos: o que fica salvo é o que a tela mostrava.
    // Data colada: um dia recente com dia do mês < 10 (testa "5/12/2026" sem o zero). Relativa a hoje: uma data fixa
    // deixa de ser aceita com o tempo (a entrada vai de 12 meses atrás até hoje).
    const hojeV = await w.evaluate(() => window.UI.hoje());
    let DCOLA = L.diaAntes(hojeV, 10);
    for (let k = 10; k < 45 && Number(DCOLA.slice(8)) >= 10; k++) DCOLA = L.diaAntes(hojeV, k);
    const [aC, mC, dC] = DCOLA.split('-');
    const validos = [
      { cliente: '  Ana  Lima ', referencia: ' R-1 ', pecas: '12', valor: 'R$ 5', exp: { cliente: 'Ana Lima', referencia: 'R-1', total_pecas: 12, valor_peca_centavos: 500 } },
      { valor: '1.234,56', exp: { valor_peca_centavos: 123456 } },
      { valor: '1234.56', exp: { valor_peca_centavos: 123456 } },
      { valor: '5,5', exp: { valor_peca_centavos: 550 } },
      { valor: '0', exp: { valor_peca_centavos: 0 } },
      { valor: 'r$ 2,00', exp: { valor_peca_centavos: 200 } },
      { valor: '1.000.000,00', pecas: '9999999', exp: { valor_peca_centavos: 100000000, total_pecas: 9999999 } },
      { valor: 'R$ 1.000.000,00', modo: 'colar', exp: { valor_peca_centavos: 100000000 } },
      { valor: ',50', exp: { valor_peca_centavos: 50 } },
      { pecas: '1.000', modo: 'colar', exp: { total_pecas: 1000 } },
      { pecas: '1.000.000', modo: 'colar', exp: { total_pecas: 1000000 } },
      { pecas: '10.000.000', modo: 'colar', exp: { total_pecas: 10000000 } },
      { data: DCOLA, modo: 'colar', exp: { data_entrada: DCOLA } },
      { data: `${Number(dC)}/${mC}/${aC}`, modo: 'colar', exp: { data_entrada: DCOLA } },
      { cliente: '🧵 Ateliê 👗 da Zé', referencia: 'REF-😀', exp: { cliente: '🧵 Ateliê 👗 da Zé', referencia: 'REF-😀' } },
      { cliente: 'שלום עליכם בע"מ', referencia: 'עב-12', exp: { cliente: 'שלום עליכם בע"מ', referencia: 'עב-12' } },
      { cliente: DEZ_MIL, referencia: DEZ_MIL, obs: DEZ_MIL, modo: 'colar', exp: {} },
      { obs: 'linha 1\nlinha 2\n\n  linha 3  ', exp: {} },
      { cliente: 'W'.repeat(120), referencia: 'W'.repeat(60), pecas: '9999999', valor: '1000000', exp: { total_pecas: 9999999, valor_peca_centavos: 100000000 } },
    ];
    for (const [i, c] of validos.entries()) {
      await preencher(c);
      const mostrado = {
        cliente: await valor(w, S('cliente')), referencia: await valor(w, S('referencia')), pecas: await valor(w, S('total_pecas')),
        valor: await valor(w, S('valor_peca')), obs: await valor(w, S('observacao')), total: await w.textContent('.reg-total-valor'),
      };
      const via = i % 2 ? 'enter' : 'botao';
      await enviar(c, via);
      const e = await erroVisivel(w, F);
      const l = await todos(w);
      const nome = `corte válido #${i} ${JSON.stringify({ ...c, exp: undefined }).slice(0, 80)} (${via})`;
      await semErroGenerico(nome);
      if (l.length !== n0 + 1) { R.bug(`${nome}: não salvou (${n0}→${l.length}); erro="${e}"`); n0 = l.length; continue; }
      n0 = l.length;
      const novo = l.slice().sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)))[0];
      const dif = [];
      for (const [k, v] of Object.entries(c.exp)) if (novo[k] !== v) dif.push(`${k}: salvo ${JSON.stringify(novo[k])} ≠ ${JSON.stringify(v)}`);
      // salvo = mostrado (cliente/ref: sem espaços nas pontas e espaços repetidos; observação: quebras de linha viram espaço)
      const limpo = (s) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/ +/g, ' ').trim();
      if (novo.cliente !== limpo(mostrado.cliente)) dif.push(`cliente salvo ${novo.cliente.length}c ≠ mostrado ${mostrado.cliente.length}c`);
      if (novo.referencia !== limpo(mostrado.referencia)) dif.push(`referência salva ≠ mostrada`);
      if (novo.observacao !== limpo(mostrado.obs)) dif.push(`observação salva ${JSON.stringify(novo.observacao.slice(0, 40))} ≠ mostrada ${JSON.stringify(mostrado.obs.slice(0, 40))}`);
      if (String(novo.total_pecas) !== mostrado.pecas) dif.push(`peças salvas ${novo.total_pecas} ≠ mostradas ${mostrado.pecas}`);
      const totalSalvo = (novo.total_pecas * novo.valor_peca_centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      if (totalSalvo !== mostrado.total) dif.push(`total salvo ${totalSalvo} ≠ total mostrado ${mostrado.total}`);
      if (SURROGATE_SOLTO.test(novo.cliente + novo.referencia + novo.observacao)) dif.push('meio emoji salvo (corte no meio do par)');
      if (dif.length) R.bug(`${nome}: ${dif.join('; ')}`); else R.ok(`${nome}: salvo igual ao mostrado (${mostrado.total})`);
      if (i === 0) await conferir(P, amb, 'home-toast-registro');
    }
    await conferir(P, amb, 'home-valores-extremos');

    // ================= Telas com os valores extremos =================
    await w.click('.mov-lista .mov-linha');
    await w.waitForSelector('.modal');
    await conferir(P, amb, 'detalhe-ultimo');
    await w.click('.modal button:has-text("Editar")');
    await w.waitForSelector('#f-editar-corte');
    await conferir(P, amb, 'editar-ultimo');
    // Edição: inválidos não salvam; "1,234.56" recusado.
    for (const [v, re] of [['1,234.56', /Valor por item inválido/], ['', /Valor por item inválido/], ['0,001', /Valor por item inválido/]]) {
      await w.fill('#f-editar-corte [name=valor_peca]', v);
      await w.press('#f-editar-corte [name=valor_peca]', 'Enter');
      await L.esperar(400);
      const e = await erroVisivel(w, '#f-editar-corte');
      R[re.test(e) && (await w.$('#f-editar-corte')) ? 'ok' : 'bug'](`editar valor ${JSON.stringify(v)}: "${e}"`);
      await semErroGenerico('editar ' + v);
    }
    await w.fill('#f-editar-corte .data-txt', '31/02/2026');
    await w.fill('#f-editar-corte [name=valor_peca]', '1,00');
    await w.press('#f-editar-corte [name=valor_peca]', 'Enter');
    await L.esperar(400);
    R[/Data de entrada inválida/.test(await erroVisivel(w, '#f-editar-corte')) ? 'ok' : 'bug']('editar data 31/02: ' + await erroVisivel(w, '#f-editar-corte'));
    await w.keyboard.press('Escape');
    await L.esperar(300);

    for (const aba of ['pesquisa', 'estoque']) {
      await w.click(`.aba[data-aba=${aba}]`);
      await w.waitForSelector(`.tab-${aba} .tabela-linha`);
      await L.esperar(300);
      await conferir(P, amb, aba + '-valores-extremos');
    }
    // Estoque: filtro pelo cliente emoji
    const cliEmoji = await w.$('.porcli-linha:has-text("🧵")');
    if (cliEmoji) { await cliEmoji.click(); await L.esperar(500); await conferir(P, amb, 'estoque-filtro-emoji'); }
    // Detalhe pelo Estoque → baixa: não há data para digitar (regra do produto, dez/2026: a baixa é sempre no dia
    // do clique). Antes: datas ruins no campo da baixa (31/02, vazio, 2099, antes da entrada) eram recusadas.
    await w.click('.tab-estoque .tabela-linha');
    await w.waitForSelector('.modal .caixa-baixa');
    R[!(await w.$('.modal .caixa-baixa .data-txt, .modal .caixa-baixa input')) ? 'ok' : 'bug']('baixa sem campo de data');
    const hojeBx = await w.evaluate(() => window.UI.hoje());
    await w.click('.modal button:has-text("Dar baixa")');
    await w.waitForSelector('.modal', { state: 'detached' });
    const toastBx = await w.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | '));
    R[toastBx.includes('Baixa registrada em ' + hojeBx.split('-').reverse().join('/')) ? 'ok' : 'bug']('baixa no dia do clique: "' + toastBx + '"');
    await semErroGenerico('baixa');
    await L.esperar(300);

    // ================= Pesquisa: busca com colagem enorme, emoji, RTL, invisíveis =================
    await w.click('.aba[data-aba=pesquisa]');
    await w.waitForSelector('.tab-pesquisa .tabela-linha');
    for (const [q, min] of [['🧵', 1], ['עליכם', 1], ['  ana   lima ', 0], [ZW, 0], ['%_\\*?[(', 0], [DEZ_MIL, 0]]) {
      await colar(P, '.busca-cartao [name=cliente]', q);
      await L.esperar(700);
      const n = (await w.$$('.tab-pesquisa .tabela-linha')).length;
      const vazio = await w.$('.tab-pesquisa .vazio');
      R[(n >= min || (min === 0 && (n || vazio))) ? 'ok' : 'bug'](`pesquisa cliente ${JSON.stringify(q.slice(0, 12))}: ${n} linha(s)${vazio ? ' (vazio)' : ''}`);
      await semErroGenerico('pesquisa ' + q.slice(0, 12));
    }
    await conferir(P, amb, 'pesquisa-busca-longa');
    await w.click('.busca-limpar button');

    // ================= Pagamento (adiantado): CPF/CNPJ e nome do pagador =================
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=assinatura]');
    await w.click('button:has-text("Pagar agora")');
    await L.esperarFase(P, 'pagamento');
    await w.waitForSelector('form.form-pag [name=cpf_cnpj]');
    await conferir(P, amb, 'pagamento-adiantado');
    for (const [doc, nome, re] of [['abc', 'Fulano', /CPF \(11 dígitos\) ou CNPJ/], ['123.456.789-0', 'Fulano', /CPF \(11 dígitos\) ou CNPJ/], ['123.456.789-09', '   ', /nome do pagador/], ['123.456.789-09', ZW, /nome do pagador/]]) {
      await w.fill('form.form-pag [name=cpf_cnpj]', doc);
      await w.fill('form.form-pag [name=nome]', nome);
      await w.press('form.form-pag [name=nome]', 'Enter');
      await L.esperar(500);
      const e = await erroVisivel(w, 'form.form-pag');
      R[re.test(e) ? 'ok' : 'bug'](`pagamento ${JSON.stringify(doc)}/${JSON.stringify(nome)}: "${e}"`);
      await semErroGenerico('pagamento');
    }
    for (const [colado, esp] of [[' 12.345.678/0001-90 ', '12.345.678/0001-90'], ['CNPJ: 12.345.678/0001-90', '12.345.678/0001-90'], ['123.456.789-09\t', '123.456.789-09']]) {
      await colar(P, 'form.form-pag [name=cpf_cnpj]', colado);
      const v = await valor(w, 'form.form-pag [name=cpf_cnpj]');
      R[v === esp ? 'ok' : 'bug'](`CPF/CNPJ colado ${JSON.stringify(colado)} → ${JSON.stringify(v)}`);
    }
    await w.click('button:has-text("Voltar ao sistema")');
    await L.esperarFase(P, 'app');

    // ================= Configurações: nome da conta, senha, perfis =================
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=conta]');
    await w.waitForSelector('.form-config [name=nome]');
    for (const [v, re] of [['    ', /Informe o nome da conta/], [ZW, /nome da conta|inválid/i]]) {
      await w.fill('.form-config [name=nome]', v);
      await w.press('.form-config [name=nome]', 'Enter');
      await L.esperar(600);
      const e = await erroVisivel(w);
      R[re.test(e) ? 'ok' : 'bug'](`renomear conta ${JSON.stringify(v)}: "${e}"`);
      await semErroGenerico('renomear conta');
    }
    await colar(P, '.form-config [name=nome]', DEZ_MIL);
    R[(await valor(w, '.form-config [name=nome]')).length <= 80 ? 'ok' : 'bug']('nome da conta colado (10 mil) cortado em 80');
    await w.fill('.form-config [name=nome]', '👑'.repeat(40)); // 80 unidades UTF-16
    await w.press('.form-config [name=nome]', 'Enter');
    await L.esperar(800);
    R.info('renomear conta 40 emojis: erro="' + (await erroVisivel(w)) + '" toasts=' + JSON.stringify(await toasts(w)));
    await semErroGenerico('renomear 40 emojis');
    await conferir(P, amb, 'config-conta-emoji');
    for (const [d, re] of [
      [{ atual: '', nova: 'abcdef', nova2: 'abcdef' }, /senha atual/],
      [{ atual: SENHA, nova: '12345', nova2: '12345' }, /pelo menos 6/],
      [{ atual: SENHA, nova: 'abcdef', nova2: 'abcdeF' }, /não é igual/],
      [{ atual: SENHA, nova: SENHA, nova2: SENHA }, /igual à atual/],
      [{ atual: 'errada!', nova: 'abcdef1', nova2: 'abcdef1' }, /senha|incorret/i],
    ]) {
      for (const k of ['atual', 'nova', 'nova2']) await w.fill(`.form-config [name=${k}]`, d[k]);
      await w.press('.form-config [name=nova2]', 'Enter');
      await L.esperar(900);
      const e = await erroVisivel(w);
      R[re.test(e) ? 'ok' : 'bug'](`mudar senha ${JSON.stringify(d)}: "${e}"`);
      await semErroGenerico('mudar senha');
    }
    await w.click('.config-item[data-secao=perfis]');
    await w.waitForSelector('.perfil-linha');
    await conferir(P, amb, 'config-perfis-emoji');
    await w.click('.perfil-linha >> nth=1 >> button:has-text("Renomear")');
    await w.waitForSelector('.modal [name=nome]');
    for (const [v, re] of [['   ', /Informe o nome do perfil/], [ZW, /nome do perfil|inválid/i]]) {
      await w.fill('.modal [name=nome]', v);
      await w.keyboard.press('Enter');
      await L.esperar(600);
      const e = await erroVisivel(w, '.modal');
      R[re.test(e) ? 'ok' : 'bug'](`renomear perfil ${JSON.stringify(v)}: "${e}"`);
      await semErroGenerico('renomear perfil');
    }
    await w.keyboard.press('Escape');
    await L.esperar(300);
    // Menu do perfil (barra) com o nome emoji
    await w.click('.barra-perfil');
    await conferir(P, amb, 'menu-perfil-emoji');
    await w.keyboard.press('Escape');

    // ================= Entrar: campos =================
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(P, 'inicial');
    await w.waitForSelector('.perfil-circulo');
    await conferir(P, amb, 'contas-emoji');
    const bolaConta = await w.textContent('.perfil-circulo:not(.perfil-mais) .perfil-bola');
    R[SURROGATE_SOLTO.test(bolaConta) ? 'bug' : 'ok'](`iniciais da conta emoji: ${JSON.stringify(bolaConta)}`);
    await w.click('.perfil-circulo:not(.perfil-mais)');
    await w.waitForSelector('.modal-login [name=senha]');
    for (const [v, re] of [['', /Digite a senha/], ['   ', /senha|incorret/i], [DEZ_MIL, /senha|incorret/i]]) {
      await w.fill('.modal-login [name=senha]', v);
      await w.keyboard.press('Enter');
      await L.esperar(1200);
      const e = await erroVisivel(w, '.modal-login');
      R[re.test(e) ? 'ok' : 'bug'](`abrir conta senha ${JSON.stringify(v.slice(0, 10))}: "${e}"`);
      await semErroGenerico('abrir conta');
    }
    await w.keyboard.press('Escape');
    await L.esperar(300);
    await w.click('.perfil-mais');
    await w.click('.opcao:has-text("Entrar em outra conta")');
    await w.waitForSelector('form.form-auth [name=usuario]');
    for (const [u, s, re] of [['   ', SENHA, /Preencha usuário e senha/], [U, '', /Preencha/], ['naoexiste' + suf, SENHA, /incorret|não encontrad|inválid/i], ['💥💥💥', SENHA, /incorret|inválid/i]]) {
      await w.fill('form.form-auth [name=usuario]', u);
      await w.fill('form.form-auth [name=senha]', s);
      await w.press('form.form-auth [name=senha]', 'Enter');
      await L.esperar(1200);
      const e = await erroVisivel(w);
      R[re.test(e) ? 'ok' : 'bug'](`entrar ${JSON.stringify(u)}: "${e}"`);
      await semErroGenerico('entrar');
    }

    // ================= Admin =================
    await w.fill('form.form-auth [name=usuario]', ADM);
    await w.fill('form.form-auth [name=senha]', ADM);
    await w.press('form.form-auth [name=senha]', 'Enter');
    await L.aprovarSePedir(P, ADM); // QA 17: computador novo → "Permitir" no e-mail
    await L.escolherPerfil(P, 'Admin');
    await w.click('.aba[data-aba=clientes]');
    await w.waitForSelector('.tab-clientes .tabela-linha');
    await conferir(P, amb, 'admin-clientes-emoji');
    const linhaSel = `.tab-clientes .tabela-linha:has-text("@${U}")`;
    await w.click(`${linhaSel} .btn-icone`);
    await w.click('.modal .opcao:has-text("Observação interna")');
    await w.waitForSelector('.modal [name=observacao]');
    await colar(P, '.modal [name=observacao]', DEZ_MIL);
    const obsAdm = await valor(w, '.modal [name=observacao]');
    await w.fill('.modal [name=senha_admin]', ADM);
    await w.keyboard.press('Enter');
    await L.esperar(1200);
    R.info(`observação interna colada: ${obsAdm.length} caracteres; erro="${await erroVisivel(w)}" toasts=${JSON.stringify(await toasts(w))}`);
    await semErroGenerico('observação interna');
    await L.esperar(500);
    await conferir(P, amb, 'admin-obs-longa');
    await w.click(`${linhaSel} .btn-icone`);
    await w.click('.modal .opcao:has-text("Definir vencimento")');
    await w.waitForSelector('.modal .data-txt');
    for (const [v, re] of [['31/02/2026', /Data inválida/], ['', /Data inválida/], ['01/01/3000', /no máximo 31\/12\/2999/], ['00/00/0000', /Data inválida/]]) {
      await w.fill('.modal .data-txt', v);
      await w.fill('.modal [name=senha_admin]', ADM);
      await w.press('.modal [name=senha_admin]', 'Enter');
      await L.esperar(800);
      const e = await erroVisivel(w, '.modal');
      R[re.test(e) ? 'ok' : 'bug'](`vencimento ${JSON.stringify(v)}: "${e}"`);
      await semErroGenerico('vencimento ' + v);
    }
    await w.fill('.modal .data-txt', '31/12/2999');
    await w.fill('.modal [name=senha_admin]', 'errada');
    await w.press('.modal [name=senha_admin]', 'Enter');
    await L.esperar(1000);
    R[/Senha incorreta/.test(await erroVisivel(w, '.modal')) ? 'ok' : 'bug']('vencimento com senha errada: ' + await erroVisivel(w, '.modal'));
    await w.fill('.modal [name=senha_admin]', ADM);
    await w.press('.modal [name=senha_admin]', 'Enter');
    await L.esperar(1200);
    await semErroGenerico('vencimento 2999');
    await conferir(P, amb, 'admin-vencimento-2999');
    R.info('linha: ' + (await w.textContent(linhaSel)).replace(/\s+/g, ' ').slice(0, 300));
    await w.fill('.busca-admin input', '👑👑');
    await L.esperar(300);
    R[(await w.$$('.tab-clientes .tabela-linha')).length === 1 ? 'ok' : 'bug']('busca admin por emoji acha a conta');
    await w.fill('.busca-admin input', DEZ_MIL.slice(0, 5000));
    await L.esperar(300);
    await semErroGenerico('busca admin longa');
    await conferir(P, amb, 'admin-busca-longa');
  } catch (e) {
    R.bug('ERRO NO SCRIPT: ' + (e.stack || e).toString().slice(0, 800));
    if (P) await L.foto(amb, P, 'erro-script');
  } finally {
    if (P) P.erros.forEach((e) => R.bug('console/erro: ' + e));
    if (amb.log.length) amb.log.forEach((e) => R.bug(e));
    await L.encerrarTudo(amb);
    const b = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n== ${R.linhas.length - b} ok/info, ${b} bug(s) ==`);
    process.exit(0);
  }
})();
