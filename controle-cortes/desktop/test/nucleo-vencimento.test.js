'use strict';
// Vencimento na hora (timer até valido_ate, com o app aberto) e liberação na hora (consulta do
// pagamento a cada 5 s). Relógio e temporizador falsos; "nuvem" falsa que assina licenças de verdade.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { criarNucleo, MAX_TIMER_MS } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { emitirLicenca } = require('../../nuvem/lib/licenca');
const { pastaTemp, cofreFalso, relogioFalso, descarregar } = require('./ajuda');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' });
const DIA = 86400_000;

/** Nuvem falsa mínima. `estado.validoAte` (ms) = até quando a conta está paga; null = pendente. */
function nuvemFalsa(rel, deviceId) {
  const estado = { validoAte: null, offline: false, chamadas: [] };
  const contaId = crypto.randomUUID();
  const perfil = { id: crypto.randomUUID(), nome: 'Moacir' };
  const ativa = () => estado.validoAte != null && rel.agora < estado.validoAte;
  const licenca = () => emitirLicenca({
    conta_id: contaId, perfil_id: null, device_id: deviceId, status: ativa() ? 'ativa' : 'atrasada',
    valido_ate: new Date(ativa() ? estado.validoAte : rel.agora).toISOString(), emitido_em: new Date(rel.agora).toISOString(),
  }, privateKey);
  const conta = () => ({ id: contaId, nome: 'Lavanderia', usuario: 'lavanderia', status: ativa() ? 'ativa' : 'atrasada', pago_ate: null, super_admin: false });
  estado.fetch = async (url, op) => {
    const rota = new URL(url).pathname + new URL(url).search;
    estado.chamadas.push({ rota: `${op.method} ${rota}`, em: rel.agora });
    if (estado.offline) throw new TypeError('fetch failed');
    let status = 200;
    let corpo;
    if (rota === '/v1/entrar' || rota === '/v1/renovar') {
      corpo = { access_token: 'tk', refresh_token: 'a'.repeat(64), conta: conta(), perfis: [perfil], licenca: licenca() };
    } else if (rota === '/v1/eu') {
      corpo = { conta: conta(), perfis: [perfil], licenca: licenca() };
    } else if (rota === '/v1/pagamento') {
      corpo = { status: conta().status, licenca_ativa: ativa(), historico: [] };
    } else if (rota.startsWith('/v1/sync')) {
      if (!ativa()) { status = 402; corpo = { erro: 'inativa', codigo: 'ASSINATURA_INATIVA' }; }
      else corpo = op.method === 'POST' ? { aplicadas: JSON.parse(op.body).mudancas.map((c, i) => ({ id: c.id, rev: i + 1 })), rejeitadas: [], rev_atual: 1 } : { cortes: [], rev_atual: 1, reset: false, mais: false };
    } else { status = 404; corpo = { erro: 'não', codigo: 'NAO_ENCONTRADO' }; }
    return new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });
  };
  estado.perfil = perfil;
  estado.pagamentos = () => estado.chamadas.filter((c) => c.rota === 'GET /v1/pagamento');
  return estado;
}

function montar() {
  const rel = relogioFalso(Date.parse('2026-12-22T15:00:00Z'));
  const deviceId = crypto.randomUUID();
  const nuvem = nuvemFalsa(rel, deviceId);
  const eventos = [];
  const nucleo = criarNucleo({
    pastaDados: pastaTemp(), pastaDocumentos: pastaTemp(), cofre: cofreFalso,
    api: criarApi({ baseUrl: 'http://nuvem.falsa', fetch: nuvem.fetch }),
    chavePublicaPem: PUB, deviceId, relogio: rel.relogio, temporizador: rel.temporizador,
    intervaloSyncMs: 3600_000, esperaBackupMs: 60_000,
    emitir: (ev, d) => { if (ev === 'sync') eventos.push({ precisaPagar: d.precisaPagar, licencaValida: d.licencaValida, em: rel.agora }); },
  });
  const ultimo = () => eventos[eventos.length - 1];
  return { rel, nuvem, nucleo, eventos, ultimo };
}
const corte = { cliente: 'Loja', referencia: 'R1', total_pecas: 5, data_entrada: '2026-12-01' };

