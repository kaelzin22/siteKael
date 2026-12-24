'use strict';
// QA3 — tela de pagamento no app REAL contra a nuvem em modo teste: CPF/CNPJ inválido, gerar Pix (código + copiar),
// gerar outra cobrança, boleto (linha digitável + "Abrir boleto"), nuvem fora do ar durante a espera e de volta
// (libera sozinho), "Sair da conta" no pagamento obrigatório, e "Verificar agora".
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa3-pagamento.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa3g' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';

(async () => {
  const amb = L.criarAmbiente('qa3-pagamento');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  try {
    const A = await L.abrir(amb, 'A');
    const w = A.w;
    await A.app.evaluate(({ shell }) => { global.__abertos = []; shell.openExternal = async (u) => { global.__abertos.push(u); }; });
    await L.registrarUI(A, 'Pagamento QA3', U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.waitForSelector('form.form-pag');
    // CPF inválido
    await w.fill('[name=cpf_cnpj]', '123');
    await w.click('button:has-text("Gerar cobrança")');
    const e1 = await w.textContent('form.form-pag .msg-erro');
    if (/CPF/.test(e1)) R.ok('CPF curto: "' + e1 + '"'); else R.bug('CPF curto: ' + e1);
    await w.fill('[name=cpf_cnpj]', '');
    await w.type('[name=cpf_cnpj]', '12345678000199');
    await w.fill('[name=nome]', 'Pagador');
    await w.click('button:has-text("Gerar cobrança")');
    await w.waitForFunction(() => !document.querySelector('form.form-pag .msg-erro').hidden && /inválido/.test(document.querySelector('form.form-pag .msg-erro').textContent), null, { timeout: 8000 }).then(() => R.ok('CNPJ com dígito errado: recusado pela nuvem'), () => R.bug('CNPJ com dígito errado aceito'));
    const mask = await w.inputValue('[name=cpf_cnpj]');
    if (mask === '12.345.678/0001-99' && (await w.fill('[name=cpf_cnpj]', '11222333000181'), true)) R.ok('máscara de CNPJ: ' + mask); else R.bug('máscara de CNPJ: ' + mask);
    await w.fill('[name=nome]', '');
    await w.click('button:has-text("Gerar cobrança")');
    const e2 = await w.textContent('form.form-pag .msg-erro');
    if (/nome/.test(e2)) R.ok('sem nome do pagador: "' + e2 + '"'); else R.bug('sem nome: ' + e2);
    await w.fill('[name=nome]', 'Pagador Teste');
    await w.click('button:has-text("Gerar cobrança")');
    await w.waitForSelector('.cob-topo', { timeout: 10000 }).then(() => R.ok('Pix gerado'), async () => R.bug('Pix não gerado: ' + await w.textContent('form.form-pag .msg-erro').catch(() => '')));
    const codigo = await w.inputValue('textarea.codigo').catch(() => '');
    if (codigo.length > 20) R.ok('código Pix copia e cola presente'); else R.bug('código Pix vazio: "' + codigo + '"');
    await w.click('button:has-text("Copiar")');
    await w.waitForSelector('.toast:has-text("copiado")', { timeout: 4000 }).then(() => R.ok('copiar Pix'), () => R.bug('copiar Pix sem aviso'));
    await w.click('button:has-text("Verificar agora")');
    await w.waitForSelector('.toast:has-text("Ainda não caiu")', { timeout: 8000 }).then(() => R.ok('"Verificar agora" sem pagamento → "Ainda não caiu"'), () => R.bug('"Verificar agora" sem aviso'));
    // boleto
    await w.click('button:has-text("Gerar outra cobrança")');
    await w.click('.forma[data-forma=BOLETO]');
    await w.fill('[name=cpf_cnpj]', '52998224725');
    await w.click('button:has-text("Gerar cobrança")');
    await w.waitForSelector('.cob-topo:has-text("Boleto")', { timeout: 10000 }).then(() => R.ok('boleto gerado'), () => R.bug('boleto não gerado'));
    const linha = await w.inputValue('textarea.codigo').catch(() => '');
    R.info('linha digitável: ' + linha.slice(0, 60));
    if (await w.$('button:has-text("Abrir boleto")')) {
      await w.click('button:has-text("Abrir boleto")');
      await L.esperar(500);
      const ab = await A.app.evaluate(() => global.__abertos);
      if (ab.length === 1 && /^https:\/\//.test(ab[0])) R.ok('"Abrir boleto" abre ' + ab[0]); else R.bug('"Abrir boleto": ' + JSON.stringify(ab));
    } else R.info('boleto de teste sem boleto_url (sem botão "Abrir boleto")');
    // sair e voltar: cobrança atual aparece de novo
    await w.click('button:has-text("Sair da conta")');
    await L.esperarFase(A, 'inicial');
    await L.entrarUI(A, U, SENHA);
    await L.esperarFase(A, 'pagamento');
    await w.waitForSelector('.cob-topo, form.form-pag', { timeout: 10000 });
    if (await w.$('.cob-topo:has-text("Boleto")')) R.ok('reabrir a conta: mostra a cobrança atual (boleto)'); else R.info('reabrir a conta: não mostra a cobrança atual');
    // nuvem cai durante a espera; o pagamento cai "por fora" (simular pela API) enquanto o app não alcança a nuvem
    await L.pararNuvem(amb);
    await L.esperar(6000);
    await L.iniciarNuvem(amb);
    const r = await L.entrarApi(amb, U, SENHA, 'api');
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, r.token);
    const t0 = Date.now();
    await L.esperarFase(A, 'perfis', 30000).then(() => R.ok(`nuvem voltou + pagamento → libera sozinho em ${Date.now() - t0} ms`), async () => R.bug('nuvem voltou + pagamento: fase ' + await L.fase(A)));
    const toasts = await w.$$eval('.toast', (l) => l.map((t) => t.textContent));
    R.info('avisos: ' + toasts.join(' | '));
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'falha-' + pc.nome);
  } finally {
    const erros = amb.apps.flatMap((p) => p.erros);
    console.log('\nERROS DE CONSOLE/MAIN:\n' + (erros.join('\n') || '(nenhum)'));
    console.log('NUVEM:', amb.log.join('\n') || '(nada)');
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
