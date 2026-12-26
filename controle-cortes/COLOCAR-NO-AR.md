# Colocar o BN ESTOQUE no ar — passo a passo

Siga **na ordem**. Cada passo diz o que fazer e como conferir. Onde está escrito **(confirmar no painel)**, o nome do
botão ou da tela pode estar um pouco diferente no site (não deu para abrir o site da Render/Asaas daqui); procure algo
parecido. Ensaio completo feito em 26/12/2026 num computador de teste, com um "Gmail falso", um "Asaas falso" e um
"proxy da Render falso" (QA 24): todos os passos funcionaram.

**Regra de ouro:** senha, chave e token **só** no painel da Render (aba Environment) e no painel do Asaas. Nunca no
código, no GitHub, no WhatsApp, em e-mail ou nesta conversa. Se colar uma por engano: apague, gere outra e troque.

## Antes do dia (decisões)

- [ ] **Endereço da nuvem**: o instalador fica **preso** a ele. Usar o da Render (`https://<nome>.onrender.com`) ou um
      domínio próprio (ex.: `https://nuvem.bnestoque.com.br`, configurado antes na Render em Settings → Custom Domains,
      confirmar no painel). Trocar depois = mandar instalador novo para todos os clientes.
- [ ] **O código no GitHub**: a Render publica um "branch" do GitHub (normalmente o `main`). O programador junta as
      mudanças no `main` antes. Todo envio novo ao `main` vai para o ar sozinho (a nuvem fica ~1 min fora a cada vez).
- [ ] **Gmail do sistema** criado e com **verificação em duas etapas ligada** (sem ela o Google não mostra "Senhas de app").
- [ ] **Asaas**: conta real aprovada e uma conta **Sandbox** (de teste, separada: sandbox.asaas.com).
- [ ] **Computador Windows** com Node.js 22 LTS (nodejs.org) e a pasta do projeto baixada do GitHub (para o instalador).
- [ ] Cartão para a Render: precisa do plano **pago** (Starter, ~US$ 7/mês + disco ~US$ 0,25/GB por mês; conferir o
      preço no site). No plano grátis **não funciona**: não tem disco (os dados somem) e a Render bloqueia o envio de
      e-mail (portas 465/587).

## Passo 1 — Senha de app do Gmail (5 min)

1. Entrar no Gmail do sistema → myaccount.google.com → Segurança → **Senhas de app** (ou direto
   myaccount.google.com/apppasswords). Criar uma com o nome "BN ESTOQUE". Aparecem 16 letras (ex.: `abcd efgh ijkl mnop`).
2. **Apagar a senha de app antiga** (a que foi escrita numa conversa). Usar só a nova.
3. Não salvar em lugar nenhum: ela vai direto para a Render no passo 2 (se perder, gere outra).

## Passo 2 — Criar a nuvem na Render (20 min)

1. render.com → **New** → **Web Service** → conectar o GitHub → escolher o repositório `siteKael`.
2. Preencher (confirmar no painel):

   | Campo | Valor |
   |---|---|
   | Name | `bn-estoque` (vira o endereço `https://bn-estoque.onrender.com`; se o nome estiver ocupado, a Render mostra outro) |
   | Region | Virginia (US East) — a mais perto do Brasil |
   | Branch | `main` |
   | Root Directory | `controle-cortes/nuvem` |
   | Runtime / Language | Node |
   | Build Command | `npm install` |
   | Start Command | `node --no-warnings server.js` (**não** usar `npm start`: com ele a nuvem não recebe o aviso de desligar e cada atualização demora mais) |
   | Instance Type | **Starter** (pago) |
   | Health Check Path | `/v1` (em Advanced; opcional) |
   | Auto-Deploy | Yes (On Commit) |

3. **Disco** (em Advanced → Add Disk, ou depois na aba Disks): Name `dados`, **Mount Path `/var/data`**, Size `1` GB.
   O Mount Path tem de ser **igual** ao `DATA_DIR` abaixo, letra por letra.
