# Segurança — Controle de Cortes

## Em resumo

- **Quem decide se o cliente pagou é o nosso servidor (a nuvem), nunca o computador do cliente.**
  O app só abre os dados de verdade quando a nuvem diz que a mensalidade está em dia.
- **Abrir a conta exige internet, sempre** (QA 17): a nuvem confere a senha (ou o "Manter conectado"), se o
  computador foi aprovado pelo e-mail da empresa e se não foi bloqueado. Sem internet aparece "Sem internet. Para
  abrir a conta é preciso estar conectado." — não existe mais senha guardada no computador.
- **Com a conta já aberta, a internet pode cair**: o trabalho continua (fila de envio) até o fim do período pago,
  usando uma "licença" assinada digitalmente pela nuvem. Essa licença vence às 23:59:59 (Brasília) do último dia pago, sem
  dias de tolerância — e, se o app estiver aberto nessa hora, ele trava na hora e mostra o pagamento.
  Não dá para falsificá-la nem esticar o prazo: qualquer alteração quebra a assinatura.
- **Os dados ficam na nuvem.** Quem não paga não sincroniza, não acessa outros computadores e não
  recebe licença nova. Mesmo que alguém "hackeie" o app no próprio computador, só consegue mexer na
  cópia local que já tinha — e por pouco tempo.
- **Uma empresa nunca vê os dados de outra.** Toda consulta no servidor é filtrada pela conta de
  quem está logado, e o servidor confere isso em cada pedido.
- **Computador novo só entra com "Permitir" no e-mail da empresa.** A senha certa não basta: um e-mail
  "Um computador novo quer entrar na conta…" chega com os botões **Permitir** / **Bloquear**. O 1º computador
  (o do cadastro) é o **principal**: só ele gerencia os outros (remover, bloquear, desbloquear).
- **Trocou a senha, já era**: todos os outros computadores fecham a conta no primeiro contato com a nuvem
  (inclusive os de "Manter conectado"); nada de prazo de 24 horas.
- **"Manter conectado"** (opcional, por computador): abre sem digitar a senha, mas ainda conferido pela nuvem.
  "Sair da conta" desliga.
- Os perfis (até 3 por conta) podem ter um **PIN de 6 números** (opcional), conferido na nuvem; 5 erros travam o
  perfil por 15 minutos; "Esqueci meu PIN" manda um código para o e-mail da empresa.
- **Senhas não são guardadas**, só uma "impressão digital" (hash) que não pode ser revertida.
- **Na aba Clientes, toda ação do administrador pede a senha dele de novo** (dar mais um mês, bloquear...).
- **"Esqueci minha senha"**: código de 6 números no e-mail da empresa; a senha nova derruba a conta em TODOS os
  computadores. A resposta é a mesma exista ou não o usuário (ninguém descobre quais contas existem).
- **O backup no computador não tem senha nem token** de acesso, só os cortes.
- **Atualização do programa (QA 31)**: o programa instalado só aceita versões novas publicadas no GitHub do projeto
  (`kaelzin22/siteKael`, fixo dentro do programa) e confere a "impressão digital" (sha512) do arquivo baixado. **Quem
  consegue publicar no GitHub do projeto consegue mandar um programa para todos os clientes**: a conta do GitHub tem de
  ter **verificação em duas etapas** ligada e senha forte (ver seção 10).
- **Antes de colocar no ar**: usar HTTPS, trocar a senha do admin `mickael2254`, definir as variáveis
  secretas e fazer backup do servidor (checklist no fim).

Honestidade: nenhum programa instalado no computador de outra pessoa é 100% à prova de modificação.
O que garantimos é que **modificar o app não dá acesso à nuvem nem a dados novos**, e que a cópia
local para de abrir em poucos dias se a mensalidade não for paga. Para um cliente comum, burlar isso
dá mais trabalho do que pagar R$ 89,90.

---

## Parte técnica

### 1. Como a cobrança é garantida

| Camada | O que faz | Onde |
|---|---|---|
| Nuvem decide | `status` e `pago_ate` só mudam pelo webhook do Asaas (autenticado), pela simulação do **modo teste** (que não existe em produção: sem `ASAAS_API_KEY` e `NODE_ENV` ≠ production, senão 404) ou pelo super admin (com a senha dele em cada ação). Nenhuma rota de cliente aceita esses campos. O **teste grátis** (`teste_ate`) também só é gravado pelo super admin, com a senha, em 24/48/72 h contadas pelo relógio da nuvem; nunca para conta bloqueada (`409 CONTA_BLOQUEADA`), e bloquear durante o teste trava na hora. | `nuvem/lib/pagamento.js`, `nuvem/lib/admin.js` |
| Sync e perfis exigem pagamento | `GET/POST /v1/sync` e criar/renomear/excluir perfis respondem `402 ASSINATURA_INATIVA` se a conta não está `ativa` com hoje (Brasília) ≤ `pago_ate`. **Sem tolerância.** Conta `pendente`/`cancelada` nunca sincroniza. | `nuvem/lib/auth.js` |
| Licença offline | Token Ed25519 `base64url(payload).base64url(assinatura)` com `valido_ate = pago_ate às 23:59:59 de Brasília`, amarrado à conta e ao `device_id`. Conta pendente/vencida recebe licença já vencida. Em teste grátis, `valido_ate` = fim do teste (com hora) e o payload leva `teste: true` — assinado, então não dá para esticar o teste nem trocar a mensagem; o relógio voltado continua dando `RELOGIO_ATRASADO`. | `nuvem/lib/licenca.js`, `desktop/lib/licenca.js` |
| Vencimento com o app aberto | O app agenda um timer para `valido_ate`; ao vencer trava cortes/estoque/perfis (`ASSINATURA_INATIVA`) e só libera com uma licença nova assinada (consulta a nuvem a cada 5 s). | `desktop/lib/nucleo.js` |
| Relógio | O app guarda o **maior horário já visto**; se o relógio voltar mais de 10 min (ou estiver 1 dia antes da emissão da licença) → `RELOGIO_ATRASADO`. Ao renovar online, o app pode realinhar esse valor com o horário do servidor. | `desktop/lib/licenca.js` |
| Chave pública embutida | O app tem só a chave **pública**; ela deve vir dentro do instalador, nunca ser baixada do servidor em tempo de execução (senão um servidor falso poderia trocar a chave). Ela só é baixada **na hora de gerar o instalador** (QA 24: `npm run copiar-chave https://<nuvem>` → `GET /v1/licenca/chave-publica`, por https com certificado conferido) e a conferência do instalador recusa uma chave diferente da nuvem do `nuvem.json`. | `desktop/scripts/`, `nuvem/lib/app.js` |

