# Controle de Cortes — Arquitetura (v2: app de computador + nuvem)

Este documento é o **contrato** entre as partes do sistema. Quem mudar uma interface aqui descrita
deve atualizar este arquivo.

## Visão geral

```
┌──────────────── Computador do cliente (Electron) ────────────────┐
│  renderer (tela)  ⇄  preload (window.cc)  ⇄  main (Node)          │
│                                             ├─ banco local (JSON) │
│                                             ├─ backup automático  │
│                                             ├─ licença (offline)  │
│                                             └─ sincronização ─────┼──► Nuvem (Node + SQLite)
└───────────────────────────────────────────────────────────────────┘        ├─ contas, perfis, aparelhos
                                                                              ├─ cortes (fonte da verdade)
                                                                              ├─ assinatura / pagamento (Asaas)
                                                                              └─ painel admin (clientes)
```

- **Nuvem é a fonte da verdade.** O app guarda uma cópia local para funcionar offline e sincroniza.
- **Offline**: o app abre e funciona com a cópia local, desde que exista uma **licença válida** guardada
  (assinada pela nuvem, válida até o fim do período pago + 3 dias de tolerância). Alterações feitas
  offline ficam numa fila ("outbox") e sobem quando a internet voltar.
- **Backup**: a cada alteração o app grava `Documentos/ControleCortes/<usuario>/backup-controle-cortes.json`.
  Nas configurações: "Baixar backup" (salvar cópia onde quiser) e "Carregar backup" (restaurar).

## Pastas

```
controle-cortes/
  ARQUITETURA.md
  nuvem/            servidor da nuvem (Node 22+, sem dependências): server.js, lib/*.js, test/*.js
  desktop/          app Electron
    package.json
    main.js         processo principal
    preload.js      expõe window.cc (contextBridge)
    lib/            store.js, sync.js, licenca.js, backup.js, api.js (cliente HTTP da nuvem)
    renderer/       index.html, app.js, style.css, icons (SVG inline)  ← FRONT-END
    renderer/mock-cc.js   implementação falsa de window.cc para testar a tela no navegador
```

## Conceitos

- **Conta** (= empresa cliente, quem paga a mensalidade). Tem `status_assinatura`:
  `pendente` | `ativa` | `atrasada` | `cancelada` e `pago_ate` (data).
- **Perfil** (= usuário que entra no app). Cada conta tem **no máximo 2 perfis**.
  Campos: `nome`, `usuario` (único global, 3–40, `[A-Za-z0-9._-]`), senha (scrypt).
  O primeiro perfil criado é o **dono** da conta.
- **Aparelho** (computador). Cada conta pode ter **no máximo 3 aparelhos** conectados.
  Identificado por `device_id` (UUID gerado na 1ª execução) + nome do computador.
- **Admin do sistema** (o dono do software): perfil com `super_admin = 1`, não pertence a conta paga,
  ignora pagamento, vê a aba **Clientes**. Criado automaticamente na 1ª execução da nuvem a partir de
  `ADMIN_USUARIO` / `ADMIN_SENHA` (padrão de desenvolvimento: `mickael2254` / `mickael2254` — trocar em produção).

### Corte
| campo | tipo | obs |
|---|---|---|
| id | string UUID | gerado no app (permite criar offline) |
| cliente | string ≤120 | |
| referencia | string ≤60 | |
| total_pecas | inteiro > 0 | |
| valor_peca_centavos | inteiro ≥ 0 | |
| data_entrada | `YYYY-MM-DD` | |
| data_saida | `YYYY-MM-DD` ou null | null = em estoque |
| observacao | string ≤500 | |
| entrada_por / saida_por | nome do perfil | |
| criado_em / alterado_em | ISO datetime | |
| excluido | 0/1 | lápide para sincronizar exclusão |
| rev | inteiro | versão atribuída pela nuvem (ordem global por conta) |

**Retenção**: cortes com `data_saida` há mais de **12 meses** são apagados (na nuvem e no local).
Lápides (`excluido=1`) são removidas após 13 meses. Se um aparelho ficar tanto tempo sem sincronizar
que o `rev` dele seja menor que o menor `rev` ainda guardado, a nuvem responde `reset: true` e o app
baixa tudo de novo.

**Tamanho**: ~250 bytes por corte. 15 contas × 20 mil cortes ≈ 75 MB. Cabe em qualquer servidor pequeno.

