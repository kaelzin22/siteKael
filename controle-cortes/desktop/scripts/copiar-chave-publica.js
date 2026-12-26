'use strict';
// Copia a chave PÚBLICA da licença da nuvem para desktop/lib/licenca-publica.pem (embutida no app).
// Uso, para o instalador de verdade (QA 24):
//   npm run copiar-chave https://<endereço da nuvem>    ← baixa da nuvem de produção (GET /v1/licenca/chave-publica)
// Outros usos:
//   npm run copiar-chave caminho/do/licenca-publica.pem  ← de um arquivo
//   npm run copiar-chave                                 ← ../nuvem/dados/licenca-publica.pem (nuvem de DESENVOLVIMENTO
//                                                           deste computador; NUNCA serve para o instalador)
// A chave pública não é segredo; a PRIVADA nunca sai da nuvem. O programa instalado não baixa a chave: usa só esta.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DESTINO = path.join(__dirname, '..', 'lib', 'licenca-publica.pem');
const PADRAO_DEV = path.join(__dirname, '..', '..', 'nuvem', 'dados', 'licenca-publica.pem');

/** PEM normalizado de uma chave pública Ed25519, ou lança Error com a explicação. */
function normalizarChave(pem) {
  let chave;
  try { chave = crypto.createPublicKey(String(pem || '')); } catch { throw new Error('Isso não é uma chave pública válida.'); }
  if (chave.asymmetricKeyType !== 'ed25519') throw new Error('A chave precisa ser Ed25519.');
  return chave.export({ type: 'spki', format: 'pem' });
}

/** Baixa a chave pública da nuvem (só https://). `fetch` injetável nos testes. */
async function baixarChave(endereco, { fetch = globalThis.fetch } = {}) {
  const { validarEnderecoNuvem } = require('./definir-nuvem');
  const base = validarEnderecoNuvem(endereco);
  let resp;
  try {
    // Sem seguir redirecionamento (QA 25): o programa instalado usa ESTE endereço, e num redirecionamento 301/302 o
    // "entrar" (POST) vira GET e ninguém consegue abrir a conta — a conferência passava. Também evita cair num http://.
    resp = await fetch(base + '/v1/licenca/chave-publica', { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    const { erroDeCertificado } = require('../lib/api');
    if (erroDeCertificado(e)) throw new Error(`O certificado https de ${base} foi recusado (endereço errado, domínio ainda sem certificado ou a data deste computador errada). Nada foi baixado.`);
    throw new Error(`Não consegui falar com ${base}. Confira o endereço, a internet e se a nuvem está no ar (o primeiro acesso pode demorar).`);
  }
  if (resp.status >= 300 && resp.status < 400) {
    const destino = String(resp.headers.get('location') || '').slice(0, 200);
    throw new Error(`${base} redireciona para ${destino || 'outro endereço'}. Use o endereço FINAL da nuvem (o mesmo do URL_PUBLICA) no npm run definir-nuvem e no npm run copiar-chave: com redirecionamento o programa instalado não consegue entrar.`);
  }
  const dados = await resp.json().catch(() => null);
  if (!resp.ok || !dados || typeof dados.chave_publica !== 'string') {
    throw new Error(`${base} não respondeu como a nuvem do BN ESTOQUE (resposta ${resp.status}). Confira o endereço (o da nuvem, ex.: https://bn-estoque.onrender.com — não o do painel da Render) e se o último deploy terminou.`);
  }
  return normalizarChave(dados.chave_publica);
}

async function principal(arg) {
  let pem;
  let origem;
  if (/^https?:\/\//i.test(String(arg || ''))) {
    pem = await baixarChave(arg);
    origem = arg;
  } else {
    origem = path.resolve(arg || PADRAO_DEV);
    pem = normalizarChave(fs.readFileSync(origem, 'utf8'));
    if (!arg) console.warn('ATENÇÃO: esta é a chave da nuvem de DESENVOLVIMENTO deste computador. Para o instalador use: npm run copiar-chave https://<endereço da nuvem>');
  }
  fs.writeFileSync(DESTINO, pem);
  console.log(`Chave pública copiada de ${origem} para ${DESTINO}`);
}

if (require.main === module) {
  principal(process.argv[2]).catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
}

module.exports = { baixarChave, normalizarChave, DESTINO };
