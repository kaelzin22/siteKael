// PESQUISA: busca por cliente e referência, filtro de status, tabela de resultados.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, campo, fmtData, fmtNum, fmtReal, totalCorte, diasEmEstoque, seloCorte, estadoVazio, carregando, debounce, autocompletar } = UI;
  const cc = () => window.cc;
  const LIMITE = 300;
  const memoria = { cliente: '', referencia: '', status: 'todos' };

  function render(alvo, ctx) {
    // A busca digitada é de uma conta: ao abrir outra conta, começa limpa.
    // A conta do app não traz id (EstadoLogin): o usuário (único) identifica a conta.
    const contaId = ctx && ctx.login && ctx.login.conta ? ctx.login.conta.id || ctx.login.conta.usuario : null;
    if (memoria.conta !== contaId) Object.assign(memoria, { conta: contaId, cliente: '', referencia: '', status: 'todos' });
    const cCli = campo({ rotulo: 'Cliente', nome: 'cliente', valor: memoria.cliente, placeholder: 'Buscar por cliente', icone: 'lupa' });
    const cRef = campo({ rotulo: 'Referência', nome: 'referencia', valor: memoria.referencia, placeholder: 'Buscar por referência', icone: 'etiqueta' });
    const filtros = [['todos', 'Todos'], ['estoque', 'Em estoque'], ['saiu', 'Saíram']].map(([v, t]) =>
      h('button', { class: ['seg-btn', memoria.status === v && 'ativo'], type: 'button', data: { v }, text: t }));
    const seg = h('div', { class: 'seg', attrs: { role: 'group', 'aria-label': 'Filtrar por situação' } }, filtros);
    const bLimpar = h('button', { class: 'btn btn-fantasma', type: 'button' }, icone('x', 16), h('span', { text: 'Limpar' }));
    const info = h('p', { class: 'res-info' });
    const ORDEM = { todos: 'pelo último movimento', estoque: 'pela data de entrada', saiu: 'pela data de saída' };
    const ordemTxt = h('span');
    const ordem = h('span', { class: 'ordem-rotulo', title: 'A lista vem sempre do registro mais recente para o mais antigo.' }, icone('ordenar', 15), h('span', { text: 'Mais recentes primeiro' }), ordemTxt);
    const mostrarOrdem = () => { ordemTxt.textContent = ' · ' + ORDEM[memoria.status]; ordemTxt.className = 'ordem-det'; };
    mostrarOrdem();
    const corpo = h('div', { class: 'tabela-corpo' }, carregando());

    limpar(alvo).append(
      h('div', { class: 'pagina-topo' }, h('div', null, h('h1', { text: 'Pesquisa' }), h('p', { class: 'sub', text: 'Encontre qualquer produto, em estoque ou que já saiu.' }))),
      h('section', { class: 'cartao busca-cartao' },
        h('div', { class: 'busca-linha' }, cCli, cRef,
          h('div', { class: 'campo' }, h('span', { class: 'rotulo', text: 'Situação' }), seg),
          h('div', { class: 'busca-limpar' }, bLimpar))),
      h('section', { class: 'cartao tabela-cartao' },
        h('div', { class: 'cartao-topo cartao-topo-fino' }, info, ordem),
        h('div', { class: 'tabela tab-pesquisa' },
          h('div', { class: 'tabela-cab' }, ['Situação', 'Cliente', 'Referência', 'Entrada', 'Dias', 'Itens', 'Valor total', ''].map((t) => h('span', { text: t }))),
          corpo)));

    const inCli = cCli.querySelector('input'), inRef = cRef.querySelector('input');
    UI.corte.carregarClientes();
    autocompletar(inCli, () => UI.corte.clientes());

    let seq = 0;
    async function buscar() {
      memoria.cliente = inCli.value; memoria.referencia = inRef.value;
      const meu = ++seq;
      let l;
      // 1 a mais: com exatamente LIMITE produtos não há "outros" para achar.
      try { l = await cc().cortes.pesquisar({ cliente: inCli.value.trim(), referencia: inRef.value.trim(), status: memoria.status, limite: LIMITE + 1 }); }
      catch (err) { if (UI.app.tratarErro(err, true)) return; if (meu === seq) limpar(corpo).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Erro na pesquisa', texto: err.message })); return; }
      if (meu !== seq) return;
      const cortado = l.length > LIMITE;
      l = l.slice(0, LIMITE);
      const est = l.filter((c) => !c.data_saida).length;
      // No limite, as contagens seriam só dos primeiros: avisa que são os mais recentes.
      info.textContent = !l.length ? ''
        : cortado ? `Mostrando os ${fmtNum(LIMITE)} mais recentes · digite o cliente ou a referência para achar os outros`
          : `${UI.plural(l.length, 'resultado')} · ${fmtNum(est)} em estoque · ${fmtNum(l.length - est)} ${l.length - est === 1 ? 'já saiu' : 'já saíram'}`;
      const devolverFoco = UI.guardarFocoLinha(corpo);
      limpar(corpo);
      if (!l.length) {
        const filtrando = inCli.value.trim() || inRef.value.trim();
        corpo.appendChild(estadoVazio({ icone: 'lupa', titulo: filtrando ? 'Nenhum produto encontrado' : 'Nenhum produto por aqui', texto: filtrando ? 'Confira a grafia ou tente só parte do nome ou da referência.' : 'Os produtos registrados na Home aparecem aqui.' }));
        return;
      }
      l.forEach((c) => {
        const linha = h('button', { class: ['tabela-linha', c.data_saida && 'linha-saiu'], type: 'button', title: 'Abrir produto', data: { chave: c.id } },
          h('span', null, seloCorte(c)),
          h('span', { class: 'forte', text: c.cliente }),
          h('span', { text: c.referencia }),
          h('span', { text: fmtData(c.data_entrada) }),
          h('span', { class: 'num', text: fmtNum(diasEmEstoque(c)) }),
          h('span', { class: 'num', text: fmtNum(c.total_pecas) }),
          h('span', { class: 'num forte', text: fmtReal(totalCorte(c)) }),
          h('span', { class: 'mov-seta' }, icone('direita', 16)));
        linha.addEventListener('click', (e) => { if (!UI.cliqueRepetido(e)) UI.corte.abrir(c, buscar); });
        corpo.appendChild(linha);
      });
      devolverFoco();
    }
    const buscarDepois = debounce(buscar, 250);
    inCli.addEventListener('input', buscarDepois);
    inRef.addEventListener('input', buscarDepois);
    filtros.forEach((b) => b.addEventListener('click', () => {
      memoria.status = b.dataset.v; filtros.forEach((x) => x.classList.toggle('ativo', x === b)); mostrarOrdem(); buscar();
    }));
    bLimpar.addEventListener('click', () => { inCli.value = ''; inRef.value = ''; buscar(); inCli.focus(); });
    buscar();
    setTimeout(() => { if (!alvo.contains(document.activeElement)) inCli.focus(); }, 50); // já clicou num campo: não puxa o foco
    return { atualizar: buscar };
  }

  UI.telas.pesquisa = { render };
})();
