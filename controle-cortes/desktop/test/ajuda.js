'use strict';
// Ajuda dos testes do desktop: pastas temporárias, cofre falso e nuvem real num processo separado.
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const pastaTemp = (prefixo = 'cc-desk-') => fs.mkdtempSync(path.join(os.tmpdir(), prefixo));

/** Simula o safeStorage do Electron (só para teste: "cifra" invertendo o texto). */
const cofreFalso = {
  disponivel: () => true,
  cifrar: (t) => Buffer.from([...t].reverse().join('')).toString('base64'),
  decifrar: (b) => [...Buffer.from(b, 'base64').toString()].reverse().join(''),
};

function portaLivre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

/** Sobe nuvem/server.js de verdade (processo filho) numa porta livre. */
async function subirNuvemProcesso() {
  const dataDir = pastaTemp('cc-nuvem-int-');
  const porta = await portaLivre();
  const servidor = path.join(__dirname, '..', '..', 'nuvem', 'server.js');
  const filho = spawn(process.execPath, ['--no-warnings', servidor], {
    env: { ...process.env, PORT: String(porta), DATA_DIR: dataDir, ADMIN_USUARIO: 'admin.int', ADMIN_SENHA: 'senha-admin-int', ASAAS_API_KEY: '', ASAAS_WEBHOOK_TOKEN: 'tok' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let saida = '';
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('nuvem não subiu: ' + saida)), 10_000);
    filho.stdout.on('data', (d) => { saida += d; if (saida.includes('rodando')) { clearTimeout(t); resolve(); } });
    filho.stderr.on('data', (d) => { saida += d; });
    filho.on('exit', (c) => { clearTimeout(t); reject(new Error('nuvem saiu com ' + c + ': ' + saida)); });
  });
  const base = `http://127.0.0.1:${porta}`;
  return {
    base, porta, dataDir,
    chavePublicaPem: fs.readFileSync(path.join(dataDir, 'licenca-publica.pem'), 'utf8'),
    async parar() {
      filho.removeAllListeners('exit');
      await new Promise((r) => { filho.once('exit', r); filho.kill('SIGTERM'); });
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** fetch que pode "perder a internet". */
function redeControlavel() {
  const rede = { offline: false };
  rede.fetch = (...args) => (rede.offline ? Promise.reject(new TypeError('fetch failed')) : globalThis.fetch(...args));
  return rede;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { pastaTemp, cofreFalso, subirNuvemProcesso, redeControlavel, esperar };