## API da nuvem (HTTP JSON, prefixo `/v1`)

Autenticação: `Authorization: Bearer <access_token>`. Access token curto (15 min, HMAC-SHA256 assinado
pela nuvem). Refresh token longo (opaco, 60 dias, guardado em hash na nuvem, rotacionado a cada uso;
reutilização de refresh token antigo revoga a sessão inteira).
Erros: `{ "erro": "mensagem em português", "codigo": "CODIGO" }`.

| Método e rota | Corpo / resposta |
|---|---|
| `POST /v1/registrar` | `{nome, usuario, senha, device_id, device_nome}` → cria conta (`pendente`) + perfil dono + aparelho. Resposta = **Sessão** |
| `POST /v1/entrar` | `{usuario, senha, device_id, device_nome}` → **Sessão**. Falha `LIMITE_APARELHOS` se já há 3 aparelhos e este não é um deles |
| `POST /v1/renovar` | `{refresh_token, device_id}` → **Sessão** |
| `POST /v1/sair` | revoga o refresh token atual |
| `GET /v1/eu` | `{perfil, conta, licenca}` |
| `PUT /v1/perfil` | `{nome?}` |
| `POST /v1/perfil/senha` | `{atual, nova}` (revoga outras sessões do perfil) |
| `POST /v1/perfis` | (dono da conta) `{nome, usuario, senha}` → cria 2º perfil. Falha `LIMITE_PERFIS` |
| `GET /v1/aparelhos` / `DELETE /v1/aparelhos/:id` | listar / desconectar computador da conta |
| `GET /v1/sync?desde=<rev>` | `{cortes:[...], rev_atual, reset}` (inclui lápides). **Exige licença ativa** (`402 ASSINATURA_INATIVA`) |
| `POST /v1/sync` | `{mudancas:[corte,...]}` → `{aplicadas:[{id, rev}], rev_atual}`. Última escrita vence. Exige licença ativa |
| `GET /v1/pagamento` | `{status, pago_ate, valor_centavos, cobranca_atual}` |
| `POST /v1/pagamento` | `{forma: "PIX" \| "BOLETO", cpf_cnpj, nome}` → `{cobranca_id, forma, valor_centavos, vencimento, pix_copia_cola?, pix_qrcode_base64?, boleto_url?, linha_digitavel?, modo_teste}` |
| `POST /v1/webhooks/asaas` | chamado pelo Asaas. Valida header `asaas-access-token` = `ASAAS_WEBHOOK_TOKEN`. `PAYMENT_RECEIVED`/`PAYMENT_CONFIRMED` → conta `ativa`, `pago_ate += 1 mês` |
| `GET /v1/admin/clientes` | (super admin) lista contas: nome do dono, usuários, status, pago_ate, aparelhos, nº de cortes, último acesso |
| `PUT /v1/admin/clientes/:conta_id` | (super admin) `{status?, pago_ate?, observacao?}` — liberar/bloquear manualmente |

**Sessão** = `{access_token, refresh_token, perfil:{id,nome,usuario,dono,super_admin}, conta:{id,status,pago_ate}, licenca}`

**Licença** = token `base64url(payload).base64url(assinatura Ed25519)`, payload
`{conta_id, perfil_id, device_id, status, valido_ate (ISO), emitido_em (ISO)}`.
`valido_ate = pago_ate + 3 dias` (super admin: +30 dias a partir de agora; conta pendente: já expirada).
O app tem a **chave pública** embutida e verifica a licença offline; também guarda o maior horário já
visto para detectar relógio atrasado de propósito. Chave privada só na nuvem (`LICENCA_CHAVE_PRIVADA`,
PEM; em desenvolvimento é gerada em `nuvem/dados/licenca-*.pem`).

Pagamento: se `ASAAS_API_KEY` não estiver definida, `POST /v1/pagamento` funciona em **modo teste**
(gera Pix/boleto falsos, `modo_teste: true`) e o admin libera a conta manualmente pela aba Clientes.
Com a chave definida, usa `ASAAS_BASE_URL` (padrão sandbox `https://api-sandbox.asaas.com/v3`).
Valor da mensalidade: `MENSALIDADE_CENTAVOS` (padrão 4990).

## Ponte do app: `window.cc` (preload → renderer)

Todas as funções retornam Promise. Erros são rejeitados com `Error` cuja `message` está em português
e que tem `.codigo` (ex.: `SENHA_INCORRETA`, `SEM_INTERNET`, `LIMITE_PERFIS`, `ASSINATURA_INATIVA`).