test('licença vence com o app aberto: trava na hora; pagamento é detectado em até 5 s e libera', async (t) => {
  const { rel, nuvem, nucleo, eventos, ultimo } = montar();
  t.after(() => nucleo.encerrar());
  // conta paga até daqui a 1 hora
  const vence = rel.agora + 3600_000;
  nuvem.validoAte = vence;
  let est = await nucleo.entrar({ usuario: 'lavanderia', senha: 'segredo123' });
  assert.equal(est.precisaPagar, false);
  await nucleo.perfis.escolher(nuvem.perfil.id);
  await nucleo.cortes.criar(corte);
  await descarregar();

  // 1 s antes de vencer: tudo normal, nada de consulta de pagamento
  await rel.avancar(vence - rel.agora - 1000);
  assert.ok(!eventos.some((e) => e.precisaPagar), 'ainda não venceu');
  await nucleo.cortes.pesquisar({});
  assert.equal(nuvem.pagamentos().length, 0);

  // no instante do vencimento o timer dispara: evento sync com precisaPagar: true
  await rel.avancar(1000);
  assert.equal(ultimo().precisaPagar, true);
  assert.equal(ultimo().em, vence);
  await assert.rejects(nucleo.cortes.criar(corte), { codigo: 'ASSINATURA_INATIVA' });
  await assert.rejects(nucleo.cortes.pesquisar({}), { codigo: 'ASSINATURA_INATIVA' });
  await assert.rejects(nucleo.estoque.resumo(), { codigo: 'ASSINATURA_INATIVA' });
  await assert.rejects(nucleo.perfis.escolher(nuvem.perfil.id), { codigo: 'ASSINATURA_INATIVA' });
  est = await nucleo.estadoLogin();
  assert.equal(est.precisaPagar, true);

  // consulta o pagamento a cada 5 s enquanto não paga
  const antes = nuvem.pagamentos().length;
  await rel.avancar(5000);
  await rel.avancar(5000);
  await rel.avancar(5000);
  const consultas = nuvem.pagamentos().slice(antes);
  assert.equal(consultas.length, 3);
  assert.deepEqual(consultas.slice(1).map((c, i) => c.em - consultas[i].em), [5000, 5000]);

  // pagou (webhook na nuvem): em até 5 s o app libera sozinho, sem nenhuma ação
  nuvem.validoAte = rel.agora + 30 * DIA;
  const pagouEm = rel.agora;
  await rel.avancar(5000);
  assert.equal(ultimo().precisaPagar, false);
  assert.ok(ultimo().em - pagouEm <= 5000);
  assert.equal((await nucleo.sync.estado()).precisaPagar, false);
  await nucleo.cortes.criar(corte);
  const n = nuvem.pagamentos().length;
  await rel.avancar(20_000);
  assert.equal(nuvem.pagamentos().length, n, 'parou de consultar depois de liberar');

  // licença de 30 dias passa do limite do setTimeout (2^31-1 ms): o timer é re-agendado em etapas
  assert.ok(rel.esperas.every((ms) => ms <= MAX_TIMER_MS), 'nenhuma espera acima de 2^31-1 ms');
  const qtd = eventos.length;
  await rel.avancar(25 * DIA);
  assert.equal(eventos.length, qtd, 'com 25 dias ainda não venceu');
  await rel.avancar(5 * DIA);
  assert.equal(ultimo().precisaPagar, true, 'venceu exatamente no fim dos 30 dias');
});

test('abrir a conta já vencida: precisa pagar logo; sem internet continua tentando; pagou → libera na hora', async (t) => {
  const { rel, nuvem, nucleo, ultimo } = montar();
  t.after(() => nucleo.encerrar());
  nuvem.validoAte = null; // pendente / vencida
  const est = await nucleo.entrar({ usuario: 'lavanderia', senha: 'segredo123' });
  assert.equal(est.precisaPagar, true);
  await assert.rejects(nucleo.cortes.criar(corte), { codigo: 'ASSINATURA_INATIVA' });

  // internet cai: a consulta falha mas continua agendada a cada 5 s
  nuvem.offline = true;
  await rel.avancar(15_000);
  nuvem.offline = false;
  const antes = nuvem.pagamentos().length;
  await rel.avancar(5000);
  assert.equal(nuvem.pagamentos().length, antes + 1);

  // pagou: ao consultar a situação (cc.estadoLogin, ou cc.pagamento.simular no modo teste) libera na mesma hora,
  // sem esperar a próxima consulta de 5 s
  nuvem.validoAte = rel.agora + 30 * DIA;
  const est2 = await nucleo.estadoLogin();
  assert.equal(est2.precisaPagar, false);
  assert.equal(ultimo().precisaPagar, false);
  await nucleo.perfis.escolher(nuvem.perfil.id);
  await nucleo.cortes.criar(corte);
});
