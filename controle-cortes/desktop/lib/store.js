'use strict';
// Banco local do app (v3): um arquivo JSON por CONTA em <userData>/contas/<usuario>/dados.json.
// Todos os perfis da conta usam o mesmo arquivo (os mesmos cortes); cada alteração grava o nome do perfil.
// Escrita atômica (grava .tmp e renomeia). Não depende do Electron: o "cofre" (safeStorage)
// e a pasta base são injetados, o que permite testar com node:test.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ErroApp } = require('./api');
const { RETENCAO_MESES, normalizar, hojeLocal, somarMeses, validarCampos, novoId, paraTela, dataValida, REGEX_UUID } = require('./corte');

const VERSAO = 2; // v3 do sistema: arquivo por conta (a v2 guardava por perfil em <userData>/perfis)
const CAMPOS_CORTE = ['id', 'cliente', 'referencia', 'total_pecas', 'valor_peca_centavos', 'data_entrada', 'data_saida',
  'data_validade', 'observacao', 'entrada_por', 'saida_por', 'alterado_por', 'criado_em', 'alterado_em', 'excluido', 'rev'];

// Nomes que o Windows não aceita como pasta (CON, NUL, COM1...) ou que ele "encurta" (ponto no fim:
// "ana." viraria a mesma pasta de "ana"). Esses casos viram um nome codificado que não colide.
const RESERVADO_WINDOWS = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** Nome de pasta seguro para o usuário (sem path traversal, sem colisão no Windows). Mantém maiúsculas. */
const nomeSeguro = (usuario) => {
  if (typeof usuario !== 'string' || !/^[A-Za-z0-9._-]{3,40}$/.test(usuario) || /^\.+$/.test(usuario)) {
    throw new ErroApp('Usuário inválido.', 'DADOS_INVALIDOS');
  }
  if (/^\.|\.$/.test(usuario) || RESERVADO_WINDOWS.test(usuario)) {
    return '~' + Buffer.from(usuario.toLowerCase(), 'utf8').toString('hex'); // '~' não é permitido em usuários
  }
  return usuario;
};
const nomePasta = (usuario) => nomeSeguro(usuario).toLowerCase(); // Windows não diferencia maiúsculas

// Windows: antivírus, indexador ou OneDrive (Documentos) abrem o arquivo logo depois de gravado e o "renomear por
// cima" falha por alguns milissegundos (EPERM/EBUSY). Tenta de novo um pouco antes de desistir.
const PRESO = new Set(['EPERM', 'EACCES', 'EBUSY']);
const ESPERAS_RENOMEAR_MS = [10, 25, 50, 100, 200];
const pausa = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function renomearComInsistencia(de, para) {
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(de, para);
    } catch (e) {
      if (!PRESO.has(e && e.code) || i >= ESPERAS_RENOMEAR_MS.length) throw e;
      pausa(ESPERAS_RENOMEAR_MS[i]);
    }
  }
}

