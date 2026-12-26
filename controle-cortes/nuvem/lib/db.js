'use strict';
// Banco da nuvem (SQLite embutido do Node 22). Um arquivo: DATA_DIR/nuvem.db.
// Esquema v3: conta = login (usuario + senha); perfis só com nome (máx. 3), sem senha.

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ESQUEMA = `
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    -- Conta = empresa cliente (quem paga e quem faz login). super_admin = conta do dono do software.
    CREATE TABLE IF NOT EXISTS contas (
      id TEXT PRIMARY KEY,
      nome TEXT NOT NULL,
      usuario TEXT NOT NULL UNIQUE COLLATE NOCASE,
      senha_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','ativa','atrasada','cancelada')),
      pago_ate TEXT,
      observacao TEXT NOT NULL DEFAULT '',
      super_admin INTEGER NOT NULL DEFAULT 0,
      asaas_cliente_id TEXT,
      asaas_cpf_cnpj TEXT,
      rev_atual INTEGER NOT NULL DEFAULT 0,
      rev_minimo INTEGER NOT NULL DEFAULT 0,
      criado_em TEXT NOT NULL,
      ultimo_acesso TEXT,
      teste_ate TEXT                     -- teste grátis dado pelo admin: ISO (UTC) do fim, horário da nuvem; NULL = nunca teve
    );

    -- Perfil = pessoa que usa a conta (só o nome; sem senha). Máximo 3 por conta (regra no código).
    CREATE TABLE IF NOT EXISTS perfis (
      id TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      nome TEXT NOT NULL,
      nome_chave TEXT NOT NULL,          -- nome em minúsculas, para impedir nomes repetidos na conta
      criado_em TEXT NOT NULL,
      UNIQUE (conta_id, nome_chave)
    );
    CREATE INDEX IF NOT EXISTS idx_perfis_conta ON perfis(conta_id);

    CREATE TABLE IF NOT EXISTS aparelhos (
      id TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      nome TEXT NOT NULL,
      criado_em TEXT NOT NULL,
      ultimo_acesso TEXT,
      em_uso_ate INTEGER,                -- ms Unix: computador usando a conta agora até este instante (renovado a cada sincronização)
      familia_pendente TEXT,             -- sessão aberta no último login: ao ser usada, encerra as anteriores deste computador
      UNIQUE (conta_id, device_id)
    );

    -- Refresh tokens: só o hash. Cada login abre uma "família"; cada renovação cria um token novo
    -- na mesma família e marca o anterior como substituído. Reuso de substituído => revoga a família.
    CREATE TABLE IF NOT EXISTS sessoes (
      token_hash TEXT PRIMARY KEY,
      familia TEXT NOT NULL,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      aparelho_id TEXT NOT NULL REFERENCES aparelhos(id) ON DELETE CASCADE,
      criado_em TEXT NOT NULL,
      expira_em INTEGER NOT NULL,
      substituido_em INTEGER,            -- ms Unix; NULL = token ainda é o atual da família
      revogado INTEGER NOT NULL DEFAULT 0,
      pai TEXT                           -- token_hash do refresh apresentado para criar este (NULL = login)
    );
    CREATE INDEX IF NOT EXISTS idx_sessoes_familia ON sessoes(familia);
    CREATE INDEX IF NOT EXISTS idx_sessoes_conta ON sessoes(conta_id);
    -- Entrar encerra as sessões anteriores do computador (UPDATE por aparelho_id) e remover um computador apaga
    -- as dele em cascata: sem índice, cada login varria a tabela inteira com o servidor parado (milhões de linhas).
    CREATE INDEX IF NOT EXISTS idx_sessoes_aparelho ON sessoes(aparelho_id);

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
      alterado_por TEXT NOT NULL DEFAULT '',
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

    -- Idempotência do webhook: eventos já vistos.
    CREATE TABLE IF NOT EXISTS eventos_asaas (
      id TEXT PRIMARY KEY,
      recebido_em TEXT NOT NULL
    );
    -- Pagamentos recebidos (cada pagamento_id credita 1 mês uma única vez). É o histórico da assinatura.
    CREATE TABLE IF NOT EXISTS pagamentos (
      pagamento_id TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      pago_em TEXT NOT NULL,
      valor_centavos INTEGER NOT NULL,
      forma TEXT NOT NULL DEFAULT '',
      pago_ate TEXT NOT NULL,
      modo_teste INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_pagamentos_conta ON pagamentos(conta_id, pago_em);
`;

/**
 * Banco antigo (v2: login no perfil, sem contas.usuario)? Não há clientes em produção com ele, então
 * o arquivo é guardado ao lado (nuvem-v2-<data>.db.bak) e um banco v3 novo é criado.
 */
function guardarBancoAntigo(arquivo) {
  if (!fs.existsSync(arquivo)) return false;
  const db = new DatabaseSync(arquivo);
  let antigo = false;
  try {
    const colunas = db.prepare("SELECT name FROM pragma_table_info('contas')").all().map((c) => c.name);
    antigo = colunas.length > 0 && !colunas.includes('usuario');
  } finally {
    db.close();
  }
  if (!antigo) return false;
  const carimbo = new Date().toISOString().replace(/[:.]/g, '-');
  for (const sufixo of ['', '-wal', '-shm']) {
    if (fs.existsSync(arquivo + sufixo)) fs.renameSync(arquivo + sufixo, arquivo.replace(/\.db$/, `-v2-${carimbo}.db${sufixo}.bak`));
  }
  return true;
}

function abrirBanco(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const arquivo = path.join(dataDir, 'nuvem.db');
  if (guardarBancoAntigo(arquivo)) console.warn('AVISO: banco da versão 2 encontrado; foi guardado como nuvem-v2-*.db.bak e um banco v3 novo foi criado.');
  const db = new DatabaseSync(arquivo);
  db.exec(ESQUEMA);
  migrar(db);
  return db;
}

/** Colunas novas em bancos que já existiam (ALTER TABLE só acrescenta; nada é apagado). */
function migrar(db) {
  const colunas = db.prepare("SELECT name FROM pragma_table_info('aparelhos')").all().map((c) => c.name);
  if (!colunas.includes('em_uso_ate')) db.exec('ALTER TABLE aparelhos ADD COLUMN em_uso_ate INTEGER');
  if (!colunas.includes('familia_pendente')) db.exec('ALTER TABLE aparelhos ADD COLUMN familia_pendente TEXT');
  const colSessoes = db.prepare("SELECT name FROM pragma_table_info('sessoes')").all().map((c) => c.name);
  if (!colSessoes.includes('pai')) db.exec('ALTER TABLE sessoes ADD COLUMN pai TEXT');
  const colContas = db.prepare("SELECT name FROM pragma_table_info('contas')").all().map((c) => c.name);
  if (!colContas.includes('teste_ate')) db.exec('ALTER TABLE contas ADD COLUMN teste_ate TEXT');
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