**O que um cliente mal-intencionado PODE fazer** (limitações inerentes a app desktop):
- Modificar o JavaScript do app instalado (o código do Electron não é secreto) e remover a checagem
  da licença. Com isso ele continua usando **a cópia local que já tinha**, só naquele computador.
- Ler o arquivo local de dados e o backup (são dele).

**O que ele NÃO consegue**:
- Sincronizar, baixar dados de outro computador, ou usar a nuvem sem pagar (o servidor recusa).
- Fabricar ou estender uma licença (precisaria da chave privada, que só existe no servidor).
- Mudar o próprio `pago_ate`/status (nenhuma rota aceita; o webhook exige o token secreto do Asaas).
- Usar a licença de um computador em outro (`device_id` assinado).
- Ter mais de 3 perfis ou 3 computadores (limite aplicado no servidor).
- Liberar a própria conta pela rota de simular pagamento (ela só existe em modo teste; em produção é 404).

Defesa em profundidade: mesmo que uma camada falhe (ex.: app modificado), as outras continuam valendo.

Pontos que a auditoria fechou no app (não dependem de o cliente ser "hacker"):
- O app decide "precisa pagar" **só pela licença assinada** — nunca pelo `super_admin`/`status` que vem
  em JSON da nuvem ou do arquivo local (ambos poderiam ser falsificados: arquivo editado à mão ou
  `CC_NUVEM_URL` apontando para um servidor falso).
- No app instalado a chave pública vem **só** de dentro do instalador (`desktop/lib/licenca-publica.pem`);
  `CC_LICENCA_PUBLICA` e a chave de desenvolvimento só valem rodando pelo código-fonte. "Instalado" = `app.isPackaged`
  **ou** código rodando de dentro de um `.asar` (QA 15): `isPackaged` só olha o nome do executável, e renomear o
  `BN ESTOQUE.exe` para `electron.exe` (ou abrir o `app.asar` com o Electron baixado) fazia o app instalado, sem mudar
  uma linha, aceitar a chave pública do próprio cliente (`desktop/lib/config.js`, `estaEmpacotado`).

Riscos que continuam (conhecidos e aceitos por enquanto):
- **Clonar a pasta do app** (`aparelho.json` + conta) para outro PC faz os dois parecerem o mesmo
  computador para a nuvem. Mitigado (auditoria final): **um computador = uma sessão** — entrar com a senha
  num `device_id` encerra a sessão anterior daquele `device_id` assim que a nova é usada (`nuvem/lib/auth.js`,
  `confirmarFamilia` — no primeiro uso e não no login, para uma resposta de login perdida não derrubar o programa;
  um login novo encerra na hora o login anterior que nunca foi usado, senão um login extra descartado furava a regra), então
  o original e o clone não usam a conta online juntos (um derruba o outro). Continua possível usar o clone
  **sem internet** até a licença local vencer. Melhoria futura: amarrar o `device_id` à máquina (MachineGuid).
- **App modificado** (JavaScript alterado) pode chamar `DELETE /v1/uso` logo depois de cada sincronização
  e quase nunca ocupar vaga: até 5 computadores (o limite de cadastrados continua valendo) em vez de 3.
- **Sem internet** não há como contar computadores em uso: um 4º/5º computador já cadastrado usa a conta
  offline até a licença vencer (as alterações dele só sobem quando houver vaga).
