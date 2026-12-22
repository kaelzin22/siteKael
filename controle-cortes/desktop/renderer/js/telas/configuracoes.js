// CONFIGURAÇÕES: Perfil, Segundo perfil, Backup, Computadores conectados, Assinatura.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, campoSenha, caixaErro, mostrarErro, toast, confirmar, fmtData, fmtDataHora, tempoAtras, selo, estadoVazio, carregando, avatar, fmtReal } = UI;
  const cc = () => window.cc;
  const RE_USUARIO = /^[A-Za-z0-9._-]{3,40}$/;
  const memoria = { secao: 'perfil' };

  const SECOES = [
    ['perfil', 'usuario', 'Perfil', 'Nome e senha'],
    ['segundo', 'usuarioMais', 'Segundo perfil', 'Outra pessoa na conta'],
    ['backup', 'salvar', 'Backup', 'Cópia de segurança'],
    ['computadores', 'notebook', 'Computadores', 'Aparelhos conectados'],
    ['assinatura', 'cartao', 'Assinatura', 'Mensalidade'],
  ];

  function render(alvo, ctx) {
    const conteudo = h('div', { class: 'config-conteudo' });
    const menu = h('nav', { class: 'config-menu' },
      h('div', { class: 'config-menu-perfil' }, avatar(ctx.login.perfil.nome, 'avatar-m'), h('div', null, h('strong', { text: ctx.login.perfil.nome }), h('span', { text: '@' + ctx.login.perfil.usuario }))),
      SECOES.map(([id, ic, t, d]) => h('button', { class: ['config-item', memoria.secao === id && 'ativo'], type: 'button', data: { secao: id } },
        h('span', { class: 'config-item-ic' }, icone(ic, 18)), h('span', { class: 'config-item-txt' }, h('strong', { text: t }), h('span', { text: d })))));
    limpar(alvo).append(
      h('div', { class: 'pagina-topo' }, h('div', null, h('h1', { text: 'Configurações' }), h('p', { class: 'sub', text: 'Seu perfil, backup, computadores e assinatura.' }))),
      h('div', { class: 'config' }, menu, conteudo));
    menu.querySelectorAll('.config-item').forEach((b) => b.addEventListener('click', () => {
      memoria.secao = b.dataset.secao;
      menu.querySelectorAll('.config-item').forEach((x) => x.classList.toggle('ativo', x === b));
      abrir();
    }));
    function abrir() { limpar(conteudo); ({ perfil, segundo, backup, computadores, assinatura })[memoria.secao](conteudo, ctx); }
    abrir();
  }

  const cartao = (titulo, desc, ...filhos) => h('section', { class: 'cartao config-cartao' },
    h('div', { class: 'config-cartao-topo' }, h('h2', { text: titulo }), desc ? h('p', { text: desc }) : null), ...filhos);

  // ---------- Perfil ----------
  function perfil(alvo, ctx) {
    const p = ctx.login.perfil;
    const eNome = caixaErro();
    const bNome = botao({ texto: 'Salvar nome', icone: 'salvar', classe: 'btn-pri', tipo: 'submit' });
    const fNome = h('form', { class: 'form-config', attrs: { novalidate: true } },
      h('div', { class: 'grade-2' },
        campo({ rotulo: 'Nome', nome: 'nome', valor: p.nome, attrs: { maxlength: 80 } }),
        campo({ rotulo: 'Usuário', nome: 'usuario', valor: p.usuario, dica: 'O usuário não pode ser alterado.', attrs: { readonly: true, tabindex: '-1' }, classe: 'so-leitura' })),
      eNome, h('div', { class: 'acoes-dir' }, bNome));
    fNome.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nome = fNome.nome.value.trim();
      if (!nome) return mostrarErro(eNome, 'Informe o nome.');
      mostrarErro(eNome, ''); ocupado(bNome, true);
      try { await cc().perfil.mudarNome(nome); p.nome = nome; UI.app.atualizarBarra(); toast('Nome atualizado.'); }
      catch (err) { mostrarErro(eNome, err.message); }
      finally { ocupado(bNome, false); }
    });

    const eSenha = caixaErro();
    const bSenha = botao({ texto: 'Mudar senha', icone: 'chave', classe: 'btn-pri', tipo: 'submit' });
    const fSenha = h('form', { class: 'form-config', attrs: { novalidate: true } },
      campoSenha({ rotulo: 'Senha atual', nome: 'atual', placeholder: 'Sua senha atual' }),
      h('div', { class: 'grade-2' },
        campoSenha({ rotulo: 'Nova senha', nome: 'nova', placeholder: 'Mínimo 6 caracteres', autocomplete: 'new-password' }),
        campoSenha({ rotulo: 'Confirmar nova senha', nome: 'nova2', placeholder: 'Repita a nova senha', autocomplete: 'new-password' })),
      eSenha, h('div', { class: 'acoes-dir' }, bSenha));
    fSenha.addEventListener('submit', async (e) => {
      e.preventDefault();
      const atual = fSenha.atual.value, nova = fSenha.nova.value, nova2 = fSenha.nova2.value;
      if (!atual) return mostrarErro(eSenha, 'Digite a senha atual.');
      if (nova.length < 6) return mostrarErro(eSenha, 'A nova senha precisa ter pelo menos 6 caracteres.');
      if (nova !== nova2) return mostrarErro(eSenha, 'A confirmação não é igual à nova senha.');
      if (nova === atual) return mostrarErro(eSenha, 'A nova senha é igual à atual.');
      mostrarErro(eSenha, ''); ocupado(bSenha, true);
      try { await cc().perfil.mudarSenha({ atual, nova }); fSenha.reset(); toast('Senha alterada. Outros computadores vão pedir a nova senha.'); }
      catch (err) { mostrarErro(eSenha, err.message); }
      finally { ocupado(bSenha, false); }
    });

    alvo.append(
      cartao('Seus dados', 'Como seu nome aparece no sistema e nos lançamentos.', fNome),
      cartao('Senha', 'Ao mudar a senha, os outros computadores conectados pedirão a nova senha.', fSenha));
  }

  // ---------- Segundo perfil ----------
  async function segundo(alvo, ctx) {
    const p = ctx.login.perfil;
    if (!p.dono) {
      alvo.append(cartao('Segundo perfil', null, h('div', { class: 'aviso-info' }, icone('info', 18), h('span', { text: 'Somente o dono da conta pode criar o segundo perfil.' }))));
      return;
    }
    const lista = h('div', { class: 'perfis-conta' });
    const area = h('div');
    alvo.append(cartao('Perfis da conta', 'Cada conta pode ter até 2 perfis: o seu e o de mais uma pessoa. Cada um entra com o próprio usuário e senha.', lista, area));

    let perfis = null;
    if (cc().perfil.listar) {
      lista.appendChild(carregando());
      try { perfis = await cc().perfil.listar(); } catch { perfis = null; }
      limpar(lista);
      (perfis || []).forEach((x) => lista.appendChild(h('div', { class: 'perfil-linha' }, avatar(x.nome),
        h('div', { class: 'perfil-linha-txt' }, h('strong', { text: x.nome }), h('span', { text: '@' + x.usuario })),
        x.dono ? selo('Dono', 'escuro') : selo('Segundo perfil', 'saiu'))));
    }
    if (perfis && perfis.length >= 2) {
      area.appendChild(h('div', { class: 'aviso-info' }, icone('info', 18), h('span', { text: 'Sua conta já tem 2 perfis, que é o máximo.' })));
      return;
    }
    const erro = caixaErro();
    const bCriar = botao({ texto: 'Criar segundo perfil', icone: 'usuarioMais', classe: 'btn-pri', tipo: 'submit' });
    const form = h('form', { class: 'form-config', attrs: { novalidate: true } },
      h('h3', { text: 'Novo perfil' }),
      h('div', { class: 'grade-2' },
        campo({ rotulo: 'Nome', nome: 'nome', placeholder: 'Nome da pessoa', attrs: { maxlength: 80 } }),
        campo({ rotulo: 'Usuário', nome: 'usuario', placeholder: 'ex.: joao.corte', attrs: { maxlength: 40 } })),
      h('div', { class: 'grade-2' },
        campoSenha({ rotulo: 'Senha', nome: 'senha', placeholder: 'Mínimo 6 caracteres', autocomplete: 'new-password' }),
        campoSenha({ rotulo: 'Confirmar senha', nome: 'senha2', placeholder: 'Repita a senha', autocomplete: 'new-password' })),
      erro, h('div', { class: 'acoes-dir' }, bCriar));
    area.appendChild(form);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nome = form.nome.value.trim(), usuario = form.usuario.value.trim(), senha = form.senha.value;
      if (!nome) return mostrarErro(erro, 'Informe o nome.');
      if (!RE_USUARIO.test(usuario)) return mostrarErro(erro, 'Usuário inválido: 3 a 40 caracteres (letras, números, ponto, hífen ou _).');
      if (senha.length < 6) return mostrarErro(erro, 'A senha precisa ter pelo menos 6 caracteres.');
      if (senha !== form.senha2.value) return mostrarErro(erro, 'As senhas não são iguais.');
      mostrarErro(erro, ''); ocupado(bCriar, true);
      try { await cc().perfil.criarSegundo({ nome, usuario, senha }); toast(`Perfil de ${nome} criado. Ele já pode entrar com @${usuario}.`); limpar(alvo); segundo(alvo, ctx); }
      catch (err) { mostrarErro(erro, err.message); }
      finally { ocupado(bCriar, false); }
    });
  }

  // ---------- Backup ----------
  async function backup(alvo) {
    const info = h('div', { class: 'backup-info' }, carregando());
    const bBaixar = botao({ texto: 'Baixar backup', icone: 'baixar', classe: 'btn-pri' });
    const bCarregar = botao({ texto: 'Carregar backup', icone: 'carregar', classe: 'btn-sec' });
    const bPasta = botao({ texto: 'Abrir pasta', icone: 'pasta', classe: 'btn-sec' });
    alvo.append(
      cartao('Backup', null,
        h('div', { class: 'aviso-info aviso-ok' }, icone('escudo', 20), h('div', null,
          h('strong', { text: 'O backup é automático.' }),
          h('span', { text: ' A cada alteração, o sistema grava uma cópia de segurança neste computador. Além disso, tudo fica guardado na nuvem. Use os botões abaixo só se quiser guardar uma cópia extra (pen drive, e-mail) ou restaurar uma cópia.' }))),
        info,
        h('div', { class: 'acoes-esq' }, bBaixar, bCarregar, bPasta)));

    async function atualizarInfo() {
      try {
        const i = await cc().backup.info();
        limpar(info).append(
          h('div', { class: 'info-linha' }, h('span', { class: 'rotulo-peq', text: 'Pasta do backup' }), h('code', { text: i.pasta || '—' })),
          h('div', { class: 'info-linha' }, h('span', { class: 'rotulo-peq', text: 'Arquivo' }), h('code', { text: i.arquivo || '—' })),
          h('div', { class: 'info-linha' }, h('span', { class: 'rotulo-peq', text: 'Último salvo' }), h('strong', { text: i.ultimoSalvo ? `${fmtDataHora(i.ultimoSalvo)} (${tempoAtras(i.ultimoSalvo)})` : 'Ainda não salvo' })));
      } catch (err) { limpar(info).appendChild(h('p', { class: 'msg-erro', text: err.message })); }
    }
    atualizarInfo();
    bBaixar.addEventListener('click', async () => {
      ocupado(bBaixar, true);
      try { const r = await cc().backup.baixar(); if (r !== false && !(r && r.cancelado)) toast(r && r.salvoEm ? 'Backup salvo em ' + r.salvoEm : 'Backup salvo.'); }
      catch (err) { toast(err.message, 'erro'); }
      finally { ocupado(bBaixar, false); }
    });
    bCarregar.addEventListener('click', async () => {
      const ok = await confirmar({ titulo: 'Carregar um backup?', mensagem: 'Os cortes do arquivo escolhido vão substituir os dados atuais deste perfil e depois serão enviados para a nuvem. Faça isso só se tiver certeza.', textoOk: 'Escolher arquivo', icone: 'carregar' });
      if (!ok) return;
      ocupado(bCarregar, true);
      try { const r = await cc().backup.carregar(); if (r !== false && !(r && r.cancelado)) { toast(r && r.cortes != null ? `Backup restaurado (${r.cortes} cortes).` : 'Backup restaurado.'); atualizarInfo(); } }
      catch (err) { toast(err.message, 'erro'); }
      finally { ocupado(bCarregar, false); }
    });
    bPasta.addEventListener('click', async () => { try { await cc().backup.abrirPasta(); } catch (err) { toast(err.message, 'erro'); } });
  }

  // ---------- Computadores ----------
  async function computadores(alvo) {
    const lista = h('div', { class: 'aparelhos' }, carregando());
    const cont = h('span', { class: 'contador' });
    alvo.append(cartao('Computadores conectados', 'Sua conta pode ficar conectada em até 3 computadores. Remova um que você não usa mais para liberar a vaga.', cont, lista));
    async function carregar() {
      let l;
      try { l = await cc().aparelhos.listar(); }
      catch (err) { limpar(lista).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar', texto: err.message })); return; }
      cont.textContent = `${l.length} de 3 computadores em uso`;
      cont.classList.toggle('cheio', l.length >= 3);
      limpar(lista);
      if (!l.length) { lista.appendChild(estadoVazio({ icone: 'notebook', titulo: 'Nenhum computador' })); return; }
      l.forEach((a) => {
        const bRem = a.atual ? null : botao({ texto: 'Remover', icone: 'lixo', classe: 'btn-perigo-sec btn-peq' });
        lista.appendChild(h('div', { class: ['aparelho', a.atual && 'atual'] },
          h('span', { class: 'aparelho-ic' }, icone('notebook', 22)),
          h('div', { class: 'aparelho-txt' }, h('strong', { text: a.nome || 'Computador' }), h('span', { text: 'Último acesso: ' + (a.ultimo_acesso ? `${fmtDataHora(a.ultimo_acesso)}` : '—') })),
          a.atual ? selo('Este computador', 'escuro') : bRem));
        if (bRem) bRem.addEventListener('click', async () => {
          const ok = await confirmar({ titulo: 'Desconectar computador?', mensagem: `"${a.nome}" vai sair da sua conta e precisará de usuário e senha para entrar de novo.`, textoOk: 'Desconectar', perigo: true });
          if (!ok) return;
          try { await cc().aparelhos.remover(a.id); toast('Computador desconectado.'); carregar(); }
          catch (err) { toast(err.message, 'erro'); }
        });
      });
    }
    carregar();
  }

  // ---------- Assinatura ----------
  async function assinatura(alvo, ctx) {
    if (ctx.login.perfil.super_admin) {
      alvo.append(cartao('Assinatura', null, h('div', { class: 'aviso-info' }, icone('coroa', 18), h('span', { text: 'Você é o administrador do sistema. Não há mensalidade para este perfil.' }))));
      return;
    }
    const corpo = h('div', { class: 'form-config' }, carregando());
    alvo.append(cartao('Assinatura', 'Situação da mensalidade da sua conta.', corpo));
    let e;
    try { e = await cc().pagamento.estado(); }
    catch (err) { e = { status: ctx.login.conta.status, pago_ate: ctx.login.conta.pago_ate }; }
    const NOMES = { pendente: 'Aguardando pagamento', ativa: 'Ativa', atrasada: 'Atrasada', cancelada: 'Cancelada' };
    const TIPOS = { pendente: 'aviso', ativa: 'estoque', atrasada: 'perigo', cancelada: 'saiu' };
    limpar(corpo).append(
      h('div', { class: 'assin-grade' },
        h('div', { class: 'info' }, h('span', { class: 'rotulo-peq', text: 'Situação' }), selo(NOMES[e.status] || e.status || '—', TIPOS[e.status] || 'saiu')),
        h('div', { class: 'info' }, h('span', { class: 'rotulo-peq', text: 'Pago até' }), h('strong', { text: e.pago_ate ? fmtData(e.pago_ate) : '—' })),
        h('div', { class: 'info' }, h('span', { class: 'rotulo-peq', text: 'Mensalidade' }), h('strong', { text: e.valor_centavos ? fmtReal(e.valor_centavos) : '—' }))),
      h('p', { class: 'dica', text: 'Sem internet, o sistema continua funcionando até 3 dias depois da data "pago até".' }),
      h('div', { class: 'acoes-esq' }, botao({ texto: 'Ir para pagamento', icone: 'cartao', classe: 'btn-pri', aoClicar: () => UI.app.mostrarPagamento({ podeVoltar: true }) })));
  }

  UI.telas.configuracoes = { render };
})();
