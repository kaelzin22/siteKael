// CONFIGURAÇÕES (v4): Conta (nome, e-mail, manter conectado, senha), Perfis (com PIN), Backup, Computadores (principal), Assinatura.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, campoSenha, caixaErro, mostrarErro, toast, confirmar, abrirModal, fmtData, fmtDataHora, tempoAtras, selo, estadoVazio, carregando, avatar, fmtReal } = UI;
  const cc = () => window.cc;
  const memoria = { secao: 'conta' };

  const SECOES = [
    ['conta', 'predio', 'Conta', 'Nome, e-mail e senha'],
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
    const ctx2 = { ...ctx, desenharCab, reabrir: () => { if (alvo.isConnected) abrir(); }, assinaturaFalhou: () => { assinaturaFalhou = true; }, avisarErro: () => !repetindo };
    let secao = null; // o que a seção aberta devolveu (ex.: conta → {contaMudou})
    function abrir() { assinaturaFalhou = false; if (secao && typeof secao.desmontar === 'function') secao.desmontar(); limpar(conteudo); secao = ({ conta, perfis, backup, computadores, assinatura })[memoria.secao](conteudo, ctx2); }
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
    // Este computador virou (ou deixou de ser) o principal: Computadores muda de visão; Conta mostra/esconde "Trocar e-mail".
    function aparelhoMudou() {
      if (!alvo.isConnected) return;
      const ap = UI.app.estado.login && UI.app.estado.login.aparelho;
      if (memoria.secao === 'computadores') { if (ap && ap.principal) toast('Este computador agora é o principal da conta.'); abrir(); }
      else if (secao && typeof secao.aparelhoMudou === 'function') secao.aparelhoMudou();
    }
    return { contaMudou, perfisMudaram, sincronizou, aparelhoMudou };
  }

  const cartao = (titulo, desc, ...filhos) => h('section', { class: 'cartao config-cartao' },
    h('div', { class: 'config-cartao-topo' }, h('h2', { text: titulo }), desc ? h('p', { text: desc }) : null), ...filhos);

  // ---------- Conta ----------
  function conta(alvo, ctx) {
    const c = ctx.login.conta;
    const login = ctx.login;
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

    // E-mail da empresa: recebe os códigos (senha ou PIN esquecido) e os pedidos de autorização de computador novo.
    const blocoEmail = h('div', { class: 'form-config' });
    function desenharEmail() {
      const principal = !!(login.aparelho && login.aparelho.principal);
      const focado = blocoEmail.contains(document.activeElement);
      const bTrocar = principal ? botao({ texto: 'Trocar e-mail', icone: 'lapis', classe: 'btn-sec', attrs: { 'data-chave': 'trocar-email' } }) : null;
      if (bTrocar) bTrocar.addEventListener('click', () => trocarEmail(login).then((ok) => { if (ok) desenharEmail(); }));
      UI.anexar(limpar(blocoEmail), [
        h('div', { class: 'email-linha' },
          h('div', { class: 'email-txt' },
            h('strong', { text: c.email_mascarado || 'Sem e-mail confirmado' }),
            h('span', { text: c.email_mascarado ? 'O endereço aparece escondido por segurança.' : 'Confirme um e-mail da empresa ao abrir a conta.' })),
          bTrocar),
        principal ? null : h('p', { class: 'dica', text: 'Só o computador principal pode trocar o e-mail.' })]);
      if (focado && bTrocar) bTrocar.focus();
    }
    desenharEmail();

    // "Manter conectado": este computador abre a conta sem pedir a senha.
    const blocoManter = h('div', { class: 'manter-linha' });
    function desenharManter() {
      const ligado = !!login.manterConectado;
      const bDesligar = ligado ? botao({ texto: 'Desligar', icone: 'cadeado', classe: 'btn-sec' }) : null;
      UI.anexar(limpar(blocoManter), [
        ligado ? selo('Ligado', 'estoque') : selo('Desligado', 'saiu'),
        h('span', { text: ligado ? 'Este computador abre a conta sem pedir a senha. Desligue se outras pessoas usam este computador.'
          : 'A senha é pedida sempre que a conta é aberta neste computador. Para ligar, marque "Manter conectado" ao entrar.' }),
        bDesligar]);
      if (bDesligar) bDesligar.addEventListener('click', async () => {
        if (bDesligar.disabled) return;
        ocupado(bDesligar, true);
        try {
          await cc().desligarManterConectado({ usuario: c.usuario });
          login.manterConectado = false;
          toast('"Manter conectado" desligado. A senha será pedida na próxima vez.');
          desenharManter();
          fSenha.atual.focus(); // o botão sumiu: o foco segue para o próximo cartão
        } catch (err) { ocupado(bDesligar, false); if (!UI.app.tratarErro(err, true)) toast(err.message, 'erro'); }
      });
    }
    desenharManter();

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
      cartao('E-mail da empresa', 'Recebe os códigos (senha ou PIN esquecido) e os pedidos para autorizar um computador novo.', blocoEmail),
      cartao('Manter conectado neste computador', null, blocoManter),
      cartao('Senha da conta', 'É pedida ao abrir a conta (menos neste computador, se "Manter conectado" estiver ligado). Ao mudar, os outros computadores saem da conta e pedem a nova senha.', fSenha));
    let emailMostrado = c.email_mascarado;
    return {
      // Nome trocado em outro computador: o campo acompanha, a menos que a pessoa esteja editando.
      contaMudou() {
        if (c.email_mascarado !== emailMostrado) { emailMostrado = c.email_mascarado; desenharEmail(); }
        if (c.nome === nomeMostrado) return;
        if (fNome.nome.value === nomeMostrado) { fNome.nome.value = c.nome; mostrarErro(eNome, ''); }
        nomeMostrado = c.nome;
      },
      // Este computador virou (ou deixou de ser) o principal: o "Trocar e-mail" aparece ou some.
      aparelhoMudou() { desenharEmail(); },
    };
  }

  // Trocar o e-mail da empresa (só no principal): senha + e-mail novo → código no e-mail NOVO. → Promise<boolean>
  function trocarEmail(login) {
    return new Promise((resolve) => {
      let mudou = false, etapa = 1, enviado = null, cont = null, cancelarEspera = () => {};
      const erro = caixaErro();
      const ok = h('p', { class: 'msg-ok', attrs: { role: 'status' }, hidden: true });
      const corpo = h('div', { class: 'form-pin' });
      const form = h('form', { class: 'form-modal', attrs: { novalidate: true } }, corpo, erro, ok);
      form.id = 'f-email-' + Date.now();
      const bOk = botao({ texto: 'Enviar código', icone: 'direita', classe: 'btn-pri', tipo: 'submit', attrs: { form: form.id } });
      const bNao = botao({ texto: 'Cancelar' });
      const m = abrirModal({ titulo: 'Trocar o e-mail da empresa', icone: 'lapis', largura: 'p', corpo: form, rodape: [bNao, bOk],
        aoFechar: () => { if (cont) cont.parar(); cancelarEspera(); resolve(mudou); } });
      bNao.addEventListener('click', () => m.fechar());
      const cEmail = campo({ rotulo: 'E-mail novo', nome: 'email', tipo: 'email', placeholder: 'nome@empresa.com.br', attrs: { maxlength: 120, autocomplete: 'off' } });
      const cSenha = campoSenha({ rotulo: 'Senha da conta', nome: 'senha', placeholder: 'Senha da conta' });
      corpo.append(h('p', { class: 'texto-modal', text: 'Vamos mandar um código para o e-mail novo. O e-mail antigo recebe um aviso da troca.' }), cEmail, cSenha);
      form.email.focus();
      let inCodigo = null, para = null;
      function etapaCodigo(r) {
        etapa = 2;
        para = h('strong', { text: r.email_mascarado || 'o e-mail novo' });
        const prazo = h('span', { class: 'contagem-prazo' });
        cont = UI.contagem(prazo, r.expira_em, { prefixo: 'O código vale por mais', fim: 'O código venceu. Peça um código novo.' });
        const cCodigo = UI.campoCodigo({ rotulo: 'Código do e-mail', aoCompletar: () => { if (!bOk.disabled) form.requestSubmit(); } });
        inCodigo = cCodigo.querySelector('input');
        const bReenviar = h('button', { class: 'link link-peq', type: 'button' }, h('span', { text: 'Reenviar código' }));
        cancelarEspera = UI.esperaReenvio(bReenviar, 30);
        bReenviar.addEventListener('click', async () => {
          if (bReenviar.disabled) return;
          bReenviar.disabled = true;
          try {
            const r2 = await cc().conta.mudarEmail(enviado);
            if (r2 && r2.email_mascarado) para.textContent = r2.email_mascarado;
            if (r2 && r2.expira_em) cont.definir(r2.expira_em);
            mostrarErro(erro, ''); ok.textContent = 'Enviamos um código novo. Use o código do e-mail mais novo.'; ok.hidden = false;
            inCodigo.limpar(); inCodigo.focus();
            cancelarEspera = UI.esperaReenvio(bReenviar, 30);
          } catch (err) { bReenviar.disabled = false; if (!UI.app.tratarErro(err, true)) mostrarErro(erro, UI.textoErroCodigo(err)); }
        });
        limpar(corpo).append(
          h('p', { class: 'codigo-para' }, icone('documento', 18), h('span', null, h('span', { text: 'Enviamos um código de 6 números para ' }), para, h('span', { text: '.' }))),
          cCodigo, h('div', { class: 'codigo-rodape' }, prazo, bReenviar));
        bOk.querySelector('span:last-child').textContent = 'Confirmar e-mail';
        inCodigo.focus();
      }
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (bOk.disabled) return;
        mostrarErro(erro, ''); ok.hidden = true;
        if (etapa === 1) {
          const email = form.email.value.trim(), senha = form.senha.value;
          if (!UI.emailValido(email)) { mostrarErro(erro, 'Digite um e-mail válido. Ex.: nome@empresa.com.br'); return form.email.focus(); }
          if (!senha) { mostrarErro(erro, 'Digite a senha da conta.'); return form.senha.focus(); }
          ocupado(bOk, true);
          try { const r = await cc().conta.mudarEmail({ senha, email }); enviado = { senha, email }; ocupado(bOk, false); etapaCodigo(r || {}); }
          catch (err) {
            ocupado(bOk, false);
            if (UI.app.tratarErro(err, true)) { m.fechar(); return; }
            if (err.codigo === 'SO_PRINCIPAL') { login.aparelho = login.aparelho ? { ...login.aparelho, principal: false } : login.aparelho; m.fechar(); toast('Só o computador principal pode trocar o e-mail.', 'erro'); return; }
            mostrarErro(erro, err.codigo === 'SENHA_INCORRETA' ? 'A senha da conta está incorreta.' : err.message);
            if (err.codigo === 'SENHA_INCORRETA') form.senha.select(); else form.email.focus();
          }
          return;
        }
        if (!/^\d{6}$/.test(inCodigo.value)) { mostrarErro(erro, 'Digite os 6 números do código que chegou no e-mail novo.'); return inCodigo.focus(); }
        ocupado(bOk, true);
        try {
          const r = await cc().conta.confirmarEmail({ codigo: inCodigo.value });
          const novoEmail = r && r.conta && r.conta.email_mascarado;
          if (login.conta) { if (novoEmail) login.conta.email_mascarado = novoEmail; login.conta.email_verificado = true; }
          mudou = true; enviado = null;
          toast('E-mail da empresa trocado.');
          m.fechar();
        } catch (err) {
          ocupado(bOk, false);
          if (UI.app.tratarErro(err, true)) { m.fechar(); return; }
          mostrarErro(erro, UI.textoErroCodigo(err)); inCodigo.limpar(); inCodigo.focus();
        }
      });
    });
  }

  // ---------- Perfis ----------
  function perfis(alvo, ctx) {
    const LIM = UI.telas.perfis.LIMITE;
    const lista = h('div', { class: 'perfis-conta' }, carregando());
    const cont = h('span', { class: 'contador' });
    const area = h('div', { class: 'perfis-acoes' });
    alvo.append(cartao('Perfis da conta', `Cada pessoa que usa a conta tem um perfil (até ${LIM}). O PIN é opcional: com ele, só quem sabe os 6 números entra no perfil.`,
      cont, lista, area,
      h('div', { class: 'aviso-info' }, icone('info', 18), h('span', { text: 'Excluir um perfil não apaga nenhum registro: os lançamentos e baixas continuam mostrando o nome de quem fez.' }))));

    async function carregar() {
      let l;
      try { l = await cc().perfis.listar(); }
      catch (err) { if (!UI.app.tratarErro(err, true)) limpar(lista).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar', texto: err.message })); return; }
      if (!lista.isConnected || !UI.app.estado.login) return;
      const atualId = ctx.login.perfilAtual && ctx.login.perfilAtual.id;
      UI.app.estado.login.perfis = l.map((p) => ({ id: p.id, nome: p.nome, tem_pin: !!p.tem_pin }));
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
        // PIN: criar (sem PIN) ou trocar/remover (com PIN). Depois de mudar, o foco volta para um botão de PIN da linha.
        const pinBotoes = p.tem_pin
          ? [botao({ texto: 'Trocar PIN', icone: 'cadeado', classe: 'btn-sec btn-peq', attrs: { 'data-chave': p.id + ':pin' } }),
            botao({ texto: 'Remover PIN', icone: 'cadeadoAberto', classe: 'btn-sec btn-peq', attrs: { 'data-chave': p.id + ':pinrem' } })]
          : [botao({ texto: 'Criar PIN', icone: 'cadeado', classe: 'btn-sec btn-peq', attrs: { 'data-chave': p.id + ':pin' } })];
        const modos = p.tem_pin ? ['trocar', 'remover'] : ['criar'];
        pinBotoes.forEach((b, i) => b.addEventListener('click', () => UI.telas.perfis.modalPin(p, modos[i]).then((ok) => { if (ok) carregar(); })));
        lista.appendChild(h('div', { class: ['perfil-linha', eu && 'perfil-eu'] }, avatar(p.nome),
          h('div', { class: 'perfil-linha-txt' },
            h('strong', null, p.nome, p.tem_pin ? h('span', { class: 'selo-pin', title: 'Este perfil pede PIN' }, icone('cadeado', 12), 'PIN') : null),
            h('span', { text: p.criado_em ? 'Criado em ' + fmtData(p.criado_em) : 'Perfil da conta' })),
          eu ? selo('Você está usando', 'escuro') : null,
          h('div', { class: 'perfil-linha-acoes' }, ...pinBotoes, bRen, bExc)));
        bRen.addEventListener('click', () => UI.telas.perfis.pedirNomePerfil({
          titulo: 'Renomear perfil', subtitulo: 'Nome atual: ' + p.nome, valor: p.nome, textoOk: 'Salvar', icone: 'lapis',
          prova: p.tem_pin, // perfil com PIN: PIN atual ou senha da conta (QA 20)
          acao: async (nome, _pin, prova) => {
            try { await cc().perfis.renomear(p.id, nome, prova); }
            catch (err) {
              // Ganhou PIN em outro computador (a lista ainda não sabia): esta janela não tem onde pôr o PIN — a lista
              // se corrige e a pessoa abre "Renomear" de novo (QA 23; antes a mesma mensagem voltava a cada "Salvar").
              if (err && err.codigo === 'PIN_NECESSARIO' && !p.tem_pin) {
                carregar();
                throw Object.assign(new Error(`O perfil "${p.nome}" ganhou PIN em outro computador. Feche e clique em "Renomear" de novo para confirmar com o PIN ou a senha da conta.`), { codigo: 'PIN_NECESSARIO' });
              }
              throw err;
            }
            if (eu) { ctx.login.perfilAtual.nome = nome; UI.app.atualizarLogin(); }
            toast('Perfil renomeado.');
          },
        }).then((ok) => { if (ok) carregar(); }));
        bExc.addEventListener('click', async () => {
          const titulo = `Excluir o perfil "${p.nome}"?`;
          const mensagem = `O perfil sai da lista de perfis. Nenhum registro é apagado: os produtos lançados ou baixados por ${p.nome} continuam mostrando o nome.`;
          if (p.tem_pin) {
            // Perfil com PIN: excluir pede o PIN atual ou a senha da conta (QA 20 — senão, excluído e criado de novo
            // sem PIN, qualquer um gravaria os registros com o nome desta pessoa).
            const excluiu = await UI.telas.perfis.excluirComProva(p, { titulo, mensagem, acao: (prova) => cc().perfis.excluir(p.id, prova) });
            if (excluiu) { toast('Perfil excluído.'); carregar(); }
            return;
          }
          const ok = await confirmar({ titulo, perigo: true, textoOk: 'Excluir perfil', mensagem });
          if (!ok) return;
          try { await cc().perfis.excluir(p.id); toast('Perfil excluído.'); carregar(); }
          catch (err) {
            UI.app.tratarErro(err);
            // Já excluído em outro computador, ou ganhou PIN em outro computador: a lista se corrige.
            if (err && (err.codigo === 'NAO_ENCONTRADO' || err.codigo === 'PIN_NECESSARIO')) carregar();
          }
        });
      });
      devolverFoco();
      limpar(area);
      if (l.length < LIM) {
        area.appendChild(botao({
          texto: 'Criar perfil', icone: 'usuarioMais', classe: 'btn-pri',
          aoClicar: () => UI.telas.perfis.pedirNomePerfil({
            subtitulo: `${l.length + 1}º de até ${LIM} perfis`, comPin: true,
            acao: async (nome, pin) => { await cc().perfis.criar(nome, pin || undefined); toast(pin ? `Perfil "${nome}" criado com PIN.` : `Perfil "${nome}" criado.`); },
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
  // O PRINCIPAL vê todos, remove/bloqueia os outros e desbloqueia. Os outros veem só a si mesmos e podem sair da conta
  // ou pedir para virar o principal (senha + "Confirmar" no e-mail).
  function computadores(alvo, ctx) {
    const login = ctx.login;
    const principal = !!(login.aparelho && login.aparelho.principal);
    const lista = h('div', { class: 'aparelhos' }, carregando());
    const cont = h('span', { class: 'contador' });
    const listaBloq = h('div', { class: 'aparelhos' });
    const acoesProprio = h('div', { class: 'config-acoes-pc' });
    const avisoPedido = h('div', { class: 'aviso-info aviso-espera', hidden: true });
    if (principal) {
      alvo.append(
        cartao('Computadores da conta', 'A conta pode estar em até 5 computadores, e até 3 podem usar ao mesmo tempo. Este é o computador principal: só ele vê, remove e bloqueia os outros.', cont, lista),
        cartao('Computadores bloqueados', 'Um computador bloqueado não entra na conta, nem com a senha certa. Desbloqueado, ele pode pedir para entrar de novo (com a senha e a autorização pelo e-mail).', listaBloq));
    } else {
      alvo.append(cartao('Este computador', 'A conta pode estar em até 5 computadores, e até 3 podem usar ao mesmo tempo.',
        lista,
        h('div', { class: 'aviso-info' }, icone('info', 18), h('span', { text: 'Só o computador principal pode ver e bloquear os outros computadores.' })),
        avisoPedido, acoesProprio));
    }
    let seq = 0, vivo = true;
    const nomeSO = (so) => (so ? String(so) : '');
    async function carregar() {
      const meu = ++seq;
      let l, bl = null;
      try {
        l = await cc().aparelhos.listar();
        if (principal) { try { bl = await cc().aparelhos.bloqueados(); } catch (err) { if (err && err.codigo !== 'SO_PRINCIPAL') throw err; bl = []; } }
      } catch (err) { if (!UI.app.tratarErro(err, true) && meu === seq && lista.isConnected) limpar(lista).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar', texto: err.message })); return; }
      if (meu !== seq || !lista.isConnected) return; // pedidos seguidos (sincronização + remover): vale o último
      if (!Array.isArray(l)) l = [];
      const usando = l.filter((a) => a.em_uso).length;
      const admin = !!(login.conta && login.conta.super_admin);
      cont.textContent = admin ? `${l.length} computador${l.length === 1 ? '' : 'es'} · sem limite (administrador)` : `${l.length} de 5 computadores · ${usando} de 3 usando agora`;
      cont.classList.toggle('cheio', !admin && l.length >= 5);
      const focoNaLista = lista.contains(document.activeElement) || listaBloq.contains(document.activeElement); // removeu (teclado): o botão some com a linha
      const devolverFoco = UI.guardarFocoLinha(lista); // redesenho pela sincronização: o foco fica no mesmo botão
      const devolverFocoBl = UI.guardarFocoLinha(listaBloq);
      limpar(lista);
      if (!l.length) lista.appendChild(estadoVazio({ icone: 'notebook', titulo: 'Nenhum computador' }));
      l.forEach((a) => {
        const este = !!(a.este || a.atual);
        const acoes = [];
        if (principal && !este) {
          const bBloq = botao({ texto: 'Bloquear', icone: 'bloquear', classe: 'btn-perigo-sec btn-peq', attrs: { 'data-chave': 'bloquear:' + a.id } });
          const bRem = botao({ texto: 'Remover', icone: 'lixo', classe: 'btn-perigo-sec btn-peq', attrs: { 'data-chave': 'remover:' + a.id } });
          bBloq.addEventListener('click', () => bloquear(a));
          bRem.addEventListener('click', () => remover(a));
          acoes.push(bBloq, bRem);
        }
        const sub = [nomeSO(a.so), 'Último acesso: ' + (a.ultimo_acesso ? fmtDataHora(a.ultimo_acesso) : '—')].filter(Boolean);
        lista.appendChild(h('div', { class: ['aparelho', este && 'atual'] },
          h('span', { class: 'aparelho-ic' }, icone('notebook', 22)),
          h('div', { class: 'aparelho-txt' },
            h('strong', null, a.nome || 'Computador',
              a.principal ? h('span', { class: 'selo-principal' }, icone('coroa', 12), 'Principal') : null,
              a.em_uso ? h('span', { class: 'aparelho-usando', text: 'Usando agora' }) : null),
            h('span', { class: 'aparelho-sub' }, sub.map((t) => h('span', { text: t })))),
          este ? selo('Este computador', 'escuro') : null,
          acoes.length ? h('div', { class: 'aparelho-acoes' }, acoes) : null));
      });
      if (principal) {
        limpar(listaBloq);
        const bls = Array.isArray(bl) ? bl : [];
        if (!bls.length) listaBloq.appendChild(h('p', { class: 'dica', text: 'Nenhum computador bloqueado.' }));
        bls.forEach((b) => {
          const bDes = botao({ texto: 'Desbloquear', icone: 'cadeadoAberto', classe: 'btn-sec btn-peq', attrs: { 'data-chave': 'desbloquear:' + b.id } });
          bDes.addEventListener('click', () => desbloquear(b));
          listaBloq.appendChild(h('div', { class: 'aparelho bloqueado' },
            h('span', { class: 'aparelho-ic' }, icone('bloquear', 22)),
            h('div', { class: 'aparelho-txt' }, h('strong', { text: b.nome || 'Computador' }),
              h('span', { class: 'aparelho-sub' }, [nomeSO(b.so), b.bloqueado_em ? 'Bloqueado em ' + fmtDataHora(b.bloqueado_em) : 'Bloqueado'].filter(Boolean).map((t) => h('span', { text: t })))),
            h('div', { class: 'aparelho-acoes' }, bDes)));
        });
      } else desenharAcoesProprio(l.find((a) => a.este || a.atual));
      devolverFoco(); devolverFocoBl();
      if (focoNaLista && document.activeElement === document.body) { const b = lista.querySelector('button') || listaBloq.querySelector('button') || alvo.querySelector('.config-cartao button'); if (b) b.focus(); }
    }

    // Erro de "só o principal" (o principal mudou em outro computador): esta tela se refaz na visão certa.
    function soPrincipal(err) {
      if (!err || err.codigo !== 'SO_PRINCIPAL') return false;
      if (login.aparelho) login.aparelho = { ...login.aparelho, principal: false };
      toast('Este computador não é mais o principal da conta.', 'erro');
      if (ctx.reabrir) ctx.reabrir();
      return true;
    }

    async function remover(a) {
      const ok = await confirmar({ titulo: `Remover "${a.nome || 'Computador'}"?`, perigo: true, textoOk: 'Remover',
        mensagem: 'O computador sai da conta agora e libera uma das 5 vagas. Para voltar, vai precisar da senha da conta e da autorização pelo e-mail.' });
      if (!ok || !vivo) return;
      try { await cc().aparelhos.remover(a.id); toast('Computador removido.'); carregar(); }
      catch (err) {
        if (soPrincipal(err)) return;
        // Sessão encerrada / sem vaga / venceu: a tela muda com UM aviso (antes vinha um 2º toast por cima).
        UI.app.tratarErro(err);
        if (err && err.codigo === 'NAO_ENCONTRADO') carregar(); // já removido em outro computador: a lista se corrige
      }
    }
    async function bloquear(a) {
      const ok = await confirmar({ titulo: `Bloquear "${a.nome || 'Computador'}"?`, perigo: true, textoOk: 'Bloquear', icone: 'bloquear',
        mensagem: 'O computador sai da conta na hora e não entra mais, nem com a senha certa. Use se ele foi perdido, roubado ou não é da empresa. Dá para desbloquear depois, em "Computadores bloqueados".' });
      if (!ok || !vivo) return;
      try { await cc().aparelhos.bloquear(a.id); toast('Computador bloqueado.'); carregar(); }
      catch (err) { if (soPrincipal(err)) return; UI.app.tratarErro(err); if (err && err.codigo === 'NAO_ENCONTRADO') carregar(); }
    }
    async function desbloquear(b) {
      const ok = await confirmar({ titulo: `Desbloquear "${b.nome || 'Computador'}"?`, textoOk: 'Desbloquear', icone: 'cadeadoAberto',
        mensagem: 'O computador poderá pedir para entrar de novo. Para isso vai precisar da senha da conta e da autorização pelo e-mail.' });
      if (!ok || !vivo) return;
      try { await cc().aparelhos.desbloquear(b.id); toast('Computador desbloqueado.'); carregar(); }
      catch (err) { if (soPrincipal(err)) return; UI.app.tratarErro(err); if (err && err.codigo === 'NAO_ENCONTRADO') carregar(); }
    }

    function desenharAcoesProprio(eu) {
      const focoAqui = acoesProprio.contains(document.activeElement) ? document.activeElement.dataset.chave : null;
      const bPrincipal = botao({ texto: 'Tornar este computador o principal', icone: 'coroa', classe: 'btn-sec', attrs: { 'data-chave': 'principal' } });
      const bSair = botao({ texto: 'Remover este computador', icone: 'sair', classe: 'btn-perigo-sec', attrs: { 'data-chave': 'sair' } });
      limpar(acoesProprio).append(bPrincipal, bSair);
      if (focoAqui) { const b = acoesProprio.querySelector(`[data-chave="${focoAqui}"]`); if (b) b.focus(); }
      bPrincipal.addEventListener('click', async () => {
        let r = null;
        const ok = await UI.pedirSenha({
          titulo: 'Tornar este computador o principal', textoOk: 'Enviar e-mail',
          mensagem: 'O computador principal vê, remove e bloqueia os outros e pode trocar o e-mail da empresa. Digite a senha da conta: depois, abra o e-mail da empresa e clique em "Confirmar".',
          acao: async (senha) => {
            try { r = await cc().aparelhos.pedirPrincipal({ senha }); }
            catch (err) {
              if (err && err.codigo === 'JA_PRINCIPAL') { r = { ja: true }; return; }
              if (err && err.codigo === 'SENHA_INCORRETA') throw new Error('A senha da conta está incorreta.');
              if (err && err.codigo === 'SEM_INTERNET') throw new Error('Sem internet. Para pedir é preciso estar conectado.');
              throw err;
            }
          },
        });
        if (!ok || !r || !vivo) return;
        if (r.ja) { if (login.aparelho) login.aparelho = { ...login.aparelho, principal: true }; toast('Este computador já é o principal.'); if (ctx.reabrir) ctx.reabrir(); return; }
        const ate = r.expira_em ? UI.horaCurta(r.expira_em) : null;
        limpar(avisoPedido).append(icone('relogio', 18), h('span', { text: `Enviamos um e-mail para ${r.email_mascarado || 'o e-mail da empresa'}. Abra o e-mail e clique em "Confirmar"${ate ? ` até ${ate}` : ''}. Esta tela muda sozinha quando for confirmado.` }));
        avisoPedido.hidden = false;
        toast('E-mail enviado. Abra o e-mail da empresa e clique em "Confirmar".');
      });
      bSair.addEventListener('click', async () => {
        const ok = await confirmar({ titulo: 'Remover este computador da conta?', perigo: true, textoOk: 'Remover este computador',
          mensagem: 'A conta fecha neste computador agora e a vaga é liberada. Para voltar, vai precisar da senha da conta e da autorização pelo e-mail. Nenhum registro é apagado.' });
        if (!ok || !vivo) return;
        try {
          if (!eu) throw Object.assign(new Error('Não foi possível achar este computador na lista. Tente de novo.'), { codigo: 'NAO_ENCONTRADO' });
          await cc().aparelhos.remover(eu.id); // a conta fecha aqui: a tela inicial aparece pelo evento de sincronização
        } catch (err) { if (!UI.app.tratarErro(err, true)) toast(err.message, 'erro'); }
      });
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
      desmontar() { vivo = false; },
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
      e = { status: lc.status, pago_ate: lc.pago_ate, dias_restantes: lc.dias_restantes, teste_ate: lc.teste_ate, em_teste: lc.em_teste, teste_acabou: lc.teste_acabou, estornado: lc.estornado, historico: [] };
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
      : e.estornado ? 'Pagamento estornado'
        : e.teste_acabou ? 'Teste grátis acabou'
        : typeof d === 'number' ? (vencida || d < 0 ? 'Vencida' : d === 0 ? 'Vence hoje' : d === 1 ? 'Falta 1 dia' : `Faltam ${UI.fmtNum(d)} dias`) : 'Sem pagamento ainda';
    const textoSub = teste ? `Teste grátis até ${UI.fmtDataHoraBrasil(e.teste_ate)} (horário de Brasília)`
      : e.estornado ? 'Para continuar usando, faça um novo pagamento.'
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
        h('span', { class: 'dica dica-meio', text: 'Cada mensalidade vale 30 dias. Pagando antes, os 30 dias novos são somados ao fim do período atual. Você não perde nenhum dia.' })));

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
        h('span', { text: (FORMAS[p.forma] || p.forma || '—') + (p.estornado ? ' · estornado' : '') }), // QA 24: estorno tirou o mês
        h('span', { text: p.referencia || 'Mensalidade' }),
        h('span', { class: 'num forte', text: p.valor_centavos != null ? fmtReal(p.valor_centavos) : '—' }))));
  }

  UI.telas.configuracoes = { render };
})();
