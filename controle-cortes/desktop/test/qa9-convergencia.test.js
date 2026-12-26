'use strict';
// QA rodada 8: a mesma convergência dos 3 computadores (qa6), agora também com falhas de gravação do dados.json
// (disco cheio / arquivo preso: a alteração dá erro e é desfeita) e respostas do envio perdidas no caminho (a
// nuvem gravou, o computador não ficou sabendo; o lote seguinte vai menor). No fim, com tudo normal de novo, os
// três e a nuvem têm os mesmos cortes, nada na fila, nenhum excluído voltou e a memória é igual ao arquivo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { criarStore } = require('../lib/store');
const { criarSincronizador } = require('../lib/sync');
const { montarConteudo, lerArquivoBackup } = require('../lib/backup');
const { subirNuvem } = require('../../nuvem/test/ajuda');
const { pastaTemp, cofreFalso } = require('./ajuda');

async function rodada(semente) {
  let seed = semente;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const n = await subirNuvem();
  const pastaBackups = pastaTemp('cc-fz9-bk-');
  try {
    const s = await n.registrar();
    await n.liberar(s.conta.id);
    const db = n.nuvem.ctx.db;
    const base = Date.now() - 3 * 3600_000;
    const comps = ['a', 'b', 'c'].map((nome, i) => {
      const relogio = { ms: base + i * 7000 };
      const conta = criarStore({ pastaBase: pastaTemp('cc-fz9-'), cofre: cofreFalso, relogio: () => new Date(relogio.ms) }).criar('fz' + nome);
      const X = { nome, conta, relogio, offline: false, emVoo: null, discoRuim: false };
      const salvar = conta.salvar.bind(conta);
      conta.salvar = () => {
        if (X.discoRuim && rnd() < 0.5) { const e = new Error('ENOSPC'); e.code = 'ENOSPC'; e.codigo = 'ERRO'; throw e; }
        return salvar();
      };
      const chamar = async (metodo, rota, corpo) => {
        if (X.offline) { const e = new Error('off'); e.codigo = 'SEM_INTERNET'; throw e; }
        const r = await n.chamar(metodo, rota, { token: s.access_token, corpo });
        if (r.status !== 200) { const e = new Error(JSON.stringify(r.dados)); e.codigo = r.dados.codigo; throw e; }
        // Resposta perdida (internet caiu depois de a nuvem gravar).
        if (metodo === 'POST' && !X.semPerdas && rnd() < 0.15) { const e = new Error('off'); e.codigo = 'SEM_INTERNET'; throw e; }
        if (X.emVoo && rnd() < 0.5) { const g = X.emVoo; X.emVoo = null; g(); }
        return r.dados;
      };
      X.sync = criarSincronizador({ chamar, conta, intervaloMs: 3600_000 });
      return X;
    });
    const backups = []; // arquivos "Baixar backup" tirados ao longo do teste
    let fotoNuvem = null; // cópia do banco da nuvem (para "restaurar")
    const excluidosConfirmados = new Set();
    const op = (X) => {
      X.relogio.ms += Math.floor(rnd() * 120_000) - 20_000;
      const vivos = X.conta.pesquisar({ limite: 5000 });
      const r = rnd();
      try {
        if (!vivos.length || r < 0.1) X.conta.criar({ cliente: 'C' + Math.floor(rnd() * 3), referencia: 'R' + Math.floor(rnd() * 100), total_pecas: 1 + Math.floor(rnd() * 50), valor_peca_centavos: 100, data_entrada: '2026-11-' + String(1 + Math.floor(rnd() * 20)).padStart(2, '0') }, X.nome);
        else {
          const c = pick(vivos);
          if (r < 0.4) X.conta.editar(c.id, pick([{ cliente: 'C' + Math.floor(rnd() * 5) }, { observacao: 'o' + Math.floor(rnd() * 99) }, { total_pecas: 1 + Math.floor(rnd() * 50) }, { referencia: 'X' + Math.floor(rnd() * 9) }, { data_entrada: '2026-11-' + String(1 + Math.floor(rnd() * 28)).padStart(2, '0') }]), X.nome);
          else if (r < 0.6) c.data_saida ? X.conta.desfazerBaixa(c.id, X.nome) : X.conta.darBaixa(c.id, '2026-12-' + String(1 + Math.floor(rnd() * 9)).padStart(2, '0'), X.nome);
          else if (r < 0.7) X.conta.excluir(c.id);
        }
      } catch (e) { if (!e.codigo) throw e; }
    };
    const todosSincronizam = async () => {
      for (const X of comps) { X.offline = false; X.emVoo = null; X.discoRuim = false; }
      for (let i = 0; i < 3; i++) for (const X of comps) await X.sync.agora();
    };
    for (let passo = 0; passo < 300; passo++) {
      const X = pick(comps);
      const r = rnd();
      if (r < 0.45) op(X);
      else if (r < 0.50) X.offline = !X.offline;
      else if (r < 0.55) X.discoRuim = !X.discoRuim;
      else if (r < 0.62) { X.emVoo = () => op(X); await X.sync.agora(); }
      else if (r < 0.65) {
        // "Baixar backup" deste computador agora.
        const arq = path.join(pastaBackups, `b${passo}.json`);
        fs.writeFileSync(arq, montarConteudo(X.conta.usuario, X.conta.todosVivos()));
        backups.push(arq);
      } else if (r < 0.68 && backups.length) {
        try { X.conta.importar(lerArquivoBackup(pick(backups)).cortes); } catch (e) { if (e.code !== 'ENOSPC') throw e; }
      } else if (r < 0.70) {
        fotoNuvem = {
          cortes: db.prepare('SELECT * FROM cortes WHERE conta_id = ?').all(s.conta.id),
          conta: db.prepare('SELECT rev_atual, rev_minimo FROM contas WHERE id = ?').get(s.conta.id),
        };
      } else if (r < 0.72 && fotoNuvem) {
        // Nuvem restaurada de um backup dela. Antes, todos sincronizam (o que já estava na nuvem); depois,
        // cada um sincroniza uma vez (recebe o reset) — limite conhecido do desenho: ver relatório.
        await todosSincronizam();
        db.prepare('DELETE FROM cortes WHERE conta_id = ?').run(s.conta.id);
        const ins = db.prepare(`INSERT INTO cortes (conta_id, id, cliente, referencia, total_pecas, valor_peca_centavos, data_entrada,
          data_saida, observacao, entrada_por, saida_por, alterado_por, criado_em, alterado_em, excluido, rev)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const c of fotoNuvem.cortes) ins.run(c.conta_id, c.id, c.cliente, c.referencia, c.total_pecas, c.valor_peca_centavos, c.data_entrada, c.data_saida, c.observacao, c.entrada_por, c.saida_por, c.alterado_por, c.criado_em, c.alterado_em, c.excluido, c.rev);
        db.prepare('UPDATE contas SET rev_atual = ?, rev_minimo = ? WHERE id = ?').run(fotoNuvem.conta.rev_atual, fotoNuvem.conta.rev_minimo, s.conta.id);
        for (const Y of comps) await Y.sync.agora();
      } else await X.sync.agora();
      for (const row of db.prepare('SELECT id FROM cortes WHERE conta_id = ? AND excluido = 1').all(s.conta.id)) excluidosConfirmados.add(row.id);
    }
    // Fim: rede boa de verdade (sem respostas perdidas). Com 15% de perda, 3 perdas seguidas do mesmo computador
    // deixavam a fila com algo no fim de algumas sementes (ex.: 1086, 1140, 1215) — limite do teste, não do app.
    for (const X of comps) X.semPerdas = true;
    await todosSincronizam();
    const nuvem = (await n.chamar('GET', '/v1/sync?desde=0', { token: s.access_token })).dados.cortes.filter((c) => !c.excluido);
    const norm = (l) => l.map(({ id, cliente, referencia, total_pecas, data_entrada, data_saida, saida_por, observacao }) => ({ id, cliente, referencia, total_pecas, data_entrada, data_saida, saida_por, observacao })).sort((a, b) => a.id.localeCompare(b.id));
    for (const c of nuvem) assert.ok(!excluidosConfirmados.has(c.id), 'corte excluído voltou: ' + c.id);
    for (const X of comps) {
      assert.equal(X.conta.dados.outbox.length, 0, X.nome + ' outbox');
      assert.deepEqual(norm(X.conta.pesquisar({ limite: 5000 })), norm(nuvem), 'diverge ' + X.nome);
      assert.deepEqual(JSON.parse(fs.readFileSync(X.conta.arquivo, 'utf8')).cortes, JSON.parse(JSON.stringify(X.conta.dados.cortes)), 'arquivo ' + X.nome);
    }
  } finally { await n.fechar(); fs.rmSync(pastaBackups, { recursive: true, force: true }); }
}

const SEMENTES = process.env.QA9_SEMENTES ? process.env.QA9_SEMENTES.split(',').map(Number) : [3, 7, 11, 19, 42, 99, 610, 987];
for (const semente of SEMENTES) {
  test('convergência com disco falhando e respostas perdidas (semente ' + semente + ')', () => rodada(semente));
}
