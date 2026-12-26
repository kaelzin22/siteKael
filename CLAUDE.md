# Regras do projeto BN ESTOQUE (controle-cortes/)

- Responder ao dono sempre em **português**, de forma simples (ele não é programador).
- Leia `controle-cortes/ARQUITETURA.md`, `controle-cortes/SEGURANCA.md` e `controle-cortes/COLOCAR-NO-AR.md` antes de mudar algo.

## Segredos (regra absoluta)
- **Nunca** escrever chave de API, senha, token, senha de app ou chave privada no código, nos testes, nos documentos,
  em commits ou em mensagens. Isso vale para a nuvem, o programa e principalmente para as **telas** (`desktop/renderer`),
  que qualquer um pode abrir e ler.
- Segredos só existem em **variáveis de ambiente** do servidor (painel da hospedagem) ou em arquivos gerados no servidor
  dentro de `dados/` (ignorado pelo git). Em testes, use valores falsos óbvios (ex.: `'$aact_x'`).
- O programa do computador só pode conter a chave **pública** da licença e o endereço da nuvem; tudo que é secreto fica
  na nuvem, e as telas falam só com o programa (IPC), nunca direto com Asaas, e-mail ou banco.
- Se o dono colar uma chave/senha na conversa: **não usar, não salvar**, e orientar a apagar/revogar e gerar outra direto
  no painel da hospedagem.
- Antes de cada commit: `git grep` por `aact_`, `PRIVATE KEY`, senhas e tokens; o `.gitignore` bloqueia `.env`, `*.pem`,
  `*.key`, bancos e `dados/`.

## Trabalho
- Só commitar com **todos** os testes passando (`npm test` em `nuvem/` e `desktop/`).
- Mudou algo em `desktop/renderer`: atualizar também a demonstração (`mock-cc.js` imita o programa).
