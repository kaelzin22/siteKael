# Controle de Cortes — Arquitetura (v2: app de computador + nuvem)

Este documento é o **contrato** entre as partes do sistema. Quem mudar uma interface aqui descrita
deve atualizar este arquivo.

> **ATENÇÃO — versão 4 (QA 17).** A seção "v4" logo abaixo é o modelo atual; depois vem a "v3". Cada uma **substitui**
> o que conflitar com ela no resto do documento (o resto continua valendo onde não conflita).

## Atualização automática do programa (QA 31)

Pedido do dono: saiu uma versão nova → aparece uma caixa e a pessoa **atualiza antes de entrar** (ou de continuar).
Modelo de confiança em `SEGURANCA.md` §10. Passo a passo do dono em `COLOCAR-NO-AR.md` ("Como sai uma atualização").

- **Onde**: `desktop/lib/atualizacao.js` (sem Electron; atualizador injetado, testado com um falso em
  `test/qa31-atualizacao*.test.js` e `test/e2e/qa31-atualizacao.js`), ligado no `main.js`; caixa em
  `renderer/js/atualizacao.js` (+ estilos `.atualizacao-*` no `style.css`); demonstração no `mock-cc.js`.
- **Quem atualiza**: `electron-updater` (dependência de produção, versão exata), provedor GitHub do repositório
  **público** `kaelzin22/siteKael` (`ORIGEM`, fixa no código; `private: false`, sem token). Só no programa **instalado no
  Windows** e com o nome "BN ESTOQUE" (a demonstração tem outro nome). Pelo código-fonte: desligado, a não ser
  `CC_TESTE_ATUALIZADOR=<arquivo em desktop/test/>` + `CC_TESTE_ATUALIZACAO='{"versao":"9.9.9",...}'` (só testes;
  ignoradas no instalado).
- **Releases**: tag `bn-estoque-v<version do desktop/package.json>` → GitHub Actions gera o NSIS e publica num Release
  (não rascunho) o `BN-ESTOQUE-Setup-<versão>.exe`, o `.blockmap` e o `latest.yml` (versão + sha512). O programa lê o
  Release "latest" (`/releases/latest` → `latest.yml`), compara com a versão instalada (semver; só versão maior) e baixa
  conferindo o sha512. O `build.publish` do `package.json` = a `ORIGEM` (conferido pelo `conferir-instalador`).
- **Quando procura**: ao abrir (já no `whenReady`, antes da janela) e depois a cada 30 min; também quando a janela volta
  a ter o foco e faz 30 min ou mais da última procura (computador que dormiu). Erro ao procurar (sem internet, GitHub
  fora, limite) → `erro_verificacao`, **não bloqueia**, tenta de novo em 5 min. Procura que não responde em 60 s = erro.
  Achou versão nova → para de procurar.
- **Estados** (`atualizacao.estado()` e evento `atualizacao`): `{ativo, estado, versaoAtual, versaoNova, progresso,
  mensagem, bloqueia, primeiraVerificacao}`. `estado`: `desligado` | `parado` | `verificando` | `atualizado` |
  `erro_verificacao` | `disponivel` | `baixando` | `erro_download` | `instalando` | `erro_instalacao`. `bloqueia` = um dos
  cinco últimos.
- **Tela**: ao carregar pergunta o estado; se `primeiraVerificacao`, cobre a tela inicial com "Procurando
  atualizações..." (no máximo 10 s; depois libera e a caixa aparece quando a procura terminar). `bloqueia` → caixa por
  cima de tudo, sem fechar: o resto da página fica `inert` (inclusive modais que abrirem depois), Tab/Esc/atalhos não
  agem por trás. Com a conta aberta e um formulário (modal) aberto, a caixa espera ele fechar (no máximo 3 min).
  Textos: "Atualização disponível (versão X)" + "Para entrar no sistema, atualize agora" (tela inicial) ou "Para
  continuar usando, clique em Atualizar agora. Tudo o que você já registrou está salvo" (em uso) + **Atualizar agora**;
  `baixando` → barra de progresso; `erro_download`/`erro_instalacao` → mensagem + **Tentar de novo**; `instalando` →
  "o programa vai fechar e abrir de novo sozinho".
- **Instalar** (`atualizacao.instalar()`, só a partir de `disponivel`/`erro_*`; senão `SEM_ATUALIZACAO`; clique repetido
  não faz nada): `downloadUpdate()` (3 min sem progresso = erro) → `antesDeInstalar` (main: `nucleo.sync.agora()` até
  15 s e `nucleo.encerrar()` até 4 s — grava o backup e libera a vaga; no máximo 20 s no total) → `quitAndInstall(true,
  true)` (NSIS silencioso, abre o programa de novo no fim). Nunca instala sem o clique (`autoDownload` e
  `autoInstallOnAppQuit` desligados). Sem "Manter conectado" a senha é pedida depois (como ao fechar o programa).
- **Versão**: `desktop/package.json` → `version` (x.y.z). Cada atualização = versão maior + tag igual. Correção: 2.0.1,
  2.0.2...; novidade: 2.1.0. Nunca mudar o `appId`.

## v4 — QA 17: e-mail da empresa, aprovação de computadores, PIN, sem abrir sem internet

> Substitui a v3 onde conflitar. Modelo de ameaça em `SEGURANCA.md` §9.

### Regras
- **Cadastro**: a conta só é criada depois do código de 6 números enviado ao e-mail (o computador do cadastro já
  nasce aprovado e **principal**). Contas antigas sem e-mail recebem `EMAIL_PENDENTE` no login e confirmam um e-mail.
- **Computador novo**: senha certa → 403 `APARELHO_AGUARDANDO` + e-mail "Um computador novo quer entrar na conta …"
  com **Permitir/Bloquear** (`URL_PUBLICA/link/<token>`; GET mostra a página, POST age; 30 min, uso único). O app
  consulta o pedido sozinho e abre a conta quando permitido. Primeiro computador aprovado sem principal na conta vira o
  principal. Computadores cadastrados antes da QA 17 precisam ser aprovados de novo (uma vez).
- **Principal**: lista/remove/bloqueia/desbloqueia os outros, troca o e-mail. Os outros veem só a si mesmos
  (`SO_PRINCIPAL`). Trocar o principal: senha + link "Trocar o computador principal" no e-mail.
- **Bloqueado**: não entra nem com a senha (`APARELHO_BLOQUEADO`), sessões apagadas na hora (o app fecha no próximo
  contato), não gera e-mails, não conta nos 5.
- **Sem internet não abre conta** ("Sem internet. Para abrir a conta é preciso estar conectado."). Não há mais
  `senha_hash` no computador. Conta JÁ aberta continua funcionando sem internet (fila de envio) até a licença vencer.
  Sessão revogada (senha trocada, computador bloqueado/removido) fecha no primeiro contato com a nuvem.
- **"Manter conectado"**: por conta e por computador; refresh cifrado no disco só com ele ligado; abrir sem senha
  passa por `POST /v1/renovar`. Sem ele o refresh fica só em memória e fechar o programa manda `POST /v1/sair`.
  "Sair da conta" desliga.
- **PIN do perfil**: opcional, 6 números, scrypt na nuvem, conferido na nuvem; 5 erros → 423 `PERFIL_TRAVADO`
  por 15 min (contado na nuvem e, em memória, no app). Sem internet só perfis sem PIN podem ser escolhidos.
- **Esqueci minha senha**: código no e-mail; senha nova revoga TODAS as sessões. Resposta igual exista ou não o usuário.
- Mantidos: 5 computadores, 3 em uso, teste grátis, pagamento (R$ 89,90), 3 perfis, regras de datas.

### Variáveis de ambiente da nuvem (novas)
`EMAIL_MODO` (`smtp` | `arquivo`; padrão `smtp` em produção, `arquivo` fora), `SMTP_HOST` (`smtp.gmail.com`),
`SMTP_PORTA` (465, TLS implícito), `EMAIL_USUARIO`, `EMAIL_SENHA_APP` (**só aqui, nunca no código**),
`EMAIL_REMETENTE_NOME` (`BN ESTOQUE`), `URL_PUBLICA` (https em produção), `ADMIN_EMAIL` (e-mail já verificado do super
admin). Produção sem SMTP configurado, com `EMAIL_MODO=arquivo` ou sem `URL_PUBLICA` https → a nuvem não sobe.
Modo `arquivo`: `DATA_DIR/emails-saida.jsonl` + `GET /v1/dev/emails?para=&limite=` (mais novo primeiro; só fora de produção e só
para conexão direta do próprio computador — 127.0.0.1/::1 sem cabeçalho de proxy; de fora responde 404).

