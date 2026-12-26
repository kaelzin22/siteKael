// Produto (no código: "corte"): campos do formulário (usados na Home e na edição) e modal de detalhe com as ações.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, botao, ocupado, campo, campoData, definirData, caixaErro, mostrarErro, toast, abrirModal, confirmar, fmtData, fmtNum, fmtReal,
    paraCentavos, valorParaCampo, hoje, diasEmEstoque, totalCorte, seloCorte, autocompletar, situacaoValidade } = UI;
  // Depois de registrar/editar/dar baixa/excluir: o alerta de vencimento (canto de baixo, à esquerda) se atualiza.
  const avisarValidade = () => { if (UI.app && UI.app.atualizarAlertaValidade) UI.app.atualizarAlertaValidade(); };

  /**
   * Data de validade (opcional, para quem vende produto que vence — ex.: mercado). Fica escondida atrás do link
   * "+ Adicionar data de validade" para não atrapalhar quem não usa. `claro`: link para o fundo escuro da Home.
   */
  function campoValidade(valor, claro) {
    const cData = campoData({ rotulo: 'Data de validade (opcional)', nome: 'data_validade', valor: valor || '', min: UI.VALIDADE_MIN, max: UI.VALIDADE_MAX, classe: 'campo-validade' });
    const bAdd = h('button', { class: ['link', 'link-validade', claro && 'link-claro'], type: 'button', text: '+ Adicionar data de validade' });
    const bTirar = h('button', { class: ['link', 'link-validade-tirar', claro && 'link-claro'], type: 'button', text: 'Remover validade' });
    const caixa = h('div', { class: 'validade-caixa', hidden: !valor }, cData, bTirar);
    bAdd.hidden = !!valor;
    const iso = cData.querySelector('.data-iso'), txt = cData.querySelector('.data-txt');
    bAdd.addEventListener('click', () => { caixa.hidden = false; bAdd.hidden = true; txt.focus(); });
    function esconder() { definirData(iso, ''); txt.value = ''; caixa.hidden = true; bAdd.hidden = false; }
    bTirar.addEventListener('click', () => { esconder(); bAdd.focus(); });
    const el = h('div', { class: 'validade' }, bAdd, caixa);
    el.esconder = esconder;
    return el;
  }
  const cc = () => window.cc;

  let cacheClientes = [];
  async function carregarClientes() {
    try { cacheClientes = await cc().clientes(); } catch { /* sem lista, sem autocompletar */ }
    return cacheClientes;
  }

  // Data de entrada: no máximo 12 meses para trás (mesma regra do núcleo). Um ano digitado errado fazia o produto
  // sumir pela retenção. 29/02 menos 12 meses vira 28/02.
  function minEntrada() {
    const [a, m, d] = hoje().split('-').map(Number);
    const ultimo = new Date(Date.UTC(a - 1, m, 0)).getUTCDate();
    return `${a - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, ultimo)).padStart(2, '0')}`;
  }
  // Corte antigo que já está no estoque: a data dele continua valendo na edição (só não pode ir para antes do limite).
  const minParaCampo = (atual) => (atual && atual < minEntrada() ? atual : minEntrada());

  // Cria os campos do corte. Retorna {campos:{...}, ligar(form, aoTotal)}.
  function camposCorte(v = {}, { claro = false } = {}) {
    const campos = {
      cliente: campo({ rotulo: 'Cliente', nome: 'cliente', valor: v.cliente, placeholder: 'Nome do cliente', icone: 'predio', attrs: { maxlength: 120 } }),
      referencia: campo({ rotulo: 'Referência', nome: 'referencia', valor: v.referencia, placeholder: 'ex.: CAM-1024', icone: 'etiqueta', attrs: { maxlength: 60 } }),
      total_pecas: campo({ rotulo: 'Total de itens', nome: 'total_pecas', tipo: 'text', valor: v.total_pecas, placeholder: '0', icone: 'caixa', attrs: { inputmode: 'numeric', maxlength: 13 } }),
      valor_peca: campo({ rotulo: 'Valor por item', nome: 'valor_peca', valor: v.valor_peca_centavos != null ? valorParaCampo(v.valor_peca_centavos) : '', placeholder: '0,00', prefixo: 'R$', attrs: { inputmode: 'decimal', maxlength: 16 } }),
      data_entrada: campoData({ rotulo: 'Data de entrada', nome: 'data_entrada', valor: v.data_entrada || hoje(), min: minParaCampo(v.data_entrada), max: hoje() }),
      observacao: campo({ rotulo: 'Observação', nome: 'observacao', tipo: 'textarea', valor: v.observacao, placeholder: 'Opcional', attrs: { maxlength: 500 } }),
      data_validade: campoValidade(v.data_validade, claro),
    };
    function ligar(form, aoTotal) {
      const inpPecas = form.querySelector('[name=total_pecas]');
      inpPecas.addEventListener('input', () => { const s = inpPecas.selectionStart; const nv = inpPecas.value.replace(/\D/g, ''); if (nv !== inpPecas.value) { inpPecas.value = nv; inpPecas.setSelectionRange(s - 1, s - 1); } });
      const calc = () => {
        const pecas = Number(form.total_pecas.value), cent = paraCentavos(form.valor_peca.value);
        aoTotal(pecas > 0 && pecas <= 10_000_000 && Number.isFinite(cent) ? pecas * cent : null);
      };
      ['total_pecas', 'valor_peca'].forEach((n) => form[n].addEventListener('input', calc));
      form.valor_peca.addEventListener('blur', () => { const c = paraCentavos(form.valor_peca.value); if (Number.isFinite(c)) form.valor_peca.value = valorParaCampo(c); });
      autocompletar(form.cliente, () => cacheClientes);
      calc();
      return calc;
    }
    return { campos, ligar };
  }

  // Lê e valida. Retorna {dados} ou {erro, campo}. `original`: o corte sendo editado (a data dele, mesmo antiga, vale).
  function lerCorte(form, original) {
    const cliente = form.cliente.value.trim(), referencia = form.referencia.value.trim();
    const total_pecas = Number(form.total_pecas.value);
    const valor_peca_centavos = paraCentavos(form.valor_peca.value);
    const data_entrada = form.data_entrada.value;
    if (!UI.temTexto(cliente)) return { erro: 'Informe o cliente.', campo: 'cliente' };
    if (!UI.temTexto(referencia)) return { erro: 'Informe a referência.', campo: 'referencia' };
    if (!Number.isInteger(total_pecas) || total_pecas <= 0) return { erro: 'Informe o total de itens (número inteiro maior que zero).', campo: 'total_pecas' };
    // Mesmo limite do núcleo. O campo aceita colar "1.000.000" (com pontos): com maxlength 7 a colagem era cortada em
    // "1.000.0" e virava 10000 itens sem aviso.
    if (total_pecas > 10_000_000) return { erro: 'Total de itens muito alto (máximo 10.000.000).', campo: 'total_pecas' };
    if (!Number.isFinite(valor_peca_centavos)) return { erro: 'Valor por item inválido. Exemplo: 12,50', campo: 'valor_peca' };
    // Mesmo limite do núcleo (lib/corte.js), com uma mensagem que diz qual é o máximo.
    if (valor_peca_centavos > 100_000_000) return { erro: 'Valor por item muito alto (máximo R$ 1.000.000,00).', campo: 'valor_peca' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data_entrada)) return { erro: 'Data de entrada inválida. Use dd/mm/aaaa.', campo: 'data_entrada' };
    if (data_entrada > hoje()) return { erro: 'A data de entrada não pode ser depois de hoje.', campo: 'data_entrada' };
    if (data_entrada < minEntrada() && !(original && data_entrada === original.data_entrada)) {
      return { erro: `A data de entrada pode ser de no máximo 12 meses atrás (a partir de ${fmtData(minEntrada())}).`, campo: 'data_entrada' };
    }
    // Validade (opcional): escondida ou vazia = sem validade. Pode ser antes da entrada ou já vencida (mercado
    // registra produto vencido); não segue a regra dos 12 meses.
    let data_validade = null;
    const isoV = form.data_validade;
    if (isoV && !isoV.closest('.validade-caixa').hidden) {
      const txtV = isoV.parentNode.querySelector('.data-txt');
      if (txtV.value.trim() && !isoV.value) return { erro: 'Data de validade inválida. Use dd/mm/aaaa.', campo: 'data_validade' };
      if (isoV.value && (isoV.value < UI.VALIDADE_MIN || isoV.value > UI.VALIDADE_MAX)) return { erro: 'A data de validade deve ser entre 01/01/2000 e 31/12/2100.', campo: 'data_validade' };
      data_validade = isoV.value || null;
    }
    const dados = { cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, observacao: form.observacao.value.trim(), data_validade };
    return { dados };
  }

  function textoDias(saiu, d) {
    if (saiu) return d === 0 ? 'Saiu no mesmo dia da entrada' : `Ficou ${fmtNum(d)} dia${d > 1 ? 's' : ''} em estoque`;
    return d === 0 ? 'Entrou hoje' : `Há ${fmtNum(d)} dia${d > 1 ? 's' : ''} em estoque`;
  }

  // ---------- Detalhe ----------
  // abrir(produto, aoMudar) — aoMudar() é chamado depois de qualquer alteração.
  function abrir(c, aoMudar = () => {}) {
    const saiu = !!c.data_saida;
    const info = (rotulo, valor, destaque) => h('div', { class: ['info', destaque && 'info-destaque'] }, h('span', { class: 'rotulo-peq', text: rotulo }), h('strong', { text: valor }));
    const dias = diasEmEstoque(c);
    const corpo = h('div', { class: 'detalhe' },
      h('div', { class: 'detalhe-status' }, seloCorte(c),
        h('span', { class: 'detalhe-dias' }, icone('relogio', 15), h('span', { text: textoDias(saiu, dias) }))),
      h('div', { class: 'info-grade' },
        info('Total de itens', fmtNum(c.total_pecas)),
        info('Valor por item', fmtReal(c.valor_peca_centavos)),
        info('Valor total', fmtReal(totalCorte(c)), true),
        info('Data de entrada', fmtData(c.data_entrada)),
        info('Data de saída', saiu ? fmtData(c.data_saida) : '—'),
        info('Lançado por', c.entrada_por || '—'),
        saiu ? info('Baixa por', c.saida_por || '—') : info('Dias em estoque', fmtNum(dias))),
      // Validade (só quando tem): data e, se ainda está no estoque, quanto falta ou há quanto venceu.
      c.data_validade ? h('div', { class: 'detalhe-validade' }, icone('calendario', 15),
        h('span', null, h('span', { class: 'rotulo-peq', text: 'Validade ' }), h('strong', { text: fmtData(c.data_validade) })),
        saiu ? null : (() => { const v = situacaoValidade(c); return h('span', { class: v.classe, text: v.texto }); })()) : null,
      c.observacao ? h('div', { class: 'detalhe-obs' }, h('span', { class: 'rotulo-peq', text: 'Observação' }), h('p', { text: c.observacao })) : null,
      // Só depois de uma alteração de verdade (no lançamento alterado_em = criado_em; quem lançou já está acima).
      c.alterado_por && c.alterado_em && c.alterado_em !== c.criado_em ? h('p', { class: 'detalhe-alterado' }, icone('lapis', 13), h('span', { text: `Última alteração por ${c.alterado_por} em ${UI.fmtDataHora(c.alterado_em)}` })) : null);

    let m;
    const feito = (msg) => { toast(msg); m.fechar(); aoMudar(); avisarValidade(); };

    if (!saiu) {
      // A baixa é sempre no dia do clique (regra do produto): não há data para escolher.
      const erro = caixaErro();
      const bBaixa = botao({ texto: 'Dar baixa', icone: 'saida', classe: 'btn-pri' });
      bBaixa.addEventListener('click', async () => {
        if (bBaixa.disabled) return;
        mostrarErro(erro, ''); ocupado(bBaixa, true);
        try { const novo = await cc().cortes.darBaixa(c.id); feito(`Baixa registrada em ${fmtData(novo && novo.data_saida || hoje())}: Ref. ${c.referencia}`); }
        catch (err) { mostrarErro(erro, err.message); UI.app.tratarErro(err, true); }
        finally { ocupado(bBaixa, false); }
      });
      corpo.appendChild(h('div', { class: 'caixa-baixa' },
        h('div', { class: 'caixa-baixa-txt' }, h('strong', { text: 'Dar baixa (saída do produto)' }), h('span', { text: 'Registra que o produto saiu do estoque hoje.' })),
        bBaixa));
      corpo.appendChild(erro);
    }

    const bExcluir = botao({ texto: 'Excluir', icone: 'lixo', classe: 'btn-perigo-sec' });
    const bEditar = botao({ texto: 'Editar', icone: 'lapis', classe: 'btn-sec' });
    const bDesfazer = saiu ? botao({ texto: 'Desfazer baixa', icone: 'desfazer', classe: 'btn-sec' }) : null;
    // Foco inicial em "Fechar" (não em "Dar baixa"): Enter duas vezes numa linha não pode dar baixa sem querer.
    const bFechar = botao({ texto: 'Fechar', classe: 'btn-escuro', attrs: { 'data-foco': '' } });

    m = abrirModal({
      titulo: 'Ref. ' + c.referencia, subtitulo: c.cliente, icone: 'etiqueta', largura: 'g', corpo,
      rodape: [bExcluir, h('span', { class: 'espaco' }), bDesfazer, bEditar, bFechar],
    });
    bFechar.addEventListener('click', () => m.fechar());
    bEditar.addEventListener('click', () => { m.fechar(); editar(c, aoMudar); });
    if (bDesfazer) bDesfazer.addEventListener('click', async () => {
      const ok = await confirmar({ titulo: 'Desfazer baixa?', mensagem: `O produto Ref. ${c.referencia} (${c.cliente}) volta para o estoque.`, textoOk: 'Desfazer baixa', icone: 'desfazer' });
      if (!ok) return;
      try { await cc().cortes.desfazerBaixa(c.id); feito('Baixa desfeita. O produto voltou para o estoque.'); }
      catch (err) { UI.app.tratarErro(err); }
    });
    bExcluir.addEventListener('click', async () => {
      const ok = await confirmar({ titulo: 'Excluir este produto?', mensagem: `O produto Ref. ${c.referencia} de ${c.cliente} (${UI.plural(c.total_pecas, 'item')}) será excluído de todos os computadores. Esta ação não pode ser desfeita.`, textoOk: 'Excluir produto', perigo: true });
      if (!ok) return;
      try { await cc().cortes.excluir(c.id); feito('Produto excluído.'); }
      catch (err) { UI.app.tratarErro(err); }
    });
  }

  function editar(c, aoMudar) {
    carregarClientes();
    const { campos, ligar } = camposCorte(c);
    const total = h('strong', { class: 'total-valor' });
    const erro = caixaErro();
    const form = h('form', { class: 'form-corte-editar', attrs: { novalidate: true } },
      h('div', { class: 'grade-2' }, campos.cliente, campos.referencia),
      h('div', { class: 'grade-3' }, campos.total_pecas, campos.valor_peca, h('div', { class: 'total-caixa' }, h('span', { class: 'rotulo', text: 'Valor total' }), total)),
      h('div', { class: 'grade-2' }, campos.data_entrada, h('div', { class: 'validade-ed' }, campos.data_validade)),
      campos.observacao, erro);
    form.id = 'f-editar-corte';
    const bSalvar = botao({ texto: 'Salvar alterações', icone: 'salvar', classe: 'btn-pri', tipo: 'submit', attrs: { form: form.id } });
    const bCancelar = botao({ texto: 'Cancelar' });
    // Antes de abrir: o autocompletar põe o campo Cliente dentro de outra caixa, e mover o campo que já tinha o foco
    // tirava o foco dele — o modal abria sem foco nenhum (o que a pessoa digitava não ia a lugar nenhum).
    ligar(form, (v) => { total.textContent = v == null ? '—' : fmtReal(v); });
    const m = abrirModal({ titulo: 'Editar produto', subtitulo: 'Ref. ' + c.referencia + ' · ' + c.cliente, icone: 'lapis', largura: 'g', corpo: form, rodape: [bCancelar, bSalvar] });
    bCancelar.addEventListener('click', () => { m.fechar(); abrir(c, aoMudar); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = lerCorte(form, c);
      if (r.erro) { mostrarErro(erro, r.erro); UI.focar(form, r.campo); return; }
      // Só o que a pessoa mudou: o detalhe pode ser uma cópia velha (outro computador mexeu no produto enquanto
      // ele estava aberto) e mandar os outros campos desfaria a mudança do outro computador.
      const mudou = {};
      for (const [k, v] of Object.entries(r.dados)) if (String(v ?? '') !== String(c[k] ?? '')) mudou[k] = v;
      if (!Object.keys(mudou).length) { toast('Nada foi alterado.', 'info'); m.fechar(); abrir(c, aoMudar); return; }
      mostrarErro(erro, ''); ocupado(bSalvar, true);
      try {
        const novo = await cc().cortes.editar(c.id, mudou);
        toast('Alterações salvas.'); m.fechar(); aoMudar(); avisarValidade(); abrir(novo, aoMudar);
      } catch (err) { mostrarErro(erro, err.message); UI.app.tratarErro(err, true); }
      finally { ocupado(bSalvar, false); }
    });
  }

  UI.corte = { abrir, editar, camposCorte, lerCorte, minEntrada, carregarClientes, clientes: () => cacheClientes };
})();
