# Plugin de telemetria ONOOBI (SCS Telemetry SDK)

Plugin **somente leitura** para Euro Truck Simulator 2 e American Truck Simulator. Envia os dados por UDP local para o ONOOBI CONNECT.

- Compilar no Windows: `cmake -B build -A x64 -DSCS_SDK_INCLUDE=C:/scs_sdk/include && cmake --build build --config Release`
- Instalar: copie `onoobi_telemetry.dll` para `Euro Truck Simulator 2/bin/win_x64/plugins/`
- Testar sem o jogo (Linux/macOS): `test/fake_game.cpp` e `../scripts/e2e-telemetria.sh`

O SCS SDK não está incluído: baixe a versão oficial da SCS Software. Detalhes em `../docs/TELEMETRIA.md`.
