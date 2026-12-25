'use strict';
// QA14 — Configurações aberta quando a conta muda em outro lugar (chega pela sincronização):
//  1) Assinatura: o administrador deu +1 mês (ou o pagamento caiu) → "Pago até", contador e histórico se atualizam
//     (antes ficava o vencimento antigo até sair e voltar, enquanto a barra e o aviso já mostravam o novo).
//  2) Conta: nome da conta mudado em outro computador → cabeçalho do menu e o campo "Nome da conta" (se a pessoa não
//     estava editando) mostram o nome novo; "Salvar nome" sem mexer não desfaz a mudança do outro computador.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa14-config.js
const L = require('./qa2-lib');

const R = L.relatorio();
const U = 'qa14c' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123';
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const amb = L.criarAmbiente('qa14-config');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  let P;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Config QA14', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API' });
    const t = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, t);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, t);
    P = await L.abrir(amb, 'P', { largura: 1366, altura: 768 });
    const w = P.w;
    await L.entrarUI(P, U, SENHA);
    await L.escolherPerfil(P, 'Ana');
    const sincronizar = async () => { await w.evaluate(() => window.cc.sync.agora()); await L.esperar(800); };

    // ---------- 1) Assinatura ----------
    await w.click('.aba-config');
    await w.click('.config-item[data-secao=assinatura]');
    await w.waitForSelector('.assin-grade');
    const ler = () => w.evaluate(() => ({
      pagoAte: document.querySelector('.assin-grade .info:nth-child(2) strong').textContent,
      contador: document.querySelector('.contagem-txt strong').textContent,
      hist: document.querySelectorAll('.hist-linha').length,
      conta: window.UI.app.estado.login.conta.pago_ate,
    }));
    const antes = await ler();
    const r = await L.admin(amb, 'mais_um_mes', U);
    R.info('admin +1 mês: ' + r.status + ' pago_ate ' + r.corpo.pago_ate);
    await sincronizar();
    const depois = await ler();
    const esperado = r.corpo.pago_ate.split('-').reverse().join('/');
    R.info('antes ' + JSON.stringify(antes) + ' · depois ' + JSON.stringify(depois));
    R[depois.pagoAte === esperado ? 'ok' : 'bug'](`Assinatura aberta: +1 mês do administrador → "Pago até" ${depois.pagoAte} (esperado ${esperado}; a conta no app já diz ${depois.conta})`);
    // Pagamento caiu (simulado pela nuvem) → histórico com o pagamento novo.
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, t);
    await sincronizar();
    const pag = await ler();
    R[pag.hist === antes.hist + 1 ? 'ok' : 'bug'](`Assinatura aberta: pagamento novo aparece no histórico (${antes.hist} → ${pag.hist})`);

    // ---------- 2) Conta: nome mudado em outro computador ----------
    await w.click('.config-item[data-secao=conta]');
    await w.waitForSelector('form.form-config [name=nome]');
    const ren = await L.api(amb, 'PUT', '/v1/conta', { nome: 'Nome Novo QA14' }, t);
    R.info('renomear pela API: ' + ren.status);
    await sincronizar();
    const c2 = await w.evaluate(() => ({
      cab: document.querySelector('.config-menu-perfil strong').textContent,
      campo: document.querySelector('form.form-config [name=nome]').value,
      barra: document.querySelector('.barra-perfil-conta').textContent,
    }));
    R[c2.cab === 'Nome Novo QA14' ? 'ok' : 'bug']('cabeçalho de Configurações depois do nome mudado em outro PC: ' + JSON.stringify(c2));
    R[c2.campo === 'Nome Novo QA14' ? 'ok' : 'bug']('campo "Nome da conta" (sem edição) depois do nome mudado em outro PC: "' + c2.campo + '"');
    await w.click('button:has-text("Salvar nome")');
    await L.esperar(1200);
    const eu = await L.api(amb, 'GET', '/v1/eu', null, t);
    R[eu.corpo.conta.nome === 'Nome Novo QA14' ? 'ok' : 'bug']('"Salvar nome" sem mexer não desfaz o nome do outro PC (nuvem: "' + eu.corpo.conta.nome + '")');
    // Campo que a pessoa está editando não é trocado por baixo dela.
    await w.fill('form.form-config [name=nome]', 'Digitando aqui');
    await L.api(amb, 'PUT', '/v1/conta', { nome: 'Outro Nome QA14' }, t);
    await sincronizar();
    const c3 = await w.evaluate(() => document.querySelector('form.form-config [name=nome]').value);
    R[c3 === 'Digitando aqui' ? 'ok' : 'bug']('campo em edição não é trocado pela sincronização: "' + c3 + '"');
    await L.foto(amb, P, 'config-conta');
  } catch (e) {
    R.bug('ERRO NO SCRIPT: ' + (e.stack || e).toString().slice(0, 800));
    if (P) await L.foto(amb, P, 'erro-script');
  } finally {
    if (P) P.erros.forEach((e) => R.bug('console/erro: ' + e));
    amb.log.forEach((e) => R.bug(e));
    await L.encerrarTudo(amb);
    const b = R.linhas.filter((l) => l.startsWith('BUG')).length;
    console.log(`\n== ${R.linhas.length - b} ok/info, ${b} bug(s) ==`);
    process.exit(0);
  }
})();