### API da nuvem (novas rotas e mudanças)
Erros: `{erro, codigo, ...detalhes}` (os detalhes chegam ao app em `erro.dados`).

| Rota | Corpo → resposta |
|---|---|
| `POST /v1/registrar` | `{nome, usuario, senha, email, device_id, device_nome, device_so?}` → `{cadastro_id, email_mascarado, expira_em}` (código de 15 min). `USUARIO_EXISTE`, `EMAIL_INVALIDO` |
| `POST /v1/registrar/confirmar` | `{cadastro_id, codigo, device_id}` → **Sessão**. `CODIGO_INCORRETO {tentativas_restantes}`, `CODIGO_EXPIRADO`, `CADASTRO_INVALIDO` |
| `POST /v1/registrar/reenviar` | `{cadastro_id, device_id}` → `{email_mascarado, expira_em}` |
| `POST /v1/entrar` | `{usuario, senha, device_id, device_nome, device_so?}` → **Sessão** ou 403 `EMAIL_PENDENTE {token_email, expira_em}` / 403 `APARELHO_AGUARDANDO {pedido_id, pedido_segredo, email_mascarado, expira_em, email_enviado}` / 403 `APARELHO_BLOQUEADO` / 403 `LIMITE_APARELHOS` / 401 `SENHA_INCORRETA` |
| `POST /v1/email/pendente` | `{token_email, device_id, email}` → `{email_mascarado, expira_em}` |
| `POST /v1/email/pendente/confirmar` | `{token_email, device_id, codigo}` → **Sessão** (este computador vira principal se não houver) |
| `POST /v1/aparelhos/pedido` | `{pedido_id, pedido_segredo, device_id}` → `{situacao:'pendente', expira_em}` \| `{situacao:'aprovado', sessao}` (uma vez) \| `{situacao:'bloqueado'\|'expirado'\|'concluido'}` |
| `POST /v1/aparelhos/pedido/reenviar` | `{pedido_id, pedido_segredo, device_id}` → `{email_mascarado, expira_em}` (link novo; o antigo morre) |
| `GET /link/:token` · `POST /link/:token {acao}` | páginas HTML dos e-mails (`acao`: `permitir`, `bloquear`, `confirmar`) |
| `POST /v1/senha/esqueci` | `{usuario}` → sempre `{ok, email_mascarado, mensagem, expira_em}` |
| `POST /v1/senha/redefinir` | `{usuario, codigo, nova}` → `{ok}` (revoga todas as sessões; avisa por e-mail) |
| `POST /v1/aparelhos/remover-este` | `{usuario, senha, device_id}` → `{ok}` (senha conferida na nuvem; sessões deste computador caem) |
| `POST /v1/renovar` | + 401 `APARELHO_BLOQUEADO` quando o computador foi bloqueado |
| `GET /v1/licenca/chave-publica` | sem login → `{chave_publica}` (PEM da chave **pública** da licença; QA 24: usada só por `npm run copiar-chave https://<nuvem>` e pela conferência do instalador — o programa instalado nunca a baixa) |
| **Sessão** / `GET /v1/eu` | + `conta.email_mascarado`, `conta.email_verificado`, `aparelho:{id, nome, principal}`, `perfis:[{id, nome, tem_pin}]` |
| `POST /v1/conta/email` | `{senha, email}` → `{email_mascarado, expira_em}` (só principal; código no e-mail NOVO) |
| `POST /v1/conta/email/confirmar` | `{codigo}` → `{conta}` (aviso no e-mail antigo) |
| `POST /v1/perfis` | + `pin?` (6 números) |
| `POST /v1/perfis/:id/pin/conferir` | `{pin}` → `{ok, tem_pin}`. `PIN_NECESSARIO`, `PIN_INVALIDO`, `PIN_INCORRETO {tentativas_restantes}`, 423 `PERFIL_TRAVADO {travado_ate}` |
| `PUT /v1/perfis/:id/pin` | `{pin_novo \| null, pin_atual? \| senha?}` → `{ok, tem_pin}` (perfil sem PIN: colocar não pede prova) |
| `PUT /v1/perfis/:id` · `DELETE /v1/perfis/:id` | perfil **com PIN**: + `{pin_atual? \| senha?}` (QA 20; sem prova → `PIN_NECESSARIO`; PIN errado conta na trava; `SENHA_INCORRETA`) |
| `POST /v1/perfis/:id/pin/esqueci` | → `{email_mascarado, expira_em}` |
| `POST /v1/perfis/:id/pin/redefinir` | `{codigo, pin_novo}` → `{ok, tem_pin: true}` (destrava) |
| `GET /v1/aparelhos` | `[{id, nome, so, criado_em, ultimo_acesso, em_uso, este, principal, aprovado}]` (principal: todos; outros: só o próprio) |
| `DELETE /v1/aparelhos/:id` | o próprio, ou (principal) qualquer outro |
| `POST /v1/aparelhos/:id/bloquear` | só principal → `{ok}` |
| `GET /v1/aparelhos/bloqueados` · `DELETE /v1/aparelhos/bloqueados/:id` | só principal: `[{id, nome, so, bloqueado_em}]` / desbloquear |
| `POST /v1/aparelhos/principal` | `{senha}` → `{email_mascarado, expira_em}` (link de confirmação). `JA_PRINCIPAL` |
| `GET /v1/admin/clientes/:id/aparelhos` | super admin → `{aparelhos, bloqueados, pedidos_pendentes}` |

Limites: códigos 5 tentativas; e-mails 6/h por endereço e por conta; aprovação 6/h por conta e 3/h por computador;
esqueci 10/15 min por IP e 5/h por usuário; PIN 60/15 min por IP. Excedido → 429 `MUITAS_TENTATIVAS`.

### Ponte `window.cc` (v4)
Erros: `{message, codigo, dados?}` — `dados` (congelado) traz os detalhes seguros da nuvem/núcleo. Os segredos
(`token_email`, `pedido_segredo`, `cadastro_id`) ficam no processo principal e **nunca** vão para a tela.

Antes de abrir a conta:
- `cc.contasSalvas()` → `[{usuario, nome, manterConectado, pendentes}]` (QA 26: `pendentes` = alterações deste computador
  que ainda não subiram; "Remover deste computador" avisa que elas ficam só no backup).
- `cc.registrar({nome, usuario, senha, email, manterConectado?})` → `{etapa:'CODIGO_EMAIL', email_mascarado, expira_em}`.
- `cc.confirmarCadastro({codigo})` → `EstadoLogin`. `cc.reenviarCodigoCadastro()` → `{email_mascarado, expira_em}`.
- `cc.entrar({usuario, senha, manterConectado?})` → `EstadoLogin`, ou erro:
  `SEM_INTERNET` ("Sem internet. Para abrir a conta é preciso estar conectado."), `SENHA_INCORRETA`,
  `EMAIL_PENDENTE` (dados `{expira_em}` → tela "informe o e-mail"), `APARELHO_AGUARDANDO`
  (dados `{email_mascarado, expira_em, email_enviado}` → tela de espera; o resultado chega pelo evento `aprovacao`),
  `APARELHO_BLOQUEADO`, `LIMITE_APARELHOS`, `MUITAS_TENTATIVAS`.
- `cc.entrarAutomatico({usuario})` (círculo com "Manter conectado") → `EstadoLogin`; `PRECISA_SENHA` → pedir a senha.
- `cc.desligarManterConectado({usuario})`.
- `cc.email.informarPendente({email})` → `{email_mascarado, expira_em}`; `cc.email.confirmarPendente({codigo})` → `EstadoLogin`.
- `cc.aprovacao.consultar()` → `{situacao}` (`pendente`, `aprovado`+`estado`, `bloqueado`, `expirado`, `concluido`,
  `invalido`, `nenhuma`); `cc.aprovacao.reenviar()` → `{email_mascarado, expira_em}`; `cc.aprovacao.cancelar()`.
