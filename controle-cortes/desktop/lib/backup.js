'use strict';
// Backup automático: a cada alteração (com espera de ~1s) grava
// Documentos/BN Estoque/<usuario da conta>/backup-bn-estoque.json.
// Também lê/valida um arquivo de backup para restaurar. Não depende do Electron.

const fs = require('node:fs');
const path = require('node:path');
const { ErroApp } = require('./api');
const { gravarAtomico, nomeSeguro } = require('./store');
const { REGEX_UUID, validarCampos, texto } = require('./corte');

const NOME_ARQUIVO = 'backup-bn-estoque.json';
const VERSAO_BACKUP = 1;
const TAMANHO_MAXIMO = 50 * 1024 * 1024;
const MAX_CORTES = 200_000;

function montarConteudo(usuario, cortes, agora = new Date()) {
  const limpos = cortes.filter((c) => !c.excluido).map((c) => ({
    id: c.id, cliente: c.cliente, referencia: c.referencia, total_pecas: c.total_pecas,
    valor_peca_centavos: c.valor_peca_centavos, data_entrada: c.data_entrada, data_saida: c.data_saida ?? null,
    data_validade: c.data_validade ?? null, // opcional; backup antigo sem o campo = sem validade
    observacao: c.observacao || '', entrada_por: c.entrada_por || '', saida_por: c.saida_por || '',
    alterado_por: c.alterado_por || '', criado_em: c.criado_em, alterado_em: c.alterado_em,
  }));
  return JSON.stringify({ app: 'controle-cortes', versao: VERSAO_BACKUP, usuario, gerado_em: agora.toISOString(), cortes: limpos }, null, 1);
}

function criarBackup({ pastaDocumentos, usuario, obterCortes, debounceMs = 1000, aoErro = () => {}, copiaNova = false }) {
  // nomeSeguro valida o usuário: impede path traversal (ex.: "../../Windows") vindo da nuvem ou do arquivo local.
  const pasta = path.join(pastaDocumentos, 'BN Estoque', nomeSeguro(usuario));
  const arquivo = path.join(pasta, NOME_ARQUIVO);
  let timer = null;
  let ultimoSalvo = null;
  let conferirAnterior = copiaNova;

  /**
   * Na 1ª gravação de uma cópia local nova: se o backup existente tem cortes que a cópia local não tem
   * (ex.: cortes lançados sem internet que nunca subiram), guarda-o como "anterior" antes de sobrescrever.
   */
  function preservarAnterior(cortes) {
    let antigo, conteudo;
    try {
      conteudo = fs.readFileSync(arquivo, 'utf8');
    } catch (e) {
      // Só "não existe" dispensa a cópia. Outro erro (arquivo preso; OneDrive sem internet com o backup só na
      // nuvem, comum no computador recém-formatado) não grava desta vez — senão o backup antigo era sobrescrito
      // sem a cópia "anterior".
      if (e && e.code === 'ENOENT') { conferirAnterior = false; return; }
      throw e;
    }
    try { antigo = JSON.parse(conteudo); } catch { conferirAnterior = false; return; }
    const atuais = new Set(cortes.map((c) => c.id));
    if (antigo && Array.isArray(antigo.cortes) && antigo.cortes.some((c) => c && !atuais.has(c.id))) {
      const carimbo = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      fs.copyFileSync(arquivo, path.join(pasta, `backup-bn-estoque-anterior-${carimbo}.json`));
    }
    // Só depois da cópia: se ela falhou (disco cheio, arquivo preso), a gravação desta vez não acontece e a
    // próxima confere de novo — antes, a próxima sobrescrevia o backup antigo sem guardar a cópia.
    conferirAnterior = false;
  }

  function salvarAgora() {
    if (timer) { clearTimeout(timer); timer = null; }
    try {
      const cortes = obterCortes();
      if (conferirAnterior) preservarAnterior(cortes);
      gravarAtomico(arquivo, montarConteudo(usuario, cortes));
      ultimoSalvo = new Date().toISOString();
    } catch (e) {
      aoErro(e);
    }
    return ultimoSalvo;
  }

  return {
    pasta,
    arquivo,
    agendar() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(salvarAgora, debounceMs);
      timer.unref?.();
    },
    salvarAgora,
    /** Grava pendência (se houver) e para. */
    parar() { if (timer) salvarAgora(); },
    info() {
      if (!ultimoSalvo) {
        try { ultimoSalvo = fs.statSync(arquivo).mtime.toISOString(); } catch { /* ainda não existe */ }
      }
      return { pasta, arquivo, ultimoSalvo };
    },
    exportarPara(destino) {
      gravarAtomico(destino, montarConteudo(usuario, obterCortes()));
      return destino;
    },
  };
}

