'use strict';
// QA de ponta a ponta (app Electron REAL via Playwright): Home (registro e últimos movimentos), Pesquisa,
// Detalhe do corte e Estoque. Fora do `npm test`.
// Rodar (com a nuvem em modo teste já no ar):
//   cd desktop && PORT=4103 DATA_DIR=/tmp/qa-cortes/nuvem node test/e2e/nuvem-e2e.js   (e-mails em arquivo)
//   cd desktop && QA_DIR=/tmp/qa-cortes QA_PORTA=4103 xvfb-run -a node test/e2e/qa-cortes-tela.js
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
let _electron;
try { ({ _electron } = require('playwright')); } catch { ({ _electron } = require('/opt/node-tools/node_modules/playwright')); }

const DESKTOP = path.join(__dirname, '..', '..');
const QA_DIR = process.env.QA_DIR || '/tmp/qa-cortes';
const URL_NUVEM = `http://localhost:${Number(process.env.QA_PORTA || 4103)}`;
const DATA_NUVEM = process.env.QA_NUVEM_DIR || path.join(QA_DIR, 'nuvem');
const SHOTS = path.join(QA_DIR, 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
const L2 = require('./qa2-lib'); // códigos do e-mail (QA 17)

async function api(m, rota, corpo, tok) {
  const r = await fetch(URL_NUVEM + rota, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${rota} ${r.status} ${JSON.stringify(j)}`);
  return j;
}

const dataBr = (iso) => iso.split('-').reverse().join('');
const diaRel = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

(async () => {
  const ud = path.join(QA_DIR, 'ud-cortes-tela'); fs.rmSync(ud, { recursive: true, force: true });
  const app = await _electron.launch({ executablePath: path.join(DESKTOP, 'node_modules/electron/dist/electron'), args: [DESKTOP, '--no-sandbox', '--user-data-dir=' + ud],
    env: { ...process.env, CC_NUVEM_URL: URL_NUVEM, CC_LICENCA_PUBLICA: path.join(DATA_NUVEM, 'licenca-publica.pem'), HOME: path.join(QA_DIR, 'home-cortes-tela') } });
  const w = await app.firstWindow(); const erros = [];
  w.on('pageerror', (e) => erros.push(e.message)); w.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
  w.on('dialog', (d) => { erros.push('dialog: ' + d.message()); d.dismiss(); });
  await w.setViewportSize({ width: 1366, height: 820 }).catch(() => {});
  const ok = (msg) => console.log('ok -', msg);
  try {
    // Conta nova paga (modo teste) + perfil Moacir.
    const usuario = 'qa_ct_' + Date.now().toString(36), senha = 'abc12345';
    await w.click('button:has-text("Criar conta")');
    await w.fill('[name=nome]', 'Lavanderia QA'); await w.fill('[name=usuario]', usuario); await w.fill('[name=senha]', senha); await w.fill('[name=senha2]', senha);
    await w.fill('[name=email]', L2.emailDe(usuario)); // QA 17: e-mail da empresa + código
    await w.click('button:has-text("Criar conta e continuar")');
    await w.waitForSelector('form.form-auth [name=codigo]', { timeout: 15000 });
    await w.fill('form.form-auth [name=codigo]', await L2.ultimoCodigo({ url: URL_NUVEM }, L2.emailDe(usuario)));
    // A conta só existe na nuvem quando a tela de pagamento abre (com a máquina ocupada 1,5 s fixos não bastavam).
    await w.waitForFunction(() => window.UI.app.estado.fase === 'pagamento', null, { timeout: 20000 });
    await w.click('button:has-text("Simular pagamento (teste)")');
    // Sessão de "outro computador" pela API (para semear cortes); o computador novo é autorizado pelo e-mail.
    const s = (await L2.api({ url: URL_NUVEM }, 'POST', '/v1/entrar', { usuario, senha, device_id: crypto.randomUUID(), device_nome: 'qa-script' })).corpo;
    await w.waitForSelector('text=Crie o primeiro perfil', { timeout: 15000 });
    await w.fill('[name=nome]', 'Moacir'); await w.click('button:has-text("Criar perfil")');
    await w.click('.perfil-nome:has-text("Moacir")'); // espera a lista de perfis (em vez de 1,2 s fixos)
    await w.waitForSelector('text=Registrar produto');

    // ---------- Registro ----------
    const n = async () => (await w.evaluate(() => window.cc.cortes.pesquisar({ limite: 5000 }))).length;
    const erroReg = () => w.evaluate(() => { const e = document.querySelector('.reg-form .msg-erro'); return e && !e.hidden ? e.textContent : ''; });
    async function registrar({ cliente = 'Cliente X', ref = 'R-1', pecas = '10', valor = '1,00', data = null, obs = '' }) {
      await w.click('text=Limpar campos');
      await w.fill('[name=cliente]', cliente); await w.fill('[name=referencia]', ref);
      await w.fill('[name=total_pecas]', pecas); await w.fill('[name=valor_peca]', valor);
      if (data) { await w.fill('.reg-form .data-txt', ''); await w.type('.reg-form .data-txt', data); }
      await w.fill('[name=observacao]', obs);
      const antes = await n(), total = await w.textContent('.reg-total-valor');
      await w.click('button:has-text("Registrar entrada")');
      // Espera a resposta (erro na tela ou corte gravado) em vez de um tempo fixo: com a máquina ocupada 350 ms não bastavam.
      const t0 = Date.now();
      while (Date.now() - t0 < 4000 && !(await erroReg()) && (await n()) === antes) await w.waitForTimeout(100);
      await w.waitForTimeout(150);
      return { criou: (await n()) - antes, erro: await erroReg(), total };
    }
    const recusa = async (nome, d, trecho) => { const r = await registrar(d); assert.equal(r.criou, 0, `${nome}: criou ${r.criou} (erro "${r.erro}")`); assert.match(r.erro, trecho, `${nome}: erro "${r.erro}"`); ok('recusa ' + nome); };
    await recusa('peças 0', { pecas: '0' }, /total de itens/);
    await recusa('peças letras', { pecas: 'abc' }, /total de itens/);
    await recusa('valor letras', { valor: 'abc' }, /Valor por item/);
    await recusa('valor 1e3', { valor: '1e3' }, /Valor por item/);
    await recusa('valor negativo', { valor: '-3' }, /Valor por item/);
    await recusa('valor enorme', { valor: '999999999,99' }, /valor por item/i);
    await recusa('29/02/2026', { data: '29022026' }, /Data de entrada inválida/);
    await recusa('31/04/2026', { data: '31042026' }, /Data de entrada inválida/);
    await recusa('data incompleta', { data: '122026' }, /Data de entrada inválida/);
    await recusa('data futura', { data: dataBr(diaRel(1)) }, /depois de hoje/);
    await recusa('cliente só espaços', { cliente: '    ' }, /cliente/);
    let r = await registrar({ pecas: '3', valor: '0,10' }); assert.equal(r.criou, 1); assert.equal(r.erro, ''); ok('3 × 0,10');
    r = await registrar({ valor: '1.234,56', ref: 'MIL' }); assert.equal(r.total, 'R$\u00a012.345,60'); ok('valor 1.234,56 ao vivo');
    r = await registrar({ cliente: '<img src=x onerror="document.title=\'XSS\'">', ref: '<script>document.title="XSS2"</script>', obs: 'z'.repeat(600) });
    assert.equal(r.criou, 1); assert.equal(await w.title(), 'BN ESTOQUE'); assert.equal(await w.evaluate(() => document.querySelectorAll('img[src=x]').length), 0); ok('HTML não executa');
    // duplo clique / Enter duas vezes não duplicam
    await w.click('text=Limpar campos');
    await w.fill('[name=cliente]', 'Duplo'); await w.fill('[name=referencia]', 'D1'); await w.fill('[name=total_pecas]', '2'); await w.fill('[name=valor_peca]', '1');
    let antes = await n(); await w.dblclick('button:has-text("Registrar entrada")'); await w.waitForTimeout(700);
    assert.equal((await n()) - antes, 1); ok('duplo clique cria 1');
    await w.fill('[name=cliente]', 'Enter'); await w.fill('[name=referencia]', 'E1'); await w.fill('[name=total_pecas]', '2'); await w.fill('[name=valor_peca]', '1');
    antes = await n(); await w.focus('[name=referencia]'); await w.keyboard.press('Enter'); await w.keyboard.press('Enter'); await w.waitForTimeout(700);
    assert.equal((await n()) - antes, 1); ok('Enter duas vezes cria 1');

    // ---------- Ordem (Home e Pesquisa) com empates e datas retroativas ----------
    // A baixa é sempre no dia do clique (regra do produto, dez/2026): cortes com saídas no passado vêm "de outro
    // computador" pela nuvem (POST /v1/sync com a sessão do script), como já seriam no uso real.
    const d = Object.fromEntries([10, 15, 20, 30, 40, 59, 60].map((k) => [k, diaRel(-k - 100)]));
    const ids = {}; const seq = Date.now() - 60_000; let passo = 0;
    const quando = () => new Date(seq + 1000 * passo++).toISOString();
    const semente = {};
    for (const [k, cli, ref, de] of [['a', 'José da Silva', 'OA', d[30]], ['b', 'JOSE DA SILVA', 'OB', d[20]], ['c', 'Maria', 'OC', d[40]],
      ['d', 'Maria', 'OD', d[20]], ['e', 'Ana', 'OE', d[60]], ['f', 'Ana', 'OF', d[15]]]) {
      ids[k] = crypto.randomUUID(); const t = quando();
      semente[k] = { id: ids[k], cliente: cli, referencia: ref, total_pecas: 3, valor_peca_centavos: 10, data_entrada: de, data_saida: null, observacao: '', entrada_por: 'Moacir', saida_por: '', alterado_por: 'Moacir', criado_em: t, alterado_em: t, excluido: 0 };
    }
    for (const [k, ds] of [['c', d[10]], ['e', d[59]], ['a', d[10]]]) Object.assign(semente[k], { data_saida: ds, saida_por: 'Moacir', alterado_em: quando() });
    await api('POST', '/v1/sync', { mudancas: Object.values(semente) }, s.access_token);
    await w.evaluate(() => window.cc.sync.agora());
    await w.waitForFunction((n) => window.cc.cortes.pesquisar({ referencia: 'O', limite: 5000 }).then((l) => l.filter((c) => /^O[A-F]$/.test(c.referencia)).length === n), 6, { timeout: 40000, polling: 300 });
    await w.click('text=Pesquisa'); await w.waitForTimeout(400);
    await w.fill('[name=referencia]', 'O'); await w.waitForTimeout(500);
    const refs = () => w.$$eval('.tab-pesquisa .tabela-linha', (ls) => ls.map((l) => l.children[2].textContent).filter((t) => /^O[A-F]$/.test(t)).join(','));
    for (const [botao, esperado] of [['Saíram', 'OA,OC,OE'], ['Em estoque', 'OF,OD,OB'], ['Todos', 'OA,OC,OF,OD,OB,OE']]) {
      await w.click(`.seg-btn:has-text("${botao}")`); await w.waitForTimeout(400);
      assert.equal(await refs(), esperado, botao); ok('ordem ' + botao);
    }
    await w.screenshot({ path: path.join(SHOTS, 'pesquisa-todos.png') });
    for (const [campo, q, esperado] of [['cliente', 'jose', 2], ['cliente', 'JOSÉ', 2], ['referencia', '%', 0]]) {
      await w.fill('[name=cliente]', ''); await w.fill('[name=referencia]', ''); await w.fill(`[name=${campo}]`, q); await w.waitForTimeout(450);
      assert.equal(await w.$$eval('.tab-pesquisa .tabela-linha', (l) => l.length), esperado, q); ok('busca ' + q);
    }
    await w.fill('[name=referencia]', ''); await w.fill('[name=cliente]', ''); await w.type('[name=cliente]', 'mariaxyz', { delay: 25 });
    for (let i = 0; i < 3; i++) await w.keyboard.press('Backspace');
    await w.waitForTimeout(600);
    assert.equal(await w.$$eval('.tab-pesquisa .tabela-linha', (l) => l.length), 2); ok('digitando rápido mostra o resultado final');

    // ---------- Detalhe: baixa, editar saída, desfazer, quem fez ----------
    await w.fill('[name=cliente]', ''); await w.fill('[name=referencia]', 'OF'); await w.waitForTimeout(450);
    await w.click('.tabela-linha:has-text("OF")'); await w.waitForTimeout(300);
    const erroModal = () => w.evaluate(() => { const e = document.querySelector('.modal .msg-erro'); return e && !e.hidden ? e.textContent : ''; });
    // Baixa: sem campo de data, sempre no dia do clique.
    assert.equal(await w.$$eval('.caixa-baixa input, .caixa-baixa .data-cal', (l) => l.length), 0, 'caixa da baixa sem campo de data'); ok('baixa sem campo de data');
    await w.click('.caixa-baixa button:has-text("Dar baixa")'); await w.waitForTimeout(600);
    assert.equal(await erroModal(), '');
    const corte = () => w.evaluate((i) => window.cc.cortes.pesquisar({ limite: 5000 }).then((l) => l.find((c) => c.id === i)), ids.f);
    assert.equal((await corte()).data_saida, diaRel(0)); assert.equal((await corte()).saida_por, 'Moacir'); ok('baixa registrada hoje com o perfil');
    // outro perfil edita o corte que saiu: a data de saída não aparece no formulário e não muda
    const p2 = await w.evaluate(() => window.cc.perfis.criar('Kátia'));
    await w.evaluate((id) => window.cc.perfis.escolher(id), p2.id);
    await w.click('.tabela-linha:has-text("OF")'); await w.waitForTimeout(300);
    await w.click('.modal button:has-text("Editar")'); await w.waitForTimeout(300);
    assert.equal(await w.$$eval('.modal .data-txt', (l) => l.filter((e) => !e.closest('.validade')).length), 1, 'só a data de entrada no editar (a validade opcional é outro campo)'); ok('editar sem data de saída');
    await w.fill('.modal [name=observacao]', 'editado pela Kátia');
    await w.click('.modal button:has-text("Salvar alterações")'); await w.waitForTimeout(600);
    let c = await corte();
    assert.equal(c.data_saida, diaRel(0)); assert.equal(c.observacao, 'editado pela Kátia'); assert.equal(c.saida_por, 'Moacir'); assert.equal(c.alterado_por, 'Kátia'); ok('editar corte que saiu (saída fica)');
    assert.match(await w.textContent('.modal .detalhe'), /Última alteração por Kátia/);
    await w.screenshot({ path: path.join(SHOTS, 'detalhe-editado.png') });
    await w.click('.modal button:has-text("Desfazer baixa")'); await w.waitForTimeout(250);
    await w.click('.modal-fundo:last-child .modal-rodape button:has-text("Desfazer baixa")'); await w.waitForTimeout(600);
    c = await corte(); assert.equal(c.data_saida, null); assert.equal(c.saida_por, ''); ok('desfazer baixa');

    // ---------- Home: últimos movimentos, cor da saída, abre o corte certo ----------
    await w.click('.abas >> text=Home').catch(() => w.click('text=Home')); await w.waitForTimeout(500);
    const chip = await w.$eval('.mov-chip.saida', (el) => getComputedStyle(el).backgroundColor);
    assert.notEqual(chip, 'rgba(0, 0, 0, 0)'); ok('saída com fundo ' + chip);
    const primeira = await w.$eval('.mov-linha', (l) => l.querySelector('.mov-ref').textContent);
    await w.click('.mov-linha >> nth=0'); await w.waitForTimeout(300);
    assert.equal(await w.textContent('.modal-topo h2'), 'Ref. ' + primeira); ok('linha abre o corte certo');
    await w.click('.modal button:has-text("Fechar")');

    // ---------- Estoque: totais batem, filtro por cliente, atualiza após baixa e após outro computador ----------
    await w.click('text=Estoque'); await w.waitForTimeout(600);
    const confere = async (rotulo) => {
      const real = await w.evaluate(async () => { const l = await window.cc.cortes.pesquisar({ status: 'estoque', limite: 5000 }); return [l.length, l.reduce((a, c) => a + c.total_pecas, 0), l.reduce((a, c) => a + c.total_pecas * c.valor_peca_centavos, 0)]; });
      const fmt = (v) => (v / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      const cards = await w.$$eval('.stat .stat-valor', (l) => l.map((x) => x.textContent));
      assert.deepEqual(cards, [real[0].toLocaleString('pt-BR'), real[1].toLocaleString('pt-BR'), fmt(real[2])], rotulo);
      assert.equal(await w.$$eval('.tab-estoque .tabela-linha', (l) => l.length), real[0], rotulo + ' (linhas)');
      ok('cards do estoque ' + rotulo);
    };
    await confere('inicial');
    await w.click('.porcli-linha:has-text("Maria")'); await w.waitForTimeout(300);
    assert.deepEqual(await w.$$eval('.tab-estoque .tabela-linha', (l) => l.map((x) => x.children[1].textContent)), ['OD']); ok('filtro por cliente');
    await w.click('.tab-estoque .tabela-linha:has-text("OD")'); await w.waitForTimeout(300);
    await w.click('.caixa-baixa button:has-text("Dar baixa")'); await w.waitForTimeout(700);
    await confere('após baixa');
    const remoto = { id: crypto.randomUUID(), cliente: 'Carla Remota', referencia: 'R9', total_pecas: 2, valor_peca_centavos: 50, data_entrada: diaRel(-1), data_saida: null, observacao: '', entrada_por: 'Outro PC', saida_por: '', alterado_por: 'Outro PC', criado_em: new Date().toISOString(), alterado_em: new Date().toISOString(), excluido: 0 };
    await api('POST', '/v1/sync', { mudancas: [remoto] }, s.access_token);
    await w.evaluate(() => window.cc.sync.agora());
    await w.waitForSelector('.tab-estoque .tabela-linha:has-text("R9")', { timeout: 40000 });
    await confere('após outro computador');
    await w.screenshot({ path: path.join(SHOTS, 'estoque.png') });

    assert.deepEqual(erros, []);
    console.log('\nTUDO OK. Telas em', SHOTS);
  } catch (e) {
    await w.screenshot({ path: path.join(SHOTS, 'falha.png') }).catch(() => {});
    console.error('FALHOU:', e.message, '\nerros da tela:', erros);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
})();
