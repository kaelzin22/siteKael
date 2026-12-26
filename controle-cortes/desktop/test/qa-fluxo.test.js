'use strict';
// Testes que vieram do QA do fluxo completo no app real (scripts em test/e2e/qa-fluxo-*.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { criarNucleo } = require('../lib/nucleo');
const { criarApi } = require('../lib/api');
const { pastaTemp, cofreFalso, subirNuvemProcesso } = require('./ajuda');
const { criarNucleoTeste, criarApiTeste } = require('./ajuda'); // QA 17: etapas de e-mail automáticas

// Bug: na tela de pagamento aparecia o texto "null" (em produção, sempre: modo_teste=false), porque
// Element.append(null) escreve "null". O h() do UI ignora null, o append nativo não.
test('renderer: nenhum Element.append nativo recebe "cond ? x : null" (escreveria "null" na tela)', () => {
  const pasta = path.join(__dirname, '..', 'renderer', 'js');
  const arquivos = [...fs.readdirSync(pasta).filter((f) => f.endsWith('.js')).map((f) => path.join(pasta, f)),
    ...fs.readdirSync(path.join(pasta, 'telas')).map((f) => path.join(pasta, 'telas', f))];
  const achados = [];
  for (const arq of arquivos) {
    const s = fs.readFileSync(arq, 'utf8');
    const re = /\.append\(/g;
    let m;
    while ((m = re.exec(s))) {
      // argumentos do append no nível de cima (ignora o que está dentro de h(...), [...] etc.)
      let i = m.index + m[0].length, prof = 1, topo = '';
      for (; i < s.length && prof > 0; i++) {
        const c = s[i];
        if ('([{'.includes(c)) prof++;
        else if (')]}'.includes(c)) prof--;
        if (prof === 1) topo += c;
      }
      if (/:\s*null\b|\?\s*null\b|&&/.test(topo)) achados.push(`${path.relative(pasta, arq)}:${s.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.deepEqual(achados, [], 'use "" ou h()/anexar, que ignoram null');
});

// Bug: pagou em outro computador (ou o admin deu +1 mês / renomeou a conta) com o app aberto → a faixa
// "vence hoje" e o nome da conta ficavam velhos até sair e entrar. O evento `sync` agora leva `conta`.
test('evento sync traz a conta atualizada (pago_ate/nome mudados em outro lugar)', async (t) => {
  const nuvem = await subirNuvemProcesso();
  t.after(() => nuvem.parar());
  const eventos = [];
  const nucleo = criarNucleoTeste({
    pastaDados: pastaTemp(), pastaDocumentos: pastaTemp(), cofre: cofreFalso,
    api: criarApiTeste({ baseUrl: nuvem.base }), chavePublicaPem: nuvem.chavePublicaPem,
    deviceId: crypto.randomUUID(), intervaloSyncMs: 3600_000, esperaBackupMs: 60_000,
    emitir: (ev, d) => { if (ev === 'sync') eventos.push(d); },
  });
  t.after(() => nucleo.encerrar());
  const chamar = async (metodo, rota, corpo, token) => {
    const r = await fetch(nuvem.base + rota, { method: metodo, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
    return r.json();
  };
  await nucleo.registrar({ nome: 'Lavanderia QA', usuario: 'lavqa', senha: 'senha123' });
  await nucleo.pagamento.simular();
  const est = await nucleo.estadoLogin();
  assert.equal(est.precisaPagar, false);
  const pagoAntes = est.conta.pago_ate;

  // "outro computador": admin dá +1 mês e alguém renomeia a conta
  // QA 17: computador novo só entra com "Permitir" no e-mail (criarApiTeste clica sozinho).
  const apiT = criarApiTeste({ baseUrl: nuvem.base });
  const adm = await apiT.chamar('POST', '/v1/entrar', { corpo: { usuario: 'admin.int', senha: 'senha-admin-int', device_id: crypto.randomUUID(), device_nome: 'adm' } });
  const lista = await chamar('GET', '/v1/admin/clientes', null, adm.access_token);
  const cli = lista.find((c) => c.usuario === 'lavqa');
  const r = await chamar('PUT', '/v1/admin/clientes/' + cli.conta_id, { acao: 'mais_um_mes', senha: 'senha-admin-int' }, adm.access_token);
  assert.notEqual(r.pago_ate, pagoAntes);
  const outro = await apiT.chamar('POST', '/v1/entrar', { corpo: { usuario: 'lavqa', senha: 'senha123', device_id: crypto.randomUUID(), device_nome: 'pc2' } });
  await chamar('PUT', '/v1/conta', { nome: 'Lavanderia Renomeada' }, outro.access_token);

  eventos.length = 0;
  await nucleo.sync.agora();
  const ultimo = eventos[eventos.length - 1];
  assert.ok(ultimo && ultimo.conta, 'evento sync com conta');
  assert.equal(ultimo.conta.pago_ate, r.pago_ate);
  assert.equal(ultimo.conta.nome, 'Lavanderia Renomeada');
  assert.equal(typeof ultimo.conta.dias_restantes, 'number');
  assert.ok(ultimo.conta.dias_restantes >= 28);
});