const invalido = (msg) => new ErroApp(msg, 'BACKUP_INVALIDO');
// Ano fora de 0000–9999 depois do fuso ("0000-01-01T00:00+23:59" = "-000001-..."): a nuvem recusa o corte
// ("Data de alteração inválida") e ele ficava só neste computador, sem nunca subir.
const isoOk = (s) => typeof s === 'string' && s.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(s) && !Number.isNaN(Date.parse(s))
  && /^\d{4}-/.test(new Date(s).toISOString());

/** Lê e valida um arquivo de backup. Retorna {cortes, invalidos, usuario, gerado_em}. */
function lerArquivoBackup(caminho, agora = new Date()) {
  let st;
  try { st = fs.statSync(caminho); } catch { throw invalido('Arquivo não encontrado.'); }
  if (!st.isFile()) throw invalido('Escolha um arquivo de backup.');
  if (st.size > TAMANHO_MAXIMO) throw invalido('Arquivo grande demais para ser um backup do BN ESTOQUE.');
  let obj;
  let bruto;
  try { bruto = fs.readFileSync(caminho, 'utf8'); } catch {
    // Travado por outro programa ou arquivo do OneDrive ainda não baixado (sem internet).
    throw invalido('Não foi possível ler o arquivo (em uso por outro programa ou ainda não baixado do OneDrive). Tente de novo em instantes.');
  }
  // Aberto e salvo no Bloco de Notas (ou outro editor do Windows): pode ganhar o BOM no início — o backup continua bom.
  if (bruto.charCodeAt(0) === 0xfeff) bruto = bruto.slice(1);
  try { obj = JSON.parse(bruto); } catch { throw invalido('O arquivo não é um backup válido (JSON inválido).'); }
  if (!obj || typeof obj !== 'object' || obj.app !== 'controle-cortes') throw invalido('Esse arquivo não é um backup do BN ESTOQUE.');
  if (obj.versao !== VERSAO_BACKUP) throw invalido('Versão de backup não suportada.');
  if (!Array.isArray(obj.cortes)) throw invalido('Backup sem a lista de produtos.');
  if (obj.cortes.length > MAX_CORTES) throw invalido('Backup com produtos demais.');

  const cortes = [];
  const vistos = new Set();
  let invalidos = 0;
  const limiteFuturo = agora.getTime() + 5 * 60_000;
  for (const c of obj.cortes) {
    try {
      if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !REGEX_UUID.test(c.id)) throw invalido('id');
      const id = c.id.toLowerCase();
      if (vistos.has(id)) throw invalido('repetido');
      const campos = validarCampos(c);
      const alterado = isoOk(c.alterado_em) && Date.parse(c.alterado_em) <= limiteFuturo ? new Date(c.alterado_em).toISOString() : agora.toISOString();
      const criado = isoOk(c.criado_em) && Date.parse(c.criado_em) <= limiteFuturo ? new Date(c.criado_em).toISOString() : alterado;
      cortes.push({
        id, ...campos,
        // Nome do perfil (até 40 caracteres na v3; backups antigos com nome maior são cortados, não recusados).
        entrada_por: texto(c.entrada_por, 'entrada por', 200, false).slice(0, 40),
        saida_por: campos.data_saida ? texto(c.saida_por, 'saída por', 200, false).slice(0, 40) : '',
        alterado_por: texto(c.alterado_por, 'alterado por', 200, false).slice(0, 40),
        criado_em: criado, alterado_em: alterado, excluido: 0, rev: null,
      });
      vistos.add(id);
    } catch (e) {
      // Erro que não é de validação (ErroApp) é defeito do programa: no log — senão uma falha assim (ex.: função
      // escondida por uma variável de mesmo nome) aparecia só como "todos os cortes inválidos".
      if (!(e instanceof ErroApp)) console.error('Erro ao ler corte do backup:', e);
      invalidos++;
    }
  }
  return { cortes, invalidos, usuario: typeof obj.usuario === 'string' ? obj.usuario.slice(0, 40) : null, gerado_em: obj.gerado_em || null };
}

module.exports = { criarBackup, lerArquivoBackup, montarConteudo, NOME_ARQUIVO };
