// Tela inicial (v4): contas deste computador (círculos com o nome da conta), criar conta (com o código do e-mail),
// entrar (senha, ou sozinho com "Manter conectado"), esqueci minha senha, conta antiga sem e-mail, computador novo
// esperando o "Permitir" no e-mail e gerenciar contas deste computador. Abrir a conta sempre passa pela nuvem.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, campoSenha, caixaErro, mostrarErro, avatar, toast, abrirModal, pedirSenha, carregando, estadoVazio } = UI;
  const cc = () => window.cc;
  const RE_USUARIO = /^[A-Za-z0-9._-]{3,40}$/;
  const MSG_DANIFICADA = 'Os dados desta conta neste computador estão danificados. Entre com a senha: eles voltam da nuvem.';

  let raiz = null;
  let contas = [];
  // Cada tela desenhada ganha um número: a resposta atrasada de uma tela que já saiu (Voltar, Cancelar) não mexe na
  // tela atual. `desmontarTela` desliga o que a tela deixou ligado (contagem, ouvinte da autorização).
  let numTela = 0;
  let desmontarTela = null;
  function novaTela() {
    if (desmontarTela) { const d = desmontarTela; desmontarTela = null; try { d(); } catch (e) { console.error(e); } }
    return ++numTela;
  }
  const telaViva = (n) => n === numTela && UI.app.estado.fase === 'inicial';
  // A conta abriu (senha, "Manter conectado", código, autorização): segue para pagamento/perfis.
  function contaAberta(est, opcoes) {
    if (UI.app.estado.fase !== 'inicial') return;
    novaTela();
    UI.app.aposAbrirConta(est, opcoes);
  }

  async function mostrar(alvo) {
    raiz = alvo;
    const n = novaTela();
    limpar(raiz).appendChild(h('div', { class: 'tela-cheia centro' }, carregando('Abrindo...')));
    contas = [];
    try { contas = (await cc().contasSalvas()) || []; } catch (e) { toast(e.message, 'erro'); }
    if (!telaViva(n)) return;
    if (contas.length) telaContas(); else telaBoasVindas();
  }
  const voltarInicio = () => (contas.length ? telaContas() : telaBoasVindas());

  // ---------- Limite de 5 computadores ----------
  // Aparece quando a senha está certa, mas a conta já está em 5 outros computadores.
  function avisoLimiteComputadores() {
    const passo = (n, t) => h('li', { class: 'limite-passo' }, h('span', { class: 'limite-num', text: String(n) }), h('span', { text: t }));
    let m;
    const bOk = botao({ texto: 'Entendi', classe: 'btn-pri', aoClicar: () => m.fechar(), attrs: { 'data-foco': '' } });
    m = abrirModal({
      titulo: 'Limite de 5 computadores', icone: 'notebook', largura: 'p',
      subtitulo: 'Esta conta já está em 5 computadores.',
      corpo: h('div', { class: 'limite-corpo' },
        h('p', { text: 'Para usar a conta neste computador, é preciso retirar um dos outros:' }),
        h('ol', { class: 'limite-passos' },
          passo(1, 'Abra o programa no computador principal da conta.'),
          passo(2, 'Vá em Configurações → Computadores.'),
          passo(3, 'Clique em "Remover" no computador que não vai mais usar.'),
          passo(4, 'Volte aqui e entre de novo com a senha.'))),
      rodape: [bOk],
    });
  }

  // ---------- Lado escuro (marca) usado em criar conta / entrar ----------
  function ladoMarca() {
    const item = (ic, t, d) => h('li', null, h('span', { class: 'marca-item-ic' }, icone(ic, 18)), h('div', null, h('strong', { text: t }), h('span', { text: d })));
    return h('aside', { class: 'auth-lado' },
      h('div', { class: 'marca' }, h('span', { class: 'marca-ic' }, UI.logo(34)), h('span', { class: 'marca-nome', text: UI.NOME_APP })),
      h('div', { class: 'auth-lado-meio' },
        h('h1', { text: 'Seus produtos organizados, do lançamento à retirada.' }),
        h('ul', { class: 'marca-lista' },
          item('pessoas', 'Até 3 pessoas na mesma conta', 'Cada uma com seu perfil. Fica registrado quem lançou e quem deu baixa.'),
          item('nuvem', 'Salvo na nuvem', 'Os mesmos registros em até 5 computadores (3 usando ao mesmo tempo).'),
          item('nuvemOff', 'Funciona sem internet', 'Continue lançando; tudo sincroniza quando a conexão voltar.'),
          item('escudo', 'Backup automático', 'Uma cópia de segurança é gravada neste computador a cada alteração.'))),
      h('p', { class: 'auth-lado-rodape', text: 'Versão para computador' }));
  }

  function moldura(conteudo, foco) {
    limpar(raiz).appendChild(h('div', { class: 'tela-auth' }, ladoMarca(), h('main', { class: 'auth-principal' }, conteudo)));
    const f = foco || raiz.querySelector('.auth-principal input:not([type=checkbox])');
    if (f) f.focus();
  }

  function voltar(texto, fn) {
    return h('button', { class: 'link link-voltar', type: 'button', on: { click: fn } }, icone('voltar', 16), h('span', { text: texto }));
  }
  const voltarPadrao = () => (contas.length ? voltar('Voltar às contas', telaContas) : voltar('Voltar', telaBoasVindas));
  const marcarManter = (marcado) => UI.marcar({ nome: 'manter', texto: 'Manter conectado neste computador', marcado, dica: 'A conta abre sem a senha aqui. Não marque em computador de outras pessoas.' });

  // ---------- Sem contas: escolher Criar conta ou Entrar ----------
  function telaBoasVindas() {
    novaTela();
    const opc = (ic, t, d, fn, cls) => h('button', { class: ['opcao', 'opcao-grande', cls], type: 'button', on: { click: fn } },
      h('span', { class: 'opcao-ic' }, icone(ic, 24)), h('span', { class: 'opcao-txt' }, h('strong', { text: t }), h('span', { text: d })), icone('direita', 20, 'opcao-seta'));
    moldura(h('div', { class: 'auth-cartao' },
      h('h2', { text: 'Bem-vindo' }),
      h('p', { class: 'sub', text: 'Para começar, crie a conta da sua empresa ou entre em uma conta que já existe.' }),
      h('div', { class: 'opcoes' },
        opc('usuarioMais', 'Criar conta', 'Primeira vez? Crie a conta da sua empresa.', () => telaRegistro()),
        opc('entrar', 'Entrar', 'Já tenho usuário e senha.', () => telaLogin())),
      h('p', { class: 'auth-nota' }, icone('info', 15), h('span', { text: 'A conta é da empresa (ex.: "Lavanderia Boa Esperança"). Dentro dela você cria até 3 perfis, um para cada pessoa.' }))));
    const b = raiz.querySelector('.opcao'); if (b) b.focus();
  }

  // ---------- Abrir a conta: respostas da nuvem ----------
  /**
   * Chama `chamada()` (entrar, entrarAutomatico...) e trata cada resposta. ctx: {n (tela), usuario, erro (caixa),
   * campoSenha, modal, refazer() ("Tentar de novo"), voltarParaCa() (depois da espera da autorização)}.
   */
  async function abrirConta(chamada, ctx) {
    let est;
    try { est = await chamada(); }
    catch (err) {
      if (!telaViva(ctx.n)) {
        // A pessoa já saiu desta tela: não fica um pedido de autorização esperando por trás.
        if (err && err.codigo === 'APARELHO_AGUARDANDO') cc().aprovacao.cancelar().catch(() => {});
        return false;
      }
      erroDeEntrada(err, ctx);
      return false;
    }
    if (ctx.modal) ctx.modal.fechar();
    contaAberta(est);
    return true;
  }

  function erroDeEntrada(err, ctx) {
    const c = err && err.codigo;
    const fecharModal = () => { if (ctx.modal) ctx.modal.fechar(); };
    if (c === 'LIMITE_APARELHOS') { mostrarErro(ctx.erro, ''); fecharModal(); avisoLimiteComputadores(); return; }
    if (c === 'APARELHO_AGUARDANDO') { fecharModal(); telaAguardando({ usuario: ctx.usuario, dados: err.dados || {}, tentarDeNovo: ctx.voltarParaCa }); return; }
    if (c === 'EMAIL_PENDENTE') { fecharModal(); telaEmailPendente({ usuario: ctx.usuario, voltar: ctx.voltarParaCa }); return; }
    if (c === 'SEM_INTERNET') { UI.erroComAcao(ctx.erro, UI.MSG_SEM_INTERNET_ABRIR, [{ texto: 'Tentar de novo', icone: 'atualizar', fn: ctx.refazer }]); return; }
    if (c === 'APARELHO_BLOQUEADO') { mostrarErro(ctx.erro, UI.MSG_BLOQUEADO); return; }
    mostrarErro(ctx.erro, (err && err.message) || 'Não foi possível entrar. Tente de novo.');
    if (ctx.campoSenha && (c === 'SENHA_INCORRETA' || c === 'DADOS_INVALIDOS')) ctx.campoSenha.select();
  }

  // ---------- Etapa do código do e-mail (cadastro, conta antiga sem e-mail) ----------
  /**
   * op: {titulo, sub, email_mascarado, expira_em, confirmar(codigo) → EstadoLogin, reenviar() → {email_mascarado,
   * expira_em}, voltar: {texto, fn}, recomecar: {texto, fn} (o prazo do cadastro acabou), aposConfirmar(est)}
   */
  function telaCodigo(op) {
    const n = novaTela();
    const erro = caixaErro();
    const ok = h('p', { class: 'msg-ok', attrs: { role: 'status' }, hidden: true });
    const para = h('strong', { text: op.email_mascarado || 'o e-mail informado' });
    const prazo = h('span', { class: 'contagem-prazo' });
    const cont = UI.contagem(prazo, op.expira_em, { prefixo: 'O código vale por mais', fim: 'O código venceu. Peça um código novo.' });
    const bOk = botao({ texto: 'Confirmar', icone: 'check', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const bReenviar = h('button', { class: 'link link-peq', type: 'button' }, h('span', { text: 'Reenviar código' }));
    let form = null;
    const cCodigo = UI.campoCodigo({ rotulo: 'Código do e-mail', aoCompletar: () => { if (!bOk.disabled) form.requestSubmit(); } });
    const inCodigo = cCodigo.querySelector('input');
    form = h('form', { class: 'form-auth', attrs: { novalidate: true } }, cCodigo, erro, ok, bOk);
    let esperaReenvio = UI.esperaReenvio(bReenviar, 30);
    desmontarTela = () => { cont.parar(); esperaReenvio(); };

    function tratar(err) {
      const c = err && err.codigo;
      if (c === 'CADASTRO_INVALIDO' || c === 'TOKEN_INVALIDO' || c === 'SEM_PENDENCIA') {
        UI.erroComAcao(erro, err.message || 'O prazo acabou. Comece de novo.', [{ texto: op.recomecar.texto, fn: op.recomecar.fn }]); return;
      }
      if (c === 'USUARIO_EXISTE') { UI.erroComAcao(erro, err.message, [{ texto: op.voltar.texto, fn: op.voltar.fn }]); return; }
      if (c === 'SEM_INTERNET') { UI.erroComAcao(erro, err.message, [{ texto: 'Tentar de novo', icone: 'atualizar', fn: () => form.requestSubmit() }]); return; }
      if (c === 'APARELHO_BLOQUEADO') { mostrarErro(erro, UI.MSG_BLOQUEADO); return; }
      mostrarErro(erro, UI.textoErroCodigo(err));
      inCodigo.limpar();
      // Sem tentativas (ou código vencido): o próximo passo é pedir outro código.
      const semVolta = c === 'CODIGO_EXPIRADO' || c === 'MUITAS_TENTATIVAS' || (c === 'CODIGO_INCORRETO' && err.dados && err.dados.tentativas_restantes === 0);
      (semVolta && !bReenviar.disabled ? bReenviar : inCodigo).focus();
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (bOk.disabled) return;
      const codigo = inCodigo.value;
      if (!/^\d{6}$/.test(codigo)) { mostrarErro(erro, 'Digite os 6 números do código que chegou no e-mail.'); return inCodigo.focus(); }
      mostrarErro(erro, ''); ok.hidden = true; ocupado(bOk, true);
      let est;
      try { est = await op.confirmar(codigo); }
      catch (err) { if (telaViva(n)) { ocupado(bOk, false); tratar(err); } return; }
      op.aposConfirmar(est);
    });
    bReenviar.addEventListener('click', async () => {
      if (bReenviar.disabled) return;
      bReenviar.disabled = true;
      try {
        const r = await op.reenviar();
        if (!telaViva(n)) return;
        if (r && r.email_mascarado) para.textContent = r.email_mascarado;
        if (r && r.expira_em) cont.definir(r.expira_em);
        mostrarErro(erro, '');
        ok.textContent = 'Enviamos um código novo. Use o código do e-mail mais novo.'; ok.hidden = false;
        inCodigo.limpar(); inCodigo.focus();
        esperaReenvio = UI.esperaReenvio(bReenviar, 30);
      } catch (err) {
        if (!telaViva(n)) return;
        bReenviar.disabled = false;
        ok.hidden = true;
        const c = err && err.codigo;
        if (c === 'CADASTRO_INVALIDO' || c === 'TOKEN_INVALIDO' || c === 'SEM_PENDENCIA') tratar(err);
        else mostrarErro(erro, UI.textoErroCodigo(err));
      }
    });

    moldura(h('div', { class: 'auth-cartao' },
      voltar(op.voltar.texto, op.voltar.fn),
      h('h2', { text: op.titulo }),
      h('p', { class: 'sub', text: op.sub }),
      h('div', { class: 'codigo-email' },
        h('p', { class: 'codigo-para' }, icone('documento', 18), h('span', null, h('span', { text: 'Enviamos um código de 6 números para ' }), para, h('span', { text: '.' }))),
        form,
        h('div', { class: 'codigo-rodape' }, prazo, bReenviar),
        h('p', { class: 'dica', text: 'Não chegou? Veja também a caixa de spam (lixo eletrônico).' }))), inCodigo);
  }

  // ---------- Criar conta ----------
  function telaRegistro(pre = {}) {
    const n = novaTela();
    const erro = caixaErro();
    const bCriar = botao({ texto: 'Criar conta e continuar', icone: 'usuarioMais', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const form = h('form', { class: 'form-auth', attrs: { novalidate: true } },
      campo({ rotulo: 'Nome da conta', nome: 'nome', valor: pre.nome, placeholder: 'Ex.: Lavanderia Boa Esperança', dica: 'Nome da empresa. Aparece no círculo da tela inicial.', attrs: { maxlength: 80, autocomplete: 'organization' } }),
      h('div', { class: 'grade-2' },
        campo({ rotulo: 'Usuário', nome: 'usuario', valor: pre.usuario, placeholder: 'Ex.: boaesperanca', dica: 'Para entrar. Letras, números, ponto, hífen ou _ (3 a 40), sem espaços.', attrs: { maxlength: 40, autocapitalize: 'none', autocomplete: 'username' } }),
        campo({ rotulo: 'E-mail da empresa', nome: 'email', tipo: 'email', valor: pre.email, placeholder: 'Ex.: contato@empresa.com', dica: 'Enviamos um código para confirmar. Serve para autorizar computadores e recuperar a senha.', attrs: { maxlength: 254, autocomplete: 'email', autocapitalize: 'none' } })),
      h('div', { class: 'grade-2' },
        campoSenha({ rotulo: 'Senha', nome: 'senha', placeholder: 'Mínimo 6 caracteres', autocomplete: 'new-password' }),
        campoSenha({ rotulo: 'Confirmar senha', nome: 'senha2', placeholder: 'Repita a senha', autocomplete: 'new-password' })),
      marcarManter(!!pre.manter),
      erro, bCriar,
      h('p', { class: 'auth-troca' }, h('span', { text: 'Já tem uma conta? ' }), h('button', { class: 'link', type: 'button', text: 'Entrar', on: { click: () => telaLogin() } })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (bCriar.disabled) return;
      const d = Object.fromEntries(new FormData(form));
      d.nome = d.nome.trim(); d.usuario = d.usuario.trim(); d.email = d.email.trim();
      const manter = form.manter.checked;
      if (!UI.temTexto(d.nome)) { mostrarErro(erro, 'Informe o nome da conta.'); return form.nome.focus(); }
      if (!RE_USUARIO.test(d.usuario)) { mostrarErro(erro, 'Usuário inválido: use 3 a 40 caracteres (letras, números, ponto, hífen ou _), sem espaços.'); return form.usuario.focus(); }
      if (!UI.emailValido(d.email)) { mostrarErro(erro, 'Informe o e-mail da empresa (ex.: contato@empresa.com).'); return form.email.focus(); }
      if (d.senha.length < 6) { mostrarErro(erro, 'A senha precisa ter pelo menos 6 caracteres.'); return form.senha.focus(); }
      if (d.senha !== d.senha2) { mostrarErro(erro, 'As senhas não são iguais. Digite de novo.'); return form.senha2.focus(); }
      mostrarErro(erro, ''); ocupado(bCriar, true);
      let r;
      try { r = await cc().registrar({ nome: d.nome, usuario: d.usuario, senha: d.senha, email: d.email, manterConectado: manter }); }
      catch (err) {
        if (!telaViva(n)) return;
        ocupado(bCriar, false);
        const c = err && err.codigo;
        if (c === 'SEM_INTERNET') UI.erroComAcao(erro, err.message, [{ texto: 'Tentar de novo', icone: 'atualizar', fn: () => form.requestSubmit() }]);
        else { mostrarErro(erro, err.message); if (c === 'USUARIO_EXISTE') form.usuario.select(); else if (c === 'EMAIL_INVALIDO') form.email.select(); }
        return;
      }
      if (!telaViva(n)) return;
      const pre2 = { nome: d.nome, usuario: d.usuario, email: d.email, manter };
      telaCodigo({
        titulo: 'Confirme seu e-mail',
        sub: 'Falta só confirmar o e-mail da empresa para criar a conta.',
        email_mascarado: r && r.email_mascarado, expira_em: r && r.expira_em,
        confirmar: (codigo) => cc().confirmarCadastro({ codigo }),
        reenviar: () => cc().reenviarCodigoCadastro(),
        voltar: { texto: 'Corrigir os dados', fn: () => telaRegistro(pre2) },
        recomecar: { texto: 'Começar de novo', fn: () => telaRegistro(pre2) },
        aposConfirmar: (est) => { toast('Conta criada. Agora ative a assinatura.'); contaAberta(est, { novaConta: true }); },
      });
    });
    moldura(h('div', { class: 'auth-cartao' },
      voltarPadrao(),
      h('h2', { text: 'Criar conta' }),
      h('p', { class: 'sub', text: 'Crie a conta da empresa. Depois do pagamento, você cria os perfis de quem vai usar.' }),
      form));
  }

  // ---------- Entrar com usuário + senha ----------
  function telaLogin(pre = {}) {
    const n = novaTela();
    const erro = caixaErro();
    const bEntrar = botao({ texto: 'Entrar', icone: 'entrar', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const form = h('form', { class: 'form-auth', attrs: { novalidate: true } },
      campo({ rotulo: 'Usuário da conta', nome: 'usuario', valor: pre.usuario, placeholder: 'Ex.: boaesperanca', attrs: { autocapitalize: 'none', autocomplete: 'username', maxlength: 40 } }),
      campoSenha({ rotulo: 'Senha', nome: 'senha', placeholder: 'Senha da conta' }),
      marcarManter(false),
      erro, bEntrar,
      h('div', { class: 'auth-links' },
        h('button', { class: 'link link-peq', type: 'button', text: 'Esqueci minha senha', on: { click: () => telaEsqueci({ usuario: form.usuario.value.trim(), voltar: () => telaLogin({ usuario: form.usuario.value.trim() }) }) } }),
        h('p', { class: 'auth-troca' }, h('span', { text: 'Ainda não tem conta? ' }), h('button', { class: 'link', type: 'button', text: 'Criar conta', on: { click: () => telaRegistro() } }))));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (bEntrar.disabled) return;
      const usuario = form.usuario.value.trim(), senha = form.senha.value;
      if (!usuario || !senha) return mostrarErro(erro, 'Preencha usuário e senha.');
      mostrarErro(erro, ''); ocupado(bEntrar, true);
      await abrirConta(() => cc().entrar({ usuario, senha, manterConectado: form.manter.checked }), {
        n, usuario, erro, campoSenha: form.senha, refazer: () => form.requestSubmit(), voltarParaCa: () => telaLogin({ usuario }),
      });
      ocupado(bEntrar, false);
    });
    moldura(h('div', { class: 'auth-cartao' },
      voltarPadrao(),
      h('h2', { text: 'Entrar' }),
      h('p', { class: 'sub', text: 'Use o usuário e a senha da conta da empresa.' }),
      form), pre.usuario ? form.senha : null);
  }

  // ---------- Esqueci minha senha ----------
  function telaEsqueci(op = {}) {
    const n = novaTela();
    const erro = caixaErro();
    const bEnviar = botao({ texto: 'Enviar código', icone: 'documento', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const form = h('form', { class: 'form-auth', attrs: { novalidate: true } },
      campo({ rotulo: 'Usuário da conta', nome: 'usuario', valor: op.usuario, placeholder: 'Ex.: boaesperanca', attrs: { autocapitalize: 'none', autocomplete: 'username', maxlength: 40 } }),
      erro, bEnviar);
    const voltarFn = op.voltar || voltarInicio;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (bEnviar.disabled) return;
      const usuario = form.usuario.value.trim();
      if (!RE_USUARIO.test(usuario)) { mostrarErro(erro, 'Digite o usuário da conta (o que você usa para entrar).'); return form.usuario.focus(); }
      mostrarErro(erro, ''); ocupado(bEnviar, true);
      let r;
      try { r = await cc().senha.esqueci({ usuario }); }
      catch (err) {
        if (!telaViva(n)) return;
        ocupado(bEnviar, false);
        if (err && err.codigo === 'SEM_INTERNET') UI.erroComAcao(erro, err.message, [{ texto: 'Tentar de novo', icone: 'atualizar', fn: () => form.requestSubmit() }]);
        else mostrarErro(erro, err.message);
        return;
      }
      if (telaViva(n)) telaNovaSenha({ usuario, r: r || {}, voltar: voltarFn });
    });
    moldura(h('div', { class: 'auth-cartao' },
      voltar('Voltar', voltarFn),
      h('h2', { text: 'Esqueci minha senha' }),
      h('p', { class: 'sub', text: 'Enviamos um código para o e-mail da empresa. Com ele você cria uma senha nova.' }),
      form));
  }

  function telaNovaSenha({ usuario, r, voltar: voltarFn }) {
    const n = novaTela();
    const erro = caixaErro();
    const ok = h('p', { class: 'msg-ok', attrs: { role: 'status' }, hidden: true });
    const para = h('strong', { text: r.email_mascarado || 'o e-mail da conta' });
    const prazo = h('span', { class: 'contagem-prazo' });
    const cont = UI.contagem(prazo, r.expira_em, { prefixo: 'O código vale por mais', fim: 'O código venceu. Peça um código novo.' });
    const bOk = botao({ texto: 'Trocar a senha e entrar', icone: 'chave', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const bReenviar = h('button', { class: 'link link-peq', type: 'button' }, h('span', { text: 'Reenviar código' }));
    const cCodigo = UI.campoCodigo({ rotulo: 'Código do e-mail' });
    const inCodigo = cCodigo.querySelector('input');
    const form = h('form', { class: 'form-auth', attrs: { novalidate: true } },
      cCodigo,
      h('div', { class: 'grade-2' },
        campoSenha({ rotulo: 'Senha nova', nome: 'nova', placeholder: 'Mínimo 6 caracteres', autocomplete: 'new-password' }),
        campoSenha({ rotulo: 'Confirmar senha nova', nome: 'nova2', placeholder: 'Repita a senha', autocomplete: 'new-password' })),
      erro, ok, bOk);
    let esperaReenvio = UI.esperaReenvio(bReenviar, 30);
    desmontarTela = () => { cont.parar(); esperaReenvio(); };
    let trocou = null; // senha já trocada: "Tentar de novo" só entra (não troca de novo)

    async function entrarComNova(nova) {
      ocupado(bOk, true);
      await abrirConta(() => cc().entrar({ usuario, senha: nova }), {
        n, usuario, erro, refazer: () => entrarComNova(nova), voltarParaCa: () => telaLogin({ usuario }),
      });
      if (telaViva(n)) ocupado(bOk, false);
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (bOk.disabled) return;
      if (trocou) return entrarComNova(trocou);
      const codigo = inCodigo.value, nova = form.nova.value, nova2 = form.nova2.value;
      if (!/^\d{6}$/.test(codigo)) { mostrarErro(erro, 'Digite os 6 números do código que chegou no e-mail.'); return inCodigo.focus(); }
      if (nova.length < 6) { mostrarErro(erro, 'A senha nova precisa ter pelo menos 6 caracteres.'); return form.nova.focus(); }
      if (nova !== nova2) { mostrarErro(erro, 'As senhas não são iguais. Digite de novo.'); return form.nova2.focus(); }
      mostrarErro(erro, ''); ok.hidden = true; ocupado(bOk, true);
      try { await cc().senha.redefinir({ usuario, codigo, nova }); }
      catch (err) {
        if (!telaViva(n)) return;
        ocupado(bOk, false);
        if (err && err.codigo === 'SEM_INTERNET') { UI.erroComAcao(erro, err.message, [{ texto: 'Tentar de novo', icone: 'atualizar', fn: () => form.requestSubmit() }]); return; }
        mostrarErro(erro, UI.textoErroCodigo(err));
        if (err && err.codigo === 'DADOS_INVALIDOS' && /senha/i.test(err.message || '')) form.nova.focus();
        else { inCodigo.limpar(); inCodigo.focus(); }
        return;
      }
      if (!telaViva(n)) return;
      trocou = nova;
      cont.parar(); prazo.hidden = true; bReenviar.hidden = true;
      [inCodigo, form.nova, form.nova2].forEach((x) => { x.disabled = true; });
      ok.textContent = 'Senha trocada. Todos os computadores da conta vão pedir a senha nova. Entrando...'; ok.hidden = false;
      toast('Senha trocada.');
      entrarComNova(nova);
    });
    bReenviar.addEventListener('click', async () => {
      if (bReenviar.disabled) return;
      bReenviar.disabled = true;
      try {
        const r2 = await cc().senha.esqueci({ usuario });
        if (!telaViva(n)) return;
        if (r2 && r2.email_mascarado) para.textContent = r2.email_mascarado;
        if (r2 && r2.expira_em) cont.definir(r2.expira_em);
        mostrarErro(erro, '');
        ok.textContent = 'Se a conta existir, enviamos um código novo. Use o código do e-mail mais novo.'; ok.hidden = false;
        inCodigo.limpar(); inCodigo.focus();
        esperaReenvio = UI.esperaReenvio(bReenviar, 30);
      } catch (err) { if (telaViva(n)) { bReenviar.disabled = false; mostrarErro(erro, UI.textoErroCodigo(err)); } }
    });
    moldura(h('div', { class: 'auth-cartao' },
      voltar('Voltar', voltarFn),
      h('h2', { text: 'Criar uma senha nova' }),
      h('p', { class: 'sub' }, h('span', { text: 'Conta ' }), h('strong', { text: usuario }), h('span', { text: '. A senha nova vale em todos os computadores.' })),
      h('div', { class: 'codigo-email' },
        h('p', { class: 'codigo-para' }, icone('documento', 18), h('span', null, h('span', { text: 'Se a conta existir, enviamos um código para ' }), para, h('span', { text: '.' }))),
        form,
        h('div', { class: 'codigo-rodape' }, prazo, bReenviar))), inCodigo);
  }

  // ---------- Conta antiga sem e-mail (EMAIL_PENDENTE) ----------
  function telaEmailPendente(op) {
    const n = novaTela();
    const voltarFn = op.voltar || voltarInicio;
    const erro = caixaErro();
    const bEnviar = botao({ texto: 'Enviar código', icone: 'documento', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const form = h('form', { class: 'form-auth', attrs: { novalidate: true } },
      campo({ rotulo: 'E-mail da empresa', nome: 'email', tipo: 'email', valor: op.email, placeholder: 'Ex.: contato@empresa.com', dica: 'Use um e-mail que só o dono da empresa abre.', attrs: { maxlength: 254, autocomplete: 'email', autocapitalize: 'none' } }),
      erro, bEnviar);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (bEnviar.disabled) return;
      const email = form.email.value.trim();
      if (!UI.emailValido(email)) { mostrarErro(erro, 'Informe o e-mail da empresa (ex.: contato@empresa.com).'); return form.email.focus(); }
      mostrarErro(erro, ''); ocupado(bEnviar, true);
      let r;
      try { r = await cc().email.informarPendente({ email }); }
      catch (err) {
        if (!telaViva(n)) return;
        ocupado(bEnviar, false);
        const c = err && err.codigo;
        if (c === 'TOKEN_INVALIDO' || c === 'SEM_PENDENCIA') UI.erroComAcao(erro, err.message, [{ texto: 'Entrar de novo', fn: voltarFn }]);
        else if (c === 'SEM_INTERNET') UI.erroComAcao(erro, err.message, [{ texto: 'Tentar de novo', icone: 'atualizar', fn: () => form.requestSubmit() }]);
        else { mostrarErro(erro, err.message); form.email.select(); }
        return;
      }
      if (!telaViva(n)) return;
      telaCodigo({
        titulo: 'Confirme o e-mail',
        sub: 'Digite o código para confirmar o e-mail da empresa. Depois a conta abre.',
        email_mascarado: r && r.email_mascarado, expira_em: r && r.expira_em,
        confirmar: (codigo) => cc().email.confirmarPendente({ codigo }),
        reenviar: () => cc().email.informarPendente({ email }),
        voltar: { texto: 'Trocar o e-mail', fn: () => telaEmailPendente({ ...op, email }) },
        recomecar: { texto: 'Entrar de novo', fn: voltarFn },
        aposConfirmar: (est) => { toast('E-mail confirmado.'); contaAberta(est); },
      });
    });
    moldura(h('div', { class: 'auth-cartao' },
      voltar('Voltar', voltarFn),
      h('h2', { text: 'Informe o e-mail da empresa' }),
      h('p', { class: 'sub', text: 'Esta conta ainda não tem um e-mail confirmado. Ele serve para autorizar computadores novos e recuperar a senha.' }),
      form));
  }

  // ---------- Computador novo: esperando o "Permitir" no e-mail ----------
  function telaAguardando({ usuario, dados = {}, tentarDeNovo }) {
    const n = novaTela();
    const deNovo = tentarDeNovo || (() => telaLogin({ usuario }));
    const para = h('strong', { text: dados.email_mascarado || 'o e-mail da empresa' });
    const prazo = h('span', { class: 'contagem-prazo' });
    const cont = UI.contagem(prazo, dados.expira_em, {
      prefixo: 'O pedido vale por mais', fim: 'O pedido venceu.',
      aoAcabar: () => { cc().aprovacao.consultar().catch(() => {}); }, // a resposta chega pelo evento
    });
    const erro = caixaErro();
    const ok = h('p', { class: 'msg-ok', attrs: { role: 'status' }, hidden: true });
    const bReenviar = botao({ texto: 'Reenviar e-mail', icone: 'atualizar', classe: 'btn-sec' });
    const bCancelar = botao({ texto: 'Cancelar', classe: 'btn-sec' });
    const titulo = h('h2', { text: 'Autorize este computador', attrs: { tabindex: '-1' } });
    let esperaReenvio = UI.esperaReenvio(bReenviar, 30);
    const desligar = cc().on ? cc().on('aprovacao', (r) => { if (telaViva(n)) aoResultado(r); }) : null;
    desmontarTela = () => { cont.parar(); esperaReenvio(); if (desligar) desligar(); };

    function aoResultado(r) {
      if (!r) return;
      if (r.situacao === 'aprovado' && r.estado) { toast('Computador autorizado.'); contaAberta(r.estado); return; }
      if (r.situacao === 'bloqueado') return telaResultado({ titulo: 'Computador bloqueado', texto: 'O dono da conta bloqueou este computador pelo e-mail. Ele não pode abrir esta conta.', tentarDeNovo: deNovo });
      if (r.situacao === 'expirado') return telaResultado({ titulo: 'O pedido venceu', texto: 'Ninguém clicou em "Permitir" em 30 minutos. Entre de novo para receber outro e-mail.', tentarDeNovo: deNovo });
      if (r.situacao === 'concluido' || r.situacao === 'invalido') return telaResultado({ titulo: 'O pedido não vale mais', texto: 'A senha pode ter sido trocada ou o pedido já foi usado. Entre de novo com a senha.', tentarDeNovo: deNovo });
    }
    async function cancelar() {
      novaTela();
      try { await cc().aprovacao.cancelar(); } catch { /* sem pedido */ }
      if (UI.app.estado.fase === 'inicial') { if (contas.length) telaContas(); else telaLogin({ usuario }); }
    }
    bCancelar.addEventListener('click', cancelar);
    bReenviar.addEventListener('click', async () => {
      if (bReenviar.disabled) return;
      bReenviar.disabled = true;
      try {
        const r = await cc().aprovacao.reenviar();
        if (!telaViva(n)) return;
        if (r && r.email_mascarado) para.textContent = r.email_mascarado;
        if (r && r.expira_em) cont.definir(r.expira_em);
        mostrarErro(erro, '');
        ok.textContent = 'Enviamos outro e-mail. Use o link do e-mail mais novo.'; ok.hidden = false;
        esperaReenvio = UI.esperaReenvio(bReenviar, 30);
      } catch (err) {
        if (!telaViva(n)) return;
        bReenviar.disabled = false; ok.hidden = true;
        const c = err && err.codigo;
        if (c === 'SEM_PENDENCIA' || c === 'PEDIDO_INVALIDO') { aoResultado({ situacao: 'invalido' }); return; }
        mostrarErro(erro, (err && err.message) || 'Não foi possível reenviar agora.');
      }
    });
    moldura(h('div', { class: 'auth-cartao' },
      voltar('Cancelar e voltar', cancelar),
      titulo,
      h('p', { class: 'sub' }, h('span', { text: 'Conta ' }), h('strong', { text: usuario || '' }), h('span', { text: '. Um computador novo só abre a conta depois de autorizado.' })),
      h('div', { class: 'aguardando' },
        h('div', { class: 'aguardando-topo' },
          h('span', { class: 'pulso', attrs: { 'aria-hidden': 'true' } }, h('span'), h('span'), h('span')),
          h('p', { attrs: { role: 'status' } },
            h('span', { text: 'Este computador precisa ser autorizado. ' }),
            h('span', { text: dados.email_enviado === false ? 'Já enviamos um e-mail para ' : 'Enviamos um e-mail para ' }), para,
            h('span', { text: '. Abra o e-mail e clique em ' }), h('strong', { text: 'Permitir' }), h('span', { text: '.' }))),
        h('p', { class: 'dica', text: 'Esta tela continua sozinha assim que você clicar em "Permitir". Não chegou? Veja a caixa de spam.' }),
        prazo, erro, ok,
        h('div', { class: 'aguardando-acoes' }, bReenviar, bCancelar))), titulo);
  }

  // Resposta do pedido que não abre a conta (bloqueado, venceu, não vale mais).
  function telaResultado({ titulo, texto, tentarDeNovo }) {
    novaTela();
    const bDeNovo = botao({ texto: 'Tentar de novo', icone: 'entrar', classe: 'btn-pri' });
    bDeNovo.addEventListener('click', () => tentarDeNovo());
    const bVoltar = botao({ texto: 'Voltar ao início', classe: 'btn-sec', aoClicar: () => voltarInicio() });
    moldura(h('div', { class: 'auth-cartao' },
      h('div', { class: 'resultado-ic' }, icone('alerta', 28)),
      h('h2', { text: titulo }),
      h('p', { class: 'sub', attrs: { role: 'alert' }, text: texto }),
      h('div', { class: 'aguardando-acoes' }, bDeNovo, bVoltar)), bDeNovo);
  }

  // ---------- Círculos das contas ----------
  function telaContas(focoUsuario) {
    const n = novaTela();
    const algumConectado = contas.some((c) => c.manterConectado);
    const circulos = contas.map((c) => {
      // QA 29: arquivo da conta danificado neste computador — o círculo continua aqui, com o aviso; entrar com a senha
      // guarda uma cópia do arquivo e traz os dados da nuvem.
      const titulo = c.danificado ? `Abrir ${c.nome}. ${MSG_DANIFICADA}`
        : c.manterConectado ? `Abrir ${c.nome} (conectado neste computador: abre sem a senha)` : 'Abrir ' + c.nome;
      const b = h('button', { class: 'perfil-circulo', type: 'button', title: titulo, data: { usuario: c.usuario } },
        h('span', { class: 'perfil-bola' }, h('span', { text: UI.iniciais(c.nome) })),
        h('span', { class: 'perfil-nome', text: c.nome }),
        h('span', { class: 'perfil-usuario', text: '@' + c.usuario }),
        c.danificado ? h('span', { class: 'perfil-danificado' }, icone('alerta', 13), h('span', { text: 'Entre para recuperar' }))
          : c.manterConectado ? h('span', { class: 'perfil-conectado' }, icone('cadeadoAberto', 13), h('span', { text: 'Conectado' })) : null);
      b.addEventListener('click', (e) => { if (!UI.cliqueRepetido(e)) abrirCirculo(c, b, n); });
      return b;
    });
    const mais = h('button', { class: 'perfil-circulo perfil-mais', type: 'button', title: 'Entrar em outra conta ou criar uma nova', on: { click: escolherNovo } },
      h('span', { class: 'perfil-bola' }, icone('mais', 34)),
      h('span', { class: 'perfil-nome', text: 'Outra conta' }),
      h('span', { class: 'perfil-usuario', text: 'entrar ou criar' }));
    limpar(raiz).appendChild(h('div', { class: 'tela-perfis' },
      h('header', { class: 'perfis-topo' },
        h('div', { class: 'marca marca-escura' }, h('span', { class: 'marca-ic' }, UI.logo(30)), h('span', { class: 'marca-nome', text: UI.NOME_APP })),
        h('button', { class: 'btn btn-sec', type: 'button', on: { click: gerenciarContas } }, icone('engrenagem', 19), h('span', { text: 'Gerenciar contas' }))),
      h('main', { class: 'perfis-meio' },
        h('h1', { text: 'Qual conta você quer abrir?' }),
        h('p', { class: 'sub', text: algumConectado ? 'Clique na conta para abrir.' : 'Clique na conta e digite a senha.' }),
        h('div', { class: 'perfis-lista' }, circulos, mais)),
      h('footer', { class: 'perfis-rodape' }, icone('cadeado', 15), h('span', {
        text: algumConectado
          ? 'Contas marcadas "Conectado" abrem sem a senha neste computador. As outras pedem a senha. Seus dados ficam na nuvem e com backup aqui.'
          : 'A senha da conta é pedida sempre que ela é aberta. Seus dados ficam na nuvem e com backup neste computador.',
      }))));
    const f = focoUsuario && circulos.find((b) => b.dataset.usuario === focoUsuario);
    if (f) f.focus();
  }

  // Clique no círculo: com "Manter conectado" abre sozinho (passando pela nuvem); senão pede a senha.
  async function abrirCirculo(c, b, n) {
    if (!telaViva(n)) return;
    if (c.danificado) { caixaSenha(c, { aviso: MSG_DANIFICADA }); return; }
    if (!c.manterConectado) { caixaSenha(c); return; }
    const travar = (sim) => raiz.querySelectorAll('.perfil-circulo, .perfis-topo button').forEach((x) => { x.disabled = sim; });
    travar(true); b.classList.add('entrando');
    let est;
    try { est = await cc().entrarAutomatico({ usuario: c.usuario }); }
    catch (err) {
      if (!telaViva(n)) return;
      travar(false); b.classList.remove('entrando');
      const cod = err && err.codigo;
      if (cod === 'PRECISA_SENHA') {
        c.manterConectado = false; telaContas(c.usuario);
        caixaSenha(c, { aviso: 'Por segurança, digite a senha da conta de novo.' });
        return;
      }
      if (cod === 'SEM_INTERNET') {
        UI.avisoModal({ titulo: 'Sem internet', icone: 'nuvemOff', mensagem: UI.MSG_SEM_INTERNET_ABRIR, acoes: [{ texto: 'Tentar de novo', fn: () => abrirCirculo(c, b, n) }, { texto: 'Fechar', classe: 'btn-sec' }] });
        return;
      }
      if (cod === 'APARELHO_BLOQUEADO') {
        c.manterConectado = false; telaContas(c.usuario);
        UI.avisoModal({ titulo: 'Computador bloqueado', mensagem: UI.MSG_BLOQUEADO, perigo: true });
        return;
      }
      UI.avisoModal({ titulo: 'Não foi possível abrir a conta', mensagem: (err && err.message) || 'Tente de novo.' });
      return;
    }
    contaAberta(est);
  }

  function caixaSenha(c, op = {}) {
    const n = numTela;
    const erro = caixaErro();
    const bEntrar = botao({ texto: 'Abrir conta', icone: 'entrar', classe: 'btn-pri btn-grande', tipo: 'submit' });
    let m = null;
    const form = h('form', { class: 'form-senha-perfil', attrs: { novalidate: true } },
      h('div', { class: 'senha-perfil-topo' }, avatar(c.nome, 'avatar-g'), h('strong', { text: c.nome }), h('span', { text: '@' + c.usuario })),
      op.aviso ? h('p', { class: 'aviso-info' }, icone('info', 16), h('span', { text: op.aviso })) : null,
      campoSenha({ rotulo: 'Senha da conta', nome: 'senha', placeholder: 'Digite a senha' }),
      marcarManter(false),
      erro, bEntrar,
      h('div', { class: 'pin-links' }, h('button', {
        class: 'link link-peq', type: 'button', text: 'Esqueci minha senha',
        on: { click: () => { m.fechar(); telaEsqueci({ usuario: c.usuario, voltar: () => telaContas(c.usuario) }); } },
      })));
    m = abrirModal({ titulo: 'Abrir conta', largura: 'p', corpo: form, classe: 'modal-login' });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (bEntrar.disabled) return;
      const senha = form.senha.value;
      if (!senha) return mostrarErro(erro, 'Digite a senha.');
      mostrarErro(erro, ''); ocupado(bEntrar, true);
      await abrirConta(() => cc().entrar({ usuario: c.usuario, senha, manterConectado: form.manter.checked }), {
        n, usuario: c.usuario, erro, campoSenha: form.senha, modal: m, refazer: () => form.requestSubmit(),
        voltarParaCa: () => { telaContas(c.usuario); caixaSenha(c); },
      });
      ocupado(bEntrar, false);
    });
  }

  function escolherNovo() {
    const opc = (ic, t, d, fn) => h('button', { class: 'opcao', type: 'button', on: { click: () => { m.fechar(); fn(); } } },
      h('span', { class: 'opcao-ic' }, icone(ic, 22)), h('span', { class: 'opcao-txt' }, h('strong', { text: t }), h('span', { text: d })), icone('direita', 18, 'opcao-seta'));
    const m = abrirModal({
      titulo: 'Outra conta', icone: 'predio', largura: 'p',
      corpo: h('div', { class: 'opcoes' },
        opc('entrar', 'Entrar em outra conta', 'Já tenho usuário e senha.', () => telaLogin()),
        opc('usuarioMais', 'Criar conta nova', 'Para outra empresa ou outro negócio.', () => telaRegistro())),
    });
  }

  // ---------- Gerenciar contas deste computador ----------
  function gerenciarContas() {
    const lista = h('div', { class: 'gerenciar-lista' });
    let mudou = false, fechado = false;
    function desenhar() {
      limpar(lista);
      if (!contas.length) { lista.appendChild(estadoVazio({ icone: 'predio', titulo: 'Nenhuma conta neste computador' })); return; }
      contas.forEach((c) => {
        const bDesligar = c.manterConectado ? botao({
          texto: 'Desligar "Manter conectado"', icone: 'cadeado', classe: 'btn-sec btn-peq',
          aoClicar: async () => {
            ocupado(bDesligar, true);
            try { await cc().desligarManterConectado({ usuario: c.usuario }); c.manterConectado = false; mudou = true; toast('"Manter conectado" desligado. A senha será pedida ao abrir esta conta.'); desenhar(); }
            catch (err) { toast(err.message, 'erro'); ocupado(bDesligar, false); }
          },
        }) : null;
        lista.appendChild(h('div', { class: 'gerenciar-item' },
          avatar(c.nome),
          h('div', { class: 'gerenciar-nome' }, h('strong', { text: c.nome }), h('span', { text: '@' + c.usuario + (c.manterConectado ? ' · conectado neste computador' : '') })),
          bDesligar,
          botao({
            texto: 'Remover deste computador', icone: 'lixo', classe: 'btn-perigo-sec btn-peq',
            aoClicar: async () => {
              // QA 26: alterações que ainda não subiram (sem internet, conta fechada pela nuvem, pagamento vencido) só
              // existem aqui — "os dados continuam na nuvem" não vale para elas.
              const n = Number(c.pendentes) || 0;
              const aviso = n > 0
                ? `Atenção: ${n === 1 ? '1 alteração feita neste computador ainda não foi enviada' : n + ' alterações feitas neste computador ainda não foram enviadas'} para a nuvem e ${n === 1 ? 'vai sumir' : 'vão sumir'} daqui (ficam só no backup em Documentos). Para não perder, cancele, entre na conta com internet e espere enviar. `
                : 'A conta sai só deste computador: os dados continuam na nuvem e o backup em Documentos é mantido. ';
              const ok = await pedirSenha({
                titulo: 'Remover ' + c.nome, perigo: true, textoOk: 'Remover deste computador',
                mensagem: aviso + 'Digite a senha da conta para confirmar (precisa de internet).',
                acao: (senha) => cc().removerContaDoComputador({ usuario: c.usuario, senha }),
              });
              if (!ok) return;
              contas = contas.filter((x) => x !== c); mudou = true; toast('Conta removida deste computador.'); desenhar();
              if (fechado && UI.app.estado.fase === 'inicial') mostrar(raiz); // esta lista já foi fechada (Esc durante a remoção)
            },
          })));
      });
    }
    desenhar();
    abrirModal({
      titulo: 'Contas deste computador', subtitulo: 'Remova uma conta que não é mais usada aqui (a senha da conta é pedida) ou desligue o "Manter conectado".',
      icone: 'engrenagem', largura: 'm', corpo: lista,
      aoFechar: () => { fechado = true; if (mudou && UI.app.estado.fase === 'inicial') mostrar(raiz); },
    });
  }

  UI.telas = UI.telas || {};
  UI.telas.inicial = { mostrar };
})();
