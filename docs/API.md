# API REST

Base: `/api`. Autenticação: cabeçalho `Authorization: Bearer <token>` (obtido em `POST /api/auth/login`). Respostas em JSON; erros no formato `{"erro": {"codigo", "mensagem"}}` com códigos de negócio em português (ex.: `SALDO_INSUFICIENTE`, `CAPACIDADE_EXCEDIDA`, `EXCESSO_DE_PESO`, `TRANSICAO_INVALIDA`, `USE_O_PATIO`, `ASSINATURA_PENDENTE`, `SILENCIADO`).

Tempo real: `GET /ws?token=<token>` (WebSocket). Mensagens: `notification`, `telemetry`, `tick`, `clock`, `freight_created`, `freight_updated`, `farm_updated`, `stock_updated`, `industry_updated`, `load_updated`, `yard` (fila do pátio: `fila`, `posicao`, `inicio`, `concluido`, `espera`), `trip` (GPS: `desvio`, `poi`, `retomada`, `chegada`, `pane_seca`, `abastecido`), `documents`, `chat`, `chat_deleted`, `radio`.
Comando do cliente: `{"op":"radio","ch":19}` sintoniza o rádio PX (`ch: null` desliga).

Operações que movimentam dinheiro ou criam fretes aceitam `request_key` (idempotência): repetir a chamada devolve o mesmo resultado sem duplicar.

Ingestão de telemetria: `POST /api/connect/ingest` com cabeçalhos `x-onoobi-device`, `x-onoobi-timestamp` (ms) e `x-onoobi-signature` = HMAC-SHA256 hex de `"<timestamp>.<corpo>"` com o segredo do dispositivo; corpo `{ seq, plugin, game, packets: [{ t, k: state|config|gameplay|session, d }] }`.


## Saúde e tela de entrada

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/health` | pública |
| GET | `/api/public-info` | pública |


## Administração

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/admin/entities` | admin |
| GET | `/api/admin/entities/:name` | admin |
| POST | `/api/admin/entities/:name` | admin |
| PUT | `/api/admin/entities/:name/:id` | admin |
| DELETE | `/api/admin/entities/:name/:id` | admin |
| GET | `/api/admin/users` | admin |
| POST | `/api/admin/users` | admin |
| PUT | `/api/admin/users/:id` | admin |
| POST | `/api/admin/orgs/:id/members` | admin |
| DELETE | `/api/admin/orgs/:id/members/:userId` | admin |
| GET | `/api/admin/settings` | admin |
| PUT | `/api/admin/settings/:key` | admin |
| GET | `/api/clock` | usuário |
| PUT | `/api/admin/clock` | admin |
| GET | `/api/admin/audit` | admin |
| POST | `/api/admin/wallet/grant` | admin |
| GET | `/api/admin/accounts` | admin |
| GET | `/api/admin/loads` | admin |
| POST | `/api/admin/loads/:id/review` | admin |
| POST | `/api/admin/loads/:id/force-deliver` | admin |
| GET | `/api/admin/game/seen` | admin |
| GET | `/api/admin/discord` | admin |
| POST | `/api/admin/discord` | admin |
| DELETE | `/api/admin/discord/:id` | admin |
| POST | `/api/admin/broadcast` | admin |
| POST | `/api/admin/properties/:id/fields` | admin |


## Autenticação e diretórios

| Método | Rota | Acesso |
|---|---|---|
| POST | `/api/auth/login` | pública |
| POST | `/api/auth/register` | pública |
| GET | `/api/me` | usuário |
| POST | `/api/auth/change-password` | usuário |
| GET | `/api/cities` | usuário |
| GET | `/api/orgs` | usuário |
| GET | `/api/products` | usuário |
| GET | `/api/vehicle-configs` | usuário |


