// Tela inicial: registro, login, círculos de perfis e gerenciamento de perfis deste computador.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, campoSenha, caixaErro, mostrarErro, avatar, toast, abrirModal, pedirSenha, chave, carregando } = UI;
  const cc = () => window.cc;
  const RE_USUARIO = /^[A-Za-z0-9._-]{3,40}$/;

  let raiz = null;

  async function mostrar(alvo) {
    raiz = alvo;
    limpar(raiz).appendChild(h('div', { class: 'tela-cheia centro' }, carregando('Abrindo...')));
    let perfis = [];
    try { perfis = await cc().perfisSalvos(); } catch (e) { toast(e.message, 'erro'); }
    if (perfis.length) telaPerfis(perfis); else telaRegistro({ podeVoltar: false });
  }

  // ---------- Lado escuro (marca) usado no registro/login ----------
  function ladoMarca() {
    const item = (ic, t, d) => h('li', null, h('span', { class: 'marca-item-ic' }, icone(ic, 18)), h('div', null, h('strong', { text: t }), h('span', { text: d })));
    return h('aside', { class: 'auth-lado' },
      h('div', { class: 'marca' }, h('span', { class: 'marca-ic' }, icone('tesoura', 22)), h('span', { class: 'marca-nome', text: 'Controle de Cortes' })),
      h('div', { class: 'auth-lado-meio' },
        h('h1', { text: 'Seus cortes organizados, do lançamento à retirada.' }),
        h('ul', { class: 'marca-lista' },
          item('nuvem', 'Salvo na nuvem', 'Acesse os mesmos registros em até 3 computadores.'),
          item('nuvemOff', 'Funciona sem internet', 'Continue lançando; tudo sincroniza quando a conexão voltar.'),
          item('escudo', 'Backup automático', 'Uma cópia de segurança é gravada neste computador a cada alteração.'))),
      h('p', { class: 'auth-lado-rodape', text: 'Versão para computador' }));
  }

  function moldura(conteudo) {
    limpar(raiz).appendChild(h('div', { class: 'tela-auth' }, ladoMarca(), h('main', { class: 'auth-principal' }, conteudo)));
    const f = raiz.querySelector('.auth-principal input'); if (f) f.focus();
  }

  // ---------- Registro ----------
  function telaRegistro({ podeVoltar }) {
    const erro = caixaErro();
    const bCriar = botao({ texto: 'Criar conta', icone: 'usuarioMais', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const form = h('form', { class: 'form-auth', attrs: { novalidate: true } },
      campo({ rotulo: 'Nome', nome: 'nome', placeholder: 'Seu nome ou o nome da empresa', attrs: { maxlength: 80, autocomplete: 'name' } }),
      campo({ rotulo: 'Usuário', nome: 'usuario', placeholder: 'ex.: maria.costura', dica: 'Usado para entrar. Letras, números, ponto, hífen ou _ (3 a 40).', attrs: { maxlength: 40, autocapitalize: 'none' } }),
      h('div', { class: 'grade-2' },
        campoSenha({ rotulo: 'Senha', nome: 'senha', placeholder: 'Mínimo 6 caracteres', autocomplete: 'new-password' }),
        campoSenha({ rotulo: 'Confirmar senha', nome: 'senha2', placeholder: 'Repita a senha', autocomplete: 'new-password' })),
      erro, bCriar,
      h('p', { class: 'auth-troca' }, h('span', { text: 'Já tem uma conta? ' }), h('button', { class: 'link', type: 'button', text: 'Já tenho conta', on: { click: () => telaLogin({ podeVoltar }) } })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form));
      d.nome = d.nome.trim(); d.usuario = d.usuario.trim();
      if (!d.nome) return mostrarErro(erro, 'Informe o nome.');
      if (!RE_USUARIO.test(d.usuario)) return mostrarErro(erro, 'Usuário inválido: use 3 a 40 caracteres (letras, números, ponto, hífen ou _), sem espaços.');
      if (d.senha.length < 6) return mostrarErro(erro, 'A senha precisa ter pelo menos 6 caracteres.');
      if (d.senha !== d.senha2) return mostrarErro(erro, 'As senhas não são iguais. Digite de novo.');
      mostrarErro(erro, ''); ocupado(bCriar, true);
      try {
        const est = await cc().registrar({ nome: d.nome, usuario: d.usuario, senha: d.senha });
        toast('Conta criada. Bem-vindo(a)!');
        UI.app.aposLogin(est, { novaConta: true });
      } catch (err) { mostrarErro(erro, err.message); }
      finally { ocupado(bCriar, false); }
    });
    moldura(h('div', { class: 'auth-cartao' },
      podeVoltar ? voltar() : null,
      h('h2', { text: 'Criar conta' }),
      h('p', { class: 'sub', text: 'Primeiro acesso? Crie seu usuário para começar a usar o sistema.' }),
      form));
  }

  // ---------- Login com usuário + senha ----------
  function telaLogin({ podeVoltar }) {
    const erro = caixaErro();
    const bEntrar = botao({ texto: 'Entrar', icone: 'entrar', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const manter = h('input', { type: 'checkbox', name: 'manter' });
    const form = h('form', { class: 'form-auth', attrs: { novalidate: true } },
      campo({ rotulo: 'Usuário', nome: 'usuario', placeholder: 'Seu usuário', attrs: { autocapitalize: 'none', autocomplete: 'username' } }),
      campoSenha({ rotulo: 'Senha', nome: 'senha', placeholder: 'Sua senha' }),
      h('label', { class: 'check' }, manter, h('span', { class: 'check-caixa' }, icone('check', 13)), h('span', { text: 'Manter conectado neste computador' })),
      erro, bEntrar,
      h('p', { class: 'auth-troca' }, h('span', { text: 'Ainda não tem conta? ' }), h('button', { class: 'link', type: 'button', text: 'Criar conta', on: { click: () => telaRegistro({ podeVoltar }) } })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const usuario = form.usuario.value.trim(), senha = form.senha.value;
      if (!usuario || !senha) return mostrarErro(erro, 'Preencha usuário e senha.');
      mostrarErro(erro, ''); ocupado(bEntrar, true);
      try { UI.app.aposLogin(await cc().entrar({ usuario, senha, manterConectado: manter.checked })); }
      catch (err) { mostrarErro(erro, err.message); form.senha.select(); }
      finally { ocupado(bEntrar, false); }
    });
    moldura(h('div', { class: 'auth-cartao' },
      podeVoltar ? voltar() : null,
      h('h2', { text: 'Entrar' }),
      h('p', { class: 'sub', text: 'Use o usuário e a senha da sua conta.' }),
      form));
  }

  function voltar() {
    return h('button', { class: 'link link-voltar', type: 'button', on: { click: () => mostrar(raiz) } }, icone('voltar', 16), h('span', { text: 'Voltar aos perfis' }));
  }

  // ---------- Círculos de perfis ----------
  function telaPerfis(perfis) {
    const circulos = perfis.map((p) => h('button', { class: 'perfil-circulo', type: 'button', title: 'Entrar como ' + p.nome, on: { click: () => clicarPerfil(p) } },
      h('span', { class: 'perfil-bola' }, h('span', { text: UI.iniciais(p.nome) }), p.manterConectado ? h('span', { class: 'perfil-conectado', title: 'Conectado automaticamente' }, icone('check', 12)) : null),
      h('span', { class: 'perfil-nome', text: p.nome }),
      h('span', { class: 'perfil-usuario', text: '@' + p.usuario })));
    const mais = h('button', { class: 'perfil-circulo perfil-mais', type: 'button', title: 'Criar conta ou entrar com outro perfil', on: { click: escolherNovo } },
      h('span', { class: 'perfil-bola' }, icone('mais', 34)),
      h('span', { class: 'perfil-nome', text: 'Adicionar' }),
      h('span', { class: 'perfil-usuario', text: 'novo perfil' }));
    limpar(raiz).appendChild(h('div', { class: 'tela-perfis' },
      h('header', { class: 'perfis-topo' },
        h('div', { class: 'marca marca-escura' }, h('span', { class: 'marca-ic' }, icone('tesoura', 20)), h('span', { class: 'marca-nome', text: 'Controle de Cortes' })),
        h('button', { class: 'btn btn-sec', type: 'button', on: { click: () => gerenciarPerfis(perfis) } }, icone('engrenagem', 19), h('span', { text: 'Gerenciar perfis' }))),
      h('main', { class: 'perfis-meio' },
        h('h1', { text: 'Quem está usando?' }),
        h('p', { class: 'sub', text: 'Escolha seu perfil para entrar.' }),
        h('div', { class: 'perfis-lista' }, circulos, mais)),
      h('footer', { class: 'perfis-rodape' }, icone('escudo', 15), h('span', { text: 'Perfis já usados neste computador. Seus dados ficam salvos na nuvem e com backup local.' }))));
  }

  async function clicarPerfil(p) {
    if (p.manterConectado) {
      const bola = [...raiz.querySelectorAll('.perfil-circulo')].find((b) => b.title === 'Entrar como ' + p.nome);
      if (bola) bola.classList.add('entrando');
      try { return UI.app.aposLogin(await cc().entrarAutomatico(p.usuario)); }
      catch (err) {
        if (bola) bola.classList.remove('entrando');
        if (err.codigo !== 'PRECISA_SENHA') toast(err.message, 'erro');
      }
    }
    caixaSenha(p);
  }

  function caixaSenha(p) {
    const erro = caixaErro();
    const manter = h('input', { type: 'checkbox', name: 'manter' });
    const bEntrar = botao({ texto: 'Entrar', icone: 'entrar', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const cs = campoSenha({ rotulo: 'Senha', nome: 'senha', placeholder: 'Digite sua senha' });
    const form = h('form', { class: 'form-senha-perfil', attrs: { novalidate: true } },
      h('div', { class: 'senha-perfil-topo' }, avatar(p.nome, 'avatar-g'), h('strong', { text: p.nome }), h('span', { text: '@' + p.usuario })),
      cs,
      h('label', { class: 'check' }, manter, h('span', { class: 'check-caixa' }, icone('check', 13)), h('span', { text: 'Manter conectado' })),
      erro, bEntrar);
    const m = abrirModal({ titulo: 'Entrar', largura: 'p', corpo: form, classe: 'modal-login' });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const senha = form.senha.value;
      if (!senha) return mostrarErro(erro, 'Digite a senha.');
      mostrarErro(erro, ''); ocupado(bEntrar, true);
      try { const est = await cc().entrar({ usuario: p.usuario, senha, manterConectado: manter.checked }); m.fechar(); UI.app.aposLogin(est); }
      catch (err) { mostrarErro(erro, err.message); form.senha.select(); }
      finally { ocupado(bEntrar, false); }
    });
  }

  function escolherNovo() {
    const opc = (ic, t, d, fn) => h('button', { class: 'opcao', type: 'button', on: { click: () => { m.fechar(); fn(); } } },
      h('span', { class: 'opcao-ic' }, icone(ic, 22)), h('span', { class: 'opcao-txt' }, h('strong', { text: t }), h('span', { text: d })), icone('direita', 18, 'opcao-seta'));
    const m = abrirModal({
      titulo: 'Adicionar perfil', icone: 'usuarioMais', largura: 'p',
      corpo: h('div', { class: 'opcoes' },
        opc('usuarioMais', 'Criar conta nova', 'Primeira vez usando o sistema.', () => telaRegistro({ podeVoltar: true })),
        opc('entrar', 'Entrar com conta existente', 'Já tenho usuário e senha.', () => telaLogin({ podeVoltar: true }))),
    });
  }

  // ---------- Gerenciar perfis deste computador ----------
  function gerenciarPerfis(perfis) {
    const lista = h('div', { class: 'gerenciar-lista' });
    function desenhar() {
      limpar(lista);
      if (!perfis.length) { lista.appendChild(UI.estadoVazio({ icone: 'usuario', titulo: 'Nenhum perfil neste computador' })); return; }
      perfis.forEach((p) => {
        lista.appendChild(h('div', { class: 'gerenciar-item' },
          avatar(p.nome),
          h('div', { class: 'gerenciar-nome' }, h('strong', { text: p.nome }), h('span', { text: '@' + p.usuario })),
          h('div', { class: 'gerenciar-manter' },
            h('span', { text: 'Manter conectado' }),
            chave({
              ligado: p.manterConectado, rotulo: 'Manter conectado ' + p.nome,
              aoMudar: async (v, inp) => {
                try { await cc().definirManterConectado({ usuario: p.usuario, valor: v }); p.manterConectado = v; toast(v ? 'Manter conectado ligado.' : 'Manter conectado desligado. Será pedida a senha.'); }
                catch (err) { inp.checked = !v; toast(err.message, 'erro'); }
              },
            })),
          botao({
            texto: 'Remover', icone: 'lixo', classe: 'btn-perigo-sec btn-peq',
            aoClicar: async () => {
              const ok = await pedirSenha({
                titulo: 'Remover ' + p.nome, perigo: true, textoOk: 'Remover deste computador',
                mensagem: 'O perfil sai só deste computador (os dados continuam na nuvem). Digite a senha de ' + p.nome + ' para confirmar.',
                acao: (senha) => cc().removerPerfilDoComputador({ usuario: p.usuario, senha }),
              });
              if (ok) { perfis = perfis.filter((x) => x !== p); toast('Perfil removido deste computador.'); desenhar(); }
            },
          })));
      });
    }
    desenhar();
    abrirModal({
      titulo: 'Gerenciar perfis deste computador', subtitulo: 'Ligue ou desligue o acesso sem senha, ou remova perfis deste computador.',
      icone: 'engrenagem', largura: 'm', corpo: lista,
      aoFechar: () => mostrar(raiz),
    });
  }

  UI.telas = UI.telas || {};
  UI.telas.inicial = { mostrar };
})();