- `cc.senha.esqueci({usuario})` → `{ok, email_mascarado, mensagem, expira_em}`;
  `cc.senha.redefinir({usuario, codigo, nova})` → `{ok}`.
- `cc.removerContaDoComputador({usuario, senha})` → `{ok}` (precisa de internet).

Conta aberta:
- `EstadoLogin` + `conta.email_mascarado`, `conta.email_verificado`, `perfis:[{id, nome, tem_pin}]`,
  `aparelho:{id, nome, principal}|null`, `manterConectado`.
- `cc.fecharConta()` (volta à tela inicial, mantém "Manter conectado") · `cc.sairDaConta()` (desliga).
- `cc.perfis.criar(nome, pin?)`, `cc.perfis.renomear(id, nome, prova?)`, `cc.perfis.excluir(id, prova?)` (perfil com PIN:
  `prova` = `{pin_atual}` ou `{senha}`), `cc.perfis.escolher(id, pin?)` (`PIN_NECESSARIO`, `PIN_INVALIDO`, `PIN_INCORRETO`
  dados `{tentativas_restantes}`, `PERFIL_TRAVADO` dados `{travado_ate}`, `SEM_INTERNET`),
  `cc.perfis.definirPin(id, {pin_novo|null, pin_atual?, senha?})` → `{ok, tem_pin}`,
  `cc.perfis.esqueciPin(id)` → `{email_mascarado, expira_em}`, `cc.perfis.redefinirPin(id, {codigo, pin_novo})`.
- `cc.conta.mudarEmail({senha, email})` → `{email_mascarado, expira_em}`; `cc.conta.confirmarEmail({codigo})` → `EstadoLogin`.
- `cc.aparelhos.listar()`, `.remover(id)` (remover a si mesmo → `{ok, saiu: true}` e a conta fecha), `.bloquear(id)`,
  `.bloqueados()`, `.desbloquear(id)`, `.pedirPrincipal({senha})`; `cc.admin.aparelhos(contaId)`.
- Atualização (QA 31, em qualquer tela): `cc.atualizacao.estado()`, `cc.atualizacao.instalar()` e
  `cc.on('atualizacao', fn)` (ver "Atualização automática do programa" acima).
- Eventos: `cc.on('sync', fn)` (agora com `perfis` e `aparelho`; `sessaoEncerrada: true` + `erro`
  `SESSAO_EXPIRADA`/`APARELHO_BLOQUEADO`/`APARELHO_REMOVIDO` → voltar à tela inicial) e
  `cc.on('aprovacao', fn)` → `{situacao:'aprovado', estado}` | `{situacao:'bloqueado'|'expirado'|'concluido'|'invalido'}`.

## v3 — Modelo atual (contas com senha, perfis sem senha)

### Plano
- Mensalidade **R$ 89,90** (`MENSALIDADE_CENTAVOS=8990`). Inclui: lançamentos e retiradas ilimitados,
  até **3 usuários (perfis)**, até **3 computadores**, nuvem, backup automático, funciona sem internet.

### Conceitos
- **Conta** = a empresa (ex.: "Lavanderia Boa Esperança"). Tem `nome` (nome da conta, ≤80), `usuario`
  (login, único global, 3–40, `[A-Za-z0-9._-]`) e **senha** (scrypt). A senha é pedida **toda vez** que a
  conta é aberta no app. **Não existe "manter conectado".**
- **Perfil** = pessoa que usa a conta (ex.: Moacir, Mikael, Kátia). **Máximo 3 por conta.** Só tem `id`
  (UUID) e `nome` (1–40). **Sem senha.** Todos os perfis da conta veem **os mesmos registros**; cada
  alteração grava o **nome do perfil** que fez (`entrada_por`, `saida_por`, `alterado_por`).
  Excluir um perfil não apaga nada dos registros (o nome continua gravado neles).
- **Aparelho**: até 5 computadores registrados por conta, no máximo 3 usando ao mesmo tempo.
- **Super admin**: é uma conta especial (`ADMIN_USUARIO`/`ADMIN_SENHA`, dev `mickael2254`/`mickael2254`)
  que entra igual às outras, nunca paga, tem dados próprios isolados e vê a aba **Clientes**.

### Vencimento e liberação
- Licença ativa (servidor) ⇔ conta `ativa` **e** hoje (America/Sao_Paulo) ≤ `pago_ate`. **Sem tolerância.**
  Admin: sempre ativa.
- Licença assinada (offline): `valido_ate` = `pago_ate` às 23:59:59 de Brasília (admin: agora + 30 dias).
- **No instante** em que a licença vence (app aberto ou ao abrir), o app **trava tudo** e mostra a tela de
  pagamento (o núcleo agenda um timer para `valido_ate` e emite o evento `sync` com `precisaPagar: true`;
  todas as funções de cortes/estoque/perfis rejeitam `ASSINATURA_INATIVA`).
- **Liberação automática**: webhook do Asaas (`PAYMENT_RECEIVED`/`PAYMENT_CONFIRMED`) ativa e estende
  `pago_ate` +30 dias a partir de max(hoje, pago_ate) (QA 27, decisão do dono: cada mensalidade vale exatamente 30 dias; pagou dia 31 não encolhe para o dia 28). Enquanto `precisaPagar`, o app consulta
  `GET /v1/pagamento` a cada **5 s**; quando a conta fica ativa, renova a licença e emite `sync` com
  `precisaPagar: false` → a tela libera sozinha, na hora.
- **Modo teste** (sem `ASAAS_API_KEY`, `NODE_ENV` ≠ production e fora da Render): `POST /v1/pagamento/simular` marca a
  cobrança atual como paga **pelo mesmo caminho do webhook**. Em produção essa rota responde 404.

### Teste grátis (dado pelo admin)
- Só o super admin dá, na aba **Clientes** (ícone de relógio na linha da conta), escolhendo **24, 48 ou 72 horas**,
  com a senha dele: `PUT /v1/admin/clientes/:id` `{acao: 'teste_gratis', horas: 24|48|72, senha}`. Outro valor →
  `400 DADOS_INVALIDOS`; conta bloqueada (`cancelada`) → `409 CONTA_BLOQUEADA` ("Desbloqueie a conta antes...").
- Grava `contas.teste_ate` (ISO UTC) = **agora (relógio da nuvem) + N horas**, com precisão de hora. Dar de novo
  **substitui** (conta a partir de agora, não soma). Não mexe em `status` nem em `pago_ate`.
- Acesso = pago **ou** em teste: `licenca_ativa` ⇔ (conta `ativa` e hoje ≤ `pago_ate`) **ou** (conta não `cancelada`
  e agora < `teste_ate`). Bloquear durante o teste trava na hora; desbloquear antes do fim volta ao mesmo `teste_ate`.
- Licença assinada: `valido_ate` = o maior entre o fim do dia pago e `teste_ate` (o app trava **no instante** do fim
  do teste, com ou sem internet; a proteção contra relógio voltado continua igual). Quando o acesso vem do teste (ou
  o teste acabou e não há mês pago depois dele) a licença leva `teste: true` — o app sabe dar a mensagem do teste
  mesmo sem internet.
- Teste e pagamento não se misturam: pagar durante o teste credita +30 dias a partir de max(hoje, `pago_ate`) — as
  horas do teste não são somadas. Conta já paga pode receber o teste (só faz diferença se acabar depois do pago).
- Fim do teste = **o mesmo** que assinatura vencida (mesmo bloqueio, telas, pagamento e comportamento offline,
  código `402 ASSINATURA_INATIVA`); a única diferença é o texto: **"Seu teste grátis acabou. Agora assine para
  continuar usando."** (título da tela de pagamento "Seu teste grátis acabou"; sem internet, no login:
  "... Conecte-se à internet para assinar.").
