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
  'contasSalvas', 'registrar', 'entrar', 'removerContaDoComputador',
  // conta aberta
  'estadoLogin', 'sairDaConta', 'clientes', 'abrirExterno',
  'perfis.listar', 'perfis.criar', 'perfis.renomear', 'perfis.excluir', 'perfis.escolher', 'perfis.atual',
  'conta.mudarNome', 'conta.mudarSenha',
  'cortes.criar', 'cortes.editar', 'cortes.darBaixa', 'cortes.desfazerBaixa', 'cortes.excluir', 'cortes.pesquisar', 'cortes.ultimosMovimentos',
  'estoque.resumo', 'estoque.listar',
  'backup.info', 'backup.baixar', 'backup.carregar', 'backup.abrirPasta',
  'sync.estado', 'sync.agora',
  'pagamento.estado', 'pagamento.gerar', 'pagamento.simular',
  'aparelhos.listar', 'aparelhos.remover',
  'admin.clientes', 'admin.acao',
];

contextBridge.exposeInMainWorld('__ccPonte', {
  chamar: (nome, args) => ipcRenderer.invoke('cc', String(nome), Array.isArray(args) ? args : []),
  ouvirSync: (fn) => {
    const ouvinte = (_e, dados) => fn(dados);
    ipcRenderer.on('sync', ouvinte);
    return () => ipcRenderer.removeListener('sync', ouvinte);
  },
});

contextBridge.executeInMainWorld({
  args: [FUNCOES],
  func: (nomes) => {
    const ponte = window.__ccPonte;
    const chamar = async (nome, args) => {
      const r = await ponte.chamar(nome, args);
      if (r && r.ok) return r.valor;
      const erro = new Error((r && r.erro && r.erro.message) || 'Erro inesperado.');
      erro.codigo = (r && r.erro && r.erro.codigo) || 'ERRO';
      throw erro;
    };
    const cc = {};
    for (const nome of nomes) {
      const partes = nome.split('.');
      const alvo = partes.length === 2 ? (cc[partes[0]] ||= {}) : cc;
      alvo[partes[partes.length - 1]] = (...args) => chamar(nome, args);
    }
    /** cc.on('sync', fn) → devolve função para cancelar. */
    cc.on = (evento, fn) => {
      if (evento !== 'sync' || typeof fn !== 'function') throw new Error('Evento desconhecido: ' + evento);
      return ponte.ouvirSync(fn);
    };
    for (const v of Object.values(cc)) if (v && typeof v === 'object') Object.freeze(v);
    Object.defineProperty(window, 'cc', { value: Object.freeze(cc), writable: false, configurable: false, enumerable: true });
  },
});