- **Estorno / contestação** (QA 24, decisão do dono: "bloqueia na hora"): `PAYMENT_REFUNDED`,
  `PAYMENT_REFUND_IN_PROGRESS`, `PAYMENT_CHARGEBACK_REQUESTED`, `PAYMENT_CHARGEBACK_DISPUTE` e
  `PAYMENT_RECEIVED_IN_CASH_UNDONE` tiram na hora o tempo que AQUELE pagamento deu (mesmo que não seja o último; os
  seguintes são recontados; mês dado pelo admin fica). Sem acesso: sync/perfis 402 com "Pagamento estornado. Para
  continuar usando, faça um novo pagamento.", licença nova já vencida (com `estornado: true` assinado) e o teste grátis
  em andamento acaba junto. Estorno antes do aviso de pagamento (fora de ordem) impede o crédito. Contestação ganha
  (`PAYMENT_AWAITING_CHARGEBACK_REVERSAL`) ou estorno negado (`PAYMENT_REFUND_DENIED`) devolvem o mês (uma vez) — cada
  um só desfaz o PRÓPRIO motivo (QA 25: estorno feito + contestação ganha não devolve o mês; aviso de contestação que
  chega depois da vitória não trava de novo); "recebimento em dinheiro desfeito" volta a valer quando a mesma cobrança é
  paga de novo. `PAYMENT_RESTORED` (cobrança apagada restaurada, em aberto) não devolve nada. QA 26 (conferido contra um modelo independente das regras): o vencimento é refeito como se o pagamento estornado nunca tivesse entrado (meses pagos, mês devolvido e "+1 mês"/"definir vencimento" do admin, na ordem em que entraram) — mês que já tinha passado ou que o admin já tinha apagado não tira nada do que veio depois; a mensagem de estorno e o fim do teste grátis só quando o estorno tirou o acesso pago que a conta tinha; contestação ganha que chega antes de tudo fica guardada. Limite: o computador que está aberto e **sem internet** só trava na próxima conexão ou quando a
  licença dele vencer (no máximo o `pago_ate` que ele já tinha).
  QA 27 (decisões do dono, conferido de novo contra o modelo independente): **estorno negado / contestação ganha devolve o
  pagamento ao LUGAR dele** no histórico (como se nunca tivesse sido estornado) e o vencimento é refeito — antes o mês
  entrava de novo inteiro a partir do dia do "desfeito" (mês de 29 dias usados, estornado e devolvido no dia seguinte =
  quase um mês de graça). Mês que já passou: o acesso fica como está (precisa pagar; a mensagem de estorno sai se foi o
  estorno DESTE pagamento que travou — `contas.estornado_por`); não desbloqueia conta bloqueada pelo admin nem devolve o
  teste grátis que o estorno acabou. "Recebimento em dinheiro desfeito" + a mesma cobrança paga de novo continua sendo
  dinheiro novo (30 dias a partir do novo pagamento). **Reembolso parcial (`PAYMENT_PARTIALLY_REFUNDED`) não trava** (o
  dono devolve parte do valor, ex.: desconto): fica `reembolso_parcial` no histórico; se um "estorno em processamento"
  (`PAYMENT_REFUND_IN_PROGRESS`, motivo próprio) já tinha travado, o parcial devolve o pagamento ao lugar dele; estorno
  total (`PAYMENT_REFUNDED`) e contestação continuam travando. **Cada mensalidade (e o "+1 mês" do admin) = 30 dias
  exatos** a partir de max(hoje, `pago_ate`); vencimentos já gravados não mudam. **"Pagar" de novo devolve a mesma
  cobrança em aberto** (mesma forma e CPF/CNPJ, mesmo Asaas, não vencida, não apagada — `PAYMENT_DELETED` —, estornada
  ou paga); dois cliques juntos esperam um pelo outro; o limite de cobranças por hora continua.
  QA 28: só se reaproveita a cobrança do **mesmo CPF/CNPJ digitado agora** (`cobrancas.cpf_cnpj`; antes valia o último
  CPF da conta e o Pix/boleto de outro pagador podia voltar). "Estorno em processamento" que chega **depois** do reembolso
  parcial do mesmo pagamento (fila fora de ordem) é ignorado — antes travava e nada mais destravava; estorno total
  (`PAYMENT_REFUNDED`) e contestação depois do parcial continuam travando na hora.
  QA 29: cobrança Pix criada no Asaas cujo código não veio é guardada e reaproveitada (mesma forma e CPF/CNPJ) no próximo
  clique, que só busca o código de novo — nada de cobranças perdidas em aberto no Asaas. Conhecido e aceito: depois de um
  reembolso parcial, um "estorno em processamento" de um SEGUNDO reembolso do mesmo pagamento também é ignorado; o
  acesso cai quando chega o `PAYMENT_REFUNDED` (estorno total).
  QA 30: o Asaas só avisa os eventos marcados no webhook — o guia (COLOCAR-NO-AR.md, passo 4) mandava marcar só
  "pagamento recebido/confirmado" e, seguido à risca, nenhum estorno, contestação ou cobrança apagada chegava à nuvem
  (o estorno não bloqueava). Agora o passo 4 manda marcar todos os eventos de Cobrança e lista os 12 que a nuvem trata
  (teste `qa30-guia-webhook` confere que a lista acompanha o código).
- **Computador compartilhado (mesmo usuário do Windows)**: quem mexe nos arquivos da conta pode trocar o
  `senha_hash` do `dados.json` por um de senha que ele conhece, abrir a conta sem internet e, ao reconectar, a
  sincronização usa o refresh token guardado (o `safeStorage`/DPAPI protege contra **outro** usuário do Windows, não
  contra o mesmo). Com isso ele usa a conta online (cortes, perfis, remover computadores) sem saber a senha; trocar a
  senha e as ações de admin continuam pedindo a senha de verdade na nuvem. Ele já conseguiria ler os cortes no
  `dados.json` e rodar um app modificado. Melhoria futura (decisão de produto): cifrar o refresh token com uma chave
  derivada da senha (scrypt), para a sincronização depois de uma abertura offline exigir a senha certa.
- Quem edita o arquivo local pode apagar o "maior horário visto" e voltar o relógio; isso só estende o
  uso **offline e local** de uma licença que já existia, e some na próxima vez que conectar.

### 2. Isolamento entre empresas
- O `conta_id` vem **sempre do token** assinado pelo servidor, nunca do corpo da requisição.
- Toda consulta de cortes/perfis/aparelhos filtra `WHERE conta_id = ?` (perfil de outra conta → 404).
- Os IDs de corte são UUIDs gerados no app. No `POST /v1/sync` o servidor confere: se já existe um
  corte com aquele id **de outra conta**, a mudança é recusada (não sobrescreve dado alheio).
- Rotas de admin exigem `super_admin = 1` no banco (não só no token) **e**, em cada ação, a senha do
  super admin conferida contra o hash do banco (senha errada não muda nada; 5 erros em 15 min → 429).
- Toda ação do admin fica registrada (QA 24) na tabela `acoes_admin` (quando, qual admin, qual conta, ação, situação
  antes/depois; nunca a senha) e numa linha `[admin] ...` do log da hospedagem; senha errada também vai para o log.
- Troca do Asaas (modo teste → Sandbox → conta real) com o mesmo banco (QA 24): cliente e cobrança do Asaas anterior
  não são reaproveitados (`contas.asaas_ambiente`, `cobrancas.ambiente`) — antes o cliente nunca conseguia pagar com
  aquele CPF ("Cliente inexistente") e a cobrança falsa/do Sandbox aparecia como a cobrança a pagar.

### 3. Senhas
- `scrypt` (N=2^15, r=8, p=1, salt aleatório de 16 bytes, saída de 32 bytes), formato versionado
  `scrypt$N$r$p$salt$hash` para poder aumentar o custo no futuro.
