# Controle de Cortes ✂️

Sistema web para controlar a **entrada e saída de cortes** (estoque) de uma ou várias empresas, com login.

## O que tem
- **Login** com usuário e senha. Cada empresa cria sua conta (quem cria vira administrador) e cadastra os funcionários.
- **Estoque (tela principal)**: resumo (cortes, peças e valor em estoque) e pesquisa com **dois campos: cliente e referência**.
  - Sem pesquisa: mostra só o que está em estoque.
  - Pesquisando: mostra também os que já saíram, com o selo **"Em estoque"** ou **"Saiu em dd/mm/aaaa"** e a data de entrada.
- **Cada corte tem**: cliente, referência, total de peças, valor por peça (o total é calculado), data de entrada, data de saída e observação. Fica registrado quem deu entrada e quem deu baixa.
- **Dar baixa**: abre o corte, escolhe a data de saída e clica em "Dar baixa". Ele sai do estoque e vai para a aba **Saídas**. Dá para desfazer se foi engano.
- **Saídas**: histórico dos cortes que já foram embora, com pesquisa e botão para baixar planilha (CSV que abre no Excel).
- **Prazo de guarda**: cortes que saíram são apagados automaticamente depois de **1 ano** (o administrador pode mudar para 3, 6, 18, 24, 36 meses ou "para sempre").
- **Usuários** (admin): cadastrar pessoas, trocar senha, tornar admin, desativar, remover.
- Funciona no computador e no celular.

## Rodar
Precisa do **Node.js 22.5 ou mais novo** (não tem dependências para instalar).
```
cd controle-cortes
npm start
```
Abra http://localhost:3000.

Os dados ficam no arquivo `dados/cortes.db` (SQLite). **Faça cópia desse arquivo** de vez em quando como backup.

### Variáveis opcionais
| Variável | Para quê |
|---|---|
| `PORT` | Porta (padrão 3000) |
| `DATA_DIR` | Pasta onde fica o banco (padrão `./dados`) |
| `COOKIE_SECURE=1` | Use quando estiver em HTTPS |
| `PERMITIR_CADASTRO=0` | Bloqueia a criação de novas empresas pela tela de login |

## Colocar na internet
Como os dados precisam ser compartilhados entre as pessoas, o sistema precisa rodar num **servidor** (não dá para usar GitHub Pages).
Opções: um VPS (ex.: Hostinger, Contabo, DigitalOcean) ou serviços como Railway/Render/Fly.io **com disco persistente** apontado em `DATA_DIR` — sem disco persistente os dados somem a cada atualização.
Use HTTPS e defina `COOKIE_SECURE=1`.
