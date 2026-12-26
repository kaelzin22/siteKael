'use strict';
// Utilidades da nuvem: erros HTTP, leitura de corpo, datas no fuso do Brasil, validações.

const FUSO = 'America/Sao_Paulo';

class ErroHttp extends Error {
  /** `dados`: campos extras enviados junto com {erro, codigo} (ex.: pedido_id, tentativas_restantes). */
  constructor(status, mensagem, codigo, dados) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo || 'ERRO';
    if (dados && typeof dados === 'object') this.dados = dados;
  }
}
const falha = (status, mensagem, codigo, dados) => { throw new ErroHttp(status, mensagem, codigo, dados); };

function enviarJson(res, status, dados) {
  const corpo = JSON.stringify(dados);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(corpo),
  });
  res.end(corpo);
}

/** Página HTML (links dos e-mails): sem scripts, sem quadros, sem mandar o endereço (que tem o token) para ninguém. */
function enviarHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'Content-Length': Buffer.byteLength(html),
  });
  res.end(html);
}

/** Lê um corpo pequeno de formulário (application/x-www-form-urlencoded) → URLSearchParams. */
function lerFormulario(req, limiteBytes = 2048) {
  return new Promise((resolve, reject) => {
    let tamanho = 0;
    let cancelado = false;
    const partes = [];
    req.on('data', (pedaco) => {
      if (cancelado) return;
      tamanho += pedaco.length;
      if (tamanho > limiteBytes) { cancelado = true; reject(new ErroHttp(413, 'Dados grandes demais.', 'CORPO_GRANDE')); req.resume(); return; }
      partes.push(pedaco);
    });
    req.on('end', () => { if (!cancelado) resolve(new URLSearchParams(Buffer.concat(partes).toString('utf8'))); });
    req.on('error', () => reject(new ErroHttp(400, 'Pedido interrompido antes do fim.', 'DADOS_INVALIDOS')));
  });
}

/** Lê o corpo JSON respeitando o limite de bytes. Corpo vazio = {}. */
function lerCorpo(req, limiteBytes) {
  return new Promise((resolve, reject) => {
    const declarado = Number(req.headers['content-length']);
    if (Number.isFinite(declarado) && declarado > limiteBytes) {
      reject(new ErroHttp(413, 'Dados grandes demais.', 'CORPO_GRANDE'));
      req.resume();
      return;
    }
    let tamanho = 0;
    let cancelado = false;
    const partes = [];
    req.on('data', (pedaco) => {
      if (cancelado) return;
      tamanho += pedaco.length;
      if (tamanho > limiteBytes) {
        cancelado = true;
        reject(new ErroHttp(413, 'Dados grandes demais.', 'CORPO_GRANDE'));
        req.resume();
        return;
      }
      partes.push(pedaco);
    });
    req.on('end', () => {
      if (cancelado) return;
      if (!partes.length) return resolve({});
      try {
        const obj = JSON.parse(Buffer.concat(partes).toString('utf8'));
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
          return reject(new ErroHttp(400, 'Corpo deve ser um objeto JSON.', 'JSON_INVALIDO'));
        }
        resolve(obj);
      } catch {
        reject(new ErroHttp(400, 'JSON inválido.', 'JSON_INVALIDO'));
      }
    });
    // Conexão caída no meio do corpo (cliente desistiu, rede caiu, prazo de 30 s): não é erro do servidor — sem isto
    // cada pedido interrompido (qualquer um, sem login) ia para o log como "Erro interno" com a pilha inteira.
    req.on('error', () => reject(new ErroHttp(400, 'Pedido interrompido antes do fim.', 'DADOS_INVALIDOS')));
  });
}

// ---------- datas ----------
const formatoData = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });

/** 'YYYY-MM-DD' do dia atual no Brasil. */
const hojeBrasil = (agora = new Date()) => formatoData.format(agora);

// Mês/dia fora do intervalo ("2026-13-01", "2026-12-32") é "Invalid Date": toISOString() lançaria RangeError (erro
// interno / "Erro inesperado") em vez de recusar o campo.
const dataValida = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** Soma meses a uma data 'YYYY-MM-DD' (31/01 + 1 mês = 28 ou 29/02). */
function somarMeses(data, meses) {
  const [a, m, d] = data.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimoDia));
  return alvo.toISOString().slice(0, 10);
}