### Tela inicial (antes do login)
- `cc.perfisSalvos()` → `[{usuario, nome, manterConectado}]` perfis já usados neste computador (círculos).
- `cc.registrar({nome, usuario, senha})` → `EstadoLogin`. (Confirmação de senha é validada na tela.)
- `cc.entrar({usuario, senha, manterConectado})` → `EstadoLogin`. Funciona offline se o perfil já
  entrou neste computador antes (senha conferida contra hash local scrypt).
- `cc.entrarAutomatico(usuario)` → `EstadoLogin` se "manter conectado" estava ligado; senão rejeita `PRECISA_SENHA`.
- `cc.removerPerfilDoComputador({usuario, senha})` → apaga dados locais desse perfil (pede senha).
- `cc.definirManterConectado({usuario, valor})`.

`EstadoLogin` = `{perfil:{nome,usuario,dono,super_admin}, conta:{status,pago_ate}, licencaValida:boolean, precisaPagar:boolean, offline:boolean}`

### Depois do login
- `cc.sair()`
- `cc.cortes.criar({cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, observacao})` → corte
- `cc.cortes.editar(id, campos)` → corte
- `cc.cortes.darBaixa(id, data_saida)` → corte
- `cc.cortes.desfazerBaixa(id)` → corte
- `cc.cortes.excluir(id)`
- `cc.cortes.pesquisar({cliente, referencia, status: 'todos'|'estoque'|'saiu', limite})` → corte[] (busca sem acento/maiúscula)
- `cc.cortes.ultimosMovimentos({limite})` → `[{tipo:'entrada'|'saida', data, corte}]` (mais recentes primeiro)
- `cc.estoque.resumo()` → `{cortes, pecas, valor_centavos, porCliente:[{cliente, cortes, pecas, valor_centavos}]}`
- `cc.estoque.listar({cliente?})` → cortes em estoque
- `cc.clientes()` → nomes de clientes já usados (autocompletar)
- `cc.perfil.mudarNome(nome)`, `cc.perfil.mudarSenha({atual, nova})`
- `cc.perfil.criarSegundo({nome, usuario, senha})` (só dono; máx. 2 perfis)
- `cc.backup.info()` → `{pasta, arquivo, ultimoSalvo}`; `cc.backup.baixar()` (abre "Salvar como");
  `cc.backup.carregar()` (abre "Abrir arquivo", valida e restaura, depois sincroniza); `cc.backup.abrirPasta()`
- `cc.sync.estado()` → `{online, pendentes, ultimaSync}`; `cc.sync.agora()`; evento `cc.on('sync', fn)`
- `cc.pagamento.estado()`, `cc.pagamento.gerar({forma, cpf_cnpj, nome})` → mesma resposta da API
- `cc.aparelhos.listar()`, `cc.aparelhos.remover(id)`
- `cc.admin.clientes()`, `cc.admin.atualizarCliente(conta_id, campos)` (só super admin)

## Telas (front-end)

Foco: **computador/notebook** (largura mínima 1024 px). Cores: fundo `#eef2f7`, destaque/cards fortes
`#0b1320`, variações mais claras desse azul-noite para outros elementos. Ícones **SVG de traço preto,
simples** (nada de emoji), sempre com o nome escrito ao lado.

1. **Inicial**: se não há perfis salvos → tela de **Registro** (nome, usuário, senha, confirmar senha;
   link "Já tenho conta"). Se há → **círculos com iniciais + nome** de cada perfil e um círculo **"+"**
   (criar/entrar com outro perfil). Clicar no círculo → pede **só a senha** + caixinha
   **"Manter conectado"**. **Engrenagem** no canto superior → gerenciar perfis deste computador
   (desligar "manter conectado", remover perfil — pede senha).
2. **Pagamento** (após registro ou se a assinatura não estiver ativa): escolher **Pix** ou **Boleto**,
   CPF/CNPJ, gerar cobrança, mostrar copia-e-cola / linha digitável. Aviso "modo teste".
