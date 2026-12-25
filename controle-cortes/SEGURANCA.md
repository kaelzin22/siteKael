# Segurança — Controle de Cortes

## Em resumo

- **Quem decide se o cliente pagou é o nosso servidor (a nuvem), nunca o computador do cliente.**
  O app só abre os dados de verdade quando a nuvem diz que a mensalidade está em dia.
- **Sem internet, o app continua funcionando até o fim do período pago**, usando uma "licença"
  assinada digitalmente pela nuvem. Essa licença vence às 23:59:59 (Brasília) do último dia pago, sem
  dias de tolerância — e, se o app estiver aberto nessa hora, ele trava na hora e mostra o pagamento.
  Não dá para falsificá-la nem esticar o prazo: qualquer alteração quebra a assinatura.
- **Os dados ficam na nuvem.** Quem não paga não sincroniza, não acessa outros computadores e não
  recebe licença nova. Mesmo que alguém "hackeie" o app no próprio computador, só consegue mexer na
  cópia local que já tinha — e por pouco tempo.
- **Uma empresa nunca vê os dados de outra.** Toda consulta no servidor é filtrada pela conta de
  quem está logado, e o servidor confere isso em cada pedido.
- **A senha da conta é pedida toda vez que a conta é aberta** (não existe "manter conectado").
  Os perfis (até 3 por conta) não têm senha: são só o nome de quem está usando.
- **Senhas não são guardadas**, só uma "impressão digital" (hash) que não pode ser revertida.
- **Na aba Clientes, toda ação do administrador pede a senha dele de novo** (dar mais um mês, bloquear...).
- **O backup no computador não tem senha nem token** de acesso, só os cortes.
- **Antes de colocar no ar**: usar HTTPS, trocar a senha do admin `mickael2254`, definir as variáveis
  secretas e fazer backup do servidor (checklist no fim).

Honestidade: nenhum programa instalado no computador de outra pessoa é 100% à prova de modificação.
O que garantimos é que **modificar o app não dá acesso à nuvem nem a dados novos**, e que a cópia
local para de abrir em poucos dias se a mensalidade não for paga. Para um cliente comum, burlar isso
dá mais trabalho do que pagar R$ 99,90.

---

## Parte técnica

### 1. Como a cobrança é garantida

| Camada | O que faz | Onde |
|---|---|---|
| Nuvem decide | `status` e `pago_ate` só mudam pelo webhook do Asaas (autenticado), pela simulação do **modo teste** (que não existe em produção: sem `ASAAS_API_KEY` e `NODE_ENV` ≠ production, senão 404) ou pelo super admin (com a senha dele em cada ação). Nenhuma rota de cliente aceita esses campos. | `nuvem/lib/pagamento.js`, `nuvem/lib/admin.js` |
| Sync e perfis exigem pagamento | `GET/POST /v1/sync` e criar/renomear/excluir perfis respondem `402 ASSINATURA_INATIVA` se a conta não está `ativa` com hoje (Brasília) ≤ `pago_ate`. **Sem tolerância.** Conta `pendente`/`cancelada` nunca sincroniza. | `nuvem/lib/auth.js` |
| Licença offline | Token Ed25519 `base64url(payload).base64url(assinatura)` com `valido_ate = pago_ate às 23:59:59 de Brasília`, amarrado à conta e ao `device_id`. Conta pendente/vencida recebe licença já vencida. | `nuvem/lib/licenca.js`, `desktop/lib/licenca.js` |
| Vencimento com o app aberto | O app agenda um timer para `valido_ate`; ao vencer trava cortes/estoque/perfis (`ASSINATURA_INATIVA`) e só libera com uma licença nova assinada (consulta a nuvem a cada 5 s). | `desktop/lib/nucleo.js` |
| Relógio | O app guarda o **maior horário já visto**; se o relógio voltar mais de 10 min (ou estiver 1 dia antes da emissão da licença) → `RELOGIO_ATRASADO`. Ao renovar online, o app pode realinhar esse valor com o horário do servidor. | `desktop/lib/licenca.js` |
| Chave pública embutida | O app tem só a chave **pública**; ela deve vir dentro do instalador, nunca ser baixada do servidor em tempo de execução (senão um servidor falso poderia trocar a chave). | `desktop/` |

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
  `CC_LICENCA_PUBLICA` e a chave de desenvolvimento só valem rodando pelo código-fonte.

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
- **Estorno**: se um Pix/boleto for devolvido depois de creditado, o mês continua valendo até o admin
  bloquear. Melhoria futura: tratar `PAYMENT_REFUNDED`/`PAYMENT_CHARGEBACK_REQUESTED` no webhook.
