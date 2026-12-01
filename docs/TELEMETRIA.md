# Telemetria do Euro Truck Simulator 2

```
ETS2 ──(SCS SDK, somente leitura)──► onoobi_telemetry.dll ──UDP 127.0.0.1:47800──► ONOOBI CONNECT ──HTTPS + HMAC──► servidor
```

## O que o SDK oficial permite (e o que não permite)

O SCS Telemetry SDK é **somente leitura**. Ele informa canais (velocidade, posição, combustível, desgaste, danos), configurações (caminhão, reboque, trabalho) e eventos de jogabilidade (entrega, cancelamento, multa, pedágio, balsa, trem). Ele **não** permite criar cargas, mudar pesos, empresas, destinos ou a economia do jogo. Por isso o ONOOBI funciona assim:

- o frete existe no ONOOBI e o motorista **escolhe no jogo** um trabalho compatível;
- o plugin informa o trabalho aceito e o servidor compara com o frete reservado; com o **pátio ativo** (padrão), o caminhão entra na **fila de carregamento do app** (2 a 3 minutos reais por caminhão), a nota virtual é emitida no fim do carregamento e o motorista assina e libera a saída no app; a quilometragem conta desde o aceite do trabalho no jogo;
- a entrega no jogo coloca o caminhão na **fila de descarga**; ao fim da descarga o ONOOBI confirma a entrega, faz as movimentações de estoque e os pagamentos (ver [PATIO_E_DOCUMENTOS.md](PATIO_E_DOCUMENTOS.md)). Se o jogo entregar antes da liberação no app, a entrega fica guardada e a descarga começa logo depois da saída.

As informações do ONOOBI e as do jogo ficam separadas e rotuladas: **telemetria** (veio do jogo), **estimado** (calculado pelo servidor), **simulado** (gerado pelo ONOOBI, ex.: ticket de balança) e **declarado** (informado pelo motorista sem o jogo).

### Dados capturados

| Dado | Origem no SDK | Situação |
|---|---|---|
| Caminhão, marca, modelo, capacidade do tanque | configuração `truck` | ✅ |
| Velocidade e limite da via | `truck.speed`, `truck.navigation.speed.limit` | ✅ |
| Distância e tempo restantes no GPS do jogo | `truck.navigation.distance`, `truck.navigation.time` | ✅ (o SDK não fornece o traçado das estradas, só esses totais — ver [GPS_E_COPILOTO.md](GPS_E_COPILOTO.md)) |
| Posição no mapa | `truck.world.placement` (coordenadas do jogo, **não** lat/long) | ✅ |
| Quilometragem e distância percorrida | `truck.odometer` | ✅ |
| Combustível, consumo médio e alerta | `truck.fuel.*` | ✅ |
| Desgaste do caminhão e do reboque | `truck.wear.*`, `trailer.0.wear.*` | ✅ |
| Danos na carga | `trailer.0.cargo.damage`, `job.cargo.damage`, evento `job.delivered` | ✅ |
| Cidades e empresas de origem/destino, tipo e peso da carga, distância planejada | configuração `job` | ✅ |
| Início, conclusão e cancelamento | mudança da configuração `job`, eventos `job.delivered` e `job.cancelled` | ✅ |
| Multas, pedágios, balsa e trem | eventos `player.*` | ✅ |
| Tempo de condução e descanso | canal `rest.stop` + tempo em movimento | ✅ (descanso: **estimado**) |
| Abastecimento | variação do tanque com o caminhão parado | ✅ **estimado** (o SDK 1.14 não tem evento de abastecimento; se uma versão futura enviar, o plugin repassa qualquer evento de jogabilidade automaticamente) |
| Nome do motorista | vínculo do dispositivo pareado | ✅ |

## Compilar o plugin (Windows)

1. Baixe o SCS Telemetry SDK oficial e extraia, por exemplo em `C:\scs_sdk`.
2. Abra o *x64 Native Tools Command Prompt* do Visual Studio 2022:
   ```bat
   cd telemetry-plugin
   cmake -B build -A x64 -DSCS_SDK_INCLUDE=C:/scs_sdk/include
   cmake --build build --config Release
   ```
