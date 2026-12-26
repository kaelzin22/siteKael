# Lembrete: o que falta para colocar o BN ESTOQUE no ar

Lista combinada com o dono do produto. Quando começarmos a parte do servidor, seguir esta lista.

1. **Hospedagem da nuvem: Render** (alternativa: Railway).
   - Porteiro (nuvem Node) + banco no mesmo lugar, HTTPS pronto, backup diário, atualização automática pelo GitHub.
   - Custo aproximado: US$ 15 a 20 por mês (≈ R$ 90 a R$ 110). Conferir o preço no site antes de contratar.
   - Disco persistente apontado em `DATA_DIR` (sem ele os dados somem a cada atualização).
   - Seguir a lista de produção do `SEGURANCA.md` (`NODE_ENV=production`, `ADMIN_*`, `SEGREDO_TOKENS`, chave da licença,
     `DATA_DIR`, `CONFIAR_PROXY=1` e `CABECALHO_IP=true-client-ip`). Na Render **não** definir `HOST` (o padrão lá já é
     `0.0.0.0`; com `127.0.0.1` o deploy falha). Sem `DATA_DIR` a nuvem não sobe em produção; na Render ela também não sobe
     sem `ADMIN_*`, `CONFIAR_PROXY=1` e `CABECALHO_IP` (mesmo que o `NODE_ENV` seja esquecido).
2. **E-mail automático: Gmail do sistema** (criado pelo dono) com **senha de app**.
   - **Gerar uma senha de app NOVA no dia** e apagar a antiga, que foi escrita numa conversa.
   - A senha vai **só no painel da hospedagem** (variável de ambiente), nunca no código nem no GitHub.
   - Testar o primeiro envio de verdade (o ambiente de desenvolvimento não alcança o servidor de e-mail do Google).
   - Variáveis (já suportadas pela nuvem, QA 17): `EMAIL_MODO=smtp`, `EMAIL_USUARIO=<o Gmail do sistema>`,
     `EMAIL_SENHA_APP=<a senha de app nova>`, `EMAIL_REMETENTE_NOME=BN ESTOQUE` (opcional), `SMTP_HOST`/`SMTP_PORTA`
     (padrão `smtp.gmail.com`/465 — só mudar para outro provedor), `URL_PUBLICA=https://<endereço da nuvem>` (links
     Permitir/Bloquear dos e-mails) e `ADMIN_EMAIL=<e-mail do administrador>`. Sem elas a nuvem não sobe em produção.
   - Futuro opcional: domínio próprio (ex.: `bnestoque.com.br`, ~R$ 40/ano) para enviar de `nao-responda@...`.
3. **Pagamento: Asaas** — ligar Pix e boleto reais (`ASAAS_API_KEY`).
   - **Não criar cobranças nem clientes à mão no painel do Asaas**: a nuvem cadastra o cliente e gera a cobrança
     sozinha quando ele clica em "Pagar agora" (`nuvem/lib/pagamento/asaas.js`).
   - Do Asaas só precisa: conta aprovada, **chave de API** (Integrações → Chave de API; vai só no painel da
     hospedagem) e o **webhook** apontando para `https://<nuvem>/v1/webhooks/asaas` com o token secreto.
   - Testar antes no **Sandbox** do Asaas (conta separada, sem dinheiro de verdade).
   - Variáveis no painel da hospedagem: `ASAAS_API_KEY` (a chave), `ASAAS_WEBHOOK_TOKEN` (segredo aleatório, o mesmo
     digitado no webhook do Asaas) e **`ASAAS_BASE_URL=https://api.asaas.com/v3` na conta real** — sem ela o sistema
     usa o endereço do Sandbox (`https://api-sandbox.asaas.com/v3`) e a chave real não funciona.
4. **Instalador do programa** (QA 22: "fuses" do Electron já configurados; falta a assinatura de código):
   - Gerar **num computador Windows** (no Linux o instalador precisa do programa `wine`), dentro de `desktop/`:
     `npm install`, `npm run copiar-chave <licenca-publica.pem da nuvem de produção>`,
     `npm run definir-nuvem https://<endereço da nuvem>` e `npm run dist:win`. O instalador sai em `desktop/dist/`.
   - Ele **se recusa a ser gerado** sem a chave pública, sem o endereço `https://` ou com algo que pareça senha/chave
     nos arquivos do programa. O programa instalado usa **só** esse endereço (a variável `CC_NUVEM_URL` não vale nele).
   - A cada versão nova: aumentar `version` em `desktop/package.json` e **nunca** mudar o `appId`.
5. **Atualizações do programa** (para corrigir bugs depois do lançamento): hoje o programa não se atualiza sozinho.
   Definir antes de lançar: atualização automática (ex.: o programa baixa a versão nova de um endereço nosso) ou
   instalador novo enviado aos clientes. A nuvem se atualiza sozinha pela Render a cada envio ao GitHub.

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
