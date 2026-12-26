'use strict';
// Mudanças feitas em OUTRO computador com o app aberto: renomear/excluir o perfil em uso, trocar a senha
// da conta (revoga as outras sessões) e desconectar este computador. O que a tela mostra?
const L = require('./qa-fluxo-lib');
const assert = require('node:assert');

const USU = process.env.QA_USU;
const SENHA = process.env.QA_SENHA || 'senha123';
const ok = (t) => console.log('OK  ' + t);
const OUTRO = '44444444-4444-4444-8444-444444444444';

async function outroPc(senha = SENHA) {
  const r = await L.api('POST', '/v1/entrar', { usuario: USU, senha, device_id: OUTRO, device_nome: 'outro-pc' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
  return r.corpo.access_token;
}

(async () => {
  const { app, w } = await L.abrir('jornada-' + USU);
  try {
    const entrar = async (senha = SENHA) => {
      await w.click(`.perfil-circulo[data-usuario="${USU}"]`);
      await w.fill('.modal-login [name=senha]', senha); await w.keyboard.press('Enter');
      await L.esperarFase(w, 'perfis');
    };
    await entrar();
    await w.click('.perfil-circulo:has-text("Mikael")'); await L.esperarFase(w, 'app');
    let tok = await outroPc();
    const perfis = (await L.api('GET', '/v1/perfis', null, tok)).corpo;
    const mik = perfis.find((p) => p.nome === 'Mikael');

    // renomear o perfil em uso em outro PC → barra atualiza
    let t0 = Date.now();
    await L.api('PUT', '/v1/perfis/' + mik.id, { nome: 'Mikael Renomeado' }, tok);
    await w.waitForSelector('.barra-perfil-nome:has-text("Mikael Renomeado")', { timeout: 40000 });
    ok(`perfil em uso renomeado em outro PC → barra atualizou em ${Date.now() - t0} ms`);
    await L.api('PUT', '/v1/perfis/' + mik.id, { nome: 'Mikael' }, tok);

    // excluir o perfil em uso → volta para a escolha de perfil
    t0 = Date.now();
    await L.api('DELETE', '/v1/perfis/' + mik.id, null, tok);
    await L.esperarFase(w, 'perfis', 40000);
    ok(`perfil em uso excluído em outro PC → escolha de perfil em ${Date.now() - t0} ms`);
    await L.api('POST', '/v1/perfis', { nome: 'Mikael' }, tok);
    await w.waitForTimeout(500);
    await w.click('.perfil-circulo >> nth=0'); await L.esperarFase(w, 'app');

    // trocar a senha em outro PC → as outras sessões caem
    await L.api('POST', '/v1/conta/senha', { atual: SENHA, nova: 'trocada99' }, tok);
    t0 = Date.now();
    let fim = null;
    for (let i = 0; i < 45 && !fim; i++) {
      await w.waitForTimeout(1000);
      const f = await L.fase(w);
      if (f !== 'app') fim = f;
    }
    const badge = await w.textContent('.sync').catch(() => '-');
    console.log(`   senha trocada em outro PC → depois de ${Date.now() - t0} ms: fase=${fim || 'app'}, selo="${badge}"`);
    await L.foto(w, 's01-senha-trocada-fora');
    const r = await w.evaluate(() => window.cc.sync.agora().then((s) => JSON.stringify(s), (e) => 'ERRO ' + e.codigo));
    console.log('   cc.sync.agora() →', r);
    // ainda consegue lançar? (fica só local, nunca sobe)
    const criar = await w.evaluate(() => window.cc.cortes.criar({ cliente: 'Depois da senha', referencia: 'S1', total_pecas: 1, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) }).then(() => 'criou', (e) => e.codigo));
    console.log('   criar corte depois →', criar);
    await w.waitForTimeout(2000);
    console.log('   selo depois de criar:', await w.textContent('.sync').catch(() => '-'), '| fase', await L.fase(w));
    await L.foto(w, 's02-depois-de-criar');
    // volta a senha
    tok = await outroPc('trocada99');
    await L.api('POST', '/v1/conta/senha', { atual: 'trocada99', nova: SENHA }, tok);
    console.log('ERROS DE CONSOLE:', w.erros);
  } catch (e) {
    await L.foto(w, 's99-falha').catch(() => {});
    console.error('FALHOU:', e);
    console.log('ERROS DE CONSOLE:', w.erros);
    process.exitCode = 1;
  } finally {
    try {
      const t = await outroPc();
      const ap = (await L.api('GET', '/v1/aparelhos', null, t)).corpo;
      await L.api('DELETE', '/v1/aparelhos/' + ap.find((a) => a.este).id, null, t);
    } catch (e) { console.log('limpeza:', e.message); }
    await app.close();
  }
})();
