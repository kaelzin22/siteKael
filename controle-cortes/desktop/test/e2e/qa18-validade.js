'use strict';
// QA18 — data de validade do produto (opcional), Estoque → "Vencimentos", alerta de vencimento (canto de baixo, à
// esquerda) e os nomes novos da tela ("produto"/"itens" no lugar de "corte"/"peça"), no app REAL (Electron + nuvem
// local de verdade, num processo separado) e na demonstração (mock-cc.js, no navegador).
// Confere: registrar com e sem validade; ordem e textos dos vencimentos (vencido há 10 / 1 dia, vence hoje, em 3, em 8,
// em 30 dias, sem validade); contadores; editar e apagar a validade; baixa e exclusão saem do alerta; produto que chega
// de outro computador entra no alerta; o dia virando; nada sobreposto a 1024×560; e nenhuma tela com "corte", "peça"
// ou "lote" (varre o texto de cada tela e escreve BUG com o trecho).
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa18-validade.js
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require('playwright');
const L = require('./qa2-lib');
const A = require('../ajuda');

const R = L.relatorio();
const U = 'qa18v' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const RENDERER = path.join(__dirname, '..', '..', 'renderer');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const fmt = (iso) => iso.split('-').reverse().join('/');

// ---------- nomes antigos em qualquer tela ----------
const PROIBIDAS = /\b(cortes?|peças?|lotes?)\b/gi;
// "Peça um código novo" (verbo pedir) não é o nome do produto.
const VERBO_PEDIR = /\bpeça (um|uma|o|a|de novo|ao|para|outro|outra)\b/i;
async function varrer(w, onde) {
  const texto = await w.evaluate(() => document.body.innerText);
  const achados = [];
  for (const linha of texto.split('\n')) {
    PROIBIDAS.lastIndex = 0;
    if (!PROIBIDAS.test(linha)) continue;
    const sem = linha.replace(new RegExp(VERBO_PEDIR.source, 'gi'), '');
    PROIBIDAS.lastIndex = 0;
    if (PROIBIDAS.test(sem)) achados.push(linha.trim().slice(0, 120));
  }
  if (achados.length) R.bug(`texto antigo em ${onde}: ${[...new Set(achados)].slice(0, 6).map((x) => '"' + x + '"').join(' | ')}`);
  else R.ok(`${onde}: nenhum "corte", "peça" ou "lote" na tela`);
}

// ---------- alerta ----------
const lerAlerta = (w) => w.evaluate(() => {
  const b = document.querySelector('.alerta-validade');
  return b && !b.hidden ? { texto: b.textContent.trim(), titulo: b.title, aria: b.getAttribute('aria-label') } : null;
});
async function esperarAlerta(w, esperado, onde, ms = 10000) {
  try {
    await w.waitForFunction((e) => {
      const b = document.querySelector('.alerta-validade');
      const t = b && !b.hidden ? b.textContent.trim() : null;
      return t === e;
    }, esperado, { timeout: ms, polling: 100 });
    R.ok(`${onde}: alerta ${esperado === null ? 'some' : '"' + esperado + '"'}`);
  } catch { R.bug(`${onde}: alerta esperado ${JSON.stringify(esperado)}, está ${JSON.stringify(await lerAlerta(w))}`); }
}
const nAlerta = (n) => (n ? `${n} ${n === 1 ? 'produto em vencimento' : 'produtos em vencimento'}` : null);

// ---------- Estoque → Vencimentos ----------
const lerVencimentos = (w) => w.evaluate(() => ({
  linhas: [...document.querySelectorAll('.tab-validade .tabela-linha')].map((l) => {
    const s = l.querySelectorAll(':scope > span');
    const sel = s[4].querySelector('.dias');
    return { ref: s[1].textContent, validade: s[3].textContent, situacao: sel.textContent, cor: sel.classList.contains('dias-muito') ? 'vermelho' : sel.classList.contains('dias-medio') ? 'laranja' : 'neutro' };
  }),
  contadores: (document.querySelector('.venc-contadores') || {}).textContent || '',
  vazio: (document.querySelector('.vista-validade .vazio') || {}).textContent || '',
}));