function somarDias(data, dias) {
  const d = new Date(data + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Fim do dia (23:59:59) de uma data no horário de Brasília (UTC-3, sem horário de verão). */
const fimDoDiaBrasil = (data) => new Date(`${data}T23:59:59-03:00`);

/** Dias de `de` até `ate` (datas 'YYYY-MM-DD'); negativo se `ate` já passou. */
const diasEntre = (de, ate) => Math.round((Date.parse(ate + 'T00:00:00Z') - Date.parse(de + 'T00:00:00Z')) / 86400_000);

// O fuso pode tirar o ano de 0000–9999 ("0000-01-01T00:00+23:59" = "-000001-12-31T00:01Z"): gravado assim, o
// mesmo corte era recusado ("Data de alteração inválida") quando o computador o mandava de volta.
const isoValido = (s) => typeof s === 'string' && s.length <= 40
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/.test(s)
  && !Number.isNaN(Date.parse(s)) && /^\d{4}-/.test(new Date(s).toISOString());

// ---------- textos ----------
const limpar = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function texto(valor, nomeCampo, { min = 0, max }) {
  if (valor == null) valor = '';
  if (typeof valor !== 'string') falha(400, `Campo "${nomeCampo}" inválido.`, 'DADOS_INVALIDOS');
  const t = valor.replace(/\s+/g, ' ').trim();
  // Só caracteres invisíveis (espaço de largura zero, marcas de direção...) também conta como vazio.
  if (t.length < min || (min > 0 && !t.replace(/[\p{Cf}\p{Z}\s]/gu, ''))) falha(400, `Informe ${nomeCampo}.`, 'DADOS_INVALIDOS');
  if (t.length > max) falha(400, `Campo "${nomeCampo}" muito longo (máximo ${max}).`, 'DADOS_INVALIDOS');
  return t;
}

const REGEX_USUARIO = /^[A-Za-z0-9._-]{3,40}$/;
function validarUsuario(usuario) {
  if (typeof usuario !== 'string' || !REGEX_USUARIO.test(usuario)) {
    falha(400, 'Usuário deve ter de 3 a 40 caracteres (letras, números, ponto, hífen ou _).', 'DADOS_INVALIDOS');
  }
  return usuario;
}
function validarSenha(senha) {
  if (typeof senha !== 'string' || senha.length < 6) falha(400, 'A senha precisa ter pelo menos 6 caracteres.', 'DADOS_INVALIDOS');
  if (senha.length > 200) falha(400, 'Senha longa demais.', 'DADOS_INVALIDOS');
  return senha;
}
// Nome e sistema do computador vêm do app (e de quem quiser mandar qualquer coisa): sem caracteres de controle nem
// invisíveis (vão para o e-mail de aprovação e para a página do link — lá sempre escapados).
const textoAparelho = (v, max) => limpar(typeof v === 'string' ? v.normalize('NFC').replace(/[\p{Cc}\p{Cf}<>]/gu, '') : '', max);
function validarDevice(deviceId, deviceNome, deviceSo) {
  if (typeof deviceId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(deviceId)) {
    falha(400, 'Identificação do computador inválida.', 'DADOS_INVALIDOS');
  }
  const nome = textoAparelho(deviceNome, 80) || 'Computador';
  return { deviceId, deviceNome: nome, deviceSo: textoAparelho(deviceSo, 60) };
}

// ---------- e-mail ----------
// Simples de propósito (sem regex com retrocesso): local@dominio.tld, sem espaços nem caracteres que quebrem cabeçalho.
function validarEmail(email) {
  const e = typeof email === 'string' ? email.trim() : '';
  const at = e.lastIndexOf('@');
  const local = e.slice(0, at);
  const dominio = e.slice(at + 1).toLowerCase();
  const ok = e.length <= 254 && at > 0 && local.length <= 64 && /^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+$/.test(local)
    && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..')
    && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dominio) && dominio.length <= 253 && /\.[a-z]{2,}$/.test(dominio)
    && !dominio.split('.').some((p) => !p || p.startsWith('-') || p.endsWith('-'));
  if (!ok) falha(400, 'E-mail inválido. Confira e digite de novo.', 'EMAIL_INVALIDO');
  return `${local}@${dominio}`;
}
/** "bruno@gmail.com" → "b***@gmail.com" (mostra só a 1ª letra e o domínio). */
function mascararEmail(email) {
  if (typeof email !== 'string' || !email.includes('@')) return null;
  const at = email.lastIndexOf('@');
  return `${email.slice(0, 1)}***@${email.slice(at + 1)}`;
}

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------- limite de tentativas (memória) ----------
/**
 * Janela fixa por chave (ex.: rota+IP). Retorna função que conta e lança 429 quando passa do limite.
 * `contar.conferir(chave)` só lança se a chave já passou do limite (sem contar); `contar.devolver(chave)`
 * desfaz uma contagem. Para limitar só as tentativas ERRADAS de uma conferência assíncrona (scrypt), conte
 * ANTES de conferir e devolva se deu certo — contar depois deixaria pedidos simultâneos passarem todos.
 */
function criarLimitador({ maximo, janelaMs }) {
  const mapa = new Map();
  let ultimaLimpeza = Date.now();
  const excedeu = () => falha(429, 'Muitas tentativas. Aguarde alguns minutos e tente de novo.', 'MUITAS_TENTATIVAS');
  const atual = (chave) => {
    const agora = Date.now();
    if (agora - ultimaLimpeza > janelaMs) {
      for (const [k, v] of mapa) if (agora - v.desde > janelaMs) mapa.delete(k);
      ultimaLimpeza = agora;
    }
    let t = mapa.get(chave);
    if (!t || agora - t.desde > janelaMs) { t = { n: 0, desde: agora }; mapa.set(chave, t); }
    return t;
  };
  /** Conta e devolve a "ficha" da janela (para `devolver`). */
  function contar(chave) {
    const t = atual(chave);
    t.n++;
    if (t.n > maximo) excedeu();
    return t;
  }
  contar.conferir = (chave) => { if (atual(chave).n >= maximo) excedeu(); };
  /**
   * Desfaz uma contagem (tentativa contada antes de saber o resultado e que acabou não sendo erro). Com a `ficha`
   * de `contar`, só desconta se ainda for a mesma janela: senão um login certo contado no fim de uma janela e
   * terminado já na seguinte apagaria uma senha errada da janela nova (rajada de logins certos na virada = limite furado).
   */
  contar.devolver = (chave, ficha) => {
    const t = mapa.get(chave);
    if (t && t.n > 0 && (ficha === undefined || t === ficha)) t.n--;
  };
  return contar;
}

module.exports = {
  FUSO, ErroHttp, falha, enviarJson, enviarHtml, lerCorpo, lerFormulario, validarEmail, mascararEmail,
  hojeBrasil, dataValida, somarMeses, somarDias, fimDoDiaBrasil, diasEntre, isoValido,
  limpar, texto, validarUsuario, validarSenha, validarDevice, REGEX_UUID, criarLimitador,
};
