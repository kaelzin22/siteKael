// Escolher perfil (v4): depois de abrir a conta, cada pessoa clica no seu perfil. Máximo 3 por conta. Todos veem os
// mesmos registros. Um perfil pode ter PIN de 6 números (opcional, conferido na nuvem): o círculo mostra um cadeado e
// pede o PIN; 5 erros travam o perfil por 15 minutos; "Esqueci meu PIN" manda um código para o e-mail da empresa.
'use strict';
(function () {
  const UI = window.UI;
  const { h, icone, limpar, botao, ocupado, campo, campoSenha, caixaErro, mostrarErro, avatar, toast, abrirModal, carregando } = UI;
  const cc = () => window.cc;
  const LIMITE = 3;
  const RE_PIN = /^\d{6}$/;
  const copiaPerfil = (p) => ({ id: p.id, nome: p.nome, tem_pin: !!p.tem_pin });

  // Campos "PIN" + "Confirmar PIN" (para criar ou trocar). → {el, ler() → pin|null (vazio), validar() → texto do erro|null}
  function camposPinNovo({ rotulo = 'PIN novo (6 números)', opcional = false } = {}) {
    const c1 = UI.campoCodigo({ rotulo, nome: 'pin_novo', pin: true });
    const c2 = UI.campoCodigo({ rotulo: 'Confirmar o PIN', nome: 'pin_novo2', pin: true });
    const i1 = c1.querySelector('input'), i2 = c2.querySelector('input');
    return {
      el: h('div', { class: 'grade-2' }, c1, c2),
      primeiro: i1,
      ler: () => i1.value,
      validar() {
        if (opcional && !i1.value && !i2.value) return null;
        if (!RE_PIN.test(i1.value)) { i1.focus(); return 'O PIN precisa ter 6 números.'; }
        if (i1.value !== i2.value) { i2.limpar(); i2.focus(); return 'Os dois PINs não são iguais. Digite de novo.'; }
        return null;
      },
      limpar() { i1.limpar(); i2.limpar(); },
    };
  }

  /**
   * Prova para mexer num perfil COM PIN (renomear, excluir — QA 20): o PIN atual OU a senha da conta.
   * → {el, ler() → {dados} | {erro, foco}, textoErro(err) → texto (erro da prova) | null}
   */
  function camposProva(texto = 'Este perfil tem PIN. Confirme com o PIN atual ou com a senha da conta.') {
    let prova = 'pin';
    const cAtual = UI.campoCodigo({ rotulo: 'PIN atual', nome: 'pin_atual', pin: true });
    const cSenha = campoSenha({ rotulo: 'Senha da conta', nome: 'senha', placeholder: 'Senha da conta' });
    cSenha.hidden = true;
    const inPin = cAtual.querySelector('input'), inSenha = cSenha.querySelector('input');
    const bPin = botao({ texto: 'Sei o PIN atual', classe: 'btn-sec btn-peq ativo', attrs: { 'aria-pressed': 'true' } });
    const bSenha = botao({ texto: 'Usar a senha da conta', classe: 'btn-sec btn-peq', attrs: { 'aria-pressed': 'false' } });
    const escolher = (q) => {
      prova = q;
      bPin.classList.toggle('ativo', q === 'pin'); bPin.setAttribute('aria-pressed', String(q === 'pin'));
      bSenha.classList.toggle('ativo', q === 'senha'); bSenha.setAttribute('aria-pressed', String(q === 'senha'));
      cAtual.hidden = q !== 'pin'; cSenha.hidden = q !== 'senha';
      (q === 'pin' ? inPin : inSenha).focus();
    };
    bPin.addEventListener('click', () => escolher('pin'));
    bSenha.addEventListener('click', () => escolher('senha'));
    return {
      el: h('div', { class: 'prova-pin' }, h('p', { class: 'dica', text: texto }),
        h('div', { class: 'prova-escolha', attrs: { role: 'group', 'aria-label': 'Como confirmar' } }, bPin, bSenha), cAtual, cSenha),
      ler() {
        if (prova === 'pin') return RE_PIN.test(inPin.value) ? { dados: { pin_atual: inPin.value } } : { erro: 'Digite os 6 números do PIN atual.', foco: inPin };
        return inSenha.value ? { dados: { senha: inSenha.value } } : { erro: 'Digite a senha da conta.', foco: inSenha };
      },
      textoErro(err) {
        const c = err && err.codigo;
        if (c === 'PIN_INCORRETO') { inPin.limpar(); inPin.focus(); return UI.textoErroPin(err).replace('PIN incorreto', 'O PIN atual está incorreto'); }
        if (c === 'SENHA_INCORRETA') { inSenha.select(); return 'A senha da conta está incorreta.'; }
        if (c === 'PERFIL_TRAVADO' || c === 'PIN_INVALIDO') return UI.textoErroPin(err);
        return null;
      },
    };
  }

  // Modal que pede o nome do perfil (e, ao criar, um PIN opcional). acao(nome, pin, prova) → Promise. Retorna Promise<boolean>.
  // `prova`: perfil com PIN (renomear) — pede também o PIN atual ou a senha da conta (QA 20).
  function pedirNomePerfil({ titulo = 'Novo perfil', valor = '', textoOk = 'Criar perfil', icone: ic = 'usuarioMais', subtitulo, comPin = false, prova: comProva = false, acao }) {
    return new Promise((resolve) => {
      // tarefa: ação em andamento. Fechou (Esc) antes de ela terminar: responde só quando terminar (a lista atualiza).
      let ok = false, tarefa = null, fechado = false;
      const erro = caixaErro();
      const pv = comProva ? camposProva() : null;
      const pin = comPin ? camposPinNovo({ rotulo: 'PIN (6 números)', opcional: true }) : null;
      const caixaPin = pin ? h('div', { class: 'pin-novo', hidden: true }, h('span', { class: 'dica', text: 'Com PIN, só quem sabe os 6 números entra neste perfil.' }), pin.el) : null;
      const bPin = pin ? h('button', { class: 'link link-peq', type: 'button', text: '+ Criar PIN (opcional)', attrs: { 'aria-expanded': 'false' } }) : null;
      if (bPin) bPin.addEventListener('click', () => {
        const abrir = caixaPin.hidden;
        caixaPin.hidden = !abrir; bPin.textContent = abrir ? 'Sem PIN' : '+ Criar PIN (opcional)';
        bPin.setAttribute('aria-expanded', String(abrir));
        if (abrir) pin.primeiro.focus(); else pin.limpar();
      });
      const form = h('form', { class: 'form-modal', attrs: { novalidate: true } },
        campo({ rotulo: 'Nome', nome: 'nome', valor, placeholder: 'Ex.: Moacir', dica: 'Só o nome da pessoa.', attrs: { maxlength: 40, autocomplete: 'off' } }),
        bPin, caixaPin, pv && pv.el, erro);
      form.id = 'f-perfil-' + Date.now();
      const bOk = botao({ texto: textoOk, icone: 'check', classe: 'btn-pri', tipo: 'submit', attrs: { form: form.id } });
      const bNao = botao({ texto: 'Cancelar' });
      const m = abrirModal({ titulo, subtitulo, icone: ic, largura: 'p', corpo: form, rodape: [bNao, bOk],
        aoFechar: () => { fechado = true; Promise.resolve(tarefa).catch(() => {}).then(() => resolve(ok)); } });
      bNao.addEventListener('click', () => m.fechar());
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (bOk.disabled) return;
        const nome = form.nome.value.trim();
        if (!UI.temTexto(nome)) { mostrarErro(erro, 'Informe o nome do perfil.'); return form.nome.focus(); }
        if (nome.length > 40) return mostrarErro(erro, 'O nome pode ter no máximo 40 caracteres.');
        let valorPin = null;
        if (pin && !caixaPin.hidden) { const e2 = pin.validar(); if (e2) return mostrarErro(erro, e2); valorPin = pin.ler() || null; }
        let dadosProva;
        if (pv) { const l = pv.ler(); if (l.erro) { mostrarErro(erro, l.erro); return l.foco.focus(); } dadosProva = l.dados; }
        mostrarErro(erro, ''); ocupado(bOk, true);
        tarefa = (async () => { await acao(nome, valorPin, dadosProva); ok = true; })();
        try { await tarefa; m.fechar(); }
        catch (err) {
          if (!UI.app.tratarErro(err, true)) {
            const tProva = pv && !fechado ? pv.textoErro(err) : null;
            if (fechado) toast(err.message, 'erro');
            else if (tProva) mostrarErro(erro, tProva);
            else { mostrarErro(erro, err.codigo === 'PIN_INVALIDO' ? UI.textoErroPin(err) : err.message); form.nome.select(); }
          }
        }
        finally { ocupado(bOk, false); }
      });
    });
  }

  /**
   * Excluir um perfil COM PIN (QA 20): confirmação que pede o PIN atual ou a senha da conta. acao(prova) → Promise.
   * → Promise<boolean> (excluiu).
   */
  function excluirComProva(p, { titulo, mensagem, textoOk = 'Excluir perfil', acao }) {
    return new Promise((resolve) => {
      let ok = false, tarefa = null, fechado = false;
      const erro = caixaErro();
      const pv = camposProva();
      const form = h('form', { class: 'form-modal', attrs: { novalidate: true } }, h('p', { class: 'texto-modal', text: mensagem }), pv.el, erro);
      form.id = 'f-excluir-perfil-' + Date.now();
      const bOk = botao({ texto: textoOk, icone: 'lixo', classe: 'btn-perigo', tipo: 'submit', attrs: { form: form.id } });
      const bNao = botao({ texto: 'Cancelar' });
      const m = abrirModal({ titulo, icone: 'alerta', largura: 'p', corpo: form, rodape: [bNao, bOk], classe: 'modal-perigo',
        aoFechar: () => { fechado = true; Promise.resolve(tarefa).catch(() => {}).then(() => resolve(ok)); } });
      bNao.addEventListener('click', () => m.fechar());
      form.querySelector('input').focus();
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (bOk.disabled) return;
        const l = pv.ler();
        if (l.erro) { mostrarErro(erro, l.erro); return l.foco.focus(); }
        mostrarErro(erro, ''); ocupado(bOk, true);
        tarefa = (async () => { await acao(l.dados); ok = true; })();
        try { await tarefa; m.fechar(); }
        catch (err) {
          ocupado(bOk, false);
          if (UI.app.tratarErro(err, true)) { m.fechar(); return; }
          if (fechado) { toast(err.message, 'erro'); return; }
          mostrarErro(erro, pv.textoErro(err) || err.message);
        }
      });
    });
  }

  // ---------- Esqueci meu PIN: código no e-mail da empresa + PIN novo ----------
  /** → Promise<string|null> (o PIN novo, ou null se a pessoa desistiu). */
  async function esqueciPin(p) {
    let r;
    try { r = await cc().perfis.esqueciPin(p.id); }
    catch (err) {
      if (UI.app.tratarErro(err, true)) return null;
      UI.avisoModal({ titulo: 'Não foi possível enviar o código', mensagem: err.codigo === 'SEM_INTERNET' ? 'Sem internet. Para receber o código é preciso estar conectado.' : err.codigo === 'EMAIL_PENDENTE' ? 'A conta ainda não tem um e-mail confirmado. Use a senha da conta em Configurações → Perfis.' : err.message });
      return null;
    }
    return new Promise((resolve) => {
      let resultado = null;
      const erro = caixaErro();
      const ok = h('p', { class: 'msg-ok', attrs: { role: 'status' }, hidden: true });
      const para = h('strong', { text: (r && r.email_mascarado) || 'o e-mail da empresa' });
      const prazo = h('span', { class: 'contagem-prazo' });
      const cont = UI.contagem(prazo, r && r.expira_em, { prefixo: 'O código vale por mais', fim: 'O código venceu. Peça um código novo.' });
      const cCodigo = UI.campoCodigo({ rotulo: 'Código do e-mail' });
      const inCodigo = cCodigo.querySelector('input');
      const novo = camposPinNovo();
      const bReenviar = h('button', { class: 'link link-peq', type: 'button' }, h('span', { text: 'Reenviar código' }));
      let esperaReenvio = UI.esperaReenvio(bReenviar, 30);
      const form = h('form', { class: 'form-pin', attrs: { novalidate: true } },
        h('p', { class: 'codigo-para' }, icone('documento', 18), h('span', null, h('span', { text: 'Enviamos um código de 6 números para ' }), para, h('span', { text: '. Digite o código e o PIN novo.' }))),
        cCodigo, novo.el, erro, ok,
        h('div', { class: 'codigo-rodape' }, prazo, bReenviar));
      form.id = 'f-esqueci-pin-' + Date.now();
      const bOk = botao({ texto: 'Criar PIN novo', icone: 'check', classe: 'btn-pri', tipo: 'submit', attrs: { form: form.id } });
      const bNao = botao({ texto: 'Cancelar' });
      const m = abrirModal({ titulo: 'PIN novo de ' + p.nome, icone: 'cadeado', largura: 'p', corpo: form, rodape: [bNao, bOk],
        aoFechar: () => { cont.parar(); esperaReenvio(); resolve(resultado); } });
      bNao.addEventListener('click', () => m.fechar());
      inCodigo.focus();
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (bOk.disabled) return;
        if (!RE_PIN.test(inCodigo.value)) { mostrarErro(erro, 'Digite os 6 números do código que chegou no e-mail.'); return inCodigo.focus(); }
        const ePin = novo.validar(); if (ePin) return mostrarErro(erro, ePin);
        mostrarErro(erro, ''); ok.hidden = true; ocupado(bOk, true);
        try {
          await cc().perfis.redefinirPin(p.id, { codigo: inCodigo.value, pin_novo: novo.ler() });
          resultado = novo.ler();
          toast(`PIN novo do perfil "${p.nome}" criado.`);
          m.fechar();
        } catch (err) {
          ocupado(bOk, false);
          if (UI.app.tratarErro(err, true)) { m.fechar(); return; }
          mostrarErro(erro, err.codigo === 'PIN_INVALIDO' ? UI.textoErroPin(err) : UI.textoErroCodigo(err));
          inCodigo.limpar(); inCodigo.focus();
        }
      });
      bReenviar.addEventListener('click', async () => {
        if (bReenviar.disabled) return;
        bReenviar.disabled = true;
        try {
          const r2 = await cc().perfis.esqueciPin(p.id);
          if (r2 && r2.email_mascarado) para.textContent = r2.email_mascarado;
          if (r2 && r2.expira_em) cont.definir(r2.expira_em);
          mostrarErro(erro, ''); ok.textContent = 'Enviamos um código novo. Use o código do e-mail mais novo.'; ok.hidden = false;
          inCodigo.limpar(); inCodigo.focus();
          esperaReenvio = UI.esperaReenvio(bReenviar, 30);
        } catch (err) { bReenviar.disabled = false; if (!UI.app.tratarErro(err, true)) mostrarErro(erro, UI.textoErroCodigo(err)); }
      });
    });
  }

  // ---------- Criar / trocar / remover o PIN (Configurações → Perfis) ----------
  /**
   * modo: 'criar' (perfil sem PIN: não pede prova), 'trocar' ou 'remover' (PIN atual OU senha da conta, ou o e-mail).
   * → Promise<boolean> (mudou).
   */
  function modalPin(p, modo) {
    return new Promise((resolve) => {
      let mudou = false, prova = 'pin', fechado = false, tarefa = null;
      const erro = caixaErro();
      const precisaProva = modo !== 'criar';
      const cAtual = UI.campoCodigo({ rotulo: 'PIN atual', nome: 'pin_atual', pin: true });
      const cSenha = campoSenha({ rotulo: 'Senha da conta', nome: 'senha', placeholder: 'Senha da conta' });
      cSenha.hidden = true;
      const bProvaPin = botao({ texto: 'Sei o PIN atual', classe: 'btn-sec btn-peq ativo', attrs: { 'aria-pressed': 'true' } });
      const bProvaSenha = botao({ texto: 'Usar a senha da conta', classe: 'btn-sec btn-peq', attrs: { 'aria-pressed': 'false' } });
      const escolher = (q) => {
        prova = q;
        bProvaPin.classList.toggle('ativo', q === 'pin'); bProvaPin.setAttribute('aria-pressed', String(q === 'pin'));
        bProvaSenha.classList.toggle('ativo', q === 'senha'); bProvaSenha.setAttribute('aria-pressed', String(q === 'senha'));
        cAtual.hidden = q !== 'pin'; cSenha.hidden = q !== 'senha';
        (q === 'pin' ? cAtual : cSenha).querySelector('input').focus();
      };
      bProvaPin.addEventListener('click', () => escolher('pin'));
      bProvaSenha.addEventListener('click', () => escolher('senha'));
      const bEsqueci = h('button', { class: 'link link-peq', type: 'button', text: 'Esqueci o PIN e a senha: receber um código no e-mail' });
      const novo = modo === 'remover' ? null : camposPinNovo({ rotulo: modo === 'criar' ? 'PIN (6 números)' : 'PIN novo (6 números)' });
      const textos = {
        criar: ['Criar PIN de ' + p.nome, 'Depois disso, para entrar neste perfil será preciso digitar o PIN.', 'Criar PIN'],
        trocar: ['Trocar o PIN de ' + p.nome, 'Confirme com o PIN atual ou com a senha da conta.', 'Trocar PIN'],
        remover: ['Remover o PIN de ' + p.nome, 'O perfil volta a abrir sem PIN. Confirme com o PIN atual ou com a senha da conta.', 'Remover PIN'],
      }[modo];
      const form = h('form', { class: 'form-pin', attrs: { novalidate: true } },
        h('p', { class: 'texto-modal', text: textos[1] }),
        precisaProva ? h('div', { class: 'prova-escolha', attrs: { role: 'group', 'aria-label': 'Como confirmar' } }, bProvaPin, bProvaSenha) : null,
        precisaProva ? cAtual : null, precisaProva ? cSenha : null,
        novo ? novo.el : null, erro,
        precisaProva ? h('div', { class: 'pin-links' }, bEsqueci) : null);
      form.id = 'f-pin-' + Date.now();
      const bOk = botao({ texto: textos[2], icone: modo === 'remover' ? 'lixo' : 'check', classe: modo === 'remover' ? 'btn-perigo' : 'btn-pri', tipo: 'submit', attrs: { form: form.id } });
      const bNao = botao({ texto: 'Cancelar' });
      const m = abrirModal({ titulo: textos[0], icone: 'cadeado', largura: 'p', corpo: form, rodape: [bNao, bOk], classe: modo === 'remover' ? 'modal-perigo' : '',
        aoFechar: () => { fechado = true; Promise.resolve(tarefa).catch(() => {}).then(() => resolve(mudou)); } });
      bNao.addEventListener('click', () => m.fechar());
      bEsqueci.addEventListener('click', async () => {
        m.fechar();
        const pinNovo = await esqueciPin(p);
        if (!pinNovo) return;
        mudou = true;
        if (modo === 'remover') { // com o PIN novo, remove em seguida (a pessoa pediu para remover)
          try { await cc().perfis.definirPin(p.id, { pin_novo: null, pin_atual: pinNovo }); toast(`PIN do perfil "${p.nome}" removido.`); }
          catch (err) { if (!UI.app.tratarErro(err, true)) toast(err.message, 'erro'); }
        }
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (bOk.disabled) return;
        const dados = {};
        if (precisaProva) {
          if (prova === 'pin') {
            const v = cAtual.querySelector('input').value;
            if (!RE_PIN.test(v)) { mostrarErro(erro, 'Digite os 6 números do PIN atual.'); return cAtual.querySelector('input').focus(); }
            dados.pin_atual = v;
          } else {
            const v = form.senha.value;
            if (!v) { mostrarErro(erro, 'Digite a senha da conta.'); return form.senha.focus(); }
            dados.senha = v;
          }
        }
        if (novo) { const ep = novo.validar(); if (ep) return mostrarErro(erro, ep); dados.pin_novo = novo.ler(); } else dados.pin_novo = null;
        mostrarErro(erro, ''); ocupado(bOk, true);
        tarefa = cc().perfis.definirPin(p.id, dados);
        try {
          await tarefa;
          mudou = true;
          toast(modo === 'criar' ? `PIN do perfil "${p.nome}" criado.` : modo === 'trocar' ? `PIN do perfil "${p.nome}" trocado.` : `PIN do perfil "${p.nome}" removido.`);
          m.fechar();
        } catch (err) {
          ocupado(bOk, false);
          if (UI.app.tratarErro(err, true)) { m.fechar(); return; }
          if (fechado) { toast(err.message, 'erro'); return; }
          const c = err && err.codigo;
          // "Criar PIN" com a lista velha: o PIN foi criado em outro computador há pouco. Esta janela não tem onde pôr o
          // PIN atual ("Para trocar ou tirar o PIN, digite o PIN atual..." sem campo): fecha e a lista se atualiza.
          if (c === 'PIN_NECESSARIO' && modo === 'criar') {
            mudou = true;
            toast(`O perfil "${p.nome}" já tem PIN (criado em outro computador). Para mudar, use "Trocar PIN".`, 'info');
            m.fechar(); return;
          }
          if (c === 'PIN_INCORRETO') { mostrarErro(erro, UI.textoErroPin({ ...err, codigo: 'PIN_INCORRETO' }).replace('PIN incorreto', 'O PIN atual está incorreto')); cAtual.querySelector('input').limpar(); cAtual.querySelector('input').focus(); }
          else if (c === 'SENHA_INCORRETA') { mostrarErro(erro, 'A senha da conta está incorreta.'); form.senha.select(); }
          else if (c === 'PERFIL_TRAVADO' || c === 'SEM_INTERNET' || c === 'PIN_INVALIDO') mostrarErro(erro, UI.textoErroPin(err));
          else mostrarErro(erro, err.message);
        }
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
          botao({ texto: 'Sair da conta', icone: 'sair', classe: 'btn-sec', aoClicar: () => UI.app.pedirSairDaConta() }))),
      meio,
      h('footer', { class: 'perfis-rodape' }, icone('info', 15), h('span', { text: 'Todos veem os mesmos registros, e cada alteração mostra quem fez. Um perfil pode ter PIN (cadeado).' }))));

    let perfis = (login.perfis || []).map(copiaPerfil);
    let vivo = true, carregou = false, desenhado = false;
    (async () => {
      try { perfis = (await cc().perfis.listar()).map(copiaPerfil); } catch (err) { if (UI.app.tratarErro(err, true)) return; }
      if (!vivo || UI.app.estado.fase !== 'perfis') return;
      carregou = true;
      desenhar();
    })();

    // A tela pode já ter saído (perfil criado com a nuvem lenta, Esc, "Sair da conta"): a resposta atrasada não mexe
    // na conta que está aberta agora (ou em nenhuma: dava erro "Cannot set properties of null").
    async function recarregar() {
      if (!vivo) return;
      try { perfis = (await cc().perfis.listar()).map(copiaPerfil); } catch (err) { if (vivo) UI.app.tratarErro(err); }
      if (!vivo || !UI.app.estado.login) return;
      UI.app.estado.login.perfis = perfis.map(copiaPerfil);
      if (vivo && UI.app.estado.fase === 'perfis') desenhar();
    }

    function criar() {
      return pedirNomePerfil({
        subtitulo: `${perfis.length + 1}º de até ${LIMITE} perfis em ${conta.nome || 'sua conta'}`, comPin: true,
        acao: async (nome, pin) => { await cc().perfis.criar(nome, pin || undefined); toast(pin ? `Perfil "${nome}" criado com PIN.` : `Perfil "${nome}" criado.`); },
      }).then((ok) => { if (ok) recarregar(); });
    }

    async function escolher(p, bola) {
      if (p.tem_pin) { pedirPin(p); return; }
      if (bola) bola.classList.add('entrando');
      raiz.querySelectorAll('.perfil-circulo').forEach((b) => { b.disabled = true; });
      try { UI.app.entrarComPerfil(await cc().perfis.escolher(p.id)); }
      catch (err) {
        if (!vivo) return;
        raiz.querySelectorAll('.perfil-circulo').forEach((b) => { b.disabled = false; });
        if (bola) { bola.classList.remove('entrando'); bola.focus(); }
        // PIN colocado em outro computador (a lista ainda não sabia): pede o PIN.
        if (err && err.codigo === 'PIN_NECESSARIO') { p.tem_pin = true; desenhar(); pedirPin(p); return; }
        UI.app.tratarErro(err);
        // Excluído em outro computador (a tela estava com a lista velha): a lista se corrige.
        if (err && err.codigo === 'NAO_ENCONTRADO') recarregar();
      }
    }

    // PIN do perfil: Enter envia (e o 6º número também); Esc fecha e o foco volta ao círculo.
    function pedirPin(p) {
      const erro = caixaErro();
      const bOk = botao({ texto: 'Entrar', icone: 'entrar', classe: 'btn-pri btn-grande', tipo: 'submit' });
      let form = null;
      const cPin = UI.campoCodigo({ rotulo: 'PIN do perfil', nome: 'pin', pin: true, aoCompletar: () => { if (!bOk.disabled) form.requestSubmit(); } });
      const inPin = cPin.querySelector('input');
      const bEsqueci = h('button', { class: 'link link-peq', type: 'button', text: 'Esqueci meu PIN' });
      form = h('form', { class: 'form-pin', attrs: { novalidate: true } },
        h('div', { class: 'pin-topo' }, avatar(p.nome, 'avatar-g'), h('strong', { text: p.nome }), h('span', { text: 'Digite o PIN de 6 números deste perfil.' })),
        cPin, erro, bOk, h('div', { class: 'pin-links' }, bEsqueci));
      let aberto = true, timerTrava = null;
      const m = abrirModal({ titulo: 'Entrar no perfil', icone: 'cadeado', largura: 'p', corpo: form, classe: 'modal-pin', aoFechar: () => { aberto = false; clearTimeout(timerTrava); } });
      const travar = (sim) => { inPin.disabled = sim; bOk.disabled = sim; };
      // Travado até hh:mm com a janela aberta: passada a hora, o campo volta (antes ficava travado até fechar e abrir).
      function destravarEm(iso) {
        clearTimeout(timerTrava);
        const ate = Date.parse(iso);
        if (!Number.isFinite(ate)) return;
        timerTrava = setTimeout(() => {
          if (!aberto || !vivo) return;
          travar(false); mostrarErro(erro, ''); inPin.focus();
        }, Math.min(Math.max(0, ate - Date.now()) + 1000, 2 ** 31 - 1));
      }
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (bOk.disabled) return;
        const pin = inPin.value;
        if (!RE_PIN.test(pin)) { mostrarErro(erro, 'Digite os 6 números do PIN.'); return inPin.focus(); }
        mostrarErro(erro, ''); ocupado(bOk, true);
        let est;
        try { est = await cc().perfis.escolher(p.id, pin); }
        catch (err) {
          if (!vivo || !aberto) return;
          ocupado(bOk, false);
          if (UI.app.tratarErro(err, true)) { m.fechar(); return; }
          const c = err && err.codigo;
          if (c === 'NAO_ENCONTRADO') { m.fechar(); toast(err.message, 'erro'); recarregar(); return; }
          if (c === 'SEM_INTERNET') { UI.erroComAcao(erro, UI.textoErroPin(err), [{ texto: 'Tentar de novo', icone: 'atualizar', fn: () => form.requestSubmit() }]); return; }
          mostrarErro(erro, UI.textoErroPin(err));
          if (c === 'PERFIL_TRAVADO') { inPin.limpar(); travar(true); bEsqueci.focus(); destravarEm(err.dados && err.dados.travado_ate); return; }
          inPin.limpar(); inPin.focus();
          return;
        }
        if (!vivo) return;
        m.fechar();
        UI.app.entrarComPerfil(est);
      });
      bEsqueci.addEventListener('click', async () => {
        if (bEsqueci.disabled) return;
        bEsqueci.disabled = true;
        m.fechar();
        const pinNovo = await esqueciPin(p);
        if (!pinNovo || !vivo || UI.app.estado.fase !== 'perfis') return;
        try { UI.app.entrarComPerfil(await cc().perfis.escolher(p.id, pinNovo)); }
        catch (err) { if (!UI.app.tratarErro(err, true)) toast(UI.textoErroPin(err), 'erro'); }
      });
    }

    function desenhar() {
      const focoId = meio.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.id : null;
      // 1º desenho, foco nesta lista ou em lugar nenhum: o foco vai para um perfil (Enter entra). Senão (ex.: no
      // "Sair da conta" ou num modal aberto) o redesenho pela sincronização não puxa o foco.
      const puxarFoco = !UI.temModalAberto() && (!desenhado || meio.contains(document.activeElement) || document.activeElement === document.body);
      desenhado = true;
      limpar(meio);
      if (!perfis.length) {
        // Primeiro perfil: formulário direto na tela (PIN opcional).
        const erro = caixaErro();
        const bCriar = botao({ texto: 'Criar perfil', icone: 'usuarioMais', classe: 'btn-pri btn-grande', tipo: 'submit' });
        const pin = camposPinNovo({ rotulo: 'PIN (6 números)', opcional: true });
        const caixaPin = h('div', { class: 'pin-novo', hidden: true }, pin.el);
        const bPin = h('button', { class: 'link link-peq', type: 'button', text: '+ Criar PIN (opcional)', attrs: { 'aria-expanded': 'false' } });
        bPin.addEventListener('click', () => {
          const abrir = caixaPin.hidden;
          caixaPin.hidden = !abrir; bPin.textContent = abrir ? 'Sem PIN' : '+ Criar PIN (opcional)';
          bPin.setAttribute('aria-expanded', String(abrir));
          if (abrir) pin.primeiro.focus(); else pin.limpar();
        });
        const form = h('form', { class: 'primeiro-perfil cartao', attrs: { novalidate: true } },
          h('span', { class: 'primeiro-ic' }, icone('usuarioMais', 30)),
          h('h1', { text: 'Crie o primeiro perfil' }),
          h('p', { class: 'sub', text: `Cada pessoa que usa ${conta.nome || 'a conta'} tem um perfil (até ${LIMITE}). É só o nome; o PIN é opcional.` }),
          campo({ rotulo: 'Nome do perfil', nome: 'nome', placeholder: 'Ex.: Moacir', attrs: { maxlength: 40 } }),
          bPin, caixaPin, erro, bCriar);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (bCriar.disabled) return;
          const nome = form.nome.value.trim();
          if (!UI.temTexto(nome)) { mostrarErro(erro, 'Informe o nome do perfil.'); return form.nome.focus(); }
          let valorPin = null;
          if (!caixaPin.hidden) { const ep = pin.validar(); if (ep) return mostrarErro(erro, ep); valorPin = pin.ler() || null; }
          mostrarErro(erro, ''); ocupado(bCriar, true);
          try { await cc().perfis.criar(nome, valorPin || undefined); toast(valorPin ? `Perfil "${nome}" criado com PIN.` : `Perfil "${nome}" criado.`); await recarregar(); }
          catch (err) { if (!UI.app.tratarErro(err, true)) mostrarErro(erro, err.message); }
          finally { ocupado(bCriar, false); }
        });
        meio.appendChild(form);
        setTimeout(() => { if (form.isConnected && !UI.temModalAberto()) form.nome.focus(); }, 30);
        return;
      }
      const ultimo = login.ultimoPerfilId && perfis.some((p) => p.id === login.ultimoPerfilId) ? login.ultimoPerfilId : null;
      const circulos = perfis.map((p) => {
        const b = h('button', { class: ['perfil-circulo', p.id === ultimo && 'perfil-ultimo', p.tem_pin && 'perfil-com-pin'], type: 'button', title: p.tem_pin ? `Entrar como ${p.nome} (pede o PIN)` : 'Entrar como ' + p.nome, data: { id: p.id },
          attrs: { 'aria-label': p.tem_pin ? `${p.nome}, com PIN` : p.nome, 'data-chave': 'perfil:' + p.id } },
          h('span', { class: 'perfil-bola' }, h('span', { text: UI.iniciais(p.nome) }), p.tem_pin ? h('span', { class: 'perfil-cadeado', attrs: { 'aria-hidden': 'true' } }, icone('cadeado', 17)) : null),
          h('span', { class: 'perfil-nome', text: p.nome }),
          p.id === ultimo ? h('span', { class: 'perfil-usuario', text: 'último usado' }) : null);
        b.addEventListener('click', (e) => { if (!UI.cliqueRepetido(e)) escolher(p, b); });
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
      // Lista nova chegou pela sincronização (perfil criado/renomeado/excluído ou PIN mudado em outro computador).
      perfisMudaram(lista) {
        if (!vivo || !carregou || !Array.isArray(lista)) return;
        perfis = lista.map(copiaPerfil);
        if (meio.querySelector('form.primeiro-perfil') && perfis.length === 0) return; // não apaga o nome sendo digitado
        desenhar();
      },
      contaMudou() { if (vivo) desenharChip(); },
    };
  }

  UI.telas.perfis = { mostrar, pedirNomePerfil, modalPin, esqueciPin, excluirComProva, LIMITE };
})();
