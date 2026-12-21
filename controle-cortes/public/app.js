'use strict';
// Controle de Cortes — interface
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtData = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const fmtNum = (n) => Number(n || 0).toLocaleString('pt-BR');
const fmtReal = (centavos) => (Number(centavos || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const hoje = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const lerValor = (s) => { const t = String(s || '').trim().replace(/\s|R\$/g, ''); const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); return Number.isFinite(n) ? n : NaN; };
const valorParaCampo = (centavos) => (Number(centavos || 0) / 100).toFixed(2).replace('.', ',');
const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

let eu = null;
let abaAtual = 'estoque';

// ---------- API ----------
async function api(caminho, opcoes = {}) {
  const r = await fetch(caminho, {
    method: opcoes.method || 'GET',
    headers: opcoes.body ? { 'Content-Type': 'application/json' } : {},
    body: opcoes.body ? JSON.stringify(opcoes.body) : undefined,
    credentials: 'same-origin',
  });
  const dados = await r.json().catch(() => ({}));
  if (r.status === 401 && !caminho.startsWith('/api/login')) { mostrarLogin(); throw new Error(dados.erro || 'Sessão expirada.'); }
  if (!r.ok) throw new Error(dados.erro || 'Erro de comunicação.');
  return dados;
}

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3000);
}

function ligarForm(form, acao) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const erro = $('[data-erro]', form); const btn = $('button[type=submit]', form);
    erro.textContent = ''; btn.disabled = true;
    try { await acao(Object.fromEntries(new FormData(form)), form); }
    catch (err) { erro.textContent = err.message; }
    finally { btn.disabled = false; }
  });
}

// ---------- Login ----------
function mostrarLogin() {
  eu = null;
  $('#tela-app').hidden = true; $('#tela-login').hidden = false;
  $('#form-login').hidden = false; $('#form-cadastro').hidden = true;
}
$$('[data-trocar]').forEach((b) => b.addEventListener('click', () => {
  const alvo = b.dataset.trocar;
  $('#form-login').hidden = alvo !== 'login'; $('#form-cadastro').hidden = alvo !== 'cadastro';
}));
ligarForm($('#form-login'), async (d, f) => { await api('/api/login', { method: 'POST', body: d }); f.reset(); iniciar(); });
ligarForm($('#form-cadastro'), async (d, f) => { await api('/api/registrar-empresa', { method: 'POST', body: d }); f.reset(); iniciar(); });
$('#btn-sair').addEventListener('click', async () => { await api('/api/logout', { method: 'POST', body: {} }).catch(() => {}); $('#menu').hidden = true; mostrarLogin(); });

async function iniciar() {
  try { eu = await api('/api/eu'); } catch { return mostrarLogin(); }
  $('#tela-login').hidden = true; $('#tela-app').hidden = false;
  $('#nome-empresa').textContent = eu.empresa;
  $('#menu-user').textContent = `${eu.nome} (${eu.usuario})${eu.admin ? ' · administrador' : ''}`;
  $$('[data-admin]').forEach((el) => (el.hidden = !eu.admin));
  carregarClientes();
  irPara('estoque');
}

// ---------- Navegação ----------
const TITULOS = { estoque: 'Estoque', novo: 'Novo corte', saidas: 'Cortes que já saíram', usuarios: 'Usuários', conta: 'Minha conta' };
function irPara(aba) {
  abaAtual = aba;
  $$('.aba').forEach((s) => (s.hidden = s.id !== 'aba-' + aba));
  $$('#abas button').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === aba));
  $('#titulo').textContent = TITULOS[aba];
  $('#menu').hidden = true;
  if (aba === 'estoque') { carregarResumo(); buscarEstoque(); }
  if (aba === 'novo') prepararNovo();
  if (aba === 'saidas') { mostrarRetencao(); buscarSaidas(); }
  if (aba === 'usuarios') carregarUsuarios();
  if (aba === 'conta') prepararConta();
  window.scrollTo(0, 0);
}
$$('[data-aba]').forEach((b) => b.addEventListener('click', () => irPara(b.dataset.aba)));
$('#btn-menu').addEventListener('click', (e) => { e.stopPropagation(); $('#menu').hidden = !$('#menu').hidden; });
document.addEventListener('click', (e) => { if (!$('#menu').contains(e.target)) $('#menu').hidden = true; });

async function carregarClientes() {
  try {
    const l = await api('/api/clientes');
    $('#lista-clientes').innerHTML = l.map((c) => `<option value="${esc(c)}">`).join('');
  } catch {}
}