- Comparação em tempo constante; hash malformado nunca derruba o servidor (retorna "senha errada").
- Senhas limitadas a 1024 caracteres (evita gastar CPU de propósito).
- Nas rotas HTTP o scrypt roda **assíncrono** (threadpool): conferir senha não trava o servidor (antes,
  ~80 ms de event loop parado por login — uma conta grátis + login certo em rajada derrubava a sincronização
  de todos). Por isso os limites de senha errada contam a tentativa **antes** de conferir e devolvem se não
  era senha errada (contar depois deixaria N pedidos simultâneos passarem juntos).
- Login com limite de tentativas por IP (20/15 min) e por usuário (20 senhas **erradas**/15 min, mesmo
  vindo de IPs diferentes) e mensagem genérica ("usuário ou senha incorretos"). Para um atacante não trancar o dono
  para fora, a senha errada vinda de um computador **já aprovado** da conta conta num limite separado (por
  computador) — antes o app conferia a senha localmente nesse caso; desde a QA 17 não há mais senha no computador.
  Gerar cobrança: 10 por conta/hora.
- A senha é da **conta**. Abrir a conta é **sempre** conferido pela nuvem (senha, ou o token do "Manter conectado");
  **não existe mais hash da senha no computador** (arquivos antigos têm o `senha_hash` apagado ao serem lidos).
  Trocar a senha revoga as outras sessões da conta (o computador que trocou continua).

### 4. Tokens
- **Access token**: 15 minutos, HMAC-SHA256 com segredo de 32 bytes (`SEGREDO_TOKENS`), contém
  `typ`, `iat`, `exp`. Verificação em tempo constante.
- **Refresh token**: 32 bytes aleatórios, 60 dias, guardado **só como SHA-256** no banco, rotacionado
  a cada uso. Se um refresh antigo for reapresentado (sinal de roubo), a família inteira é revogada.
- `POST /v1/sair` revoga o refresh; trocar senha revoga as demais sessões; remover aparelho revoga as
  sessões daquele aparelho.
- No computador, o refresh token fica **só em memória**, a não ser com **"Manter conectado"**: aí vai para o
  arquivo da conta cifrado com `safeStorage` do Electron (DPAPI no Windows / Keychain no macOS) e abre a conta sem
  digitar a senha — mas sempre via `POST /v1/renovar`, conferido pela nuvem (senha trocada, computador bloqueado ou
  removido → pede a senha / recusa). Sem "Manter conectado", fechar o programa encerra a sessão na nuvem
  (`POST /v1/sair`). Se o sistema não oferecer cofre (Linux sem chaveiro), o refresh do "Manter conectado" fica em
  texto no arquivo, protegido só pelas permissões do usuário do sistema. O access token fica só na memória.

### 5. Backup local
- O arquivo `Documentos/BN Estoque/<usuario>/backup-bn-estoque.json` contém **só cortes**
  e metadados (nome, data). Não contém senha, hash de senha, tokens nem licença.
- O nome da pasta (aqui e em `userData/contas/`) vem do nome de usuário, validado (`[A-Za-z0-9._-]`, 3–40, nunca só
  pontos) contra *path traversal* (ex.: `../../Windows`). Nomes que o Windows não aceita ou "encurta" (`CON`, `NUL`,
  `aux.x`, `COM1`, ponto no início/fim) viram `~<hex>` (o `~` não existe em usuários, então não colide); o caminho
  mais longo possível fica bem abaixo de 260 caracteres. Gravação atômica (arquivo temporário + renomear): um link
  simbólico plantado no lugar do arquivo é substituído, não seguido.
- "Carregar backup" (arquivo escolhido na janela do sistema; a tela não passa caminho): até 50 MB e 200 mil cortes,
  cada campo validado, ids só UUID (sem `__proto__`), backup de outra conta recusado; os cortes restaurados sobem
  pela sincronização normal (logo, só se a conta estiver paga). Limite conhecido: um arquivo de 50 MB feito de
  propósito (milhões de `{}`) segura o programa uns 15 s e ~1 GB de memória antes de ser recusado — só se a própria
  pessoa escolher esse arquivo.

### 6. Webhook do Asaas
- Header `asaas-access-token` comparado em tempo constante com `ASAAS_WEBHOOK_TOKEN`. Sem a variável
  definida, o webhook fica **desligado** (responde erro), nunca "aberto".
- Idempotência: cada `payment.id` (ou id do evento) é gravado; reenvio do mesmo evento não soma
  outro mês. A simulação do modo teste passa pela **mesma função** (e também é idempotente).
- Só eventos `PAYMENT_RECEIVED`/`PAYMENT_CONFIRMED` de cobranças **criadas por nós** (ligadas a uma
  conta) contam; o valor recebido deve ser um número ≥ o cobrado (pagamento avulso, só com `externalReference`:
  valor numérico ≥ mensalidade; valor em texto, null ou menor é ignorado).

### 7. App Electron (hardening)
- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, sem módulo `remote`.
- `preload.js` não expõe `ipcRenderer`: só um canal único (`cc`) e o `window.cc` congelado. O main
  aceita apenas nomes de uma lista fechada e só de mensagens vindas da própria tela do app.
- O processo main **valida todos os argumentos** vindos da tela (a tela é tratada como não confiável);
  nenhum caminho de arquivo vem da tela (backup usa as janelas "Salvar/Abrir" do sistema).
- Navegação, `window.open` e `<webview>` bloqueados; permissões (câmera, microfone etc.) negadas.
  Se um dia for preciso abrir o link do boleto, fazer pelo main com `shell.openExternal` **só** para
  `https://` em domínios do Asaas (nunca repassar URL qualquer vinda da tela).
- CSP restrita no `index.html` (`default-src 'self'`, sem `unsafe-inline`/`unsafe-eval`, sem scripts externos,
  `object-src`/`frame-src`/`base-uri`/`form-action` `'none'` — os dois últimos não são cobertos por `default-src`).
