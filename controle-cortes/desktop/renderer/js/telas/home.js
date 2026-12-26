// HOME: painel grande de registro de produto + últimos lançamentos e retiradas.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, caixaErro, mostrarErro, toast, fmtData, fmtNum, fmtReal, hoje, totalCorte, estadoVazio, carregando, debounce, norm } = UI;
  const cc = () => window.cc;
  const PASSO = 8;

  function render(alvo, ctx) {
    let limite = PASSO;
    const perfil = ctx.login.perfilAtual || { nome: '' };
    const primeiroNome = String(perfil.nome || '').split(' ')[0];
    const dataLonga = () => new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

    // ----- Painel de registro -----
    const { campos, ligar } = UI.corte.camposCorte({}, { claro: true });
    const totalEl = h('strong', { class: 'reg-total-valor', text: fmtReal(0) });
    const totalDet = h('span', { class: 'reg-total-det', text: 'Preencha itens e valor por item' });
    const aviso = h('p', { class: 'reg-aviso', hidden: true });
    const erro = caixaErro();
    const bReg = botao({ texto: 'Registrar entrada', icone: 'entrada', classe: 'btn-claro btn-grande', tipo: 'submit' });
    const bLimpar = h('button', { class: 'link link-claro', type: 'button', text: 'Limpar campos' });
    const form = h('form', { class: 'reg-form', attrs: { novalidate: true } },
      h('div', { class: 'reg-campos' },
        h('div', { class: 'reg-linha reg-linha-1' }, campos.cliente, campos.referencia),
        h('div', { class: 'reg-linha reg-linha-2' }, campos.total_pecas, campos.valor_peca, campos.data_entrada),
        h('div', { class: 'reg-linha reg-linha-3' }, campos.observacao),
        h('div', { class: 'reg-linha reg-linha-validade' }, campos.data_validade),
        aviso, erro),
      h('div', { class: 'reg-total' },
        h('span', { class: 'rotulo', text: 'Valor total do produto' }),
        totalEl, totalDet,
        h('div', { class: 'reg-total-acoes' }, bReg, bLimpar)));
    const painel = h('section', { class: 'painel-registro' },
      h('div', { class: 'painel-registro-topo' },
        h('div', { class: 'titulo-ic' }, h('span', { class: 'titulo-ic-bola' }, icone('caixa', 20)),
          h('div', null, h('h2', { text: 'Registrar produto' }), h('p', { text: 'Lance a entrada de um produto no estoque.' })))),
      form);

    // ----- Últimos movimentos -----
    const lista = h('div', { class: 'mov-lista' }, carregando());
    const bMais = h('button', { class: 'mais-btn', type: 'button', hidden: true }, h('span', { text: 'Mostrar mais' }), icone('baixo', 18));
    const bMenos = h('button', { class: 'mais-btn menos-btn', type: 'button', hidden: true }, h('span', { text: 'Mostrar menos' }), icone('cima', 18));
    const rodapeMov = h('div', { class: 'mov-rodape' }, bMais, bMenos);
    const movCard = h('section', { class: 'cartao mov-cartao' },
      h('div', { class: 'cartao-topo' },
        h('div', { class: 'titulo-ic' }, h('span', { class: 'titulo-ic-bola claro' }, icone('relogio', 18)),
          h('div', null, h('h2', { text: 'Últimos lançamentos e retiradas' }), h('p', { text: 'Entradas e saídas mais recentes. Clique numa linha para ver o produto.' }))),
        h('div', { class: 'legenda' },
          h('span', { class: 'legenda-item' }, h('span', { class: 'mov-chip entrada' }, icone('entrada', 14)), 'Entrada'),
          h('span', { class: 'legenda-item' }, h('span', { class: 'mov-chip saida' }, icone('saida', 14)), 'Saída'))),
      h('div', { class: 'mov-cab' }, ['Movimento', 'Data', 'Cliente', 'Referência', 'Itens', 'Valor', ''].map((t) => h('span', { text: t }))),
      lista, rodapeMov);

    const olaEl = h('h1', { text: `Olá, ${primeiroNome}` });
    const quemEl = h('strong', { text: perfil.nome });
    const dataEl = h('p', { class: 'sub data-hoje', text: dataLonga() });
    limpar(alvo).append(
      h('div', { class: 'pagina-topo' },
        h('div', null, olaEl, dataEl),
        h('span', { class: 'quem-lanca', title: 'Os lançamentos e baixas ficam registrados com o nome deste perfil.' }, icone('usuario', 15), h('span', { text: 'Lançando como ' }), quemEl)),
      painel, movCard);

    // ----- Comportamento -----
    UI.corte.carregarClientes();
    ligar(form, (v) => {
      totalEl.textContent = fmtReal(v || 0);
      const p = Number(form.total_pecas.value), c = UI.paraCentavos(form.valor_peca.value);
      totalDet.textContent = v == null ? 'Preencha itens e valor por item' : `${UI.plural(p, 'item')} × ${fmtReal(c)}`;
      totalEl.classList.toggle('zerado', !v);
      totalEl.classList.toggle('longo', totalEl.textContent.length > 12); // ex.: R$ 152.344,70 não cabe em 34px a 1024 px
    });

    const verDuplicado = debounce(async () => {
      const cliente = form.cliente.value.trim(), referencia = form.referencia.value.trim();
      if (!cliente || !referencia) { aviso.hidden = true; return; }
      try {
        const l = await cc().cortes.pesquisar({ cliente, referencia, status: 'estoque', limite: 500 });
        // A resposta pode chegar depois de registrar/limpar ou de mudar o texto: só vale para o que está nos campos agora.
        if (form.cliente.value.trim() !== cliente || form.referencia.value.trim() !== referencia) return;
        const igual = l.find((c) => norm(c.cliente) === norm(cliente) && norm(c.referencia) === norm(referencia));
        aviso.hidden = !igual;
        if (igual) { limpar(aviso).append(icone('alerta', 16), h('span', { text: `Já existe um produto em estoque com este cliente e referência (entrada em ${fmtData(igual.data_entrada)}). Você pode registrar mesmo assim.` })); }
      } catch { aviso.hidden = true; }
    }, 400);
    form.cliente.addEventListener('input', verDuplicado);
    form.referencia.addEventListener('input', verDuplicado);

    function limparForm() {
      form.reset(); UI.definirData(form.data_entrada, hoje()); campos.data_validade.esconder(); aviso.hidden = true; mostrarErro(erro, '');
      form.total_pecas.dispatchEvent(new Event('input'));
    }
    bLimpar.addEventListener('click', () => { limparForm(); form.cliente.focus(); });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = UI.corte.lerCorte(form);
      if (r.erro) { mostrarErro(erro, r.erro); UI.focar(form, r.campo); return; }
      mostrarErro(erro, ''); ocupado(bReg, true);
      try {
        const c = await cc().cortes.criar(r.dados);
        toast(`Entrada registrada: Ref. ${c.referencia} — ${c.cliente}`);
        limparForm(); form.cliente.focus();
        UI.corte.carregarClientes();
        if (UI.app.atualizarAlertaValidade) UI.app.atualizarAlertaValidade();
        await carregarMovs(c.id);
      } catch (err) { mostrarErro(erro, err.message); UI.app.tratarErro(err, true); }
      finally { ocupado(bReg, false); }
    });

    // O botão clicado pode sumir (não há mais / voltou ao início): o foco (teclado) passa para o outro.
    const focoNoOutro = (b, outro) => { if (b.hidden && !outro.hidden) outro.focus(); };
    bMais.addEventListener('click', async () => { limite += PASSO * 2; ocupado(bMais, true); await carregarMovs(); ocupado(bMais, false); focoNoOutro(bMais, bMenos); });
    bMenos.addEventListener('click', async () => { limite = PASSO; await carregarMovs(); movCard.scrollIntoView({ block: 'nearest' }); focoNoOutro(bMenos, bMais); });

    async function carregarMovs(destacarId) {
      let movs;
      // Pede 1 a mais só para saber se existe mais (com exatamente `limite` movimentos, "Mostrar mais" não faria nada).
      try { movs = await cc().cortes.ultimosMovimentos({ limite: limite + 1 }); }
      catch (err) { if (UI.app.tratarErro(err, true)) return; limpar(lista).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar', texto: err.message })); return; }
      const temMais = movs.length > limite;
      movs = movs.slice(0, limite);
      const devolverFoco = UI.guardarFocoLinha(lista);
      limpar(lista);
      if (!movs.length) {
        lista.appendChild(estadoVazio({ icone: 'vazio', titulo: 'Nenhum lançamento ainda', texto: 'Registre o primeiro produto no painel acima. As entradas e saídas aparecem aqui.' }));
        rodapeMov.hidden = true; return;
      }
      movs.forEach((m) => {
        const c = m.corte; const ent = m.tipo === 'entrada';
        const linha = h('button', { class: ['mov-linha', destacarId && c.id === destacarId && ent && 'novo'], type: 'button', title: 'Abrir produto', data: { chave: m.tipo + ':' + c.id } },
          h('span', { class: 'mov-tipo' }, h('span', { class: ['mov-chip', ent ? 'entrada' : 'saida'] }, icone(ent ? 'entrada' : 'saida', 15)), h('span', { text: ent ? 'Entrada' : 'Saída' })),
          h('span', { class: 'mov-data', text: fmtData(m.data) }),
          h('span', { class: 'mov-cliente', text: c.cliente }),
          h('span', { class: 'mov-ref', text: c.referencia }),
          h('span', { class: 'mov-num', text: fmtNum(c.total_pecas) }),
          h('span', { class: 'mov-num mov-valor', text: fmtReal(totalCorte(c)) }),
          h('span', { class: 'mov-seta' }, icone('direita', 16)));
        linha.addEventListener('click', (e) => { if (!UI.cliqueRepetido(e)) UI.corte.abrir(c, () => carregarMovs()); });
        lista.appendChild(linha);
      });
      devolverFoco();
      bMais.hidden = !temMais;
      bMenos.hidden = limite <= PASSO;
      rodapeMov.hidden = bMais.hidden && bMenos.hidden;
    }
    carregarMovs();
    // Já clicou num campo da tela (computador lento: o timer atrasa): o foco não é puxado de volta para o Cliente.
    setTimeout(() => { if (!alvo.contains(document.activeElement)) form.cliente.focus(); }, 50);

    // Perfil renomeado (aqui ou em outro computador): o formulário em andamento não é apagado.
    function perfilMudou(nome) { olaEl.textContent = `Olá, ${String(nome || '').split(' ')[0]}`; quemEl.textContent = nome; }
    // O dia virou com a Home aberta (meia-noite, computador que dormiu): a data de entrada que ainda era "hoje"
    // passa para o dia novo (senão o produto lançado de manhã entrava com a data de ontem) e o calendário aceita hoje.
    let diaTela = hoje();
    function novoDia() {
      const d = hoje(); if (d === diaTela) return;
      const antes = diaTela; diaTela = d;
      dataEl.textContent = dataLonga();
      form.data_entrada.max = d;
      form.data_entrada.min = UI.corte.minEntrada(); // o limite de 12 meses anda junto com o dia
      if (form.data_entrada.value === antes) UI.definirData(form.data_entrada, d);
    }
    return { atualizar: () => carregarMovs(), perfilMudou, novoDia };
  }

  UI.telas.home = { render };
})();