## Fazendas e operações

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/operation-types` | usuário |
| GET | `/api/crops` | usuário |
| GET | `/api/farms/:orgId` | usuário |
| GET | `/api/fields/:id` | usuário |
| POST | `/api/fields/:id/operations/preview` | usuário |
| POST | `/api/fields/:id/operations` | usuário |
| POST | `/api/operations/:id/cancel` | usuário |
| PUT | `/api/fields/:id/polygon` | usuário |
| POST | `/api/properties/:id/fields` | usuário |
| GET | `/api/land/listings` | usuário |
| POST | `/api/land/:id/buy` | usuário |


## Carteira, banco e demonstrativos

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/wallets` | usuário |
| GET | `/api/wallets/:id/statement` | usuário |
| POST | `/api/wallets/transfer` | usuário |
| GET | `/api/loans` | usuário |
| POST | `/api/loans` | usuário |
| POST | `/api/loans/:id/pay` | usuário |
| GET | `/api/finance/:accountId/summary` | usuário |


## Máquinas, transportadoras e indústrias

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/machine-models` | usuário |
| GET | `/api/machines` | usuário |
| POST | `/api/machines/buy` | usuário |
| POST | `/api/machines/rent` | usuário |
| POST | `/api/machines/:id/sell` | usuário |
| POST | `/api/machines/:id/maintenance` | usuário |
| GET | `/api/carrier/:orgId` | usuário |
| POST | `/api/vehicles/buy` | usuário |
| POST | `/api/vehicles/:id/sell` | usuário |
| PUT | `/api/vehicles/:id` | usuário |
| POST | `/api/carrier/:orgId/drivers` | usuário |
| PUT | `/api/carrier/:orgId/drivers/:userId` | usuário |
| GET | `/api/industry/:orgId` | usuário |
| POST | `/api/production-orders` | usuário |
| POST | `/api/production-orders/:id/cancel` | usuário |


## Fretes e cargas

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/freights` | usuário |
| GET | `/api/freights/summary` | usuário |
| GET | `/api/freights/:id` | usuário |
| POST | `/api/freights/quote` | usuário |
| POST | `/api/freights` | usuário |
| POST | `/api/freights/:id/cancel` | usuário |
| POST | `/api/freights/:id/reserve` | usuário |
| GET | `/api/loads/mine` | usuário |
| GET | `/api/loads/:id` | usuário |
| POST | `/api/loads/:id/status` | usuário |
| POST | `/api/loads/:id/deliver` | usuário |
| POST | `/api/loads/:id/cancel` | usuário |


## Mercado, clima, notificações e dashboard

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/market` | usuário |
| GET | `/api/market/history/:productId` | usuário |
| GET | `/api/market/quotes/:label` | usuário |
| POST | `/api/admin/market/quotes` | admin |
| POST | `/api/admin/market/import` | admin |
| GET | `/api/weather/property/:id` | usuário |
| GET | `/api/weather/city/:id` | usuário |
| GET | `/api/weather/mode` | usuário |
| GET | `/api/notifications` | usuário |
| POST | `/api/notifications/read` | usuário |
| GET | `/api/dashboard` | usuário |


## Silos, estoque e comércio

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/facilities` | usuário |
| GET | `/api/facilities/directory` | usuário |
| GET | `/api/facilities/:id` | usuário |
| POST | `/api/lots/:id/process` | usuário |
| POST | `/api/facilities/:id/aeration` | usuário |
| GET | `/api/stock` | usuário |
| GET | `/api/trade/offers` | usuário |
| GET | `/api/trade/buyers` | usuário |
| POST | `/api/trade/buy` | usuário |
| POST | `/api/trade/sell` | usuário |
| GET | `/api/trade` | usuário |


## Telemetria e ONOOBI CONNECT

| Método | Rota | Acesso |
|---|---|---|
| POST | `/api/connect/pairing/start` | pública |
| POST | `/api/telemetry/pair` | usuário |
| POST | `/api/connect/pairing/poll` | pública |
| POST | `/api/connect/ingest` | pública |
| GET | `/api/telemetry/me` | usuário |
| DELETE | `/api/telemetry/devices/:id` | usuário |
| GET | `/api/telemetry/live` | usuário |


