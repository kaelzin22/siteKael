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
      data_validade TEXT,                -- validade do produto (opcional, 'YYYY-MM-DD'); NULL = sem validade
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
    -- Pagamentos recebidos (cada pagamento_id credita 1 mensalidade = 30 dias, uma única vez). É o histórico da assinatura.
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

    -- ---------- segurança da conta (QA 17) ----------
    -- Cadastro esperando o código do e-mail: a conta só é criada quando o código é confirmado.
    CREATE TABLE IF NOT EXISTS cadastros_pendentes (
      id TEXT PRIMARY KEY,
      nome TEXT NOT NULL,
      usuario TEXT NOT NULL,
      senha_hash TEXT NOT NULL,
      email TEXT NOT NULL,
      device_id TEXT NOT NULL,
      device_nome TEXT NOT NULL,
      device_so TEXT NOT NULL DEFAULT '',
      codigo_hash TEXT NOT NULL,        -- HMAC(segredo, id + código): 6 dígitos em SHA puro sairiam do banco em 1 s
      tentativas INTEGER NOT NULL DEFAULT 0,
      envios INTEGER NOT NULL DEFAULT 1,
      expira_em INTEGER NOT NULL,       -- ms Unix
      criado_em TEXT NOT NULL
    );
    -- Códigos de 6 dígitos de uma conta (finalidade: email_pendente, email_novo, senha, pin). Um por (conta, finalidade, alvo).
    CREATE TABLE IF NOT EXISTS codigos (
      id TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      finalidade TEXT NOT NULL,
      alvo TEXT NOT NULL DEFAULT '',     -- id do perfil (pin) ou hash do token de "e-mail pendente"
      codigo_hash TEXT NOT NULL DEFAULT '',
      tentativas INTEGER NOT NULL DEFAULT 0,
      envios INTEGER NOT NULL DEFAULT 0,
      expira_em INTEGER NOT NULL,
      dados TEXT,                        -- JSON (ex.: e-mail novo, computador que pediu)
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_codigos_conta ON codigos(conta_id, finalidade, alvo);
    -- Pedidos de um computador novo esperando o "Permitir" do e-mail.
    CREATE TABLE IF NOT EXISTS pedidos_aparelho (
      id TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      device_nome TEXT NOT NULL,
      device_so TEXT NOT NULL DEFAULT '',
      segredo_hash TEXT NOT NULL,        -- só o computador que digitou a senha certa tem o segredo (consulta o pedido)
      senha_ref TEXT NOT NULL,           -- senha_hash da conta no pedido: senha trocada antes de aprovar = pedido não vale
      situacao TEXT NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente','aprovado','bloqueado','concluido')),
      expira_em INTEGER NOT NULL,
      criado_em TEXT NOT NULL,
      decidido_em TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_pedidos_conta ON pedidos_aparelho(conta_id, device_id);
    -- Computadores bloqueados pelo principal (ou pelo "Bloquear" do e-mail). Não contam no limite de 5.
    CREATE TABLE IF NOT EXISTS aparelhos_bloqueados (
      id TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      nome TEXT NOT NULL,
      so TEXT NOT NULL DEFAULT '',
      bloqueado_em TEXT NOT NULL,
      UNIQUE (conta_id, device_id)
    );
    CREATE INDEX IF NOT EXISTS idx_bloqueados_device ON aparelhos_bloqueados(device_id);
    -- Links de uso único mandados por e-mail (aprovar/bloquear computador, trocar o principal). Só o hash do token.
    CREATE TABLE IF NOT EXISTS links_email (
      token_hash TEXT PRIMARY KEY,
      conta_id TEXT NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL CHECK (tipo IN ('aparelho','principal')),
      ref_id TEXT NOT NULL,              -- pedido (aparelho) ou aparelho que pediu (principal)
      expira_em INTEGER NOT NULL,
      usado_em TEXT,
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_links_ref ON links_email(tipo, ref_id);
    -- Registro das ações do super admin na aba Clientes (QA 24): quem, quando, em qual conta, o quê, antes e depois.
    -- Sem chave estrangeira: o registro fica mesmo se a conta sumir. Nunca guarda a senha.
    CREATE TABLE IF NOT EXISTS acoes_admin (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      em TEXT NOT NULL,
      admin_id TEXT NOT NULL,
      admin_usuario TEXT NOT NULL,
      conta_id TEXT NOT NULL,
      conta_usuario TEXT NOT NULL,
      acao TEXT NOT NULL,
      antes TEXT NOT NULL,
      depois TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_acoes_admin_conta ON acoes_admin(conta_id, em);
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
  // QA 17: e-mail da conta, computador aprovado/principal, PIN dos perfis.
  if (!colContas.includes('email')) db.exec('ALTER TABLE contas ADD COLUMN email TEXT');
  if (!colContas.includes('email_verificado_em')) db.exec('ALTER TABLE contas ADD COLUMN email_verificado_em TEXT');
  // Computadores que já existiam antes desta versão ficam SEM aprovação (aprovado_em NULL): na próxima vez que
  // abrirem a conta passam pela aprovação por e-mail (o primeiro a confirmar o e-mail vira o principal).
  if (!colunas.includes('aprovado_em')) db.exec('ALTER TABLE aparelhos ADD COLUMN aprovado_em TEXT');
  if (!colunas.includes('principal')) db.exec('ALTER TABLE aparelhos ADD COLUMN principal INTEGER NOT NULL DEFAULT 0');
  if (!colunas.includes('so')) db.exec("ALTER TABLE aparelhos ADD COLUMN so TEXT NOT NULL DEFAULT ''");
  const colPerfis = db.prepare("SELECT name FROM pragma_table_info('perfis')").all().map((c) => c.name);
  if (!colPerfis.includes('pin_hash')) db.exec('ALTER TABLE perfis ADD COLUMN pin_hash TEXT');
  if (!colPerfis.includes('pin_erros')) db.exec('ALTER TABLE perfis ADD COLUMN pin_erros INTEGER NOT NULL DEFAULT 0');
  if (!colPerfis.includes('pin_travado_ate')) db.exec('ALTER TABLE perfis ADD COLUMN pin_travado_ate INTEGER');
  // Validade do produto (opcional). Produtos que já existiam ficam sem validade (NULL).
  const colCortes = db.prepare("SELECT name FROM pragma_table_info('cortes')").all().map((c) => c.name);
  if (!colCortes.includes('data_validade')) db.exec('ALTER TABLE cortes ADD COLUMN data_validade TEXT');
  // QA 24: em que Asaas (modo teste, Sandbox ou conta real) o cliente/cobrança foi criado. Vazio (antigo) = não se sabe:
  // não é reaproveitado (o cliente do Sandbox não existe na conta real; a cobrança falsa do modo teste não se paga).
  if (!colContas.includes('asaas_ambiente')) db.exec('ALTER TABLE contas ADD COLUMN asaas_ambiente TEXT');
  const colCobrancas = db.prepare("SELECT name FROM pragma_table_info('cobrancas')").all().map((c) => c.name);
  if (!colCobrancas.includes('ambiente')) db.exec('ALTER TABLE cobrancas ADD COLUMN ambiente TEXT');
  // QA 24 — estorno/contestação tira o acesso na hora (decisão do dono, dez/2026). contas.estornado_em: o último acesso
  // pago foi tirado por estorno (mensagem própria; limpo quando um pagamento é creditado). pagamentos.estornado_em: este
  // pagamento foi estornado/contestado; pago_ate_antes: pago_ate da conta antes do crédito ('' = não tinha; NULL =
  // pagamento antigo, não se sabe); recebido = 0: o estorno chegou antes do aviso de pagamento (não credita quando chegar).
  if (!colContas.includes('estornado_em')) db.exec('ALTER TABLE contas ADD COLUMN estornado_em TEXT');
  const colPagamentos = db.prepare("SELECT name FROM pragma_table_info('pagamentos')").all().map((c) => c.name);
  if (!colPagamentos.includes('estornado_em')) db.exec('ALTER TABLE pagamentos ADD COLUMN estornado_em TEXT');
  if (!colPagamentos.includes('pago_ate_antes')) db.exec('ALTER TABLE pagamentos ADD COLUMN pago_ate_antes TEXT');
  if (!colPagamentos.includes('recebido')) db.exec('ALTER TABLE pagamentos ADD COLUMN recebido INTEGER NOT NULL DEFAULT 1');
  // QA 25: por que o pagamento está estornado ('reembolso', 'contestacao', 'dinheiro'; vírgulas) — cada "desfeito" só
  // desfaz o próprio motivo. 'contestacao_ganha' marca que a contestação já foi ganha.
  if (!colPagamentos.includes('estorno_motivos')) db.exec('ALTER TABLE pagamentos ADD COLUMN estorno_motivos TEXT');
  // QA 26: quando o mês deste pagamento foi creditado de novo. NULL = no pago_em. O estorno de outro pagamento precisa
  // saber em que dia este mês entrou na conta (não pode tirar dias que ele não usou como base). QA 27: só a mesma
  // cobrança paga de novo depois de "recebimento em dinheiro desfeito" grava isto (dinheiro novo = mês novo a partir de
  // hoje); estorno negado/contestação ganha devolve o mês ao lugar dele (pago_em, ou o creditado_em que ele já tinha).
  if (!colPagamentos.includes('creditado_em')) db.exec('ALTER TABLE pagamentos ADD COLUMN creditado_em TEXT');
  // QA 27: qual pagamento travou a conta com a mensagem de estorno (contas.estornado_em). NULL em contas antigas: compara
  // pelo horário do estorno. Estorno negado/contestação ganha de um mês que já passou só tira a mensagem se foi ELE.
  if (!colContas.includes('estornado_por')) db.exec('ALTER TABLE contas ADD COLUMN estornado_por TEXT');
  // QA 27 (decisões do dono): reembolso PARCIAL não tira o acesso, só fica anotado no histórico; cobrança apagada no
  // Asaas (PAYMENT_DELETED) não é reaproveitada quando o cliente clica em "Pagar" de novo.
  if (!colPagamentos.includes('reembolso_parcial_em')) db.exec('ALTER TABLE pagamentos ADD COLUMN reembolso_parcial_em TEXT');
  const colCobrancas2 = db.prepare("SELECT name FROM pragma_table_info('cobrancas')").all().map((c) => c.name);
  if (!colCobrancas2.includes('apagada_em')) db.exec('ALTER TABLE cobrancas ADD COLUMN apagada_em TEXT');
  // QA 28: CPF/CNPJ de quem a cobrança é (o Pix/boleto leva o nome do pagador). Só se reaproveita a cobrança do MESMO
  // CPF/CNPJ digitado — antes valia o último CPF da conta e o Pix de outro CPF voltava. Antigas (NULL) não são reaproveitadas.
  if (!colCobrancas2.includes('cpf_cnpj')) db.exec('ALTER TABLE cobrancas ADD COLUMN cpf_cnpj TEXT');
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
