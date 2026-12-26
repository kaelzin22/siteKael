// Tela inicial (v3): contas deste computador (círculos com o nome da conta), criar conta, entrar,
// senha pedida SEMPRE ao abrir a conta (não existe "manter conectado") e gerenciar contas deste computador.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, campoSenha, caixaErro, mostrarErro, avatar, toast, abrirModal, pedirSenha, carregando, estadoVazio } = UI;
  const cc = () => window.cc;
  const RE_USUARIO = /^[A-Za-z0-9._-]{3,40}$/;

  let raiz = null;
  let contas = [];

  async function mostrar(alvo) {
    raiz = alvo;
    limpar(raiz).appendChild(h('div', { class: 'tela-cheia centro' }, carregando('Abrindo...')));
    contas = [];
    try { contas = (await cc().contasSalvas()) || []; } catch (e) { toast(e.message, 'erro'); }
    if (UI.app.estado.fase !== 'inicial') return;
    if (contas.length) telaContas(); else telaBoasVindas();
  }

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
          passo(1, 'Abra o programa em um dos computadores que já estão conectados.'),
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

  function moldura(conteudo) {
    limpar(raiz).appendChild(h('div', { class: 'tela-auth' }, ladoMarca(), h('main', { class: 'auth-principal' }, conteudo)));
    const f = raiz.querySelector('.auth-principal input'); if (f) f.focus();
  }

  function voltar(texto, fn) {
    return h('button', { class: 'link link-voltar', type: 'button', on: { click: fn } }, icone('voltar', 16), h('span', { text: texto }));
  }
  const voltarPadrao = () => (contas.length ? voltar('Voltar às contas', telaContas) : voltar('Voltar', telaBoasVindas));

  // ---------- Sem contas: escolher Criar conta ou Entrar ----------
  function telaBoasVindas() {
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

  // ---------- Criar conta ----------
  function telaRegistro() {
    const erro = caixaErro();
    const bCriar = botao({ texto: 'Criar conta e continuar', icone: 'usuarioMais', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const form = h('form', { class: 'form-auth', attrs: { novalidate: true } },
      campo({ rotulo: 'Nome da conta', nome: 'nome', placeholder: 'Ex.: Lavanderia Boa Esperança', dica: 'Nome da empresa. Aparece no círculo da tela inicial.', attrs: { maxlength: 80, autocomplete: 'organization' } }),
      campo({ rotulo: 'Usuário', nome: 'usuario', placeholder: 'Ex.: boaesperanca', dica: 'Usado para entrar. Letras, números, ponto, hífen ou _ (3 a 40), sem espaços.', attrs: { maxlength: 40, autocapitalize: 'none', autocomplete: 'username' } }),
      h('div', { class: 'grade-2' },
        campoSenha({ rotulo: 'Senha', nome: 'senha', placeholder: 'Mínimo 6 caracteres', autocomplete: 'new-password' }),
        campoSenha({ rotulo: 'Confirmar senha', nome: 'senha2', placeholder: 'Repita a senha', autocomplete: 'new-password' })),
      erro, bCriar,
      h('p', { class: 'auth-troca' }, h('span', { text: 'Já tem uma conta? ' }), h('button', { class: 'link', type: 'button', text: 'Entrar', on: { click: () => telaLogin() } })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form));
      d.nome = d.nome.trim(); d.usuario = d.usuario.trim();
      if (!UI.temTexto(d.nome)) { mostrarErro(erro, 'Informe o nome da conta.'); return form.nome.focus(); }
      if (!RE_USUARIO.test(d.usuario)) { mostrarErro(erro, 'Usuário inválido: use 3 a 40 caracteres (letras, números, ponto, hífen ou _), sem espaços.'); return form.usuario.focus(); }
      if (d.senha.length < 6) { mostrarErro(erro, 'A senha precisa ter pelo menos 6 caracteres.'); return form.senha.focus(); }
      if (d.senha !== d.senha2) { mostrarErro(erro, 'As senhas não são iguais. Digite de novo.'); return form.senha2.focus(); }
      mostrarErro(erro, ''); ocupado(bCriar, true);
      try {
        const est = await cc().registrar({ nome: d.nome, usuario: d.usuario, senha: d.senha });
        toast('Conta criada. Agora ative a assinatura.');
        UI.app.aposAbrirConta(est, { novaConta: true });
      } catch (err) { mostrarErro(erro, err.message); }
      finally { ocupado(bCriar, false); }
    });
    moldura(h('div', { class: 'auth-cartao' },
      voltarPadrao(),
      h('h2', { text: 'Criar conta' }),
      h('p', { class: 'sub', text: 'Crie a conta da empresa. Depois do pagamento, você cria os perfis de quem vai usar.' }),
      form));
  }

  // ---------- Entrar com usuário + senha ----------
  function telaLogin() {
    const erro = caixaErro();
    const bEntrar = botao({ texto: 'Entrar', icone: 'entrar', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const form = h('form', { class: 'form-auth', attrs: { novalidate: true } },
      campo({ rotulo: 'Usuário da conta', nome: 'usuario', placeholder: 'Ex.: boaesperanca', attrs: { autocapitalize: 'none', autocomplete: 'username', maxlength: 40 } }),
      campoSenha({ rotulo: 'Senha', nome: 'senha', placeholder: 'Senha da conta' }),
      erro, bEntrar,
      h('p', { class: 'auth-troca' }, h('span', { text: 'Ainda não tem conta? ' }), h('button', { class: 'link', type: 'button', text: 'Criar conta', on: { click: () => telaRegistro() } })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const usuario = form.usuario.value.trim(), senha = form.senha.value;
      if (!usuario || !senha) return mostrarErro(erro, 'Preencha usuário e senha.');
      mostrarErro(erro, ''); ocupado(bEntrar, true);
      try { UI.app.aposAbrirConta(await cc().entrar({ usuario, senha })); }
      catch (err) { if (err.codigo === 'LIMITE_APARELHOS') { mostrarErro(erro, ''); avisoLimiteComputadores(); return; } mostrarErro(erro, err.message); form.senha.select(); }
      finally { ocupado(bEntrar, false); }
    });
    moldura(h('div', { class: 'auth-cartao' },
      voltarPadrao(),
      h('h2', { text: 'Entrar' }),
      h('p', { class: 'sub', text: 'Use o usuário e a senha da conta da empresa.' }),
      form));
  }

  // ---------- Círculos das contas ----------
  function telaContas() {
    const circulos = contas.map((c) => h('button', { class: 'perfil-circulo', type: 'button', title: 'Abrir ' + c.nome, data: { usuario: c.usuario }, on: { click: () => caixaSenha(c) } },
      h('span', { class: 'perfil-bola' }, h('span', { text: UI.iniciais(c.nome) })),
      h('span', { class: 'perfil-nome', text: c.nome }),
      h('span', { class: 'perfil-usuario', text: '@' + c.usuario })));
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
        h('p', { class: 'sub', text: 'Clique na conta e digite a senha.' }),
        h('div', { class: 'perfis-lista' }, circulos, mais)),
      h('footer', { class: 'perfis-rodape' }, icone('cadeado', 15), h('span', { text: 'A senha da conta é pedida sempre que ela é aberta. Seus dados ficam na nuvem e com backup neste computador.' }))));
  }

  function caixaSenha(c) {
    const erro = caixaErro();
    const bEntrar = botao({ texto: 'Abrir conta', icone: 'entrar', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const form = h('form', { class: 'form-senha-perfil', attrs: { novalidate: true } },
      h('div', { class: 'senha-perfil-topo' }, avatar(c.nome, 'avatar-g'), h('strong', { text: c.nome }), h('span', { text: '@' + c.usuario })),
      campoSenha({ rotulo: 'Senha da conta', nome: 'senha', placeholder: 'Digite a senha' }),
      erro, bEntrar);
    const m = abrirModal({ titulo: 'Abrir conta', largura: 'p', corpo: form, classe: 'modal-login' });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const senha = form.senha.value;
      if (!senha) return mostrarErro(erro, 'Digite a senha.');
      mostrarErro(erro, ''); ocupado(bEntrar, true);
      try { const est = await cc().entrar({ usuario: c.usuario, senha }); m.fechar(); UI.app.aposAbrirConta(est); }
      catch (err) { if (err.codigo === 'LIMITE_APARELHOS') { m.fechar(); avisoLimiteComputadores(); return; } mostrarErro(erro, err.message); form.senha.select(); }
      finally { ocupado(bEntrar, false); }
    });
  }

  function escolherNovo() {
    const opc = (ic, t, d, fn) => h('button', { class: 'opcao', type: 'button', on: { click: () => { m.fechar(); fn(); } } },
      h('span', { class: 'opcao-ic' }, icone(ic, 22)), h('span', { class: 'opcao-txt' }, h('strong', { text: t }), h('span', { text: d })), icone('direita', 18, 'opcao-seta'));
    const m = abrirModal({
      titulo: 'Outra conta', icone: 'predio', largura: 'p',
      corpo: h('div', { class: 'opcoes' },
        opc('entrar', 'Entrar em outra conta', 'Já tenho usuário e senha.', telaLogin),
        opc('usuarioMais', 'Criar conta nova', 'Para outra empresa ou outro negócio.', telaRegistro)),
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
        lista.appendChild(h('div', { class: 'gerenciar-item' },
          avatar(c.nome),
          h('div', { class: 'gerenciar-nome' }, h('strong', { text: c.nome }), h('span', { text: '@' + c.usuario })),
          botao({
            texto: 'Remover deste computador', icone: 'lixo', classe: 'btn-perigo-sec btn-peq',
            aoClicar: async () => {
              const ok = await pedirSenha({
                titulo: 'Remover ' + c.nome, perigo: true, textoOk: 'Remover deste computador',
                mensagem: 'A conta sai só deste computador: os dados continuam na nuvem e o backup em Documentos é mantido. Digite a senha da conta para confirmar.',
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
      titulo: 'Contas deste computador', subtitulo: 'Remova uma conta que não é mais usada aqui. A senha da conta é pedida.',
      icone: 'engrenagem', largura: 'm', corpo: lista,
      aoFechar: () => { fechado = true; if (mudou && UI.app.estado.fase === 'inicial') mostrar(raiz); },
    });
  }

  UI.telas = UI.telas || {};
  UI.telas.inicial = { mostrar };
})();
