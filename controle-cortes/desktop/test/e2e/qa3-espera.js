'use strict';
// QA3 — tela de espera "3 computadores já estão usando a conta" (app REAL + 3 computadores só pela API ocupando as vagas):
// lista "Usando agora", "Tentar agora" sem vaga / com vaga, assinatura vence durante a espera (vai ao pagamento e volta),
// senha trocada em outro computador (volta ao início), este computador removido (volta ao início), "Sair da conta"
// na espera + abrir OUTRA conta (nada vaza), e o super admin nunca fica na espera.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e/qa3-espera.js
const L = require('./qa2-lib');

const R = L.relatorio();
const suf = Date.now().toString(36).slice(-5);
const U = 'qa3e' + suf, V = 'qa3v' + suf;
let SENHA = 'senha123';
const hojeBR = (desloc = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + desloc * 86400_000));
const DEV = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const amb = L.criarAmbiente('qa3-espera');
  console.log('dir:', amb.dir);
  await L.iniciarNuvem(amb);
  const api = {}; // p1..p3: computadores pela API (device_id fixo)
  async function entrarDev(n, usuario = U, senha = SENHA) {
    const r = await L.api(amb, 'POST', '/v1/entrar', { usuario, senha, device_id: DEV(n), device_nome: 'API-p' + n });
    if (r.status !== 200) throw new Error('entrar p' + n + ': ' + JSON.stringify(r));
    api['p' + n] = r.corpo.access_token;
    return r.corpo.access_token;
  }
  const ocupar = () => Promise.all([1, 2, 3].map((n) => L.api(amb, 'GET', '/v1/sync?desde=0', null, api['p' + n])));
  let manter = null;
  try {
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Espera QA3', usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API-p1' });
    api.p1 = reg.corpo.access_token;
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, api.p1);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Ana' }, api.p1);
    await entrarDev(2); await entrarDev(3);
    let rs = await ocupar();
    if (rs.every((x) => x.status === 200)) R.ok('3 computadores (API) usando a conta'); else throw new Error('ocupar: ' + rs.map((x) => x.status));
    manter = setInterval(() => ocupar().catch(() => {}), 50_000);

    const W = await L.abrir(amb, 'W');
    const w = W.w;
    await L.entrarUI(W, U, SENHA);
    await L.esperarFase(W, 'limite', 20000).then(() => R.ok('4º computador → tela de espera'), async () => R.bug('4º computador não foi para a espera: ' + await L.fase(W)));
    await w.waitForSelector('.limite-uso-lista li', { timeout: 8000 });
    await L.esperar(800);
    const nomes = await w.$$eval('.limite-uso-lista .limite-uso-nome', (l) => l.map((e) => e.textContent).sort().join(','));
    // QA 17: este computador não é o principal (p1 é) → a nuvem não mostra os outros; a tela explica.
    const vazio = await w.textContent('.limite-uso-lista');
    if (!nomes && /Só o computador principal da conta vê quais computadores estão usando agora/.test(vazio)) R.ok('espera: computador que não é o principal → "Só o computador principal da conta vê…"');
    else R.bug('lista "Usando agora": ' + (nomes || vazio));
    await L.foto(amb, W, 'espera');
    // Tentar agora sem vaga
    await w.click('button:has-text("Tentar agora")');
    await w.waitForSelector('.toast:has-text("Ainda não há vaga")', { timeout: 10000 }).then(() => R.ok('"Tentar agora" sem vaga → aviso'), () => R.bug('"Tentar agora" sem vaga: nenhum aviso'));
    const corteNaEspera = await w.evaluate(() => window.cc.cortes.pesquisar({}).then(() => 'PERMITIU', (e) => e.codigo));
    if (corteNaEspera === 'LIMITE_EM_USO') R.ok('na espera: cortes → LIMITE_EM_USO'); else R.bug('na espera: cortes.pesquisar → ' + corteNaEspera);

    // ---------- (a) assinatura vence durante a espera ----------
    await L.admin(amb, 'definir_vencimento', U, { pago_ate: hojeBR(-1) });
    let t0 = Date.now();
    await L.esperarFase(W, 'pagamento', 45000).then(() => R.ok(`venceu na espera → pagamento em ${Date.now() - t0} ms`), async () => R.bug('venceu na espera: não foi ao pagamento; fase ' + await L.fase(W)));
    const titPag = await w.textContent('.pag-h1').catch(() => '');
    const voltar = await w.$('button:has-text("Voltar ao sistema")');
    if (/venceu/i.test(titPag) && !voltar) R.ok('pagamento obrigatório: "' + titPag + '" sem "Voltar ao sistema"'); else R.bug(`pagamento na espera: título "${titPag}", voltar=${!!voltar}`);
    await L.admin(amb, 'mais_um_mes', U);
    await ocupar();
    t0 = Date.now();
    await L.esperarFase(W, 'limite', 45000).then(() => R.ok(`pagou (3 ainda usando) → volta à espera em ${Date.now() - t0} ms`), async () => R.bug('pagou com 3 usando: fase ' + await L.fase(W)));
    // nunca deve ter passado pela escolha de perfil / app com cortes liberados
    const libera = await w.evaluate(() => window.cc.cortes.pesquisar({}).then(() => 'PERMITIU', (e) => e.codigo));
    if (libera !== 'LIMITE_EM_USO') R.bug('depois de pagar com 3 usando: cortes → ' + libera);

    // ---------- (b) senha trocada em outro computador ----------
    const rSenha = await L.api(amb, 'POST', '/v1/conta/senha', { atual: SENHA, nova: 'novaSenha9' }, api.p1);
    if (rSenha.status !== 200) throw new Error('trocar senha: ' + JSON.stringify(rSenha));
    SENHA = 'novaSenha9';
    t0 = Date.now();
    await L.esperarFase(W, 'inicial', 45000).then(() => R.ok(`senha trocada em outro PC → espera volta ao início em ${Date.now() - t0} ms`), async () => R.bug('senha trocada: W ficou em ' + await L.fase(W)));
    await L.esperar(400);
    const toastS = await w.$$eval('.toast', (l) => l.map((t) => t.textContent).join(' | '));
    R.info('aviso: ' + toastS);
    await entrarDev(2); await entrarDev(3);
    api.p1 = (await L.api(amb, 'POST', '/v1/entrar', { usuario: U, senha: SENHA, device_id: DEV(1), device_nome: 'API-p1' })).corpo.access_token;
    rs = await ocupar();
    if (!rs.every((x) => x.status === 200)) throw new Error('reocupar: ' + rs.map((x) => x.status));
    // senha antiga não abre mais
    await L.entrarUI(W, U, 'senha123');
    await w.waitForSelector('.modal-login .msg-erro:not([hidden])', { timeout: 8000 });
    await w.fill('.modal-login [name=senha]', SENHA);
    await w.keyboard.press('Enter');
    await L.esperarFase(W, 'limite', 20000).then(() => R.ok('nova senha → espera de novo'), async () => R.bug('nova senha: fase ' + await L.fase(W)));

    // ---------- (c) este computador removido por outro ----------
    const lista = (await L.api(amb, 'GET', '/v1/aparelhos', null, api.p1)).corpo;
    const alvoW = lista.find((a) => !/^API-p/.test(a.nome));
    await L.api(amb, 'DELETE', '/v1/aparelhos/' + alvoW.id, null, api.p1);
    t0 = Date.now();
    await L.esperarFase(W, 'inicial', 45000).then(() => R.ok(`removido na espera → início em ${Date.now() - t0} ms`), async () => R.bug('removido na espera: fase ' + await L.fase(W)));
    const circulos = await w.$$eval('.perfil-circulo[data-usuario]', (l) => l.map((b) => b.dataset.usuario));
    R.info('contas salvas depois de removido: ' + circulos.join(','));
    await L.entrarUI(W, U, SENHA);
    await L.esperarFase(W, 'limite', 20000).then(() => R.ok('removido → entra de novo com a senha → espera'), async () => R.bug('removido → entrar de novo: fase ' + await L.fase(W)));

    // ---------- (d) "Sair da conta" na espera e abrir outra conta ----------
    const regV = await L.api(amb, 'POST', '/v1/registrar', { nome: 'Outra QA3', usuario: V, senha: 'senhaV12', device_id: DEV(9), device_nome: 'API-v' });
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, regV.corpo.access_token);
    await L.api(amb, 'POST', '/v1/perfis', { nome: 'Vera' }, regV.corpo.access_token);
    await w.click('.tela-limite-uso button:has-text("Sair da conta")');
    await L.esperarFase(W, 'inicial');
    R.ok('"Sair da conta" na espera → início');
    await L.entrarUI(W, V, 'senhaV12');
    await L.esperarFase(W, 'perfis', 15000);
    await w.click('.perfil-circulo:has-text("Vera")');
    await L.esperarFase(W, 'app');
    await w.evaluate(() => window.cc.cortes.criar({ cliente: 'Cli V', referencia: 'V1', total_pecas: 1, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) }));
    await w.evaluate(() => window.cc.sync.agora());
    await L.esperar(1500);
    const fV = await L.fase(W);
    if (fV === 'app') R.ok('outra conta depois da espera: entra e lança normalmente'); else R.bug('outra conta depois da espera: fase ' + fV);
    // U: o computador W não ocupa vaga depois de sair
    const ap = (await L.api(amb, 'GET', '/v1/aparelhos', null, api.p1)).corpo;
    const wU = ap.find((a) => !/^API-p/.test(a.nome));
    if (wU && wU.em_uso) R.bug('W saiu da conta U mas continua "em uso" em U'); else R.ok('W não ocupa vaga em U depois de sair');
    await w.click('.barra-perfil'); await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(W, 'inicial');

    // ---------- (e) liberou vaga: "Tentar agora" ----------
    await L.entrarUI(W, U, SENHA);
    await L.esperarFase(W, 'limite', 20000);
    await L.api(amb, 'DELETE', '/v1/uso', null, api.p3);
    clearInterval(manter);
    manter = setInterval(() => Promise.all([1, 2].map((n) => L.api(amb, 'GET', '/v1/sync?desde=0', null, api['p' + n]))).catch(() => {}), 50_000);
    await w.click('button:has-text("Tentar agora")');
    await L.esperarFase(W, 'perfis', 10000).then(() => R.ok('vaga liberada + "Tentar agora" → escolher perfil'), async () => R.bug('"Tentar agora" com vaga: fase ' + await L.fase(W)));
    await w.click('.perfil-circulo:has-text("Ana")');
    await L.esperarFase(W, 'app');
    const ok = await w.evaluate(() => window.cc.cortes.criar({ cliente: 'Cli U', referencia: 'U1', total_pecas: 1, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) }).then(() => 'ok', (e) => e.codigo));
    if (ok === 'ok') R.ok('depois da espera: lança corte'); else R.bug('depois da espera: criar corte → ' + ok);
    // p3 tenta voltar: agora ele é o 4º
    const r3 = await L.api(amb, 'GET', '/v1/sync?desde=0', null, api.p3);
    if (r3.status === 409) R.ok('o que saiu e tenta voltar fica sem vaga (409)'); else R.bug('p3 voltando: ' + r3.status);
    await w.click('.barra-perfil'); await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(W, 'inicial');

    // ---------- (f) super admin nunca fica na espera ----------
    const adm = [];
    for (let i = 0; i < 3; i++) { const r = await L.entrarApi(amb, 'mickael2254', 'mickael2254', 'adm-api' + i); adm.push(r.token); }
    const ra = await Promise.all(adm.map((t) => L.api(amb, 'GET', '/v1/sync?desde=0', null, t)));
    R.info('admin API sync: ' + ra.map((x) => x.status).join(','));
    await L.entrarUI(W, 'mickael2254', 'mickael2254');
    await L.esperarFase(W, 'perfis', 15000).catch(() => {});
    if ((await L.fase(W)) === 'perfis') await L.escolherPerfil(W, 'Admin');
    await w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperar(2000);
    const fA = await L.fase(W);
    const cA = await w.evaluate(() => window.cc.cortes.criar({ cliente: 'Adm', referencia: 'A1', total_pecas: 1, valor_peca_centavos: 100, data_entrada: new Date().toISOString().slice(0, 10) }).then(() => 'ok', (e) => e.codigo));
    if (fA === 'app' && cA === 'ok') R.ok('super admin (4º computador) usa normalmente'); else R.bug(`super admin 4º computador: fase ${fA}, criar → ${cA}`);
    await L.foto(amb, W, 'admin');
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
    for (const pc of amb.apps) await L.foto(amb, pc, 'falha-' + pc.nome);
  } finally {
    clearInterval(manter);
    const erros = amb.apps.flatMap((p) => p.erros);
    console.log('\nERROS DE CONSOLE/MAIN:\n' + (erros.join('\n') || '(nenhum)'));
    console.log('NUVEM:', amb.log.join('\n') || '(nada)');
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