function gravarAtomico(arquivo, conteudo) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const tmp = `${arquivo}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    try {
      // writeSync pode gravar só uma parte (disco quase cheio): sem conferir, o arquivo cortado ao meio
      // substituía o bom e a conta "sumia" do computador (JSON inválido) com o que ainda não tinha subido.
      const buf = Buffer.from(conteudo);
      for (let pos = 0; pos < buf.length;) {
        const n = fs.writeSync(fd, buf, pos, buf.length - pos);
        if (!(n > 0)) throw Object.assign(new Error('Gravação incompleta (disco cheio?).'), { code: 'ENOSPC' });
        pos += n;
      }
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    renomearComInsistencia(tmp, arquivo);
  } catch (e) {
    // Disco cheio ou arquivo preso (antivírus/OneDrive no Windows): o backup tenta de novo a cada alteração,
    // e cada .tmp esquecido ocuparia o tamanho do arquivo inteiro.
    try { fs.unlinkSync(tmp); } catch { /* já não existe */ }
    throw e;
  }
}

// (QA 17) Não existe mais senha guardada no computador: abrir a conta é SEMPRE conferido pela nuvem. Arquivos de
// versões antigas têm `senha_hash` — é apagado ao ler (ver ler()).

/** Avança alterado_em sempre para frente, mesmo se o relógio voltar. */
function proximoCarimbo(anterior, agora) {
  const t = agora.getTime();
  const a = anterior ? Date.parse(anterior) : 0;
  return new Date(Math.max(t, a + 1)).toISOString();
}

function dadosVazios(usuario) {
  return {
    versao: VERSAO,
    conta: { id: null, nome: usuario, usuario, status: 'pendente', pago_ate: null, super_admin: false },
    perfis: [],            // cache da lista de perfis da nuvem [{id, nome}] (para abrir sem internet)
    ultimoPerfilId: null,  // último perfil escolhido neste computador (só para pré-selecionar)
    manterConectado: false, // "Manter conectado" neste computador: só então o refresh token fica gravado no disco
    sessao: null,          // refresh token (cifrado com safeStorage quando possível) — só com manterConectado
    aparelho: null,        // este computador na conta: {id, nome, principal} (da nuvem)
    licenca: null,
    maiorHorarioVisto: null,
    ultimo_rev: 0,
    ultimaSync: null,
    limiteEmUso: false,    // a nuvem disse que já há 3 computadores usando a conta (trava até conseguir vaga)
    cortes: {},
    outbox: [],
    // Exclusões já confirmadas pela nuvem (id → quando): o corte some daqui, mas um backup antigo não pode trazê-lo de volta.
    excluidos: {},
  };
}

// Campos mesclados pela nuvem quando dois computadores mexem no mesmo corte (ver nuvem/lib/sync.js).
const CAMPOS_MESCLA = ['cliente', 'referencia', 'total_pecas', 'valor_peca_centavos', 'data_entrada', 'data_saida', 'saida_por', 'observacao', 'entrada_por', 'data_validade'];
// Mesmos grupos da nuvem: data de saída e quem deu baixa andam juntos; a validade é um grupo só dela.
const GRUPOS_MESCLA = [['cliente'], ['referencia'], ['total_pecas'], ['valor_peca_centavos'], ['data_entrada'],
  ['data_saida', 'saida_por'], ['observacao'], ['entrada_por'], ['data_validade']];
// Campos que ficam null (e não '') quando vazios.
const NULOS = new Set(['data_saida', 'data_validade']);

const carimboOk = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));
/**
 * Campos de um corte vivo vindo da nuvem, nas mesmas regras do app; null se estragado (nuvem com defeito). Gravado
 * como veio, um só corte com data/cliente fora do formato quebrava a ordenação de Estoque, Pesquisa e Resumo ("Erro
 * inesperado" até a nuvem corrigir) e um alterado_em ilegível fazia editar/excluir lançar RangeError.
 */
function camposDaNuvem(s) {
  if (!carimboOk(s.alterado_em) || !carimboOk(s.criado_em)) return null;
  if (!['entrada_por', 'saida_por', 'alterado_por'].every((k) => s[k] == null || typeof s[k] === 'string')) return null;
  try { return validarCampos(s); } catch (e) { if (e instanceof ErroApp) return null; throw e; }
}

class ContaLocal {
  constructor(arquivo, dados, cofre, relogio) {
    this.arquivo = arquivo;
    this.dados = dados;
    this.cofre = cofre;
    this.agora = relogio;
  }

  get usuario() { return this.dados.conta.usuario; }

  salvar() { if (!this.removida) gravarAtomico(this.arquivo, JSON.stringify(this.dados)); }

  // ---- sessão ----
  /**
   * Refresh token da sessão aberta. Fica SEMPRE em memória; vai para o disco (cifrado com safeStorage quando possível)
   * só com "Manter conectado" — sem isso, fechar o programa é perder a sessão (a senha é pedida de novo).
   */
  guardarRefresh(token) {
    this._refreshMem = token || null;
    if (!token || !this.dados.manterConectado) { this.dados.sessao = null; return; }
    let disponivel = false;
    try { disponivel = !!(this.cofre && this.cofre.disponivel()); } catch { /* sem cofre */ }
    if (!disponivel) { this.dados.sessao = { cifrado: false, valor: token }; return; }
    // Cofre do sistema (DPAPI no Windows) falhou ao cifrar (perfil do Windows temporário/corrompido): antes o erro
    // derrubava o login e cada sincronização ("Erro inesperado"). Agora a sessão segue só em memória — o "Manter
    // conectado" não fica gravado (na próxima abertura a senha é pedida) e nunca vai para o disco sem cifrar.
    try { this.dados.sessao = { cifrado: true, valor: this.cofre.cifrar(token) }; } catch { this.dados.sessao = null; }
  }
  /** Liga/desliga o "Manter conectado" (grava ou apaga o refresh token do disco; o da memória continua). */
  definirManterConectado(sim) {
    this.dados.manterConectado = !!sim;
    const atual = this.lerRefresh();
    this.guardarRefresh(atual);
  }
  lerRefresh() {
    if (this._refreshMem) return this._refreshMem;
    const s = this.dados.sessao;
    if (!s || !s.valor) return null;
    if (!s.cifrado) return s.valor;
    try { return this.cofre.decifrar(s.valor); } catch { return null; }
  }

  // ---- cortes ----
  _vivo(id) {
    // Só chaves próprias: "__proto__"/"constructor" vindos da tela não podem virar um "corte" (poluiria Object.prototype).
    const chave = typeof id === 'string' ? id.toLowerCase() : null;
    const c = chave !== null && Object.hasOwn(this.dados.cortes, chave) ? this.dados.cortes[chave] : null;
    if (!c || c.excluido) throw new ErroApp('Produto não encontrado.', 'NAO_ENCONTRADO');
    return c;
  }
  /**
   * Põe na fila e grava. `anterior` (cópia do corte antes da alteração): se não gravar (disco cheio, arquivo
   * preso), desfaz — senão o erro aparecia na tela mas a alteração seguia valendo e subia para a nuvem
   * (ao tentar de novo: "já saiu" / "não encontrado").
   */
  _marcar(c, anterior) {
    const naFila = this.dados.outbox.includes(c.id);
    if (!naFila) this.dados.outbox.push(c.id);
    try {
      this.salvar();
    } catch (e) {
      if (anterior) {
        this.dados.cortes[c.id] = anterior;
        if (!naFila) this.dados.outbox = this.dados.outbox.filter((x) => x !== c.id);
      }
      throw e;
    }
    return paraTela(c);
  }
  _lembrarExclusao(id, quando) {
    if (!this.dados.excluidos) this.dados.excluidos = {};
    this.dados.excluidos[id] = typeof quando === 'string' ? quando : this.agora().toISOString();
  }
  _vivos() { return Object.values(this.dados.cortes).filter((c) => !c.excluido); }
  /**
   * Antes da primeira alteração local de um corte que já está na nuvem, guarda a versão da nuvem (`base`).
   * Ela sobe junto e a nuvem mescla campo a campo: o que só o outro computador mudou (ex.: a baixa) não
   * é desfeito por quem estava com a cópia desatualizada (sem internet, por exemplo).
   */
  _guardarBase(c) {
    if (c.rev == null || c.base) return;
    c.base = {};
    for (const k of CAMPOS_MESCLA) c.base[k] = c[k] ?? null;
  }

  /**
   * O corte mudou aqui enquanto `enviado` subia e a nuvem respondeu com `s` (o que ela gravou: o enviado, a
   * mescla ou a versão que venceu). Refaz a cópia local em cima de `s` só com o que mudou aqui DEPOIS do envio,
   * e `s` vira a nova base. Sem isso o próximo envio levava a base antiga e trazia de volta um campo que a
   * nuvem tinha dado ao outro computador (alteração dele mais nova). Exclusão na nuvem: fica como está (vence lá).
   */
  _rebasear(atual, enviado, s) {
    if (!s || s.excluido || typeof s.id !== 'string' || s.id.toLowerCase() !== atual.id || !camposDaNuvem(s)) return;
    const novo = { ...atual };
    for (const g of GRUPOS_MESCLA) {
      if (g.every((k) => (atual[k] ?? null) === (enviado[k] ?? null))) for (const k of g) novo[k] = s[k] ?? (NULOS.has(k) ? null : '');
    }
    // Combinação impossível (saída antes da entrada): fica a versão local inteira, que é a mais nova.
    if (!(novo.data_saida && novo.data_saida < novo.data_entrada)) Object.assign(atual, novo);
    atual.base = {};
    for (const k of CAMPOS_MESCLA) atual.base[k] = s[k] ?? null;
    atual.rev = Number.isSafeInteger(s.rev) ? s.rev : atual.rev;
    // Depois da versão da nuvem, senão o próximo GET apagaria a alteração local ainda não enviada.
    if (typeof s.alterado_em === 'string' && !(atual.alterado_em > s.alterado_em)) atual.alterado_em = proximoCarimbo(s.alterado_em, new Date(0));
  }

  criar(campos, nomePerfil = '') {
    const v = validarCampos({ ...campos, data_saida: null });
    const agora = this.agora().toISOString();
    const c = { id: novoId(), ...v, entrada_por: nomePerfil, saida_por: '', alterado_por: nomePerfil, criado_em: agora, alterado_em: agora, excluido: 0, rev: null };
    this.dados.cortes[c.id] = c;
    try {
      return this._marcar(c);
    } catch (e) {
      // Não gravou (disco cheio, arquivo preso): desfaz. Senão o corte "que deu erro" subia para a nuvem mesmo
      // assim e, lançado de novo pelo usuário, ficava em dobro no estoque.
      delete this.dados.cortes[c.id];
      this.dados.outbox = this.dados.outbox.filter((x) => x !== c.id);
      throw e;
    }
  }

  editar(id, campos, nomePerfil = '') {
    const c = this._vivo(id);
    const anterior = { ...c };
    this._guardarBase(c);
    // data_validade: opcional; null ou '' apaga.
    const permitido = ['cliente', 'referencia', 'total_pecas', 'valor_peca_centavos', 'data_entrada', 'observacao', 'data_validade'];
    const mesclado = { ...c };
    for (const k of permitido) if (campos && campos[k] !== undefined) mesclado[k] = campos[k];
    // Data de saída só é editável em corte que já saiu (dar/desfazer baixa têm funções próprias).
    if (c.data_saida && campos && campos.data_saida) mesclado.data_saida = campos.data_saida;
    const v = validarCampos(mesclado);
    Object.assign(c, v, { alterado_por: nomePerfil, alterado_em: proximoCarimbo(c.alterado_em, this.agora()) });
    if (!c.entrada_por) c.entrada_por = nomePerfil;
    return this._marcar(c, anterior);
  }

  darBaixa(id, dataSaida, nomePerfil = '') {
    const c = this._vivo(id);
    const anterior = { ...c };
    this._guardarBase(c);
    if (c.data_saida) throw new ErroApp('Este produto já saiu (baixa em ' + c.data_saida.split('-').reverse().join('/') + ').', 'JA_SAIU');
    if (!dataValida(dataSaida)) throw new ErroApp('Data de saída inválida.', 'DADOS_INVALIDOS');
    if (dataSaida < c.data_entrada) throw new ErroApp('A data de saída não pode ser antes da entrada.', 'DADOS_INVALIDOS');
    Object.assign(c, { data_saida: dataSaida, saida_por: nomePerfil, alterado_por: nomePerfil, alterado_em: proximoCarimbo(c.alterado_em, this.agora()) });
    return this._marcar(c, anterior);
  }

  desfazerBaixa(id, nomePerfil = '') {
    const c = this._vivo(id);
    const anterior = { ...c };
    this._guardarBase(c);
    Object.assign(c, { data_saida: null, saida_por: '', alterado_por: nomePerfil, alterado_em: proximoCarimbo(c.alterado_em, this.agora()) });
    return this._marcar(c, anterior);
  }

  excluir(id) {
    const c = this._vivo(id);
    // Lápide: guarda só o necessário até a nuvem confirmar.
    this.dados.cortes[c.id] = { id: c.id, excluido: 1, criado_em: c.criado_em, alterado_em: proximoCarimbo(c.alterado_em, this.agora()), rev: c.rev };
    this._marcar(this.dados.cortes[c.id], c);
  }

  /**
   * Pesquisa, sempre do mais recente para o mais antigo:
   * - 'saiu'    → data_saida desc, depois alterado_em desc;
   * - 'estoque' → data_entrada desc, depois criado_em desc;
   * - 'todos'   → último movimento (maior entre data_saida e data_entrada) desc, depois alterado_em desc.
   */
  pesquisar({ cliente = '', referencia = '', status = 'todos', limite = 200 } = {}) {
    const nc = normalizar(typeof cliente === 'string' ? cliente : '');
    const nr = normalizar(typeof referencia === 'string' ? referencia : '');
    const max = Math.min(Math.max(Number(limite) || 200, 1), 5000);
    const desc = (a, b) => (b || '').localeCompare(a || '');
    const ultimoMovimento = (c) => (c.data_saida && c.data_saida > c.data_entrada ? c.data_saida : c.data_entrada);
    const ordem = status === 'saiu'
      ? (a, b) => desc(a.data_saida, b.data_saida) || desc(a.alterado_em, b.alterado_em)
      : status === 'estoque'
        ? (a, b) => desc(a.data_entrada, b.data_entrada) || desc(a.criado_em, b.criado_em)
        : (a, b) => desc(ultimoMovimento(a), ultimoMovimento(b)) || desc(a.alterado_em, b.alterado_em);
    return this._vivos()
      .filter((c) => (!nc || normalizar(c.cliente).includes(nc)) && (!nr || normalizar(c.referencia).includes(nr)))
      .filter((c) => status === 'estoque' ? !c.data_saida : status === 'saiu' ? !!c.data_saida : true)
      .sort(ordem)
      .slice(0, max)
      .map(paraTela);
  }

  ultimosMovimentos({ limite = 20 } = {}) {
    const max = Math.min(Math.max(Number(limite) || 20, 1), 1000);
    const lista = [];
    for (const c of this._vivos()) {
      lista.push({ tipo: 'entrada', data: c.data_entrada, quando: c.criado_em, corte: c });
      if (c.data_saida) lista.push({ tipo: 'saida', data: c.data_saida, quando: c.alterado_em, corte: c });
    }
    return lista
      .sort((a, b) => b.data.localeCompare(a.data) || b.quando.localeCompare(a.quando))
      .slice(0, max)
      .map(({ tipo, data, corte }) => ({ tipo, data, corte: paraTela(corte) }));
  }

  listarEstoque({ cliente } = {}) {
    const nc = cliente ? normalizar(cliente) : null;
    return this._vivos()
      .filter((c) => !c.data_saida && (!nc || normalizar(c.cliente) === nc))
      // Mais recente primeiro (mesma ordem do filtro "Em estoque" da Pesquisa).
      .sort((a, b) => b.data_entrada.localeCompare(a.data_entrada) || b.criado_em.localeCompare(a.criado_em))
      .map(paraTela);
  }

  resumo() {
    const porCliente = new Map();
    let cortes = 0, pecas = 0, valor = 0;
    for (const c of this._vivos()) {
      if (c.data_saida) continue;
      const v = c.total_pecas * c.valor_peca_centavos;
      cortes++; pecas += c.total_pecas; valor += v;
      const chave = normalizar(c.cliente);
      const g = porCliente.get(chave) || { cliente: c.cliente, cortes: 0, pecas: 0, valor_centavos: 0 };
      g.cortes++; g.pecas += c.total_pecas; g.valor_centavos += v;
      porCliente.set(chave, g);
    }
    return {
      cortes, pecas, valor_centavos: valor,
      porCliente: [...porCliente.values()].sort((a, b) => a.cliente.localeCompare(b.cliente, 'pt-BR')),
    };
  }

  clientes() {
    const mapa = new Map();
    for (const c of this._vivos()) if (!mapa.has(normalizar(c.cliente))) mapa.set(normalizar(c.cliente), c.cliente);
    return [...mapa.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }

  /** Cortes guardados (sem lápides) — usado pelo backup. */
  todosVivos() { return this._vivos().map(({ base, ...c }) => ({ ...c })); }

  // ---- sincronização ----
  pendentes(max = 500) {
    return this.dados.outbox.slice(0, max).map((id) => this.dados.cortes[id]).filter(Boolean).map((c) => ({ ...c }));
  }

  /**
   * O envio falhou sem saber se a nuvem gravou (resposta perdida). A versão enviada vai junto da `base` nos próximos
   * envios (`base.enviados`): se a nuvem tem um campo igual ao que este computador mandou, foi ele mesmo que mudou —
   * senão, editado de novo aqui e alterado depois em OUTRO campo por outro computador, a mescla tratava a própria
   * versão antiga deste computador como "mudada na nuvem" e desfazia a correção feita aqui.
   * Corte novo (nunca confirmado, sem `base`): a versão enviada vira a `base` — se chegou, é o que a nuvem tem; sem
   * ela valia "última escrita vence" e a correção feita aqui perdia para a alteração de outro campo feita depois.
   */
  envioIncerto(enviados) {
    let mudou = false;
    for (const e of enviados) {
      const atual = this.dados.cortes[e.id];
      if (!atual || atual.excluido || e.excluido) continue;
      const v = {};
      for (const k of CAMPOS_MESCLA) v[k] = e[k] ?? null;
      if (!atual.base) { atual.base = v; mudou = true; continue; }
      const mesmo = (x) => CAMPOS_MESCLA.every((k) => (x[k] ?? null) === v[k]);
      const lista = Array.isArray(atual.base.enviados) ? atual.base.enviados : [];
      if (mesmo(atual.base) || lista.some(mesmo)) continue;
      atual.base.enviados = [...lista, v].slice(-20);
      mudou = true;
    }
    // Gravado já (o programa pode ser fechado antes da próxima gravação); só quando muda: sem internet o mesmo envio
    // falha a cada 30 s. Falha ao gravar não atrapalha o envio (fica em memória).
    if (mudou) { try { this.salvar(); } catch { /* grava na próxima */ } }
  }

  /** Resposta do POST /v1/sync. `enviados` = cópias enviadas (para saber se mudou de novo enquanto subia). */
  confirmarEnvio(resposta, enviados) {
    const porId = new Map(enviados.map((c) => [c.id, c]));
    const tirar = new Set();
    const versoesDaNuvem = [];
    for (const a of resposta.aplicadas || []) {
      const enviado = porId.get(a.id);
      const atual = this.dados.cortes[a.id];
      if (!enviado) continue;
      if (!atual || atual.alterado_em !== enviado.alterado_em) {
        // Mudou de novo enquanto subia: continua pendente, mas em cima do que a nuvem gravou.
        if (atual && !atual.excluido) this._rebasear(atual, enviado, a.atual || (a.ignorada ? null : { ...enviado, rev: a.rev }));
        continue;
      }
      tirar.add(a.id);
      if (a.mesclada && a.atual) versoesDaNuvem.push(a.atual); // a nuvem juntou com o que outro computador mudou
      else if (a.ignorada) {
        // A nuvem tinha versão mais nova (ou o corte foi excluído lá): fica valendo a da nuvem.
        if (a.atual) versoesDaNuvem.push(a.atual);
      } else if (atual.excluido) { this._lembrarExclusao(a.id, atual.alterado_em); delete this.dados.cortes[a.id]; }
      else { atual.rev = a.rev; delete atual.base; }
    }
    for (const r of resposta.rejeitadas || []) {
      if (r && typeof r.id === 'string') tirar.add(r.id.toLowerCase());
    }
    this.dados.outbox = this.dados.outbox.filter((id) => !tirar.has(id));
    if (versoesDaNuvem.length) this.aplicarDoServidor(versoesDaNuvem);
    this.salvar();
    return { rejeitadas: (resposta.rejeitadas || []).length };
  }

  /**
   * Aplica o que veio do GET /v1/sync. Alterações locais mais novas ainda não enviadas são preservadas.
   * `reenviar` (só com reset): a nuvem voltou para um backup e perdeu o que este computador já tinha enviado —
   * o que ela não tem (ou tem mais antigo) volta para a fila em vez de ser apagado.
   */
  aplicarDoServidor(cortes, { reset = false, reenviar = false } = {}) {
    const pend = new Set(this.dados.outbox);
    const saiDaFila = new Set(); // tirados da fila de uma vez no fim (filtrar a cada corte travava contas grandes)
    let mudou = 0;
    if (reset) {
      const daNuvem = new Map();
      if (reenviar) for (const s of cortes) if (s && typeof s.id === 'string') daNuvem.set(s.id.toLowerCase(), s);
      // Conta os que somem (purgados na nuvem) para a tela e o backup automático se atualizarem.
      for (const id of Object.keys(this.dados.cortes)) {
        if (pend.has(id)) continue;
        const local = this.dados.cortes[id];
        if (reenviar && !local.excluido) {
          const s = daNuvem.get(id);
          if (!s || (!s.excluido && local.alterado_em > s.alterado_em)) { this.dados.outbox.push(id); pend.add(id); continue; }
        }
        if (!local.excluido) mudou++;
        delete this.dados.cortes[id];
      }
      this.dados.ultimo_rev = 0;
    }
    for (const s of cortes) {
      if (!s || typeof s.id !== 'string' || !REGEX_UUID.test(s.id)) continue;
      const campos = s.excluido ? null : camposDaNuvem(s);
      if (!s.excluido && !campos) continue; // estragado: fica a cópia local
      const id = s.id.toLowerCase();
      const local = this.dados.cortes[id];
      // Pendente local preservado se for exclusão (sempre vence) ou alteração mais nova que a da nuvem.
      // Com `base` também: ao subir, a nuvem mescla campo a campo (o que só um lado mudou fica) — apagar aqui
      // perderia a alteração local de outro campo só porque o outro computador mexeu no corte depois.
      if (local && pend.has(id) && !s.excluido && (local.excluido || local.alterado_em > s.alterado_em || local.base)) continue;
      // Exclusão já confirmada pela nuvem e o corte volta "vivo": só acontece com a nuvem restaurada de um backup
      // que perdeu a exclusão (lá a exclusão é definitiva). A exclusão volta para a fila, senão o corte ressuscitaria
      // em todos os computadores. (Sem comparar horários: a exclusão vence mesmo uma edição mais nova.)
      if (!s.excluido && !local && this.dados.excluidos && Object.hasOwn(this.dados.excluidos, id)) {
        const q = this.dados.excluidos[id];
        const quando = typeof s.alterado_em === 'string' && s.alterado_em > q ? s.alterado_em : q;
        this.dados.cortes[id] = { id, excluido: 1, criado_em: s.criado_em || quando, alterado_em: quando, rev: Number.isSafeInteger(s.rev) ? s.rev : null };
        if (!pend.has(id)) { this.dados.outbox.push(id); pend.add(id); }
        continue;
      }
      if (pend.has(id)) { saiDaFila.add(id); pend.delete(id); }
      if (s.excluido) {
        this._lembrarExclusao(id, s.alterado_em);
        if (local) { delete this.dados.cortes[id]; mudou++; }
        continue;
      }
      const limpo = {};
      for (const k of CAMPOS_CORTE) limpo[k] = s[k] ?? null;
      Object.assign(limpo, campos);
      limpo.id = id;
      limpo.excluido = 0;
      limpo.observacao ||= '';
      limpo.entrada_por ||= '';
      limpo.saida_por ||= '';
      limpo.alterado_por ||= '';
      this.dados.cortes[id] = limpo;
      mudou++;
    }
    if (saiDaFila.size) this.dados.outbox = this.dados.outbox.filter((x) => !saiDaFila.has(x));
    return mudou;
  }

  /** Mesma retenção da nuvem: some o que saiu há mais de 12 meses. */
  aplicarRetencao(agora = this.agora()) {
    const limite = somarMeses(hojeLocal(agora), -RETENCAO_MESES);
    // Pendente de envio fica até subir: senão a baixa (antiga) nunca chega à nuvem e os outros
    // computadores continuam com o corte "em estoque" para sempre. Some na próxima rodada.
    const pend = new Set(this.dados.outbox);
    let n = 0, podou = false;
    // Exclusões lembradas: a nuvem guarda as lápides 13 meses; depois disso não precisam mais ficar aqui.
    const limiteLapide = somarMeses(hojeLocal(agora), -(RETENCAO_MESES + 1));
    for (const [id, q] of Object.entries(this.dados.excluidos || {})) {
      if (typeof q !== 'string' || q.slice(0, 10) < limiteLapide) { delete this.dados.excluidos[id]; podou = true; }
    }
    for (const [id, c] of Object.entries(this.dados.cortes)) {
      if (!c.excluido && c.data_saida && c.data_saida < limite && !pend.has(id)) {
        delete this.dados.cortes[id];
        n++;
      }
    }
    if (n || podou) this.salvar();
    return n;
  }

  /** Mescla cortes de um backup: entra o que não existe ou é mais novo; vai para a fila de envio. */
  importar(cortes) {
    let importados = 0, ignorados = 0;
    // Retenção: o que saiu há mais de 12 meses já foi apagado (aqui e na nuvem) e não volta por um backup antigo.
    const limite = somarMeses(hojeLocal(this.agora()), -RETENCAO_MESES);
    const naFila = new Set(this.dados.outbox); // backup grande: includes() a cada corte travava o programa
    const tamanhoFila = this.dados.outbox.length;
    const anteriores = new Map(); // para desfazer se não gravar (ver _marcar)
    for (const b of cortes) {
      const atual = this.dados.cortes[b.id];
      if (atual && (atual.excluido || atual.alterado_em >= b.alterado_em)) { ignorados++; continue; }
      // Excluído (e já confirmado pela nuvem) depois deste backup: não volta.
      if (!atual && this.dados.excluidos && Object.hasOwn(this.dados.excluidos, b.id)) { ignorados++; continue; }
      if (b.data_saida && b.data_saida < limite) { ignorados++; continue; }
      if (!anteriores.has(b.id)) anteriores.set(b.id, atual ? { ...atual } : null);
      if (atual) this._guardarBase(atual);
      const { base: _b, ...semBase } = b;
      this.dados.cortes[b.id] = { ...semBase, excluido: 0, rev: atual ? atual.rev : null, ...(atual && atual.base ? { base: atual.base } : {}) };
      if (!naFila.has(b.id)) { naFila.add(b.id); this.dados.outbox.push(b.id); }
      importados++;
    }
    try {
      this.salvar();
    } catch (e) {
      for (const [id, ant] of anteriores) { if (ant) this.dados.cortes[id] = ant; else delete this.dados.cortes[id]; }
      this.dados.outbox.length = tamanhoFila; // os novos na fila foram acrescentados no fim
      throw e;
    }
    return { importados, ignorados };
  }
}

// QA 27: arquivo da conta que não pôde ser lido/entendido (defeito no disco, arquivo cortado, lixo) é guardado ao lado
// como "dados.json.corrompido-<data-hora>" ANTES de a cópia nova (que vem da nuvem) ser gravada por cima. Só as 3 mais
// novas ficam (cada uma tem o tamanho do arquivo inteiro).
const PREFIXO_CORROMPIDO = 'dados.json.corrompido-';
const MAX_CORROMPIDOS = 3;
const carimboArquivo = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_`
  + `${String(d.getHours()).padStart(2, '0')}-${String(d.getMinutes()).padStart(2, '0')}-${String(d.getSeconds()).padStart(2, '0')}`;