- Campos novos na conta (sessão, `/v1/eu`, `GET /v1/pagamento`, `EstadoLogin.conta`, lista do admin):
  `teste_ate` (ISO ou `null`), `em_teste` (o acesso agora vem do teste), `teste_acabou` (acabou e a conta não tem
  acesso por pagamento).
- Durante o teste: aviso pequeno no canto de baixo, à direita, clique leva ao pagamento. Mais de 24 h: dias
  arredondados para cima (pedido do dono: teste de 48 h = "Teste grátis: faltam 2 dias", 72 h = "faltam 3 dias"); nas
  últimas 24 h: "faltam N horas" / "falta 1 hora" / "menos de 1 hora". Na aba Clientes: situação
  "Teste grátis", filtro "Em teste" e "Teste até dd/mm hh:mm" (horário de Brasília). Os limites de computadores
  (5 com a conta, 3 usando ao mesmo tempo) valem igual.
- Demonstração (`mock-cc.js`): conta fictícia "Malharia Nova Era" em teste e itens "Teste grátis: faltam 5 horas" /
  "Teste grátis: acabar em 10 segundos" no painel Demonstração.

### API da nuvem (mudanças)
| Rota | v3 |
|---|---|
| `POST /v1/registrar` | `{nome, usuario, senha, device_id, device_nome}` → cria conta `pendente` (sem perfis) + aparelho → **Sessão** |
| `POST /v1/entrar` | `{usuario, senha, device_id, device_nome}` → **Sessão**. Quando a sessão nova é usada pela 1ª vez (chamada autenticada ou renovação), encerra as anteriores do mesmo `device_id` (um computador = uma sessão; pasta do app copiada para outro PC não fura os limites; resposta do login perdida não desconecta o programa). Um login novo encerra na hora o login anterior ainda nunca usado desse computador |
| **Sessão** | `{access_token, refresh_token, access_expira_em, conta:{id,nome,usuario,status,pago_ate,dias_restantes,licenca_ativa,super_admin}, perfis:[{id,nome}], licenca}` |
| `GET /v1/eu` | `{conta, perfis, licenca}` |
| `PUT /v1/conta` | `{nome}` (nome da conta) |
| `POST /v1/conta/senha` | `{atual, nova}` (revoga as outras sessões) |
| `GET /v1/perfis` | `[{id, nome, criado_em}]` |
| `POST /v1/perfis` | `{nome}` → perfil. Máx 3 (`LIMITE_PERFIS`). Nome repetido na conta → `PERFIL_EXISTE`. Exige licença ativa |
| `PUT /v1/perfis/:id` | `{nome}` renomear. Exige licença ativa |
| `DELETE /v1/perfis/:id` | excluir (registros mantêm o nome). Exige licença ativa |
| `GET /v1/pagamento` | `{status, pago_ate, dias_restantes, licenca_ativa, valor_centavos, cobranca_atual, modo_teste, historico:[{pago_em, valor_centavos, forma, referencia}]}` |
| `POST /v1/pagamento/simular` | só modo teste → `{ok, pago_ate}` |
| `PUT /v1/admin/clientes/:conta_id` | `{acao, senha, pago_ate?, observacao?}` — **`senha` do admin obrigatória** (`SENHA_INCORRETA`). `acao`: `mais_um_mes` (+30 dias a partir de max(hoje,pago_ate), status ativa — o botão continua "+1 mês"), `bloquear` (status `cancelada`), `desbloquear` (status ativa se pago_ate ≥ hoje, senão continua bloqueado até pagar), `definir_vencimento` (`pago_ate` YYYY-MM-DD), `observacao`, `teste_gratis` (`horas`: 24, 48 ou 72 — ver "Teste grátis") |
| `GET /v1/admin/clientes` | `[{conta_id, nome, usuario, perfis:[nome], status, pago_ate, dias_restantes, licenca_ativa, teste_ate, em_teste, teste_acabou, aparelhos, cortes, ultimo_pagamento, criado_em, ultimo_acesso, observacao}]` |

Cortes: campos `entrada_por`, `saida_por`, `alterado_por` (texto, nome do perfil, ≤40) enviados pelo app.

### Ponte `window.cc` (v3 — substitui a lista antiga onde conflita)
Antes de abrir a conta:
- `cc.contasSalvas()` → `[{usuario, nome}]` contas já abertas neste computador (círculos da tela inicial).
- `cc.registrar({nome, usuario, senha})` → `EstadoLogin` (vai para pagamento).
- `cc.entrar({usuario, senha})` → `EstadoLogin`. **Sempre com senha.** Offline só se a conta já foi aberta
  neste computador e a licença local ainda vale.
- `cc.removerContaDoComputador({usuario, senha})`.

Depois de abrir a conta:
- `cc.estadoLogin()` → `EstadoLogin` = `{conta:{nome,usuario,status,pago_ate,dias_restantes,super_admin}, perfis:[{id,nome}], perfilAtual:{id,nome}|null, licencaValida, precisaPagar, offline}`
- `cc.sairDaConta()` → volta à tela inicial.
- `cc.perfis.listar()`, `cc.perfis.criar(nome)`, `cc.perfis.renomear(id, nome)`, `cc.perfis.excluir(id)`,
  `cc.perfis.escolher(id)` → `EstadoLogin` (define o perfil atual; cortes exigem perfil escolhido →
  `PERFIL_NAO_ESCOLHIDO`), `cc.perfis.atual()`.
- `cc.conta.mudarNome(nome)`, `cc.conta.mudarSenha({atual, nova})`.
- `cc.pagamento.estado()`, `cc.pagamento.gerar({forma, cpf_cnpj, nome})`, `cc.pagamento.simular()` (modo teste).
- `cc.admin.clientes()`, `cc.admin.acao(conta_id, {acao, senha, pago_ate?, observacao?})`.
- Continuam iguais: `cc.cortes.*`, `cc.estoque.*`, `cc.clientes()`, `cc.backup.*`, `cc.sync.*`,
  `cc.aparelhos.*`, `cc.abrirExterno(url)`, `cc.on('sync', fn)`.
- **Removidos**: `perfisSalvos`, `entrarAutomatico`, `definirManterConectado`, `removerPerfilDoComputador`,
  `sair`, `perfil.*`, `admin.atualizarCliente`.

Ordenação de `cc.cortes.pesquisar`: `saiu` → `data_saida` desc (depois `alterado_em` desc);
`estoque` → `data_entrada` desc (depois `criado_em` desc); `todos` → último movimento desc
(max(data_saida, data_entrada), depois `alterado_em` desc). Sempre do mais recente para o mais antigo.

Dados locais: `userData/contas/<usuario>/dados.json`; backup em `Documentos/BN Estoque/<usuario>/`.

### Decisões do dono do produto (dez/2026)
- Conta **bloqueada pelo admin** volta a funcionar **sozinha** quando um pagamento correto cai (o bloqueio é
  para casos críticos, ex.: pagamento que não caiu). Bloqueio pelo admin trava o app do cliente em até ~30 s (ok).
- **Até 5 computadores com a conta; no máximo 3 USANDO ao mesmo tempo** (dez/2026, substitui "3 conectados").
  - Cadastro: `aparelhos` por conta, limite 5 (`LIMITE_APARELHOS`). O 6º recebe, depois da senha certa, 403
    `LIMITE_APARELHOS` e o app mostra o passo a passo (remover um em Configurações → Computadores de outro PC).
    Remover a conta de um computador (engrenagem da tela inicial) também libera a vaga dele.
  - Uso simultâneo: `aparelhos.em_uso_ate` (ms). Toda sincronização (`GET/POST /v1/sync`, a cada 30 s) renova a vaga
    por 3 min (`USO_TTL_MS`). Quem não tem vaga e já há 3 OUTROS com `em_uso_ate > agora` recebe 409
    `LIMITE_EM_USO`. `DELETE /v1/uso` (programa fechado / sair da conta) e `POST /v1/sair` liberam na hora;
    computador que some libera sozinho em 3 min. Assinatura vencida não ocupa vaga (402 vem antes). Super admin: sem limite.
  - App: `dados.limiteEmUso` (gravado) trava cortes (`LIMITE_EM_USO`) e mostra a tela de espera, que libera sozinha
    na próxima sincronização com vaga. Continua travado se abrir sem internet depois de um "sem vaga".
  - Limite conhecido: um computador que nunca conecta (sempre sem internet) não é contado — mas também não sincroniza.
  - Mexer em perfis (`POST/PUT/DELETE /v1/perfis`) e no nome da conta (`PUT /v1/conta`) também exige a vaga (409 para o 4º).
