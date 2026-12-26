'use strict';
// Textos longos (conta 80, perfil 40) e faixa de "vence em N dias" em 1366x768 e 1024x768: screenshots +
// detecção de texto transbordando.
const L = require('./qa-fluxo-lib');

const USU = process.env.QA_USU;
const SENHA = process.env.QA_SENHA || 'senha123';
const NOME80 = 'Lavanderia e Costura Industrial Boa Esperança do Vale do Rio Grande Ltda ME 1234'.slice(0, 80);
const NOME40 = 'Maria Aparecida dos Santos Oliveira Lima'.slice(0, 40);
const OUTRO = '55555555-5555-4555-8555-555555555555';
const hojeBr = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

(async () => {
  const s = await L.api('POST', '/v1/entrar', { usuario: USU, senha: SENHA, device_id: OUTRO, device_nome: 'visual' });
  const tok = s.corpo.access_token;
  const nomeAntigo = s.corpo.conta.nome === NOME80 ? 'Lavanderia Boa Esperança QA' : s.corpo.conta.nome;
  const pagoAntigo = s.corpo.conta.pago_ate;
  const kat = s.corpo.perfis.find((p) => p.nome === 'Kátia' || p.nome === NOME40);
  await L.api('PUT', '/v1/conta', { nome: NOME80 }, tok);
  await L.api('PUT', '/v1/perfis/' + kat.id, { nome: NOME40 }, tok);
  await L.admin('definir_vencimento', USU, { pago_ate: hojeBr() });
  const { app, w } = await L.abrir('jornada-' + USU);
  const relatorio = {};
  try {
    for (const [lar, alt] of [[1366, 768], [1024, 768]]) {
      await L.tamanho(app, lar, alt);
      const tag = lar;
      if (await L.fase(w) !== 'inicial') { await w.click('.barra-perfil'); await w.click('.menu-item:has-text("Sair da conta")'); await L.esperarFase(w, 'inicial'); }
      await w.waitForSelector(`.perfil-circulo[data-usuario="${USU}"]`);
      await w.click(`.perfil-circulo[data-usuario="${USU}"]`);
      await w.waitForSelector('.modal-login');
      await w.waitForTimeout(300);
      await L.foto(w, `x${tag}-senha-conta80`);
      relatorio[`${tag} senha`] = await L.problemasLayout(w);
      await w.fill('.modal-login [name=senha]', SENHA); await w.keyboard.press('Enter');
      await L.esperarFase(w, 'perfis');
      await w.waitForSelector('.perfil-circulo');
      await L.foto(w, `x${tag}-perfis-40`);
      relatorio[`${tag} perfis`] = await L.problemasLayout(w);
      await w.click(`.perfil-circulo:has-text("${NOME40.slice(0, 15)}")`);
      await L.esperarFase(w, 'app');
      await w.waitForTimeout(800);
      await L.foto(w, `x${tag}-home-40-faixa`);
      relatorio[`${tag} home`] = await L.problemasLayout(w);
      await w.click('.barra-perfil'); await w.waitForTimeout(200);
      await L.foto(w, `x${tag}-menu-perfil`);
      relatorio[`${tag} menu`] = await L.problemasLayout(w);
      await w.keyboard.press('Escape');
      await w.click('.faixa'); // aviso pequeno (últimos 2 dias): clicar abre o pagamento
      await L.esperarFase(w, 'pagamento');
      await w.waitForSelector('.pag-status');
      await L.foto(w, `x${tag}-pagamento-antecipado`);
      relatorio[`${tag} pagamento`] = await L.problemasLayout(w);
      await w.click('button:has-text("Voltar ao sistema")');
      await L.esperarFase(w, 'app');
      await w.click('.aba-config'); await w.click('.config-item[data-secao=assinatura]');
      await w.waitForSelector('.contagem-num');
      relatorio[`${tag} contador vence hoje`] = (await w.textContent('.contagem')).replace(/\s+/g, ' ');
      await L.foto(w, `x${tag}-assinatura-hoje`);
    }
    console.log(JSON.stringify(relatorio, null, 1));
    console.log('ERROS DE CONSOLE:', w.erros);
  } catch (e) {
    await L.foto(w, 'x99-falha').catch(() => {});
    console.error('FALHOU:', e);
    process.exitCode = 1;
  } finally {
    await app.close();
    await L.api('PUT', '/v1/conta', { nome: nomeAntigo }, tok);
    await L.api('PUT', '/v1/perfis/' + kat.id, { nome: 'Kátia' }, tok);
    await L.admin('definir_vencimento', USU, { pago_ate: pagoAntigo });
    const ap = (await L.api('GET', '/v1/aparelhos', null, tok)).corpo;
    await L.api('DELETE', '/v1/aparelhos/' + ap.find((a) => a.este).id, null, tok);
  }
})();