## Pátio, GPS, copiloto e documentos

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/loads/:id/yard` | usuário |
| POST | `/api/loads/:id/yard/enter` | usuário |
| GET | `/api/facilities/:id/yard` | usuário |
| PUT | `/api/facilities/:id/docks` | usuário |
| POST | `/api/loads/:id/sign` | usuário |
| POST | `/api/loads/:id/depart` | usuário |
| GET | `/api/trips/active` | usuário |
| GET | `/api/trips/:id` | usuário |
| POST | `/api/trips/:id/:action` | usuário |
| GET | `/api/assistant/context` | usuário |
| POST | `/api/assistant/ask` | usuário |
| GET | `/api/documents` | usuário |
| GET | `/api/documents/verify/:key` | usuário |
| GET | `/api/documents/:id` | usuário |
| POST | `/api/documents/:id/sign` | usuário |
| GET | `/api/me/signature` | usuário |
| PUT | `/api/me/signature` | usuário |


## Comunicação: chat e rádio PX

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/chat/channels` | usuário |
| GET | `/api/chat/dm/:userId` | usuário |
| GET | `/api/chat/:channel/messages` | usuário |
| POST | `/api/chat/:channel/messages` | usuário |
| POST | `/api/chat/:channel/read` | usuário |
| DELETE | `/api/chat/messages/:id` | usuário |
| POST | `/api/chat/messages/:id/report` | usuário |
| POST | `/api/chat/block/:userId` | usuário |
| DELETE | `/api/chat/block/:userId` | usuário |
| GET | `/api/admin/chat/reports` | usuário |
| POST | `/api/admin/chat/reports/:id/resolve` | usuário |
| POST | `/api/admin/users/:id/mute` | usuário |
| GET | `/api/radio` | usuário |
| PUT | `/api/me/radio` | usuário |
| GET | `/api/radio/:ch/recent` | usuário |
| GET | `/api/radio/clip/:id` | usuário |
| GET | `/api/me/radio/beep` | usuário |
| PUT | `/api/me/radio/beep` | usuário |
| GET | `/api/radio/beep/:userId` | usuário |
| GET | `/api/radio/beep-fetch` | usuário |
| POST | `/api/radio/:ch/transmit` | usuário |


## Cargos, painéis, documentos de todos, vídeo-anúncio e ajuda (v0.3)

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/cargos` | usuário |
| POST | `/api/admin/cargos` | admin |
| PUT | `/api/admin/cargos/:code` | admin |
| DELETE | `/api/admin/cargos/:code` | admin |
| PUT | `/api/admin/users/:id/cargo` | admin |
| POST | `/api/me/cargo-news/:id/seen` | usuário |
| POST | `/api/me/tutorial` | usuário |
| GET | `/api/staff/yard` | usuário |
| GET | `/api/staff/loads` | usuário |
| GET | `/api/staff/team` | usuário |
| GET | `/api/staff/documents` | usuário |
| GET | `/api/admin/announcements` | admin |
| POST | `/api/admin/announcements` | admin |
| POST | `/api/admin/announcements/:id/repeat` | admin |
| POST | `/api/admin/announcements/:id/end` | admin |
| GET | `/api/announcements/pending` | usuário |
| POST | `/api/announcements/:id/seen` | usuário |
| POST | `/api/help/ask` | usuário |
| GET | `/api/help/count` | pública |
| GET | `/api/staff/can` | usuário |


## Produtor Rural e arquivos dos anúncios (v0.4)

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/produtor/resumo` | usuário |
| POST | `/api/produtor/fazenda` | usuário |
| POST | `/api/produtor/silos` | usuário |
| POST | `/api/admin/media` | usuário |
| PUT | `/api/admin/media/:id/chunks/:idx` | usuário |
| POST | `/api/admin/media/:id/finish` | usuário |
| GET | `/api/admin/media` | usuário |
| GET | `/api/admin/media/:id` | usuário |
| PUT | `/api/admin/media/:id` | usuário |
| POST | `/api/admin/media/:id/process` | usuário |
| DELETE | `/api/admin/media/:id` | usuário |
| POST | `/api/land/refresh` | usuário |


