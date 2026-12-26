'use strict';
// Nuvem de verdade para os testes de ponta a ponta (QA 19): a mesma lib/app.js do servidor, mas com e-mails em
// arquivo (GET /v1/dev/emails) e só os limites novos da QA 17 folgados (os testes abrem dezenas de computadores e
// pedem muitos códigos por hora); os limites de antes (login, cadastro) continuam os de produção. Variáveis: DATA_DIR, PORT, ADMIN_EMAIL (opcional), NUVEM_LIMITES=reais (limites de produção).
// Nada secreto aqui: sem SMTP, sem Asaas (cobrança fica no modo de teste da nuvem).
const path = require('node:path');
const { criarNuvem } = require(path.join(__dirname, '..', '..', '..', 'nuvem', 'lib', 'app'));
const { NUVEM_TESTE } = require(path.join(__dirname, '..', 'ajuda'));

const sobrescrever = process.env.NUVEM_LIMITES === 'reais'
  ? { emailModo: 'arquivo', urlPublica: '', adminEmail: process.env.ADMIN_EMAIL || NUVEM_TESTE.adminEmail }
  : { ...NUVEM_TESTE, adminEmail: process.env.ADMIN_EMAIL || NUVEM_TESTE.adminEmail };
const nuvem = criarNuvem(sobrescrever);
nuvem.escutar().then((porta) => {
  console.log(`Nuvem de teste rodando na porta ${porta} (dados em ${nuvem.ctx.config.dataDir}).`);
});
for (const sinal of ['SIGINT', 'SIGTERM']) process.on(sinal, () => { nuvem.fechar().then(() => process.exit(0)); });
