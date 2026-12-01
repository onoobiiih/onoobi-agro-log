# Situação de cada seção do documento original

Legenda: ✅ implementado e testado · 🟡 parcial (o que falta está descrito) · ⏳ próxima fase

| # | Seção | Situação | Observações |
|---|---|---|---|
| 1 | Identidade visual | ✅ | Verde institucional, verde agrícola, bege, terra e dourado; modo claro/escuro; silos e mapas animados. Fotos ilustrativas não incluídas (direitos de imagem); a identidade usa ilustrações vetoriais próprias |
| 2 | Tipos de usuário e painéis | ✅ | Administrador, cooperativa, produtor, transportadora e motorista autônomo; papéis por organização. O admin cria produtos, culturas, máquinas, receitas e unidades sem código |
| 3 | Integração com ETS2 | ✅ | Plugin C++ (SDK oficial), ONOOBI CONNECT, pareamento por código, acompanhamento pelo celular, mapeamento de empresas/cargas inclusive de mods. Instalador `.msi` e ícone de bandeja: ⏳ |
| 4 | Sistema de logística | ✅ | Cadeia interligada, divisão de grandes volumes, 11 estados, filas, capacidade diária, peso bruto/tara/capacidade, documentação virtual. Pedágios e seguro entram no custo do frete |
| 5 | Central de fretes | ✅ | Barras de progresso, filtros por região, produto, distância, valor, contratante e prioridade; rentabilidade estimada para o conjunto do motorista |
| 6 | Silos e armazenagem | ✅ | Gráfico animado, cores por ocupação, lotes, umidade, temperatura, qualidade, reservas, secagem, limpeza, classificação, aeração, deterioração, bloqueio por capacidade. Manutenção de silos: ⏳ |
| 7 | Fazendas | ✅ | Compra de terras, propriedades, talhões com todos os atributos do solo, desenho/edição de talhões |
| 8 | Mapa agrícola animado | ✅ | Estados visuais por talhão, máquina animada pelo progresso real, área trabalhada revelada gradualmente, painel do talhão com máquina, velocidade, área, consumo e conclusão |
| 9 | Ciclo agrícola | ✅ | 17 culturas, janelas por UF, graus-dia, água, nutrientes, sucessão/safrinha, plantio direto, tempo real ou acelerado. Valores **aproximados**: revisar com ZARC/CONAB/Embrapa |
| 10 | Clima real | 🟡 | Open-Meteo real (atual, previsão, chuva, vento, radiação, histórico de modelo), umidade do solo estimada, clima influencia operações e lavouras, rótulos claros. Estações e alertas **oficiais** do INMET: ⏳ |
| 11 | Operações agrícolas | ✅ | 20 operações configuráveis consumindo tempo, diesel, insumos, mão de obra e vida útil. Transporte interno é automático na colheita; secagem e comercialização ficam nos silos e no comércio |
| 12 | Insumos e estoque | ✅ | Catálogo completo, compra de fornecedores, “aguardando transporte”, entrada só na entrega, bloqueio sem insumo, dose × área × recomendação |
| 13 | Loja de máquinas | ✅ | Catálogo com especificações (marcas fictícias), compra, financiamento, aluguel, revenda, frete de equipamento. Serviços terceirizados (prestador): ⏳ |
| 14 | Frota agrícola | ✅ | Garagem com 7 estados, máquina + implemento + talhão, duração automática, sem trabalho simultâneo, manutenções |
| 15 | Indústrias | ✅ | Receitas configuráveis (insumos, tempo, energia, custo, capacidade, subprodutos, perdas, margem), parada por falta de matéria-prima com solicitação de abastecimento |
| 16 | Pecuária | ⏳ | Próxima fase. A demanda por ração já existe pelos compradores automatizados (confinamento) |
| 17 | Mercado real | 🟡 | Preços virtuais com variação diária/semanal/mensal e histórico; cotações reais por cadastro/importação com fonte, praça, unidade e data. Integrações automáticas CEPEA/B3 dependem de autorização/licença |
| 18 | Cálculo de fretes | ✅ | Distância, eixos, peso, consumo, diesel, pedágios, pneus, manutenção, depreciação, seguro, mão de obra, demanda, sazonalidade, retorno vazio, piso ANTT (precisa dos coeficientes vigentes) |
| 19 | ONOOBI COINS e BANK | ✅ | Carteiras, extrato, transferências, empréstimos, financiamentos, juros, contas a pagar/receber, fluxo de caixa, patrimônio, DRE. Investimentos virtuais e impostos configuráveis: 🟡 (conta de impostos existe; regras por operação ⏳) |
| 20 | Contratos comerciais | 🟡 | Pedidos de compra e venda com custódia, progresso e histórico de entregas. Contratos de safra futura, barter e exportação com multas contratuais: ⏳ |
| 21 | Segurança rodoviária | ✅/🟡 | Velocidade, danos, possíveis acidentes, combustível, tempo de direção, descanso, atrasos, cancelamentos, PBT por configuração. Postos fiscais e balanças virtuais com inspeções aleatórias: ⏳ (o estado “em fiscalização” já existe) |
| 22 | Postos de combustível | 🟡 | Fornecedor de diesel e tanques das fazendas com reposição por frete. Rede de postos com preço, convênios e histórico: ⏳ |
| 23 | Documentação virtual | 🟡 | Números de OC, NF, CT-e, MDF-e, romaneio, pesagem e comprovante de entrega por carga, sempre “sem validade fiscal”. PDF e QR Code: ⏳ |
| 24 | Exportação e ferrovias | 🟡 | Terminal ferroviário e estação de transbordo como compradores automatizados. Etapas ferroviária/marítima simuladas e contratos internacionais: ⏳ |
| 25 | ONOOBI AI | 🟡 | v0.2: **copiloto do motorista** (rota, prazo, diesel, postos, descanso, fila, documentos) por regras ou pela API da Anthropic com chave. Planejamento de safra e de fretes: ⏳ |
| 26 | Notificações | ✅ | Tempo real, notificação do sistema do aparelho, Discord por webhook com 5 canais. Push com o app fechado: ⏳ |
| 27 | Dashboard | ✅ | Todos os indicadores pedidos e ranking de motoristas |
| 28 | Mapas | 🟡 | Mapa da propriedade, trajeto em coordenadas do ETS2 e, na v0.2, **GPS** na malha rodoviária simplificada do Brasil (cidades e rodovias reais em posições aproximadas). Mapa cartográfico real com camadas: ⏳ |
| 29 | Economia dinâmica | ✅ | Oferta × demanda com piso, teto e variação máxima configuráveis; agentes compradores/fornecedores automatizados; fretes gerados quando há poucos jogadores |
| 30 | Arquitetura | ✅ | PostgreSQL, WebSocket, REST documentada, segurança, auditoria, anti-duplicação. Desvios da sugestão: Bun no lugar de Supabase/.NET (testável sem instalar pacotes; Supabase continua compatível como banco), PWA no lugar de Flutter nesta fase, Redis ainda não necessário |
| 31 | Funcionamento contínuo | ✅ | Lavouras, máquinas, fábricas, prazos e mercado avançam com todos offline; pausa e escala pelo admin |
| 32 | Integração futura | 🟡 | ATS já suportado pelo plugin; FS25, multiplayer e bot do Discord descritos em INTEGRACOES.md |
| 33 | Primeira versão funcional | ✅ | Todos os 18 itens, dados fictícios, testes e documentação |

