'use strict';
// Controle de Cortes — nuvem (Node 22+, sem dependências). Ver ../ARQUITETURA.md.
const { criarNuvem } = require('./lib/app');

const nuvem = criarNuvem();
nuvem.escutar().then((porta) => {
  console.log(`Nuvem do Controle de Cortes rodando na porta ${porta} (dados em ${nuvem.ctx.config.dataDir}).`);
});

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, () => { nuvem.fechar().then(() => process.exit(0)); });
}
