# Minhas Finanças 🎙️💰

Assistente pessoal de finanças com **registro por voz**. É um app web instalável (PWA): funciona offline e guarda tudo **só no seu celular**.

## O que ele faz
- **Início**: total guardado (Banco + Espécie), resumo do mês, gastos por categoria, últimos registros.
- **Assistente**: escreva ou fale frases como:
  - "gastei 35 reais no almoço" · "paguei 120 de luz no pix"
  - "comprei uma camisa de 80 em dinheiro" (conta Espécie)
  - "recebi 3 mil de salário" · "saquei 200" · "depositei 150"
  - "ontem gastei 30 na farmácia" · "dia 5 paguei 89,90 de internet"
- **Registros**: tudo por mês, agrupado por dia, com filtros por tipo e categoria. Toque para editar ou excluir.
- **Resumo**: gastos dos últimos 6 meses, ranking de categorias, média diária, comparação com o mês anterior e histórico mensal do quanto você tinha guardado.
- **Ajustes**: ajustar saldos, conta padrão, backup (exportar/importar JSON).

## Como instalar no celular
1. Publique a pasta em um endereço HTTPS (ex.: GitHub Pages: *Settings → Pages → Branch*).
2. Abra o link no celular:
   - **Android (Chrome)**: menu ⋮ → *Adicionar à tela inicial / Instalar app*.
   - **iPhone (Safari)**: botão Compartilhar → *Adicionar à Tela de Início*.

## Sobre a voz
Usa o reconhecimento de fala do próprio navegador (pt-BR). Funciona melhor no **Chrome do Android**.
No iPhone, se o botão 🎙️ do app não funcionar, toque no campo do assistente e use o **microfone do teclado**: o texto ditado passa pelo mesmo interpretador.

## Rodar localmente
```
python3 -m http.server 8000
```
e abra http://localhost:8000