## Agronegócio: monitoramento agronômico, imóveis rurais e arrendamento (v0.5)

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/farms/:orgId/producao` | usuário |
| GET | `/api/orgs/:id/equipe` | usuário |
| POST | `/api/orgs/:id/equipe` | usuário |
| PUT | `/api/orgs/:id/equipe/:userId` | usuário |
| DELETE | `/api/orgs/:id/equipe/:userId` | usuário |
| GET | `/api/farms/:orgId/agronomia` | usuário |
| GET | `/api/properties/:id/ficha` | usuário |
| GET | `/api/imoveis` | usuário |
| POST | `/api/imoveis` | usuário |
| DELETE | `/api/imoveis/:id` | usuário |
| POST | `/api/imoveis/:id/comprar` | usuário |
| POST | `/api/imoveis/:id/arrendar` | usuário |
| GET | `/api/arrendamentos` | usuário |
| POST | `/api/arrendamentos/:id/encerrar` | usuário |
| POST | `/api/properties/:id/vender-banco` | usuário |


## MEDIA & ADVERTISING CENTER e ONOOBI BROADCAST (v0.6)

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/pub/resumo` | usuário |
| GET | `/api/pub/campaigns` | usuário |
| GET | `/api/pub/campaigns/:id` | usuário |
| POST | `/api/pub/campaigns` | usuário |
| PUT | `/api/pub/campaigns/:id` | usuário |
| POST | `/api/pub/campaigns/:id/publicar` | usuário |
| POST | `/api/pub/campaigns/:id/pausar` | usuário |
| POST | `/api/pub/campaigns/:id/retomar` | usuário |
| POST | `/api/pub/campaigns/:id/encerrar` | usuário |
| POST | `/api/pub/campaigns/:id/cancelar` | usuário |
| DELETE | `/api/pub/campaigns/:id` | usuário |
| POST | `/api/pub/campaigns/:id/duplicar` | usuário |
| POST | `/api/pub/campaigns/:id/teste` | usuário |
| POST | `/api/pub/publico/previa` | usuário |
| GET | `/api/pub/alvos` | usuário |
| GET | `/api/pub/campaigns/:id/leitura` | usuário |
| GET | `/api/pub/campaigns/:id/participantes` | usuário |
| POST | `/api/pub/campaigns/:id/sortear` | usuário |
| GET | `/api/pub/metricas` | usuário |
| GET | `/api/pub/metricas.csv` | usuário |
| GET | `/api/pub/metricas.pdf` | usuário |
| GET | `/api/patrocinadores` | usuário |
| GET | `/api/pub/sponsors` | usuário |
| POST | `/api/pub/sponsors` | usuário |
| PUT | `/api/pub/sponsors/:id` | usuário |
| DELETE | `/api/pub/sponsors/:id` | usuário |
| PUT | `/api/pub/sponsors-ordem` | usuário |
| POST | `/api/pub/tiers` | usuário |
| DELETE | `/api/pub/tiers/:code` | usuário |
| GET | `/api/pub/contracts` | usuário |
| POST | `/api/pub/contracts` | usuário |
| PUT | `/api/pub/contracts/:id` | usuário |
| DELETE | `/api/pub/contracts/:id` | usuário |
| GET | `/api/pub/notices` | usuário |
| POST | `/api/pub/notices` | usuário |
| GET | `/api/push/chave` | usuário |
| POST | `/api/push/assinar` | usuário |
| POST | `/api/push/cancelar` | usuário |
| POST | `/api/push/teste` | usuário |
| GET | `/api/ads/fila` | usuário |
| POST | `/api/ads/:id/evento` | usuário |
| POST | `/api/ads/:id/confirmar` | usuário |
| POST | `/api/ads/:id/resgatar` | usuário |
| GET | `/api/novidades` | usuário |
| GET | `/api/novidades/:id` | usuário |
| GET | `/api/pub/broadcasts` | usuário |
| POST | `/api/pub/broadcasts` | usuário |
| PUT | `/api/pub/broadcasts/:id` | usuário |
| POST | `/api/pub/broadcasts/:id/publicar` | usuário |
| POST | `/api/pub/broadcasts/:id/arquivar` | usuário |
| DELETE | `/api/pub/broadcasts/:id` | usuário |
| POST | `/api/pub/broadcasts/ao-vivo` | usuário |
| PUT | `/api/pub/broadcasts/:id/trecho/:seq` | usuário |
| POST | `/api/pub/broadcasts/:id/encerrar` | usuário |
| GET | `/api/broadcast` | usuário |
| GET | `/api/broadcast/:id` | usuário |
| POST | `/api/broadcast/:id/ouvir` | usuário |
| GET | `/api/pub/equipe` | usuário |