- DevTools: desligadas no app instalado (`devTools: false`, QA 22); pelo código-fonte continuam. Mesmo abertas, só
  dariam acesso ao mesmo `window.cc` da tela (a lista fechada acima). O `renderer/mock-cc.js` (contas de exemplo, painel
  Demonstração) **não vai no instalador** (QA 22): se o preload falhasse, a tela mostraria "Erro ao iniciar" em vez de um
  programa falso que não grava nada.
- **Versão de demonstração (QA 31)**: `npm run dist:demo` (`electron-builder-demo.json`) gera outro programa ("BN ESTOQUE
  Demonstração", appId `br.com.bnestoque.demo`, outra pasta de dados) com o mock e `demo/main-demo.js`: sem preload/IPC,
  sem núcleo, sem licença, sem atualização, rede recusada no processo principal (e o corretor ortográfico não baixa
  dicionário), DevTools desligadas, mesma CSP/sandbox/fuses. O instalador de verdade recusa gerar com o mock, a pasta
  `demo/` ou a configuração da demonstração (`conferir-instalador.js`: beforePack olha a configuração, afterPack o `app.asar`).
- **App instalado x ambiente (QA 22)**: o endereço da nuvem vem só de `desktop/lib/nuvem.json` (dentro do instalador);
  `CC_NUVEM_URL` é ignorada. `NODE_TLS_REJECT_UNAUTHORIZED` é apagada ao iniciar (com `=0` posto no Windows para outro
  programa, o app aceitava qualquer certificado). Fuses do Electron: `RunAsNode`, `NODE_OPTIONS` e `--inspect` desligados,
  só carrega do `app.asar`, com conferência de integridade do `app.asar` no Windows. Certificado recusado (relógio errado,
  wi-fi de hotel, alguém no meio) → `NUVEM_INSEGURA` com mensagem clara, nada enviado.
- Tela não usa `innerHTML` com dados do usuário sem escapar (evita XSS por nome de cliente).

### 8. Servidor
- Limite de tamanho de corpo (JSON), validação de tipos/tamanhos de todos os campos, rate limit.
- Erros não vazam stack trace para o cliente.
- Nada de regex com retrocesso em texto do atacante (ex.: as barras do fim do caminho são tiradas num laço;
  `/\/+$/` levava ~0,4 s por pedido de 16 KB, sem login).
- Arquivos de chave com permissão `0600`; pasta `nuvem/dados/` fora do Git (`.gitignore`).

### 9. Conta, e-mail e computadores (QA 17) — modelo de ameaça

**O cenário que isto derrota:** um funcionário sabe a senha da conta e (a) instala o programa no computador de casa,
ou (b) continua usando um computador antigo depois que o dono troca a senha.

| Camada | O que protege | O que NÃO protege |
|---|---|---|
| **E-mail da empresa verificado** (cadastro só depois do código de 6 números; conta antiga informa e confirma no próximo login — `EMAIL_PENDENTE`) | Garante um canal só do dono para aprovar computadores, recuperar senha e PIN. Trocar o e-mail: só no computador principal, com a senha + código no e-mail NOVO, e aviso no antigo. | Quem tem acesso à caixa de e-mail do dono controla a conta (é a "chave mestra"). Proteja o e-mail com verificação em duas etapas. |
| **Aprovação de computador por e-mail** (`APARELHO_AGUARDANDO`) | Senha certa num computador desconhecido NÃO abre a conta: o dono recebe "Um computador novo quer entrar…" com nome/sistema do computador e horário de Brasília, e decide **Permitir** ou **Bloquear**. Link de uso único, 32 bytes aleatórios, guardado só como SHA-256, vence em 30 min; GET só mostra a página (pré-visualização do e-mail/antivírus não aprova), POST age. Pedido feito com a senha antiga não vale depois de trocar a senha. Limite de e-mails por conta (6/h) e por computador (3/h). | O dono clicar em "Permitir" sem ler. O identificador do computador é um arquivo do programa (copiar a pasta do programa para outro PC copia a identidade — a regra "um computador = uma sessão" derruba a cópia antiga ao entrar de novo). |
| **Computador principal** | Só ele lista/remove/bloqueia/desbloqueia os outros e troca o e-mail. Os outros veem só a si mesmos. Trocar o principal: senha + link de confirmação no e-mail. | Se o principal for roubado com a conta aberta, o ladrão age como principal até o dono trocar a senha (o que derruba todos) e bloquear o computador pelo e-mail/por outro principal. |
| **Bloqueio** (`aparelhos_bloqueados`) | Bloqueado não entra nem com a senha certa; as sessões dele são apagadas na hora (o app fecha no próximo contato com `APARELHO_BLOQUEADO`); não conta nos 5; não gera mais e-mails. | Um computador bloqueado que nunca mais se conecta continua com a cópia local dos dados que já tinha (só até a licença vencer; nada novo chega). |
| **Sem abrir sem internet** | Não existe mais hash de senha no computador: trocar a senha / bloquear / remover o computador tira o acesso **no primeiro contato**, e abrir de novo exige a nuvem. | Uma conta que JÁ ESTAVA aberta e fica sem internet de propósito continua funcionando até a licença vencer (veja abaixo). |
| **"Manter conectado"** | Opcional e por computador. Mesmo assim cada abertura passa pela nuvem (`/v1/renovar`): senha trocada, bloqueio ou remoção → pede a senha/recusa. Token cifrado com o cofre do sistema. | Quem senta no computador da empresa com "Manter conectado" ligado abre a conta sem senha (é o objetivo da opção). Use PIN nos perfis. |
| **PIN do perfil** (6 números, scrypt, conferido NA NUVEM; 5 erros → 15 min, contados na nuvem e também no app; "Esqueci meu PIN" pelo e-mail) | Separa quem usa cada perfil dentro de uma conta aberta (o nome que fica nos registros). Renomear ou excluir um perfil com PIN também pede o PIN atual ou a senha da conta (QA 20: excluir e recriar sem PIN furava o PIN). **Decisão:** nenhum hash de PIN fica no computador (6 números são fáceis de quebrar por força bruta se o hash vazar); por isso perfil com PIN **não** é escolhido sem internet. Perfil sem PIN escolhe sem internet; a lista de quem tem PIN vem da nuvem a cada sincronização (≤ 30 s). | Não é uma senha forte: 10⁶ combinações, protegidas só pela trava de 5 tentativas na nuvem. Um PIN posto em outro computador só vale aqui depois da próxima sincronização. |
| **Esqueci minha senha** | Código de 6 números (HMAC no banco, 15 min, 5 tentativas, uso único) no e-mail; a senha nova revoga TODAS as sessões (todos os computadores, inclusive "Manter conectado"). Resposta idêntica para usuário existente ou não (o e-mail mostrado para usuário inexistente é uma máscara falsa, sempre a mesma). Limites por IP e por usuário. | Quem controla o e-mail controla a conta. |

**Trocar o e-mail ou a senha** (QA 20): links ainda não usados (Permitir/Bloquear, trocar o principal) e pedidos de
computador novo param de valer na hora; trocar o e-mail também invalida os códigos de senha e de PIN já mandados — o que
chegou na caixa ANTIGA não serve depois da troca. Trocar a senha (logado) também apaga o código de "Esqueci minha
senha" já mandado (QA 23: ele desfaria a troca).

**Códigos e links:** gerados com `crypto.randomInt`/`randomBytes`, guardados só como HMAC-SHA256 (códigos, com o
segredo da nuvem) ou SHA-256 (links), comparados em tempo constante, uso único, com prazo e limite de tentativas
(a tentativa é gravada antes de responder "código incorreto"). Rotas novas com limite por IP; e-mails com limite por
endereço de destino (6/h — ninguém usa o cadastro para encher a caixa de outra pessoa) e por conta.

**E-mails:** em pt-BR, curtos, **nunca com a senha**. O envio é por SMTP com TLS implícito (porta 465, certificado
conferido, TLS ≥ 1.2), feito em `nuvem/lib/email.js` sem dependências. A senha de app do Gmail vem **só** de variável
de ambiente (`EMAIL_SENHA_APP`) e nunca aparece em log; em produção o log de falha de envio leva só o código SMTP
(sem destinatário, sem mensagem do servidor). Em produção a nuvem **se recusa a subir** sem `EMAIL_USUARIO` +
`EMAIL_SENHA_APP`, com `EMAIL_MODO` diferente de `smtp`, ou sem `URL_PUBLICA` em `https://` (os links dos e-mails).
Fora de produção o modo `arquivo` grava os e-mails em `DATA_DIR/emails-saida.jsonl` (0600) e a rota
`GET /v1/dev/emails` os lista — essa rota **não existe** em produção nem no modo `smtp`, e mesmo fora deles só responde a
quem está no próprio computador (conexão direta de 127.0.0.1/::1, sem proxy na frente; com `CONFIAR_PROXY=1`, nunca).

**Páginas dos links** (`/link/:token`): HTML com tudo escapado, `Content-Security-Policy: default-src 'none'`,
`form-action 'self'`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` (o token não
vaza para outros sites), `Cache-Control: no-store`.

**O que a licença offline ainda protege (reavaliado):** como abrir a conta agora sempre passa pela nuvem, a licença
assinada serve para (1) a conta **já aberta** que fica sem internet: trava no instante do vencimento, com proteção
contra relógio voltado; (2) impedir que um servidor falso (`CC_NUVEM_URL` apontando para outro lugar) ou o arquivo
local editado liberem o uso — só a assinatura Ed25519 da nuvem decide "precisa pagar"; (3) prender a licença ao
computador (`device_id`). Ela **não** serve mais para abrir a conta sem internet. O limite de 3 em uso continua
gravado: o computador sem vaga continua travado mesmo se a internet cair com a conta aberta.

**Senha de app do Gmail:** foi compartilhada numa conversa — **gere uma nova** em myaccount.google.com → Segurança →
Senhas de app, revogue a antiga e coloque a nova só como variável de ambiente no servidor (`EMAIL_SENHA_APP`).
Nunca no código, no Git, no app instalado ou em documentos.

---

### 10. Atualização do programa (QA 31) — modelo de confiança

**Como funciona.** O programa instalado no Windows procura versão nova ao abrir e a cada 30 minutos
(`desktop/lib/atualizacao.js`, com o `electron-updater`). A origem é **fixa no código** que vai dentro do `app.asar`
(`ORIGEM = github kaelzin22/siteKael`): nenhuma variável de ambiente, opção de linha de comando ou arquivo de fora muda
para onde ele olha (o `app.asar` é protegido pelo fuse de integridade). O repositório é **público**: o programa não
carrega token nem senha nenhuma (`private: false`; o `GH_TOKEN` nunca é lido). Pelo código-fonte e nos testes o
atualizador fica desligado; só pelo código-fonte um teste pode injetar um atualizador falso (`CC_TESTE_ATUALIZADOR`, um
arquivo dentro de `desktop/test/`) — no instalado a variável é ignorada. A versão de demonstração nunca se atualiza.

**O que é conferido.** O `latest.yml` do Release (versão, nome do arquivo e sha512) é baixado por HTTPS do GitHub; o
instalador baixado só é usado se o sha512 bater. Só versão **maior** que a instalada (sem "voltar versão"). Nada é
baixado nem instalado sem o clique em "Atualizar agora". Antes de instalar o programa sincroniza o que falta, grava o
backup e libera a vaga do computador; depois roda o instalador em modo silencioso, que fecha o programa e o abre de
novo. Erro ao procurar (sem internet, GitHub fora do ar) não bloqueia nada.

**Instalador sem assinatura de código (por enquanto).** Sem certificado, o `electron-updater` não confere assinatura do
Windows (`publisherName` não existe no `app-update.yml`): a proteção é o HTTPS do GitHub + o sha512 do `latest.yml`. Os
dois vêm do mesmo lugar — quem consegue publicar um Release no repositório consegue publicar um instalador falso com o
sha512 dele. Por isso:
- **Quem pode criar tag ou Release no GitHub `kaelzin22/siteKael` pode mandar código para TODOS os clientes.** A conta do
  GitHub tem de ter **verificação em duas etapas (2FA)** e senha forte; não dar acesso de escrita ao repositório a
  ninguém sem necessidade; não instalar "GitHub Apps" desconhecidos com permissão de escrita.
- O Release é feito pelo GitHub Actions (`.github/workflows/bn-estoque.yml`) só a partir de uma tag `bn-estoque-v<versão>`,
  com o `GITHUB_TOKEN` automático do próprio GitHub (permissão de escrita só nesse job), ações oficiais do GitHub com
  versão fixa e nenhum outro segredo. Os testes (Windows e Linux) precisam passar antes.
- Com um certificado de assinatura de código no futuro: definir `win.publisherName` (o `electron-updater` passa a recusar
  instalador assinado por outro) e o Windows para de mostrar "o Windows protegeu o computador".
- Para conferir se um Release é legítimo: GitHub → Actions → a execução da tag tem de existir e ter terminado em verde.

**O que NÃO muda.** Contexto isolado, sandbox, CSP, fuses e a lista fechada do IPC continuam iguais. A tela só ganhou
`atualizacao.estado()`, `atualizacao.instalar()` e o evento `atualizacao` (nada de endereço, arquivo ou versão vem da
tela). `conferir-instalador` recusa gerar o instalador se o `publish` do `package.json` não for exatamente o repositório
fixo do código (sem token, Release publicado, tag `bn-estoque-v`).

## Checklist de produção

- [ ] **HTTPS obrigatório** (proxy reverso com Let's Encrypt, ex.: Caddy/Nginx). O app só deve aceitar
      URL `https://` da nuvem em produção.
- [ ] **Trocar a senha do admin** padrão `mickael2254` (definir `ADMIN_USUARIO`/`ADMIN_SENHA` fortes
      antes da 1ª execução, ou trocar pela tela logo depois). Atenção: as variáveis só criam o admin na
      1ª vez; mudar `ADMIN_SENHA` depois **não** troca a senha de um admin que já existe. Por isso, ao subir,
      a nuvem confere se algum super admin ainda tem a senha padrão: avisa no log e, com `NODE_ENV=production` (ou `ASAAS_API_KEY`),
      **se recusa a subir** (troque a senha dele pelo app rodando sem `NODE_ENV=production` e sem `ASAAS_API_KEY`).
- [ ] Variáveis secretas definidas no servidor (nunca no Git):
      `SEGREDO_TOKENS` (64 hex: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`),
      `LICENCA_CHAVE_PRIVADA` (PEM Ed25519), `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN` (longo e aleatório).
- [ ] **E-mail (QA 17)**: `EMAIL_MODO=smtp` (padrão em produção), `EMAIL_USUARIO` (ex.: o Gmail da empresa),
      `EMAIL_SENHA_APP` (senha de app de 16 letras; os espaços são ignorados — **só como variável de ambiente**),
      `EMAIL_REMETENTE_NOME` (padrão "BN ESTOQUE"), `SMTP_HOST`/`SMTP_PORTA` (padrão `smtp.gmail.com`/465),
      `URL_PUBLICA=https://...` (endereço público da nuvem, usado nos links Permitir/Bloquear) e `ADMIN_EMAIL`
      (e-mail do super admin — senão ele mesmo informa e confirma no primeiro login). Sem isso a nuvem não sobe em produção.
      O envio é só por TLS direto (465): `SMTP_PORTA` 587/25 (STARTTLS) é recusada ao subir (QA 24). `EMAIL_USUARIO`,
      `ADMIN_EMAIL` e `ADMIN_USUARIO` (3–40 de `[A-Za-z0-9._-]`, o que o programa aceita) também são conferidos ao subir.
- [ ] Copiar a **chave pública** da licença para dentro do app antes de gerar o instalador: `npm run copiar-chave https://<nuvem>`
      (QA 24; sem endereço o comando copia a chave de DESENVOLVIMENTO e avisa). `conferir-instalador`/`dist:win` comparam
      a chave com a da nuvem (precisa de internet; sem conferir, não gera).
- [ ] Usar a URL de produção do Asaas (`https://api.asaas.com/v3`) só quando tudo estiver testado no sandbox.
- [ ] **Backup diário do banco SQLite** do servidor: na Render, o snapshot diário do disco (≥ 7 dias) cobre o banco **e** as
      chaves geradas em `DATA_DIR`; além disso, uma cópia mensal de `/var/data` fora da Render (Shell/SSH), e testar a
      restauração de vez em quando. Guardar a chave privada em local seguro separado.
- [ ] Firewall: só portas 80/443 abertas; servidor Node escutando só em `127.0.0.1` atrás do proxy
      (variável `HOST`; com `CONFIAR_PROXY=1` o padrão já é `127.0.0.1`. Proxy em outro contêiner/máquina:
      `HOST=0.0.0.0` **e** a porta do Node fechada no firewall). **Na Render** (QA 21) o padrão é `0.0.0.0` sozinho
      (a Render define `RENDER=true`; lá o Node só é alcançado pelo proxy dela e com `127.0.0.1` o deploy falha).
- [ ] Atrás do proxy, definir `CONFIAR_PROXY=1` (o limite de tentativas passa a usar o IP real do
      `X-Forwarded-For`; sem isso todos os clientes parecem vir de 127.0.0.1 e dividem o mesmo limite).
      **Nunca** ligar isso se o Node estiver exposto direto na internet. Vale o **último** IP do cabeçalho
      (o que o proxy acrescentou): com dois proxies em fila (ex.: Cloudflare na frente do Nginx) configure o Nginx
      para pôr o IP real do cliente (`real_ip_header`/`set_real_ip_from`), senão todos dividem o limite do IP da CDN.
      **Na Render** (QA 21) o último IP do `X-Forwarded-For` é o do proxy/CDN dela (ela acrescenta, não troca): defina
      também `CABECALHO_IP=true-client-ip` (cabeçalho que o proxy da Render preenche só com o IP do cliente). Sem isso
      todos os clientes dividem os limites por IP (ex.: 10 cadastros por hora no sistema inteiro; 20 senhas erradas de
      qualquer cliente travam o login de todos por 15 min). **Conferir no 1º dia**: se o log mostrar "o cabeçalho
      true-client-ip ... não veio no pedido", o nome do cabeçalho é outro — perguntar ao suporte da Render. Vale o
      **último** item do cabeçalho (QA 23: se o cliente mandar o mesmo cabeçalho e o proxy acrescentar o dele, o
      primeiro é o forjado). Na Render a nuvem **não sobe** sem `CONFIAR_PROXY=1` e `CABECALHO_IP` (QA 23). (Se o proxy
      não preenchesse o cabeçalho, quem chama a API direto poderia forjá-lo: só os limites POR IP ficariam fracos; os
      limites por usuário, por código e por conta continuam.)
- [ ] **`DATA_DIR`** apontando para o disco persistente (ex.: `/var/data` na Render): em produção a nuvem **não sobe**
      sem ela (QA 21) — senão o banco ficava na pasta do programa, apagada a cada atualização. Na Render, se `DATA_DIR` não
      estiver dentro de um disco montado (`/proc/self/mountinfo`), o log avisa `AVISO IMPORTANTE: ... não está num disco
      persistente` (QA 24: Mount Path diferente do `DATA_DIR` perdia tudo no deploy seguinte; só aviso, não impede de subir).
- [ ] Com `ASAAS_API_KEY` a nuvem **não sobe** sem `ASAAS_WEBHOOK_TOKEN` (QA 21: o cliente pagava e a conta não era
      liberada) nem com chave de produção (`$aact_prod_...`) apontando para o Sandbox (sem `ASAAS_BASE_URL`). Espaços/quebra de linha colados no fim de `ASAAS_API_KEY`/`ASAAS_WEBHOOK_TOKEN` são tirados (QA 24); token com menos de 32
      caracteres gera aviso (o Asaas exige 32+: usar o "Gerar token" do painel).
- [ ] Sem CORS de propósito: a API não manda `Access-Control-Allow-Origin` (o app não é navegador; páginas de outros
      sites não leem as respostas). Não acrescentar `*`. Não há cookies (só `Authorization: Bearer`), então não há CSRF.
- [ ] Rodar com `NODE_ENV=production`: a nuvem **se recusa a subir** sem `ADMIN_USUARIO`/`ADMIN_SENHA` (ou com um
      super admin ainda na senha padrão). Desde a QA 15 o mesmo vale com `ASAAS_API_KEY` definida, mesmo que o
      `NODE_ENV` tenha sido esquecido (cobrança de verdade = produção), e **na Render** (`RENDER` definida, QA 23: sem
      isso, esquecido o `NODE_ENV` antes da chave do Asaas, a nuvem subia com a senha padrão do admin e a rota de simular
      pagamento ligada). A rota de simular pagamento só existe fora de produção (sem `ASAAS_API_KEY`, sem
      `NODE_ENV=production` e fora da Render).
- [ ] Sem `SEGREDO_TOKENS`/`LICENCA_CHAVE_PRIVADA` a nuvem gera os dois em `DATA_DIR` (0600). É o caminho do
      `COLOCAR-NO-AR.md` (QA 24: o dono não manuseia chave privada nenhuma; o snapshot do disco as protege). O risco: perder
      a pasta troca a chave da licença (todos os apps instalados deixam de aceitar licenças novas) — inclua
      `segredo-tokens.key` e `licenca-privada.pem` na cópia mensal fora da Render (separada do banco).
- [ ] **Endereço da nuvem no instalador** (QA 22): `npm run definir-nuvem https://<endereço da nuvem>` grava
      `desktop/lib/nuvem.json`; o app instalado usa só ele (`CC_NUVEM_URL` vale só pelo código-fonte). Sem `https://`
      (fora `localhost`) o app instalado **recusa** falar com a nuvem (`NUVEM_INSEGURA`; nem a senha sai do computador).
      `npm run dist:win` **não gera** o instalador sem a chave pública, sem esse endereço `https://` ou com algo que
      pareça segredo nos arquivos empacotados (`scripts/conferir-instalador.js`, gancho `beforePack`).
- [x] Fuses do Electron (QA 22, `package.json` → `build.electronFuses`): `RunAsNode`, `EnableNodeOptionsEnvironmentVariable`
      e `EnableNodeCliInspectArguments` desligados; `EnableEmbeddedAsarIntegrityValidation` e `OnlyLoadAppFromAsar`
      ligados. Conferir no Windows de verdade que o programa abre (se não abrir, a integridade do asar é a primeira suspeita).
- [ ] Atualizar Node e Electron regularmente (correções de segurança).
- [ ] **Rotação de chaves**:
  - `SEGREDO_TOKENS`: trocar derruba todos os access tokens (os apps renovam sozinhos com o refresh).
  - `LICENCA_CHAVE_PRIVADA`: trocar exige nova versão do app com a nova chave pública (ou o app
    aceitar duas chaves públicas durante a transição). Só trocar se a chave vazar.
  - `ASAAS_WEBHOOK_TOKEN`: trocar no painel do Asaas e no servidor ao mesmo tempo.
- [ ] Assinar o instalador do app (code signing) para o Windows não alertar e para dificultar
      versões adulteradas circulando (com o certificado, definir também `win.publisherName`: a atualização automática
      passa a recusar instalador de outra pessoa).
- [ ] **GitHub com verificação em duas etapas (2FA)** na conta dona do repositório (QA 31): quem publica um Release
      lá atualiza o programa de todos os clientes. Ninguém mais com acesso de escrita sem necessidade.
