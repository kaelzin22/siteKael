# BN ESTOQUE

Programa de computador (Windows) para controlar a **entrada e a saída de cortes** no estoque de
confecções, vendido como **mensalidade**. Os dados ficam na **nuvem** e podem ser usados em até
3 computadores por conta. O programa também funciona **sem internet** e mantém um **backup automático**.

- `desktop/`: o programa (Electron), com telas, banco local, sincronização e backup.
- `nuvem/`: o servidor (Node.js), com contas, perfis, cortes, pagamento (Asaas) e o painel do admin.
- `ARQUITETURA.md`: como tudo se conecta (contrato entre as partes).
- `SEGURANCA.md`: como o pagamento é garantido, o isolamento entre empresas e o checklist antes de vender.

## O que o programa faz
- **Primeira vez**: tela de registro (nome, usuário, senha e confirmação da senha). Depois aparece a tela de **pagamento** (Pix ou boleto).
- **Tela inicial**: um círculo para cada perfil já usado no computador e um círculo **+** para adicionar.
  Ao clicar no perfil, a pessoa digita só a senha e pode marcar **Manter conectado**.
  A **engrenagem** gerencia os perfis do computador: desligar "manter conectado" ou remover o perfil (pede a senha).
- **Home**: painel grande para registrar o corte (cliente, referência, peças, valor por peça e data de entrada, com o valor total calculado) e a lista dos últimos lançamentos e retiradas, com "Mostrar mais".
- **Pesquisa**: busca por cliente e referência. Mostra se o corte está em estoque ou se já saiu (e quando). Nela dá para dar baixa, editar, desfazer a baixa e excluir.
- **Estoque**: total de cortes, peças e valor em estoque, um painel **por cliente** e a lista do que está no estoque.
- **Configurações**: nome, senha, segundo perfil (máx. 2 por conta), backup (baixar, carregar e abrir a pasta), computadores conectados (máx. 3) e assinatura.
- **Clientes** (só o admin): todas as empresas, situação do pagamento, liberar e bloquear.
- Cortes que saíram ficam guardados por **1 ano** e depois são apagados automaticamente.

## Rodar em desenvolvimento
Requisitos: **Node.js 22.13+** (https://nodejs.org, versão LTS; o banco da nuvem usa o `node:sqlite`, que antes da 22.13 pedia uma opção extra).

```bash
# 1) Nuvem (terminal 1)
cd controle-cortes/nuvem
npm start                      # http://localhost:3000 — admin: mickael2254 / mickael2254

# 2) Programa (terminal 2)
cd controle-cortes/desktop
npm install
npm start
```

Testes: `npm test` em `nuvem/` e em `desktop/`.
Para ver só as telas no navegador, com dados de exemplo: abra `desktop/renderer/index.html`
(aceita `?cenario=novo`, `?cenario=pagar` ou `?cenario=admin`).

## Pagamento
Sem a variável `ASAAS_API_KEY`, o pagamento funciona em **modo teste**: gera Pix e boleto de exemplo,
e o admin libera a conta pela aba **Clientes**. Com a chave do Asaas (sandbox ou produção) e
`ASAAS_WEBHOOK_TOKEN`, a conta é liberada automaticamente quando o pagamento cai.

## Antes de vender
Passo a passo do lançamento (Render, Gmail, Asaas e instalador): **`COLOCAR-NO-AR.md`**. Checklist técnico: `SEGURANCA.md`.
Resumo:
1. Hospedar a nuvem com **HTTPS** e disco persistente (`DATA_DIR` = o "Mount Path" do disco).
2. **Trocar a senha do admin**, definindo `ADMIN_USUARIO` e `ADMIN_SENHA` antes do 1º deploy.
3. Embutir a chave pública da nuvem de produção no programa: `npm run copiar-chave https://<endereço da nuvem>`.
4. Gravar o endereço da nuvem no programa: `npm run definir-nuvem https://<endereço da nuvem>`.
5. Gerar o instalador (num PC Windows): `npm run dist:win`, de preferência com assinatura de código. Ele se recusa a
   gerar sem a chave pública, com uma chave diferente da nuvem, ou sem o endereço `https://`.