/** Sobreposição entre retângulos (com 2 px de folga). */
const sobrepoe = (a, b) => a && b && a.x < b.x + b.w - 2 && b.x < a.x + a.w - 2 && a.y < b.y + b.h - 2 && b.y < a.y + a.h - 2;
const caixa = (w, sel) => w.evaluate((s) => { const e = document.querySelector(s); if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return r.width ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; }, sel);

// ---------- Home: registrar ----------
async function registrar(w, { ref, cliente = 'Mercado Bom Preço', validade, total = '6' }) {
  await w.click('.aba[data-aba=home]');
  await w.waitForSelector('form.reg-form');
  await w.fill('form.reg-form [name=cliente]', cliente);
  await w.keyboard.press('Escape');
  await w.fill('form.reg-form [name=referencia]', ref);
  await w.fill('form.reg-form [name=total_pecas]', total);
  await w.fill('form.reg-form [name=valor_peca]', '2,50');
  if (validade) {
    await w.click('form.reg-form .link-validade');
    await w.fill('form.reg-form .validade-caixa .data-txt', '');
    await w.type('form.reg-form .validade-caixa .data-txt', validade.replace(/\//g, ''));
  }
  await w.click('button:has-text("Registrar entrada")');
}

/** Abre o detalhe de um produto pela Pesquisa. */
async function abrirDetalhe(w, ref) {
  await w.click('.aba[data-aba=pesquisa]');
  const linha = `.tab-pesquisa .tabela-linha:has(> span:text-is("${ref}"))`; // exato: "V3" não pode abrir "V30"
  await w.waitForSelector(linha, { timeout: 10000 });
  await w.click(linha);
  await w.waitForSelector('.modal .detalhe');
}

// ---------- conta no app real (o fluxo de entrar/cadastrar pode pedir e-mail/aprovação: QA 17) ----------
async function abrirContaApp(pc, base, { nome, usuario, senha, nova }) {
  const email = A.emailDe(usuario);
  const tentar = (fn, arg) => pc.w.evaluate(async ([fn, arg]) => {
    try { return { est: await (fn === 'registrar' ? window.cc.registrar(arg) : fn === 'confirmar' ? window.cc.confirmarCadastro(arg) : fn === 'consultar' ? window.cc.aprovacao.consultar() : window.cc.entrar(arg)) }; }
    catch (e) { return { codigo: e.codigo, msg: e.message }; }
  }, [fn, arg]);
  let r = nova ? await tentar('registrar', { nome, usuario, senha, email }) : await tentar('entrar', { usuario, senha });
  if (r.est && r.est.etapa === 'CODIGO_EMAIL') r = await tentar('confirmar', { codigo: await A.ultimoCodigo(base, email) });
  if (r.codigo === 'APARELHO_AGUARDANDO') {
    await A.clicarLink(base, await A.ultimoLink(base, usuario), 'permitir');
    const c = await tentar('consultar');
    r = c.est && c.est.estado ? { est: c.est.estado } : c;
  }
  if (!r.est || !r.est.conta) throw new Error('abrir a conta no app: ' + JSON.stringify(r));
  await pc.w.evaluate(([est, nova]) => window.UI.app.aposAbrirConta(est, { novaConta: nova }), [r.est, !!nova]);
}

/** Outro computador (só pela API): manda produtos para a nuvem. */
async function outroComputador(base) {
  const api = A.criarApiTeste({ baseUrl: base });
  const s = await api.chamar('POST', '/v1/entrar', { corpo: { usuario: U, senha: SENHA, device_id: crypto.randomUUID(), device_nome: 'OUTRO-PC' } });
  return {
    async enviar(mudancas) { return api.chamar('POST', '/v1/sync', { corpo: { mudancas }, token: s.access_token }); },
    async baixar() { return api.chamar('GET', '/v1/sync?desde=0', { token: s.access_token }); },
    async sair() { await api.chamar('POST', '/v1/sair', { corpo: {}, token: s.access_token }).catch(() => {}); },
  };
}
function produto(hoje, ref, validadeDias, extra = {}) {
  const quando = new Date(Date.now() - 60_000).toISOString();
  return { id: crypto.randomUUID(), cliente: 'Mercado Bom Preço', referencia: ref, total_pecas: 10, valor_peca_centavos: 300, data_entrada: L.diaAntes(hoje, 20),
    data_saida: null, observacao: '', entrada_por: 'Outro', saida_por: '', alterado_por: 'Outro', criado_em: quando, alterado_em: quando, excluido: 0,
    data_validade: validadeDias == null ? null : L.diaAntes(hoje, -validadeDias), ...extra };
}

async function appReal() {
  const nuvem = await A.subirNuvemProcesso();
  const amb = L.criarAmbiente('qa18-validade');
  amb.url = nuvem.base; amb.dataDir = nuvem.dataDir;
  console.log('dir:', amb.dir);
  let outro = null;
  try {
    const P = await L.abrir(amb, 'A');
    const w = P.w;
    await varrer(w, 'app: tela inicial');
    await abrirContaApp(P, nuvem.base, { nome: 'Mercado QA18', usuario: U, senha: SENHA, nova: true });
    await L.esperarFase(P, 'pagamento');
    await varrer(w, 'app: pagamento');
    await w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(P, 'perfis', 20000);
    await varrer(w, 'app: escolher perfil');
    await L.escolherPerfil(P, 'Ana');
    const hoje = await w.evaluate(() => window.UI.hoje());
    await varrer(w, 'app: Home vazia');
    conferir(!(await lerAlerta(w)), 'app: sem produtos, sem alerta', 'app: alerta sem produtos');
    await w.click('.aba[data-aba=estoque]');
    await w.click('.seg-vista .seg-btn:has-text("Vencimentos")');
    await w.waitForSelector('.vista-validade .vazio');
    const vazio = (await lerVencimentos(w)).vazio;
    conferir(vazio.includes('Nenhum produto com data de validade.') && vazio.includes('Você pode adicionar a validade ao registrar ou editar.'),
      'app: Vencimentos vazio: "' + vazio + '"', 'app: Vencimentos vazio: "' + vazio + '"');
    await varrer(w, 'app: Estoque → Vencimentos (vazio)');

    // ---- produtos vindos de outro computador: -10, -1, 0, +3, +8, +30 dias e um sem validade (e um que já saiu)
    outro = await outroComputador(nuvem.base);
    const semente = [produto(hoje, 'V-10', -10), produto(hoje, 'V-1', -1), produto(hoje, 'V0', 0), produto(hoje, 'V3', 3), produto(hoje, 'V8', 8), produto(hoje, 'V30', 30),
      produto(hoje, 'SEM', null), produto(hoje, 'SAIU', -5, { data_saida: L.diaAntes(hoje, 1), saida_por: 'Outro' })];
    const env = await outro.enviar(semente);
    conferir(env.rejeitadas.length === 0, 'outro computador: 8 produtos enviados à nuvem', 'outro computador: rejeitadas ' + JSON.stringify(env.rejeitadas));
    await w.evaluate(() => window.cc.sync.agora());
    await esperarAlerta(w, nAlerta(4), 'app: produtos com validade chegaram de outro computador (2 vencidos + hoje + 3 dias)', 20000);
    const al = await lerAlerta(w);
    // Pedido do dono: ao passar o mouse mostra só o número (sem detalhar vencidos / vencendo).
    conferir(al && al.titulo === al.texto && /^\d+ produtos? em vencimento$/.test(al.titulo), `app: dica do alerta só com o número "${al && al.titulo}"`, 'app: dica do alerta ' + JSON.stringify(al));
    conferir(al && /^\d+ produtos? em vencimento\. Abrir os vencimentos no Estoque\.$/.test(al.aria || ''), 'app: alerta com aria-label', 'app: aria-label ' + (al && al.aria));
    await w.click('.aba[data-aba=home]');
    // Teclado: o alerta é um botão (Tab chega nele; Enter abre).
    await w.focus('.alerta-validade');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.vista-validade:not([hidden]) .tab-validade .tabela-linha', { timeout: 10000 });
    const aba = await w.evaluate(() => [window.UI.app.estado.aba, document.querySelector('.seg-vista .seg-btn.ativo').textContent]);
    conferir(aba[0] === 'estoque' && aba[1] === 'Vencimentos', 'app: clicar no alerta (Enter) abre Estoque → Vencimentos', 'app: clique no alerta foi para ' + aba);
    let v = await lerVencimentos(w);
    const esperado = [['V-10', 'Vencido há 10 dias', 'vermelho'], ['V-1', 'Vencido há 1 dia', 'vermelho'], ['V0', 'Vence hoje', 'laranja'], ['V3', 'Vence em 3 dias', 'laranja'],
      ['V8', 'Vence em 8 dias', 'neutro'], ['V30', 'Vence em 30 dias', 'neutro']];
    const visto = v.linhas.map((l) => [l.ref, l.situacao, l.cor]);
    conferir(JSON.stringify(visto) === JSON.stringify(esperado), 'app: ordem e textos: ' + visto.map((x) => `${x[0]} "${x[1]}" (${x[2]})`).join(', '), 'app: Vencimentos ' + JSON.stringify(visto));
    conferir(v.linhas[0] && v.linhas[0].validade === fmt(L.diaAntes(hoje, 10)), 'app: coluna Validade em dd/mm/aaaa', 'app: validade ' + (v.linhas[0] && v.linhas[0].validade));
    conferir(v.contadores === '2 vencidos · 2 vencem em até 7 dias · 1 sem validade', `app: contadores "${v.contadores}"`, `app: contadores "${v.contadores}"`);
    conferir(!v.linhas.some((l) => l.ref === 'SAIU' || l.ref === 'SEM'), 'app: produto que já saiu e o sem validade não aparecem', 'app: SAIU/SEM aparecem');
    await varrer(w, 'app: Estoque → Vencimentos');
    await L.foto(amb, P, 'vencimentos');
    await w.click('.seg-vista .seg-btn:has-text("Todos os produtos")');
    await w.waitForSelector('.vista-geral:not([hidden]) .tab-estoque .tabela-linha');
    const cards = await w.$$eval('.stat-rotulo', (l) => l.map((e) => e.textContent));
    conferir(JSON.stringify(cards) === JSON.stringify(['Produtos em estoque', 'Itens em estoque', 'Valor em estoque']), 'app: cards ' + cards.join(' / '), 'app: cards ' + cards.join(' / '));
    const tituloLista = await w.textContent('.vista-geral .tabela-cartao h2');
    conferir(tituloLista === 'Produtos em estoque', 'app: lista "Produtos em estoque"', 'app: lista ' + tituloLista);
    await varrer(w, 'app: Estoque (todos os produtos)');

    // ---- registrar: sem validade (o campo fica escondido atrás do link) e com validade
    await w.click('.aba[data-aba=home]');
    await w.waitForSelector('form.reg-form');
    const escondido = await w.evaluate(() => ({ link: !document.querySelector('.reg-form .link-validade').hidden, caixa: document.querySelector('.reg-form .validade-caixa').hidden }));
    conferir(escondido.link && escondido.caixa, 'app: Home mostra só o link "+ Adicionar data de validade"', 'app: Home validade ' + JSON.stringify(escondido));
    await varrer(w, 'app: Home');
    await registrar(w, { ref: 'REG-SEM' });
    await w.waitForSelector('.mov-linha:has-text("REG-SEM")', { timeout: 10000 });
    const regSem = await w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'REG-SEM' }).then((l) => l[0]));
    conferir(regSem && regSem.data_validade === null, 'app: registrar sem validade → sem validade', 'app: REG-SEM ' + JSON.stringify(regSem));
    await registrar(w, { ref: 'REG-INV', validade: '31/02/2027' });
    const erroInv = await w.waitForSelector('.reg-form .msg-erro:not([hidden])', { timeout: 5000 }).then((e) => e.textContent()).catch(() => '');
    conferir(/Data de validade inválida/.test(erroInv), `app: validade 31/02 recusada ("${erroInv}")`, 'app: validade inválida: ' + erroInv);
    await w.click('.reg-form button:has-text("Limpar campos")');
    const d5 = L.diaAntes(hoje, -5);
    await registrar(w, { ref: 'REG-V5', validade: fmt(d5) });
    await w.waitForSelector('.mov-linha:has-text("REG-V5")', { timeout: 10000 });
    const regV5 = await w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'REG-V5' }).then((l) => l[0]));
    conferir(regV5 && regV5.data_validade === d5, 'app: registrar com validade → ' + (regV5 && regV5.data_validade), 'app: REG-V5 ' + JSON.stringify(regV5));
    const limpo = await w.evaluate(() => document.querySelector('.reg-form .validade-caixa').hidden && document.querySelector('.reg-form .validade-caixa .data-txt').value === '');
    conferir(limpo, 'app: depois de registrar, o campo de validade volta a ficar escondido e vazio', 'app: campo de validade continuou preenchido');
    await esperarAlerta(w, nAlerta(5), 'app: depois de registrar com validade em 5 dias');
    const toastTxt = await w.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | '));
    R.info('toasts: ' + toastTxt);

    // ---- editar: colocar, ver no detalhe, apagar
    await abrirDetalhe(w, 'REG-SEM');
    await varrer(w, 'app: detalhe do produto');
    await w.click('.modal button:has-text("Editar")');
    await w.waitForSelector('.modal form.form-corte-editar');
    await varrer(w, 'app: editar produto');
    await w.click('.modal .link-validade');
    const d2 = L.diaAntes(hoje, -2);
    await w.type('.modal .validade-caixa .data-txt', fmt(d2).replace(/\//g, ''));
    await w.click('.modal button:has-text("Salvar alterações")');
    await w.waitForSelector('.modal .detalhe-validade', { timeout: 10000 });
    const det = (await w.textContent('.modal .detalhe-validade')).replace(/\s+/g, ' ').trim();
    conferir(det.includes(fmt(d2)) && det.includes('Vence em 2 dias'), `app: detalhe mostra "${det}"`, 'app: detalhe da validade: ' + det);
    await esperarAlerta(w, nAlerta(6), 'app: editar colocando validade em 2 dias');
    await w.click('.modal button:has-text("Editar")');
    await w.waitForSelector('.modal .validade-caixa:not([hidden])');
    await w.click('.modal .link-validade-tirar');
    await w.click('.modal button:has-text("Salvar alterações")');
    await w.waitForSelector('.modal .detalhe', { timeout: 10000 });
    await L.esperar(300);
    const semDet = await w.evaluate(() => !document.querySelector('.modal .detalhe-validade'));
    const regSem2 = await w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'REG-SEM' }).then((l) => l[0].data_validade));
    conferir(semDet && regSem2 === null, 'app: "Remover validade" + salvar apaga a validade', 'app: apagar validade: ' + regSem2);
    await esperarAlerta(w, nAlerta(5), 'app: editar apagando a validade');
    await w.keyboard.press('Escape');

    // ---- baixa e exclusão saem do alerta e dos Vencimentos
    await abrirDetalhe(w, 'V-1');
    await w.click('.caixa-baixa button:has-text("Dar baixa")');
    await esperarAlerta(w, nAlerta(4), 'app: dar baixa num vencido');
    await abrirDetalhe(w, 'V0');
    await w.click('.modal button:has-text("Excluir")');
    await w.waitForSelector('.modal:has-text("Excluir este produto?")');
    await varrer(w, 'app: confirmação de exclusão');
    await w.click('.modal button:has-text("Excluir produto")');
    await w.waitForSelector('.toast:has-text("Produto excluído.")', { timeout: 8000 }).then(() => R.ok('app: toast "Produto excluído."'), () => R.bug('app: toast de exclusão'));
    await esperarAlerta(w, nAlerta(3), 'app: excluir o que vence hoje');

    // ---- outro computador: produto novo vencendo e outro computador mudando a validade de um que existe
    await w.click('.aba[data-aba=configuracoes]').catch(() => w.click('.aba-config'));
    await w.waitForSelector('.config-item');
    for (const secao of await w.$$eval('.config-item', (l) => l.map((e) => e.dataset.secao))) {
      await w.click(`.config-item[data-secao="${secao}"]`); await L.esperar(400);
      await varrer(w, 'app: Configurações → ' + secao);
    }
    await outro.enviar([produto(hoje, 'OUTRO-1', 1)]);
    await w.evaluate(() => window.cc.sync.agora());
    await esperarAlerta(w, nAlerta(4), 'app: produto vencendo amanhã chegou de outro computador (com Configurações aberta)', 20000);

    // ---- 1024×560: nada sobreposto (alerta à esquerda; aviso da assinatura e avisos à direita)
    await P.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 560));
    await L.esperar(500);
    await w.click('.aba[data-aba=estoque]');
    await w.evaluate(() => {
      const f = document.querySelector('.faixa'); f.hidden = false; f.textContent = '2 dias para vencer'; // aviso da assinatura (forçado)
      window.UI.toast('Aviso de teste para medir a posição dos avisos.');
    });
    await L.esperar(400);
    const [ra, rf, rt] = [await caixa(w, '.alerta-validade'), await caixa(w, '.faixa'), await caixa(w, '#toasts .toast')];
    const vp = await w.evaluate(() => [innerWidth, innerHeight]);
    conferir(ra && ra.x >= 0 && ra.y + ra.h <= vp[1] && ra.x < vp[0] / 2, `1024×560: alerta embaixo à esquerda ${JSON.stringify(ra)}`, '1024×560: alerta fora do lugar ' + JSON.stringify(ra));
    conferir(!sobrepoe(ra, rf) && !sobrepoe(ra, rt), '1024×560: alerta não cobre o aviso da assinatura nem os avisos', `1024×560: sobreposição alerta ${JSON.stringify(ra)} faixa ${JSON.stringify(rf)} toast ${JSON.stringify(rt)}`);
    // O fim da lista não fica escondido atrás do alerta (a página ganha espaço embaixo).
    const folga = await w.evaluate(() => { const r = document.querySelector('.rolagem'); r.scrollTop = r.scrollHeight; const c = document.querySelector('#conteudo'); return parseFloat(getComputedStyle(c).paddingBottom); });
    conferir(folga >= 60, `1024×560: espaço embaixo da página (${folga}px) para o alerta`, '1024×560: sem espaço embaixo: ' + folga);
    await L.foto(amb, P, '1024x560');
    await w.evaluate(() => { const f = document.querySelector('.faixa'); f.hidden = true; });
    await P.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1300, 820));

    // ---- some quando nada vence em 7 dias (outro computador ajusta as validades)
    const daNuvem = (await outro.baixar()).cortes.filter((c) => !c.excluido && !c.data_saida && c.data_validade && c.data_validade <= L.diaAntes(hoje, -7));
    const agoraIso = new Date().toISOString();
    await outro.enviar(daNuvem.map((c) => ({ ...c, data_validade: L.diaAntes(hoje, -60), alterado_em: agoraIso })));
    await w.evaluate(() => window.cc.sync.agora());
    await esperarAlerta(w, null, 'app: nenhum produto vencendo em 7 dias', 20000);
    // Um volta a vencer em 8 dias: o dia virando faz ele entrar no alerta.
    const v8 = (await outro.baixar()).cortes.find((c) => c.referencia === 'V8');
    conferir(v8 && v8.data_validade === L.diaAntes(hoje, -8), 'app: V8 continua vencendo em 8 dias', 'app: V8 ' + JSON.stringify(v8 && v8.data_validade));

    // ---- o dia vira (relógio da tela + 1 dia): "Vence em 8 dias" → "Vence em 7 dias" entra no alerta
    await w.click('.aba[data-aba=estoque]');
    await w.click('.seg-vista .seg-btn:has-text("Vencimentos")');
    await w.waitForSelector('.vista-validade:not([hidden]) .tab-validade .tabela-linha');
    const antesDia = (await lerVencimentos(w)).linhas.find((l) => l.ref === 'V8');
    await w.evaluate((d) => {
      const Real = window.__DateReal || (window.__DateReal = Date);
      class Falso extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + d); } static now() { return Real.now() + d; } }
      window.Date = Falso;
    }, 86400_000);
    await esperarAlerta(w, nAlerta(1), 'app: o dia virou e o que vencia em 8 dias entrou no alerta', 45000);
    await w.waitForFunction(() => [...document.querySelectorAll('.tab-validade .tabela-linha')].some((l) => /Vence em 7 dias/.test(l.textContent)), null, { timeout: 15000 }).catch(() => {});
    const depoisDia = (await lerVencimentos(w)).linhas.find((l) => l.ref === 'V8');
    conferir(antesDia && depoisDia && antesDia.situacao === 'Vence em 8 dias' && depoisDia.situacao === 'Vence em 7 dias' && depoisDia.cor === 'laranja',
      `app: Vencimentos aberto atualiza no dia novo ("${antesDia && antesDia.situacao}" → "${depoisDia && depoisDia.situacao}", ${depoisDia && depoisDia.cor})`,
      'app: dia novo ' + JSON.stringify([antesDia, depoisDia]));
    await w.evaluate(() => { if (window.__DateReal) window.Date = window.__DateReal; });

    for (const pc of amb.apps) {
      const erros = pc.erros.filter((e) => !/Autofill|DevTools|ERR_INTERNET_DISCONNECTED/.test(e));
      if (erros.length) R.bug(`${pc.nome}: erros no console: ${erros.slice(0, 4).join(' | ')}`); else R.ok(`${pc.nome}: sem erros no console`);
    }
  } finally {
    if (outro) await outro.sair();
    for (const pc of amb.apps) { try { await Promise.race([pc.app.close(), L.esperar(5000)]); } catch { /* */ } L.matar(pc); }
    await nuvem.parar();
  }
}