3. **App** — barra superior: à esquerda **círculo do perfil + nome pequeno** (clique → menu com "Sair");
   abas com ícone + nome: **Home** (casa), **Pesquisa** (lupa), **Estoque** (caixa), **Clientes**
   (só super admin); à direita **engrenagem** (Configurações) e indicador de sincronização.
   - **Home**: formulário grande de registro de corte em cima; embaixo **últimos lançamentos e
     retiradas** em linhas, com seta "mostrar mais".
   - **Pesquisa**: campos Cliente + Referência; resultados com status (Em estoque / Saiu em dd/mm/aaaa),
     data de entrada; abrir corte → dar baixa, editar, desfazer baixa, excluir.
   - **Estoque**: cards (cortes, peças, valor em estoque); painel expansível **por cliente**
     (selecionar cliente → totais dele); lista dos cortes em estoque.
   - **Clientes** (super admin): todas as contas, status de pagamento, liberar/bloquear.
   - **Configurações** (engrenagem): Perfil (mudar nome, mudar senha com senha atual), 2º perfil,
     Backup (pasta, último salvo, baixar, carregar), Computadores conectados, Assinatura.

## Detalhes de implementação (back-end) — complementos ao contrato

Tudo acima continua valendo; abaixo, o que a implementação **acrescentou** (campos extras não quebram quem
os ignora) e decisões que não estavam escritas.

### Nuvem
- Código: `nuvem/server.js` → `nuvem/lib/app.js` (rotas) + `auth.js`, `contas.js`, `sync.js`, `pagamento.js`,
  `pagamento/asaas.js`, `admin.js`, `db.js` (SQLite em `DATA_DIR/nuvem.db`), `util.js`.
- **Sessão** traz também `access_expira_em` (ISO) e `conta.licenca_ativa` (bool, decisão do servidor).
- `GET /v1/perfis` → lista os perfis da conta (`[{id,nome,usuario,dono,super_admin}]`).
- `GET /v1/aparelhos` → `[{id, nome, criado_em, ultimo_acesso, este}]` (`este` = o computador que chamou).
  O `id` é o id interno do aparelho (UUID), usado no `DELETE`. Desconectar apaga as sessões dele na hora.
- `GET /v1/sync?desde=N` → também `mais: boolean`. Páginas de até 2000 cortes ordenados por `rev`; com
  `mais: true` o `rev_atual` é o último rev entregue e o app pede de novo. Resposta com `reset: true` vem
  sempre completa (sem paginação). `reset = desde < rev_minimo` da conta.
- `POST /v1/sync` → `{aplicadas:[{id, rev, ignorada?, atual?}], rejeitadas:[{id, erro, codigo}], rev_atual}`.
  `ignorada: true` = a nuvem já tinha versão mais nova (ou o corte foi excluído); `atual` traz a versão que
  vale, para o app corrigir a cópia local. Itens inválidos vão para `rejeitadas` (o resto do lote é aplicado).
  **Exclusão sempre vence** e é definitiva (lápide), mesmo com `alterado_em` mais antigo. `alterado_em` no
  futuro (> 5 min) é trocado pelo horário do servidor. Ids de corte são isolados por conta (chave
  `(conta_id, id)`): o mesmo UUID em outra conta é outro registro, nunca sobrescreve.
- `GET /v1/pagamento` → também `modo_teste`. Cobrança: Pix vence amanhã, boleto em 3 dias.
  CPF/CNPJ validados (dígitos verificadores). Super admin recebe `400 NAO_PRECISA_PAGAR`.
- Licença ativa no servidor = conta interna (admin) **ou** status `ativa`/`atrasada` com
  `hoje (Brasil) <= pago_ate + 3 dias`. `cancelada`/`pendente` bloqueiam na hora.
- `PUT /v1/admin/clientes/:id` com `status: 'ativa'` e sem `pago_ate` futuro → libera por 1 mês a partir de hoje.
  `GET /v1/admin/clientes` → `[{conta_id, nome, usuario_dono, usuarios:[{nome,usuario,dono}], status, pago_ate,
  licenca_ativa, observacao, aparelhos, cortes, criado_em, ultimo_acesso}]` (sem a conta interna do admin).
- Rotina a cada 6 h (e ao iniciar): retenção de cortes/lápides, conta `ativa` vencida → `atrasada`, limpa
  sessões expiradas.
- Refresh token reapresentado até 30 s depois de rotacionado é aceito (resposta perdida na rede);
  depois disso revoga a família (`SESSAO_REVOGADA`). Refresh usado de outro `device_id` também revoga.