- **Mescla campo a campo (dez/2026)**: na primeira alteração local de um corte que já está na nuvem o app guarda
  `base` (a versão da nuvem: cliente, referencia, total_pecas, valor_peca_centavos, data_entrada, data_saida+saida_por,
  observacao, entrada_por, data_validade) e envia junto no `POST /v1/sync`. A nuvem faz mescla de 3 vias: o que só um lado mudou fica;
  o que os dois mudaram, vence o `alterado_em` mais novo; combinação impossível (saída antes da entrada) = versão mais
  nova inteira; exclusão sempre vence. Resposta `{id, rev, mesclada: true, atual}` (o app aplica `atual`). Sem `base`
  (ou inválida) vale a regra antiga (última escrita vence). Motivo: computador sem internet editando com cópia antiga
  desfazia a baixa dada em outro computador.
  O app também manda o `rev` da base: se ele é MAIOR que o rev atual do corte na nuvem (nuvem restaurada de backup), a base
  é ignorada (última escrita vence). Alteração local pendente com `base` não é descartada por versão mais nova da nuvem
  (a mescla resolve no próximo envio); editada de novo durante o envio, é "rebaseada" no que a nuvem gravou.
  Envio sem resposta (a nuvem pode ter gravado): o app guarda a versão enviada em `base.enviados` (até 20) e manda
  junto nos próximos envios; campo que na nuvem está igual a uma delas conta como mudado só por ESTE computador (vale
  o valor atual dele). Corte novo nessa situação (sem `base`) passa a usar a versão enviada como `base`. Sem isso, a
  correção feita depois da resposta perdida sumia quando outro computador mudava outro campo do corte (QA 13).
  QA 26: a versão enviada é guardada em `base.enviados` ANTES de cada envio (não só no erro): programa fechado/morto
  com o envio no ar é o mesmo caso da resposta perdida.
- **Retenção x computador parado (QA 26)**: `POST /v1/sync` de um corte que a nuvem não tem mais, com `rev` (já
  recebido) ≤ `rev_minimo` da conta (faixa apagada pela retenção: lápide de mais de 13 meses ou saída de mais de 12),
  responde `ignorada` com `atual` = lápide (`excluido: 1`): o app apaga a cópia dele. Antes o excluído voltava em todos.
  Corte sem `rev` (novo, backup) continua entrando. A retenção LOCAL usa o relógio do computador, mas no máximo 1 dia
  depois da emissão da licença guardada (horário da nuvem): relógio anos adiantado não apaga mais o histórico daqui.
- **Ajustes de contrato da rodada de QA (dez/2026)**:
  - `POST /v1/conta/senha`: 10 senhas atuais erradas por sessão em 15 min → 429 `MUITAS_TENTATIVAS`. Trocar a senha também libera as vagas de uso dos computadores derrubados.
  - `GET /v1/sync?desde=N` com N maior que o `rev_atual` da conta (banco restaurado de backup) → `reset: true` e
    `reenviar: true`: o app põe de volta na fila (em vez de apagar) o que a nuvem não tem ou tem mais antigo. Reset por
    retenção (`0 < desde < rev_minimo`) continua sem `reenviar`. `desde=0` nunca é reset (vem paginado).
  - Admin "Definir vencimento" aceita no máximo 2999-12-31.
  - Pedidos com corpo conferem sessão/assinatura/vaga DEPOIS de ler o corpo (computador removido no meio do envio não grava).
  - Refresh token antigo reusado depois de 30 s só é aceito se o token atual da família foi criado apresentando
    ESTE token (resposta perdida, quantas vezes for) ou é um "irmão" criado na janela de 30 s (o mesmo token
    apresentado duas vezes juntas); qualquer outro reuso revoga a família (`SESSAO_REVOGADA`) — inclusive dono e
    ladrão alternando renovações. O app só encerra a sessão com 401 `SESSAO_INVALIDA`/`SESSAO_REVOGADA`.
- **Aviso de vencimento**: só nos **últimos 2 dias** ("2 dias para vencer", "1 dia para vencer", "Vence hoje"), pequeno,
  vermelho claro, no canto inferior direito; clicar abre o pagamento (pagar antes soma +30 dias ao período já pago).
- **Nomes na tela (dez/2026)**: o usuário vê **produto/produtos** (antes "corte") e **item/itens** (antes "peça"),
  no masculino ("o produto", "nenhum item", "1 item"); nunca "lote". Vale para telas, demonstração e mensagens de erro
  do núcleo e da nuvem ("Produto não encontrado.", "Valor por item inválido."). **Nomes internos não mudam**: tabela
  `cortes`, `cc.cortes.*`, `total_pecas`, `valor_peca_centavos`, rotas e códigos de erro continuam iguais.
