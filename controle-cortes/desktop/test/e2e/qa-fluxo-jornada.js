'use strict';
// Jornada de um cliente novo no app REAL: 1ª abertura → criar conta (validações) → pagamento (Pix/Boleto,
// copiar) → simular → libera sozinho → perfis → usar → trocar perfil → sair → círculo → senha → entrar.
const L = require('./qa-fluxo-lib');
const assert = require('node:assert');

const USU = process.env.QA_USU || 'qa' + Date.now().toString(36);
const SENHA = 'senha123';
const passos = [];
const ok = (t) => { passos.push('OK  ' + t); console.log('OK  ' + t); };

(async () => {
  const { app, w } = await L.abrir('jornada-' + USU);
  try {
    await w.waitForSelector('text=Bem-vindo');
    await L.foto(w, 'j01-boas-vindas');
    ok('1ª abertura mostra Bem-vindo (Criar conta / Entrar)');

    await w.click('.opcao:has-text("Criar conta")');
    await w.waitForSelector('form.form-auth');
    const erroReg = async (campos, esperado) => {
      for (const [k, v] of Object.entries(campos)) await w.fill(`[name=${k}]`, v);
      await w.click('button:has-text("Criar conta e continuar")');
      await w.waitForSelector(`.msg-erro:has-text("${esperado}")`, { timeout: 3000 });
    };
    await erroReg({ nome: '', usuario: '', senha: '', senha2: '' }, 'nome da conta');
    await erroReg({ nome: 'Lavanderia QA', usuario: 'a b' }, 'Usuário inválido');
    await erroReg({ usuario: 'ab' }, 'Usuário inválido');
    await erroReg({ usuario: USU, email: L.emailDe(USU), senha: '123' }, 'pelo menos 6');
    await erroReg({ senha: SENHA, senha2: 'outra123' }, 'não são iguais');
    await erroReg({ nome: 'Duplicado', usuario: 'mickael2254', senha: SENHA, senha2: SENHA }, '');
    const msgDup = await w.textContent('.msg-erro');
    console.log('   usuário existente →', msgDup);
    assert.ok(/existe|uso|escolha/i.test(msgDup), 'mensagem de usuário existente');
    ok('validações do cadastro (vazio, usuário inválido/curto, senha curta, confirmação, usuário existente)');

    await w.fill('[name=nome]', 'Lavanderia Boa Esperança QA');
    await w.fill('[name=usuario]', USU);
    await w.fill('[name=email]', L.emailDe(USU)); // QA 17: e-mail da empresa + código
    await w.click('button:has-text("Criar conta e continuar")');
    await w.waitForSelector('form.form-auth [name=codigo]', { timeout: 15000 });
    await w.fill('form.form-auth [name=codigo]', await L.ultimoCodigo(L.emailDe(USU)));
    await L.esperarFase(w, 'pagamento');
    await w.waitForSelector('.pag-preco');
    const preco = await w.textContent('.pag-preco');
    assert.ok(/89,90/.test(preco), 'preço R$ 89,90: ' + preco);
    const benef = await w.$$eval('.pag-beneficios li', (l) => l.map((x) => x.textContent.trim()));
    assert.strictEqual(benef.length, 6);
    await L.foto(w, 'j02-pagamento');
    ok('conta criada → pagamento R$ 89,90 com 6 benefícios');

    // validações do pagamento
    await w.click('button:has-text("Gerar cobrança")');
    await w.waitForSelector('.msg-erro:has-text("CPF")');
    await w.fill('[name=cpf_cnpj]', '11144477735');
    assert.strictEqual(await w.inputValue('[name=cpf_cnpj]'), '111.444.777-35');
    await w.fill('[name=nome]', '');
    await w.click('button:has-text("Gerar cobrança")');
    await w.waitForSelector('.msg-erro:has-text("pagador")');
    await w.fill('[name=nome]', 'Fulano de Tal');
    await w.fill('[name=cpf_cnpj]', '11111111111');
    await w.click('button:has-text("Gerar cobrança")');
    await w.waitForTimeout(800);
    console.log('   CPF inválido (111...) →', await w.textContent('.msg-erro').catch(() => '-'));
    // Pix
    await w.fill('[name=cpf_cnpj]', '11144477735');
    await w.click('button:has-text("Gerar cobrança")');
    await w.waitForSelector('text=Pague com Pix');
    const pix = await w.inputValue('textarea.codigo');
    assert.ok(pix.length > 20, 'código pix');
    await w.click('.cob-acoes button:has-text("Copiar")');
    await w.waitForSelector('.toast:has-text("copiad"), .toast:has-text("copiar")'); // não o aviso anterior ("Conta criada")
    console.log('   copiar Pix →', await w.textContent('.toast:last-child'));
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.strictEqual(clip, pix, 'área de transferência = código Pix');
    await L.foto(w, 'j03-pix');
    ok('Pix gerado, máscara de CPF, copiar coloca o código na área de transferência');
    // Boleto
    await w.click('button:has-text("Gerar outra cobrança")');
    await w.click('.forma[data-forma=BOLETO]');
    await w.fill('[name=cpf_cnpj]', '11222333000181');
    assert.strictEqual(await w.inputValue('[name=cpf_cnpj]'), '11.222.333/0001-81');
    await w.click('button:has-text("Gerar cobrança")');
    await w.waitForSelector('text=Boleto gerado');
    const linha = await w.inputValue('textarea.codigo');
    console.log('   linha digitável:', linha.slice(0, 30) + '…', '| botão Abrir boleto:', await w.$('button:has-text("Abrir boleto")') ? 'sim' : 'não (modo teste sem URL)');
    await w.click('.cob-acoes button:has-text("Copiar")');
    await L.esperarToast(w, 'Linha digitável copiada');
    assert.strictEqual(await app.evaluate(({ clipboard }) => clipboard.readText()), linha);
    await L.foto(w, 'j04-boleto');
    ok('Boleto gerado (CNPJ com máscara) e linha digitável copiada');

    // Simular pagamento FORA da tela (como o webhook): a tela deve liberar sozinha.
    const t0 = Date.now();
    const sess = await L.api('POST', '/v1/entrar', { usuario: USU, senha: SENHA, device_id: '22222222-2222-4222-8222-222222222222', device_nome: 'qa-fora' });
    const r = await L.api('POST', '/v1/pagamento/simular', null, sess.corpo.access_token);
    assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
    await w.waitForSelector('text=Pagamento confirmado', { timeout: 15000 });
    const tConf = Date.now() - t0;
    await L.foto(w, 'j05-confirmado');
    await L.esperarFase(w, 'perfis', 8000);
    const tLib = Date.now() - t0;
    ok(`pagamento feito fora do app → "Pagamento confirmado" em ${tConf} ms e escolha de perfil em ${tLib} ms, sem clicar`);
    // remove o aparelho extra para não ocupar vaga
    const ap = await L.api('GET', '/v1/aparelhos', null, sess.corpo.access_token);
    const fora = ap.corpo.find((a) => a.este);
    await L.api('DELETE', '/v1/aparelhos/' + fora.id, null, sess.corpo.access_token);

    // Perfis
    await w.waitForSelector('text=Crie o primeiro perfil');
    await L.foto(w, 'j06-primeiro-perfil');
    await w.click('button:has-text("Criar perfil")');
    await w.waitForSelector('.msg-erro:has-text("nome do perfil")');
    await w.fill('[name=nome]', 'Moacir');
    await w.click('button:has-text("Criar perfil")');
    await w.waitForSelector('.perfil-circulo:has-text("Moacir")');
    for (const n of ['Mikael', 'Kátia']) {
      await w.click('.perfil-mais');
      await w.fill('.modal [name=nome]', n);
      await w.keyboard.press('Enter');
      await w.waitForSelector(`.perfil-circulo:has-text("${n}")`);
    }
    assert.strictEqual(await w.$('.perfil-mais'), null, 'sem "+" com 3 perfis');
    assert.ok(/3 de 3/.test(await w.textContent('.contador-perfis')));
    await L.foto(w, 'j07-tres-perfis');
    ok('3 perfis criados (Moacir, Mikael, Kátia); "+" some no limite');

    await w.click('.perfil-circulo:has-text("Mikael")');
    await L.esperarFase(w, 'app');
    await w.waitForSelector('.barra-perfil-nome:has-text("Mikael")');
    await L.foto(w, 'j08-home');
    ok('escolher perfil → app com "Mikael" no canto');

    // Usar: registrar um corte
    await w.fill('[name=cliente]', 'Cliente QA');
    await w.fill('[name=referencia]', 'REF-1');
    await w.fill('[name=total_pecas]', '120');
    await w.keyboard.press('Escape');
    const bReg = await w.$('button:has-text("Registrar entrada")');
    await bReg.click();
    await w.waitForSelector('.toast', { timeout: 5000 });
    console.log('   registrar →', await w.textContent('.toast:last-child'));

    // Trocar perfil
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Trocar perfil")');
    await L.esperarFase(w, 'perfis');
    await w.waitForSelector('.perfil-ultimo:has-text("Mikael")');
    await w.click('.perfil-circulo:has-text("Kátia")');
    await w.waitForSelector('.barra-perfil-nome:has-text("Kátia")');
    ok('trocar perfil → "último usado" marcado → Kátia');

    // Sair da conta → círculo → senha
    await w.click('.barra-perfil');
    await w.click('.menu-item:has-text("Sair da conta")');
    await L.esperarFase(w, 'inicial');
    await w.waitForSelector(`.perfil-circulo[data-usuario="${USU}"]`);
    await L.foto(w, 'j09-circulos');
    await w.click(`.perfil-circulo[data-usuario="${USU}"]`);
    await w.waitForSelector('.modal-login');
    await w.fill('.modal-login [name=senha]', 'errada1');
    await w.keyboard.press('Enter');
    await w.waitForSelector('.modal-login .msg-erro:not([hidden])');
    console.log('   senha errada →', await w.textContent('.modal-login .msg-erro'));
    await w.fill('.modal-login [name=senha]', SENHA);
    await w.keyboard.press('Enter');
    await L.esperarFase(w, 'perfis');
    ok('sair → círculo da conta → senha errada recusada → senha certa → escolher perfil');
    await w.click('.perfil-circulo:has-text("Moacir")');
    await L.esperarFase(w, 'app');
    console.log('ERROS DE CONSOLE:', w.erros);
    assert.deepStrictEqual(w.erros, []);
    ok('console sem erros na jornada');
  } catch (e) {
    await L.foto(w, 'j99-falha').catch(() => {});
    console.error('FALHOU:', e);
    console.log('ERROS DE CONSOLE:', w.erros);
    process.exitCode = 1;
  } finally {
    await app.close();
    console.log('usuário de teste:', USU);
  }
})();