- Quem edita o arquivo local pode apagar o "maior horário visto" e voltar o relógio; isso só estende o
  uso **offline e local** de uma licença que já existia, e some na próxima vez que conectar.

### 2. Isolamento entre empresas
- O `conta_id` vem **sempre do token** assinado pelo servidor, nunca do corpo da requisição.
- Toda consulta de cortes/perfis/aparelhos filtra `WHERE conta_id = ?` (perfil de outra conta → 404).
- Os IDs de corte são UUIDs gerados no app. No `POST /v1/sync` o servidor confere: se já existe um
  corte com aquele id **de outra conta**, a mudança é recusada (não sobrescreve dado alheio).
- Rotas de admin exigem `super_admin = 1` no banco (não só no token) **e**, em cada ação, a senha do
  super admin conferida contra o hash do banco (senha errada não muda nada; 5 erros em 15 min → 429).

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
  vindo de IPs diferentes; o app, nas contas já abertas no computador, confere a senha localmente quando recebe 429,
  para um atacante não trancar o dono para fora) e mensagem genérica ("usuário ou senha incorretos"). Gerar cobrança: 10 por conta/hora.
- A senha é da **conta** (perfis não têm senha). Ela é exigida toda vez que a conta é aberta no app; online
  é conferida na nuvem, offline contra o hash local (scrypt), e offline só abre conta que já foi aberta neste
  computador com licença local válida. Trocar a senha revoga as outras sessões da conta.

### 4. Tokens
- **Access token**: 15 minutos, HMAC-SHA256 com segredo de 32 bytes (`SEGREDO_TOKENS`), contém
  `typ`, `iat`, `exp`. Verificação em tempo constante.
- **Refresh token**: 32 bytes aleatórios, 60 dias, guardado **só como SHA-256** no banco, rotacionado
  a cada uso. Se um refresh antigo for reapresentado (sinal de roubo), a família inteira é revogada.
- `POST /v1/sair` revoga o refresh; trocar senha revoga as demais sessões; remover aparelho revoga as
  sessões daquele aparelho.
- No computador, o refresh token fica cifrado com `safeStorage` do Electron (DPAPI no Windows / Keychain
  no macOS). Ele serve **só para sincronizar** depois de uma abertura offline (feita com a senha); **não existe
  "manter conectado"** e nenhuma função abre a conta sem senha. Se o sistema não oferecer cofre (Linux sem
  chaveiro), o refresh fica em texto no arquivo da conta, protegido só pelas permissões do usuário do sistema.
  O access token fica só na memória.

### 5. Backup local
- O arquivo `Documentos/ControleCortes/<usuario>/backup-controle-cortes.json` contém **só cortes**
  e metadados (nome, data). Não contém senha, hash de senha, tokens nem licença.
- O nome da pasta vem do nome de usuário, que é validado (`[A-Za-z0-9._-]`, 3–40, sem `.`/`..`) para
  impedir *path traversal* (ex.: usuário `../../Windows`).
- "Carregar backup" valida cada campo e tamanho antes de restaurar; os cortes restaurados sobem
  pela sincronização normal (logo, só se a conta estiver paga).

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
- CSP restrita no `index.html` (`default-src 'self'`, sem `unsafe-eval`, sem scripts externos).
- Tela não usa `innerHTML` com dados do usuário sem escapar (evita XSS por nome de cliente).

### 8. Servidor
- Limite de tamanho de corpo (JSON), validação de tipos/tamanhos de todos os campos, rate limit.
- Erros não vazam stack trace para o cliente.
- Nada de regex com retrocesso em texto do atacante (ex.: as barras do fim do caminho são tiradas num laço;
  `/\/+$/` levava ~0,4 s por pedido de 16 KB, sem login).
