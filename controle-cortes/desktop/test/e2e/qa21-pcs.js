'use strict';
// QA21 — vários computadores no app REAL (nuvem real no script): o 2º computador pede autorização (Permitir no
// e-mail), sincroniza, edições em conflito, a aba Clientes do administrador (ícones do teste, computadores do cliente,
// todas as ações pedindo a senha), o principal bloqueia e desbloqueia, troca de principal, esqueci a senha (os outros
// computadores caem), "Sair da conta" e "Manter conectado" depois de fechar e abrir o programa.
// Rodar: cd desktop && xvfb-run -a -s "-screen 0 1920x1200x24" node test/e2e/qa21-pcs.js
const L = require('./qa2-lib');
const Q = require('./qa21-lib');

const R = L.relatorio();
const conferir = (cond, ok, bug) => (cond ? R.ok(ok) : R.bug(bug));
const U = 'qa21p' + Date.now().toString(36).slice(-5);
const SENHA = 'senha123', NOVA = 'novaSenha9', ADM = 'mickael2254';
const texto = (w, sel) => w.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ').trim()).catch(() => '');
const esperarTexto = (w, sel, re, ms = 15000) => w.waitForFunction(([s, r]) => { const e = document.querySelector(s); return !!(e && new RegExp(r).test(e.textContent)); }, [sel, re.source], { timeout: ms, polling: 200 }).then(() => true, () => false);

