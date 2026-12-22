'use strict';
// Banco da nuvem (SQLite embutido do Node 22). Um arquivo: DATA_DIR/nuvem.db.

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function abrirBanco(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dataDir, 'nuvem.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    -- Conta = empresa cliente (quem paga). interna = conta própria do super admin.
    CREATE TABLE IF NOT EXISTS contas (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','ativa','atrasada','cancelada')),
      pago_ate TEXT,
      observacao TEXT NOT NULL DEFAULT '',
      interna INTEGER NOT NULL DEFAULT 0,
      asaas_cliente_id TEXT,
      asaas_cpf_cnpj TEXT,
      rev_atual INTEGER NOT NULL DEFAULT 0,
      rev_minimo INTEGER NOT NULL DEFAULT 0,
      criado_em TEXT NOT NULL,
      ultimo_acesso TEXT
    );

    CREATE TABLE IF NOT EXISTS perfis (
      id TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      nome TEXT NOT NULL,
      usuario TEXT NOT NULL UNIQUE COLLATE NOCASE,
      senha_hash TEXT NOT NULL,
      dono INTEGER NOT NULL DEFAULT 0,
      super_admin INTEGER NOT NULL DEFAULT 0,
      criado_em TEXT NOT NULL,
      ultimo_acesso TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_perfis_conta ON perfis(conta_id);

    CREATE TABLE IF NOT EXISTS aparelhos (
      id TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      nome TEXT NOT NULL,
      criado_em TEXT NOT NULL,
      ultimo_acesso TEXT,
      UNIQUE (conta_id, device_id)
    );

    -- Refresh tokens: só o hash. Cada login abre uma "família"; cada renovação cria um token novo
    -- na mesma família e marca o anterior como substituído. Reuso de substituído => revoga a família.
    CREATE TABLE IF NOT EXISTS sessoes (
      token_hash TEXT PRIMARY KEY,
      familia TEXT NOT NULL,
      perfil_id TEXT NOT NULL REFERENCES perfis(id) ON DELETE CASCADE,
      aparelho_id TEXT NOT NULL REFERENCES aparelhos(id) ON DELETE CASCADE,
      criado_em TEXT NOT NULL,
      expira_em INTEGER NOT NULL,
      substituido_em INTEGER,            -- ms Unix; NULL = token ainda é o atual da família
      revogado INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_sessoes_familia ON sessoes(familia);
    CREATE INDEX IF NOT EXISTS idx_sessoes_perfil ON sessoes(perfil_id);

    CREATE TABLE IF NOT EXISTS cortes (
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      cliente TEXT NOT NULL DEFAULT '',
      referencia TEXT NOT NULL DEFAULT '',
      total_pecas INTEGER NOT NULL DEFAULT 0,
      valor_peca_centavos INTEGER NOT NULL DEFAULT 0,
      data_entrada TEXT NOT NULL DEFAULT '',
      data_saida TEXT,
      observacao TEXT NOT NULL DEFAULT '',
      entrada_por TEXT NOT NULL DEFAULT '',
      saida_por TEXT NOT NULL DEFAULT '',
      criado_em TEXT NOT NULL,
      alterado_em TEXT NOT NULL,
      excluido INTEGER NOT NULL DEFAULT 0,
      rev INTEGER NOT NULL,
      PRIMARY KEY (conta_id, id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_cortes_rev ON cortes(conta_id, rev);
    CREATE INDEX IF NOT EXISTS idx_cortes_saida ON cortes(data_saida) WHERE data_saida IS NOT NULL;

    CREATE TABLE IF NOT EXISTS cobrancas (
      id TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      forma TEXT NOT NULL,
      valor_centavos INTEGER NOT NULL,
      vencimento TEXT NOT NULL,
      dados TEXT NOT NULL,
      modo_teste INTEGER NOT NULL DEFAULT 0,
      pago INTEGER NOT NULL DEFAULT 0,
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cobrancas_conta ON cobrancas(conta_id, criado_em);

    -- Idempotência do webhook: eventos já vistos e pagamentos já creditados.
    CREATE TABLE IF NOT EXISTS eventos_asaas (
      id TEXT PRIMARY KEY,
      recebido_em TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pagamentos_creditados (
      pagamento_id TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL,
      creditado_em TEXT NOT NULL
    );
  `);
  return db;
}

/** Executa fn dentro de uma transação (BEGIN IMMEDIATE), com rollback em caso de erro. */
function transacao(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = { abrirBanco, transacao };
