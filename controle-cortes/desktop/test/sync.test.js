'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarStore } = require('../lib/store');
const { criarSincronizador } = require('../lib/sync');
const { ErroApp } = require('../lib/api');
const { pastaTemp, cofreFalso } = require('./ajuda');

const base = { cliente: 'Loja', referencia: 'R1', total_pecas: 10, valor_peca_centavos: 100, data_entrada: '2026-11-01' };

/** Nuvem em memória, mínima, só para testar o sincronizador. */
function nuvemFalsa() {
  const n = { rev: 0, cortes: new Map(), offline: false, inativa: false, pagina: 1000, revMinimo: 0, chamadas: [] };
  n.chamar = async (metodo, rota, corpo) => {
    n.chamadas.push(`${metodo} ${rota}`);
    if (n.offline) throw new ErroApp('sem internet', 'SEM_INTERNET');
    if (n.inativa) throw new ErroApp('inativa', 'ASSINATURA_INATIVA', 402);
    if (metodo === 'POST') {
      const aplicadas = corpo.mudancas.map((c) => { n.rev++; n.cortes.set(c.id, { ...c, rev: n.rev }); return { id: c.id, rev: n.rev }; });
      return { aplicadas, rejeitadas: [], rev_atual: n.rev };
    }
    const desde = Number(new URL('http://x' + rota).searchParams.get('desde'));
    const reset = desde < n.revMinimo;
    const lista = [...n.cortes.values()].filter((c) => c.rev > (reset ? 0 : desde)).sort((a, b) => a.rev - b.rev);
    const mais = lista.length > n.pagina;
    const pagina = lista.slice(0, n.pagina);
    return { cortes: pagina, rev_atual: mais ? pagina[pagina.length - 1].rev : n.rev, reset, mais };
  };
  return n;
}

test('envia a fila, baixa novidades, trata offline e assinatura inativa', async () => {
  const store = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso });
  const p = store.criar('ana');
  const n = nuvemFalsa();
  const eventos = [];
  let chamouInativa = 0;
  const s = criarSincronizador({ chamar: n.chamar, perfil: p, aoMudar: (e) => eventos.push(e), aoAssinaturaInativa: async () => { chamouInativa++; } });

  p.criar(base, 'Ana');
  p.criar({ ...base, referencia: 'R2' }, 'Ana');
  let e = await s.agora();
  assert.equal(e.online, true);
  assert.equal(e.pendentes, 0);
  assert.ok(e.ultimaSync);
  assert.equal(p.dados.ultimo_rev, 2);
  assert.ok(eventos.some((x) => x.sincronizando === true));

  n.offline = true;
  p.criar({ ...base, referencia: 'R3' }, 'Ana');
  e = await s.agora();
  assert.equal(e.online, false);
  assert.equal(e.erro, 'SEM_INTERNET');
  assert.equal(e.pendentes, 1);

  n.offline = false;
  n.inativa = true;
  e = await s.agora();
  assert.equal(e.erro, 'ASSINATURA_INATIVA');
  assert.equal(chamouInativa, 1);
  assert.equal(e.pendentes, 1);

  n.inativa = false;
  e = await s.agora();
  assert.equal(e.pendentes, 0);
  assert.equal(n.cortes.size, 3);
});

test('paginação e reset vindos da nuvem', async () => {
  const n = nuvemFalsa();
  n.pagina = 2;
  for (let i = 0; i < 5; i++) {
    n.rev++;
    const id = require('node:crypto').randomUUID();
    n.cortes.set(id, { ...base, id, referencia: 'N' + i, entrada_por: 'X', saida_por: '', data_saida: null, observacao: '', criado_em: new Date().toISOString(), alterado_em: new Date().toISOString(), excluido: 0, rev: n.rev });
  }
  const p = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso }).criar('bia');
  const s = criarSincronizador({ chamar: n.chamar, perfil: p });
  await s.agora();
  assert.equal(p.pesquisar({}).length, 5);
  assert.equal(p.dados.ultimo_rev, 5);
  // cópia local com lixo + nuvem pede reset
  p.dados.cortes['00000000-0000-4000-8000-000000000000'] = { ...base, id: '00000000-0000-4000-8000-000000000000', criado_em: 'x', alterado_em: 'x', excluido: 0 };
  n.revMinimo = 10; n.pagina = 1000;
  p.dados.ultimo_rev = 3;
  await s.agora();
  assert.equal(p.pesquisar({}).length, 5);
});

test('várias chamadas simultâneas não sobrepõem rodadas', async () => {
  const n = nuvemFalsa();
  const p = criarStore({ pastaBase: pastaTemp(), cofre: cofreFalso }).criar('caio');
  const s = criarSincronizador({ chamar: n.chamar, perfil: p });
  p.criar(base, 'Caio');
  await Promise.all([s.agora(), s.agora(), s.agora()]);
  assert.equal(n.cortes.size, 1);
  assert.ok(n.chamadas.filter((c) => c.startsWith('POST')).length === 1);
});
