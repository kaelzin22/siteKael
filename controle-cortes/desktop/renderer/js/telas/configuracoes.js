// CONFIGURAÇÕES (v3): Conta, Perfis, Backup, Computadores conectados, Assinatura.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, campoSenha, caixaErro, mostrarErro, toast, confirmar, fmtData, fmtDataHora, tempoAtras, selo, estadoVazio, carregando, avatar, fmtReal } = UI;
  const cc = () => window.cc;
  const memoria = { secao: 'conta' };

  const SECOES = [
    ['conta', 'predio', 'Conta', 'Nome da conta e senha'],
    ['perfis', 'pessoas', 'Perfis', 'Quem usa a conta (até 3)'],
    ['backup', 'salvar', 'Backup', 'Cópia de segurança'],
    ['computadores', 'notebook', 'Computadores', 'Onde a conta está aberta'],
    ['assinatura', 'cartao', 'Assinatura', 'Mensalidade e pagamentos'],
  ];

  function render(alvo, ctx) {
    const login = ctx.login;
    // A seção aberta da última vez é desta conta: outra conta aberta na mesma janela começa em "Conta".
    const contaId = login && login.conta ? login.conta.id || login.conta.usuario : null;
    if (memoria.conta !== contaId) { memoria.conta = contaId; memoria.secao = 'conta'; }
    const conteudo = h('div', { class: 'config-conteudo' });
    const cabConta = h('div', { class: 'config-menu-perfil' });
    function desenharCab() {
      limpar(cabConta).append(avatar(login.conta.nome, 'avatar-m avatar-conta'),
        h('div', null, h('strong', { text: login.conta.nome }), h('span', { text: '@' + login.conta.usuario })));
    }
    desenharCab();
    const menu = h('nav', { class: 'config-menu' }, cabConta,
      SECOES.map(([id, ic, t, d]) => h('button', { class: ['config-item', memoria.secao === id && 'ativo'], type: 'button', data: { secao: id } },
        h('span', { class: 'config-item-ic' }, icone(ic, 18)), h('span', { class: 'config-item-txt' }, h('strong', { text: t }), h('span', { text: d })))));
    limpar(alvo).append(
      h('div', { class: 'pagina-topo' }, h('div', null, h('h1', { text: 'Configurações' }), h('p', { class: 'sub', text: 'Conta, perfis, backup, computadores e assinatura.' }))),
      h('div', { class: 'config' }, menu, conteudo));
    menu.querySelectorAll('.config-item').forEach((b) => b.addEventListener('click', () => {
      memoria.secao = b.dataset.secao;
      menu.querySelectorAll('.config-item').forEach((x) => x.classList.toggle('ativo', x === b));
      abrir();
    }));
    // Assinatura aberta sem internet: carrega de novo quando a sincronização voltar a funcionar (antes ficava com o
    // histórico vazio, "Nenhum pagamento ainda", até sair e voltar). Na 2ª tentativa sem sucesso não repete o aviso.
    let assinaturaFalhou = false, repetindo = false;
    const ctx2 = { ...ctx, desenharCab, assinaturaFalhou: () => { assinaturaFalhou = true; }, avisarErro: () => !repetindo };
    let secao = null; // o que a seção aberta devolveu (ex.: conta → {contaMudou})
    function abrir() { assinaturaFalhou = false; limpar(conteudo); secao = ({ conta, perfis, backup, computadores, assinatura })[memoria.secao](conteudo, ctx2); }
    abrir();
    // A conta mudou em outro lugar (chegou pela sincronização: admin deu +1 mês, pagamento caiu, nome trocado em outro
    // computador): o cabeçalho e a seção aberta não podem ficar com o valor antigo — "Salvar nome" com o nome antigo
    // ainda no campo desfazia a mudança do outro computador.
    function contaMudou() {
      if (!alvo.isConnected) return;
      desenharCab();
      if (memoria.secao === 'assinatura') abrir();
      else if (secao && typeof secao.contaMudou === 'function') secao.contaMudou();
    }
    // Perfil criado/renomeado/excluído em outro computador: a lista de Perfis aberta acompanha.
    function perfisMudaram() {
      if (alvo.isConnected && secao && typeof secao.perfisMudaram === 'function') secao.perfisMudaram();
    }
    // Fim de uma sincronização: a seção que mostra dados só da nuvem (Computadores) se atualiza.
    function sincronizou() {
      if (alvo.isConnected && memoria.secao === 'assinatura' && assinaturaFalhou) { repetindo = true; abrir(); repetindo = false; return; }
      if (alvo.isConnected && secao && typeof secao.sincronizou === 'function') secao.sincronizou();
    }
    return { contaMudou, perfisMudaram, sincronizou };
  }

  const cartao = (titulo, desc, ...filhos) => h('section', { class: 'cartao config-cartao' },
    h('div', { class: 'config-cartao-topo' }, h('h2', { text: titulo }), desc ? h('p', { text: desc }) : null), ...filhos);

  // ---------- Conta ----------
  function conta(alvo, ctx) {
    const c = ctx.login.conta;
    let nomeMostrado = c.nome; // o que está no campo sem a pessoa ter mexido
    const eNome = caixaErro();
    const bNome = botao({ texto: 'Salvar nome', icone: 'salvar', classe: 'btn-pri', tipo: 'submit' });
    const fNome = h('form', { class: 'form-config', attrs: { novalidate: true } },
      h('div', { class: 'grade-2' },
        campo({ rotulo: 'Nome da conta', nome: 'nome', valor: c.nome, placeholder: 'Ex.: Lavanderia Boa Esperança', attrs: { maxlength: 80 } }),
        campo({ rotulo: 'Usuário da conta', nome: 'usuario', valor: c.usuario, dica: 'O usuário (login) não pode ser alterado.', attrs: { readonly: true, tabindex: '-1' }, classe: 'so-leitura' })),
      eNome, h('div', { class: 'acoes-dir' }, bNome));
    fNome.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nome = fNome.nome.value.trim();
      if (!UI.temTexto(nome)) return mostrarErro(eNome, 'Informe o nome da conta.');
      if (nome === c.nome) return mostrarErro(eNome, 'O nome é o mesmo de antes.');
      mostrarErro(eNome, ''); ocupado(bNome, true);
      try {
        await cc().conta.mudarNome(nome);
        c.nome = nome; nomeMostrado = nome; UI.app.atualizarLogin(); ctx.desenharCab();
        toast('Nome da conta atualizado.');
      } catch (err) { if (!UI.app.tratarErro(err, true)) mostrarErro(eNome, err.message); }
      finally { ocupado(bNome, false); }
    });

    const eSenha = caixaErro();
    const bSenha = botao({ texto: 'Mudar senha', icone: 'chave', classe: 'btn-pri', tipo: 'submit' });
    const fSenha = h('form', { class: 'form-config', attrs: { novalidate: true } },
      campoSenha({ rotulo: 'Senha atual', nome: 'atual', placeholder: 'Senha atual da conta' }),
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
      try { await cc().conta.mudarSenha({ atual, nova }); fSenha.reset(); toast('Senha da conta alterada. Use a nova senha para abrir a conta.'); }
      catch (err) { if (!UI.app.tratarErro(err, true)) mostrarErro(eSenha, err.message); }
      finally { ocupado(bSenha, false); }
    });

    alvo.append(
      cartao('Dados da conta', 'O nome da conta aparece no círculo da tela inicial e no topo do sistema.', fNome),
      cartao('Senha da conta', 'É pedida sempre que a conta é aberta, em qualquer computador. Ao mudar, os outros computadores pedirão a nova senha.', fSenha));
    return {
      // Nome trocado em outro computador: o campo acompanha, a menos que a pessoa esteja editando.
      contaMudou() {
        if (c.nome === nomeMostrado) return;
        if (fNome.nome.value === nomeMostrado) { fNome.nome.value = c.nome; mostrarErro(eNome, ''); }
        nomeMostrado = c.nome;
      },
    };
  }

  // ---------- Perfis ----------
  function perfis(alvo, ctx) {
    const LIM = UI.telas.perfis.LIMITE;
    const lista = h('div', { class: 'perfis-conta' }, carregando());
    const cont = h('span', { class: 'contador' });
    const area = h('div', { class: 'perfis-acoes' });
    alvo.append(cartao('Perfis da conta', `Cada pessoa que usa a conta tem um perfil (até ${LIM}). Perfis não têm senha: a senha é só da conta.`,
      cont, lista, area,
      h('div', { class: 'aviso-info' }, icone('info', 18), h('span', { text: 'Excluir um perfil não apaga nenhum registro: os lançamentos e baixas continuam mostrando o nome de quem fez.' }))));

    async function carregar() {
      let l;
      try { l = await cc().perfis.listar(); }
      catch (err) { if (!UI.app.tratarErro(err, true)) limpar(lista).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar', texto: err.message })); return; }
      const atualId = ctx.login.perfilAtual && ctx.login.perfilAtual.id;
      UI.app.estado.login.perfis = l.map((p) => ({ id: p.id, nome: p.nome }));
      cont.textContent = `${l.length} de ${LIM} perfis`;
      cont.classList.toggle('cheio', l.length >= LIM);
      const devolverFoco = UI.guardarFocoLinha(lista); // renomeou: o foco volta para o "Renomear" do mesmo perfil
      // Excluiu (teclado): o botão some com a linha. Criou (teclado): o "Criar perfil" que recebeu o foco de volta é
      // trocado por um novo — sem isto o foco ia parar no corpo da página e o Tab recomeçava do topo.
      const focoNaLista = lista.contains(document.activeElement) || area.contains(document.activeElement);
      limpar(lista);
      if (!l.length) lista.appendChild(estadoVazio({ icone: 'usuario', titulo: 'Nenhum perfil ainda' }));
      l.forEach((p) => {
        const eu = p.id === atualId;
        const bRen = botao({ texto: 'Renomear', icone: 'lapis', classe: 'btn-sec btn-peq', attrs: { 'data-chave': p.id + ':ren' } });
        const bExc = botao({ texto: 'Excluir', icone: 'lixo', classe: 'btn-perigo-sec btn-peq', titulo: eu ? 'Para excluir este perfil, entre com outro perfil.' : 'Excluir perfil' });
        if (eu) bExc.disabled = true;
        lista.appendChild(h('div', { class: ['perfil-linha', eu && 'perfil-eu'] }, avatar(p.nome),
          h('div', { class: 'perfil-linha-txt' }, h('strong', { text: p.nome }), h('span', { text: p.criado_em ? 'Criado em ' + fmtData(p.criado_em) : 'Perfil da conta' })),
          eu ? selo('Você está usando', 'escuro') : null,
          h('div', { class: 'perfil-linha-acoes' }, bRen, bExc)));
        bRen.addEventListener('click', () => UI.telas.perfis.pedirNomePerfil({
          titulo: 'Renomear perfil', subtitulo: 'Nome atual: ' + p.nome, valor: p.nome, textoOk: 'Salvar', icone: 'lapis',
          acao: async (nome) => {
            await cc().perfis.renomear(p.id, nome);
            if (eu) { ctx.login.perfilAtual.nome = nome; UI.app.atualizarLogin(); }
            toast('Perfil renomeado.');
          },
        }).then((ok) => { if (ok) carregar(); }));
        bExc.addEventListener('click', async () => {
          const ok = await confirmar({
            titulo: `Excluir o perfil "${p.nome}"?`, perigo: true, textoOk: 'Excluir perfil',
            mensagem: `O perfil sai da lista de perfis. Nenhum registro é apagado: os produtos lançados ou baixados por ${p.nome} continuam mostrando o nome.`,
          });
          if (!ok) return;
          try { await cc().perfis.excluir(p.id); toast('Perfil excluído.'); carregar(); }
          catch (err) { UI.app.tratarErro(err); if (err && err.codigo === 'NAO_ENCONTRADO') carregar(); } // já excluído em outro computador: a lista se corrige
        });
      });
      devolverFoco();
      limpar(area);
      if (l.length < LIM) {
        area.appendChild(botao({
          texto: 'Criar perfil', icone: 'usuarioMais', classe: 'btn-pri',
          aoClicar: () => UI.telas.perfis.pedirNomePerfil({
            subtitulo: `${l.length + 1}º de até ${LIM} perfis`,
            acao: async (nome) => { await cc().perfis.criar(nome); toast(`Perfil "${nome}" criado.`); },
          }).then((ok) => { if (ok) carregar(); }),
        }));
      } else {
        area.appendChild(h('span', { class: 'dica', text: `A conta já tem ${LIM} perfis, que é o limite. Para criar outro, exclua um.` }));
      }
      if (focoNaLista && document.activeElement === document.body) { const b = area.querySelector('button') || lista.querySelector('button:not(:disabled)'); if (b) b.focus(); }
    }
    carregar();
    return { perfisMudaram: () => { if (lista.isConnected) carregar(); } };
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
      try { const r = await cc().backup.baixar(); if (r && !r.cancelado) toast(r.arquivo ? 'Backup salvo em ' + r.arquivo : 'Backup salvo.'); }
      catch (err) { toast(err.message, 'erro'); }
      finally { ocupado(bBaixar, false); }
    });
    bCarregar.addEventListener('click', async () => {
      const ok = await confirmar({ titulo: 'Carregar um backup?', mensagem: 'Os produtos do arquivo escolhido que não existem aqui (ou que são mais novos) serão restaurados e enviados para a nuvem. Faça isso só se tiver certeza.', textoOk: 'Escolher arquivo', icone: 'carregar' });
      if (!ok) return;
      ocupado(bCarregar, true);
      try {
        const r = await cc().backup.carregar();
        if (r && !r.cancelado) {
          // "ignorados" inclui os que já estão iguais ou mais novos aqui, os excluídos e as baixas de mais de 12 meses.
          const partes = r.importados == null ? [] : [r.importados ? `${UI.plural(r.importados, 'produto restaurado', 'produtos restaurados')}` : 'nenhum produto precisou ser restaurado'];
          if (r.ignorados) partes.push(`${UI.plural(r.ignorados, 'ignorado')} (já atualizados aqui, excluídos ou com saída há mais de 12 meses)`);
          if (r.invalidos) partes.push((r.invalidos === 1 ? '1 com dados inválidos não pôde ser lido' : `${UI.fmtNum(r.invalidos)} com dados inválidos não puderam ser lidos`));
          toast(partes.length ? `Backup carregado: ${partes.join('; ')}.` : 'Backup carregado.', r.invalidos ? 'info' : 'ok');
          atualizarInfo();
          UI.app.atualizarAlertaValidade(); // produtos restaurados podem estar vencendo
        }
      } catch (err) { if (!UI.app.tratarErro(err, true)) toast(err.message, 'erro'); }
      finally { ocupado(bCarregar, false); }
    });
    bPasta.addEventListener('click', async () => { try { await cc().backup.abrirPasta(); } catch (err) { toast(err.message, 'erro'); } });
  }

  // ---------- Computadores ----------
  function computadores(alvo) {
    const lista = h('div', { class: 'aparelhos' }, carregando());
    const cont = h('span', { class: 'contador' });
    alvo.append(cartao('Computadores conectados', 'A conta pode estar em até 5 computadores, e até 3 podem usar ao mesmo tempo. Remova um computador que você não usa mais para liberar a vaga.', cont, lista));
    let seq = 0;
    async function carregar() {
      const meu = ++seq;
      let l;
      try { l = await cc().aparelhos.listar(); }
      catch (err) { if (!UI.app.tratarErro(err, true) && meu === seq) limpar(lista).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar', texto: err.message })); return; }
      if (meu !== seq) return; // pedidos seguidos (sincronização + remover): vale o último
      const usando = l.filter((a) => a.em_uso).length;
      const admin = !!(UI.app.estado.login && UI.app.estado.login.conta && UI.app.estado.login.conta.super_admin);
      cont.textContent = admin ? `${l.length} computador${l.length === 1 ? '' : 'es'} · sem limite (administrador)` : `${l.length} de 5 computadores · ${usando} de 3 usando agora`;
      cont.classList.toggle('cheio', !admin && l.length >= 5);
      const focoNaLista = lista.contains(document.activeElement); // removeu (teclado): o botão some com a linha
      const devolverFoco = UI.guardarFocoLinha(lista); // redesenho pela sincronização: o foco fica no mesmo "Remover"
      limpar(lista);
      if (!l.length) { lista.appendChild(estadoVazio({ icone: 'notebook', titulo: 'Nenhum computador' })); return; }
      l.forEach((a) => {
        const este = !!(a.este || a.atual);
        const bRem = este ? null : botao({ texto: 'Remover', icone: 'lixo', classe: 'btn-perigo-sec btn-peq', attrs: { 'data-chave': 'remover:' + a.id } });
        lista.appendChild(h('div', { class: ['aparelho', este && 'atual'] },
          h('span', { class: 'aparelho-ic' }, icone('notebook', 22)),
          h('div', { class: 'aparelho-txt' },
            h('strong', null, a.nome || 'Computador', a.em_uso ? h('span', { class: 'aparelho-usando', text: 'Usando agora' }) : null),
            h('span', { text: 'Último acesso: ' + (a.ultimo_acesso ? `${fmtDataHora(a.ultimo_acesso)}` : '—') })),
          este ? selo('Este computador', 'escuro') : bRem));
        if (bRem) bRem.addEventListener('click', async () => {
          const ok = await confirmar({ titulo: 'Desconectar computador?', mensagem: `"${a.nome}" vai sair da conta e precisará do usuário e da senha da conta para entrar de novo.`, textoOk: 'Desconectar', perigo: true });
          if (!ok) return;
          try { await cc().aparelhos.remover(a.id); toast('Computador desconectado.'); carregar(); }
          catch (err) {
            // Sessão encerrada / sem vaga / venceu: a tela muda com UM aviso (antes vinha um 2º toast por cima).
            UI.app.tratarErro(err);
            if (err && err.codigo === 'NAO_ENCONTRADO') carregar(); // já removido em outro computador: a lista se corrige
          }
        });
      });
      devolverFoco();
      if (focoNaLista && document.activeElement === document.body) { const b = lista.querySelector('button'); if (b) b.focus(); }
    }
    carregar();
    // Computador removido/adicionado em outro computador, "Usando agora" que mudou: a lista acompanha a sincronização
    // (no máximo a cada 3 s; antes ficava como estava até sair e voltar).
    let ultimaAuto = 0;
    return {
      sincronizou() {
        if (!lista.isConnected || Date.now() - ultimaAuto < 3000) return;
        ultimaAuto = Date.now(); carregar();
      },
    };
  }

  // ---------- Assinatura ----------
  async function assinatura(alvo, ctx) {
    if (ctx.login.conta.super_admin) {
      alvo.append(cartao('Assinatura', null, h('div', { class: 'aviso-info' }, icone('coroa', 18), h('span', { text: 'Esta é a conta de administrador do sistema. Não há mensalidade.' }))));
      return;
    }
    const corpo = h('div', { class: 'form-config' }, carregando());
    const hist = h('div', { class: 'historico' }, carregando());
    alvo.append(
      cartao('Assinatura', 'Situação da mensalidade. O pagamento é liberado automaticamente assim que cai.', corpo),
      cartao('Histórico de pagamentos', null, hist));
    let e, semNuvem = false;
    const avisar = !ctx.avisarErro || ctx.avisarErro(); // lido agora: a resposta chega depois
    try { e = await cc().pagamento.estado(); }
    catch (err) {
      if (UI.app.tratarErro(err, true)) return; // sessão encerrada etc.: a tela já mudou (com um aviso só)
      const lc = ctx.login.conta;
      e = { status: lc.status, pago_ate: lc.pago_ate, dias_restantes: lc.dias_restantes, teste_ate: lc.teste_ate, em_teste: lc.em_teste, teste_acabou: lc.teste_acabou, historico: [] };
      semNuvem = true;
      if (!alvo.isConnected) return;
      if (ctx.assinaturaFalhou) ctx.assinaturaFalhou();
      if (avisar) toast(err.message, 'erro');
    }
    const P = UI.telas.pagamento;
    const [nomeSit, tipoSit] = P.situacao(e);
    const vencida = P.estaVencida(e);
    const d = P.diasAte(e);
    const barra = h('span', { class: 'contagem-cheia' });
    const pct = typeof d === 'number' ? Math.max(0, Math.min(100, Math.round((d / 31) * 100))) : 0;
    barra.style.width = pct + '%';
    const nivel = typeof d !== 'number' || d < 0 || vencida ? 'perigo' : d <= 3 ? 'perigo' : d <= 7 ? 'aviso' : 'ok';
    // Teste grátis (dado pelo administrador): mostra até quando vai (dia e hora de Brasília) no lugar do "pago até".
    const teste = e.em_teste && e.teste_ate ? (UI.app.textoTeste(e.teste_ate) || 'Teste grátis') : null;
    const textoForte = teste ? teste
      : e.teste_acabou ? 'Teste grátis acabou'
        : typeof d === 'number' ? (vencida || d < 0 ? 'Vencida' : d === 0 ? 'Vence hoje' : d === 1 ? 'Falta 1 dia' : `Faltam ${UI.fmtNum(d)} dias`) : 'Sem pagamento ainda';
    const textoSub = teste ? `Teste grátis até ${UI.fmtDataHoraBrasil(e.teste_ate)} (horário de Brasília)`
      : e.pago_ate ? `Pago até ${fmtData(e.pago_ate)}` : e.teste_acabou ? 'Agora assine para continuar usando.' : 'Faça o primeiro pagamento para liberar.';
    limpar(corpo).append(
      h('div', { class: 'assin-topo' },
        h('div', { class: ['contagem', 'contagem-' + nivel] },
          h('span', { class: 'contagem-num', text: typeof d === 'number' ? UI.fmtNum(Math.max(0, d)) : '—' }),
          h('div', { class: 'contagem-txt' },
            h('strong', { text: textoForte }),
            h('span', { text: textoSub }),
            h('span', { class: 'contagem-barra' }, barra))),
        h('div', { class: 'assin-grade' },
          h('div', { class: 'info' }, h('span', { class: 'rotulo-peq', text: 'Situação' }), selo(nomeSit, tipoSit)),
          h('div', { class: 'info' }, h('span', { class: 'rotulo-peq', text: 'Pago até' }), h('strong', { text: e.pago_ate ? fmtData(e.pago_ate) : '—' })),
          h('div', { class: 'info' }, h('span', { class: 'rotulo-peq', text: 'Mensalidade' }), h('strong', { text: fmtReal(e.valor_centavos || 8990) })))),
      h('ul', { class: 'assin-inclui' }, P.BENEFICIOS.map((t) => h('li', null, icone('check', 14), h('span', { text: t })))),
      h('div', { class: 'acoes-esq' },
        botao({ texto: 'Pagar agora', icone: 'cartao', classe: 'btn-pri', aoClicar: () => UI.app.mostrarPagamento({ podeVoltar: true }) }),
        h('span', { class: 'dica dica-meio', text: 'Pagando antes, o novo mês é somado ao fim do período atual. Você não perde nenhum dia.' })));

    const l = Array.isArray(e.historico) ? e.historico : [];
    limpar(hist);
    // Sem resposta da nuvem o histórico é desconhecido: "Nenhum pagamento ainda" era falso para quem já pagou.
    if (semNuvem) { hist.appendChild(estadoVazio({ icone: 'nuvemOff', titulo: 'Não foi possível carregar o histórico', texto: 'Sem conexão com a nuvem agora. O histórico aparece sozinho quando a internet voltar.' })); return; }
    if (!l.length) { hist.appendChild(estadoVazio({ icone: 'documento', titulo: 'Nenhum pagamento ainda', texto: 'Os pagamentos confirmados aparecem aqui.' })); return; }
    const FORMAS = { PIX: 'Pix', BOLETO: 'Boleto', MANUAL: 'Liberação manual', ADMIN: 'Liberação manual' };
    hist.append(
      h('div', { class: 'hist-cab' }, ['Data', 'Forma', 'Referência', 'Valor'].map((t) => h('span', { text: t }))),
      ...l.map((p) => h('div', { class: 'hist-linha' },
        h('span', { text: fmtDataHora(p.pago_em) }),
        h('span', { text: FORMAS[p.forma] || p.forma || '—' }),
        h('span', { text: p.referencia || 'Mensalidade' }),
        h('span', { class: 'num forte', text: p.valor_centavos != null ? fmtReal(p.valor_centavos) : '—' }))));
  }

  UI.telas.configuracoes = { render };
})();
