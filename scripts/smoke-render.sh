#!/usr/bin/env bash
# Simula localmente o que o Render faz com este projeto (sem Docker):
#   - monta a mesma estrutura de pastas do Dockerfile (database/, shared/, server/, web/dist);
#   - sobe o servidor em modo produção, numa porta escolhida pela "plataforma", contra um banco VAZIO;
#   - confere o primeiro acesso: admin criado, mundo base, fretes, cadastro de motorista com caminhão,
#     reserva de frete e entrada na fila do pátio; depois reinicia e confere que nada foi duplicado.
# Uso: scripts/smoke-render.sh   (requer Bun e um Postgres local; ADMIN_URL ajustável)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ADMIN_URL="${ADMIN_URL:-postgres://postgres@localhost:5432/postgres}"
DB="onoobi_render_smoke"
DB_URL="${ADMIN_URL%/*}/$DB"
APP="$(mktemp -d)"
PORT="${PORT:-10000}"
B="http://localhost:$PORT"
LOG="$APP/server.log"

psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB" >/dev/null

echo "[1/6] build do app web (mesmo comando do Dockerfile)"
(cd "$ROOT/web" && bun run build >/dev/null)
mkdir -p "$APP/web"
cp -r "$ROOT/database" "$ROOT/shared" "$APP/"
mkdir -p "$APP/server" && (cd "$ROOT/server" && tar --exclude=node_modules -cf - .) | tar -xf - -C "$APP/server"
cp -r "$ROOT/web/dist" "$APP/web/dist"

if curl -s -o /dev/null "$B/"; then echo "a porta $PORT já está em uso — escolha outra com PORT=..."; exit 1; fi
JWT="$(head -c 32 /dev/urandom | base64)"
start() {
  ( cd "$APP/server" && NODE_ENV=production PORT=$PORT WEB_DIST="$APP/web/dist" MIGRATIONS_DIR="$APP/database/migrations" \
    DATABASE_URL="$DB_URL" JWT_SECRET="$JWT" DATA_ENCRYPTION_KEY="segredo-de-teste-com-mais-de-32-caracteres" \
    ADMIN_EMAIL="dono@exemplo.com.br" ADMIN_PASSWORD="senha-forte-123" ADMIN_NAME="Dono do Servidor" WEATHER_PROVIDER=off \
    exec bun src/index.ts >>"$LOG" 2>&1 ) &
  echo $! >"$APP/pid"
  for _ in $(seq 1 60); do curl -sf "$B/api/health" >/dev/null && return 0; sleep 0.5; done
  echo "servidor não subiu"; cat "$LOG"; exit 1
}
stop() { kill "$(cat "$APP/pid")" 2>/dev/null || true; sleep 1; }
trap '[ "${OK:-}" = 1 ] || { echo "--- log do servidor ---"; tail -30 "$LOG"; }; stop; psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null 2>&1 || true; rm -rf "$APP"' EXIT
j() { bun -e "const d=JSON.parse(await Bun.stdin.text()); console.log(($1))"; }

echo "[2/6] primeira inicialização (banco vazio, modo produção, porta $PORT)"
start
curl -sf "$B/api/health" | j 'd.ok && d.schema'
HOME_HTML=$(curl -sf "$B/"); grep -q '<div id="root"' <<<"$HOME_HTML"; echo "página inicial servida ($(wc -c <<<"$HOME_HTML") bytes)"
GZ=$(curl -s -o /dev/null -H 'accept-encoding: gzip' -w '%{size_download}' "$B/app.js"); RAW=$(curl -s -o /dev/null -w '%{size_download}' "$B/app.js")
echo "app.js: $RAW bytes sem compressão, $GZ bytes com gzip"; [ "$GZ" -lt "$RAW" ]
[ "$(curl -s --compressed "$B/app.js" | wc -c)" = "$RAW" ] && echo "gzip descomprime igual ao original"
INFO=$(curl -sf "$B/api/public-info"); echo "public-info: $INFO"
echo "$INFO" | j 'd.cadastro_aberto && !d.contas_demo && d.caminhao_inicial' | grep -q true