- Arquivos de chave com permissão `0600`; pasta `nuvem/dados/` fora do Git (`.gitignore`).

---

## Checklist de produção

- [ ] **HTTPS obrigatório** (proxy reverso com Let's Encrypt, ex.: Caddy/Nginx). O app só deve aceitar
      URL `https://` da nuvem em produção.
- [ ] **Trocar a senha do admin** padrão `mickael2254` (definir `ADMIN_USUARIO`/`ADMIN_SENHA` fortes
      antes da 1ª execução, ou trocar pela tela logo depois). Atenção: as variáveis só criam o admin na
      1ª vez; mudar `ADMIN_SENHA` depois **não** troca a senha de um admin que já existe. Por isso, ao subir,
      a nuvem confere se algum super admin ainda tem a senha padrão: avisa no log e, com `NODE_ENV=production`,
      **se recusa a subir** (troque a senha dele pelo app rodando sem `NODE_ENV=production`).
- [ ] Variáveis secretas definidas no servidor (nunca no Git):
      `SEGREDO_TOKENS` (64 hex: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`),
      `LICENCA_CHAVE_PRIVADA` (PEM Ed25519), `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN` (longo e aleatório).
- [ ] Copiar a **chave pública** da licença para dentro do app antes de gerar o instalador.
- [ ] Usar a URL de produção do Asaas (`https://api.asaas.com/v3`) só quando tudo estiver testado no sandbox.
- [ ] **Backup diário do banco SQLite** do servidor (cópia para outro lugar, ex.: outro provedor),
      e testar a restauração de vez em quando. Guardar a chave privada em local seguro separado.
- [ ] Firewall: só portas 80/443 abertas; servidor Node escutando só em `127.0.0.1` atrás do proxy.
- [ ] Atrás do proxy, definir `CONFIAR_PROXY=1` (o limite de tentativas passa a usar o IP real do
      `X-Forwarded-For`; sem isso todos os clientes parecem vir de 127.0.0.1 e dividem o mesmo limite).
      **Nunca** ligar isso se o Node estiver exposto direto na internet.
- [ ] Rodar com `NODE_ENV=production`: a nuvem **se recusa a subir** sem `ADMIN_USUARIO`/`ADMIN_SENHA`.
- [ ] No app instalado, `CC_NUVEM_URL` deve ser `https://...`: com `http://` (fora `localhost`) o app
      instalado **recusa** falar com a nuvem (erro `NUVEM_INSEGURA`; nem a senha sai do computador) —
      `desktop/lib/config.js` (`problemaUrlNuvem`). Rodando pelo código-fonte qualquer endereço vale.
      Decisão pendente do dono: hoje a URL vem só da variável de ambiente (padrão `http://localhost:3000`);
      para o instalador é preciso embutir a URL de produção (ex.: um arquivo dentro do app, como a chave
      pública) e, de preferência, ignorar `CC_NUVEM_URL` no app instalado.
- [ ] Ao empacotar o Electron, desligar os "fuses" `RunAsNode`, `EnableNodeOptionsEnvironmentVariable`
      e `EnableNodeCliInspectArguments` e ligar `EnableEmbeddedAsarIntegrityValidation`
      (`@electron/fuses`) — dificulta rodar/alterar o código do app instalado.
- [ ] Atualizar Node e Electron regularmente (correções de segurança).
- [ ] **Rotação de chaves**:
  - `SEGREDO_TOKENS`: trocar derruba todos os access tokens (os apps renovam sozinhos com o refresh).
  - `LICENCA_CHAVE_PRIVADA`: trocar exige nova versão do app com a nova chave pública (ou o app
    aceitar duas chaves públicas durante a transição). Só trocar se a chave vazar.
  - `ASAAS_WEBHOOK_TOKEN`: trocar no painel do Asaas e no servidor ao mesmo tempo.
- [ ] Assinar o instalador do app (code signing) para o Windows não alertar e para dificultar
      versões adulteradas circulando.