## Rastreador, central de frota, risco, tacógrafo e central de setores (v0.7)

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/rastreador` | usuário |
| POST | `/api/rastreador/macro` | usuário |
| GET | `/api/rastreador/mensagens` | usuário |
| POST | `/api/rastreador/mensagens` | usuário |
| POST | `/api/rastreador/mensagens/:id/lida` | usuário |
| POST | `/api/rastreador/mensagens/:id/confirmar` | usuário |
| POST | `/api/rastreador/checklist` | usuário |
| POST | `/api/rastreador/rota` | usuário |
| GET | `/api/rastreador/tacografo` | usuário |
| GET | `/api/rastreador/desempenho` | usuário |
| GET | `/api/frota/escopo` | usuário |
| GET | `/api/frota/resumo` | usuário |
| GET | `/api/frota/veiculos` | usuário |
| GET | `/api/frota/veiculos/:userId` | usuário |
| GET | `/api/frota/mapa` | usuário |
| GET | `/api/frota/mensagens` | usuário |
| GET | `/api/frota/mensagens/:userId` | usuário |
| POST | `/api/frota/mensagens` | usuário |
| GET | `/api/frota/macros` | usuário |
| POST | `/api/frota/macros` | usuário |
| PUT | `/api/frota/macros/:id` | usuário |
| GET | `/api/frota/macro-eventos` | usuário |
| POST | `/api/frota/macro-eventos/:id/responder` | usuário |
| GET | `/api/frota/bloqueios` | usuário |
| POST | `/api/frota/bloqueios` | usuário |
| POST | `/api/frota/bloqueios/:id/liberar` | usuário |
| GET | `/api/frota/planos` | usuário |
| POST | `/api/frota/planos/:id/decidir` | usuário |
| PUT | `/api/frota/planos/carga/:loadId` | usuário |
| POST | `/api/frota/planos/carga/:loadId/gerar` | usuário |
| GET | `/api/frota/cercas` | usuário |
| POST | `/api/frota/cercas` | usuário |
| DELETE | `/api/frota/cercas/:id` | usuário |
| GET | `/api/frota/lugares` | usuário |
| POST | `/api/frota/lugares` | usuário |
| GET | `/api/frota/conveniados` | usuário |
| POST | `/api/frota/conveniados` | usuário |
| PUT | `/api/frota/conveniados/:id` | usuário |
| POST | `/api/frota/conveniados/:id/rede` | usuário |
| GET | `/api/frota/config` | usuário |
| PUT | `/api/frota/config` | usuário |
| PUT | `/api/frota/regras` | usuário |
| GET | `/api/frota/cartoes` | usuário |
| POST | `/api/frota/cartoes` | usuário |
| PUT | `/api/frota/cartoes/:id` | usuário |
| GET | `/api/frota/transacoes` | usuário |
| POST | `/api/frota/despesas` | usuário |
| GET | `/api/frota/transacoes/:id/comprovante` | usuário |
| GET | `/api/frota/checklists` | usuário |
| POST | `/api/frota/checklists/:id/revisar` | usuário |
| GET | `/api/frota/tacografo` | usuário |
| GET | `/api/tacografo/pdf` | usuário |
| GET | `/api/frota/risco` | usuário |
| POST | `/api/frota/risco/:id/resolver` | usuário |
| GET | `/api/frota/desempenho` | usuário |
| POST | `/api/frota/desempenho/fechar` | usuário |
| GET | `/api/admin/setor` | admin |
| POST | `/api/admin/setor` | admin |
| DELETE | `/api/admin/setor` | admin |
| GET | `/api/admin/intervencoes` | admin |
