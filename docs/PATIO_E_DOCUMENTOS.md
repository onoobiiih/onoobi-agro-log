# Pátio, nota fiscal e documentos virtuais

## Fila do pátio (carregamento e descarga)

Cada instalação tem **bicas de expedição** (`docks_out`) e **moegas/docas de recebimento** (`docks_in`) — 1 de cada por padrão. Um caminhão ocupa a doca por um tempo **real** calculado pela carga:

```
tempo = tempo_min_s + (tempo_max_s − tempo_min_s) × min(1, peso da carga / massa_referencia_kg)
padrão: 120 s a 180 s (2 a 3 minutos), referência 50 t
```

Quem chega depois espera: se o João está na bica, a Maria fica na fila até ele terminar. Mais docas (Silos → instalação → “+1 bica”) reduzem a espera.

| Etapa | Estado da carga | Voz no app |
|---|---|---|
| Motorista toca **“Cheguei na origem — entrar na fila”** (ou aceita o trabalho no ETS2) | aguardando carregamento | “Seu caminhão está na fila para carregar.” |
| Chega a vez | em carregamento | “Você vai carregar agora.” |
| Fim do tempo da bica: estoque baixado, pesagem, classificação, **nota emitida** | carregado | “Você já está carregado, sua nota fiscal já está na mão. Boa viagem!” |
| Motorista assina e toca **“Iniciar viagem no GPS”** | em trânsito | GPS fala as curvas |
| Chegada ao destino (GPS ou entrega no jogo) | aguardando descarregamento | “Seu caminhão está na fila para descarregar.” |
| Chega a vez | em descarregamento | “Você vai descarregar agora.” |
| Fim da descarga: entrega confirmada, canhoto assinado, frete pago | entregue | “Descarga concluída. Canhoto assinado e frete pago. Bom trabalho!” |

A fila é processada por um ciclo de 2 segundos no servidor (`worker.ts → fastTick`). A cena animada (balança, silo e bica, caminhão enchendo; tanque e mangote para líquidos; armazém e empilhadeira para volumes; caminhão basculando na moega) acompanha os horários reais vindos do servidor.

Parâmetros em **Administração → Parâmetros → patio**: `ativo`, `tempo_min_s`, `tempo_max_s`, `massa_referencia_kg`, `exigir_assinatura_para_sair`, `reentrada_descarga_s` (nova tentativa quando o destino está sem capacidade).

Com o pátio ativo, os botões manuais antigos (“Iniciar carregamento”, “Cheguei ao destino”) deixam de valer para o motorista: tudo passa pela fila. A entrega declarada (sem telemetria) também passa pela fila de descarga.

## Documentos virtuais

> **Nenhum documento do ONOOBI tem valor fiscal ou jurídico.** Eles seguem o leiaute e os campos dos documentos reais para a simulação ficar crível, mas: valores em **ONC** (moeda virtual sem conversão); CNPJ/CPF, IE, RNTRC, CNH e Renavam **fictícios e com letras** (não passam em nenhuma validação real); a “chave de acesso” tem 44 caracteres **com a palavra ONOOBI** e por isso não é uma chave válida; não há protocolo de SEFAZ, ANTT ou DETRAN — só o registro interno do jogo; marca d’água e rodapé **SIMULAÇÃO — SEM VALOR FISCAL** em todos.

### Quando cada documento é emitido

| Momento | Documentos | Emitente |
|---|---|---|
| Entrada na fila de carregamento | Ordem de carregamento (posição na fila, bica, tempo estimado) | unidade de origem |
| Fim do carregamento | **Nota fiscal (DANFE virtual)**, CT-e (se houver transportadora) **ou** CIOT (motorista autônomo), MDF-e (UFs do percurso pela rota do GPS), vale-pedágio (quando o frete tem pedágio), ticket de pesagem (tara/bruto/líquido/PBT), laudo de classificação (grãos), romaneio | remetente, transportadora |
| Fim da descarga | Ticket de pesagem e laudo do recebimento, **comprovante de entrega (canhoto)** assinado pelo recebedor, recibo do pagamento do frete; o canhoto da nota recebe o carimbo do destinatário | destino, contratante |
| Operação agrícola com defensivo | Receituário agronômico (produto genérico, dose da simulação, responsável técnico fictício) | fazenda |
| Cadastro (gerados ao abrir Documentos) | CNH, exame toxicológico, RNTRC (TAC/ETC), CRLV e cronotacógrafo de cada veículo, apólice RCTR-C, alvará, licença de operação, AVCB, certificado de unidade armazenadora, inscrição estadual de produtor, CAR, CCIR, recibo do ITR | órgãos e empresas fictícios |

### Regras fiscais simplificadas usadas para preencher a nota

- **CFOP** (prefixo 5 dentro do estado, 6 entre estados): venda de produção do estabelecimento (x.101) quando a fazenda vende o que produziu; venda de mercadoria adquirida (x.102) nas demais vendas; transferência entre unidades da mesma empresa (x.151/x.152); remessa para depósito em armazém geral (x.905) quando não há venda e o destino é silo/armazém de outra empresa; demais casos x.949.
- **Frete por conta**: 0 (remetente/CIF), 1 (destinatário/FOB) ou 2 (terceiros), conforme quem contratou o frete.
- **CT-e**: emitido pela transportadora; CFOP do serviço x.352 (destino indústria), x.356 (produtor rural) ou x.353 (demais).
- **MDF-e**: emitido pela transportadora; no transporte com autônomo (TAC), pelo remetente.
- **NCM**: referência cadastrada para soja, milho, trigo, sorgo, arroz em casca, café, óleo de soja bruto, diesel S10 e MAP. Os demais produtos aparecem como “não cadastrado” até o administrador preencher (Cadastros → Produtos). Confira sempre na tabela vigente.
- **Tributos**: campos presentes e zerados — não são simulados nesta versão.

Essas regras existem para o jogo parecer real. Elas não substituem a orientação de um contador.

### Assinaturas

- O motorista assina a **retirada na nota**, o romaneio, o ticket de pesagem e o canhoto. A assinatura é **fictícia**: o primeiro nome cadastrado em letra cursiva (o nome completo aparece abaixo da linha), ou o desenho que ele salvar em **Documentos → Minha assinatura**.
- Unidades e órgãos “assinam” com **carimbo virtual** (expedição, balança, classificador, recebedor).
- Cada documento guarda um **hash SHA-256** do conteúdo; cada assinatura guarda um hash derivado dele. O conteúdo é **imutável** depois de emitido (gatilho no banco); só assinaturas e situação mudam.
- **Documentos → Verificar**: digite o código do rodapé (ou a chave virtual) para conferir emitente, data e assinaturas.

Por padrão, a saída do pátio exige as assinaturas (`patio.exigir_assinatura_para_sair`).

### Quem vê cada documento

Documentos da carga: o motorista e as empresas da origem, do destino, contratante e transportadora. Documentos de cadastro: o titular (pessoa ou empresa). O administrador vê todos.