4. **Environment Variables** (Add Environment Variable, uma por linha). Começar com o Asaas **Sandbox**:

   | Nome | Valor |
   |---|---|
   | `NODE_ENV` | `production` |
   | `NODE_VERSION` | `22` (a versão testada; confirmar no painel que a Render usa essa variável) |
   | `DATA_DIR` | `/var/data` |
   | `CONFIAR_PROXY` | `1` |
   | `CABECALHO_IP` | `true-client-ip` |
   | `ADMIN_USUARIO` | o seu usuário de admin, ex.: `bn.admin` (3 a 40 letras sem acento, números, `.` `-` `_`; **sem espaço e sem @**) |
   | `ADMIN_SENHA` | uma senha forte (12+ caracteres). Só vale na **1ª** vez; depois troque pelo programa |
   | `ADMIN_EMAIL` | o **seu** e-mail (recebe "Um computador novo quer entrar" da conta admin) |
   | `EMAIL_USUARIO` | o Gmail do sistema completo, ex.: `bnestoque.sistema@gmail.com` |
   | `EMAIL_SENHA_APP` | a senha de app do passo 1 (com ou sem os espaços) |
   | `EMAIL_REMETENTE_NOME` | `BN ESTOQUE` (opcional; já é o padrão) |
   | `URL_PUBLICA` | `https://bn-estoque.onrender.com` (o endereço que a Render mostrou no topo da página do serviço, **sem** `/` no fim) |
   | `ASAAS_API_KEY` | a chave do **Sandbox** (começa com `$aact_hmlg_`; colar inteira, com o `$`) |
   | `ASAAS_WEBHOOK_TOKEN` | deixar para o passo 4 — por enquanto ponha qualquer texto, ex.: `trocar-no-passo-4-xxxxxxxxxxxxxxxxxxxxxxxx` |

   **Não criar**: `PORT`, `RENDER`, `HOST` (a Render cuida; com `HOST=127.0.0.1` o deploy falha), `EMAIL_MODO`,
   `SMTP_HOST`, `SMTP_PORTA` (o padrão já é o Gmail: `smtp.gmail.com`, porta 465 com TLS direto — a porta 587 **não**
   funciona e a nuvem recusa subir com ela), `ASAAS_BASE_URL` (sem ela é o Sandbox), `SEGREDO_TOKENS` e
   `LICENCA_CHAVE_PRIVADA` (a nuvem gera as duas sozinha dentro do disco `/var/data` e o backup do disco as protege).
5. **Create Web Service**. Acompanhar a aba **Logs**. Deu certo quando aparecer:
   `Nuvem do Controle de Cortes rodando na porta 10000 (dados em /var/data).`
6. Se aparecer `ERRO: a nuvem do BN ESTOQUE NÃO subiu. Corrija estes N pontos:` — a lista diz **exatamente** qual
   variável falta ou está errada (vêm todas de uma vez). Corrigir na aba **Environment**, salvar e fazer o deploy de novo
   (Manual Deploy → Deploy latest commit, se não recomeçar sozinho).

## Passo 3 — Conferir a nuvem (5 min)

1. No navegador, abrir `https://bn-estoque.onrender.com/v1` → tem de mostrar `{"app":"controle-cortes-nuvem","versao":3,"ok":true}`.
2. **Teste do disco** (o mais importante): abrir `https://bn-estoque.onrender.com/v1/licenca/chave-publica` e anotar
   as últimas 6 letras antes de `END PUBLIC KEY`. Fazer **Manual Deploy → Deploy latest commit**, esperar o "rodando"
   e abrir de novo: **tem de ser igual**. Se mudou, o disco não está ligado ao `DATA_DIR` (tudo some a cada deploy):
   conferir o Mount Path `/var/data` (passo 2.3) antes de continuar.
3. No log **não** pode aparecer `AVISO IMPORTANTE: DATA_DIR=... não está num disco persistente` (mesmo problema).

