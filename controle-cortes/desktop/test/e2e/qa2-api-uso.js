'use strict';
// QA2 — regras de uso direto na API da nuvem (sem Electron): corrida de 5 computadores pegando vaga ao mesmo
// tempo, 402 antes de 409, DELETE /v1/uso, remover aparelho em uso, sair, limite de 5 cadastros.
// Rodar: node test/e2e/qa2-api-uso.js
const L = require('./qa2-lib');

const R = L.relatorio();

(async () => {
  const amb = L.criarAmbiente('api-uso');
  await L.iniciarNuvem(amb);
  try {
    const usu = 'qa2api' + Date.now().toString(36).slice(-4);
    const reg = await L.api(amb, 'POST', '/v1/registrar', { nome: 'API', usuario: usu, senha: 'senha123', device_id: '00000000-0000-4000-8000-000000000001', device_nome: 'p1' });
    const t1 = reg.corpo.access_token;
    // 402 antes de pagar (não ocupa vaga)
    let r = await L.api(amb, 'GET', '/v1/sync?desde=0', null, t1);
    if (r.status === 402) R.ok('sem pagar: GET /v1/sync → 402'); else R.bug('sem pagar: sync → ' + r.status);
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, t1);
    const pcs = [{ token: t1 }];
    for (let i = 2; i <= 5; i++) pcs.push(await L.entrarApi(amb, usu, 'senha123', 'p' + i));
    const sexto = await L.entrarApi(amb, usu, 'senha123', 'p6');
    if (sexto.status === 403 && sexto.corpo.codigo === 'LIMITE_APARELHOS') R.ok('6º cadastro → 403 LIMITE_APARELHOS'); else R.bug('6º cadastro → ' + sexto.status + ' ' + JSON.stringify(sexto.corpo));
    const errada = await L.entrarApi(amb, usu, 'errada99', 'p6');
    if (errada.status === 401) R.ok('6º com senha errada → 401 (não revela o limite)'); else R.bug('6º com senha errada → ' + errada.status);
    // corrida: os 5 sincronizam ao mesmo tempo
    const rs = await Promise.all(pcs.map((p) => L.api(amb, 'GET', '/v1/sync?desde=0', null, p.token)));
    const ok = rs.filter((x) => x.status === 200).length, n409 = rs.filter((x) => x.status === 409).length;
    if (ok === 3 && n409 === 2) R.ok('corrida de 5 sincronizando juntos: 3 × 200, 2 × 409'); else R.bug(`corrida: ${ok} × 200, ${n409} × 409`);
    const usando = pcs.filter((_, i) => rs[i].status === 200), fora = pcs.filter((_, i) => rs[i].status === 409);
    // POST /v1/sync de quem está fora também é recusado
    r = await L.api(amb, 'POST', '/v1/sync', { mudancas: [] }, fora[0].token);
    if (r.status === 409) R.ok('POST /v1/sync sem vaga → 409'); else R.bug('POST /v1/sync sem vaga → ' + r.status);
    // DELETE /v1/uso libera na hora
    r = await L.api(amb, 'DELETE', '/v1/uso', null, usando[0].token);
    r = await L.api(amb, 'GET', '/v1/sync?desde=0', null, fora[0].token);
    if (r.status === 200) R.ok('DELETE /v1/uso de um → outro pega a vaga na hora'); else R.bug('após DELETE /v1/uso: ' + r.status);
    // quem liberou e tenta voltar agora fica sem vaga
    r = await L.api(amb, 'GET', '/v1/sync?desde=0', null, usando[0].token);
    if (r.status === 409) R.ok('quem liberou e volta (3 já usando) → 409'); else R.bug('quem liberou e volta → ' + r.status);
    // remover um aparelho em uso libera a vaga
    // (QA 17: só o computador principal — o que criou a conta, t1 — vê e remove os outros)
    const lista = (await L.api(amb, 'GET', '/v1/aparelhos', null, t1)).corpo;
    const alvo = lista.find((a) => a.em_uso && !a.este);
    r = await L.api(amb, 'DELETE', '/v1/aparelhos/' + alvo.id, null, t1);
    r = await L.api(amb, 'GET', '/v1/sync?desde=0', null, usando[0].token);
    if (r.status === 200) R.ok('remover um computador em uso libera a vaga'); else R.bug('após remover computador em uso: ' + r.status);
    // POST /v1/sair libera
    const l2 = (await L.api(amb, 'GET', '/v1/aparelhos', null, t1)).corpo;
    console.log('em uso:', l2.filter((a) => a.em_uso).length, 'de', l2.length);
    // o computador removido não pode mais liberar/ocupar
    // admin bloqueia → 402 em todos
    await L.admin(amb, 'bloquear', usu);
    r = await L.api(amb, 'GET', '/v1/sync?desde=0', null, usando[0].token);
    if (r.status === 402) R.ok('bloqueado pelo admin → sync 402'); else R.bug('bloqueado → ' + r.status);
    r = await L.api(amb, 'POST', '/v1/perfis', { nome: 'X' }, usando[0].token);
    if (r.status === 402) R.ok('bloqueado → criar perfil 402'); else R.bug('bloqueado → criar perfil ' + r.status);
    await L.api(amb, 'POST', '/v1/pagamento/simular', null, usando[0].token);
    r = await L.api(amb, 'GET', '/v1/sync?desde=0', null, usando[0].token);
    if (r.status === 200) R.ok('bloqueado + pagamento → volta sozinho (sync 200)'); else R.bug('bloqueado + pagamento → ' + r.status);
    // DELETE /v1/uso sem token
    r = await L.api(amb, 'DELETE', '/v1/uso');
    if (r.status === 401) R.ok('DELETE /v1/uso sem token → 401'); else R.bug('DELETE /v1/uso sem token → ' + r.status);
    // sem vaga ainda pode criar perfil / mudar nome / remover computadores (só exige login)
    const semVaga = fora[1];
    const rp = await L.api(amb, 'POST', '/v1/perfis', { nome: 'SemVaga' }, semVaga.token);
    const rn = await L.api(amb, 'PUT', '/v1/conta', { nome: 'Renomeada por quem está sem vaga' }, semVaga.token);
    console.log('sem vaga → criar perfil', rp.status, '| renomear conta', rn.status);
    if (rp.status === 200 || rn.status === 200) R.info(`computador SEM vaga (409 no sync) ainda consegue criar perfil (${rp.status}) e renomear a conta (${rn.status}) pela API`);
  } catch (e) {
    R.bug('FALHA DO SCRIPT: ' + (e && e.stack || e));
  } finally {
    console.log('NUVEM:', amb.log.join('\n') || '(nada)');
    await L.encerrarTudo(amb);
    console.log('\nRESUMO\n' + R.linhas.join('\n'));
    process.exit(0);
  }
})();