3. Copie `build\Release\onoobi_telemetry.dll` para `...\Euro Truck Simulator 2\bin\win_x64\plugins\` (crie a pasta `plugins` se não existir).
4. Ao abrir o jogo, ele avisa que há um plugin de SDK ativo. Aceite.

Opcional: as variáveis de ambiente `ONOOBI_UDP_PORT` (padrão 47800) e `ONOOBI_STATE_MS` (padrão 250) mudam a porta e o intervalo.

Linux (ETS2 nativo): `g++ -std=c++17 -O2 -shared -fPIC -I<sdk>/include src/onoobi_telemetry.cpp -o libonoobi_telemetry.so` e copie para `bin/linux_x64/plugins/`.

## ONOOBI CONNECT

```bash
cd connect
bun run build:windows                       # gera dist/onoobi-connect.exe
onoobi-connect.exe --server https://seu-servidor
```

Na primeira execução aparece um código como `7K2M-9QXP`. No app, em **Painel do motorista → Vincular computador**, digite o código. O CONNECT recebe um segredo de dispositivo **uma única vez** e o guarda em `%APPDATA%\ONOOBI\connect.json`. O segredo nunca passa pelo celular. Opções: `--porta`, `--nome`, `--reset` (esquecer o pareamento).

O CONNECT envia no máximo um estado por segundo, preserva a ordem dos eventos, guarda os pacotes quando a internet cai e reenvia o mesmo lote com a mesma sequência, então o servidor nunca processa nada em dobro. No app, o motorista pode revogar o computador a qualquer momento.

## Como o servidor valida uma entrega

1. **Assinatura:** cada lote é assinado com HMAC-SHA256 (`timestamp.corpo`) usando o segredo do dispositivo; o servidor confere em tempo constante.
2. **Anti-reenvio:** a sequência do lote precisa ser maior que a última recebida e o horário precisa estar dentro da janela configurada (padrão 5 minutos).
3. **Correspondência do trabalho** (`telemetria.modo_correspondencia`):
   - `estrito`: empresa de origem, empresa de destino e carga precisam bater com os mapeamentos cadastrados;
   - `flexivel` (padrão): o destino ou a carga precisam bater, e o restante vira alerta;
   - `livre`: qualquer trabalho é aceito e a entrega fica marcada como “declarada”.
4. **Física da viagem:** odômetro não pode voltar, a distância entre amostras precisa ser possível na velocidade máxima configurada e a posição não pode “saltar”. Balsa e trem são exceções.
5. **Resultado:** `verificada`, `com_alertas` ou `rejeitada`. Entregas rejeitadas **não são pagas** e ficam retidas até a administração analisar (**Administração → Monitor de fretes → Liberar entrega**).

### Mapeamento de empresas e cargas (mapas brasileiros e mods)

As empresas e cargas do jogo têm IDs internos que mudam conforme o mapa ou mod. Para cadastrar:

1. Aceite trabalhos no jogo com o CONNECT ligado.
2. Em **Administração → Integrações**, a tabela *Empresas e cargas vistas na telemetria* mostra os IDs recebidos.
3. Em **Administração → Cadastros → Mapa: empresas do jogo ↔ unidades** (e *cargas ↔ produtos*), ligue cada ID a uma unidade e a um produto do ONOOBI, informando o nome do mapa/mod.

Os mapeamentos do mundo demo são **exemplos** (`map_mod = EXEMPLO`) e precisam ser substituídos pelos IDs do seu mapa.

### Calibração

| Parâmetro (`telemetria`) | Padrão | Uso |
|---|---|---|
| `velocidade_max_plausivel_kmh` | 150 | acima disso a amostra é suspeita |
| `razao_distancia_minima` | 0 (desligado) | exige rodar ao menos X% da distância planejada. Calibre com algumas viagens reais do seu mapa, porque a escala do ETS2 faz a distância planejada diferir da percorrida |
| `duracao_minima_viagem_s` | 60 | viagens mais curtas são retidas |
| `permitir_entrega_declarada` | true | permite entregas sem telemetria (marcadas como declaradas) |
| `aplicar_multas_do_jogo` | false | converte multas do jogo em ONC |
| `horas_direcao_alerta` | 5,5 | alerta de tempo de direção |

### Limites honestos

A telemetria roda no computador do jogador. A assinatura impede que **terceiros** forjem dados e as checagens físicas pegam fraudes grosseiras, mas um jogador determinado pode, em tese, alterar o próprio cliente. As verificações **reduzem** fraude, não a eliminam. Para servidores competitivos, combine com revisão administrativa das entregas *com alertas* e *declaradas*.

## Testar sem o jogo

`telemetry-plugin/test/fake_game.cpp` carrega o plugin real e dispara os mesmos callbacks que o ETS2 chamaria. O script `scripts/e2e-telemetria.sh` monta tudo e valida uma entrega ponta a ponta (Linux/macOS):

```bash
SCS_SDK_INCLUDE=/caminho/scs_sdk/include ./scripts/e2e-telemetria.sh
# Resultado: CG-001054 entregue verificacao=com_alertas avaria=3% liquido=629.77 ONC
# E2E OK
```
