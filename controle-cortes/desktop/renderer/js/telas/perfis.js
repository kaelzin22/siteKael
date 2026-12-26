// Escolher perfil (v3): depois de abrir a conta com a senha, cada pessoa clica no seu perfil.
// Perfis não têm senha. Máximo 3 por conta. Todos veem os mesmos registros.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, caixaErro, mostrarErro, avatar, toast, abrirModal, carregando } = UI;
  const cc = () => window.cc;
  const LIMITE = 3;

  // Modal que pede só o nome do perfil. acao(nome) → Promise. Retorna Promise<boolean>.
  function pedirNomePerfil({ titulo = 'Novo perfil', valor = '', textoOk = 'Criar perfil', icone: ic = 'usuarioMais', subtitulo, acao }) {
    return new Promise((resolve) => {
      // tarefa: ação em andamento. Fechou (Esc) antes de ela terminar: responde só quando terminar (a lista atualiza).
      let ok = false, tarefa = null, fechado = false;
      const erro = caixaErro();
      const form = h('form', { class: 'form-modal', attrs: { novalidate: true } },
        campo({ rotulo: 'Nome', nome: 'nome', valor, placeholder: 'Ex.: Moacir', dica: 'Só o nome da pessoa. Perfil não tem senha.', attrs: { maxlength: 40, autocomplete: 'off' } }),
        erro);
      form.id = 'f-perfil-' + Date.now();
      const bOk = botao({ texto: textoOk, icone: 'check', classe: 'btn-pri', tipo: 'submit', attrs: { form: form.id } });
      const bNao = botao({ texto: 'Cancelar' });
      const m = abrirModal({ titulo, subtitulo, icone: ic, largura: 'p', corpo: form, rodape: [bNao, bOk],
        aoFechar: () => { fechado = true; Promise.resolve(tarefa).catch(() => {}).then(() => resolve(ok)); } });
      bNao.addEventListener('click', () => m.fechar());
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const nome = form.nome.value.trim();
        if (!UI.temTexto(nome)) { mostrarErro(erro, 'Informe o nome do perfil.'); return form.nome.focus(); }
        if (nome.length > 40) return mostrarErro(erro, 'O nome pode ter no máximo 40 caracteres.');
        mostrarErro(erro, ''); ocupado(bOk, true);
        tarefa = (async () => { await acao(nome); ok = true; })();
        try { await tarefa; m.fechar(); }
        catch (err) { if (!UI.app.tratarErro(err, true)) { if (fechado) toast(err.message, 'erro'); else { mostrarErro(erro, err.message); form.nome.select(); } } }
        finally { ocupado(bOk, false); }
      });
    });
  }

  // → {perfisMudaram(lista), contaMudou()}: perfis/nome da conta mudados em outro computador (evento sync).
  function mostrar(raiz, { login }) {
    const conta = login.conta || {};
    const meio = h('main', { class: 'perfis-meio' }, carregando());
    const chip = h('span', { class: 'conta-chip', title: 'Conta aberta' });
    const desenharChip = () => limpar(chip).append(avatar(conta.nome, 'avatar-p avatar-conta'),
      h('span', { class: 'conta-chip-txt' }, h('strong', { text: conta.nome || '' }), h('span', { text: '@' + (conta.usuario || '') })));
    desenharChip();
    limpar(raiz).appendChild(h('div', { class: 'tela-perfis tela-escolher' },
      h('header', { class: 'perfis-topo' },
        h('div', { class: 'marca marca-escura' }, h('span', { class: 'marca-ic' }, UI.logo(30)), h('span', { class: 'marca-nome', text: UI.NOME_APP })),
        h('div', { class: 'perfis-topo-dir' }, chip,
          botao({ texto: 'Sair da conta', icone: 'sair', classe: 'btn-sec', aoClicar: () => UI.app.sairDaConta() }))),
      meio,
      h('footer', { class: 'perfis-rodape' }, icone('info', 15), h('span', { text: 'Perfis não têm senha. Todos veem os mesmos registros, e cada alteração mostra quem fez.' }))));

    let perfis = login.perfis || [];
    let vivo = true, carregou = false, desenhado = false;
    (async () => {
      try { perfis = await cc().perfis.listar(); } catch (err) { if (UI.app.tratarErro(err, true)) return; }
      if (!vivo || UI.app.estado.fase !== 'perfis') return;
      carregou = true;
      desenhar();
    })();

    // A tela pode já ter saído (perfil criado com a nuvem lenta, Esc, "Sair da conta"): a resposta atrasada não mexe
    // na conta que está aberta agora (ou em nenhuma: dava erro "Cannot set properties of null").
    async function recarregar() {
      if (!vivo) return;
      try { perfis = await cc().perfis.listar(); } catch (err) { if (vivo) UI.app.tratarErro(err); }
      if (!vivo || !UI.app.estado.login) return;
      UI.app.estado.login.perfis = perfis.map((p) => ({ id: p.id, nome: p.nome }));
      if (vivo && UI.app.estado.fase === 'perfis') desenhar();
    }

    function criar() {
      return pedirNomePerfil({
        subtitulo: `${perfis.length + 1}º de até ${LIMITE} perfis em ${conta.nome || 'sua conta'}`,
        acao: async (nome) => { await cc().perfis.criar(nome); toast(`Perfil "${nome}" criado.`); },
      }).then((ok) => { if (ok) recarregar(); });
    }

    async function escolher(p, bola) {
      if (bola) bola.classList.add('entrando');
      raiz.querySelectorAll('.perfil-circulo').forEach((b) => { b.disabled = true; });
      try { UI.app.entrarComPerfil(await cc().perfis.escolher(p.id)); }
      catch (err) {
        raiz.querySelectorAll('.perfil-circulo').forEach((b) => { b.disabled = false; });
        if (bola) bola.classList.remove('entrando');
        UI.app.tratarErro(err);
        // Excluído em outro computador (a tela estava com a lista velha): a lista se corrige.
        if (err && err.codigo === 'NAO_ENCONTRADO') recarregar();
      }
    }

    function desenhar() {
      const focoId = meio.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.id : null;
      // 1º desenho, foco nesta lista ou em lugar nenhum: o foco vai para um perfil (Enter entra). Senão (ex.: no
      // "Sair da conta" ou num modal aberto) o redesenho pela sincronização não puxa o foco.
      const puxarFoco = !desenhado || meio.contains(document.activeElement) || document.activeElement === document.body;
      desenhado = true;
      limpar(meio);
      if (!perfis.length) {
        // Primeiro perfil: formulário direto na tela.
        const erro = caixaErro();
        const bCriar = botao({ texto: 'Criar perfil', icone: 'usuarioMais', classe: 'btn-pri btn-grande', tipo: 'submit' });
        const form = h('form', { class: 'primeiro-perfil cartao', attrs: { novalidate: true } },
          h('span', { class: 'primeiro-ic' }, icone('usuarioMais', 30)),
          h('h1', { text: 'Crie o primeiro perfil' }),
          h('p', { class: 'sub', text: `Cada pessoa que usa ${conta.nome || 'a conta'} tem um perfil (até ${LIMITE}). Não precisa de senha: é só o nome.` }),
          campo({ rotulo: 'Nome do perfil', nome: 'nome', placeholder: 'Ex.: Moacir', attrs: { maxlength: 40 } }),
          erro, bCriar);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const nome = form.nome.value.trim();
          if (!UI.temTexto(nome)) { mostrarErro(erro, 'Informe o nome do perfil.'); return form.nome.focus(); }
          mostrarErro(erro, ''); ocupado(bCriar, true);
          try { await cc().perfis.criar(nome); toast(`Perfil "${nome}" criado.`); await recarregar(); }
          catch (err) { if (!UI.app.tratarErro(err, true)) mostrarErro(erro, err.message); }
          finally { ocupado(bCriar, false); }
        });
        meio.appendChild(form);
        setTimeout(() => form.nome.focus(), 30);
        return;
      }
      const ultimo = login.ultimoPerfilId && perfis.some((p) => p.id === login.ultimoPerfilId) ? login.ultimoPerfilId : null;
      const circulos = perfis.map((p) => {
        const b = h('button', { class: ['perfil-circulo', p.id === ultimo && 'perfil-ultimo'], type: 'button', title: 'Entrar como ' + p.nome, data: { id: p.id } },
          h('span', { class: 'perfil-bola' }, h('span', { text: UI.iniciais(p.nome) })),
          h('span', { class: 'perfil-nome', text: p.nome }),
          p.id === ultimo ? h('span', { class: 'perfil-usuario', text: 'último usado' }) : null);
        b.addEventListener('click', () => escolher(p, b));
        return b;
      });
      const podeCriar = perfis.length < LIMITE;
      const mais = podeCriar ? h('button', { class: 'perfil-circulo perfil-mais', type: 'button', title: 'Criar perfil', on: { click: criar } },
        h('span', { class: 'perfil-bola' }, icone('mais', 34)),
        h('span', { class: 'perfil-nome', text: 'Novo perfil' })) : null;
      meio.append(
        h('h1', { text: 'Quem está usando?' }),
        h('p', { class: 'sub' }, h('span', { text: 'Escolha seu perfil em ' }), h('strong', { text: conta.nome || 'sua conta' }), h('span', { text: '.' })),
        h('div', { class: 'perfis-lista' }, circulos, mais),
        h('span', { class: ['contador', 'contador-perfis', !podeCriar && 'cheio'] }, icone('usuarios3', 15), h('span', { text: `${perfis.length} de ${LIMITE} perfis` }),
          !podeCriar ? h('span', { class: 'contador-extra', text: ' · limite atingido' }) : null));
      // Redesenho pela sincronização: o foco fica no mesmo perfil (não puxa para o primeiro nem rouba de um modal aberto).
      const mesmo = focoId && circulos.find((b) => b.dataset.id === focoId);
      const primeiro = mesmo || meio.querySelector('.perfil-ultimo') || meio.querySelector('.perfil-circulo');
      if (primeiro && puxarFoco) primeiro.focus();
    }

    return {
      desmontar() { vivo = false; },
      // Lista nova chegou pela sincronização (perfil criado/renomeado/excluído em outro computador).
      perfisMudaram(lista) {
        if (!vivo || !carregou || !Array.isArray(lista)) return;
        perfis = lista.map((p) => ({ id: p.id, nome: p.nome }));
        if (meio.querySelector('form.primeiro-perfil') && perfis.length === 0) return; // não apaga o nome sendo digitado
        desenhar();
      },
      contaMudou() { if (vivo) desenharChip(); },
    };
  }

  UI.telas.perfis = { mostrar, pedirNomePerfil, LIMITE };
})();