// ---------- demonstração (mock-cc.js no navegador) ----------
function servir() {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      const p = path.normalize(path.join(RENDERER, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      if (!p.startsWith(RENDERER) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    }).listen(0, () => ok(s));
  });
}

async function demonstracao() {
  const s = await servir();
  const nav = await chromium.launch();
  try {
    const w = await nav.newPage({ viewport: { width: 1300, height: 820 } });
    const erros = [];
    w.on('pageerror', (e) => erros.push(e.message));
    const pc = { w };
    await w.goto(`http://localhost:${s.address().port}/index.html`);
    await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial');
    await w.waitForSelector('.perfil-circulo[data-usuario="boaesperanca"]');
    await varrer(w, 'demo: tela inicial');
    await L.entrarUI(pc, 'boaesperanca', '123456');
    await L.escolherPerfil(pc, 'Moacir');
    const hoje = await w.evaluate(() => window.UI.hoje());
    conferir(!(await lerAlerta(w)), 'demo: sem produto perto de vencer, sem alerta', 'demo: alerta ' + JSON.stringify(await lerAlerta(w)));
    await varrer(w, 'demo: Home');
    // Vencimentos com as validades de exemplo (longe), em ordem.
    await w.click('.aba[data-aba=estoque]');
    await varrer(w, 'demo: Estoque');
    await w.click('.seg-vista .seg-btn:has-text("Vencimentos")');
    await w.waitForSelector('.vista-validade:not([hidden]) .tab-validade .tabela-linha, .vista-validade:not([hidden]) .vazio');
    let v = await lerVencimentos(w);
    const datas = v.linhas.map((l) => l.validade.split('/').reverse().join('-'));
    conferir(v.linhas.length > 0 && datas.every((d, i) => i === 0 || datas[i - 1] <= d), `demo: ${v.linhas.length} produto(s) com validade, do mais perto ao mais longe`, 'demo: vencimentos ' + JSON.stringify(v));
    R.info('demo: contadores "' + v.contadores + '"');
    // Painel Demonstração → produtos vencendo.
    await w.click('button:text-is("Demonstração")');
    await w.click('button:has-text("Validade: produtos vencendo")');
    await w.click('button:text-is("Demonstração")'); // fecha o painel
    await esperarAlerta(w, nAlerta(4), 'demo: "Validade: produtos vencendo"');
    await w.waitForFunction(() => /Vencido há 3 dias/.test(document.querySelector('.tab-validade').textContent), null, { timeout: 5000 }).catch(() => {});
    v = await lerVencimentos(w);
    const quatro = v.linhas.slice(0, 4).map((l) => l.situacao);
    conferir(JSON.stringify(quatro) === JSON.stringify(['Vencido há 3 dias', 'Vence hoje', 'Vence em 2 dias', 'Vence em 5 dias']), 'demo: Vencimentos aberto se atualiza: ' + quatro.join(', '), 'demo: vencimentos ' + quatro.join(', '));
    await w.click('.aba[data-aba=pesquisa]');
    await varrer(w, 'demo: Pesquisa');
    await w.click('.alerta-validade');
    await w.waitForSelector('.vista-validade:not([hidden]) .tab-validade .tabela-linha');
    conferir((await w.evaluate(() => window.UI.app.estado.aba)) === 'estoque', 'demo: clicar no alerta abre Estoque → Vencimentos', 'demo: clique no alerta');
    // 1024×560: o alerta fica em cima do botão "Demonstração", sem cobrir.
    await w.setViewportSize({ width: 1024, height: 560 });
    await L.esperar(300);
    const ra = await caixa(w, '.alerta-validade');
    const rd = await w.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === 'Demonstração'); const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    await w.evaluate(() => window.UI.toast('Aviso de teste.'));
    await L.esperar(300);
    const rt = await caixa(w, '#toasts .toast');
    conferir(ra && !sobrepoe(ra, rd) && !sobrepoe(ra, rt) && ra.y + ra.h <= 560, `demo 1024×560: alerta ${JSON.stringify(ra)} acima do botão Demonstração ${JSON.stringify(rd)}`,
      `demo 1024×560: sobreposição alerta ${JSON.stringify(ra)} demo ${JSON.stringify(rd)} toast ${JSON.stringify(rt)}`);
    await w.screenshot({ path: path.join(process.env.QA2_DIR || '/tmp/claude-0/s/645939933485/scratchpad/qa-e2e', 'qa18-demo-1024x560.png') }).catch(() => {});
    await w.setViewportSize({ width: 1300, height: 820 });
    // Registrar com validade e apagar na edição.
    const d3 = L.diaAntes(hoje, -3);
    await registrar(w, { ref: 'DEMO-V3', validade: fmt(d3) });
    await w.waitForSelector('.mov-linha:has-text("DEMO-V3")', { timeout: 5000 });
    const c = await w.evaluate(() => window.cc.cortes.pesquisar({ referencia: 'DEMO-V3' }).then((l) => l[0]));
    conferir(c && c.data_validade === d3, 'demo: registrar com validade', 'demo: registrar ' + JSON.stringify(c));
    await esperarAlerta(w, nAlerta(5), 'demo: registrar com validade em 3 dias');
    await abrirDetalhe(w, 'DEMO-V3');
    await varrer(w, 'demo: detalhe');
    await w.click('.modal button:has-text("Editar")');
    await w.click('.modal .link-validade-tirar');
    await w.click('.modal button:has-text("Salvar alterações")');
    await w.waitForSelector('.modal .detalhe');
    await esperarAlerta(w, nAlerta(4), 'demo: apagar a validade na edição');
    await w.keyboard.press('Escape');
    await w.click('.aba-config');
    for (const secao of await w.$$eval('.config-item', (l) => l.map((e) => e.dataset.secao))) {
      await w.click(`.config-item[data-secao="${secao}"]`); await L.esperar(300);
      await varrer(w, 'demo: Configurações → ' + secao);
    }
    // Admin (aba Clientes).
    await w.evaluate(() => window.UI.app.sairDaConta());
    await w.goto(`http://localhost:${s.address().port}/index.html?cenario=admin`);
    await w.waitForFunction(() => window.UI && window.UI.app && window.UI.app.estado.fase === 'inicial');
    await w.waitForSelector('.perfil-circulo[data-usuario="mickael2254"]');
    await L.entrarUI(pc, 'mickael2254', 'mickael2254');
    await L.escolherPerfil(pc, 'Administrador');
    await w.click('.aba[data-aba=clientes]');
    await w.waitForSelector('.tab-clientes .tabela-linha');
    await varrer(w, 'demo: Clientes (admin)');
    conferir(!erros.length, 'demo: sem erros na página', 'demo: erros ' + erros.join(' | '));
  } finally {
    await nav.close();
    s.close();
  }
}

(async () => {
  try { await appReal(); } catch (e) { R.bug('app real: ' + (e.stack || e).toString().split('\n').slice(0, 4).join(' ')); }
  try { await demonstracao(); } catch (e) { R.bug('demonstração: ' + (e.stack || e).toString().split('\n').slice(0, 6).join(' ')); }
  const bugs = R.linhas.filter((l) => l.startsWith('BUG')).length;
  console.log(`\n${bugs ? bugs + ' BUG(s)' : 'TUDO OK'}`);
  process.exit(bugs ? 1 : 0);
})();
