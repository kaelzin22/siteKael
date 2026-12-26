# Lembrete: o que falta para colocar o BN ESTOQUE no ar

Lista combinada com o dono do produto. Quando começarmos a parte do servidor, seguir esta lista.

1. **Hospedagem da nuvem: Render** (alternativa: Railway).
   - Porteiro (nuvem Node) + banco no mesmo lugar, HTTPS pronto, backup diário, atualização automática pelo GitHub.
   - Custo aproximado: US$ 15 a 20 por mês (≈ R$ 90 a R$ 110). Conferir o preço no site antes de contratar.
   - Disco persistente apontado em `DATA_DIR` (sem ele os dados somem a cada atualização).
   - Seguir a lista de produção do `SEGURANCA.md` (`NODE_ENV=production`, `ADMIN_*`, `SEGREDO_TOKENS`, chave da licença,
     `DATA_DIR`, `CONFIAR_PROXY=1` e `CABECALHO_IP=true-client-ip`). Na Render **não** definir `HOST` (o padrão lá já é
     `0.0.0.0`; com `127.0.0.1` o deploy falha). Sem `DATA_DIR` a nuvem não sobe em produção.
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
4. **Instalador do programa** com o endereço da nuvem de produção embutido; assinatura de código e "fuses" do Electron
   (ver `SEGURANCA.md`).
5. **Atualizações do programa** (para corrigir bugs depois do lançamento): hoje o programa não se atualiza sozinho.
   Definir antes de lançar: atualização automática (ex.: o programa baixa a versão nova de um endereço nosso) ou
   instalador novo enviado aos clientes. A nuvem se atualiza sozinha pela Render a cada envio ao GitHub.