### Pedidos depois da v0.1 (v0.2)

| Pedido | Situação |
|---|---|
| Nota fiscal ao carregar, só para quem carregou, com assinatura fictícia do motorista com o nome cadastrado | ✅ |
| Todos os documentos de caminhoneiro, cooperativa, transportadora, fazenda e autônomo + área de documentos por perfil | ✅ (virtuais, sem valor fiscal) |
| PX (rádio) e chat online entre jogadores em servidores diferentes | ✅ (rádio grava-e-envia; ao vivo contínuo: ⏳ WebRTC) |
| Assistente IA para motoristas com rotas, lendo a telemetria | ✅ copiloto por regras + IA opcional. O SDK do jogo não entrega o mapa de estradas; o copiloto lê distância/tempo do GPS do jogo, velocidade, limite, diesel e descanso |
| Fila de carregamento/descarga de 2–3 min com animação e vozes | ✅ |
| GPS para todos os motoristas, com voz nas curvas, postos e oficinas, desvio e volta à rota | ✅ na malha simplificada do app |
| Site pronto grátis, com opção paga para ficar sempre no ar (v0.2.2) | ✅ `render.yaml` (plano gratuito; troca de plano documentada), administrador e mundo base criados no primeiro início, cadastro de motorista com caminhão cedido, página *Minha conta*, app comprimido. Deploy dentro do Render: não testado aqui (sem acesso); estrutura simulada por `scripts/smoke-render.sh` |
| Cargos com painéis, aviso de promoção, rádio PX novo com bipes, documentos de todos, vídeo-anúncio, tutorial, ajuda e contato (v0.3) | ✅ ver [CARGOS_RADIO_VIDEO_AJUDA.md](CARGOS_RADIO_VIDEO_AJUDA.md). Reprodução real de YouTube/Discord e bipe por link de sites reais: não testados aqui (sem internet) |
| Produtor Rural com fazenda própria, silos, terras à venda e documentos da fazenda; anúncios com imagem e vídeo do celular (v0.4) | ✅ ver [CARGOS_RADIO_VIDEO_AJUDA.md](CARGOS_RADIO_VIDEO_AJUDA.md). Arquivos ficam no banco de dados (para muitos vídeos, a próxima fase é um armazenamento de arquivos à parte) |

## Próximas fases sugeridas

1. **App nativo Flutter** consumindo a mesma API (+ push FCM).
2. **Rádio ao vivo (WebRTC)** e **mapa cartográfico real** com motor de rotas licenciado.
3. **Contratos avançados:** safra futura, barter, multas contratuais, exportação.
4. **Fiscalização e postos:** balanças e postos fiscais virtuais com inspeções; rede de postos de combustível.
5. **Pecuária** e consumo de ração por rebanho.
6. **Mapa do Brasil** com fazendas, cooperativas, armazéns e portos.
7. **ONOOBI AI**: planejamento de safra e de fretes, sem nunca movimentar dinheiro sem autorização.
8. **Documentos em PDF** (hoje: imprimir/salvar em PDF pelo navegador) e instalador do ONOOBI CONNECT com ícone na bandeja.