echo "[3/6] administrador criado a partir de ADMIN_EMAIL/ADMIN_PASSWORD"
ADM=$(curl -sf "$B/api/auth/login" -H 'content-type: application/json' -d '{"email":"dono@exemplo.com.br","password":"senha-forte-123"}' | j 'd.token')
curl -sf "$B/api/me" -H "authorization: Bearer $ADM" | j '`${d.name} — admin=${d.is_admin} — ${d.organizations.map(o=>o.name).join(", ")}`'

echo "[4/6] mundo base e fretes iniciais"
psql "$DB_URL" -tAc "SELECT count(*) || ' agentes automatizados' FROM onoobi.organizations WHERE is_npc"
psql "$DB_URL" -tAc "SELECT count(*) || ' usuários de demonstração (deve ser 0)' FROM onoobi.users WHERE is_demo"
T=$(psql "$DB_URL" -tAc "SELECT round(sum(o.total_qty * p.density_kg_per_unit) / 1000) FROM onoobi.freight_orders o JOIN onoobi.products p ON p.id = o.product_id")
echo "$T t nos fretes iniciais (cada frete = 3 a 10 carretas de ~37 t)"; [ "$T" -le 1480 ]

echo "[5/6] motorista novo: cadastro, caminhão cedido, reserva de frete e fila do pátio"
REG=$(curl -sf "$B/api/auth/register" -H 'content-type: application/json' -d '{"name":"Teste Motorista","email":"teste@exemplo.com.br","password":"12345678"}')
TOK=$(echo "$REG" | j 'd.token')
echo "$REG" | j '`saldo ${d.user.balance_cents/100} ONC, caminhões: ${d.user.vehicles.map(v=>v.plate+" "+v.model).join(", ")}`'
FR=$(curl -sf "$B/api/freights" -H "authorization: Bearer $TOK")
echo "$FR" | j '`${d.length} fretes abertos: ` + d.map(f=>`${f.product_name} ${f.origin_city}→${f.dest_city ?? f.destination_city}`).join(" | ")'
LID=""
for FID in $(echo "$FR" | j 'd.map(f=>f.id).join(" ")'); do   # o caminhão cedido é graneleiro: tenta até achar carga compatível
  LOAD=$(curl -s "$B/api/freights/$FID/reserve" -H "authorization: Bearer $TOK" -H 'content-type: application/json' -d '{}')
  LID=$(echo "$LOAD" | j 'd.id ?? ""')
  if [ -n "$LID" ]; then echo "reserva: $(echo "$LOAD" | j '`${d.code} — ${d.quantity/1000} t de ${d.product}`')"; break; fi
  echo "  (não compatível: $(echo "$LOAD" | j 'd.erro?.mensagem'))"
done
[ -n "$LID" ]
curl -sf "$B/api/loads/$LID/yard/enter" -H "authorization: Bearer $TOK" -H 'content-type: application/json' -d '{}' | j '`pátio: carga ${d.load.code} ${d.load.status}`'
curl -s "$B/api/vehicles/$(echo "$REG" | j 'd.user.vehicles[0].id')/sell" -H "authorization: Bearer $TOK" -H 'content-type: application/json' -d '{}' | j 'd.erro?.mensagem ?? "vendeu?!"'

echo "[6/6] reinício (como o Render faz ao acordar): nada pode duplicar"
N1=$(psql "$DB_URL" -tAc "SELECT count(*) FROM onoobi.organizations WHERE is_npc")
stop; start
N2=$(psql "$DB_URL" -tAc "SELECT count(*) FROM onoobi.organizations WHERE is_npc")
A2=$(psql "$DB_URL" -tAc "SELECT count(*) FROM onoobi.users WHERE is_admin")
echo "agentes antes/depois: $N1/$N2 — administradores: $A2"
[ "$N1" = "$N2" ] && [ "$A2" = "1" ]
grep -E "^\[(início|migrate|worker)" "$LOG" | sort | uniq -c
OK=1; echo "SMOKE RENDER OK"
