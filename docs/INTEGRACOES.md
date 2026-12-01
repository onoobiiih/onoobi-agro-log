# Integrações externas: o que está pronto e o que depende de você

| Integração | Situação | O que é preciso |
|---|---|---|
| **SCS Telemetry SDK** (ETS2/ATS) | ✅ Implementada | Baixar o SDK oficial para compilar o plugin (licença permissiva da SCS) |
| **Open-Meteo** (clima real) | ✅ Implementada | Nada: sem chave. Uso gratuito sujeito aos termos do Open-Meteo (não comercial e limite diário). Para uso comercial, contrate o plano pago e ajuste `OPEN_METEO_URL` |
| **Discord** | ✅ Webhooks (fretes, entregas, produção, comunicados, urgentes) | Criar webhooks nos canais e cadastrar em Administração → Integrações. As URLs ficam cifradas |
| **CONAB** (preços e safras) | 🟡 Importação de arquivo | Baixar as planilhas públicas e importar o CSV em Administração → Cotações (natureza “importação oficial”) |
| **ANP** (diesel S10) | 🟡 Importação de arquivo | Levantamento semanal de preços (dados abertos). Importar como CSV |
| **CEPEA/ESALQ** | ⏳ Depende de autorização | Os indicadores têm termos de uso. Com autorização, cadastre ou importe com a fonte correta. Uma integração automática precisa de acordo com o CEPEA |
| **B3** (futuros agrícolas) | ⏳ Depende de licença | Dados de mercado da B3 são licenciados. Implementar um provedor em `server/src/services` quando houver contrato |
| **INMET** (estações e alertas oficiais) | ⏳ Próxima fase | A API do INMET exige cadastro/token para parte dos dados. Hoje os alertas exibidos são **calculados pelo ONOOBI** a partir da previsão e rotulados assim |
| **Piso mínimo de frete da ANTT** | 🟡 Estrutura pronta, desativada | Preencher em Administração → Parâmetros → `piso_antt` os coeficientes **vigentes** (CCD em R$/km e CC em R$, por tipo de carga e número de eixos) e mudar `ativo` para `true`. Os valores de exemplo estão zerados de propósito |
| **ZARC / Embrapa** (janelas e parâmetros de culturas) | 🟡 Cadastro manual | As culturas vêm com valores aproximados. Revise em Administração → Cadastros → Culturas |
| **Web Push / FCM** (push com app fechado) | ⏳ Próxima fase | Gerar chaves VAPID, guardar as inscrições e enviar a partir de `server/src/notify.ts`. O service worker já trata o evento `push` |
| **App nativo Flutter** | ⏳ Próxima fase | A API REST e o WebSocket já atendem um cliente nativo |
| **API da Anthropic** (copiloto com IA generativa) | 🟡 Implementada, desligada | Definir `ANTHROPIC_API_KEY` no servidor e `assistente.provedor = "anthropic"`. Uso pago por token. **Não testada contra a API real** neste ambiente; sem chave (ou se falhar), o copiloto responde por regras |
| **Voz do aparelho** (Web Speech API) | ✅ | Nada. Usa a voz pt-BR instalada no celular/computador; a qualidade varia por aparelho. No iPhone a voz só toca depois do primeiro toque na tela |
| **Microfone** (rádio PX) | ✅ | Permissão do navegador. HTTPS obrigatório fora do `localhost` |
| **Rádio ao vivo de baixa latência** (WebRTC) | ⏳ Futuro | Hoje o rádio grava e envia cada fala (como apps de walkie-talkie). Áudio contínuo exigiria WebRTC com servidor TURN |
| **Mapa e rotas reais** (OpenStreetMap + OSRM/GraphHopper, ou Google/Mapbox/HERE) | ⏳ Futuro | O GPS usa uma malha simplificada própria. Rotas reais exigem dados com licença (OSM/ODbL com atribuição) e um motor de rotas hospedado, ou contrato com um serviço pago |
| **SEFAZ / NF-e real, ANTT (RNTRC/CIOT), DETRAN** | 🚫 Fora do escopo | Os documentos do ONOOBI são virtuais e sem valor fiscal, de propósito. Não há e não haverá emissão real por este sistema |
| **Bot do Discord** (comandos) | ⏳ Futuro | Hoje só webhooks de saída |
| **American Truck Simulator** | 🟡 Pronto no plugin | O SDK e o plugin são os mesmos. Falta cadastrar empresas e cargas do ATS (`game = 'ats'`) |
| **Farming Simulator 25** | ⏳ Futuro | Exige um mod (Lua) que exporte a produção para a API. O ponto de entrada natural é `stock_receive` com `kind = 'colheita_fs25'` |
| **Servidores multiplayer** (TruckersMP etc.) | ⏳ Futuro | O SDK funciona no multiplayer, mas cada servidor tem regras próprias sobre plugins. Verifique antes |

## Formato de importação de cotações (CSV)

```
data;rotulo;praca;valor;unidade;produto_codigo
2026-11-27;Soja — Paranaguá;Paranaguá/PR;135,40;R$/sc 60 kg;soja
27/11/2026;Diesel S10 — MT;Mato Grosso;6,19;R$/L;diesel_s10
```

- `unidade` aceita `R$/sc 60 kg`, `R$/sc 50 kg`, `R$/t`, `R$/kg`, `R$/L` (estas são convertidas para o índice ONC e podem influenciar a economia virtual; o peso é ajustável em `economia.peso_mercado_real`).
- Sem `produto_codigo`, a cotação só é exibida e não influencia preços.
- Toda cotação mostra fonte, praça, unidade, data e natureza (integração real, importação oficial, admin ou simulado).
