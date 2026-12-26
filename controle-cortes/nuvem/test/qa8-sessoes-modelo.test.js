'use strict';
// QA rodada 7: "verificação de modelo" das regras de sessão. Percorre TODAS as sequências curtas de eventos
// (login entregue / login com resposta perdida / uso / renovação com resposta perdida) e confere:
//  (a) o computador honesto (respostas perdidas na rede) nunca é desconectado sem motivo;
//  (b) pasta do app copiada para outro PC (mesmo device_id): original e cópia nunca ficam online juntos.
// Chama auth.js direto (sem HTTP) e troca o scrypt por uma conferência instantânea: o assunto aqui é a sessão.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { subirNuvem } = require('./ajuda');
const cripto = require('../lib/cripto');
const auth = require('../lib/auth');
const seguranca = require('../lib/seguranca');
const { transacao } = require('../lib/db');

async function preparar(t) {
  const originais = { conferir: cripto.conferirSenhaAsync, hash: cripto.hashSenhaAsync };
  cripto.conferirSenhaAsync = async (senha, hash) => hash === 'falso$' + senha;
  cripto.hashSenhaAsync = async (senha) => 'falso$' + senha;
  const n = await subirNuvem();
  t.after(async () => { cripto.conferirSenhaAsync = originais.conferir; cripto.hashSenhaAsync = originais.hash; await n.fechar(); });
  const ctx = n.nuvem.ctx;
  let passo = 0;
  const avancar = () => { passo++; n.relogio.deslocamentoMs = passo * 31_000; }; // passa da janela de graça (30 s)

  async function novoCenario() {
    const deviceId = crypto.randomUUID();
    // QA 17: cadastro com código no e-mail; o computador do cenário já aprovado (o assunto aqui é a sessão).
    const usuario = 'u' + crypto.randomBytes(6).toString('hex');
    const email = usuario + '@empresa.teste';
    const outro = crypto.randomUUID();
    const reg = await seguranca.registrar(ctx, { nome: 'Empresa', usuario, senha: 'segredo123', email, device_id: outro, device_nome: 'Outro' });
    const r = seguranca.confirmarCadastro(ctx, { cadastro_id: reg.cadastro_id, codigo: n.ultimoCodigo(email), device_id: outro });
    ctx.db.prepare("UPDATE contas SET status = 'ativa', pago_ate = '2999-12-31' WHERE id = ?").run(r.conta.id);
    transacao(ctx.db, () => auth.aprovarAparelho(ctx, ctx.db.prepare('SELECT * FROM contas WHERE id = ?').get(r.conta.id), { deviceId, deviceNome: 'PC' }));
    const pc = { deviceId, sessao: null, caiu: false };
    const entrar = () => auth.entrar(ctx, { usuario: r.conta.usuario, senha: 'segredo123', device_id: deviceId, device_nome: 'PC' });
    /** Uso pelo programa: chamada autenticada; access recusado → renova; renovação recusada → desconectado. */
    async function usar(p) {
      avancar();
      if (!p.sessao) return false;
      const req = { headers: { authorization: 'Bearer ' + p.sessao.access_token } };
      if (auth.tentarAutenticar(ctx, req)) return true;
      try {
        p.sessao = auth.renovar(ctx, { refresh_token: p.sessao.refresh_token, device_id: p.deviceId });
        return !!auth.tentarAutenticar(ctx, { headers: { authorization: 'Bearer ' + p.sessao.access_token } });
      } catch (e) {
        assert.equal(e.status, 401, String(e));
        p.sessao = null; p.caiu = true;
        return false;
      }
    }
    const eventos = {
      login: async (p) => { avancar(); p.sessao = await entrar(); },
      loginPerdido: async () => { avancar(); await entrar(); }, // a nuvem abriu a sessão, a resposta não chegou
      usar,
      renovarPerdido: async (p) => { // a renovação chegou à nuvem, a resposta não voltou (fica com o token antigo)
        avancar();
        if (!p.sessao) return;
        try { auth.renovar(ctx, { refresh_token: p.sessao.refresh_token, device_id: p.deviceId }); } catch { /* resposta perdida */ }
      },
    };
    return { pc, entrar, usar, eventos };
  }
  return { novoCenario };
}

function* sequencias(alfabeto, tamanho) {
  if (tamanho === 0) { yield []; return; }
  for (const resto of sequencias(alfabeto, tamanho - 1)) for (const e of alfabeto) yield [...resto, e];
}

test('modelo (b): original e cópia com o mesmo device_id nunca ficam online juntos', async (t) => {
  const { novoCenario } = await preparar(t);
  const alfabeto = ['login', 'loginPerdido', 'usar', 'renovarPerdido'].flatMap((e) => [[e, 'O'], [e, 'C']]);
  let n = 0;
  for (const seq of sequencias(alfabeto, 3)) {
    const cen = await novoCenario();
    const O = cen.pc;
    const C = { deviceId: O.deviceId, sessao: null };
    O.sessao = await cen.entrar();
    assert.ok(await cen.usar(O));
    for (const [ev, quem] of seq) await cen.eventos[ev](quem === 'O' ? O : C);
    // Os dois continuam tentando usar a conta (sem digitar a senha de novo).
    for (let i = 0; i < 2; i++) { await cen.usar(O); await cen.usar(C); }
    const okO = await cen.usar(O), okC = await cen.usar(C);
    assert.ok(!(okO && okC), `os dois online juntos depois de ${JSON.stringify(seq)}`);
    n++;
  }
  assert.equal(n, 512);
});

test('modelo (a): computador honesto com respostas perdidas nunca é desconectado', async (t) => {
  const { novoCenario } = await preparar(t);
  // Login entregue é usado na hora (o programa abre a conta e sincroniza); login com resposta perdida = o
  // programa abre sem internet com a sessão que já tinha.
  const alfabeto = ['loginEUsar', 'loginPerdido', 'usar', 'renovarPerdido'];
  let n = 0;
  for (const seq of sequencias(alfabeto, 4)) {
    const cen = await novoCenario();
    const P = cen.pc;
    P.sessao = await cen.entrar();
    assert.ok(await cen.usar(P));
    for (const ev of seq) {
      if (ev === 'loginEUsar') { await cen.eventos.login(P); await cen.usar(P); } else await cen.eventos[ev](P);
    }
    assert.ok(await cen.usar(P), `desconectado sem motivo depois de ${JSON.stringify(seq)}`);
    assert.equal(P.caiu, false, `desconectado sem motivo depois de ${JSON.stringify(seq)}`);
    n++;
  }
  assert.equal(n, 256);
});
