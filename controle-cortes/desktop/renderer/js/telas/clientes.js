// CLIENTES (somente super admin, v3): todas as contas, situação da assinatura, perfis, último pagamento.
// O pagamento libera SOZINHO; as ações daqui são exceções e TODAS pedem a senha do administrador.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, campoSenha, campoData, caixaErro, mostrarErro, toast, abrirModal, fmtData, fmtNum, fmtReal, fmtDataHora, tempoAtras, selo, estadoVazio, carregando, somarDias, DIAS_MENSALIDADE, hojeBrasil, norm, avatar } = UI;
  const cc = () => window.cc;
  const memoria = { busca: '', filtro: 'todos' };

  // Situação exibida: bloqueada > teste grátis (acesso vem do teste) > pendente (nunca pagou) > vencida (licença inativa) > ativa.
  function situacao(x) {
    if (x.status === 'cancelada') return 'bloqueada';
    if (x.em_teste) return 'teste';
    if (x.estornado) return 'vencida'; // estorno/contestação tirou o acesso (QA 24): conta como vencida, selo "Estornado"
    if (x.status === 'pendente' && !x.pago_ate) return 'pendente';
    if (x.licenca_ativa === false || x.status === 'atrasada' || x.status === 'pendente' || (x.pago_ate && x.pago_ate < hojeBrasil())) return 'vencida';
    return 'ativa';
  }
  const NOMES = { ativa: 'Ativa', teste: 'Teste grátis', vencida: 'Vencida', pendente: 'Pendente', bloqueada: 'Bloqueada' };
  const TIPOS = { ativa: 'estoque', teste: 'aviso', vencida: 'perigo', pendente: 'aviso', bloqueada: 'saiu' };
  // Opções do teste grátis (a nuvem só aceita estas).
  const OPCOES_TESTE = [[24, '24 horas', '1 dia'], [48, '48 horas', '2 dias'], [72, '72 horas', '3 dias']];
  // "Teste até 27/12 14:30" (horário de Brasília) enquanto o teste vale; "Teste acabou ..." depois, se não pagou.
  const textoTeste = (x) => (x.em_teste && x.teste_ate ? `Teste até ${UI.fmtDataHoraBrasil(x.teste_ate)}`
    : x.teste_acabou && x.teste_ate ? `Teste acabou ${UI.fmtDataHoraBrasil(x.teste_ate)}` : '');
  const idDe = (x) => x.conta_id ?? x.id;
  const perfisDe = (x) => (Array.isArray(x.perfis) ? x.perfis.map((p) => (typeof p === 'string' ? p : p.nome)).filter(Boolean) : []);
  const numAparelhos = (x) => (Array.isArray(x.aparelhos) ? x.aparelhos.length : Number(x.aparelhos || 0));
  const numCortes = (x) => Number(x.cortes ?? x.num_cortes ?? 0);
  // "2 de 5 PCs · 1 usando" (até 5 computadores com a conta, 3 usando ao mesmo tempo).
  const textoPcs = (x) => `${numAparelhos(x)} de 5 PCs` + (typeof x.aparelhos_em_uso === 'number' ? ` · ${x.aparelhos_em_uso} usando` : '');
  const FORMAS = { PIX: 'Pix', BOLETO: 'Boleto' };
  function textoDias(x) {
    // dias_restantes do back-end nunca é negativo; com pago_ate calculamos aqui para mostrar "venceu há N dias".
    const d = x.pago_ate ? UI.diasEntre(hojeBrasil(), x.pago_ate) : (typeof x.dias_restantes === 'number' ? x.dias_restantes : null);
    if (d == null) return '';
    if (d < 0) return d === -1 ? 'venceu ontem' : `venceu há ${fmtNum(-d)} dias`;
    if (d === 0) return 'vence hoje';
    return d === 1 ? 'falta 1 dia' : `faltam ${fmtNum(d)} dias`;
  }
  function ultimoPagamento(x) {
    const u = x.ultimo_pagamento;
    if (!u) return { data: '—', det: 'nenhum ainda' };
    const dataLocal = (iso) => (String(iso).includes('T') && !isNaN(new Date(iso)) ? new Date(iso).toLocaleDateString('pt-BR') : fmtData(iso));
    if (typeof u === 'string') return { data: dataLocal(u), det: tempoAtras(u) };
    return { data: dataLocal(u.pago_em || u.data), det: [FORMAS[u.forma] || u.forma, u.valor_centavos != null ? fmtReal(u.valor_centavos) : null].filter(Boolean).join(' · ') };
  }

  function render(alvo) {
    const stats = h('div', { class: 'stats stats-claros' });
    const inBusca = h('input', { type: 'search', placeholder: 'Buscar conta, usuário ou perfil', value: memoria.busca, attrs: { 'aria-label': 'Buscar conta' } });
    const filtros = [['todos', 'Todas'], ['ativa', 'Ativas'], ['teste', 'Em teste'], ['vencida', 'Vencidas'], ['pendente', 'Pendentes'], ['bloqueada', 'Bloqueadas']].map(([v, t]) =>
      h('button', { class: ['seg-btn', memoria.filtro === v && 'ativo'], type: 'button', data: { v }, text: t }));
    const corpo = h('div', { class: 'tabela-corpo' }, carregando());
    limpar(alvo).append(
      h('div', { class: 'pagina-topo' },
        h('div', null, h('h1', { text: 'Clientes' }), h('p', { class: 'sub', text: 'Contas que usam o sistema. O pagamento libera sozinho; as ações abaixo são exceções e pedem a sua senha.' })),
        botao({ texto: 'Atualizar', icone: 'atualizar', classe: 'btn-sec', aoClicar: carregar })),
      stats,
      h('section', { class: 'cartao tabela-cartao' },
        h('div', { class: 'cartao-topo' },
          h('div', { class: 'entrada-com-prefixo busca-admin' }, h('span', { class: 'prefixo-ic' }, icone('lupa', 17)), inBusca),
          h('div', { class: 'seg' }, filtros)),
        h('div', { class: 'tabela tab-clientes' },
          h('div', { class: 'tabela-cab' }, ['Conta e perfis', 'Situação', 'Pago até', 'Últ. pagamento', 'Uso', 'Ações'].map((t) => h('span', { text: t }))),
          corpo)));

    let contas = [];
    function desenharStats() {
      const n = (s) => contas.filter((x) => situacao(x) === s).length;
      const st = (ic, r, v, cls) => h('div', { class: ['stat-claro', cls] }, h('span', { class: 'stat-ic' }, icone(ic, 18)), h('div', null, h('span', { class: 'stat-rotulo', text: r }), h('strong', { text: v })));
      limpar(stats).append(
        st('pessoas', 'Contas', fmtNum(contas.length)),
        st('ok', 'Ativas', fmtNum(n('ativa'))),
        st('relogio', 'Em teste', fmtNum(n('teste'))), // sem ele a soma dos quadros não dava o total de contas
        st('alerta', 'Vencidas', fmtNum(n('vencida')), n('vencida') ? 'atencao' : ''),
        st('documento', 'Pendentes', fmtNum(n('pendente'))),
        st('bloquear', 'Bloqueadas', fmtNum(n('bloqueada'))));
    }
    function desenhar() {
      const q = norm(inBusca.value);
      const l = contas.filter((x) => (memoria.filtro === 'todos' || situacao(x) === memoria.filtro)
        && (!q || norm([x.nome, x.usuario, ...perfisDe(x)].join(' ')).includes(q)));
      // Redesenho depois de uma ação (+1 mês, bloquear...): o foco volta para o mesmo botão da mesma conta.
      const devolverFoco = UI.guardarFocoLinha(corpo);
      limpar(corpo);
      if (!l.length) { corpo.appendChild(estadoVazio({ icone: 'pessoas', titulo: contas.length ? 'Nenhuma conta com esse filtro' : 'Nenhuma conta ainda' })); return; }
      l.forEach((x) => {
        const sit = situacao(x);
        const perfis = perfisDe(x);
        const up = ultimoPagamento(x);
        const dias = textoDias(x);
        const ch = (a) => ({ 'data-chave': idDe(x) + ':' + a });
        const bMes = botao({ texto: '+1 mês', icone: 'calendarioMais', classe: 'btn-sec btn-peq', titulo: 'Dar mais 30 dias de acesso', attrs: ch('mes') });
        const bBloq = sit === 'bloqueada'
          ? botao({ texto: 'Desbloquear', icone: 'cadeadoAberto', classe: 'btn-sec btn-peq', titulo: 'Desbloquear conta', attrs: ch('bloq') })
          : botao({ texto: 'Bloquear', icone: 'bloquear', classe: 'btn-perigo-sec btn-peq', titulo: 'Bloquear acesso', attrs: ch('bloq') });
        const bMais = h('button', { class: 'btn-icone', type: 'button', title: 'Vencimento e observação', attrs: { 'aria-label': 'Mais ações: vencimento e observação', ...ch('mais') } }, icone('lapis', 16));
        const bTeste = h('button', { class: ['btn-icone', 'btn-teste-gratis', sit === 'teste' && 'ativo'], type: 'button', title: 'Teste grátis (24, 48 ou 72 horas)', attrs: { 'aria-label': 'Teste grátis', ...ch('teste') } }, icone('relogio', 16));
        const tTeste = textoTeste(x);
        corpo.appendChild(h('div', { class: 'tabela-linha linha-estatica', data: { conta: idDe(x) } },
          h('span', { class: 'conta-cel' }, avatar(x.nome, 'avatar-p avatar-conta'),
            h('span', { class: 'conta-txt' },
              h('strong', { text: x.nome || '—' }),
              h('span', { text: '@' + (x.usuario || '—') }),
              h('span', { class: 'conta-perfis', title: perfis.join(', ') }, icone('pessoas', 13), h('span', { text: perfis.length ? `${perfis.join(', ')} (${perfis.length} de 3)` : 'Nenhum perfil ainda' })),
              h('span', { class: 'conta-uso', text: `${UI.plural(numCortes(x), 'produto')} · ${textoPcs(x)} · acesso ${tempoAtras(x.ultimo_acesso)}` }),
              x.observacao ? h('span', { class: 'conta-obs', title: x.observacao }, icone('documento', 13), h('span', { text: x.observacao })) : null)),
          h('span', null, sit === 'vencida' && x.estornado ? selo('Estornado', 'perigo') : selo(NOMES[sit], TIPOS[sit])),
          h('span', { class: 'cel-2l' }, h('strong', { class: sit === 'vencida' ? 'txt-perigo' : '', text: x.pago_ate ? fmtData(x.pago_ate) : '—' }), dias ? h('span', { class: sit === 'vencida' ? 'txt-perigo' : '', text: dias }) : null,
            tTeste ? h('span', { class: ['cel-teste', !x.em_teste && 'txt-perigo'], title: 'Horário de Brasília', text: tTeste }) : null),
          h('span', { class: 'cel-2l' }, h('strong', { text: up.data }), up.det ? h('span', { text: up.det }) : null),
          h('span', { class: 'cel-2l', title: 'Último acesso: ' + fmtDataHora(x.ultimo_acesso) },
            h('strong', { text: UI.plural(numCortes(x), 'produto') }),
            h('span', { text: textoPcs(x) }),
            h('span', { text: 'acesso ' + tempoAtras(x.ultimo_acesso) })),
          h('span', { class: 'acoes-cel' }, bMes, bBloq, bMais, bTeste)));
        bTeste.addEventListener('click', () => testeGratis(x, sit));
        bMes.addEventListener('click', () => {
          const base = x.pago_ate && x.pago_ate > hojeBrasil() ? x.pago_ate : hojeBrasil(); // como a nuvem (dia de Brasília)
          const novo = somarDias(base, DIAS_MENSALIDADE); // 30 dias (QA 27), como a nuvem
          acao(x, { acao: 'mais_um_mes', titulo: 'Dar mais um mês', icone: 'calendarioMais', textoOk: 'Dar mais um mês',
            mensagem: `${x.nome} fica liberada até ${fmtData(novo)}. Use só em casos especiais: o pagamento normal já libera sozinho.`,
            sucesso: `${x.nome}: acesso até ${fmtData(novo)}.` });
        });
        bBloq.addEventListener('click', () => {
          if (sit === 'bloqueada') {
            const pago = x.pago_ate && x.pago_ate >= hojeBrasil();
            acao(x, { acao: 'desbloquear', titulo: 'Desbloquear conta', icone: 'cadeadoAberto', textoOk: 'Desbloquear',
              mensagem: pago ? `${x.nome} volta a ter acesso (pago até ${fmtData(x.pago_ate)}).` : `${x.nome} deixa de estar bloqueada, mas o pagamento está vencido: o acesso volta quando pagar (ou dê mais um mês).`,
              sucesso: `${x.nome} desbloqueada.` });
          } else {
            acao(x, { acao: 'bloquear', titulo: 'Bloquear conta', icone: 'bloquear', textoOk: 'Bloquear', perigo: true,
              mensagem: `${x.nome} perde o acesso ao sistema (em até 30 segundos). Os dados continuam guardados. Volta sozinha quando um pagamento cair (ou quando você desbloquear).`,
              sucesso: `${x.nome} bloqueada.` });
          }
        });
        bMais.addEventListener('click', () => maisAcoes(x));
      });
      devolverFoco();
    }

    // Modal genérico de ação do admin: campos extras (opcional) + senha do admin obrigatória.
    // Senha errada → erro no próprio modal, nada muda.
    function acao(x, { acao: nomeAcao, titulo, icone: ic, mensagem, textoOk, perigo, extras, ler, sucesso }) {
      const erro = caixaErro();
      const form = h('form', { class: 'form-modal', attrs: { novalidate: true } },
        mensagem ? h('p', { class: 'texto-modal', text: mensagem }) : null,
        extras || null,
        h('div', { class: 'senha-admin' },
          campoSenha({ rotulo: 'Sua senha de administrador', nome: 'senha_admin', placeholder: 'Digite sua senha para confirmar', autocomplete: 'current-password' })),
        erro);
      form.id = 'f-admin-' + Date.now();
      const bOk = botao({ texto: textoOk, icone: perigo ? 'bloquear' : 'check', classe: perigo ? 'btn-perigo' : 'btn-pri', tipo: 'submit', attrs: { form: form.id } });
      const bNao = botao({ texto: 'Cancelar' });
      const m = abrirModal({ titulo, subtitulo: `${x.nome} · @${x.usuario}`, icone: ic, largura: 'p', corpo: form, rodape: [bNao, bOk], classe: perigo ? 'modal-perigo' : '' });
      bNao.addEventListener('click', () => m.fechar());
      // Reforço do foco inicial — só se ele não está num campo do formulário (a pessoa já clicou na senha: não puxa de volta).
      setTimeout(() => { const alvoFoco = extras ? form.querySelector('input:not([type=date]), textarea') : form.senha_admin; if (alvoFoco && !form.contains(document.activeElement)) alvoFoco.focus(); }, 40);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        let dados = {};
        if (ler) { const r = ler(form); if (r.erro) return mostrarErro(erro, r.erro); dados = r.dados || {}; }
        const senha = form.senha_admin.value;
        if (!senha) { mostrarErro(erro, 'Digite sua senha de administrador para confirmar.'); return form.senha_admin.focus(); }
        mostrarErro(erro, ''); ocupado(bOk, true);
        try {
          await cc().admin.acao(idDe(x), { acao: nomeAcao, senha, ...dados });
          m.fechar(); toast(sucesso || 'Conta atualizada.'); carregar();
        } catch (err) {
          if (err && err.codigo === 'SENHA_INCORRETA') { mostrarErro(erro, 'Senha incorreta. Nada foi alterado.'); form.senha_admin.select(); }
          else if (!UI.app.tratarErro(err, true)) mostrarErro(erro, err.message);
        } finally { ocupado(bOk, false); }
      });
    }

    // Teste grátis: 24, 48 ou 72 horas a partir de AGORA (relógio da nuvem). Dar de novo substitui o anterior.
    function testeGratis(x, sit) {
      const opcoes = h('fieldset', { class: 'teste-opcoes' },
        h('legend', { text: 'Duração do teste grátis' }),
        OPCOES_TESTE.map(([v, t, d], i) => h('label', { class: 'teste-opcao' },
          h('input', { type: 'radio', name: 'horas', value: String(v), checked: i === 0 }),
          h('strong', { text: t }), h('span', { text: d }))));
      const avisos = [];
      if (sit === 'bloqueada') avisos.push('Esta conta está bloqueada: desbloqueie antes de dar o teste grátis.');
      else if (x.licenca_ativa && !x.em_teste && x.pago_ate) avisos.push(`A conta já está paga até ${fmtData(x.pago_ate)}: o teste só faz diferença se acabar depois disso.`);
      if (x.em_teste && x.teste_ate) avisos.push(`Já está em teste até ${UI.fmtDataHoraBrasil(x.teste_ate)}. O novo teste substitui esse (conta a partir de agora, não soma).`);
      acao(x, {
        acao: 'teste_gratis', titulo: 'Teste grátis', icone: 'relogio', textoOk: 'Dar teste grátis',
        mensagem: ['A conta pode usar o sistema normalmente até o fim do teste. Depois, trava como uma assinatura vencida e pede para assinar.', ...avisos].join(' '),
        extras: opcoes,
        ler: (f) => {
          const marcado = f.querySelector('input[name=horas]:checked');
          return marcado ? { dados: { horas: Number(marcado.value) } } : { erro: 'Escolha 24, 48 ou 72 horas.' };
        },
        sucesso: `${x.nome}: teste grátis liberado.`,
      });
    }

    function maisAcoes(x) {
      const opc = (ic, t, d, fn) => h('button', { class: 'opcao', type: 'button', on: { click: () => { m.fechar(); fn(); } } },
        h('span', { class: 'opcao-ic' }, icone(ic, 20)), h('span', { class: 'opcao-txt' }, h('strong', { text: t }), h('span', { text: d })), icone('direita', 18, 'opcao-seta'));
      const m = abrirModal({
        titulo: x.nome, subtitulo: '@' + x.usuario, icone: 'predio', largura: 'p',
        corpo: h('div', { class: 'opcoes' },
          opc('calendario', 'Definir vencimento', x.pago_ate ? `Hoje: pago até ${fmtData(x.pago_ate)}` : 'Ainda sem data de vencimento', () => definirVencimento(x)),
          opc('documento', 'Observação interna', x.observacao ? x.observacao : 'Anotação só para você (ex.: combinou pagar dia 10)', () => observacao(x)),
          opc('notebook', 'Computadores', 'Ver os computadores da conta (só ver)', () => verComputadores(x))),
      });
    }
    // Só ver: computadores da conta, bloqueados e pedidos esperando o "Permitir" no e-mail.
    async function verComputadores(x) {
      const corpo = h('div', { class: 'lista-admin-pcs' }, UI.carregando());
      abrirModal({ titulo: 'Computadores', subtitulo: x.nome + ' · @' + x.usuario, icone: 'notebook', largura: 'm', corpo });
      let r;
      try { r = await cc().admin.aparelhos(idDe(x)); }
      catch (err) { if (!UI.app.tratarErro(err, true)) limpar(corpo).appendChild(UI.estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar', texto: err.message })); return; }
      if (!corpo.isConnected) return;
      const linha = (ic, nome, subs, extra) => h('div', { class: 'aparelho' }, h('span', { class: 'aparelho-ic' }, icone(ic, 20)),
        h('div', { class: 'aparelho-txt' }, h('strong', null, nome || 'Computador', extra || null), h('span', { class: 'aparelho-sub' }, subs.filter(Boolean).map((t) => h('span', { text: t })))));
      const ap = (r && r.aparelhos) || [], bl = (r && r.bloqueados) || [], pe = Number((r && r.pedidos_pendentes) || 0);
      UI.anexar(limpar(corpo), [
        h('h3', { text: `Na conta (${ap.length} de 5)` }),
        ap.length ? ap.map((a) => linha('notebook', a.nome, [a.so, 'Último acesso: ' + (a.ultimo_acesso ? fmtDataHora(a.ultimo_acesso) : '—')],
          [a.principal ? h('span', { class: 'selo-principal' }, icone('coroa', 12), 'Principal') : null, a.em_uso ? h('span', { class: 'aparelho-usando', text: 'Usando agora' }) : null]))
          : h('p', { class: 'dica', text: 'Nenhum computador.' }),
        h('h3', { text: `Bloqueados (${bl.length})` }),
        bl.length ? bl.map((b) => linha('bloquear', b.nome, [b.so, b.bloqueado_em ? 'Bloqueado em ' + fmtDataHora(b.bloqueado_em) : ''])) : h('p', { class: 'dica', text: 'Nenhum computador bloqueado.' }),
        pe > 0 ? h('p', { class: 'dica', text: pe === 1 ? '1 computador novo esperando o "Permitir" no e-mail da conta.' : `${pe} computadores novos esperando o "Permitir" no e-mail da conta.` }) : null]);
    }
    function definirVencimento(x) {
      const MAXIMO = '2999-12-31'; // a nuvem não aceita depois disso
      const cData = campoData({ rotulo: 'Pago até', nome: 'pago_ate', valor: x.pago_ate || '', max: MAXIMO });
      acao(x, {
        acao: 'definir_vencimento', titulo: 'Definir vencimento', icone: 'calendario', textoOk: 'Salvar vencimento',
        mensagem: 'A conta fica liberada até a data escolhida (inclusive). Use só para corrigir casos especiais.',
        extras: cData,
        ler: (f) => (!f.pago_ate.value ? { erro: 'Data inválida. Use dd/mm/aaaa.' }
          : f.pago_ate.value > MAXIMO ? { erro: 'A data pode ser no máximo 31/12/2999.' }
            : { dados: { pago_ate: f.pago_ate.value } }),
        sucesso: 'Vencimento atualizado.',
      });
    }
    function observacao(x) {
      const cObs = campo({ rotulo: 'Observação interna', nome: 'observacao', tipo: 'textarea', valor: x.observacao || '', placeholder: 'Ex.: combinou pagar dia 10', attrs: { maxlength: 300 } });
      acao(x, {
        acao: 'observacao', titulo: 'Observação interna', icone: 'documento', textoOk: 'Salvar observação',
        extras: cObs, ler: (f) => ({ dados: { observacao: f.observacao.value.trim() } }), sucesso: 'Observação salva.',
      });
    }

    async function carregar() {
      if (!corpo.querySelector('.tabela-linha')) limpar(corpo).appendChild(carregando());
      try { contas = await cc().admin.clientes(); }
      catch (err) { if (!UI.app.tratarErro(err, true)) limpar(corpo).appendChild(estadoVazio({ icone: 'alerta', titulo: 'Não foi possível carregar as contas', texto: err.message })); return; }
      if (!corpo.isConnected) return;
      desenharStats(); desenhar();
    }
    inBusca.addEventListener('input', () => { memoria.busca = inBusca.value; desenhar(); });
    filtros.forEach((b) => b.addEventListener('click', () => { memoria.filtro = b.dataset.v; filtros.forEach((f) => f.classList.toggle('ativo', f === b)); desenhar(); }));
    carregar();
    return { atualizar: carregar };
  }

  UI.telas.clientes = { render };
})();
