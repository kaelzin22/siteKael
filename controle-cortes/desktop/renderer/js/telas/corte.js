// Corte: campos do formulário (usados na Home e na edição) e modal de detalhe com as ações.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, botao, ocupado, campo, campoData, caixaErro, mostrarErro, toast, abrirModal, confirmar, fmtData, fmtNum, fmtReal,
    paraCentavos, valorParaCampo, hoje, diasEmEstoque, totalCorte, seloCorte, autocompletar } = UI;
  const cc = () => window.cc;

  let cacheClientes = [];
  async function carregarClientes() {
    try { cacheClientes = await cc().clientes(); } catch { /* sem lista, sem autocompletar */ }
    return cacheClientes;
  }

  // Cria os campos do corte. Retorna {campos:{...}, ligar(form, aoTotal)}.
  function camposCorte(v = {}) {
    const campos = {
      cliente: campo({ rotulo: 'Cliente', nome: 'cliente', valor: v.cliente, placeholder: 'Nome do cliente', icone: 'predio', attrs: { maxlength: 120 } }),
      referencia: campo({ rotulo: 'Referência', nome: 'referencia', valor: v.referencia, placeholder: 'ex.: CAM-1024', icone: 'etiqueta', attrs: { maxlength: 60 } }),
      total_pecas: campo({ rotulo: 'Total de peças', nome: 'total_pecas', tipo: 'text', valor: v.total_pecas, placeholder: '0', icone: 'caixa', attrs: { inputmode: 'numeric', maxlength: 13 } }),
      valor_peca: campo({ rotulo: 'Valor por peça', nome: 'valor_peca', valor: v.valor_peca_centavos != null ? valorParaCampo(v.valor_peca_centavos) : '', placeholder: '0,00', prefixo: 'R$', attrs: { inputmode: 'decimal', maxlength: 16 } }),
      data_entrada: campoData({ rotulo: 'Data de entrada', nome: 'data_entrada', valor: v.data_entrada || hoje(), max: hoje() }),
      observacao: campo({ rotulo: 'Observação', nome: 'observacao', tipo: 'textarea', valor: v.observacao, placeholder: 'Opcional', attrs: { maxlength: 500 } }),
    };
    if (v.data_saida) campos.data_saida = campoData({ rotulo: 'Data de saída', nome: 'data_saida', valor: v.data_saida, max: hoje() });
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

  // Lê e valida. Retorna {dados} ou {erro, campo}.
  function lerCorte(form) {
    const cliente = form.cliente.value.trim(), referencia = form.referencia.value.trim();
    const total_pecas = Number(form.total_pecas.value);
    const valor_peca_centavos = paraCentavos(form.valor_peca.value);
    const data_entrada = form.data_entrada.value;
    if (!UI.temTexto(cliente)) return { erro: 'Informe o cliente.', campo: 'cliente' };
    if (!UI.temTexto(referencia)) return { erro: 'Informe a referência.', campo: 'referencia' };
    if (!Number.isInteger(total_pecas) || total_pecas <= 0) return { erro: 'Informe o total de peças (número inteiro maior que zero).', campo: 'total_pecas' };
    // Mesmo limite do núcleo. O campo aceita colar "1.000.000" (com pontos): com maxlength 7 a colagem era cortada em
    // "1.000.0" e virava 10000 peças sem aviso.
    if (total_pecas > 10_000_000) return { erro: 'Total de peças muito alto (máximo 10.000.000).', campo: 'total_pecas' };
    if (!Number.isFinite(valor_peca_centavos)) return { erro: 'Valor por peça inválido. Exemplo: 12,50', campo: 'valor_peca' };
    // Mesmo limite do núcleo (lib/corte.js), com uma mensagem que diz qual é o máximo.
    if (valor_peca_centavos > 100_000_000) return { erro: 'Valor por peça muito alto (máximo R$ 1.000.000,00).', campo: 'valor_peca' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data_entrada)) return { erro: 'Data de entrada inválida. Use dd/mm/aaaa.', campo: 'data_entrada' };
    if (data_entrada > hoje()) return { erro: 'A data de entrada não pode ser depois de hoje.', campo: 'data_entrada' };
    const dados = { cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, observacao: form.observacao.value.trim() };
    if (form.data_saida) {
      const ds = form.data_saida.value;
      if (!ds) return { erro: 'Data de saída inválida. Use dd/mm/aaaa.', campo: 'data_saida' };
      if (ds < data_entrada) return { erro: 'A data de saída não pode ser antes da entrada.', campo: 'data_saida' };
      if (ds > hoje()) return { erro: 'A data de saída não pode ser depois de hoje.', campo: 'data_saida' };
      dados.data_saida = ds;
    }
    return { dados };
  }

  function textoDias(saiu, d) {
    if (saiu) return d === 0 ? 'Saiu no mesmo dia da entrada' : `Ficou ${fmtNum(d)} dia${d > 1 ? 's' : ''} em estoque`;
    return d === 0 ? 'Entrou hoje' : `Há ${fmtNum(d)} dia${d > 1 ? 's' : ''} em estoque`;
  }

  // ---------- Detalhe ----------
  // abrir(corte, aoMudar) — aoMudar() é chamado depois de qualquer alteração.
  function abrir(c, aoMudar = () => {}) {
    const saiu = !!c.data_saida;
    const info = (rotulo, valor, destaque) => h('div', { class: ['info', destaque && 'info-destaque'] }, h('span', { class: 'rotulo-peq', text: rotulo }), h('strong', { text: valor }));
    const dias = diasEmEstoque(c);
    const corpo = h('div', { class: 'detalhe' },
      h('div', { class: 'detalhe-status' }, seloCorte(c),
        h('span', { class: 'detalhe-dias' }, icone('relogio', 15), h('span', { text: textoDias(saiu, dias) }))),
      h('div', { class: 'info-grade' },
        info('Total de peças', fmtNum(c.total_pecas)),
        info('Valor por peça', fmtReal(c.valor_peca_centavos)),
        info('Valor total', fmtReal(totalCorte(c)), true),
        info('Data de entrada', fmtData(c.data_entrada)),
        info('Data de saída', saiu ? fmtData(c.data_saida) : '—'),
        info('Lançado por', c.entrada_por || '—'),
        saiu ? info('Baixa por', c.saida_por || '—') : info('Dias em estoque', fmtNum(dias))),
      c.observacao ? h('div', { class: 'detalhe-obs' }, h('span', { class: 'rotulo-peq', text: 'Observação' }), h('p', { text: c.observacao })) : null,
      // Só depois de uma alteração de verdade (no lançamento alterado_em = criado_em; quem lançou já está acima).
      c.alterado_por && c.alterado_em && c.alterado_em !== c.criado_em ? h('p', { class: 'detalhe-alterado' }, icone('lapis', 13), h('span', { text: `Última alteração por ${c.alterado_por} em ${UI.fmtDataHora(c.alterado_em)}` })) : null);

    let m;
    const feito = (msg) => { toast(msg); m.fechar(); aoMudar(); };

    if (!saiu) {
      const campoSaida = campoData({ rotulo: 'Data de saída', nome: 'data_saida', valor: hoje(), classe: 'campo-inline', min: c.data_entrada, max: hoje() });
      const data = campoSaida.querySelector('.data-iso');
      const erro = caixaErro();
      const bBaixa = botao({ texto: 'Dar baixa', icone: 'saida', classe: 'btn-pri' });
      bBaixa.addEventListener('click', async () => {
        if (!data.value) return mostrarErro(erro, 'Data de saída inválida. Use dd/mm/aaaa.');
        if (data.value < c.data_entrada) return mostrarErro(erro, 'A data de saída não pode ser antes da entrada.');
        if (data.value > hoje()) return mostrarErro(erro, 'A data de saída não pode ser depois de hoje.');
        mostrarErro(erro, ''); ocupado(bBaixa, true);
        try { await cc().cortes.darBaixa(c.id, data.value); feito('Baixa registrada: Ref. ' + c.referencia); }
        catch (err) { mostrarErro(erro, err.message); UI.app.tratarErro(err, true); }
        finally { ocupado(bBaixa, false); }
      });
      // Enter na data de saída dá baixa (não há <form> aqui).
      campoSaida.querySelector('.data-txt').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!bBaixa.disabled) bBaixa.click(); } });
      corpo.appendChild(h('div', { class: 'caixa-baixa' },
        h('div', { class: 'caixa-baixa-txt' }, h('strong', { text: 'Dar baixa (saída do corte)' }), h('span', { text: 'Registra que o corte saiu do estoque nesta data.' })),
        campoSaida,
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
      const ok = await confirmar({ titulo: 'Desfazer baixa?', mensagem: `O corte Ref. ${c.referencia} (${c.cliente}) volta para o estoque.`, textoOk: 'Desfazer baixa', icone: 'desfazer' });
      if (!ok) return;
      try { await cc().cortes.desfazerBaixa(c.id); feito('Baixa desfeita. O corte voltou para o estoque.'); }
      catch (err) { UI.app.tratarErro(err); }
    });
    bExcluir.addEventListener('click', async () => {
      const ok = await confirmar({ titulo: 'Excluir este corte?', mensagem: `O corte Ref. ${c.referencia} de ${c.cliente} (${UI.plural(c.total_pecas, 'peça')}) será excluído de todos os computadores. Esta ação não pode ser desfeita.`, textoOk: 'Excluir corte', perigo: true });
      if (!ok) return;
      try { await cc().cortes.excluir(c.id); feito('Corte excluído.'); }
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
      h('div', { class: campos.data_saida ? 'grade-2' : 'grade-1' }, campos.data_entrada, campos.data_saida),
      campos.observacao, erro);
    form.id = 'f-editar-corte';
    const bSalvar = botao({ texto: 'Salvar alterações', icone: 'salvar', classe: 'btn-pri', tipo: 'submit', attrs: { form: form.id } });
    const bCancelar = botao({ texto: 'Cancelar' });
    const m = abrirModal({ titulo: 'Editar corte', subtitulo: 'Ref. ' + c.referencia + ' · ' + c.cliente, icone: 'lapis', largura: 'g', corpo: form, rodape: [bCancelar, bSalvar] });
    ligar(form, (v) => { total.textContent = v == null ? '—' : fmtReal(v); });
    bCancelar.addEventListener('click', () => { m.fechar(); abrir(c, aoMudar); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = lerCorte(form);
      if (r.erro) { mostrarErro(erro, r.erro); UI.focar(form, r.campo); return; }
      // Só o que a pessoa mudou: o detalhe pode ser uma cópia velha (outro computador mexeu no corte enquanto
      // ele estava aberto) e mandar os outros campos desfaria a mudança do outro computador.
      const mudou = {};
      for (const [k, v] of Object.entries(r.dados)) if (String(v ?? '') !== String(c[k] ?? '')) mudou[k] = v;
      if (!Object.keys(mudou).length) { toast('Nada foi alterado.', 'info'); m.fechar(); abrir(c, aoMudar); return; }
      mostrarErro(erro, ''); ocupado(bSalvar, true);
      try {
        const novo = await cc().cortes.editar(c.id, mudou);
        toast('Alterações salvas.'); m.fechar(); aoMudar(); abrir(novo, aoMudar);
      } catch (err) { mostrarErro(erro, err.message); UI.app.tratarErro(err, true); }
      finally { ocupado(bSalvar, false); }
    });
  }

  UI.corte = { abrir, editar, camposCorte, lerCorte, carregarClientes, clientes: () => cacheClientes };
})();