- **Data de validade (dez/2026)**: campo opcional `data_validade` (tabela abaixo). Na Home e no Editar aparece o link
  "+ Adicionar data de validade", que mostra o campo "Data de validade (opcional)" (e "Remover validade" para apagar);
  o detalhe mostra a validade e, se em estoque, a situação. Pesquisa e lista da Home não mostram (sem espaço).
  - Sincronização: grupo de mescla próprio `['data_validade']` (nuvem `sync.js` `GRUPOS_MESCLA` e app `store.js`).
    **Cliente antigo** (que não conhece o campo) não apaga: chave AUSENTE = "não mexeu" (mantém o valor da nuvem, e na
    mescla o grupo conta como não mudado por ele); só `null` explícito apaga. Lápide zera a validade. Banco antigo
    ganha a coluna sozinho (`ALTER TABLE cortes ADD COLUMN data_validade`, em `db.js`). Backup leva o campo; backup
    antigo carrega com null.
  - **Estoque → Vencimentos** (botões "Todos os produtos" / "Vencimentos" no topo do Estoque): só produtos em estoque
    COM validade, primeiro os vencidos (o mais vencido antes), depois "Vence hoje", depois "Vence em N dias" (o mais
    perto antes). Selo vermelho = vencido, laranja = vence em até 7 dias, neutro = depois. Contadores "X vencidos ·
    Y vencem em até 7 dias · Z sem validade". Vazio: "Nenhum produto com data de validade." Atualiza quando o dia vira.
  - **Alerta de vencimento**: botão pequeno vermelho claro fixo no canto **inferior esquerdo** (todas as telas depois de
    entrar) quando algum produto em estoque tem validade ≤ hoje + 7 dias (inclui vencidos e "vence hoje"):
    "N produtos em vencimento"; ao passar o mouse mostra só esse número (pedido do dono). Clique (ou Enter) abre
    Estoque → Vencimentos. Atualiza ao registrar, editar, dar baixa, excluir, carregar backup, sincronizar e quando o dia
    vira; some quando nada vence em 7 dias. Na demonstração fica acima do botão "Demonstração" (item "Validade:
    produtos vencendo" põe 4 produtos vencendo). Não cobre o aviso da assinatura (direita) nem os avisos (toasts).
- Nome do programa: **BN ESTOQUE**. Dentro do app aparece **bem pequeno e discreto** no topo (à direita); maior nas
  telas de entrada (criar conta, entrar, escolher perfil, pagamento).

### Fluxo de telas (v3)
1. **Inicial**: sem contas salvas → escolher **Criar conta** ou **Entrar**. Com contas → **círculos com o nome
   da conta** + círculo **"+"** (entrar em outra conta ou criar nova). Engrenagem → gerenciar contas deste
   computador (remover, pede senha).
2. Clicar no círculo → **sempre pede a senha** (sem "manter conectado").
3. Se `precisaPagar` → **Pagamento**: plano R$ 89,90 com a lista do que inclui, situação/vencimento/dias
   restantes, Pix ou boleto; detecta o pagamento sozinho (sem botão obrigatório); em modo teste, botão
   "Simular pagamento (teste)".
4. **Escolher perfil**: círculos dos perfis (até 3) + "+" para criar (se < 3); sem senha. Link "Sair da conta".
5. **App**: canto superior esquerdo = círculo + **nome do perfil** (menu: Trocar perfil, Sair da conta).
   Abas Home / Pesquisa / Estoque / Clientes (admin). Configurações: **Conta** (nome da conta, senha),
   **Perfis** (criar/renomear/excluir, máx 3), Backup, Computadores, **Assinatura** (situação, pago até,
   dias restantes com contador, histórico de pagamentos, pagar agora).
6. **Clientes (admin)**: toda ação (mais um mês, bloquear, desbloquear, vencimento, observação) abre um modal
   que **pede a senha do admin**.
7. Visual: ícone de **peças = caixa** (nada de camiseta); na Home, ícone de **saída** com fundo **vermelho claro**
   e seta vermelha (entrada continua como está).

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
  (assinada pela nuvem, válida até o fim do dia `pago_ate`, sem tolerância — v3). Alterações feitas
  offline ficam numa fila ("outbox") e sobem quando a internet voltar.
- **Backup**: a cada alteração o app grava `Documentos/BN Estoque/<usuario>/backup-bn-estoque.json`.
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
| data_validade | `YYYY-MM-DD` ou null | **opcional** (dez/2026): validade do produto (mercado). Data real de 2000-01-01 a 2100-12-31; pode ser antes da entrada e já vencida; vazio = null. Sem as regras de 12 meses da entrada nem de "baixa é hoje" |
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
| `POST /v1/renovar` | `{refresh_token, device_id, usuario?}` → **Sessão** (`usuario`, QA 23: `APARELHO_BLOQUEADO` só se o bloqueio for nesta conta) |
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
| `POST /v1/webhooks/asaas` | chamado pelo Asaas. Valida header `asaas-access-token` = `ASAAS_WEBHOOK_TOKEN`. `PAYMENT_RECEIVED`/`PAYMENT_CONFIRMED` → conta `ativa`, `pago_ate += 30 dias`. `PAYMENT_PARTIALLY_REFUNDED` só anota (`reembolso_parcial` no histórico); `PAYMENT_DELETED`/`PAYMENT_RESTORED` marcam/desmarcam a cobrança como apagada (ver SEGURANCA.md, estorno) |
| `GET /v1/admin/clientes` | (super admin) lista contas: nome do dono, usuários, status, pago_ate, aparelhos, nº de cortes, último acesso |
| `PUT /v1/admin/clientes/:conta_id` | (super admin) `{status?, pago_ate?, observacao?}` — liberar/bloquear manualmente |

**Sessão** = `{access_token, refresh_token, perfil:{id,nome,usuario,dono,super_admin}, conta:{id,status,pago_ate}, licenca}`

**Licença** = token `base64url(payload).base64url(assinatura Ed25519)`, payload
`{conta_id, perfil_id, device_id, status, valido_ate (ISO), emitido_em (ISO)}`.
`valido_ate = pago_ate às 23:59:59 de Brasília` (v3, sem tolerância; super admin: +30 dias a partir de agora; conta pendente/vencida: já expirada).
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
   - **Estoque**: cards (Produtos em estoque, Itens em estoque, Valor em estoque); painel expansível **por cliente**
     (selecionar cliente → totais dele); lista "Produtos em estoque"; vista **Vencimentos** (ver v3 → Data de validade).
   - **Clientes** (super admin): todas as contas, status de pagamento, liberar/bloquear.
   - **Configurações** (engrenagem): Perfil (mudar nome, mudar senha com senha atual), 2º perfil,
     Backup (pasta, último salvo, baixar, carregar), Computadores conectados, Assinatura.

## Detalhes de implementação (back-end) — complementos ao contrato (v3)

O contrato é a seção **v3** do topo; abaixo, o que a implementação **acrescentou** (campos extras não quebram
quem os ignora) e decisões que não estavam escritas. Onde o resto do documento (v2) conflitar, vale isto.

### Nuvem
- Código: `nuvem/server.js` → `nuvem/lib/app.js` (rotas) + `auth.js` (login da conta, sessão, regra da licença),
  `contas.js` (conta, perfis, aparelhos), `sync.js`, `pagamento.js`, `pagamento/asaas.js`, `admin.js`,
  `db.js` (SQLite em `DATA_DIR/nuvem.db`), `licenca.js`, `cripto.js`, `util.js`.
- **Banco v3**: `contas` tem `nome`, `usuario` (único, sem diferenciar maiúsculas), `senha_hash`, `status`,
  `pago_ate`, `super_admin`; `perfis` só `id`, `conta_id`, `nome` (+ `nome_chave` minúsculo, único por conta);
  `sessoes` é por conta; `cortes.alterado_por`; tabela `pagamentos` (pagamentos recebidos = histórico; também
  garante que cada pagamento credita 30 dias uma vez só). Um `nuvem.db` da v2 encontrado ao subir é renomeado
  para `nuvem-v2-<data>.db.bak` e um banco v3 novo é criado (não havia clientes em produção).
- **Sessão** = `{access_token, refresh_token, access_expira_em, conta, perfis, licenca}`; `conta` =
  `{id, nome, usuario, status, pago_ate, dias_restantes, licenca_ativa, super_admin}`.
  `status` mostrado é o efetivo: conta `ativa` com `pago_ate` < hoje aparece `atrasada` mesmo antes da rotina.
  `dias_restantes` = dias de hoje (Brasília) até `pago_ate`, mínimo 0 (0 = vence hoje); `null` sem `pago_ate`
  e para o super admin (que também recebe `pago_ate: null`).
- Licença: payload `{conta_id, perfil_id: null, device_id, status, valido_ate, emitido_em}` (é da conta + computador),
  mais `teste: true` quando o acesso vem do teste grátis (ou o teste acabou). Coluna `contas.teste_ate` (migração
  `ALTER TABLE` em `migrar`, bancos antigos ganham a coluna vazia).
- `PUT /v1/conta` → `{conta}`. `POST /v1/conta/senha` → `{ok}` e revoga as outras sessões **da conta**.
- `POST /v1/perfis` → `{id, nome, criado_em}`; `PUT /v1/perfis/:id` → idem; `DELETE` → `{ok}`. Nome 1–40,
  único na conta sem diferenciar maiúsculas nem acentos ("Kátia" = "katia"; caracteres invisíveis/de controle são
  tirados do nome) (`PERFIL_EXISTE`, 409). `LIMITE_PERFIS` (403). Criar/renomear/
  excluir exigem licença ativa (402); `GET /v1/perfis` só exige login. O super admin também tem o limite de 3 e
  é criado já com um perfil "Administrador".
- `GET /v1/aparelhos` → `[{id, nome, criado_em, ultimo_acesso, este}]`. Desconectar apaga as sessões dele na hora.
- `GET /v1/sync?desde=N` → também `mais: boolean` (páginas de 2000 por `rev`; com `mais: true` o `rev_atual` é o
  último rev entregue). `reset: true` vem sempre completo. `POST /v1/sync` → `{aplicadas:[{id, rev, ignorada?,
  atual?}], rejeitadas:[{id, erro, codigo}], rev_atual}`. Exclusão sempre vence (lápide). `alterado_em` no futuro
  (> 5 min) vira o horário do servidor. Ids de corte isolados por conta. `entrada_por`/`saida_por`/`alterado_por`
  ≤ 40 (mais que isso → o corte vai para `rejeitadas`).
- `GET /v1/pagamento` → `historico` = até 24 pagamentos, mais recente primeiro; `referencia` = id do pagamento
  (cobrança) no Asaas; `cobranca_atual` = última cobrança não paga e não vencida. Cobrança: Pix vence amanhã,
  boleto em 3 dias. CPF/CNPJ validados. Super admin → `400 NAO_PRECISA_PAGAR` (gerar e simular).
- **Webhook e simulação usam a mesma função** (`processarEventoPagamento`): idempotente por id do evento e por
  id do pagamento; credita 30 dias a partir de max(hoje, `pago_ate`), status `ativa`, grava em `pagamentos`. QA 27: `POST /v1/pagamento` devolve a MESMA cobrança em aberto da conta (mesma forma, mesmo CPF/CNPJ, mesmo Asaas, não vencida, não apagada/estornada/paga) em vez de criar outra; cliques simultâneos da mesma conta esperam um pelo outro (uma cobrança só). O limite de cobranças por hora continua. QA 28: "mesmo CPF/CNPJ" é o da própria cobrança (`cobrancas.cpf_cnpj`), não o último da conta; cobranças antigas (sem ele) não são reaproveitadas. QA 29: o Asaas criou a cobrança Pix mas o código (`pixQrCode`) falhou ou veio vazio: a cobrança é guardada mesmo assim (`asaas.criarCobranca` devolve o erro com `cobrancaSemPix`) e o próximo `POST /v1/pagamento` com a mesma forma e o mesmo CPF/CNPJ reaproveita ESSA cobrança e só busca o código (`asaas.buscarPix`) — antes ela ficava perdida no Asaas e cada tentativa criava outra. Enquanto não tem o código, `GET /v1/pagamento` não a mostra como `cobranca_atual` (a tela mostra o formulário).
  `POST /v1/pagamento/simular` marca como paga a `cobranca_atual`; se não houver, cria uma cobrança Pix de teste
  antes. Só é registrada quando `ctx.modoTeste` (sem `ASAAS_API_KEY` **e** `NODE_ENV` ≠ production); fora disso
  responde `404 NAO_ENCONTRADO` como rota inexistente. `modo_teste` em `GET /v1/pagamento` segue a mesma regra.
- **Estorno/contestação (QA 24)**: ver `SEGURANCA.md` (eventos, recontagem, desfazer). Campos novos: `conta.estornado`
  (Sessão, `/v1/eu`, `GET /v1/pagamento`, admin), `historico[].estornado`, licença com `estornado: true`. Banco:
  `contas.estornado_em`, `pagamentos.estornado_em/pago_ate_antes/recebido`, `acoes_admin` (registro do admin),
  `contas.asaas_ambiente` e `cobrancas.ambiente` (cliente/cobrança só reaproveitados no mesmo Asaas).
- **Admin** (`PUT /v1/admin/clientes/:id`): `senha` do super admin conferida no banco a cada ação; errada →
  `400 SENHA_INCORRETA` e nada muda. Depois de 5 senhas erradas em 15 min (por conta admin) responde `429` até a
  janela passar, mesmo com a senha certa. Resposta = o cliente atualizado (mesmo formato da lista).
  `definir_vencimento`: conta `cancelada` continua bloqueada; senão o status segue a data (`ativa` se
  `pago_ate` ≥ hoje; senão `atrasada`, ou `pendente` se nunca pagou). `desbloquear` sem `pago_ate` futuro →
  `atrasada`/`pendente` (continua bloqueada até pagar). `mais_um_mes` não entra no histórico de pagamentos.
  `GET /v1/admin/clientes`: `ultimo_pagamento` = `pago_em` (ISO) do último pagamento recebido ou `null`;
  `perfis` = nomes. A conta do super admin não aparece.
- Rotina a cada 6 h (e ao iniciar): retenção de cortes/lápides, conta `ativa` com `pago_ate` < hoje → `atrasada`,
  limpa sessões expiradas. (A regra de acesso não depende da rotina: vale a data.)
- Refresh token reapresentado até 30 s depois de rotacionado é aceito; depois disso revoga a família
  (`SESSAO_REVOGADA`). Refresh usado de outro `device_id` também revoga.
- Códigos de erro: `DADOS_INVALIDOS`, `JSON_INVALIDO`, `CORPO_GRANDE` (413), `USUARIO_EXISTE`, `PERFIL_EXISTE` (409),
  `SENHA_INCORRETA` (401 no login, 400 em troca de senha/ação do admin), `NAO_AUTENTICADO`, `SESSAO_INVALIDA`,
  `SESSAO_REVOGADA` (401), `ASSINATURA_INATIVA` (402), `LIMITE_APARELHOS`, `LIMITE_PERFIS`, `PROIBIDO` (403),
  `CONTA_BLOQUEADA` (409, teste grátis para conta bloqueada),
  `NAO_ENCONTRADO` (404), `METODO_INVALIDO` (405), `MUITAS_TENTATIVAS` (429), `ERRO_PAGAMENTO` (502),
  `NAO_PRECISA_PAGAR`, `NAO_AUTORIZADO` (webhook), `ERRO_INTERNO`.
- Variáveis: `PORT` (3000), `DATA_DIR` (`nuvem/dados`), `ADMIN_USUARIO`/`ADMIN_SENHA` (padrão de dev
  `mickael2254`, com aviso), `MENSALIDADE_CENTAVOS` (**8990**), `ASAAS_API_KEY`, `ASAAS_BASE_URL`,
  `ASAAS_WEBHOOK_TOKEN`, `SEGREDO_TOKENS`, `LICENCA_CHAVE_PRIVADA`, `CONFIAR_PROXY=1`, `HOST` (padrão 127.0.0.1 com `CONFIAR_PROXY=1`; 0.0.0.0 na Render, `RENDER` definida), `CABECALHO_IP` (QA 21: cabeçalho do proxy com só o IP do cliente, ex.: `true-client-ip` na Render; só com `CONFIAR_PROXY=1`), `NODE_ENV=production` (exige `DATA_DIR`; com `ASAAS_API_KEY` exige `ASAAS_WEBHOOK_TOKEN`). Na Render (`RENDER` definida) é produção mesmo sem `NODE_ENV` e exige também `CONFIAR_PROXY=1` e `CABECALHO_IP` (QA 23). QA 24: todos os problemas de configuração são conferidos antes de abrir o banco e aparecem juntos (`server.js` mostra a lista em português, sem stack, e sai com 1); também recusa `SMTP_PORTA` 587/25 (só TLS direto), `ADMIN_USUARIO` fora de `[A-Za-z0-9._-]{3,40}`, `ADMIN_SENHA` fora de 6–200, `ADMIN_EMAIL`/`EMAIL_USUARIO` que não são e-mail; `ASAAS_*` sem espaços nas pontas; na Render avisa se `DATA_DIR` não está num disco montado. Node ≥ 22.13 (`node:sqlite` sem opção extra).
- Rodar: `cd nuvem && npm start`. Testes: `cd nuvem && npm test`.

### App (Electron)
- `main.js` só cuida de janela/segurança/IPC; toda a lógica está em `lib/nucleo.js` (testável sem Electron),
  usando `store.js` (um JSON por **conta** em `userData/contas/<usuario>/dados.json`), `sync.js`, `backup.js`,
  `api.js`, `corte.js`, `config.js`. A pasta antiga `userData/perfis/` (v2) é ignorada.
- Erros: `preload.js` monta `window.cc` dentro da página (`executeInMainWorld`) para o `Error` chegar com
  `.codigo`. Códigos locais: `NAO_AUTENTICADO` (nenhuma conta aberta), `PERFIL_NAO_ESCOLHIDO`,
  `ASSINATURA_INATIVA`, `SESSAO_EXPIRADA` (precisa sair e entrar de novo com senha), `BACKUP_INVALIDO`,
  `NAO_ENCONTRADO`, `DADOS_INVALIDOS` (inclui `entrar`/`registrar` sem senha), `NUVEM_INSEGURA` (app instalado com
  `CC_NUVEM_URL` sem `https://`: nada é enviado à nuvem).
- `EstadoLogin` traz também `ultimoPerfilId` (último perfil escolhido neste computador, só para pré-selecionar;
  `perfilAtual` sempre começa `null` ao abrir a conta). `conta.dias_restantes` é calculado no app (Brasília) a
  partir de `pago_ate`, para o contador funcionar sem internet; `conta.status` aparece `atrasada` quando a
  licença local venceu. `cc.estadoLogin()` consulta `/v1/eu` se houver internet.
- Regras de acesso no app: `cortes.*`, `estoque.*`, `clientes()` e `backup.carregar` exigem licença válida e
  perfil escolhido; `perfis.listar/criar/renomear/excluir/escolher` exigem licença válida (`perfis.atual` não).
  `perfis.criar/renomear/excluir`, `conta.*`, `pagamento.*`, `aparelhos.*`, `admin.*` exigem internet
  (`SEM_INTERNET`). `perfis.listar` sem internet devolve a lista em cache. Retornos: `perfis.criar`/`renomear` →
  `{id, nome}`; `perfis.excluir` → `{ok}`; `perfis.escolher` → `EstadoLogin`; `conta.mudarNome` → `{nome}`;
  `conta.mudarSenha` → `{ok}`; `pagamento.simular` → `{ok, pago_ate}` (e já libera: busca a licença nova antes de
  responder); `admin.acao` → cliente atualizado; `sairDaConta`/`removerContaDoComputador` → `{ok}`.
- Perfil renomeado/excluído em outro computador chega pela sincronização: o perfil em uso é renomeado, ou volta
  a `null` se foi excluído (a tela deve mostrar a escolha de perfil ao receber `perfilAtual: null`).
- Evento `sync` e `cc.sync.estado()` → `{online, pendentes, ultimaSync, sincronizando, erro, recebidos,
  licencaValida, precisaPagar, perfilAtual}`. `recebidos > 0` = chegaram cortes de outro computador.
  O **evento** `sync` traz também `conta` (mesmo formato de `EstadoLogin.conta`): pagou/admin mudou o vencimento/
  renomearam a conta em outro lugar → a tela atualiza a barra e a faixa "vence em N dias" sem sair da conta.
  Traz também `perfis` (`[{id, nome}]`, a lista guardada): perfil criado/renomeado/excluído em outro computador →
  "Quem está usando?" e Configurações → Perfis se atualizam.
  A cada rodada (30 s e após cada alteração) o app chama `/v1/eu` (licença e perfis atualizados) antes de subir e
  baixar cortes. Cortes recebidos também disparam o backup automático.
- **Vencimento na hora**: ao abrir a conta e a cada licença nova o núcleo agenda um timer para `valido_ate`
  (em etapas de no máximo 2^31−1 ms). Ao disparar — ou em qualquer chamada/rodada que encontre a licença vencida —
  emite `sync` com `precisaPagar: true`. **Liberação na hora**: enquanto `precisaPagar`, consulta
  `GET /v1/pagamento` a cada 5 s (continua tentando sem internet); com `licenca_ativa`, busca `/v1/eu`, valida a
  licença nova, emite `sync` com `precisaPagar: false` e sincroniza. Relógio e temporizador são injetáveis
  (`relogio`, `temporizador`, `intervaloPagamentoMs`) para os testes.
- Senha: sempre exigida para abrir a conta. Online confere na nuvem (e atualiza o hash local); offline confere o
  hash scrypt local, só se a conta já foi aberta neste computador e a licença local vale. O refresh token continua
  guardado (cifrado com safeStorage) só para sincronizar depois de um login offline; não existe função que abra a
  conta sem senha. `sairDaConta` só fecha a conta neste computador; `removerContaDoComputador` apaga os dados locais
  (o backup em Documentos fica) e, com internet, desconecta este computador da conta (libera a vaga; também encerra
  a sessão). Se a nuvem responder `MUITAS_TENTATIVAS` no login (alguém errando a senha de propósito), a conta já
  aberta neste computador é conferida com o hash local, como sem internet.
- **Sessão encerrada pela nuvem** (este computador foi desconectado em Computadores ou a senha foi trocada em outro
  computador): o `/v1/renovar` responde 401 → o núcleo apaga o refresh token **e a licença local** (não abre mais
  sem internet nem com a senha antiga), fecha a conta e emite `sync` com `sessaoEncerrada: true`,
  `erro: 'SESSAO_EXPIRADA'` e `mensagem`; a tela volta para a inicial. Para voltar: entrar de novo, com internet.
  A tela também chama `sairDaConta()` ao iniciar/recarregar (nada fica aberto por trás da tela inicial).
- Pesquisa e lista do Estoque (`estoque.listar`) usam a ordem do contrato (mais recente primeiro).
- Sincronização/backup (QA): cada envio tem no máximo 500 cortes **e** ~512 KB (a nuvem recusa > 1 MB); a retenção
  local não apaga corte com alteração pendente (some depois de subir); `recebidos` também conta cortes que sumiram
  (reset/retenção). Ao abrir uma cópia local nova (nunca sincronizada: dados.json perdido/corrompido, PC formatado,
  conta recriada), se o backup existente tem cortes que ela não tem, ele é copiado para
  `backup-controle-cortes-anterior-<data-hora>.json` (mesma pasta) antes de ser sobrescrito. `backup.carregar` recusa
  backup de outra conta (`BACKUP_INVALIDO`). Uma cópia em memória por conta (sair e entrar de novo não cria outra).
- **Arquivo da conta estragado (QA 27)**: `dados.json` que não pôde ser lido/entendido (defeito no disco `EIO`, arquivo
  cortado, lixo, formato errado) é guardado como `dados.json.corrompido-AAAA-MM-DD_HH-MM-SS` (mesma pasta; renomeia, ou
  copia se não der) por `store.criar` ANTES de a cópia nova gravar; ficam só as 3 mais novas. Sem conseguir guardar a
  cópia: erro (`ARQUIVO_OCUPADO`) e nada é gravado. A resposta do login traz `dadosRecuperados: true` uma vez e a tela
  mostra o aviso "Dados deste computador recuperados"; os dados voltam da nuvem. "Versão mais nova" (`VERSAO_NOVA`) e
  arquivo em uso não contam como estragado (nada é mexido). A tela inicial só olha: não mexe no arquivo. QA 28: a cópia
  que acabou de ser guardada nunca é a apagada (relógio do computador que voltou); se a leitura de `criar` funciona (defeito
  no disco passageiro), o arquivo bom é usado — nunca uma conta vazia por cima dele. QA 29: a conta com o arquivo
  danificado (ou só com a cópia `dados.json.corrompido-*`, sem `dados.json`) **continua na tela inicial**:
  `store.listarContas` devolve `{usuario (da pasta), nome: usuario, manterConectado: false, pendentes: 0, danificado: true}`;
  o círculo mostra "Entre para recuperar" e a caixa da senha explica; "Remover deste computador" funciona sem abrir o arquivo.
- **Datas (decisão do produto)**: a **baixa é sempre no dia do clique** — `cortes.darBaixa(id)` ignora qualquer data
  recebida e usa hoje (ou a data de entrada, se ela vier "do futuro" de outro computador); a tela não tem campo de data
  na baixa. `cortes.editar` **não altera `data_saida`** (o campo é ignorado). A **data de entrada** vai de **12 meses
  atrás até hoje** em `cortes.criar` e em `cortes.editar` quando muda (corte antigo pode ser editado sem mexer na
  data). Motivo: um ano digitado errado na saída fazia a retenção apagar o corte na hora, em todo lugar. A conta local
  (sincronização, backup) continua aceitando qualquer data válida que já exista. `cortes.darBaixa` num corte que já
  saiu → `JA_SAIU`.
- Uma licença nova recebida da nuvem (assinatura válida e emitida depois da guardada) zera o "maior horário visto".
- Variáveis: `CC_NUVEM_URL` (padrão `http://localhost:3000`), `CC_LICENCA_PUBLICA` (as duas só rodando pelo
  código-fonte). No app instalado (QA 22) o endereço vem de `desktop/lib/nuvem.json` (`npm run definir-nuvem https://...`).
  Códigos locais novos: `NUVEM_INSEGURA` também para certificado recusado; `VERSAO_NOVA` (dados de uma versão mais nova
  do programa — instalaram um instalador antigo por cima: o arquivo não é sobrescrito).
  Chave pública: `npm run copiar-chave` copia `nuvem/dados/licenca-publica.pem` para `desktop/lib/licenca-publica.pem`.
- Rodar: `cd desktop && npm install && npm start`. Testes: `npm test`. Instalador Windows: `npm run copiar-chave <pem>`,
  `npm run definir-nuvem https://...` e `npm run dist:win` (no Windows; no Linux o NSIS precisa do `wine`) — ou, o normal
  desde a QA 31, pelo GitHub Actions com a tag `bn-estoque-v<versão>` (ver "Atualização automática do programa").