## Passo 4 — Webhook do Asaas **Sandbox** (10 min)

O webhook é o aviso que o Asaas manda para a nuvem quando o cliente paga; é ele que libera a conta sozinha.
1. No **Sandbox** do Asaas: Integrações → **Webhooks** → Adicionar (confirmar no painel):
   - URL: `https://bn-estoque.onrender.com/v1/webhooks/asaas`
   - E-mail: o seu (o Asaas avisa se o envio falhar)
   - Versão da API: v3 · Webhook ativo: sim · Fila de sincronização: ativada · Tipo de envio: sequencial
   - Token de autenticação: clicar em **Gerar token** e **copiar** (o Asaas exige 32+ caracteres sem espaço e só mostra uma vez)
   - Eventos: marcar **todos os eventos de Cobrança** (os que começam com `PAYMENT_`). O Asaas só avisa os eventos
     marcados: com só "pagamento recebido/confirmado", o **estorno não bloquearia** o cliente. Conferir que estes 12
     estão marcados: `PAYMENT_RECEIVED`, `PAYMENT_CONFIRMED` (pagou), `PAYMENT_REFUNDED`, `PAYMENT_REFUND_IN_PROGRESS`,
     `PAYMENT_PARTIALLY_REFUNDED`, `PAYMENT_REFUND_DENIED` (estornos), `PAYMENT_CHARGEBACK_REQUESTED`,
     `PAYMENT_CHARGEBACK_DISPUTE`, `PAYMENT_AWAITING_CHARGEBACK_REVERSAL` (contestação), `PAYMENT_RECEIVED_IN_CASH_UNDONE`
     (dinheiro desfeito), `PAYMENT_DELETED`, `PAYMENT_RESTORED` (cobrança apagada/restaurada). Os outros a nuvem ignora.
2. Na Render → Environment → `ASAAS_WEBHOOK_TOKEN` = o token copiado (o mesmo, sem espaço) → salvar → deploy.
3. **Não** criar clientes nem cobranças à mão no Asaas: a nuvem faz isso quando o cliente clica em "Pagar agora".
4. Não ligar a "lista de IPs autorizados" da chave de API no Asaas (a Render não tem IP fixo).

## Passo 5 — Gerar o instalador (no computador Windows, 15 min)

No Prompt de Comando, dentro da pasta `controle-cortes\desktop` do projeto, um comando por vez:
```
npm install
npm run copiar-chave https://bn-estoque.onrender.com
npm run definir-nuvem https://bn-estoque.onrender.com
npm run conferir-instalador
npm run dist:win
```
- `copiar-chave` **baixa da nuvem** a chave pública da licença (não é segredo). Use **sempre com o endereço**: sem ele
  o comando pega a chave de teste do computador e avisa "ATENÇÃO ... DESENVOLVIMENTO".
- `conferir-instalador` tem de terminar com `OK: chave pública igual à da nuvem...`. Ele (e o `dist:win`) **se recusa**
  se a chave não for a da nuvem, se não conseguir falar com a nuvem, sem o endereço `https://` ou se achar algo
  parecido com senha nos arquivos do programa.
