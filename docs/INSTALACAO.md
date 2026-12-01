# Instalação e operação

## Jeito mais rápido: Render (grátis, com opção paga)

Sem servidor próprio: o `render.yaml` cria o site e o banco no Render, com HTTPS. Passo a passo,
limites do plano gratuito e como passar para o pago: [PUBLICAR_NO_RENDER.md](PUBLICAR_NO_RENDER.md).

## Colocar no ar numa VPS própria (resumo)

1. **Servidor**: uma máquina Linux com IP público (VPS de 2 GB de RAM basta para começar) com Docker instalado.
2. **Endereço**: no painel do domínio do seu site, crie um subdomínio (ex.: `app.seusite.com.br`) do tipo **A** apontando para o IP do servidor.
3. **Configuração**: copie o projeto para o servidor, `cp .env.example .env` e preencha `DOMAIN`, `POSTGRES_PASSWORD`, `JWT_SECRET` e `DATA_ENCRYPTION_KEY` (gere os dois últimos com `openssl rand -hex 32`; não troque `DATA_ENCRYPTION_KEY` depois).
4. **Subir**: `docker compose up -d --build`. O Caddy obtém o certificado HTTPS sozinho (HTTPS é obrigatório para microfone do rádio, instalação no celular e voz em alguns aparelhos).
5. **Primeiro administrador** (sem os dados de demonstração): preencha `ADMIN_EMAIL` e `ADMIN_PASSWORD` no `.env` antes de subir — a conta é criada no primeiro início. Ou, depois de subir: `docker compose exec app bun src/create-admin.ts voce@empresa.com.br "Seu Nome"` (a senha aparece uma única vez). No primeiro início o servidor também cria o **mundo base** (agentes automatizados fictícios e fretes iniciais).
6. **Equipe**: entre como administrador e cadastre as organizações (cooperativa, fazendas, transportadora) e as pessoas em **Administração**; ou ligue o cadastro aberto de motoristas em **Parâmetros → cadastro**. Mande o link `https://app.seusite.com.br`: cada um instala no celular (veja abaixo).
7. **Quem joga ETS2**: instala o plugin e roda `onoobi-connect.exe --server https://app.seusite.com.br` (veja TELEMETRIA.md).
8. **No seu site atual**: coloque um botão ou item de menu apontando para o subdomínio. Não use iframe: o servidor bloqueia o carregamento dentro de outras páginas (proteção contra clickjacking), e o app funciona melhor instalado.

Faça backups diários do banco (seção Produção).

## Requisitos

| Componente | Versão | Observação |
|---|---|---|
| Bun | 1.2 ou superior | servidor, build do app e ONOOBI CONNECT (usa o cliente PostgreSQL nativo do Bun) |
| PostgreSQL | 14 ou superior (testado no 16) | local, Docker, Supabase ou outro serviço gerenciado |
| Visual Studio 2022 + CMake 3.16+ | — | só para compilar o plugin do jogo no Windows |
| SCS Telemetry SDK | oficial da SCS Software | baixe pela documentação de modding da SCS (*SDK → Telemetry*) |

## Variáveis de ambiente (servidor)

Copie `.env.example` para `.env` e ajuste:

| Variável | Obrigatória em produção | Descrição |
|---|---|---|
| `DATABASE_URL` | sim | `postgres://usuario:senha@host:5432/onoobi` |
| `JWT_SECRET` | sim | texto aleatório longo (32+ caracteres) para assinar sessões |
| `DATA_ENCRYPTION_KEY` | sim | texto aleatório longo. Cifra os segredos dos dispositivos e os webhooks. **Não troque depois de usar**: os segredos atuais deixariam de abrir |
| `PORT` | não | padrão 8080 |
| `WORKER` | não | `off` desliga o processamento contínuo (útil com várias instâncias; deixe ligado em só uma) |
| `WEATHER_PROVIDER` | não | `open-meteo` (padrão) ou `off` |
| `CORS_ORIGINS` | não | origens permitidas, separadas por vírgula, se o app web for servido de outro domínio |
| `AUTO_MIGRATE` | não | `off` para não aplicar migrations ao iniciar |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | não | cria o primeiro administrador no início, se ainda não existir (senha com 10+ caracteres). Se a conta já existir, só a promove — a senha não é trocada |
| `ADMIN_NAME` | não | nome desse administrador (padrão: "Administrador") |
| `BASE_WORLD` | não | `off` para não criar os agentes automatizados num banco novo |
| `AUTO_BOOTSTRAP` | não | `off` desliga a criação automática de administrador e mundo base |
| `FAST_LOOP` | não | `off` desliga o ciclo rápido do pátio/GPS quando `WORKER=off` |
| `ANTHROPIC_API_KEY` | não | copiloto com IA generativa (opcional, pago por uso) |

