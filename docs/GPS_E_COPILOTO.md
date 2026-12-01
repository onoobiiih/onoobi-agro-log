# GPS do app e copiloto

## Para todos os motoristas

Quando o caminhão sai do pátio carregado, o app abre o **GPS** com a rota até o destino.

- **Malha rodoviária simplificada** (`shared/roads.ts`): as 23 cidades do mundo ONOOBI e cerca de 36 cidades de passagem e entroncamentos reais, ligados por 63 trechos com o nome da rodovia (BR-163, BR-364, BR-070, BR-277, SP-330…). Coordenadas **aproximadas** e traçado esquemático gerado — não é base cartográfica oficial e **não serve para navegação real**. A mesma malha calcula a distância dos fretes, então preço, documentos (UFs do percurso no MDF-e) e GPS concordam.
- **Curva a curva com voz**: “Em 12 quilômetros, vire à direita na BR 364, sentido Rondonópolis” e “Vire à direita agora…”, além de “Passando por Nova Mutum”. A voz é a síntese de fala do próprio celular (pt-BR); a legenda aparece na tela mesmo com a voz desligada.
- **Postos, oficinas e pontos de descanso fictícios** ao longo de cada trecho, com nomes inventados (nenhuma marca real). Tocar num deles **desvia a rota**; no local o motorista abastece (paga em ONC: a transportadora, ou o próprio autônomo), revisa o caminhão ou descansa 30 minutos simulados; ao seguir viagem o GPS **volta para a rota normal**.
- **Diesel**: o tanque do veículo é descontado pelos km; sem diesel há **pane seca** e o socorro custa mais caro que abastecer no posto. Desgaste do veículo por km.
- **Ritmo da viagem virtual**: `gps.segundos_reais_por_km` (padrão 2 s — 500 km ≈ 17 minutos reais, ≈ 17 horas no relógio da simulação a 60×). A chegada leva o caminhão à fila de descarga.

## Quem joga o ETS2

O SDK oficial da SCS entrega posição, velocidade, limite de velocidade e **a distância e o tempo que faltam no GPS do jogo** (`truck.navigation.distance` e `truck.navigation.time`, agora lidos pelo plugin). Ele **não** entrega o traçado das estradas nem as curvas do mapa do jogo. Por isso:

- dentro do jogo, as curvas são as do **GPS do próprio ETS2**;
- no app, a viagem fica em **modo telemetria**: a posição na rota do Brasil acompanha os km rodados no jogo, proporcionalmente à distância planejada do trabalho;
- desvios para postos do app não se aplicam (o app explica e mostra os postos só como referência); o diesel vem da telemetria;
- o copiloto usa a distância e o tempo restantes do GPS do jogo, o limite de velocidade e a indicação de descanso do jogo.

## Copiloto

Botão **Copiloto** no GPS (com perguntas prontas, texto e microfone quando o navegador permite ditado):

- **Por regras (padrão, sem custo, sem internet)** — `shared/copilot.ts`: rota e próxima orientação, quanto falta e chegada (tempo real do app e tempo simulado), prazo, autonomia do diesel e próximo posto, oficinas, descanso (com a regra do CTB, art. 67-C: no máximo 5h30 de direção contínua e 30 minutos de descanso a cada 6 horas), fila do pátio, assinatura da nota, velocidade. Também gera alertas falados (reserva de diesel, excesso de velocidade na telemetria, descanso).
- **IA generativa (opcional)** — com `ANTHROPIC_API_KEY` no servidor e `assistente.provedor = "anthropic"`, perguntas livres vão para a API da Anthropic (modelo em `assistente.modelo`, limite por minuto em `assistente.perguntas_por_minuto`) junto com o contexto da viagem. Se a chamada falhar, o app usa a resposta por regras e avisa. Esta integração exige credencial e **não foi testada contra a API real neste ambiente** (sem acesso à internet); o formato da chamada segue a API de mensagens da Anthropic (`POST /v1/messages`, cabeçalho `anthropic-version: 2023-06-01`).

## Parâmetros (Administração → Parâmetros → gps)

`permitir_viagem_virtual` (desligue para exigir o ETS2), `segundos_reais_por_km`, `socorro_litros`, `socorro_taxa_onc`, `socorro_fator_preco`, `reparo_onc_por_ponto`, `descanso_min_simulados`, `desgaste_pct_por_100km`.

## Para ter mapa real (próxima fase)

Rotas em estradas reais exigem dados cartográficos e um motor de rotas — por exemplo OpenStreetMap (licença ODbL, com atribuição obrigatória) com OSRM ou GraphHopper hospedados por você, ou um serviço pago (Google, Mapbox, HERE) com chave e custo por uso. A interface do GPS já está separada da malha (`buildRoute`), então dá para trocar a fonte sem mudar as telas.
