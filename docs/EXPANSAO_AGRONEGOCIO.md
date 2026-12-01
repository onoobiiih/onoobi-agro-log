# ONOOBI AGRO LOG — AGRIBUSINESS EXPANSION

Acompanhamento do documento de expansão (26 seções). A expansão é feita **por etapas funcionais** sobre o app existente: nada foi refeito do zero, os dados, usuários, telemetria, razão ONC e integrações continuam os mesmos, e cada etapa entra com migração segura, API, tela, regras econômicas e testes de ponta a ponta.

Legenda: ✅ pronto e testado · 🟡 parcial (o que falta está descrito) · ⏳ próxima etapa.

![Cena 2,5D da fazenda, monitoramento com mapa de focos e ficha da propriedade](img/v05-agronegocio.png)

## Etapas entregues nesta versão (v0.5)

**Etapa 1 — Fazenda visual 2,5D (seção 3, prioridade).** A página da fazenda passou a ser uma cena isométrica animada desenhada a partir dos dados do servidor: talhões com a textura de cada estado e de cada cultura (crescimento e maturação), máquinas trabalhando nas linhas da operação (colheitadeira com carreta e caminhão na beira do talhão, trator com grade, arado, subsolador, plantadeira, distribuidor, pulverizador, cultivador; autopropelido; drone), área trabalhada aparecendo passada a passada, pivô de irrigação, silos com o nível real de grãos, caminhões das cargas reais entrando e saindo, sede, galpão, rio, estrada, árvores. Clima animado: sol, nuvens, chuva, tempestade com relâmpago, vento, neblina, seca e ciclo dia/noite pelo relógio do jogo. Painel da operação com % concluído, tempo restante (real), área, diesel, custo e máquina. Qualidade alta, baixa ou parada para celulares fracos. O estado é sempre do servidor: a operação continua com o app fechado.

**Etapa 2 — Pragas, doenças e daninhas com nome + assistente agronômico (seções 5 e 21).** 21 problemas do catálogo (ex.: ferrugem-asiática, mancha-alvo, mofo-branco, cercosporiose, brusone, giberela, lagarta-do-cartucho, percevejos, mosca-branca, helicoverpa, cigarrinha-do-milho, bicudo, broca-do-café, buva, capim-amargoso, caruru, trapoeraba), cada um só nas culturas certas e favorecido pelo clima e pela fase da lavoura. O processamento contínuo grava os problemas de cada talhão, avisa quando um problema passa de 50/100 e mostra tudo em **Monitoramento agronômico**: nível, perda estimada, **mapa de focos** por talhão, solo (pH, NPK, MO, compactação, calcário necessário), produtividade histórica e recomendações com prioridade e custo em ONC. O botão **Iniciar** abre a operação certa já escolhida no talhão. Nova operação **capina mecânica** com o implemento cultivador. Textos simplificados para o jogo — não são recomendação agronômica real.

**Etapa 3 — Mercado imobiliário rural e arrendamento (seções 2 e 17).** Ficha da propriedade (área total × cultivável, valor patrimonial virtual, solo médio, histórico de colheitas, infraestrutura). Venda entre jogadores com corretagem de 2% e matrícula nova para o comprador; arrendamento com o 1º aluguel na hora, cobrança automática a cada período, fim do contrato, rescisão por falta de saldo (a terra volta ao dono) e multa por encerrar antes; venda imediata ao ONOOBI BANK por 80% do valor, que recoloca a terra à venda pelo valor cheio (o dinheiro volta ao caixa do banco — não cria nem some com ONC). Enquanto arrendada, os talhões aparecem e operam na fazenda do arrendatário.

## Matriz das 26 seções