/** Guarda o arquivo danificado ao lado (renomeia; sem conseguir, copia). → nome da cópia. Falhou: erro (não grava nada). */
function guardarCorrompido(arquivo, agora) {
  const pasta = path.dirname(arquivo);
  const base = PREFIXO_CORROMPIDO + carimboArquivo(agora);
  let nome = base;
  for (let i = 2; fs.existsSync(path.join(pasta, nome)); i++) nome = `${base}-${i}`;
  const destino = path.join(pasta, nome);
  try {
    renomearComInsistencia(arquivo, destino);
  } catch {
    try { fs.copyFileSync(arquivo, destino, fs.constants.COPYFILE_EXCL); } catch {
      throw new ErroApp('Os dados desta conta neste computador estão danificados e não foi possível guardar uma cópia deles. Feche outros programas e tente de novo.', 'ARQUIVO_OCUPADO');
    }
  }
  // Só as 3 cópias mais novas (o nome tem a data e a hora: ordem do nome = ordem em que foram guardadas).
  try {
    const copias = fs.readdirSync(pasta).filter((n) => n.startsWith(PREFIXO_CORROMPIDO)).sort();
    for (const velho of copias.slice(0, Math.max(0, copias.length - MAX_CORROMPIDOS))) {
      // QA 28: nunca a que acabou de ser guardada (relógio do computador voltou: o nome dela era o "mais velho").
      if (velho === nome) continue;
      try { fs.unlinkSync(path.join(pasta, velho)); } catch { /* tenta na próxima */ }
    }
  } catch { /* tenta na próxima */ }
  return nome;
}

