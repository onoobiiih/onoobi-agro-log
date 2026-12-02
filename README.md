# ONOOBI AGRO LOG

**Sistema integrado de agronegócio, economia virtual e logística**, conectado ao Euro Truck Simulator 2 por telemetria.

Cooperativas, fazendas, transportadoras, indústrias e motoristas participam de uma mesma economia virtual interdependente: nada aparece do nada. Uma compra de fertilizante vira um frete, o frete é dividido entre motoristas conforme a capacidade de cada caminhão, e o produto só entra no estoque quando a entrega é validada. A colheita enche o silo, o silo abastece a fábrica de ração, e a ração vira um novo frete.

![Fazenda com colheita em andamento](docs/img/fazenda-colheita.png)

> **Publicar para a sua equipe, grátis:** veja [Publicar grátis (Render)](#publicar-grátis-render) — um clique cria o site e o banco; depois, se quiser o site sempre no ar, troca-se o plano (≈ US$ 13/mês).
>
> **v0.7 — INTERFACE, TELEMETRIA E GERENCIAMENTO LOGÍSTICO** — visual novo verde-claro e branco, pensado para o celular (categorias recolhíveis, confirmações do próprio app, transições); **Rastreador** com cara de terminal de cabine (macros, mensagens com confirmação de leitura, SOS, viagem, checklist, cartão e jornada); **central de frota e rastreamento** com mapa no sistema de coordenadas do jogo, central de risco, bloqueio operacional seguro, plano de viagem e cercas, rede conveniada, cartão de abastecimento, tacógrafo com disco e PDF, pontuação dos motoristas; e **central de setores** para o administrador operar qualquer setor com auditoria (veja [docs/LOGISTICA_RASTREAMENTO.md](docs/LOGISTICA_RASTREAMENTO.md)).
>
> **v0.6 — MEDIA & ADVERTISING CENTER + ONOOBI BROADCAST** — Central de Publicidade e Comunicação: campanhas em tela cheia, janela, vídeo, banners, carrossel e página inicial, com agenda, público, narração gravada no app, botões, QR Code, promoções, comunicados com confirmação de leitura, patrocinadores, contratos, notificações push, relatórios em CSV/PDF e a rádio institucional **ONOOBI Broadcast** (veja [docs/MEDIA_ADVERTISING.md](docs/MEDIA_ADVERTISING.md)).
>
> **v0.5 — AGRIBUSINESS EXPANSION** — fazenda em **2,5D animada** (máquinas trabalhando, clima, dia/noite, silos e caminhões reais), **pragas, doenças e daninhas com nome** com mapa de focos e assistente agronômico, **mercado imobiliário rural** (vender, comprar, arrendar, vender ao banco) e ficha da propriedade (veja [docs/EXPANSAO_AGRONEGOCIO.md](docs/EXPANSAO_AGRONEGOCIO.md)).
>
> **v0.4** — cargo **Produtor Rural** com fazenda própria (área, silo, capital inicial, construir silos, comprar terras e documentos da fazenda) e anúncios com **imagem** e **vídeo enviado do celular**.
>
> **v0.3** — cargos com painéis próprios e aviso de promoção, rádio PX com cara de rádio e bipes personalizados, documentos de todos para a administração, vídeo-anúncio para todos, tutorial, “Como usar”, Ajuda IA e contato do suporte (veja [Novidades da v0.3](#novidades-da-v03)).
>
> **v0.2** — pátio com fila real de carregamento e descarga, nota fiscal e documentos virtuais com assinatura, GPS com voz para todos os motoristas, copiloto, chat e rádio PX (veja [Novidades da v0.2](#novidades-da-v02)). Tudo o que está marcado como ✅ abaixo roda e foi testado. O que depende de credenciais, licenças ou de uma próxima fase está identificado em [docs/ROADMAP.md](docs/ROADMAP.md) e [docs/INTEGRACOES.md](docs/INTEGRACOES.md). Todos os dados de demonstração são fictícios.

## O que vem nesta entrega

| Parte | Tecnologia | Situação |
|---|---|---|
| Banco de dados | PostgreSQL 14+ (15 migrations, com cópia de segurança automática antes de cada migração) | ✅ Regras críticas no próprio banco: escrituração ONC por partidas dobradas, estoque, silos, fretes |
| Servidor | Bun + TypeScript, sem dependências externas | ✅ 313 rotas REST, WebSocket, autenticação, permissões por organização, auditoria, processamento contínuo |
| App (Android, iOS e web administrativo) | PWA em React 19 | ✅ Instalável no celular; painéis de cooperativa, produtor, transportadora, motorista e administração |
| Plugin do jogo | C++17 sobre o SCS Telemetry SDK oficial | ✅ Compilado e testado com um “jogo falso” que chama as mesmas funções do ETS2 |
| ONOOBI CONNECT (Windows) | Bun/TypeScript → `.exe` | ✅ Pareamento por código, envio assinado (HMAC), fila offline |
| App nativo Flutter | — | ⏳ Próxima fase. A API já atende o app nativo; o PWA cobre Android e iOS por enquanto |

### Primeira versão funcional (seção 33 do documento)

✅ Login · ✅ Painel administrativo · ✅ Painel da cooperativa · ✅ Painel da fazenda · ✅ Painel da transportadora · ✅ Painel do motorista · ✅ Central de fretes · ✅ Silos (gráficos animados, secagem, limpeza, classificação, aeração, deterioração) · ✅ Estoque · ✅ Carteira ONOOBI COINS e ONOOBI BANK · ✅ Mercado agrícola (preços virtuais + cotações cadastradas/importadas com fonte) · ✅ Mapa de talhões (desenho e edição) · ✅ Loja de máquinas (compra, financiamento, aluguel, frete de equipamento) · ✅ Operações agrícolas animadas pelo progresso real · ✅ Integração meteorológica (Open-Meteo real quando o tempo é real; simulada e rotulada quando acelerado) · ✅ Telemetria inicial (plugin + CONNECT + validação de entregas) · ✅ Produção industrial · ✅ Notificações (tempo real, sistema do aparelho e Discord por webhook)

## Novidades da v0.7 — Interface, telemetria e gerenciamento logístico

![Rastreador de cabine, macros, central de frota e fazenda por categorias](docs/img/v07-rastreamento.png)

- ✅ **Visual novo** (verde-claro, pastel, branco e cinza-claro; verde escuro só nos destaques), feito para o celular: no telefone cada cartão vira uma **categoria que abre ao toque**; a fazenda abre por Plantação, Produção, Estoque, Financeiro, Máquinas e Funcionários; confirmações e avisos agora são janelas do próprio app.
- ✅ **Rastreador** (motorista): terminal com moldura, LEDs, relógio, placa, teclas F1–F4, setas, teclado numérico e **SOS de 2 segundos**; 22 macros numeradas que gravam hora, posição da telemetria, caminhão e viagem; mensagens com a central (respostas rápidas, áudio, prioridade, recebida/lida/confirmada); mensagem importante trava a operação até a confirmação.
- ✅ **Central de frota e rastreamento** (transportadora; Operador de Rastreamento e Gerente de Logística veem todas): situação de cada veículo, mapa nas coordenadas do ETS2, trajeto, paradas, ocorrências por nível com ações automáticas, **bloqueio operacional** aplicado só com o caminhão parado, plano de viagem e cercas, **rede conveniada**, **cartão virtual** com limites e comprovantes em ONC, checklist com aprovação, **tacógrafo** (disco de 24 h, gráfico digital, infrações, PDF) e **pontuação 0–100** com bônus.
- ✅ **Central de setores** (administrador): opera como produtor, transportadora, motorista autônomo, cooperativa, indústria, armazém, loja, concessionária, Gerente de Logística ou Operador de Rastreamento sem outro login; cada intervenção fica auditada com data, hora, responsável e motivo.
- ℹ️ O SDK do ETS2 só **lê** o jogo: bloqueio, recusa de abastecimento e restrições valem **dentro do app** (as alternativas para cada limite estão em [docs/LOGISTICA_RASTREAMENTO.md](docs/LOGISTICA_RASTREAMENTO.md)).

## Novidades da v0.6 — Media & Advertising Center

![Anúncio em tela cheia, editor com pré-visualização, Central de Novidades e banner](docs/img/v06-publicidade.png)

- ✅ **Central de Publicidade e Comunicação** (administração e o novo cargo *Comunicação e Marketing*): campanhas com foto, GIF, vídeo do celular ou do computador, PDF, links do YouTube/Instagram/Facebook/TikTok, texto e voz; 10 formatos de exibição; editor visual com modelos e pré-visualização em celular, tablet e computador; **Testar na minha tela**.
- ✅ **Agenda, público e fila:** horários, dias, fuso, frequência e limites por pessoa, prioridade, segmentos (produtores, cooperativas, transportadoras, motoristas…), calendário; um anúncio por vez e só em momento seguro (nunca durante direção, carga/descarga ou confirmações).
- ✅ **Voz e vídeo:** gravação no app com corte, volume e legendas automáticas (quando o navegador oferece), narração sobre imagem ou vídeo (abaixando ou substituindo o som), música autorizada; vídeo completo ou trecho, duração detectada, PDF página a página.
- ✅ **Comunicados oficiais** com confirmação de leitura e relatório; **promoções** (cupom, código, sorteio com regulamento, recompensa em ONC registrada no razão); **patrocinadores** e **contratos** (valores reais fora do ONC, com aviso de vencimento).
- ✅ **Notificações** com imagem, link e botão, inclusive **push com o app fechado**; **Central de Novidades e Ofertas** para rever tudo; **relatórios** (exibições, alcance, cliques, conclusão de vídeos, horários) em CSV e PDF para patrocinadores.
- ✅ **ONOOBI Broadcast:** mensagens de voz agendadas e transmissão ao vivo em trechos curtos.

Detalhes, limites e testes das 21 seções: [docs/MEDIA_ADVERTISING.md](docs/MEDIA_ADVERTISING.md).

## Novidades da v0.5 — Agribusiness Expansion

![Cena 2,5D da fazenda, monitoramento com mapa de focos e ficha da propriedade](docs/img/v05-agronegocio.png)

- ✅ **Fazenda visual 2,5D:** talhões, lavouras crescendo, máquinas nas linhas da operação, colheita progressiva com carreta e caminhão, silos com o nível real, caminhões das cargas reais, chuva, tempestade, neblina, seca e dia/noite. Qualidade alta, baixa ou parada.
- ✅ **Monitoramento agronômico:** 21 pragas, doenças e daninhas com nome, alertas, mapa de focos por talhão, solo e recomendações com custo; o botão *Iniciar* abre a operação certa. Nova operação de capina mecânica.
- ✅ **Terras e imóveis:** venda entre jogadores (2% de corretagem, matrícula nova), arrendamento com cobrança automática e rescisão por falta de saldo, venda ao ONOOBI BANK e ficha completa da propriedade.

O que já existia, o que entrou agora e as próximas etapas das 26 seções: [docs/EXPANSAO_AGRONEGOCIO.md](docs/EXPANSAO_AGRONEGOCIO.md).

## Novidades da v0.3

![Rádio PX, promoção de cargo, painel de gerência, vídeo-anúncio e tutorial](docs/img/v03-novidades.png)

- ✅ **Cargos com painéis próprios.** Motorista, Motorista Sênior, Operador de Pátio, Despachante, Moderador, Gerente e Administrador (e os que o administrador criar). Cada cargo abre um painel diferente e libera permissões conferidas no servidor. Ao trocar o cargo, aparece na tela da pessoa **“Parabéns! Você foi promovido(a) a …”** em tempo real (ou quando ela abrir o app).
- ✅ **Rádio PX com cara de rádio:** visor âmbar, botões de VOLUME e CANAL, POWER, LEDs e microfone de mão com PTT. **Bipe de cada um:** 8 prontos, arquivo do celular ou link da internet (o app corta até 3 s e você escolhe o trecho).
- ✅ **Documentos de todos** na administração (e para gerentes), separados por nome e por data, com busca e filtros.
- ✅ **Anúncios para todos:** vídeo por link (YouTube, arquivo do Discord), **vídeo enviado do celular** ou **imagem** (da galeria ou por link); abre na tela de todos, com som (com o toque que os celulares exigem). *(imagem e vídeo do celular: v0.4)*
- ✅ **Produtor Rural** *(v0.4)*: cria a própria fazenda (área cedida com talhão, silo, depósito, tanque, pátio e capital inicial em ONC), constrói silos, compra terras (sempre há áreas à venda) e recebe os documentos da fazenda — matrícula do imóvel, CAR, CCIR, ITR, inscrição estadual e licenças.
- ✅ **Tutorial** com *Pular*, **Como usar e ajuda**, **Ajuda IA** (pelo guia; IA generativa opcional) e **WhatsApp/Instagram** clicáveis, editáveis pelo administrador.

Detalhes, limites e o que foi testado: [docs/CARGOS_RADIO_VIDEO_AJUDA.md](docs/CARGOS_RADIO_VIDEO_AJUDA.md).

## Novidades da v0.2

![Pátio, nota, GPS e rádio](docs/img/v02-jornada.png)

- ✅ **Pátio com fila real.** Ao chegar na origem o caminhão entra na fila; cada caminhão ocupa a bica ou a moega por **2 a 3 minutos reais** (conforme a carga, configurável). Se o João está carregando, a Maria espera ele terminar. Vozes: *“Seu caminhão está na fila para carregar”*, *“Você vai carregar agora”*, *“Você já está carregado, sua nota fiscal já está na mão. Boa viagem!”* — e o mesmo na descarga. Cena animada com balança, silo, bica, caminhão enchendo, tanque e empilhadeira conforme o tipo de carga. [docs/PATIO_E_DOCUMENTOS.md](docs/PATIO_E_DOCUMENTOS.md)
- ✅ **Nota fiscal e documentos virtuais.** A nota sai para quem carregou, preenchida pelo remetente durante o carregamento, com os campos de um DANFE (emitente, destinatário, natureza, CFOP, NCM de referência, transportador, placa, RNTRC, pesos, canhoto, dados adicionais) e **assinatura fictícia com o nome cadastrado do motorista** (ou o desenho dele). Também: CT-e (transportadora) ou CIOT (autônomo), MDF-e com UFs do percurso, vale-pedágio, ordem de carregamento, ticket de balança, laudo de classificação, romaneio, canhoto assinado pelo recebedor, recibo do frete, receituário agronômico, CNH, exame toxicológico, RNTRC, CRLV, cronotacógrafo, apólice RCTR-C, CAR, CCIR, ITR, inscrição estadual, alvará, licença ambiental, AVCB e certificado de armazém. **Tudo marcado como simulação sem valor fiscal**, com valores em ONC e chaves/identificadores fictícios com letras. Área **Documentos** para cada perfil, com verificação por código e hash de integridade.
- ✅ **GPS para todos os motoristas.** Rota pela malha rodoviária simplificada do app (cidades e rodovias reais em posições aproximadas), curva a curva com voz, mapa na direção do caminhão, postos, oficinas e pontos de descanso **fictícios**; tocar num posto desvia a rota e, depois de abastecer, o GPS volta para a rota. Diesel, pane seca, socorro, oficina e descanso. Quem joga ETS2 tem a posição acompanhando os km rodados no jogo. [docs/GPS_E_COPILOTO.md](docs/GPS_E_COPILOTO.md)
- ✅ **Copiloto.** Responde rota, próxima curva, quanto falta, prazo, onde abastecer, oficinas, descanso, fila e documentos — por regras (sem custo) ou pela API da Anthropic, se você configurar uma chave.
- ✅ **Chat e rádio PX.** Canais geral, por estado, por empresa, por carga e conversa privada; rádio de 40 canais com “aperte para falar”, efeito de rádio e escuta em qualquer tela — entre jogadores do app, mesmo em servidores diferentes do jogo. Moderação: denúncia, bloqueio, silenciar e filtro de palavras. [docs/COMUNICACAO.md](docs/COMUNICACAO.md)

## Publicar grátis (Render)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/onoobiiih/onoobi-agro-log)



O arquivo [`render.yaml`](render.yaml) cria o site e o banco no plano gratuito. Na criação, o Render pede `ADMIN_EMAIL` e `ADMIN_PASSWORD`; no primeiro início o servidor aplica as migrations, cria esse administrador e um **mundo base** com 10 agentes automatizados fictícios e fretes iniciais — sem contas de demonstração. Motoristas se cadastram pelo link e recebem saldo inicial em ONC e um **caminhão virtual cedido** para já aceitar fretes.

| | Grátis | Sempre no ar |
|---|---|---|
| Site | dorme após 15 min sem acesso; ~1 min para acordar | US$ 7/mês, não dorme |
| Banco | expira 30 dias após criado (+14 de carência) | US$ 6/mês + US$ 0,30/GB, não expira |

Passo a passo (dá para fazer pelo celular), domínio próprio e o que foi testado: [docs/PUBLICAR_NO_RENDER.md](docs/PUBLICAR_NO_RENDER.md). Para VPS própria com Docker: [docs/INSTALACAO.md](docs/INSTALACAO.md).

## Começando (5 minutos)

Requisitos: [Bun](https://bun.sh) 1.2+ e PostgreSQL 14+.

```bash
# 1. Banco
createdb onoobi

# 2. App web
cd web && bun install && bun run build && cd ..

# 3. Servidor + dados de demonstração
cd server
export DATABASE_URL=postgres://postgres@localhost:5432/onoobi
bun run seed:demo        # aplica as migrations e cria o mundo fictício
bun run dev              # http://localhost:8080
```

Abra `http://localhost:8080` e entre com uma conta demo. A senha de todas é **onoobi123**:

| E-mail | Papel |
|---|---|
| admin@onoobi.demo | Administrador geral |
| cooperativa@onoobi.demo | Gestora da cooperativa (também administra a fazenda cooperada) |
| produtor@onoobi.demo | Produtor rural (Fazenda Santa Aurora) |
| transportadora@onoobi.demo | Dono da transportadora |
| motorista@onoobi.demo | Motorista autônomo |
| motorista2@onoobi.demo | Motorista da transportadora (comissão de 25%) |

No mundo demo o relógio corre 60× mais rápido (1 minuto real = 1 hora simulada). O administrador muda isso em **Administração → Visão geral**.

Instalação completa, produção, Supabase, HTTPS e backups: [docs/INSTALACAO.md](docs/INSTALACAO.md).

### Demonstração web sem servidor (para abrir no celular)

Gera uma versão do app que roda em qualquer hospedagem de arquivos estáticos: o app real + respostas da API capturadas do mundo fictício. O relógio e as operações da fazenda continuam andando; a **jornada do motorista** (fila do pátio, nota, assinatura, GPS com voz, desvio ao posto, descarga), o chat e o rádio rodam no navegador reproduzindo exatamente o que o servidor gerou numa jornada gravada. As demais ações que alteram dados mostram um aviso. O botão **⏩ Pular espera** existe só na demonstração.

```bash
# com o servidor rodando sobre um banco recém-semeado (seed:demo):
bun scripts/prepare-demo.ts                         # inicia operações agrícolas (a fila do pátio vem do seed)
CAPTURE_DB=$DATABASE_URL node scripts/capture-demo.mjs http://localhost:8080 web/demo-dist/fixtures.json   # requer Playwright + Chrome
cd web && bun build-demo.ts                         # gera web/demo-dist/ (index.html, app.js, app.css, fixtures.json)
```

## Telemetria do ETS2 em 3 passos

1. Compile `telemetry-plugin` (Visual Studio + CMake) e copie `onoobi_telemetry.dll` para `Euro Truck Simulator 2/bin/win_x64/plugins/`.
2. Rode o ONOOBI CONNECT: `onoobi-connect.exe --server https://seu-servidor`. Ele mostra um código de 8 caracteres.
3. No app: **Painel do motorista → Vincular computador**, digite o código e pronto.

Ao aceitar no jogo um trabalho compatível com o frete reservado, o caminhão entra na fila do pátio; depois de carregar e assinar a nota no app, a viagem segue pela telemetria. Ao entregar no jogo, o caminhão entra na fila de descarga; ao fim da descarga o servidor valida a viagem, dá entrada do produto no destino e paga o motorista. Detalhes, limites e calibração: [docs/TELEMETRIA.md](docs/TELEMETRIA.md).

> A telemetria **só lê** dados do jogo. O SDK não permite alterar cargas, pesos ou empresas no ETS2, e o ONOOBI não tenta fazer isso. Cada informação fica marcada como *verificada pela telemetria*, *estimada*, *simulada* ou *declarada pelo motorista*.

## Testes

```bash
./database/tests/run.sh                 # regras do banco: dinheiro, silos, fretes (SQL)
cd server && bun test --isolate        # cálculos (30) + GPS/documentos (9) + API com Postgres real (21) + v0.3: cargos, bipes, vídeo, ajuda (11) + v0.4: produtor, arquivos (6) + v0.5: pragas, assistente, imóveis, arrendamento (12) + v0.6: publicidade, push, Broadcast (21) + v0.7: rastreamento, frota, risco, tacógrafo, setores (21)
SCS_SDK_INCLUDE=/caminho/scs_sdk/include ./scripts/e2e-telemetria.sh   # jogo falso → plugin → CONNECT → fila → nota → descarga → pagamento
./scripts/smoke-render.sh               # simula o primeiro início no Render: banco vazio, produção, admin, mundo base, cadastro
```

## Estrutura

```
database/         migrations SQL, testes SQL
server/           API REST + WebSocket + simulação contínua (Bun/TypeScript)
  src/engine/     cálculos puros e testados (frete, safra, silos, máquinas, economia, telemetria)
shared/           módulos usados pelo servidor E pelo app: malha/GPS, viagem, documentos, copiloto, SHA-256
web/              PWA React (celular e painel administrativo)
telemetry-plugin/ plugin C++ para o SCS Telemetry SDK + “jogo falso” para testes
connect/          ONOOBI CONNECT (ponte jogo → servidor)
scripts/          teste ponta a ponta da telemetria, simulação do Render, demonstração web, geração do docs/API.md
render.yaml       publicação no Render (site + banco, plano gratuito por padrão)
docs/             arquitetura, instalação, integrações, telemetria, API, roadmap
```

## Avisos importantes

- **ONOOBI COINS (ONC)** é uma moeda exclusivamente virtual. Não tem conversão para dinheiro real nem funcionalidades de criptomoeda.
- **Documentos** (NF, CT-e, MDF-e, romaneio) são simulados e marcados como sem validade fiscal ou jurídica.
- **Marcas de máquinas** do catálogo inicial são fictícias. Cadastrar marcas reais é decisão do administrador, sem uso de logotipos ou imagens sem autorização.
- **Cotações reais** (CEPEA, B3 e outras) só aparecem quando cadastradas ou importadas por quem tem autorização, sempre com fonte, praça, unidade e data. O sistema nunca inventa cotações.
- **Parâmetros agronômicos e veiculares** (janelas de plantio, produtividade, PBTC) são aproximações de referência e devem ser revisados com ZARC/MAPA, CONAB, Embrapa e a resolução CONTRAN vigente.
