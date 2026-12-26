'use strict';
// QA rodada 2: sessões (refresh token) — reuso tolerado não pode esconder um ladrão que alterna com o dono.
const test = require('node:test');
const assert = require('node:assert/strict');
const { subirNuvem } = require('./ajuda');

test('refresh roubado usado alternando com o dono é detectado (família revogada)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const device = n.novoDevice();
  const s = await n.registrar({ device_id: device });
  const renovar = (token) => n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: token, device_id: device } });

  // O dono renova normalmente: T0 → T1 (o ladrão copiou T0 antes).
  let r = await renovar(s.refresh_token);
  assert.equal(r.status, 200);
  const t1 = r.dados.refresh_token;
  // Minutos depois o ladrão usa T0 (o sucessor T1 ainda não foi usado: indistinguível de resposta perdida).
  n.relogio.deslocamentoMs = 2 * 60_000;
  r = await renovar(s.refresh_token);
  assert.equal(r.status, 200);
  // O dono usa T1, que NUNCA foi apresentado antes e foi substituído pela renovação do ladrão: é roubo.
  n.relogio.deslocamentoMs = 4 * 60_000;
  r = await renovar(t1);
  assert.equal(r.status, 401);
  assert.equal(r.dados.codigo, 'SESSAO_REVOGADA');
  n.relogio.deslocamentoMs = 0;
});

test('resposta perdida várias vezes seguidas continua aceita (mesmo token reapresentado)', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const device = n.novoDevice();
  const s = await n.registrar({ device_id: device });
  const renovar = (token) => n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: token, device_id: device } });
  for (let i = 1; i <= 3; i++) {
    n.relogio.deslocamentoMs = i * 60_000;
    const r = await renovar(s.refresh_token); // a resposta "se perde" toda vez
    assert.equal(r.status, 200, JSON.stringify(r.dados));
  }
  n.relogio.deslocamentoMs = 4 * 60_000;
  const r = await renovar(s.refresh_token);
  assert.equal(r.status, 200);
  const r2 = await renovar(r.dados.refresh_token);
  assert.equal(r2.status, 200);
  n.relogio.deslocamentoMs = 0;
});

test('banco antigo (sessoes sem a coluna pai) é migrado ao abrir', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { abrirBanco } = require('../lib/db');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-mig-'));
  try {
    let db = abrirBanco(dir);
    db.exec('ALTER TABLE sessoes DROP COLUMN pai');
    db.close();
    db = abrirBanco(dir);
    const cols = db.prepare("SELECT name FROM pragma_table_info('sessoes')").all().map((c) => c.name);
    assert.ok(cols.includes('pai'));
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('mesmo refresh apresentado duas vezes juntas: o token da 1ª resposta continua valendo depois', async (t) => {
  const n = await subirNuvem();
  t.after(() => n.fechar());
  const device = n.novoDevice();
  const s = await n.registrar({ device_id: device });
  const renovar = (token) => n.chamar('POST', '/v1/renovar', { corpo: { refresh_token: token, device_id: device } });
  const [a, b] = await Promise.all([renovar(s.refresh_token), renovar(s.refresh_token)]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  // O computador ficou com o token de UMA das respostas (qualquer uma) e renova minutos depois.
  n.relogio.deslocamentoMs = 15 * 60_000;
  const r = await renovar(a.dados.refresh_token);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  // ...e o outro irmão, apresentado depois de o primeiro seguir em frente, é roubo.
  n.relogio.deslocamentoMs = 20 * 60_000;
  const r2 = await renovar(b.dados.refresh_token);
  assert.equal(r2.dados.codigo, 'SESSAO_REVOGADA');
  n.relogio.deslocamentoMs = 0;
});