- Códigos de erro: `DADOS_INVALIDOS`, `JSON_INVALIDO`, `CORPO_GRANDE` (413), `USUARIO_EXISTE` (409),
  `SENHA_INCORRETA`, `NAO_AUTENTICADO`, `SESSAO_INVALIDA`, `SESSAO_REVOGADA` (401), `ASSINATURA_INATIVA` (402),
  `LIMITE_APARELHOS`, `LIMITE_PERFIS`, `PROIBIDO` (403), `NAO_ENCONTRADO` (404), `METODO_INVALIDO` (405),
  `MUITAS_TENTATIVAS` (429), `ERRO_PAGAMENTO` (502), `NAO_PRECISA_PAGAR`, `NAO_AUTORIZADO` (webhook), `ERRO_INTERNO`.
- Variáveis: `PORT` (3000), `DATA_DIR` (`nuvem/dados`), `ADMIN_USUARIO`/`ADMIN_SENHA` (padrão de dev
  `mickael2254`, com aviso no console), `MENSALIDADE_CENTAVOS` (4990), `ASAAS_API_KEY`, `ASAAS_BASE_URL`,
  `ASAAS_WEBHOOK_TOKEN`, `SEGREDO_TOKENS`, `LICENCA_CHAVE_PRIVADA`, `CONFIAR_PROXY=1` (atrás de proxy reverso).
- Rodar: `cd nuvem && npm start`. Testes: `cd nuvem && npm test` (`node --no-warnings --test test/*.test.js`;
  o Node 22 não aceita só o nome da pasta).

### App (Electron)
- `main.js` só cuida de janela/segurança/IPC; toda a lógica está em `lib/nucleo.js` (testável sem Electron),
  usando `store.js` (JSON por perfil), `sync.js`, `backup.js`, `api.js`, `corte.js` (validações), `config.js`.
- Erros: `preload.js` monta `window.cc` dentro da página (`contextBridge.executeInMainWorld`), porque um
  `Error` que atravessa o contextBridge perde o `.codigo`. Assim todo erro chega como `Error` com `.message`
  e `.codigo`. Códigos locais extras: `NAO_AUTENTICADO` (nenhum perfil logado), `PRECISA_SENHA`,
  `SESSAO_EXPIRADA` (precisa entrar de novo com senha), `BACKUP_INVALIDO`, `NAO_ENCONTRADO`.
- **Novo**: `cc.estadoLogin()` → `EstadoLogin` atualizado (consulta a nuvem se houver internet). Use depois do
  pagamento para saber se já liberou.
- Evento `sync` e `cc.sync.estado()` → `{online, pendentes, ultimaSync, sincronizando, erro, recebidos,
  licencaValida, precisaPagar}`. `recebidos > 0` = chegaram cortes de outro computador (recarregar a tela).
  Enquanto `precisaPagar`, a cada rodada (30 s) o app pergunta à nuvem se o pagamento caiu.
- `cc.cortes.darBaixa(id)` sem data usa hoje. `cc.cortes.excluir` → `{ok:true}`.
- `cc.backup.baixar()` → `{arquivo}` ou `{cancelado:true}`; `cc.backup.carregar()` →
  `{importados, ignorados, invalidos}` ou `{cancelado:true}` (entra o que não existe ou é mais novo; sobe para a
  nuvem pela sincronização). `cc.backup.abrirPasta()` grava o backup e abre a pasta.
- `cc.sair()` só fecha o perfil neste computador (o refresh token continua guardado, cifrado com safeStorage,
  para o perfil conseguir sincronizar depois de um login offline). "Manter conectado" decide apenas se
  `entrarAutomatico` pode pular a senha. `removerPerfilDoComputador` revoga a sessão na nuvem e apaga os dados
  locais (o backup em Documentos é mantido).
- Uma licença nova recebida da nuvem zera o "maior horário visto" (relógio adiantado e depois corrigido
  não bloqueia o app para sempre).
- Variáveis: `CC_NUVEM_URL` (padrão `http://localhost:3000`), `CC_LICENCA_PUBLICA` (caminho de um .pem).
  Chave pública: `npm run copiar-chave` copia `nuvem/dados/licenca-publica.pem` para
  `desktop/lib/licenca-publica.pem` (embutida no instalador). Sem ela, em desenvolvimento o app tenta ler
  direto `../nuvem/dados/licenca-publica.pem`.
- Rodar: `cd desktop && npm install && npm start`. Testes: `npm test`. Instalador Windows: `npm run dist:win`.