- O instalador sai em `desktop\dist\` (`BN ESTOQUE Setup <versão>.exe`).
- A cada versão nova: aumentar `version` em `desktop/package.json` e **nunca** mudar o `appId`.
- Se um dia a nuvem perder o disco (chave nova), **todos** os instaladores param de aceitar licenças: por isso o passo 3.2
  e o backup do disco.

## Passo 6 — Primeiro acesso do admin (5 min)

1. Instalar o programa e entrar com `ADMIN_USUARIO` / `ADMIN_SENHA`.
2. A tela pede para autorizar o computador: chega no `ADMIN_EMAIL` o e-mail **"Um computador novo quer entrar na
   conta ..."** → abrir → **Permitir**. O programa abre sozinho (este vira o computador principal do admin).
   Se o e-mail não chegar em 2 minutos: veja "Se der errado" (e-mail).
3. Trocar a senha do admin pelo programa (Configurações → Senha da conta) se a do passo 2 foi vista por alguém.
4. Na Render → Logs: se aparecer `AVISO: o cabeçalho true-client-ip (CABECALHO_IP) não veio no pedido`, a Render usa
   outro nome de cabeçalho para o IP do cliente. Tudo funciona, mas os limites de tentativas ficam valendo para todos os
   clientes juntos: perguntar ao suporte da Render "qual cabeçalho traz o IP do cliente" e trocar `CABECALHO_IP`.

## Passo 7 — Teste completo no Sandbox (20 min)

1. Num computador, criar uma conta de cliente de teste (usuário `teste.lancamento`, com um e-mail seu): o **código**
   chega por e-mail → a conta abre na tela de pagamento.
2. Na tela de pagamento: Pix → CPF e nome de teste → **Gerar cobrança** → aparece o Pix de **R$ 89,90**.
3. No **Sandbox** do Asaas: Cobranças → abrir essa cobrança → simular o pagamento (ex.: **Confirmar recebimento**;
   confirmar no painel). Em até 1 minuto o programa sai da tela de pagamento sozinho. Se não sair: Asaas → Webhooks →
   ver o envio (resposta 401 = token diferente; outro nome de evento = avisar o programador).
4. Em outro computador, entrar com a mesma conta → e-mail "Um computador novo..." → Permitir → abre e mostra os mesmos
   produtos. No 1º computador: Configurações → Computadores → **Bloquear** o 2º → ele fecha a conta.
5. **Estornos** (ainda no Sandbox, gerando uma cobrança nova e pagando como no item 3 para cada teste):
   - **Reembolso parcial** (ex.: devolver R$ 10,00): a conta **continua liberada**. Se o programa bloquear por um
     instante ("Pagamento estornado") e liberar sozinho em até 1 minuto, está certo (o Asaas às vezes avisa "estorno em
     processamento" antes). Se ficar bloqueada: Asaas → Webhooks → anotar a ordem dos eventos e avisar o programador.
   - **Reembolso total**: em até 1 minuto o programa mostra "Pagamento estornado. Para continuar usando, faça um novo
     pagamento." e, na aba Clientes do admin, a conta aparece como **Estornado**. Se continuar liberada: Asaas →
     Webhooks → conferir se os eventos de estorno do passo 4 estão marcados.
   - Clicar **Pagar** duas vezes seguidas sem pagar: aparece **o mesmo Pix** (não cria duas cobranças no Asaas).
6. Fazer o "Teste no Windows" (fim desta página) com este instalador.

## Passo 8 — Virar para o Asaas de verdade (15 min)

1. Na conta **real** do Asaas: Integrações → Chave de API → gerar (começa com `$aact_prod_`). Criar o webhook igual ao
   passo 4, com **Gerar token** de novo (o token do Sandbox não vale aqui).
2. Na Render → Environment, trocar **as três juntas** e salvar uma vez só:
   - `ASAAS_API_KEY` = a chave real (`$aact_prod_...`)
   - `ASAAS_WEBHOOK_TOKEN` = o token novo do webhook real
   - `ASAAS_BASE_URL` = `https://api.asaas.com/v3` (nova; **sem ela a chave real não funciona** e a nuvem não sobe)
3. Deploy → conferir o "rodando" no log.
4. Pagar **uma** mensalidade de verdade (R$ 89,90 no Pix, com o seu CPF) numa conta de teste: a conta tem de liberar
   sozinha. Depois, se quiser, estornar pelo painel do Asaas e bloquear essa conta na aba Clientes (programa do admin).
5. As contas de teste do Sandbox continuam na nuvem: bloqueie-as na aba **Clientes** do admin.
6. Instalador: **não** precisa gerar outro (ele guarda só o endereço da nuvem e a chave pública, que não mudaram).