(async () => {
  const amb = L.criarAmbiente('qa21-pcs');
  console.log('dir:', amb.dir);
  await Q.nuvemLocal(amb);
  try {
    // ---------- A cria a conta, paga, lança ----------
    const A = await L.abrir(amb, 'A');
    await L.vigiarToasts(A);
    await L.registrarUI(A, 'Distribuidora Duas Lojas', U, SENHA);
    await L.esperarFase(A, 'pagamento', 20000);
    await A.w.click('button:has-text("Simular pagamento (teste)")');
    await L.esperarFase(A, 'perfis', 20000);
    await L.escolherPerfil(A, 'Moacir');
    await Q.lancarUI(A.w, { cliente: 'Cliente Um', referencia: 'P-1', itens: 10, valor: '5,00' });
    await A.w.waitForSelector('.mov-linha:has-text("P-1")');

    // ---------- B: computador novo → "Autorize este computador" ----------
    const B = await L.abrir(amb, 'B');
    await L.vigiarToasts(B);
    await L.entrarUI(B, U, SENHA, { aprovar: false });
    await B.w.waitForSelector('.aguardando', { timeout: 15000 });
    const ag = await texto(B.w, '.aguardando-topo p');
    conferir(/Este computador precisa ser autorizado\. Enviamos um e-mail para d\*+@empresa\.teste\. Abra o e-mail e clique em Permitir\./.test(ag) || /Enviamos um e-mail para .+@empresa\.teste/.test(ag),
      'B: "Autorize este computador": ' + ag, 'B espera: ' + ag);
    const prazo = await texto(B.w, '.contagem-prazo');
    conferir(/^O pedido vale por mais 30 min \(até \d\d:\d\d\)$/.test(prazo), 'B: ' + prazo, 'B prazo: ' + prazo);
    // duplo clique em "Reenviar" (está esperando 30 s): nada acontece
    const reenv = await B.w.$eval('.aguardando-acoes button', (b) => [b.disabled, b.textContent.trim()]);
    conferir(reenv[0] && /Reenviar e-mail \(\d+ s\)/.test(reenv[1]), 'B: "Reenviar e-mail" parado com contagem', 'B reenviar: ' + JSON.stringify(reenv));
    const tPermitir = Date.now();
    await L.clicarLink(amb, await L.ultimoLink(amb, U), 'permitir');
    await L.esperarFase(B, 'perfis', 20000);
    R.ok(`B: abriu sozinho depois do "Permitir" (${Date.now() - tPermitir} ms)`);
    await L.escolherPerfil(B, 'Ana');
    // A em Configurações → Perfis deve ver "Ana" sem sair
    await L.irConfig(A, 'perfis');
    await A.w.evaluate(() => window.cc.sync.agora());
    const viuAna = await A.w.waitForSelector('.perfil-linha:has-text("Ana")', { timeout: 15000 }).then(() => true, () => false);
    conferir(viuAna, 'A: Configurações → Perfis mostrou "Ana" (criada no B) sozinha', 'A: perfil criado no B não apareceu');

    // ---------- Sincronização: B vê o produto do A; A lança e B atualiza sozinho ----------
    await B.w.evaluate(() => window.cc.sync.agora());
    await B.w.waitForSelector('.mov-linha:has-text("P-1")', { timeout: 15000 }).then(() => R.ok('B: produto do A apareceu na Home'), () => R.bug('B: produto do A não apareceu'));
    await A.w.click('.aba[data-aba=home]');
    await Q.lancarUI(A.w, { cliente: 'Cliente Dois', referencia: 'P-2', itens: 7, valor: '3,00', validade: Q.br(L.diaAntes(await A.w.evaluate(() => window.UI.hoje()), -2)) });
    await A.w.waitForSelector('.mov-linha:has-text("P-2")');
    await A.w.evaluate(() => window.cc.sync.agora());
    await B.w.evaluate(() => window.cc.sync.agora());
    const bViu = await B.w.waitForSelector('.mov-linha:has-text("P-2")', { timeout: 10000 }).then(() => true, () => false);
    conferir(bViu, 'B: Home redesenhou sozinha com o P-2 do A', 'B: Home não redesenhou com o P-2');
    const alertaB = await B.w.waitForSelector('.alerta-validade:not([hidden])', { timeout: 5000 }).then(() => texto(B.w, '.alerta-validade'), () => '');
    conferir(alertaB === '1 produto em vencimento', 'B: alerta de vencimento chegou com o P-2', 'B alerta: ' + alertaB);

    // ---------- Edições em conflito ----------
    const idP1 = await A.w.evaluate(async () => (await window.cc.cortes.pesquisar({ referencia: 'P-1' }))[0].id);
    // os dois abrem o detalhe; A muda o valor, B muda os itens (campos diferentes)
    await A.w.click('.mov-linha:has-text("P-1")');
    await B.w.click('.mov-linha:has-text("P-1")');
    await A.w.click('.modal button:has-text("Editar")');
    await B.w.click('.modal button:has-text("Editar")');
    await A.w.fill('.modal [name=valor_peca]', '6,00');
    await A.w.keyboard.press('Enter');
    await A.w.waitForSelector('.modal .info-destaque:has-text("R$ 60,00")', { timeout: 10000 });
    await A.w.evaluate(() => window.cc.sync.agora());
    await B.w.evaluate(() => window.cc.sync.agora());
    await B.w.fill('.modal [name=total_pecas]', '12');
    await B.w.keyboard.press('Enter');
    await B.w.waitForSelector('.modal .detalhe', { timeout: 10000 });
    const detB = await texto(B.w, '.modal-fundo.visivel .modal .info-destaque'); // (a janela de trás atrasa os timers: o detalhe velho some depois)
    await B.w.evaluate(() => window.cc.sync.agora());
    await A.w.evaluate(() => window.cc.sync.agora());
    const fA = await A.w.evaluate(async (id) => { const c = (await window.cc.cortes.pesquisar({ referencia: 'P-1' })).find((x) => x.id === id); return [c.total_pecas, c.valor_peca_centavos]; }, idP1);
    const fB = await B.w.evaluate(async (id) => { const c = (await window.cc.cortes.pesquisar({ referencia: 'P-1' })).find((x) => x.id === id); return [c.total_pecas, c.valor_peca_centavos]; }, idP1);
    R.info(`conflito em campos diferentes: detalhe do B "${detB}", final A=${JSON.stringify(fA)} B=${JSON.stringify(fB)}`);
    conferir(JSON.stringify(fA) === JSON.stringify(fB), 'conflito: os dois computadores terminam iguais', `conflito: A=${JSON.stringify(fA)} B=${JSON.stringify(fB)}`);
    conferir(fA[0] === 12 && fA[1] === 600, 'conflito: as duas mudanças ficaram (12 itens × R$ 6,00)', 'conflito: uma mudança se perdeu: ' + JSON.stringify(fA));
    // o detalhe do A (aberto) ainda mostra o velho? fecha e reabre
    await A.w.keyboard.press('Escape');
    await B.w.keyboard.press('Escape');
    await L.esperar(400);
    // baixa no B enquanto o A está com o detalhe aberto
    await A.w.click('.mov-linha:has-text("P-2")');
    await B.w.evaluate(async () => { const c = (await window.cc.cortes.pesquisar({ referencia: 'P-2' }))[0]; await window.cc.cortes.darBaixa(c.id); await window.cc.sync.agora(); });
    await A.w.evaluate(() => window.cc.sync.agora());
    await A.w.click('.modal button:has-text("Dar baixa")');
    await L.esperar(1500);
    const eBaixa = await L.erroNaTela(A, '.modal');
    const tA = await L.lerToasts(A);
    R.info(`A deu baixa num produto que o B já baixou: erro "${eBaixa}" avisos ${JSON.stringify(tA.slice(-2))}`);
    conferir(/já saiu|já foi dada|já deu baixa/i.test(eBaixa + tA.join(' ')) || tA.some((t) => /Baixa registrada/.test(t)), 'baixa repetida: mensagem clara', 'baixa repetida sem mensagem: ' + eBaixa);
    await A.w.keyboard.press('Escape');
    await L.esperar(400);
    const alertaA = await A.w.evaluate(() => { const b = document.querySelector('.alerta-validade'); return b && !b.hidden ? b.textContent : ''; });
    conferir(!alertaA, 'A: alerta de vencimento sumiu (P-2 saiu no B)', 'A: alerta ficou: ' + alertaA);

    // ---------- Admin: aba Clientes ----------
    const M = await L.abrir(amb, 'admin', { largura: 1366, altura: 768 });
    await L.vigiarToasts(M);
    await L.entrarUI(M, ADM, ADM);
    await L.escolherPerfil(M, 'Administrador');
    await M.w.click('.aba[data-aba=clientes]');
    const linha = `.tabela-linha:has-text("@${U}")`;
    await M.w.waitForSelector(linha, { timeout: 15000 });
    const uso = await texto(M.w, `${linha} .cel-2l[title^="Último acesso"]`);
    conferir(/2 produtos/.test(uso) && /2 de 5 PCs · 2 usando/.test(uso), 'admin: linha "2 produtos · 2 de 5 PCs · 2 usando"', 'admin uso: ' + uso);
    const sitAdm = await texto(M.w, `${linha} .selo`);
    conferir(sitAdm === 'Ativa', 'admin: situação "Ativa"', 'admin situação: ' + sitAdm);
    const statsAdm = await M.w.$$eval('.stats-claros .stat-claro', (l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
    R.info('admin stats: ' + statsAdm.join(' | '));
    // computadores do cliente (só ver)
    await M.w.click(`${linha} button[data-chave$=":mais"]`);
    await M.w.click('.modal .opcao:has-text("Computadores")');
    await M.w.waitForSelector('.modal .lista-admin-pcs h3', { timeout: 10000 });
    const pcs = await texto(M.w, '.modal .lista-admin-pcs');
    conferir(/Na conta \(2 de 5\)/.test(pcs) && /Principal/.test(pcs) && /Bloqueados \(0\)/.test(pcs), 'admin: Computadores do cliente: 2 de 5, principal marcado, 0 bloqueados', 'admin computadores: ' + pcs);
    await M.w.keyboard.press('Escape');
    // cada ação pede a senha: senha errada não muda nada
    for (const [chave, botaoOk, extra] of [['mes', 'Dar mais um mês'], ['bloq', 'Bloquear'], ['teste', 'Dar teste grátis']]) {
      await M.w.click(`${linha} button[data-chave$=":${chave}"]`);
      await M.w.waitForSelector('.modal [name=senha_admin]');
      if (extra) await extra();
      await M.w.click(`.modal button:has-text("${botaoOk}")`);
      const e1 = await M.w.waitForSelector('.modal .msg-erro:not([hidden])', { timeout: 5000 }).then(() => L.erroNaTela(M, '.modal'), () => '');
      await M.w.fill('.modal [name=senha_admin]', 'errada');
      await M.w.click(`.modal button:has-text("${botaoOk}")`);
      const e2 = await M.w.waitForSelector('.modal .msg-erro:has-text("Senha incorreta")', { timeout: 5000 }).then(() => L.erroNaTela(M, '.modal'), () => L.erroNaTela(M, '.modal'));
      conferir(/senha de administrador/.test(e1) && /Senha incorreta\. Nada foi alterado\./.test(e2), `admin "${botaoOk}": sem senha e com senha errada não faz nada`, `admin "${botaoOk}": "${e1}" / "${e2}"`);
      await M.w.keyboard.press('Escape');
      await L.esperar(250);
    }
    // observação com a senha certa
    await M.w.click(`${linha} button[data-chave$=":mais"]`);
    await M.w.click('.modal .opcao:has-text("Observação interna")');
    await M.w.fill('.modal [name=observacao]', 'combinou pagar dia 10');
    await M.w.fill('.modal [name=senha_admin]', ADM);
    await M.w.keyboard.press('Enter');
    await M.w.waitForSelector(`${linha} .conta-obs:has-text("combinou pagar dia 10")`, { timeout: 10000 })
      .then(() => R.ok('admin: observação salva com a senha e a linha mostra'), () => R.bug('admin: observação não apareceu na linha'));
    // +1 mês com a senha certa: "Pago até" muda
    const pagoAntes = await texto(M.w, `${linha} .cel-2l strong`);
    await M.w.click(`${linha} button[data-chave$=":mes"]`);
    const msgMes = await texto(M.w, '.modal .texto-modal');
    await M.w.fill('.modal [name=senha_admin]', ADM);
    await M.w.keyboard.press('Enter');
    await L.esperar(1500);
    const pagoDepois = await texto(M.w, `${linha} .cel-2l strong`);
    const novoEsperado = (/liberada até (\d\d\/\d\d\/\d{4})/.exec(msgMes) || [])[1];
    conferir(pagoDepois === novoEsperado && pagoDepois !== pagoAntes, `admin +1 mês: ${pagoAntes} → ${pagoDepois} (a mensagem dizia ${novoEsperado})`, `admin +1 mês: ${pagoAntes} → ${pagoDepois}, mensagem "${msgMes}"`);
    // A vê o pago_ate novo em Configurações → Assinatura sem sair
    await L.irConfig(A, 'assinatura');
    await A.w.evaluate(() => window.cc.sync.agora());
    const assA = await esperarTexto(A.w, '.assin-grade', new RegExp('Pago até\\s*' + novoEsperado.replace(/\//g, '\\/')), 15000);
    conferir(assA, 'A: Assinatura mostrou o novo "Pago até" sozinha', 'A: Assinatura não atualizou: ' + await texto(A.w, '.assin-grade'));

    // ---------- Principal (A) bloqueia o B ----------
    await L.irConfig(A, 'computadores');
    await A.w.waitForSelector('.aparelho:not(.atual) button:has-text("Bloquear")', { timeout: 10000 });
    await A.w.click('.aparelho:not(.atual) button:has-text("Bloquear")');
    await A.w.click('.modal button:has-text("Bloquear")');
    await A.w.waitForSelector('.aparelho.bloqueado', { timeout: 10000 }).then(() => R.ok('A: B aparece em "Computadores bloqueados"'), () => R.bug('A: lista de bloqueados não atualizou'));
    await B.w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(B, 'inicial', 20000).then(() => R.ok('B: bloqueado → voltou à tela inicial'), () => R.bug('B: bloqueado e continuou aberto'));
    await L.esperar(500);
    const tB = await L.lerToasts(B);
    conferir(tB.some((t) => t === 'Este computador foi bloqueado pelo computador principal da conta.'), 'B: aviso "Este computador foi bloqueado..."', 'B avisos: ' + JSON.stringify(tB));
    await L.entrarUI(B, U, SENHA, { aprovar: false });
    await B.w.waitForFunction(() => [...document.querySelectorAll('.msg-erro')].some((e) => !e.hidden && e.textContent.trim()), null, { timeout: 10000 }).catch(() => {});
    const eBl = await L.erroNaTela(B);
    conferir(eBl === 'Este computador foi bloqueado pelo computador principal da conta.', 'B: entrar bloqueado → mensagem clara', 'B entrar bloqueado: ' + eBl);
    if (await B.w.$('.modal-login')) await B.w.keyboard.press('Escape');
    // desbloqueia e B volta (com o Permitir)
    await A.w.click('.aparelho.bloqueado button:has-text("Desbloquear")');
    await A.w.click('.modal button:has-text("Desbloquear")');
    await A.w.waitForSelector('.aparelho.bloqueado', { state: 'detached', timeout: 10000 });
    await L.entrarUI(B, U, SENHA);
    await L.esperarFase(B, 'perfis', 20000).then(() => R.ok('B: desbloqueado, entrou de novo com o Permitir'), () => R.bug('B: não entrou depois de desbloqueado'));
    await L.escolherPerfil(B, 'Ana');

    // ---------- Troca de principal: B pede ----------
    await L.irConfig(B, 'computadores');
    await B.w.waitForSelector('button:has-text("Tornar este computador o principal")');
    await B.w.click('button:has-text("Tornar este computador o principal")');
    await B.w.fill('.modal [name=senha]', SENHA);
    await B.w.keyboard.press('Enter');
    await B.w.waitForSelector('.aviso-espera:not([hidden])', { timeout: 10000 });
    await L.clicarLink(amb, await L.ultimoLink(amb, U, 'principal'), 'confirmar');
    await B.w.evaluate(() => window.cc.sync.agora());
    const bVirou = await B.w.waitForSelector('.aparelho:not(.atual) button:has-text("Bloquear")', { timeout: 20000 }).then(() => true, () => false);
    conferir(bVirou, 'B: virou principal e a tela de Computadores mudou sozinha (vê o A com Bloquear)', 'B: tela de Computadores não mudou depois de confirmar');
    await A.w.evaluate(() => window.cc.sync.agora());
    const aMudou = await A.w.waitForSelector('button:has-text("Tornar este computador o principal")', { timeout: 20000 }).then(() => true, () => false);
    conferir(aMudou, 'A: deixou de ser principal e a tela mudou sozinha', 'A: continua com a visão de principal');

    // ---------- Esqueci minha senha (no A): o B cai ----------
    await A.w.click('.barra-perfil');
    await A.w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(A, 'inicial');
    await A.w.click(`.perfil-circulo[data-usuario="${U}"]`);
    await A.w.click('.modal-login button:has-text("Esqueci minha senha")');
    await A.w.waitForSelector('form.form-auth [name=usuario]');
    const usu = await A.w.inputValue('form.form-auth [name=usuario]');
    conferir(usu === U, 'esqueci: usuário já preenchido', 'esqueci: usuário "' + usu + '"');
    const t0 = Date.now() - 2000;
    await A.w.click('button:has-text("Enviar código")');
    await A.w.waitForSelector('form.form-auth [name=nova]');
    const cod = await L.ultimoCodigo(amb, L.emailDe(U), { depoisDe: t0 });
    await A.w.fill('form.form-auth [name=codigo]', cod);
    await A.w.fill('form.form-auth [name=nova]', NOVA);
    await A.w.fill('form.form-auth [name=nova2]', NOVA);
    await A.w.keyboard.press('Enter');
    await L.esperarFase(A, 'perfis', 20000).then(() => R.ok('esqueci: senha trocada e entrou direto'), () => R.bug('esqueci: não entrou com a senha nova'));
    await B.w.evaluate(() => window.cc.sync.agora().catch(() => {}));
    await L.esperarFase(B, 'inicial', 20000).then(() => R.ok('B: senha trocada no A → B voltou à tela inicial'), () => R.bug('B: continuou aberto depois da senha trocada'));
    await L.esperar(500);
    const tB2 = await L.lerToasts(B);
    conferir(tB2.some((t) => /^A senha foi trocada ou este computador foi removido da conta\. Entre de novo\.$/.test(t)), 'B: aviso "A senha foi trocada..."', 'B avisos: ' + JSON.stringify(tB2));
    await L.escolherPerfil(A, 'Moacir');

    // ---------- Manter conectado: B entra com ele, fecha e abre ----------
    await L.entrarUI(B, U, NOVA, { manter: true });
    await L.esperarFase(B, 'perfis', 20000);
    await L.escolherPerfil(B, 'Ana');
    await L.fecharJanela(B);
    amb.apps.splice(amb.apps.indexOf(B), 1);
    const B2 = await L.abrir(amb, 'B');
    await B2.w.waitForSelector(`.perfil-circulo[data-usuario="${U}"] .perfil-conectado`, { timeout: 10000 })
      .then(() => R.ok('B reaberto: círculo "Conectado"'), () => R.bug('B reaberto: círculo sem "Conectado"'));
    await B2.w.click(`.perfil-circulo[data-usuario="${U}"]`);
    await L.esperarFase(B2, 'perfis', 20000).then(() => R.ok('B reaberto: abriu sem pedir a senha'), () => R.bug('B reaberto: pediu a senha'));
    await L.escolherPerfil(B2, 'Ana');
    // Sair da conta: confirma e desliga
    await B2.w.click('.barra-perfil');
    await B2.w.click('.menu-item:has-text("Sair da conta")');
    const conf = await texto(B2.w, '.modal .texto-modal');
    conferir(/vai pedir a senha na próxima vez/.test(conf), 'Sair da conta (com Manter conectado): pergunta antes', 'Sair da conta: ' + conf);
    await B2.w.click('.modal button:has-text("Sair da conta")');
    await L.esperarFase(B2, 'inicial');
    const semCon = await B2.w.$(`.perfil-circulo[data-usuario="${U}"] .perfil-conectado`);
    conferir(!semCon, 'depois de Sair: círculo sem "Conectado"', 'depois de Sair: círculo ainda "Conectado"');
    await B2.w.click(`.perfil-circulo[data-usuario="${U}"]`);
    const pediu = await B2.w.waitForSelector('.modal-login [name=senha]', { timeout: 5000 }).then(() => true, () => false);
    conferir(pediu, 'depois de Sair: pede a senha', 'depois de Sair: não pediu a senha');

    for (const pc of amb.apps) {
      const e = pc.erros.filter((x) => !/Failed to load resource|net::ERR/.test(x));
      conferir(!e.length, `${pc.nome}: nenhum erro no console`, `${pc.nome}: ${e.length} erro(s): ${e.slice(0, 4).join(' | ')}`);
    }
  } catch (e) {
    R.bug('o roteiro parou: ' + (e && e.stack || e));
  } finally {
    for (const pc of amb.apps) { try { await Promise.race([pc.app.close(), L.esperar(5000)]); } catch { /* */ } L.matar(pc); }
    await amb.nuvemObj.fechar().catch(() => {});
    console.log('\nRESUMO: ' + R.linhas.filter((l) => l.startsWith('BUG')).length + ' BUG(s)');
  }
})();