// ---------- Estoque / pesquisa ----------
async function carregarResumo() {
  try {
    const r = await api('/api/resumo');
    $('#r-cortes').textContent = fmtNum(r.cortes_estoque);
    $('#r-pecas').textContent = fmtNum(r.pecas_estoque);
    $('#r-valor').textContent = fmtReal(r.valor_estoque_centavos);
  } catch {}
}

function itemHtml(c) {
  const saiu = !!c.data_saida;
  return `<button class="item ${saiu ? 'saiu' : ''}" data-id="${c.id}">
    <span><span class="ref">Ref. ${esc(c.referencia)}</span><br><span class="cli">${esc(c.cliente)}</span></span>
    <span class="selo ${saiu ? 'saiu' : 'estoque'}">${saiu ? 'Saiu em ' + fmtData(c.data_saida) : 'Em estoque'}</span>
    <span class="meta">
      <span>Peças: <b>${fmtNum(c.total_pecas)}</b></span>
      <span>Valor/peça: <b>${fmtReal(c.valor_peca_centavos)}</b></span>
      <span>Total: <b>${fmtReal(c.valor_total_centavos)}</b></span>
      <span>Entrada: <b>${fmtData(c.data_entrada)}</b></span>
      ${saiu ? '' : `<span>Há <b>${fmtNum(diasEntre(c.data_entrada, hoje()))}</b> dia(s)</span>`}
    </span>
  </button>`;
}

function desenharLista(el, linhas, vazio) {
  el.innerHTML = linhas.length ? linhas.map(itemHtml).join('') : `<p class="vazio">${vazio}</p>`;
  $$('.item', el).forEach((b) => b.addEventListener('click', () => abrirCorte(Number(b.dataset.id))));
}

let seqBusca = 0;
async function buscarEstoque() {
  const cliente = $('#b-cliente').value.trim(), referencia = $('#b-ref').value.trim();
  const pesquisando = !!(cliente || referencia);
  // Sem pesquisa: mostra só o que está em estoque. Com pesquisa: mostra tudo (inclusive o que já saiu).
  const q = new URLSearchParams({ cliente, referencia, status: pesquisando ? 'todos' : 'estoque' });
  const meu = ++seqBusca;
  try {
    const linhas = await api('/api/cortes?' + q);
    if (meu !== seqBusca) return;
    const est = linhas.filter((c) => !c.data_saida).length;
    $('#info-busca').textContent = pesquisando
      ? `${linhas.length} resultado(s): ${est} em estoque, ${linhas.length - est} já saíram.`
      : `Mostrando todos os cortes em estoque (${linhas.length}). Pesquise por cliente e/ou referência para ver também os que já saíram.`;
    desenharLista($('#lista-estoque'), linhas, pesquisando ? 'Nenhum corte encontrado com essa pesquisa.' : 'Nenhum corte em estoque. Use “Novo corte” para registrar uma entrada.');
  } catch (e) { $('#info-busca').textContent = e.message; }
}
let tBusca;
['#b-cliente', '#b-ref'].forEach((s) => $(s).addEventListener('input', () => { clearTimeout(tBusca); tBusca = setTimeout(buscarEstoque, 250); }));
$('#b-limpar').addEventListener('click', () => { $('#b-cliente').value = ''; $('#b-ref').value = ''; buscarEstoque(); $('#b-cliente').focus(); });

// ---------- Novo corte ----------
function atualizarValorCalc(form) {
  const total = Number(form.total_pecas.value), v = lerValor(form.valor_peca.value);
  $('[data-valor-calc]', form).textContent = total > 0 && v >= 0 && form.valor_peca.value ? `Valor total do corte: ${fmtReal(Math.round(v * 100) * total)}` : '';
}
function prepararNovo() {
  const f = $('#form-corte');
  if (!f.data_entrada.value) f.data_entrada.value = hoje();
  $('#aviso-duplicado').hidden = true;
  f.cliente.focus();
}
const fNovo = $('#form-corte');
['total_pecas', 'valor_peca'].forEach((n) => fNovo[n].addEventListener('input', () => atualizarValorCalc(fNovo)));
let tDup;
['cliente', 'referencia'].forEach((n) => fNovo[n].addEventListener('input', () => {
  clearTimeout(tDup);
  tDup = setTimeout(async () => {
    const cliente = fNovo.cliente.value.trim(), referencia = fNovo.referencia.value.trim();
    const aviso = $('#aviso-duplicado');
    if (!cliente || !referencia) { aviso.hidden = true; return; }
    try {
      const l = await api('/api/cortes?' + new URLSearchParams({ cliente, referencia, status: 'estoque', limite: 5 }));
      const iguais = l.filter((c) => c.cliente.toLowerCase() === cliente.toLowerCase() && c.referencia.toLowerCase() === referencia.toLowerCase());
      aviso.hidden = !iguais.length;
      if (iguais.length) aviso.textContent = `Atenção: já existe corte em estoque com esse cliente e referência (entrada em ${fmtData(iguais[0].data_entrada)}). Você pode salvar mesmo assim.`;
    } catch {}
  }, 400);
}));
ligarForm(fNovo, async (d, f) => {
  const valor = lerValor(d.valor_peca);
  if (!(valor >= 0)) throw new Error('Valor por peça inválido. Ex.: 12,50');
  const c = await api('/api/cortes', { method: 'POST', body: { ...d, total_pecas: Number(d.total_pecas), valor_peca: valor } });
  f.reset(); f.data_entrada.value = hoje(); atualizarValorCalc(f); $('#aviso-duplicado').hidden = true;
  toast(`Entrada registrada: Ref. ${c.referencia} — ${c.cliente}`);
  carregarClientes();
  f.cliente.focus();
});

