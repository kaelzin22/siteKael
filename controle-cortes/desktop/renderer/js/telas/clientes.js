// CLIENTES (somente super admin): todas as contas, situação do pagamento, liberar/bloquear/estender.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, caixaErro, mostrarErro, toast, abrirModal, confirmar, fmtData, fmtNum, fmtDataHora, tempoAtras, selo, estadoVazio, carregando, somarMeses, hoje, norm } = UI;
  const cc = () => window.cc;
  const NOMES = { pendente: 'Pendente', ativa: 'Ativa', atrasada: 'Atrasada', cancelada: 'Bloqueada' };
  const TIPOS = { pendente: 'aviso', ativa: 'estoque', atrasada: 'perigo', cancelada: 'saiu' };
  const memoria = { busca: '', status: 'todos' };

  const idDe = (x) => x.conta_id ?? x.id;
  const donoDe = (x) => x.dono_nome || (typeof x.dono === 'string' ? x.dono : '') || x.nome || '—';
  const usuariosDe = (x) => (Array.isArray(x.usuarios) ? x.usuarios.map((u) => (typeof u === 'string' ? u : u.usuario)).join(', ') : String(x.usuarios || ''));
  const numAparelhos = (x) => (Array.isArray(x.aparelhos) ? x.aparelhos.length : Number(x.aparelhos || 0));
  const numCortes = (x) => Number(x.cortes ?? x.num_cortes ?? 0);

  function render(alvo) {
    const stats = h('div', { class: 'stats stats-claros' });
    const inBusca = h('input', { type: 'search', placeholder: 'Buscar nome ou usuário', value: memoria.busca, attrs: { 'aria-label': 'Buscar conta' } });
    const filtros = [['todos', 'Todas'], ['ativa', 'Ativas'], ['atrasada', 'Atrasadas'], ['pendente', 'Pendentes'], ['cancelada', 'Bloqueadas']].map(([v, t]) =>
      h('button', { class: ['seg-btn', memoria.status === v && 'ativo'], type: 'button', data: { v }, text: t }));
    const corpo = h('div', { class: 'tabela-corpo' }, carregando());
    limpar(alvo).append(
      h('div', { class: 'pagina-topo' },
        h('div', null, h('h1', { text: 'Clientes' }), h('p', { class: 'sub', text: 'Contas que usam o sistema, situação da mensalidade e acesso.' })),
        botao({ texto: 'Atualizar', icone: 'atualizar', classe: 'btn-sec', aoClicar: carregar })),
      stats,
      h('section', { class: 'cartao tabela-cartao' },
        h('div', { class: 'cartao-topo' },
          h('div', { class: 'entrada-com-prefixo busca-admin' }, h('span', { class: 'prefixo-ic' }, icone('lupa', 17)), inBusca),
          h('div', { class: 'seg' }, filtros)),
        h('div', { class: 'tabela tab-clientes' },
          h('div', { class: 'tabela-cab' }, ['Conta', 'Situação', 'Pago até', 'Computadores', 'Cortes', 'Último acesso', 'Ações'].map((t) => h('span', { text: t }))),
          corpo)));

    let contas = [];
    function desenharStats() {
      const n = (s) => contas.filter((x) => x.status === s).length;
      const st = (ic, r, v, cls) => h('div', { class: ['stat-claro', cls] }, h('span', { class: 'stat-ic' }, icone(ic, 18)), h('div', null, h('span', { class: 'stat-rotulo', text: r }), h('strong', { text: v })));
      limpar(stats).append(
        st('pessoas', 'Contas', fmtNum(contas.length)),
        st('ok', 'Ativas', fmtNum(n('ativa'))),
        st('alerta', 'Atrasadas', fmtNum(n('atrasada')), n('atrasada') ? 'atencao' : ''),
        st('relogio', 'Pendentes', fmtNum(n('pendente'))),
        st('bloquear', 'Bloqueadas', fmtNum(n('cancelada'))));
    }
    function desenhar() {
      const q = norm(inBusca.value);
      const l = contas.filter((x) => (memoria.status === 'todos' || x.status === memoria.status) && (!q || norm(donoDe(x) + ' ' + usuariosDe(x)).includes(q)));
      limpar(corpo);
      if (!l.length) { corpo.appendChild(estadoVazio({ icone: 'pessoas', titulo: contas.length ? 'Nenhuma conta com esse filtro' : 'Nenhuma conta ainda' })); return; }
      l.forEach((x) => {
        const vencida = x.pago_ate && x.pago_ate < hoje();
        const ativa = x.status === 'ativa' || x.status === 'atrasada';
        const bLib = botao({ texto: ativa ? '+1 mês' : 'Liberar', icone: ativa ? 'calendarioMais' : 'cadeadoAberto', classe: 'btn-sec btn-peq', titulo: ativa ? 'Estender o acesso por mais 1 mês' : 'Liberar acesso por 1 mês' });
        const bBloq = x.status !== 'cancelada' ? botao({ texto: 'Bloquear', icone: 'bloquear', classe: 'btn-perigo-sec btn-peq', titulo: 'Bloquear acesso' }) : null;
        const bEd = h('button', { class: 'btn-icone', type: 'button', title: 'Editar conta', attrs: { 'aria-label': 'Editar conta' } }, icone('lapis', 16));
        corpo.appendChild(h('div', { class: 'tabela-linha linha-estatica' },
          h('span', { class: 'conta-cel' }, UI.avatar(donoDe(x), 'avatar-p'), h('span', { class: 'conta-txt' }, h('strong', { text: donoDe(x) }), h('span', { text: usuariosDe(x) }))),
          h('span', null, selo(NOMES[x.status] || x.status, TIPOS[x.status] || 'saiu')),
          h('span', { class: vencida ? 'txt-perigo' : '', text: x.pago_ate ? fmtData(x.pago_ate) : '—' }),
          h('span', { class: 'num', text: `${numAparelhos(x)} de 3` }),
          h('span', { class: 'num', text: fmtNum(numCortes(x)) }),
          h('span', { title: fmtDataHora(x.ultimo_acesso), text: tempoAtras(x.ultimo_acesso) }),
          h('span', { class: 'acoes-cel' }, bLib, bBloq, bEd)));
        bLib.addEventListener('click', async () => {
          const base = x.pago_ate && x.pago_ate > hoje() ? x.pago_ate : hoje();
          const novo = somarMeses(base, 1);
          ocupado(bLib, true);
          await salvar(x, { status: 'ativa', pago_ate: novo }, ativa ? `Acesso de ${donoDe(x)} estendido até ${fmtData(novo)}.` : `${donoDe(x)} liberado até ${fmtData(novo)}.`);
          ocupado(bLib, false);
        });
        if (bBloq) bBloq.addEventListener('click', async () => {
          const ok = await confirmar({ titulo: 'Bloquear conta?', mensagem: `${donoDe(x)} perde o acesso ao sistema quando a licença offline vencer (até 3 dias). Os dados continuam guardados.`, textoOk: 'Bloquear', perigo: true });
          if (ok) await salvar(x, { status: 'cancelada' }, `Conta de ${donoDe(x)} bloqueada.`);
        });
        bEd.addEventListener('click', () => editar(x));
      });
    }
    async function salvar(x, campos, msg) {
      try {
        const r = await cc().admin.atualizarCliente(idDe(x), campos);
        Object.assign(x, campos, r && typeof r === 'object' ? r : {});
        toast(msg); desenharStats(); desenhar(); return true;
      } catch (err) { UI.app.tratarErro(err); return false; }
    }
    function editar(x) {
      const sel = h('select', { name: 'status' }, Object.entries(NOMES).map(([v, t]) => h('option', { value: v, text: t })));
      sel.value = x.status;
      const erro = caixaErro();
      const form = h('form', { id: 'f-conta', class: 'form-modal', attrs: { novalidate: true } },
        h('div', { class: 'grade-2' },
          h('label', { class: 'campo' }, h('span', { class: 'rotulo', text: 'Situação' }), sel),
          UI.campoData({ rotulo: 'Pago até', nome: 'pago_ate', valor: x.pago_ate || '' })),
        campo({ rotulo: 'Observação interna', nome: 'observacao', tipo: 'textarea', valor: x.observacao || '', placeholder: 'Ex.: combinou pagar dia 10', attrs: { maxlength: 300 } }),
        erro);
      const bSalvar = botao({ texto: 'Salvar', icone: 'salvar', classe: 'btn-pri', tipo: 'submit', attrs: { form: 'f-conta' } });
      const bCanc = botao({ texto: 'Cancelar' });
      const m = abrirModal({ titulo: 'Conta de ' + donoDe(x), subtitulo: usuariosDe(x), icone: 'predio', largura: 'm', corpo: form, rodape: [bCanc, bSalvar] });
      bCanc.addEventListener('click', () => m.fechar());
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (form.querySelector('.data-txt').value && !form.pago_ate.value) return mostrarErro(erro, 'Data inválida. Use dd/mm/aaaa.');
        if (sel.value === 'ativa' && !form.pago_ate.value) return mostrarErro(erro, 'Para liberar, informe até quando está pago.');
        ocupado(bSalvar, true);
        const ok = await salvar(x, { status: sel.value, pago_ate: form.pago_ate.value || null, observacao: form.observacao.value.trim() }, 'Conta atualizada.');
        ocupado(bSalvar, false);
        if (ok) m.fechar();
      });
    }
    async function carregar() {
      limpar(corpo).appendChild(carregando());
      try { contas = await cc().admin.clientes(); }
      catch (err) { limpar(corpo).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar as contas', texto: err.message })); return; }
      desenharStats(); desenhar();
    }
    inBusca.addEventListener('input', () => { memoria.busca = inBusca.value; desenhar(); });
    filtros.forEach((b) => b.addEventListener('click', () => { memoria.status = b.dataset.v; filtros.forEach((f) => f.classList.toggle('ativo', f === b)); desenhar(); }));
    carregar();
    return { atualizar: carregar };
  }

  UI.telas.clientes = { render };
})();