## Se der errado

| O que aparece | O que fazer |
|---|---|
| Log: `ERRO: a nuvem do BN ESTOQUE NÃO subiu. Corrija...` | Corrigir as variáveis da lista (Environment) e fazer o deploy de novo. |
| Log: `AVISO IMPORTANTE: DATA_DIR=... não está num disco persistente` | Mount Path do disco ≠ `DATA_DIR`. Corrigir **antes** de ter clientes. |
| Log: `Falha ao enviar e-mail (smtp): 535` | Gmail recusou a senha: gerar outra senha de app (passo 1) e conferir `EMAIL_USUARIO`. |
| Log: `Falha ao enviar e-mail (smtp): TIMEOUT` ou `ECONNREFUSED`/`ETIMEDOUT` | A Render não deixou sair: plano grátis (bloqueia e-mail) ou `SMTP_PORTA` mexida (apagar). |
| Log: `AVISO: o cabeçalho true-client-ip ... não veio` | Passo 6.4. |
| Log: `AVISO: ASAAS_WEBHOOK_TOKEN tem menos de 32 caracteres` | Usar o token do "Gerar token" do Asaas (passo 4). |
| Cliente pagou e não liberou | Asaas → Webhooks → ver os envios: erro **401** = token diferente nos dois painéis (copiar de novo, sem espaço). Se o Asaas avisar que a **fila foi pausada/interrompida**, corrigir e **reativar a fila** no painel do Asaas (os avisos parados são reenviados). Em último caso, liberar o cliente na aba Clientes ("Dar mais um mês"). |
| Programa: "O sistema de pagamento recusou a cobrança" | Chave do Asaas errada ou de outro ambiente (Sandbox × real): conferir passo 8.2. |
| Programa: "Não foi possível fazer uma conexão segura..." | Data/hora do computador do cliente erradas, ou rede de empresa/hotel. |
| `conferir-instalador`: `NÃO é a da nuvem` | Rodar de novo `npm run copiar-chave https://<nuvem>` (passo 5). |

## Backup e nuvem fora do ar

- **Backup**: a Render tira uma "foto" (snapshot) do disco **todo dia** e guarda por pelo menos 7 dias (aba **Disks** →
  Snapshots; confirmar no painel). O disco tem tudo: clientes, produtos, pagamentos **e a chave da licença**.
  - **Nunca** apagar o disco nem o serviço. Perder a chave = todos os programas instalados param de aceitar licenças.
  - Uma vez por mês, pedir ao programador uma cópia de `/var/data` guardada fora da Render (pelo Shell/SSH da Render).
  - Restaurar um snapshot **volta tudo** para aquele dia (o que foi feito depois se perde): só em caso de desastre.
- **Nuvem fora do ar**: quem já está com o programa aberto continua trabalhando (sincroniza quando voltar). Mas **ninguém
  consegue abrir a conta** (entrar sempre precisa da nuvem). O que fazer:
  1. Render → serviço → **Logs/Events**: se o último deploy falhou, **Rollback** para o anterior que funcionava
     (Events → deploy anterior → Rollback; confirmar no painel).
  2. Se não houve deploy: Manual Deploy → **Restart service** (confirmar no painel) e olhar status.render.com.
  3. Avisar os clientes para **não fechar** o programa até voltar.

## Depois do lançamento

- **Atualizações do programa**: hoje o programa não se atualiza sozinho. Decidir: atualização automática (o programa
  baixa a versão nova de um endereço nosso) ou instalador novo enviado aos clientes. A nuvem se atualiza sozinha pela
  Render a cada envio ao GitHub.
- Assinatura de código do instalador (o Windows para de avisar "o Windows protegeu o computador").
- Futuro opcional: domínio próprio (ex.: `bnestoque.com.br`, ~R$ 40/ano) para enviar e-mail de `nao-responda@...`
  (o Gmail grátis manda até ~500 e-mails por dia).

## Teste no Windows antes de lançar