| # | Seção | Situação | O que existe / o que falta |
|---|---|---|---|
| 1 | Categorias de usuário e empresas | 🟡 | Cargos com painéis (v0.3), Produtor Rural com fazenda própria (v0.4), várias organizações por usuário. **Falta:** fundar empresas de outras categorias (loja, armazém, posto, concessionária, indústria, cooperativa) com logotipo próprio, funcionários e folha. |
| 2 | Propriedades rurais | ✅ / 🟡 | Comprar, vender, arrendar, vender ao banco, ficha completa, construir silos, desenhar talhões, mercado em ONC. **Falta:** contratar funcionários e serviços terceirizados, ampliar área contígua. |
| 3 | Terras visuais 2,5D animadas | ✅ | Etapa 1 acima. |
| 4 | Ciclo das culturas brasileiras | ✅ | Já existia: 15 culturas + braquiária, janelas de plantio por UF, graus-dia, estresse hídrico. |
| 5 | Pragas, doenças e daninhas | ✅ | Etapa 2 acima. |
| 6 | Máquinas de marcas reais | 🟡 | Garagem, concessionária, aluguel e financiamento já existem com **marcas fictícias**. **Falta:** catálogo de modelos reais com especificações verificadas e fonte citada (só o nome em texto, sem logotipos), mercado de usados e revenda. |
| 7 | Silos | ✅ | Já existia: secagem, aeração, qualidade, ocupação; construção de silos (v0.4); nível visível na cena (v0.5). |
| 8 | Painel do dono da cooperativa | 🟡 | Cooperativa com silos, indústria e fretes. **Falta:** cooperados, cotas e sobras. |
| 9 | Indústria de rações | 🟡 | Receitas industriais existem. **Falta:** linhas de produção e embalagens. |
| 10 | Produção de insumos | ⏳ | |
| 11 | Lojas agropecuárias | ⏳ | |
| 12 | Publicar fretes | 🟡 | Já existia. **Falta:** modos de pagamento (adiantamento, na entrega, parcelado). |
| 13 | Bolsa de fretes | 🟡 | Central com filtros existe. **Falta:** lucratividade estimada, propostas e contrapropostas. |
| 14 | Integração ETS2 | ✅ | Já existia: plugin C++, CONNECT, cargas verificadas por telemetria separadas das simuladas. O SDK não altera cargas no jogo. |
| 15 | Finanças | 🟡 | Razão ONC de partidas dobradas, banco, empréstimos, demonstrativos; aluguel de terras cobrado automaticamente (v0.5). **Falta:** contas a pagar/receber, fluxo de caixa, folha, saldo bloqueado. |
| 16 | Bolsa de commodities | ✅ | Já existia, com preço de referência real separado do preço virtual. |
| 17 | Contratos e futuros | 🟡 | Contrato de arrendamento (v0.5). **Falta:** venda a termo e futuros. |
| 18 | Exportação e multimodal | ⏳ | Terminais existem como tipo de organização. |
| 19 | Construções com tempo de obra | ⏳ | Hoje o silo fica pronto na hora. |
| 20 | Eventos dinâmicos | ⏳ | Clima já é dinâmico; faltam eventos econômicos. |
| 21 | Assistentes de BI | 🟡 | Assistente agronômico (v0.5). **Falta:** assistentes das outras categorias. |
| 22 | Reputação | ⏳ | |
| 23 | Administração | ✅ | Já existia; novas configurações em `imoveis` (recompra do banco, corretagem, multa). |
| 24 | Design | ✅ | Contínuo; tudo testado no celular. |
| 25 | Integridade | ✅ | Transações atômicas, ONC só se move entre contas (soma zero testada), sem saldo negativo, idempotência nas cobranças, auditoria e migração aplicada sobre base com dados. |
| 26 | Diretrizes de entrega | ✅ | Arquitetura analisada, expansão por etapas, testes de ponta a ponta a cada etapa. |

## Testes desta versão

`server/test/v05.test.ts` (12 testes, banco Postgres real): migração 13; catálogo de problemas por cultura e limiar; processamento contínuo gravando problemas em lavoura e em pousio; assistente agronômico (calagem, controle com custo, colheita) e permissão; ficha da propriedade; regras do anúncio; compra entre jogadores (valores, corretagem, matrícula nova, soma zero); arrendamento com cobrança periódica idempotente e fim do contrato; rescisão por falta de saldo; multa por encerrar antes; venda ao banco e recompra (dinheiro volta ao caixa do banco, compra sem saldo não muda nada). Suite completa: 89 testes + testes SQL + simulação do primeiro início no Render.

## Avisos

- Valores de terras, aluguéis e custos são **virtuais (ONC)** e não têm relação com preços reais. Documentos (matrícula etc.) não têm validade fiscal.
- Nomes de pragas, doenças e daninhas são reais; os níveis, os danos e as recomendações são **simulação simplificada** para o jogo.
- Nenhuma marca ou logotipo real foi adicionado nesta versão.
