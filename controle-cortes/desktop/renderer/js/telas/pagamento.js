// Tela de pagamento da mensalidade (Pix ou Boleto).
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, caixaErro, mostrarErro, toast, fmtReal, fmtData, selo, carregando, copiarTexto, avatar } = UI;
  const cc = () => window.cc;

  const NOMES_STATUS = { pendente: 'Aguardando pagamento', ativa: 'Ativa', atrasada: 'Atrasada', cancelada: 'Cancelada' };
  const TIPO_STATUS = { pendente: 'aviso', ativa: 'estoque', atrasada: 'perigo', cancelada: 'saiu' };

  function mascaraDoc(v) {
    const d = v.replace(/\D/g, '').slice(0, 14);
    if (d.length <= 11) return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
    return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
  }

  function abrirLink(url) {
    if (cc().abrirExterno) cc().abrirExterno(url).catch(() => {});
    else window.open(url, '_blank', 'noopener');
  }

  // mostrar(raiz, {login, podeVoltar, novaConta})
  async function mostrar(raiz, { login, podeVoltar = false, novaConta = false } = {}) {
    const perfil = login.perfil;
    const lado = h('section', { class: 'pag-resumo' }, carregando());
    const direita = h('section', { class: 'pag-form cartao' });
    limpar(raiz).appendChild(h('div', { class: 'tela-pagamento' },
      h('header', { class: 'pag-topo' },
        h('div', { class: 'marca marca-escura' }, h('span', { class: 'marca-ic' }, icone('tesoura', 20)), h('span', { class: 'marca-nome', text: 'Controle de Cortes' })),
        h('div', { class: 'pag-topo-dir' },
          h('span', { class: 'pag-quem' }, avatar(perfil.nome, 'avatar-p'), h('span', { text: perfil.nome })),
          podeVoltar ? botao({ texto: 'Voltar ao sistema', icone: 'voltar', classe: 'btn-sec', aoClicar: () => UI.app.mostrarApp() }) : null,
          botao({ texto: 'Sair', icone: 'sair', classe: 'btn-fantasma', aoClicar: () => UI.app.sair() }))),
      h('main', { class: 'pag-meio' },
        h('div', { class: 'pag-titulo' },
          h('h1', { text: novaConta ? 'Falta pouco! Ative sua assinatura' : podeVoltar ? 'Assinatura' : 'Sua assinatura precisa ser ativada' }),
          h('p', { class: 'sub', text: 'Pague a mensalidade por Pix ou boleto. Assim que o pagamento for confirmado, o sistema é liberado em todos os seus computadores.' })),
        h('div', { class: 'pag-grade' }, lado, direita))));

    let est;
    try { est = await cc().pagamento.estado(); }
    catch (err) { toast(err.message, 'erro'); est = { status: login.conta && login.conta.status, pago_ate: login.conta && login.conta.pago_ate, valor_centavos: 4990, cobranca_atual: null }; }
    desenharResumo(lado, est);
    if (est.cobranca_atual) desenharCobranca(direita, est.cobranca_atual, login);
    else desenharEscolha(direita, login);
  }

  function desenharResumo(lado, est) {
    const st = est.status || 'pendente';
    const item = (t) => h('li', null, icone('check', 16), h('span', { text: t }));
    limpar(lado).append(
      h('div', { class: 'pag-plano' },
        h('span', { class: 'pag-plano-rotulo', text: 'Mensalidade' }),
        h('div', { class: 'pag-preco' }, h('strong', { text: fmtReal(est.valor_centavos || 0) }), h('span', { text: '/ mês' })),
        h('ul', { class: 'pag-beneficios' },
          item('Lançamentos e retiradas ilimitados'),
          item('Até 2 perfis por conta'),
          item('Até 3 computadores conectados'),
          item('Nuvem + backup automático'),
          item('Funciona sem internet'))),
      h('div', { class: 'pag-status' },
        h('div', null, h('span', { class: 'rotulo-peq', text: 'Situação' }), selo(NOMES_STATUS[st] || st, TIPO_STATUS[st] || 'saiu')),
        h('div', null, h('span', { class: 'rotulo-peq', text: 'Pago até' }), h('strong', { text: est.pago_ate ? fmtData(est.pago_ate) : '—' }))));
  }

  function desenharEscolha(alvo, login) {
    let forma = 'PIX';
    const opc = (valor, ic, titulo, desc) => {
      const b = h('button', { class: ['forma', valor === forma && 'ativa'], type: 'button', data: { forma: valor }, attrs: { 'aria-pressed': String(valor === forma) } },
        h('span', { class: 'forma-ic' }, icone(ic, 24)),
        h('span', { class: 'forma-txt' }, h('strong', { text: titulo }), h('span', { text: desc })),
        h('span', { class: 'forma-marca' }, icone('check', 14)));
      b.addEventListener('click', () => {
        forma = valor;
        alvo.querySelectorAll('.forma').forEach((x) => { const sim = x.dataset.forma === valor; x.classList.toggle('ativa', sim); x.setAttribute('aria-pressed', String(sim)); });
      });
      return b;
    };
    const erro = caixaErro();
    const bGerar = botao({ texto: 'Gerar cobrança', icone: 'documento', classe: 'btn-pri btn-grande', tipo: 'submit' });
    const cDoc = campo({ rotulo: 'CPF ou CNPJ', nome: 'cpf_cnpj', placeholder: '000.000.000-00', attrs: { inputmode: 'numeric', maxlength: 18 } });
    const cNome = campo({ rotulo: 'Nome do pagador', nome: 'nome', valor: login.perfil.nome, placeholder: 'Nome completo ou razão social', attrs: { maxlength: 100 } });
    const form = h('form', { class: 'form-pag', attrs: { novalidate: true } },
      h('h2', { text: 'Forma de pagamento' }),
      h('div', { class: 'formas' },
        opc('PIX', 'pix', 'Pix', 'Liberação em poucos minutos'),
        opc('BOLETO', 'boleto', 'Boleto', 'Compensa em até 3 dias úteis')),
      h('div', { class: 'grade-2' }, cDoc, cNome),
      erro, bGerar);
    const inpDoc = cDoc.querySelector('input');
    inpDoc.addEventListener('input', () => { inpDoc.value = mascaraDoc(inpDoc.value); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const dig = form.cpf_cnpj.value.replace(/\D/g, '');
      if (dig.length !== 11 && dig.length !== 14) return mostrarErro(erro, 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos).');
      if (!form.nome.value.trim()) return mostrarErro(erro, 'Informe o nome do pagador.');
      mostrarErro(erro, ''); ocupado(bGerar, true);
      try {
        const cob = await cc().pagamento.gerar({ forma, cpf_cnpj: dig, nome: form.nome.value.trim() });
        desenharCobranca(alvo, cob, login);
      } catch (err) { mostrarErro(erro, err.message); }
      finally { ocupado(bGerar, false); }
    });
    limpar(alvo).append(form, rodapeAcoes(login, null));
  }

  function desenharCobranca(alvo, cob, login) {
    const pix = cob.forma === 'PIX' || !!cob.pix_copia_cola;
    const codigo = pix ? cob.pix_copia_cola : cob.linha_digitavel;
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
    limpar(alvo).append(
      h('div', { class: 'cob-topo' },
        h('div', null,
          h('h2', { text: pix ? 'Pague com Pix' : 'Boleto gerado' }),
          h('p', { class: 'sub', text: `${fmtReal(cob.valor_centavos)} · vence em ${fmtData(cob.vencimento)}` })),
        cob.modo_teste ? h('span', { class: 'selo selo-teste' }, icone('alerta', 13), 'Modo teste') : null),
      h('div', { class: ['cob-corpo', qr && 'com-qr'] },
        qr,
        h('div', { class: 'cob-codigo' },
          h('span', { class: 'rotulo', text: pix ? 'Pix copia e cola' : 'Linha digitável' }),
          codigoEl,
          h('div', { class: 'cob-acoes' }, bCopiar,
            !pix && cob.boleto_url ? botao({ texto: 'Abrir boleto', icone: 'link', classe: 'btn-sec', aoClicar: () => abrirLink(cob.boleto_url) }) : null),
          h('p', { class: 'dica', text: pix ? 'Abra o app do seu banco, escolha Pix copia e cola e cole o código.' : 'Pague no app do banco ou em lotérica. A confirmação pode levar até 3 dias úteis.' }))),
      cob.modo_teste ? h('p', { class: 'aviso-teste' }, icone('info', 16), h('span', { text: 'Modo teste: esta cobrança é fictícia. A liberação é feita manualmente pelo administrador.' })) : null,
      rodapeAcoes(login, () => desenharEscolha(alvo, login)));
  }

  function rodapeAcoes(login, outra) {
    const bVer = botao({ texto: 'Já paguei — verificar', icone: 'atualizar', classe: outra ? 'btn-escuro' : 'btn-sec' });
    bVer.addEventListener('click', async () => {
      ocupado(bVer, true);
      try {
        const est = await cc().pagamento.estado();
        if (est.status === 'ativa') {
          toast('Pagamento confirmado! Sistema liberado.');
          if (cc().estadoLogin) return UI.app.aposLogin(await cc().estadoLogin());
          toast('Entre novamente para atualizar sua licença.', 'info');
          return UI.app.sair();
        }
        toast('Pagamento ainda não confirmado. Pix leva alguns minutos; boleto, até 3 dias úteis.', 'info');
      } catch (err) { toast(err.message, 'erro'); }
      finally { ocupado(bVer, false); }
    });
    return h('div', { class: 'pag-rodape' },
      outra ? h('button', { class: 'link', type: 'button', text: 'Gerar outra cobrança', on: { click: outra } }) : h('span'),
      bVer);
  }

  UI.telas.pagamento = { mostrar };
})();