const RE_USUARIO_PASTA = /^[A-Za-z0-9._-]{3,40}$/;
/** A pasta da conta tem a cópia de um arquivo danificado e nenhum dados.json (QA 29). */
function temCopiaDanificada(pasta) {
  try {
    if (fs.existsSync(path.join(pasta, 'dados.json'))) return false;
    return fs.readdirSync(pasta).some((n) => n.startsWith(PREFIXO_CORROMPIDO));
  } catch { return false; }
}

function criarStore({ pastaBase, cofre = null, relogio = () => new Date() }) {
  const pastaContas = path.join(pastaBase, 'contas');
  const arquivoDe = (usuario) => path.join(pastaContas, nomePasta(usuario), 'dados.json');
  const abertas = new Map(); // arquivo → ContaLocal já carregada

  /**
   * `estrito`: arquivo que existe mas não pôde ser LIDO (travado por antivírus/OneDrive, sem permissão) é erro —
   * tratar como "não existe" criaria uma cópia vazia por cima dele, perdendo cortes ainda não enviados.
   * `info.danificado` (QA 27): o arquivo existe mas está estragado (defeito no disco, cortado, lixo, formato errado) —
   * `criar` guarda uma cópia dele antes de gravar a conta nova. Versão mais nova NÃO é "danificado".
   */
  function ler(arquivo, estrito = false, info = {}) {
    let texto;
    try {
      texto = fs.readFileSync(arquivo, 'utf8');
    } catch (e) {
      // Defeito no disco (EIO): não é "em uso" — a pessoa ficava presa para sempre. Vira "danificado" (cópia + nuvem).
      if (e.code === 'EIO') { info.danificado = true; return null; }
      if (estrito && e.code !== 'ENOENT' && e.code !== 'ENOTDIR') {
        throw new ErroApp('Não foi possível abrir os dados desta conta neste computador (o arquivo está em uso por outro programa ou sem permissão). Feche outros programas e tente de novo.', 'ARQUIVO_OCUPADO');
      }
      return null;
    }
    let dados;
    try { dados = JSON.parse(texto); } catch { info.danificado = true; return null; }
    // Arquivo de uma versão MAIS NOVA do programa (QA 22: instalaram um instalador antigo por cima do novo): não é
    // "arquivo estragado". Tratado como "não existe", entrar criava uma cópia vazia POR CIMA dele — e o que ainda não
    // tinha subido para a nuvem se perdia.
    const maisNova = !!dados && Number.isSafeInteger(dados.versao) && dados.versao > VERSAO;
    if (estrito && maisNova) {
      throw new ErroApp('Os dados desta conta neste computador são de uma versão mais nova do BN ESTOQUE. Instale a versão mais nova do programa para continuar.', 'VERSAO_NOVA');
    }
    try {
      if (!dados || dados.versao !== VERSAO || !dados.conta || typeof dados.conta.usuario !== 'string') {
        if (!maisNova) info.danificado = true;
        return null;
      }
      if (!Array.isArray(dados.perfis)) dados.perfis = [];
      // Versão antiga: apaga a senha guardada (não existe mais abrir sem internet) e a sessão gravada sem "Manter
      // conectado" (ela nem vale mais: computadores de antes da aprovação por e-mail precisam ser aprovados).
      if (Object.hasOwn(dados, 'senha_hash') || (dados.sessao && dados.manterConectado !== true)) {
        delete dados.senha_hash;
        if (dados.manterConectado !== true) { dados.manterConectado = false; dados.sessao = null; }
        try { gravarAtomico(arquivo, JSON.stringify(dados)); } catch { /* grava na próxima */ }
      }
      if (!dados.excluidos || typeof dados.excluidos !== 'object' || Array.isArray(dados.excluidos)) dados.excluidos = {};
      return dados;
    } catch {
      info.danificado = true;
      return null;
    }
  }

  return {
    pastaContas,
    /** Contas já abertas neste computador: [{usuario, nome, manterConectado}] (círculos da tela inicial). */
    listarContas() {
      let nomes = [];
      try { nomes = fs.readdirSync(pastaContas); } catch { return []; }
      const lista = [];
      // Pasta codificada (usuário "con", "ana." — ver nomeSeguro): o círculo precisa do usuário de verdade,
      // senão entrar/remover recusam "~636f6e" como "Usuário inválido".
      const usuarioDaPasta = (n) => {
        const cod = /^~((?:[0-9a-f]{2})+)$/.exec(n);
        return cod ? Buffer.from(cod[1], 'hex').toString('utf8') : n;
      };
      for (const n of nomes) {
        let d;
        const info = {};
        try { d = ler(path.join(pastaContas, n, 'dados.json'), true, info); } catch {
          // Arquivo existe mas está travado (antivírus/OneDrive): a conta continua aparecendo — sumir da tela
          // inicial faria a pessoa achar que perdeu tudo. Ao entrar, aparece o aviso de arquivo em uso.
          const u = usuarioDaPasta(n);
          lista.push({ usuario: u, nome: u, manterConectado: false, pendentes: 0 });
          continue;
        }
        // QA 29: arquivo danificado (defeito no disco, cortado, lixo) — ou só a cópia dele guardada (o programa fechou
        // antes de gravar o novo): a conta continuava sumindo da tela inicial até alguém digitar o usuário em "Outra
        // conta". Agora o círculo aparece com o aviso; entrar com a senha guarda a cópia e traz os dados da nuvem.
        if (!d && (info.danificado || temCopiaDanificada(path.join(pastaContas, n)))) {
          const u = usuarioDaPasta(n);
          if (RE_USUARIO_PASTA.test(u)) lista.push({ usuario: u, nome: u, manterConectado: false, pendentes: 0, danificado: true });
          continue;
        }
        // pendentes (QA 26): alterações feitas aqui que ainda não subiram (sem internet, sessão encerrada pela nuvem,
        // pagamento vencido/estornado). "Remover deste computador" avisa: elas só existem aqui e no backup.
        if (d) lista.push({ usuario: d.conta.usuario, nome: String(d.conta.nome || d.conta.usuario), manterConectado: !!(d.manterConectado && d.sessao && d.sessao.valor), pendentes: Array.isArray(d.outbox) ? d.outbox.length : 0 });
      }
      return lista.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    },
    abrir(usuario) {
      const arquivo = arquivoDe(usuario);
      // Uma cópia em memória por arquivo: ao sair e entrar de novo na conta, uma sincronização da abertura
      // anterior que ainda estava em andamento (rede lenta) não pode gravar por cima do que foi feito depois.
      if (abertas.has(arquivo)) return abertas.get(arquivo);
      const dados = ler(arquivo, true);
      if (!dados) return null;
      const conta = new ContaLocal(arquivo, dados, cofre, relogio);
      abertas.set(arquivo, conta);
      return conta;
    },
    criar(usuario) {
      const arquivo = arquivoDe(usuario);
      // QA 27: o arquivo que está lá não abriu (estragado): PRIMEIRO guarda uma cópia, depois a conta nova pode gravar.
      // Versão mais nova / arquivo em uso: `ler` dá erro e nada é mexido aqui (quem chama já recusou abrir).
      const info = {};
      let lidos = null;
      try { lidos = ler(arquivo, true, info); } catch { /* não é "danificado" */ }
      const copia = info.danificado ? guardarCorrompido(arquivo, relogio()) : null;
      if (abertas.has(arquivo)) abertas.get(arquivo).removida = true; // a cópia antiga não grava mais
      // QA 28: defeito no disco PASSAGEIRO (EIO em `abrir`, a leitura daqui funcionou): o arquivo é bom — usa ele. Antes
      // a conta vazia era gravada por cima e as alterações que ainda não tinham subido se perdiam.
      const conta = new ContaLocal(arquivo, lidos || dadosVazios(usuario), cofre, relogio);
      // A tela avisa uma vez ("os dados deste computador estavam danificados; guardamos uma cópia; voltam da nuvem").
      if (copia) conta.recuperada = { copia };
      abertas.set(arquivo, conta);
      return conta;
    },
    remover(usuario) {
      const arquivo = arquivoDe(usuario);
      if (abertas.has(arquivo)) { abertas.get(arquivo).removida = true; abertas.delete(arquivo); }
      // Windows: antivírus/indexador segurando o dados.json por um instante (EBUSY/EPERM) — tenta de novo antes de desistir.
      fs.rmSync(path.dirname(arquivo), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

module.exports = { criarStore, ContaLocal, gravarAtomico, nomeSeguro, nomePasta, CAMPOS_MESCLA, GRUPOS_MESCLA };
