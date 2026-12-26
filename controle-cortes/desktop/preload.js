'use strict';
// Ponte segura entre a tela (renderer) e o processo main. Expõe window.cc conforme ARQUITETURA.md (v3).
// Só repassa chamadas por um canal IPC; nenhuma API do Node chega à tela.
//
// Detalhe: um Error que atravessa o contextBridge perde propriedades extras (.codigo). Por isso
// a ponte "crua" (__ccPonte) nunca rejeita — devolve {ok, valor, erro} — e o window.cc é montado
// DENTRO do mundo da página (executeInMainWorld), onde os Error com .codigo são criados.
const { contextBridge, ipcRenderer } = require('electron');

// Nomes das funções, na forma "grupo.funcao" ou "funcao" (mesma lista que o main aceita).
const FUNCOES = [
  // antes de abrir a conta
  'contasSalvas', 'registrar', 'confirmarCadastro', 'reenviarCodigoCadastro', 'entrar', 'entrarAutomatico',
  'desligarManterConectado', 'removerContaDoComputador',
  'email.informarPendente', 'email.confirmarPendente',
  'aprovacao.consultar', 'aprovacao.reenviar', 'aprovacao.cancelar',
  'senha.esqueci', 'senha.redefinir',
  // conta aberta
  'estadoLogin', 'fecharConta', 'sairDaConta', 'clientes', 'abrirExterno',
  'perfis.listar', 'perfis.criar', 'perfis.renomear', 'perfis.excluir', 'perfis.escolher', 'perfis.atual',
  'perfis.definirPin', 'perfis.esqueciPin', 'perfis.redefinirPin',
  'conta.mudarNome', 'conta.mudarSenha', 'conta.mudarEmail', 'conta.confirmarEmail',
  'cortes.criar', 'cortes.editar', 'cortes.darBaixa', 'cortes.desfazerBaixa', 'cortes.excluir', 'cortes.pesquisar', 'cortes.ultimosMovimentos',
  'estoque.resumo', 'estoque.listar',
  'backup.info', 'backup.baixar', 'backup.carregar', 'backup.abrirPasta',
  'sync.estado', 'sync.agora',
  'pagamento.estado', 'pagamento.gerar', 'pagamento.simular',
  'aparelhos.listar', 'aparelhos.remover', 'aparelhos.bloquear', 'aparelhos.bloqueados', 'aparelhos.desbloquear', 'aparelhos.pedirPrincipal',
  'admin.clientes', 'admin.acao', 'admin.aparelhos',
  // atualização obrigatória do programa (QA 31): situação e "Atualizar agora"
  'atualizacao.estado', 'atualizacao.instalar',
];
// Eventos que o main manda para a tela (cc.on).
const EVENTOS = ['sync', 'aprovacao', 'atualizacao'];

contextBridge.exposeInMainWorld('__ccPonte', {
  chamar: (nome, args) => ipcRenderer.invoke('cc', String(nome), Array.isArray(args) ? args : []),
  ouvir: (evento, fn) => {
    if (!EVENTOS.includes(evento)) throw new Error('Evento desconhecido: ' + evento);
    const ouvinte = (_e, dados) => fn(dados);
    ipcRenderer.on(evento, ouvinte);
    return () => ipcRenderer.removeListener(evento, ouvinte);
  },
});

contextBridge.executeInMainWorld({
  args: [FUNCOES, EVENTOS],
  func: (nomes, eventos) => {
    const ponte = window.__ccPonte;
    const chamar = async (nome, args) => {
      const r = await ponte.chamar(nome, args);
      if (r && r.ok) return r.valor;
      const erro = new Error((r && r.erro && r.erro.message) || 'Erro inesperado.');
      erro.codigo = (r && r.erro && r.erro.codigo) || 'ERRO';
      // Detalhes do erro (tentativas_restantes, travado_ate, email_mascarado, expira_em...): só JSON simples.
      if (r && r.erro && r.erro.dados && typeof r.erro.dados === 'object') erro.dados = Object.freeze({ ...r.erro.dados });
      throw erro;
    };
    const cc = {};
    for (const nome of nomes) {
      const partes = nome.split('.');
      const alvo = partes.length === 2 ? (cc[partes[0]] ||= {}) : cc;
      alvo[partes[partes.length - 1]] = (...args) => chamar(nome, args);
    }
    /** cc.on('sync' | 'aprovacao' | 'atualizacao', fn) → devolve função para cancelar. */
    cc.on = (evento, fn) => {
      if (!eventos.includes(evento) || typeof fn !== 'function') throw new Error('Evento desconhecido: ' + evento);
      return ponte.ouvir(evento, fn);
    };
    for (const v of Object.values(cc)) if (v && typeof v === 'object') Object.freeze(v);
    Object.defineProperty(window, 'cc', { value: Object.freeze(cc), writable: false, configurable: false, enumerable: true });
  },
});