O programa nunca rodou num Windows de verdade. Fazer este teste (≈ 1 hora) num computador com Windows 10 ou 11,
de preferência um que **não** seja de programador, com o instalador final (`npm run dist:win`). Anotar o que falhar.

1. **Instalar**: abrir o `BN ESTOQUE Setup ....exe`. O Windows vai avisar "o Windows protegeu o computador" (falta a
   assinatura de código): clicar em "Mais informações" → "Executar assim mesmo". Instalar com as opções padrão.
2. **Abre?** O programa abre pelo atalho da área de trabalho e mostra a tela inicial (e não "Erro ao iniciar").
   Se não abrir de jeito nenhum, avisar o programador (a primeira suspeita é a "integridade do asar").
3. **Ícone e nome**: aparecem o ícone e o nome "BN ESTOQUE" na barra de tarefas, no menu Iniciar e no atalho.
4. **Criar conta e entrar** com internet: o código chega no e-mail, a conta abre, dá para registrar um produto.
   Isso confirma que o programa fala com a nuvem de produção (https).
5. **Usuário do Windows com acento e espaço**: criar um usuário do Windows chamado, por exemplo, `João Ção`, entrar
   com ele, instalar e repetir o passo 4. Conferir em Configurações → Backup → "Abrir a pasta" que a pasta abre.
6. **Duas vezes**: com o programa aberto, clicar de novo no atalho. Deve só trazer a mesma janela para frente
   (nunca abrir uma segunda janela).
7. **Manter conectado**: entrar marcando "Manter conectado", fechar e abrir o programa: deve entrar sem pedir a senha.
   Depois "Sair da conta" e conferir que pede a senha de novo.
8. **Sem internet**: com a conta aberta, desligar o wi-fi/cabo: o programa continua funcionando e registra produtos.
   Religar: em até 1 minuto aparece "sincronizado" e os produtos aparecem em outro computador.
9. **Data e hora erradas**: fechar o programa, mudar a data do Windows para o ano que vem (desligar "Definir horário
   automaticamente") e tentar entrar: deve aparecer a mensagem "Não foi possível fazer uma conexão segura... Confira se
   a data e a hora deste computador estão certas" (e não travar). Voltar a data certa.
10. **Data e fuso**: com o Windows em "(UTC-03:00) Brasília", registrar um produto às 22h ou depois: a data do produto é a
    de hoje (não a de amanhã). A data aparece como dd/mm/aaaa.
11. **Nome do computador**: no e-mail "Um computador novo quer entrar", o sistema aparece como "Windows 10 ..." ou
    "Windows 11 ..." certo para aquele computador.
12. **Antivírus**: com o Windows Defender ligado (padrão), usar o programa por uns 15 minutos lançando e dando baixa:
    não pode aparecer "Não foi possível gravar neste computador". Se o Defender bloquear o programa, anotar a mensagem.
13. **Backup**: Configurações → "Baixar backup" e "Carregar backup" com o arquivo baixado. Testar também com o backup
    na pasta Documentos do OneDrive, se o computador usar OneDrive.
14. **Atualizar por cima**: com produtos registrados, gerar uma versão nova (aumentar `version` no `package.json`), instalar
    por cima **sem desinstalar**: os produtos, as contas e o "Manter conectado" continuam lá.
15. **Voltar versão**: instalar a versão anterior por cima da nova não pode apagar nada (se aparecer "versão mais nova
    do BN ESTOQUE", é o esperado: instalar a nova de novo).
16. **Desinstalar** pelo "Adicionar ou remover programas": o programa some; a pasta `Documentos\BN Estoque` (backup) fica.
17. **Rede de empresa (se algum cliente tiver)**: se o cliente usa proxy obrigatório ou firewall que "abre" o HTTPS, o
    programa pode dizer "Sem internet" ou "conexão segura" mesmo com o navegador funcionando — hoje ele não usa o proxy
    do Windows. Anotar e avisar o programador.
