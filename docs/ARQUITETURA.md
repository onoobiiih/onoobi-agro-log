# Arquitetura

```mermaid
flowchart LR
  subgraph PC do jogador
    ETS2[ETS2 / ATS] -- SDK somente leitura --> PL[onoobi_telemetry.dll]
    PL -- UDP local --> CON[ONOOBI CONNECT]
  end
  CON -- HTTPS + HMAC --> API
  APP[PWA React<br/>Android, iOS, web admin] -- REST + WebSocket --> API
  subgraph Servidor
    API[Bun.serve<br/>109 rotas REST + /ws] --> ENG[engine/<br/>cálculos puros]
    WK[Worker contínuo<br/>advisory lock] --> ENG
    API --> DB[(PostgreSQL<br/>schema onoobi)]
    WK --> DB
  end
  API -- webhooks --> DIS[Discord]
  WK -- previsão --> OM[Open-Meteo]
```

## Princípios

1. **O banco protege o que não pode dar errado.** Dinheiro, estoque, capacidade de silos e estados de frete são regras em funções PL/pgSQL e *constraints*. Nenhum cliente, nem o próprio servidor com um bug, consegue gerar saldo negativo, pagar duas vezes ou descarregar acima da capacidade.
2. **Cálculos são funções puras e testadas** (`server/src/engine`): frete, graus-dia, balanço hídrico, produtividade, compatibilidade de máquinas, quebra de secagem, economia e validação de telemetria.
3. **Nada é instantâneo.** Transferências físicas viram fretes; o estoque só muda na entrega validada.
4. **Origem dos dados sempre explícita:** telemetria, estimado, simulado, declarado; previsão, histórico de modelo, simulado; integração real, importação oficial, admin, simulado.

## Dinheiro (ONOOBI COINS)

- Partidas dobradas: cada `journal_entry` tem 2+ `postings` que somam zero, verificado no COMMIT por *constraint trigger*.
- `onc_transfer` é **idempotente** (chave única). Repetir a mesma operação devolve o lançamento original; reutilizar a chave com outro valor dá erro.
- Saldos só mudam por lançamentos; partidas e lançamentos são imutáveis.
- A conta `emissao` é a única que pode ficar negativa. Seu valor absoluto é a moeda em circulação, então a soma de todas as contas é sempre zero (invariante testada).
- **Custódia:** o contratante deposita o frete em `custodia_fretes` ao criar a ordem, e o comprador deposita a mercadoria em `custodia_comercial`. Cada entrega libera o valor proporcional; cancelamentos estornam o restante.

## Logística

```mermaid
stateDiagram-v2
  [*] --> frete_reservado
  frete_reservado --> aguardando_carregamento
  aguardando_carregamento --> em_carregamento
  em_carregamento --> em_transito: baixa o estoque da origem
  frete_reservado --> em_transito: trabalho aceito no jogo
  em_transito --> em_descanso
  em_descanso --> em_transito
  em_transito --> em_fiscalizacao
  em_fiscalizacao --> em_transito
  em_transito --> aguardando_descarregamento: destino cheio / fila
  aguardando_descarregamento --> em_descarregamento
  em_transito --> entregue: estoque no destino + pagamentos
  em_descarregamento --> entregue
  frete_reservado --> cancelado
  em_transito --> cancelado: carga volta à origem
```

- Uma `freight_order` (ex.: 1.200 t) é atendida por várias `freight_loads`, cada uma limitada à capacidade líquida do conjunto do motorista (PBT − tara). O restante é recalculado automaticamente.
- Capacidade do destino considera o que já está armazenado **e** as entregas agendadas.
- Capacidade diária de recebimento/expedição e fila por unidade.
- Um frete ativo por motorista e por veículo (índices únicos parciais).

## Processamento contínuo (`server/src/worker.ts`)

A cada ciclo (padrão 5 s) o relógio simulado avança `tempo_real × escala`. Com isso:

- **Operações agrícolas:** área += rendimento × horas, diesel do tanque, desgaste da máquina, pausa por chuva ou vento, colheita entrando no armazém (e parando se lotar).
- **Lavouras:** graus-dia, balanço hídrico (Hargreaves × Kc), estresse, pragas, doenças, daninhas e produtividade esperada.
- **Indústria:** bateladas consomem matéria-prima e produzem; sem estoque, a produção para e gera solicitação de abastecimento.
- **Diário:** preços por oferta × demanda (com teto, piso e variação máxima), juros, qualidade dos grãos × temperatura × aeração, prazos, alertas e fretes gerados por agentes automatizados quando há poucos jogadores.

Um *advisory lock* garante que só uma instância processe por vez.

## Segurança

| Tema | Implementação |
|---|---|
| Senhas | Argon2id (`Bun.password`) |
| Sessões | JWT HS256 com versão de token: suspender o usuário ou trocar a senha invalida todas as sessões |
| Permissões | papéis por organização (proprietário, gestor, operador, motorista, visualizador) conferidos em cada rota; administrador global |
| Isolamento | toda rota de organização confere vínculo; o schema não é exposto via PostgREST |
| Auditoria | `audit_log` imutável para ações administrativas, financeiras e de cadastro |
| Criptografia | segredos de dispositivos e webhooks com AES-256-GCM |
| Telemetria | HMAC-SHA256, sequência anti-reenvio, janela de horário, checagens físicas |
| Abuso | limite de tentativas por IP/usuário em login, cadastro, pareamento, reservas e transferências |
| Duplicação | chaves de idempotência em fretes, pedidos, compras e transferências |

## Escalar

- **Tempo real entre instâncias:** trocar `realtime.ts` por Redis pub/sub (ou Postgres `LISTEN/NOTIFY`).
- **Filas assíncronas:** o worker é síncrono por ciclo. Para centenas de fazendas, dividir em filas (BullMQ/Redis) por tipo de tarefa.
- **Leitura:** índices já cobrem as consultas principais. Réplicas de leitura podem servir dashboard e mercado.

## Onde estender

| Quero… | Onde |
|---|---|
| novo produto, cultura, máquina, receita, tipo de unidade | Administração → Cadastros (sem código) |
| nova operação agrícola | tabela `operation_types` (efeitos em JSON) |
| nova fonte de cotações | provedor em `server/src/services` gravando em `market_quotes` |
| ATS / Farming Simulator | mapeamentos `game_*_map` / endpoint de ingestão que chame `stock_receive` |
| app nativo | consumir a mesma API (docs/API.md) |
