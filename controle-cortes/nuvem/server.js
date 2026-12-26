'use strict';
// Controle de Cortes — nuvem (Node 22.13+, sem dependências). Ver ../ARQUITETURA.md.
const { criarNuvem } = require('./lib/app');

/**
 * Configuração errada (variável faltando ou errada): mostra só a explicação em português, sem o "stack" do Node
 * (QA 24 — no log da Render o dono via 8 linhas de "at Module._compile..." e não achava o motivo) e sai com código 1.
 */
function naoSubiu(e) {
  const linhas = String((e && e.message) || e).split('\n').filter(Boolean);
  console.error('\nERRO: a nuvem do BN ESTOQUE NÃO subiu. ' + (linhas.length > 1 ? `Corrija estes ${linhas.length} pontos:` : 'Corrija:'));
  for (const l of linhas) console.error(' - ' + l);
  console.error('Na Render: aba Environment → corrija as variáveis → salve e faça o deploy de novo. Veja COLOCAR-NO-AR.md (passo da nuvem).\n');
  process.exit(1);
}

let nuvem;
try {
  nuvem = criarNuvem();
} catch (e) {
  naoSubiu(e);
}
nuvem.server.on('error', (e) => naoSubiu(e && e.code === 'EADDRINUSE' ? `A porta ${nuvem.ctx.config.porta} já está em uso (outra nuvem aberta?).` : e));
nuvem.escutar().then((porta) => {
  console.log(`Nuvem do Controle de Cortes rodando na porta ${porta} (dados em ${nuvem.ctx.config.dataDir}).`);
});

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, () => { nuvem.fechar().then(() => process.exit(0)); });
}