// ---------- Saídas ----------
function mostrarRetencao() {
  $('#dica-retencao').textContent = eu.retencao_meses > 0
    ? `Aqui ficam os cortes que já saíram. Eles são guardados por ${eu.retencao_meses} meses após a saída e depois apagados automaticamente.`
    : 'Aqui ficam os cortes que já saíram. Eles são guardados para sempre.';
}
function dataApagar(saida) {
  if (!eu.retencao_meses) return null;
  const d = new Date(saida + 'T00:00:00'); d.setMonth(d.getMonth() + eu.retencao_meses);
  return d.toISOString().slice(0, 10);
}
let ultimasSaidas = [];
async function buscarSaidas() {
  const q = new URLSearchParams({ cliente: $('#s-cliente').value.trim(), referencia: $('#s-ref').value.trim(), status: 'saiu', limite: 2000 });
  const meu = ++seqBusca;
  try {
    const l = await api('/api/cortes?' + q);
    if (meu !== seqBusca) return;
    ultimasSaidas = l;
    desenharLista($('#lista-saidas'), l, 'Nenhum corte saiu ainda.');
  } catch (e) { toast(e.message); }
}
let tSaida;
['#s-cliente', '#s-ref'].forEach((s) => $(s).addEventListener('input', () => { clearTimeout(tSaida); tSaida = setTimeout(buscarSaidas, 250); }));
$('#s-csv').addEventListener('click', () => {
  if (!ultimasSaidas.length) return toast('Nada para exportar.');
  const cab = ['Cliente', 'Referência', 'Total de peças', 'Valor por peça', 'Valor total', 'Data de entrada', 'Data de saída', 'Entrada por', 'Baixa por', 'Observação'];
  const cel = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const num = (c) => (Number(c || 0) / 100).toFixed(2).replace('.', ',');
  const linhas = ultimasSaidas.map((c) => [c.cliente, c.referencia, c.total_pecas, num(c.valor_peca_centavos), num(c.valor_total_centavos), fmtData(c.data_entrada), fmtData(c.data_saida), c.entrada_por, c.saida_por, c.observacao].map(cel).join(';'));
  const blob = new Blob(['\ufeff' + [cab.map(cel).join(';'), ...linhas].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `cortes-saidos-${hoje()}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- Detalhe do corte ----------
const dlg = $('#dlg-corte');
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

function recarregarAba() {
  if (abaAtual === 'estoque') { carregarResumo(); buscarEstoque(); }
  if (abaAtual === 'saidas') buscarSaidas();
}

async function abrirCorte(id) {
  let c;
  try { c = await api('/api/cortes/' + id); } catch (e) { return toast(e.message); }
  const saiu = !!c.data_saida;
  const apagar = saiu ? dataApagar(c.data_saida) : null;
  dlg.innerHTML = `<div class="dlg">
    <div class="dlg-topo">
      <div><h2>Ref. ${esc(c.referencia)}</h2><span class="cli">${esc(c.cliente)}</span></div>
      <button class="fechar" data-fechar aria-label="Fechar">×</button>
    </div>
    <span class="selo ${saiu ? 'saiu' : 'estoque'}" style="align-self:flex-start">${saiu ? 'Já saiu em ' + fmtData(c.data_saida) : 'Em estoque'}</span>
    <dl class="dados">
      <div><dt>Total de peças</dt><dd>${fmtNum(c.total_pecas)}</dd></div>
      <div><dt>Valor por peça</dt><dd>${fmtReal(c.valor_peca_centavos)}</dd></div>
      <div class="largo"><dt>Valor total do corte</dt><dd>${fmtReal(c.valor_total_centavos)}</dd></div>
      <div><dt>Data de entrada</dt><dd>${fmtData(c.data_entrada)}</dd></div>
      <div><dt>Data de saída</dt><dd>${saiu ? fmtData(c.data_saida) : '— (ainda está aqui)'}</dd></div>
      <div><dt>Entrada registrada por</dt><dd>${esc(c.entrada_por || '—')}</dd></div>
      <div><dt>${saiu ? 'Baixa dada por' : 'Tempo no estoque'}</dt><dd>${saiu ? esc(c.saida_por || '—') : fmtNum(diasEntre(c.data_entrada, hoje())) + ' dia(s)'}</dd></div>
      ${c.observacao ? `<div class="largo"><dt>Observação</dt><dd>${esc(c.observacao)}</dd></div>` : ''}
      ${apagar ? `<div class="largo"><dt>Será apagado automaticamente em</dt><dd>${fmtData(apagar)}</dd></div>` : ''}
    </dl>
    ${saiu ? '' : `<div class="caixa-baixa">
      <label>Data de saída<input type="date" id="dt-baixa" value="${hoje()}" min="${c.data_entrada}"></label>
      <button class="btn verde" id="btn-baixa">✔ Dar baixa</button>
    </div>`}
    <p class="erro" data-erro></p>
    <div class="botoes">
      <button class="btn" id="btn-editar">✏️ Editar</button>
      ${saiu ? '<button class="btn" id="btn-estornar">↩ Desfazer baixa</button>' : ''}
      ${eu.admin ? '<button class="btn perigo" id="btn-excluir">🗑 Excluir</button>' : ''}
    </div>
  </div>`;
  const erro = $('[data-erro]', dlg);
  const acao = async (fn) => { erro.textContent = ''; try { await fn(); } catch (e) { erro.textContent = e.message; } };
  $('[data-fechar]', dlg).onclick = () => dlg.close();
  if (!saiu) $('#btn-baixa', dlg).onclick = () => acao(async () => {
    await api(`/api/cortes/${id}/baixa`, { method: 'POST', body: { data_saida: $('#dt-baixa', dlg).value } });
    dlg.close(); toast(`Baixa registrada: Ref. ${c.referencia}. Ele foi para a aba Saídas.`); recarregarAba();
  });
  if (saiu) $('#btn-estornar', dlg).onclick = () => acao(async () => {
    if (!confirm('Desfazer a baixa? O corte volta para o estoque.')) return;
    await api(`/api/cortes/${id}/estornar`, { method: 'POST', body: {} });
    dlg.close(); toast('Baixa desfeita. O corte voltou para o estoque.'); recarregarAba();
  });
  if (eu.admin) $('#btn-excluir', dlg).onclick = () => acao(async () => {
    if (!confirm(`Excluir de vez o corte Ref. ${c.referencia} (${c.cliente})? Isso não pode ser desfeito.`)) return;
    await api('/api/cortes/' + id, { method: 'DELETE' });
    dlg.close(); toast('Corte excluído.'); recarregarAba();
  });
  $('#btn-editar', dlg).onclick = () => editarCorte(c);
  if (!dlg.open) dlg.showModal();
}

function editarCorte(c) {
  const saiu = !!c.data_saida;
  dlg.innerHTML = `<form class="dlg form" id="form-editar">
    <div class="dlg-topo"><h2>Editar corte</h2><button type="button" class="fechar" data-fechar aria-label="Fechar">×</button></div>
    <label>Cliente<input name="cliente" list="lista-clientes" required maxlength="120" value="${esc(c.cliente)}"></label>
    <label>Referência<input name="referencia" required maxlength="60" value="${esc(c.referencia)}"></label>
    <div class="linha">
      <label>Total de peças<input name="total_pecas" type="number" min="1" step="1" required value="${c.total_pecas}"></label>
      <label>Valor por peça (R$)<input name="valor_peca" inputmode="decimal" required value="${valorParaCampo(c.valor_peca_centavos)}"></label>
    </div>
    <p class="valor-calc" data-valor-calc></p>
    <div class="linha">
      <label>Data de entrada<input name="data_entrada" type="date" required value="${c.data_entrada}"></label>
      ${saiu ? `<label>Data de saída<input name="data_saida" type="date" required value="${c.data_saida}"></label>` : ''}
    </div>
    <label>Observação<textarea name="observacao" maxlength="500" rows="2">${esc(c.observacao)}</textarea></label>
    <p class="erro" data-erro></p>
    <div class="botoes"><button type="button" class="btn" data-voltar>Cancelar</button><button class="btn primario" type="submit">Salvar</button></div>
  </form>`;
  const f = $('#form-editar', dlg);
  ['total_pecas', 'valor_peca'].forEach((n) => f[n].addEventListener('input', () => atualizarValorCalc(f)));
  atualizarValorCalc(f);
  $('[data-fechar]', dlg).onclick = () => dlg.close();
  $('[data-voltar]', dlg).onclick = () => abrirCorte(c.id);
  ligarForm(f, async (d) => {
    const valor = lerValor(d.valor_peca);
    if (!(valor >= 0)) throw new Error('Valor por peça inválido. Ex.: 12,50');
    await api('/api/cortes/' + c.id, { method: 'PUT', body: { ...d, total_pecas: Number(d.total_pecas), valor_peca: valor } });
    toast('Corte atualizado.'); recarregarAba(); carregarClientes(); abrirCorte(c.id);
  });
}

// ---------- Usuários ----------
async function carregarUsuarios() {
  const el = $('#lista-usuarios');
  try {
    const l = await api('/api/usuarios');
    el.innerHTML = l.map((u) => `<div class="pessoa ${u.ativo ? '' : 'inativo'}" data-id="${u.id}">
      <div><strong>${esc(u.nome)}</strong> <span class="dica">@${esc(u.usuario)}${u.admin ? ' · administrador' : ''}${u.ativo ? '' : ' · desativado'}</span></div>
      ${u.usuario.toLowerCase() === eu.usuario.toLowerCase() ? '<span class="dica">(você)</span>' : `<div class="acoes">
        <button class="btn" data-a="senha">Nova senha</button>
        <button class="btn" data-a="admin">${u.admin ? 'Tirar admin' : 'Tornar admin'}</button>
        <button class="btn" data-a="ativo">${u.ativo ? 'Desativar' : 'Reativar'}</button>
        <button class="btn perigo" data-a="remover">Remover</button>
      </div>`}
    </div>`).join('');
    $$('.pessoa [data-a]', el).forEach((b) => b.addEventListener('click', async () => {
      const div = b.closest('.pessoa'); const id = div.dataset.id; const u = l.find((x) => String(x.id) === id);
      try {
        if (b.dataset.a === 'senha') {
          const s = prompt(`Nova senha para ${u.nome} (mín. 6 caracteres):`);
          if (!s) return;
          await api('/api/usuarios/' + id, { method: 'PUT', body: { senha: s } }); toast('Senha alterada.');
        } else if (b.dataset.a === 'admin') {
          await api('/api/usuarios/' + id, { method: 'PUT', body: { admin: !u.admin } });
        } else if (b.dataset.a === 'ativo') {
          await api('/api/usuarios/' + id, { method: 'PUT', body: { ativo: !u.ativo } });
        } else if (b.dataset.a === 'remover') {
          if (!confirm(`Remover ${u.nome}? Os cortes registrados por essa pessoa continuam salvos.`)) return;
          await api('/api/usuarios/' + id, { method: 'DELETE' }); toast('Usuário removido.');
        }
        carregarUsuarios();
      } catch (e) { toast(e.message); }
    }));
  } catch (e) { el.innerHTML = `<p class="vazio">${esc(e.message)}</p>`; }
}
ligarForm($('#form-usuario'), async (d, f) => {
  await api('/api/usuarios', { method: 'POST', body: { ...d, admin: !!d.admin } });
  f.reset(); toast('Pessoa cadastrada. Ela já pode entrar com o usuário e a senha.'); carregarUsuarios();
});

// ---------- Conta ----------
function prepararConta() {
  const f = $('#form-config');
  f.empresa.value = eu.empresa; f.retencao_meses.value = String(eu.retencao_meses);
}
ligarForm($('#form-senha'), async (d, f) => { await api('/api/minha-senha', { method: 'POST', body: d }); f.reset(); toast('Senha alterada.'); });
ligarForm($('#form-config'), async (d) => {
  const meses = Number(d.retencao_meses);
  if (meses && (eu.retencao_meses === 0 || meses < eu.retencao_meses) && !confirm(`Ao reduzir o prazo, cortes que saíram há mais de ${meses} meses serão apagados agora. Continuar?`)) return;
  await api('/api/config', { method: 'PUT', body: { empresa: d.empresa, retencao_meses: meses } });
  eu.retencao_meses = meses; eu.empresa = d.empresa.trim(); $('#nome-empresa').textContent = eu.empresa;
  toast('Configurações salvas.');
});

iniciar();
