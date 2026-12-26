// ESTOQUE: cards de totais e duas vistas: "Todos os produtos" (painel expansível por cliente + lista dos produtos em
// estoque) e "Vencimentos" (só os produtos em estoque com data de validade: vencidos primeiro, depois os mais perto).
// No código o produto continua se chamando "corte" (API, banco); na tela é "produto" e as peças são "itens".
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, fmtData, fmtNum, fmtReal, totalCorte, diasEmEstoque, estadoVazio, carregando, norm, situacaoValidade, resumoValidade } = UI;
  const cc = () => window.cc;
  // ordemDias: 'mais' = há mais tempo em estoque primeiro (padrão); 'menos' = há menos tempo primeiro.
  // vista: 'geral' (todos os produtos) ou 'validade' (vencimentos).
  const memoria = { aberto: true, cliente: null, ordemDias: 'mais', vista: 'geral' };

  function render(alvo, ctx) {
    // Filtro de cliente é de uma conta: ao abrir outra conta, começa sem filtro.
    // A conta do app não traz id (EstadoLogin): o usuário (único) identifica a conta.
    const contaId = ctx && ctx.login && ctx.login.conta ? ctx.login.conta.id || ctx.login.conta.usuario : null;
    if (memoria.conta !== contaId) { memoria.conta = contaId; memoria.cliente = null; if (!memoria.pedidoVencimentos) memoria.vista = 'geral'; }
    memoria.pedidoVencimentos = false;
    const cards = h('div', { class: 'stats' }, [0, 1, 2].map(() => h('div', { class: 'stat carregando-stat' })));
    const porCliCorpo = h('div', { class: 'porcli-corpo', hidden: !memoria.aberto });
    const porCliCont = h('span', { class: 'porcli-cont' });
    const seta = h('span', { class: 'porcli-seta' }, icone('baixo', 18));
    const porCliBtn = h('button', { class: ['porcli-topo', memoria.aberto && 'aberto'], type: 'button', attrs: { 'aria-expanded': String(memoria.aberto) } },
      h('div', { class: 'titulo-ic' }, h('span', { class: 'titulo-ic-bola claro' }, icone('pessoas', 18)),
        h('div', null, h('h2', { text: 'Por cliente' }), h('p', { text: 'Selecione um cliente para ver só os produtos dele.' }))),
      porCliCont, seta);
    const filtroEl = h('div', { class: 'filtro-ativo', hidden: true });
    const corpo = h('div', { class: 'tabela-corpo' }, carregando());
    const tituloLista = h('h2', { text: 'Produtos em estoque' });
    const subLista = h('p');
    const ordemTxt = () => (memoria.ordemDias === 'mais' ? 'há mais tempo em estoque primeiro' : 'há menos tempo em estoque primeiro');
    const btnDias = h('button', { class: 'cab-ordenar', type: 'button' });
    function desenharBtnDias() {
      limpar(btnDias).append(h('span', { text: 'Dias em estoque' }), icone(memoria.ordemDias === 'mais' ? 'baixo' : 'cima', 14));
      btnDias.title = memoria.ordemDias === 'mais'
        ? 'Mostrando primeiro os que estão há MAIS tempo. Clique para mostrar primeiro os que estão há menos tempo.'
        : 'Mostrando primeiro os que estão há MENOS tempo. Clique para mostrar primeiro os que estão há mais tempo.';
      btnDias.setAttribute('aria-label', 'Ordenar por dias em estoque: ' + ordemTxt());
    }
    desenharBtnDias();
    btnDias.addEventListener('click', () => { memoria.ordemDias = memoria.ordemDias === 'mais' ? 'menos' : 'mais'; desenharBtnDias(); carregarLista(); });

    // ----- Vista "Vencimentos" -----
    const vistas = [['geral', 'Todos os produtos'], ['validade', 'Vencimentos']].map(([v, t]) =>
      h('button', { class: ['seg-btn', memoria.vista === v && 'ativo'], type: 'button', data: { vista: v }, text: t, attrs: { 'aria-pressed': String(memoria.vista === v) } }));
    const segVista = h('div', { class: 'seg seg-vista', attrs: { role: 'group', 'aria-label': 'O que mostrar no estoque' } }, vistas);
    const contadores = h('p', { class: 'venc-contadores' });
    const corpoValidade = h('div', { class: 'tabela-corpo' }, carregando());
    const secGeral = h('div', { class: 'vista-geral' },
      h('section', { class: 'cartao porcli' }, porCliBtn, porCliCorpo),
      h('section', { class: 'cartao tabela-cartao' },
        h('div', { class: 'cartao-topo' },
          h('div', { class: 'titulo-ic' }, h('span', { class: 'titulo-ic-bola claro' }, icone('caixa', 18)), h('div', null, tituloLista, subLista)),
          filtroEl),
        h('div', { class: 'tabela tab-estoque' },
          h('div', { class: 'tabela-cab' }, ['Cliente', 'Referência', 'Entrada', btnDias, 'Itens', 'Valor por item', 'Valor total', ''].map((t) => (typeof t === 'string' ? h('span', { text: t }) : h('span', null, t)))),
          corpo)));
    const secValidade = h('div', { class: 'vista-validade' },
      h('section', { class: 'cartao tabela-cartao' },
        h('div', { class: 'cartao-topo' },
          h('div', { class: 'titulo-ic' }, h('span', { class: 'titulo-ic-bola claro' }, icone('calendario', 18)),
            h('div', null, h('h2', { text: 'Vencimentos' }), h('p', { text: 'Produtos em estoque com data de validade: primeiro os vencidos, depois os que vencem antes.' })))),
        contadores,
        h('div', { class: 'tabela tab-validade' },
          h('div', { class: 'tabela-cab' }, ['Cliente', 'Referência', 'Entrada', 'Validade', 'Situação', 'Itens', 'Valor por item', 'Valor total', ''].map((t) => h('span', { text: t }))),
          corpoValidade)));
    function mostrarVista() {
      secGeral.hidden = memoria.vista !== 'geral'; secValidade.hidden = memoria.vista !== 'validade';
      vistas.forEach((b) => { const sim = b.dataset.vista === memoria.vista; b.classList.toggle('ativo', sim); b.setAttribute('aria-pressed', String(sim)); });
    }
    vistas.forEach((b) => b.addEventListener('click', () => {
      if (memoria.vista === b.dataset.vista) return;
      memoria.vista = b.dataset.vista; mostrarVista(); atualizar();
    }));
    mostrarVista();

    limpar(alvo).append(
      h('div', { class: 'pagina-topo' }, h('div', null, h('h1', { text: 'Estoque' }), h('p', { class: 'sub', text: 'O que está com você agora.' })), segVista),
      cards, secGeral, secValidade);

    // Dois cliques (costume do Windows): o 2º fechava de novo o que o 1º abriu (ou o contrário) e nada parecia mudar.
    porCliBtn.addEventListener('click', (e) => {
      if (UI.cliqueRepetido(e)) return;
      memoria.aberto = !memoria.aberto;
      porCliCorpo.hidden = !memoria.aberto; porCliBtn.classList.toggle('aberto', memoria.aberto);
      porCliBtn.setAttribute('aria-expanded', String(memoria.aberto));
    });

    let resumo = null;
    // O núcleo junta "Hotel Mar" e "hotel mar" num grupo só, com o nome do primeiro produto: esse nome pode mudar
    // (baixa no produto que dava o nome) e o cliente escolhido não pode se perder por isso.
    const escolhido = (cliente) => memoria.cliente != null && norm(cliente) === norm(memoria.cliente);

    function stat(ic, rotulo, valor, det) {
      return h('div', { class: 'stat' },
        h('div', { class: 'stat-topo' }, h('span', { class: 'stat-ic' }, icone(ic, 20)), h('span', { class: 'stat-rotulo', text: rotulo })),
        h('strong', { class: ['stat-valor', String(valor).length > 13 && 'longo'], text: valor }),
        h('span', { class: 'stat-det', text: det }));
    }

    function desenharCards() {
      const r = resumo;
      const nCli = r.porCliente.length;
      limpar(cards).append(
        stat('camadas', 'Produtos em estoque', fmtNum(r.cortes), nCli ? `de ${UI.plural(nCli, 'cliente')}` : 'nenhum cliente com produto'),
        stat('caixa', 'Itens em estoque', fmtNum(r.pecas), r.cortes ? `média de ${fmtNum(Math.round(r.pecas / r.cortes))} por produto` : '—'),
        stat('dinheiro', 'Valor em estoque', fmtReal(r.valor_centavos), r.pecas ? `média de ${fmtReal(Math.round(r.valor_centavos / r.pecas))} por item` : '—'));
    }

    function desenharPorCliente() {
      const l = resumo.porCliente;
      porCliCont.textContent = UI.plural(l.length, 'cliente');
      const devolverFoco = UI.guardarFocoLinha(porCliCorpo); // Enter num cliente (teclado): o foco fica nele
      limpar(porCliCorpo);
      if (!l.length) { porCliCorpo.appendChild(estadoVazio({ icone: 'pessoas', titulo: 'Nenhum cliente com produto em estoque' })); return; }
      const max = Math.max(...l.map((x) => x.valor_centavos), 1);
      porCliCorpo.appendChild(h('div', { class: 'porcli-cab' }, ['Cliente', 'Participação', 'Produtos', 'Itens', 'Valor'].map((t) => h('span', { text: t }))));
      l.forEach((x) => {
        const barra = h('span', { class: 'barra-cheia' });
        barra.style.width = Math.max(3, Math.round((x.valor_centavos / max) * 100)) + '%';
        const sel = escolhido(x.cliente);
        const b = h('button', { class: ['porcli-linha', sel && 'sel'], type: 'button', data: { chave: 'cliente:' + x.cliente }, attrs: { 'aria-pressed': String(sel) } },
          h('span', { class: 'porcli-nome' }, h('span', { class: 'radio' }), h('span', { text: x.cliente })),
          h('span', { class: 'porcli-barra' }, barra),
          h('span', { class: 'num', text: fmtNum(x.cortes) }),
          h('span', { class: 'num', text: fmtNum(x.pecas), title: UI.plural(x.pecas, 'item') }),
          h('span', { class: 'num forte', text: fmtReal(x.valor_centavos), title: fmtReal(x.valor_centavos) }));
        // Dois cliques (costume do Windows para "abrir"): o 2º desfazia a escolha do 1º e a lista voltava a mostrar todos.
        b.addEventListener('click', (e) => { if (e.detail > 1) return; memoria.cliente = escolhido(x.cliente) ? null : x.cliente; desenharPorCliente(); carregarLista(); });
        porCliCorpo.appendChild(b);
      });
      devolverFoco();
    }

    function desenharFiltro() {
      limpar(filtroEl);
      const sel = memoria.cliente && resumo && resumo.porCliente.find((x) => escolhido(x.cliente));
      if (!sel) { filtroEl.hidden = true; tituloLista.textContent = 'Produtos em estoque'; return; }
      tituloLista.textContent = 'Produtos em estoque de ' + sel.cliente;
      filtroEl.hidden = false;
      filtroEl.append(
        h('span', { class: 'filtro-txt' }, icone('filtro', 15), h('span', { text: `${UI.plural(sel.cortes, 'produto')} · ${UI.plural(sel.pecas, 'item')} · ${fmtReal(sel.valor_centavos)}` })),
        h('button', { class: 'filtro-x', type: 'button', title: 'Mostrar todos os clientes', on: { click: () => {
          memoria.cliente = null; desenharPorCliente(); carregarLista();
          // O botão some: o foco (teclado) vai para a linha do cliente em "Por cliente" (ou para o título, se fechado).
          const linha = [...porCliCorpo.querySelectorAll('[data-chave]')].find((x) => x.dataset.chave === 'cliente:' + sel.cliente);
          (memoria.aberto && linha ? linha : porCliBtn).focus();
        } } }, icone('x', 15), h('span', { text: 'Ver todos' })));
    }

    let seq = 0;
    async function carregarLista() {
      desenharFiltro();
      const meu = ++seq;
      let l;
      try { l = await cc().estoque.listar(memoria.cliente ? { cliente: memoria.cliente } : {}); }
      catch (err) { if (UI.app.tratarErro(err, true)) return; if (meu === seq) limpar(corpo).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar', texto: err.message })); return; }
      if (meu !== seq) return; // cliques rápidos em clientes: vale só a última lista pedida
      // Ordem por dias em estoque (data de entrada; empate pela hora do lançamento).
      // 'mais': entrada mais antiga primeiro; 'menos': entrada mais recente primeiro.
      const recentePrimeiro = (a, b) => (b.data_entrada || '').localeCompare(a.data_entrada || '') || String(b.criado_em || '').localeCompare(String(a.criado_em || ''));
      l = l.slice().sort(memoria.ordemDias === 'mais' ? (a, b) => recentePrimeiro(b, a) : recentePrimeiro);
      const devolverFoco = UI.guardarFocoLinha(corpo);
      limpar(corpo);
      subLista.textContent = l.length ? `${UI.plural(l.length, 'produto')} · ${ordemTxt()}.` : `${ordemTxt()[0].toUpperCase()}${ordemTxt().slice(1)}.`;
      if (!l.length) { corpo.appendChild(estadoVazio({ icone: 'caixa', titulo: 'Estoque vazio', texto: 'Nenhum produto em estoque no momento. Registre entradas na Home.' })); return; }
      l.forEach((c) => {
        const dias = diasEmEstoque(c);
        const linha = h('button', { class: 'tabela-linha', type: 'button', title: 'Abrir produto', data: { chave: c.id } },
          h('span', { class: 'forte', text: c.cliente }),
          h('span', { text: c.referencia }),
          h('span', { text: fmtData(c.data_entrada) }),
          h('span', null, h('span', { class: ['dias', dias > 30 && 'dias-muito', dias > 15 && dias <= 30 && 'dias-medio'], text: dias === 1 ? '1 dia' : `${fmtNum(dias)} dias` })),
          h('span', { class: 'num', text: fmtNum(c.total_pecas) }),
          h('span', { class: 'num', text: fmtReal(c.valor_peca_centavos) }),
          h('span', { class: 'num forte', text: fmtReal(totalCorte(c)) }),
          h('span', { class: 'mov-seta' }, icone('direita', 16)));
        linha.addEventListener('click', (e) => { if (!UI.cliqueRepetido(e)) UI.corte.abrir(c, atualizar); });
        corpo.appendChild(linha);
      });
      devolverFoco();
    }

    // Vencimentos: produtos em estoque com validade, vencidos primeiro (o que venceu há mais tempo antes), depois
    // "Vence hoje", depois os próximos (o mais perto antes). Os dias contam no dia deste computador, como "dias em
    // estoque"; virou o dia → o app chama atualizar() e tudo é recontado.
    let seqV = 0;
    async function carregarValidade() {
      const meu = ++seqV;
      let l;
      try { l = await cc().estoque.listar({}); }
      catch (err) { if (UI.app.tratarErro(err, true)) return; if (meu === seqV) limpar(corpoValidade).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar', texto: err.message })); return; }
      if (meu !== seqV) return;
      const r = resumoValidade(l);
      const n = (cls, txt) => h('span', { class: ['venc-cont', cls], text: txt });
      limpar(contadores).append(n('venc-cont-vencido', UI.textoVencidos(r)), ' · ', n('venc-cont-perto', UI.textoAte7(r)), ' · ',
        n('venc-cont-sem', `${fmtNum(r.semValidade)} sem validade`));
      const devolverFoco = UI.guardarFocoLinha(corpoValidade);
      limpar(corpoValidade);
      if (!r.comValidade.length) {
        corpoValidade.appendChild(estadoVazio({ icone: 'calendario', titulo: 'Nenhum produto com data de validade.', texto: 'Você pode adicionar a validade ao registrar ou editar.' }));
        return;
      }
      r.comValidade.forEach((c) => {
        const v = situacaoValidade(c);
        const linha = h('button', { class: ['tabela-linha', v.dias < 0 && 'linha-vencida'], type: 'button', title: 'Abrir produto', data: { chave: c.id } },
          h('span', { class: 'forte', text: c.cliente }),
          h('span', { text: c.referencia }),
          h('span', { text: fmtData(c.data_entrada) }),
          h('span', { class: 'forte', text: fmtData(c.data_validade) }),
          h('span', null, h('span', { class: v.classe, text: v.texto })),
          h('span', { class: 'num', text: fmtNum(c.total_pecas) }),
          h('span', { class: 'num', text: fmtReal(c.valor_peca_centavos) }),
          h('span', { class: 'num forte', text: fmtReal(totalCorte(c)) }),
          h('span', { class: 'mov-seta' }, icone('direita', 16)));
        linha.addEventListener('click', (e) => { if (!UI.cliqueRepetido(e)) UI.corte.abrir(c, atualizar); });
        corpoValidade.appendChild(linha);
      });
      devolverFoco();
    }

    async function atualizar() {
      const alvoErro = memoria.vista === 'validade' ? corpoValidade : corpo;
      try { resumo = await cc().estoque.resumo(); }
      catch (err) { if (!UI.app.tratarErro(err, true)) limpar(alvoErro).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar', texto: err.message })); return; }
      if (memoria.cliente) { const g = resumo.porCliente.find((x) => escolhido(x.cliente)); memoria.cliente = g ? g.cliente : null; }
      desenharCards();
      if (memoria.vista === 'validade') { await carregarValidade(); return; }
      desenharPorCliente(); await carregarLista();
    }
    atualizar();
    return { atualizar };
  }

  // Alerta de vencimento (canto de baixo, à esquerda): abre o Estoque já em "Vencimentos".
  function abrirVencimentos() { memoria.vista = 'validade'; memoria.pedidoVencimentos = true; }

  UI.telas.estoque = { render, abrirVencimentos };
})();
