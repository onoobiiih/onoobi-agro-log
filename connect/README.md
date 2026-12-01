# ONOOBI CONNECT

Ponte entre o plugin do jogo (UDP `127.0.0.1:47800`) e o servidor ONOOBI. Faz o pareamento por código, assina cada envio (HMAC-SHA256) e guarda os dados se a internet cair.

```bash
bun src/index.ts --server https://seu-servidor   # executar com Bun
bun run build:windows                            # gerar dist/onoobi-connect.exe
```

Opções: `--server`, `--porta`, `--nome`, `--reset`. Configuração salva em `%APPDATA%\ONOOBI\connect.json` (Windows) ou `~/.config/onoobi/connect.json`.
