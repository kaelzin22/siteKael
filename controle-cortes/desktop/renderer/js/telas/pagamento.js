// Tela de pagamento da mensalidade (v3): plano R$ 89,90, Pix ou boleto, e detecção AUTOMÁTICA do pagamento
// (evento sync com precisaPagar:false + checagem a cada 5 s). Ao confirmar, libera na hora.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, caixaErro, mostrarErro, toast, fmtReal, fmtData, selo, carregando, copiarTexto, avatar } = UI;
  const cc = () => window.cc;
  const INTERVALO_MS = 5000;
  const VALOR_PADRAO = 8990;
  const MSG_TESTE_ACABOU = 'Seu teste grátis acabou. Agora assine para continuar usando.';
  const MSG_ESTORNADO = 'Pagamento estornado. Para continuar usando, faça um novo pagamento.';

  const BENEFICIOS = [
    'Lançamentos e retiradas ilimitados',
    'Até 3 usuários (perfis)',
    'Até 5 computadores (3 usando ao mesmo tempo)',
    'Nuvem',
    'Backup automático',
    'Funciona sem internet',
  ];

  function mascaraDoc(v) {
    const d = v.replace(/\D/g, '').slice(0, 14);
    if (d.length <= 11) return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
    return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
  }
  function abrirLink(url) {
    if (cc().abrirExterno) cc().abrirExterno(url).catch(() => {});
    else window.open(url, '_blank', 'noopener');
  }
  // Situação para mostrar (a licença manda: ativa só se pago até hoje).
  // Dias até o vencimento (negativo = já venceu). O back-end manda dias_restantes ≥ 0; com pago_ate calculamos aqui.
  function diasAte(est) {
    if (est.pago_ate) return UI.diasEntre(UI.hojeBrasil(), est.pago_ate);
    return typeof est.dias_restantes === 'number' ? est.dias_restantes : null;
  }
  const estaVencida = (est) => !est.em_teste && (est.licenca_ativa === false || est.status === 'atrasada' || (est.pago_ate && est.pago_ate < UI.hojeBrasil()));
  function situacao(est) {
    if (est.status === 'cancelada') return ['Bloqueada', 'perigo'];
    if (est.estornado) return ['Pagamento estornado', 'perigo'];
    if (est.em_teste) return ['Teste grátis', 'aviso'];
    if (est.teste_acabou) return ['Teste grátis acabou', 'perigo'];
    if (est.status === 'pendente' && !est.pago_ate) return ['Aguardando pagamento', 'aviso'];
    if (estaVencida(est)) return ['Vencida', 'perigo'];
    if (est.status === 'ativa' || est.licenca_ativa) return ['Ativa', 'estoque'];
    return [est.status || '—', 'saiu'];
  }
  function textoDias(d) {
    if (typeof d !== 'number') return '—';
    if (d < 0) return d === -1 ? 'venceu ontem' : `venceu há ${UI.fmtNum(-d)} dias`;
    if (d === 0) return 'vence hoje';
    return d === 1 ? 'falta 1 dia' : `faltam ${UI.fmtNum(d)} dias`;
  }

  // mostrar(raiz, {login, podeVoltar, novaConta, venceu}) → {aoSync, desmontar}
  function mostrar(raiz, { login, podeVoltar = false, novaConta = false, venceu = false } = {}) {
    const conta = login.conta || {};
    // "obrigatório" = o sistema está travado até pagar. Senão é um pagamento antecipado (Configurações → Assinatura).
    const obrigatorio = !podeVoltar || !!login.precisaPagar;
    let vivo = true, confirmado = false, timer = null, pagoAteInicial = conta.pago_ate || null, historicoInicial = null, carregado = false;
    let bloqueada = false; // a tela abriu com a conta bloqueada pelo administrador
    // Pagamento mais novo do histórico quando a tela abriu (null = não se sabe: a 1ª consulta falhou). O histórico vem
    // com no máximo 24 itens: contar os itens não serve (QA 23 — cliente com 2 anos de pagamentos que pagava com a conta
    // bloqueada via "Conta desbloqueada!").
    let ultimoPagInicial = null;
    const chaveUltimoPag = (hist) => (Array.isArray(hist) ? (hist[0] ? `${hist[0].pago_em}|${hist[0].referencia}` : '') : null);
    // Travado porque o teste grátis acabou (e não pagou depois): a ÚNICA diferença é a mensagem.
    // Travado porque o pagamento foi estornado/contestado (QA 24): também só muda a mensagem.
    const estornado = obrigatorio && !!conta.estornado;
    const testeAcabou = obrigatorio && !!conta.teste_acabou && !estornado;

    const lado = h('section', { class: 'pag-resumo' }, carregando());
    const direita = h('section', { class: 'pag-form cartao' }, carregando());
    const aviso = venceu || testeAcabou || estornado
      ? h('div', { class: 'pag-alerta', attrs: { role: 'alert' } }, icone('cadeado', 20), h('div', null,
          h('strong', { text: estornado ? MSG_ESTORNADO : testeAcabou ? MSG_TESTE_ACABOU : 'O sistema está travado até o pagamento.' }),
          h('span', { text: ' Seus registros continuam guardados. Assim que o pagamento cair, tudo é liberado na hora, sem precisar fazer mais nada.' })))
      : null;
    const titulo = estornado ? 'Pagamento estornado'
      : testeAcabou ? 'Seu teste grátis acabou'
      : novaConta ? 'Falta pouco! Ative sua assinatura'
      : venceu ? 'Sua assinatura venceu'
        : !obrigatorio ? 'Pagar mensalidade'
          : 'Sua assinatura precisa ser ativada';
    // Conta renomeada em outro computador (chega pela sincronização): o topo acompanha.
    const chip = h('span', { class: 'conta-chip' });
    const desenharChip = () => limpar(chip).append(avatar(conta.nome, 'avatar-p avatar-conta'),
      h('span', { class: 'conta-chip-txt' }, h('strong', { text: conta.nome || '' }), h('span', { text: '@' + (conta.usuario || '') })));
    desenharChip();
    limpar(raiz).appendChild(h('div', { class: 'tela-pagamento' },
      h('header', { class: 'pag-topo' },
        h('div', { class: 'marca marca-escura' }, h('span', { class: 'marca-ic' }, UI.logo(30)), h('span', { class: 'marca-nome', text: UI.NOME_APP })),
        h('div', { class: 'pag-topo-dir' }, chip,
          !obrigatorio ? botao({ texto: 'Voltar ao sistema', icone: 'voltar', classe: 'btn-sec', aoClicar: () => UI.app.mostrarApp() }) : null,
          botao({ texto: 'Sair da conta', icone: 'sair', classe: obrigatorio ? 'btn-sec' : 'btn-fantasma', aoClicar: () => UI.app.pedirSairDaConta() }))),
      h('main', { class: 'pag-meio' },
        h('div', { class: 'pag-titulo' },
          h('h1', { class: 'pag-h1', text: titulo }),
          h('p', { class: 'sub', text: 'Pague por Pix ou boleto. A liberação é automática: assim que o pagamento cair, o sistema libera sozinho em todos os seus computadores.' })),
        aviso,
        h('div', { class: 'pag-grade' }, lado, direita))));

    // ---------- Detecção automática ----------
    async function verificar() {
      if (!vivo || confirmado) return;
      try {
        if (obrigatorio) {
          const est = await cc().estadoLogin();
          if (vivo && !confirmado && est && est.precisaPagar === false) confirmar(est);
        } else {
          const est = await cc().pagamento.estado();
          // Sem a base (a 1ª consulta falhou, ex.: sem internet): esta vira a base; nada a comparar ainda.
          if (!carregado) { carregado = true; pagoAteInicial = est.pago_ate || pagoAteInicial; historicoInicial = Array.isArray(est.historico) ? est.historico.length : null; return; }
          const mudouPagoAte = est.pago_ate && est.pago_ate !== pagoAteInicial;
          const novoPagamento = historicoInicial != null && Array.isArray(est.historico) && est.historico.length > historicoInicial;
          if (vivo && !confirmado && (mudouPagoAte || novoPagamento)) confirmar(null, est.pago_ate);
        }
      } catch (err) {
        if (err && (err.codigo === 'NAO_AUTENTICADO' || err.codigo === 'SESSAO_EXPIRADA' || err.codigo === 'SESSAO_REVOGADA')) UI.app.tratarErro(err);
        /* sem internet etc.: tenta de novo na próxima rodada */
      }
    }
    timer = setInterval(verificar, INTERVALO_MS);

    function aoSync(s) {
      if (!vivo || confirmado || !s) return;
      if (obrigatorio && s.precisaPagar === false) verificar();
      else if (!obrigatorio) verificar();
    }

    async function confirmar(est, pagoAte) {
      if (confirmado) return;
      confirmado = true;
      clearInterval(timer);
      let novo = est;
      if (!novo) { try { novo = await cc().estadoLogin(); } catch { novo = null; } }
      if (!vivo) return;
      const ate = pagoAte || (novo && novo.conta && novo.conta.pago_ate);
      // Liberado pelo teste grátis que o administrador deu (não por pagamento): diz isso.
      const teste = !!(novo && novo.conta && novo.conta.em_teste && novo.conta.teste_ate);
      // Conta bloqueada que o administrador desbloqueou (não houve pagamento): "Conta desbloqueada!", não "Pagamento
      // confirmado!". Um pagamento que caiu também desbloqueia: aí o histórico cresceu e é "Pagamento confirmado!".
      let desbloqueou = false;
      if (bloqueada && !teste) {
        // Sem a base (1ª consulta falhou) ou sem resposta agora: não dá para dizer que não houve pagamento.
        try { const e2 = await cc().pagamento.estado(); desbloqueou = ultimoPagInicial != null && chaveUltimoPag(e2.historico) === ultimoPagInicial; }
        catch { desbloqueou = false; }
        if (!vivo) return;
      }
      const bSeguir = botao({ texto: novo && novo.perfilAtual ? 'Voltar ao sistema' : 'Continuar', icone: 'direita', classe: 'btn-pri btn-grande', attrs: { 'data-foco': '' } });
      limpar(direita).append(h('div', { class: 'pag-ok', attrs: { role: 'status' } },
        h('span', { class: 'pag-ok-ic' }, icone('check', 40)),
        h('h2', { text: teste ? 'Teste grátis liberado!' : desbloqueou ? 'Conta desbloqueada!' : 'Pagamento confirmado!' }),
        h('p', { text: teste ? `Sistema liberado até ${UI.fmtDataHoraBrasil(novo.conta.teste_ate)} (horário de Brasília).` : ate ? `Sistema liberado até ${fmtData(ate)}.` : 'Sistema liberado.' }),
        bSeguir,
        h('span', { class: 'pag-ok-auto', text: 'Continuando automaticamente...' })));
      toast(teste ? 'Teste grátis liberado.' : desbloqueou ? 'Conta desbloqueada. Sistema liberado.' : 'Pagamento confirmado! Sistema liberado.');
      bSeguir.focus();
      let foi = false;
      const seguir = () => { if (foi || !vivo) return; foi = true; UI.app.aposPagamento(novo); };
      bSeguir.addEventListener('click', seguir);
      setTimeout(seguir, 2600);
    }

    // ---------- Conteúdo ----------
    (async () => {
      let est, consultou = true;
      try { est = await cc().pagamento.estado(); }
      catch (err) {
        consultou = false;
        if (err && err.codigo === 'NAO_PRECISA_PAGAR') { UI.app.aposPagamento(); return; }
        // Sessão encerrada (senha trocada / computador desconectado em outro lugar): a tela inicial já avisa; sem isto
        // vinha um 2º aviso igual por cima dela.
        if (err && ['SESSAO_EXPIRADA', 'NAO_AUTENTICADO', 'SESSAO_REVOGADA', 'APARELHO_REMOVIDO'].includes(err.codigo)) { UI.app.tratarErro(err); return; }
        // Sem resposta da nuvem (ex.: venceu sem internet): se está travado, a licença não vale — mostra "Vencida".
        est = { status: conta.status, pago_ate: conta.pago_ate, dias_restantes: conta.dias_restantes, licenca_ativa: obrigatorio ? false : undefined, estornado: estornado, valor_centavos: VALOR_PADRAO, cobranca_atual: null, historico: [] };
        toast(err.message || 'Não foi possível consultar a assinatura.', 'erro');
      }
      if (!vivo || confirmado) return;
      // A base é o que a nuvem diz AGORA (o pago_ate do login pode estar velho: pagou em outro PC, admin deu +1 mês);
      // senão a 1ª verificação "via" um pagamento que não aconteceu.
      if (consultou) {
        if (est.pago_ate) pagoAteInicial = est.pago_ate;
        historicoInicial = Array.isArray(est.historico) ? est.historico.length : null;
        ultimoPagInicial = chaveUltimoPag(est.historico);
        carregado = true;
      }
      // Conta bloqueada pelo administrador: não dizer "venceu" (pode ter dias pagos sobrando).
      if (est.status === 'cancelada' && obrigatorio) {
        bloqueada = true;
        const t = raiz.querySelector('.pag-h1'); if (t) t.textContent = 'Sua conta está bloqueada';
        const a = (testeAcabou || estornado) && raiz.querySelector('.pag-alerta strong'); if (a) a.textContent = 'O sistema está travado até o pagamento.';
      }
      desenharResumo(lado, est);
      if (est.cobranca_atual) desenharCobranca(direita, est.cobranca_atual, est);
      else desenharEscolha(direita, est);
    })();

    function desenharResumo(alvo, est) {
      const [nome, tipo] = situacao(est);
      const item = (t) => h('li', null, h('span', { class: 'pag-check' }, icone('check', 14)), h('span', { text: t }));
      limpar(alvo).append(
        h('div', { class: 'pag-plano' },
          h('span', { class: 'pag-plano-rotulo', text: 'Plano mensal' }),
          h('div', { class: 'pag-preco' }, h('strong', { text: fmtReal(est.valor_centavos || VALOR_PADRAO) }), h('span', { text: '/ mês' })),
          h('ul', { class: 'pag-beneficios' }, BENEFICIOS.map(item))),
        h('div', { class: 'pag-status' },
          h('div', null, h('span', { class: 'rotulo-peq', text: 'Situação' }), selo(nome, tipo)),
          h('div', null, h('span', { class: 'rotulo-peq', text: 'Pago até' }), h('strong', { text: est.pago_ate ? fmtData(est.pago_ate) : '—' }),
            est.pago_ate ? h('span', { class: ['pag-dias', estaVencida(est) && 'txt-perigo'], text: textoDias(diasAte(est)) }) : null)));
    }

    function desenharEscolha(alvo, est) {
      let forma = 'PIX';
      const opc = (valor, ic, t, desc) => {
        const b = h('button', { class: ['forma', valor === forma && 'ativa'], type: 'button', data: { forma: valor }, attrs: { 'aria-pressed': String(valor === forma) } },
          h('span', { class: 'forma-ic' }, icone(ic, 24)),
          h('span', { class: 'forma-txt' }, h('strong', { text: t }), h('span', { text: desc })),
          h('span', { class: 'forma-marca' }, icone('check', 14)));
        b.addEventListener('click', () => {
          forma = valor;
          alvo.querySelectorAll('.forma').forEach((x) => { const sim = x.dataset.forma === valor; x.classList.toggle('ativa', sim); x.setAttribute('aria-pressed', String(sim)); });
        });
        return b;
      };
      const erro = caixaErro();
      const bGerar = botao({ texto: 'Gerar cobrança de ' + fmtReal(est.valor_centavos || VALOR_PADRAO), icone: 'documento', classe: 'btn-pri btn-grande', tipo: 'submit' });
      const cDoc = campo({ rotulo: 'CPF ou CNPJ', nome: 'cpf_cnpj', placeholder: '000.000.000-00', attrs: { inputmode: 'numeric', maxlength: 40 } }); // colado com espaços ou "CNPJ: ": a máscara fica só com os 14 dígitos
      const cNome = campo({ rotulo: 'Nome do pagador', nome: 'nome', valor: conta.nome || '', placeholder: 'Nome completo ou razão social', attrs: { maxlength: 100 } });
      const form = h('form', { class: 'form-pag', attrs: { novalidate: true } },
        h('h2', { text: 'Forma de pagamento' }),
        h('div', { class: 'formas' },
          opc('PIX', 'pix', 'Pix', 'Liberação na hora'),
          opc('BOLETO', 'boleto', 'Boleto', 'Compensa em até 3 dias úteis')),
        h('div', { class: 'grade-2' }, cDoc, cNome),
        erro, bGerar);
      const inpDoc = cDoc.querySelector('input');
      // Corrigir no meio (setas + Backspace num dígito): reformatar jogava o cursor para o fim e o próximo número
      // entrava lá ("123.456.789-09" → Backspace no 3 → digita 9 → "124.567.890-99", CPF errado sem aviso). Agora o
      // cursor fica onde estava, contado em dígitos (como no campo de data), e Backspace logo depois de um "." / "-"
      // apaga o número vizinho (o separador voltaria sozinho). Nada é completado com zero.
      let digitosAntes = '';
      inpDoc.addEventListener('focus', () => { digitosAntes = inpDoc.value.replace(/\D/g, ''); });
      inpDoc.addEventListener('input', (e) => {
        const apagando = !!(e && typeof e.inputType === 'string' && e.inputType.startsWith('delete'));
        const noFim = inpDoc.selectionStart == null || inpDoc.selectionEnd === inpDoc.value.length;
        let antes = inpDoc.value.slice(0, inpDoc.selectionStart == null ? inpDoc.value.length : inpDoc.selectionStart).replace(/\D/g, '').length;
        let d = inpDoc.value.replace(/\D/g, '');
        if (apagando && d === digitosAntes) {
          if (e.inputType === 'deleteContentBackward' && antes > 0) { d = d.slice(0, antes - 1) + d.slice(antes); antes -= 1; }
          else if (e.inputType === 'deleteContentForward') d = d.slice(0, antes) + d.slice(antes + 1);
        }
        d = d.slice(0, 14);
        inpDoc.value = mascaraDoc(d);
        digitosAntes = d;
        if (!noFim && document.activeElement === inpDoc) {
          let pos = 0;
          for (let n = 0; pos < inpDoc.value.length && n < Math.min(antes, d.length); pos++) if (/\d/.test(inpDoc.value[pos])) n++;
          inpDoc.setSelectionRange(pos, pos);
        }
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const dig = form.cpf_cnpj.value.replace(/\D/g, '');
        if (dig.length !== 11 && dig.length !== 14) { mostrarErro(erro, 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos).'); return inpDoc.focus(); }
        if (!UI.temTexto(form.nome.value)) return mostrarErro(erro, 'Informe o nome do pagador.');
        mostrarErro(erro, ''); ocupado(bGerar, true);
        try {
          const cob = await cc().pagamento.gerar({ forma, cpf_cnpj: dig, nome: form.nome.value.trim() });
          if (vivo && !confirmado) desenharCobranca(alvo, cob, est);
        } catch (err) { if (!UI.app.tratarErro(err, true)) mostrarErro(erro, err.message); }
        finally { ocupado(bGerar, false); }
      });
      limpar(alvo).append(form,
        est.modo_teste ? avisoTeste('Modo teste: nenhuma cobrança real é feita. Você pode simular o pagamento direto, sem gerar cobrança.') : '', // '' e não null: Element.append(null) escreve "null" na tela
        h('p', { class: 'pag-seguro' }, icone('escudo', 15), h('span', { text: 'Cobrança gerada pelo Asaas. Não guardamos dados de cartão nem de banco.' })));
    }

    function desenharCobranca(alvo, cob, est) {
      const pix = cob.forma === 'PIX' || !!cob.pix_copia_cola;
      const codigo = pix ? cob.pix_copia_cola : cob.linha_digitavel;
      const teste = !!(cob.modo_teste || est.modo_teste);
      const bCopiar = botao({
        texto: 'Copiar', icone: 'copiar', classe: 'btn-pri',
        aoClicar: async () => {
          const ok = await copiarTexto(codigo || '');
          toast(ok ? (pix ? 'Código Pix copiado.' : 'Linha digitável copiada.') : 'Não foi possível copiar. Selecione o texto e copie.', ok ? 'ok' : 'erro');
          if (ok) { bCopiar.classList.add('copiado'); bCopiar.lastChild.textContent = 'Copiado'; setTimeout(() => { bCopiar.classList.remove('copiado'); bCopiar.lastChild.textContent = 'Copiar'; }, 2000); }
        },
      });
      const codigoEl = h('textarea', { class: 'codigo', attrs: { readonly: true, rows: pix ? 4 : 2, spellcheck: 'false', 'aria-label': pix ? 'Código Pix copia e cola' : 'Linha digitável' } });
      codigoEl.value = codigo || '';
      codigoEl.addEventListener('focus', () => codigoEl.select());
      const qr = pix && cob.pix_qrcode_base64
        ? h('div', { class: 'qr' }, h('img', { attrs: { src: 'data:image/png;base64,' + String(cob.pix_qrcode_base64).replace(/[^A-Za-z0-9+/=]/g, ''), alt: 'QR Code do Pix' } }), h('span', { text: 'Aponte a câmera do app do banco' }))
        : null;

      const bVerificar = h('button', { class: 'link', type: 'button', text: 'Verificar agora' });
      bVerificar.addEventListener('click', async () => { bVerificar.disabled = true; await verificar(); bVerificar.disabled = false; if (!confirmado) toast('Ainda não caiu. Assim que cair, o sistema libera sozinho.', 'info'); });
      const esperando = h('div', { class: 'aguardando', attrs: { role: 'status', 'aria-live': 'polite' } },
        h('span', { class: 'pulso', attrs: { 'aria-hidden': 'true' } }, h('span'), h('span'), h('span')),
        h('div', { class: 'aguardando-txt' },
          h('strong', { text: 'Aguardando pagamento…' }),
          h('span', { text: pix ? 'Pague pelo app do banco. Esta tela libera sozinha assim que o Pix cair.' : 'Esta tela libera sozinha quando o boleto for compensado (até 3 dias úteis).' })),
        bVerificar);


      limpar(alvo).append(
        h('div', { class: 'cob-topo' },
          h('div', null,
            h('h2', { text: pix ? 'Pague com Pix' : 'Boleto gerado' }),
            h('p', { class: 'sub', text: `${fmtReal(cob.valor_centavos)} · vence em ${fmtData(cob.vencimento)}` })),
          teste ? h('span', { class: 'selo selo-teste' }, icone('alerta', 13), 'Modo teste') : null),
        h('div', { class: ['cob-corpo', qr && 'com-qr'] },
          qr,
          h('div', { class: 'cob-codigo' },
            h('span', { class: 'rotulo', text: pix ? 'Pix copia e cola' : 'Linha digitável' }),
            codigoEl,
            h('div', { class: 'cob-acoes' }, bCopiar,
              !pix && cob.boleto_url ? botao({ texto: 'Abrir boleto', icone: 'link', classe: 'btn-sec', aoClicar: () => abrirLink(cob.boleto_url) }) : null),
            h('p', { class: 'dica', text: pix ? 'Abra o app do seu banco, escolha Pix copia e cola e cole o código.' : 'Pague no app do banco ou em lotérica.' }))),
        esperando,
        teste ? avisoTeste('Modo teste: esta cobrança é fictícia. Use o botão ao lado para simular o pagamento e ver a liberação automática.') : '',
        h('div', { class: 'pag-rodape' },
          h('button', { class: 'link', type: 'button', text: 'Gerar outra cobrança', on: { click: () => desenharEscolha(alvo, est) } }),
          h('span', { class: 'dica', text: 'Não precisa clicar em nada depois de pagar.' })));
    }

    // Aviso de modo teste com o botão "Simular pagamento (teste)" (o pagamento cai pelo mesmo caminho do webhook).
    function avisoTeste(texto) {
      const b = botao({ texto: 'Simular pagamento (teste)', icone: 'check', classe: 'btn-teste' });
      b.addEventListener('click', async () => {
        ocupado(b, true);
        try { await cc().pagamento.simular(); setTimeout(verificar, 300); }
        catch (err) { if (!UI.app.tratarErro(err, true)) toast(err.message, 'erro'); }
        finally { if (b.isConnected) ocupado(b, false); }
      });
      return h('div', { class: 'aviso-teste' }, icone('info', 16), h('span', { text: texto }), b);
    }

    return {
      aoSync, obrigatorio,
      contaMudou() { if (vivo) desenharChip(); },
      desmontar() { vivo = false; clearInterval(timer); },
    };
  }

  UI.telas.pagamento = { mostrar, situacao, textoDias, diasAte, estaVencida, BENEFICIOS, MSG_ESTORNADO };
})();