Gere segredos com: `bun -e "console.log(crypto.randomUUID()+crypto.randomUUID())"`.

## Instalação local

```bash
createdb onoobi
cd web && bun install && bun run build && cd ..
cd server
export DATABASE_URL=postgres://postgres@localhost:5432/onoobi
bun run migrate          # aplica database/migrations
bun run seed:demo        # opcional: mundo demonstrativo fictício (uma vez)
bun run dev
```

O servidor entrega o app web compilado (`web/dist`) na mesma porta. Para recomeçar a demonstração do zero, apague e recrie o banco. As tabelas contábeis e de movimentação são imutáveis por design, então o `seed` não pode ser "desfeito".

## Docker

O repositório inclui `Dockerfile`, `docker-compose.yml` (Postgres 16 + servidor + Caddy com HTTPS automático) e `Caddyfile`. **Atenção:** estes arquivos não puderam ser executados no ambiente onde esta versão foi produzida (sem Docker e sem internet). Revise antes de usar em produção.

```bash
cp .env.example .env   # preencha DOMAIN e os segredos
docker compose up -d --build
docker compose exec app bun src/create-admin.ts voce@empresa.com.br "Seu Nome"   # primeiro administrador
docker compose exec app bun src/seed-demo.ts   # opcional: SÓ num banco de testes (cria contas demo com senha conhecida)
```

## Supabase ou Postgres gerenciado

1. Crie o projeto e copie a *connection string* (modo **session**, porta 5432).
2. Use-a em `DATABASE_URL`. As migrations criam tudo no schema `onoobi`.
3. O schema `onoobi` **não** deve ser exposto pela API automática do Supabase (PostgREST). Por padrão só `public` é exposto, então mantenha assim. Todo acesso passa pelo servidor ONOOBI, que aplica permissões, auditoria e as regras de negócio.

A autenticação é própria do servidor (Argon2id + JWT). Migrar para o Supabase Auth é possível no futuro: o ponto de troca é `server/src/auth.ts`.

## Produção

- **HTTPS:** coloque um proxy reverso na frente (Caddy, Nginx ou Cloudflare Tunnel). Exemplo com Caddy:
  ```
  onoobi.seudominio.com.br {
    reverse_proxy localhost:8080
  }
  ```
  O WebSocket (`/ws`) passa pelo mesmo proxy.
- **Backups:** `pg_dump -Fc onoobi > onoobi-$(date +%F).dump` diariamente (cron), com cópia fora do servidor. Restaure com `pg_restore -d onoobi arquivo.dump`.
- **Várias instâncias:** o processamento contínuo usa um *advisory lock*, então só uma instância processa por vez. As mensagens em tempo real são por instância. Para escalar horizontalmente, troque `server/src/realtime.ts` por Redis pub/sub (ver ARQUITETURA.md).
- **Monitoramento:** `GET /api/health` responde `{ ok: true }` com a versão do schema.

## Instalar o app no celular (PWA)

- **Android (Chrome):** abra o endereço do servidor → menu ⋮ → *Instalar app*.
- **iPhone (Safari):** abra o endereço → Compartilhar → *Adicionar à Tela de Início*.

As notificações aparecem com o app aberto ou em segundo plano (após permitir em *Notificações → Ativar*). Push com o app totalmente fechado exige Web Push/FCM — ver INTEGRACOES.md.

## ONOOBI CONNECT e plugin

Ver [TELEMETRIA.md](TELEMETRIA.md).
