#!/usr/bin/env bash
# Teste ponta a ponta da telemetria SEM o jogo (Linux/macOS):
#   jogo falso (C++) → plugin real (C++) → ONOOBI CONNECT → servidor → entrega paga
# Requisitos: Postgres local, Bun, g++, e os cabeçalhos do SCS SDK em $SCS_SDK_INCLUDE.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="${SCS_SDK_INCLUDE:?defina SCS_SDK_INCLUDE com a pasta include do SCS SDK}"
ADMIN_URL="${DATABASE_ADMIN_URL:-postgres://postgres@localhost:5432/postgres}"
DB=onoobi_e2e
PORT=18080; UDP=47801; WORK=$(mktemp -d)
export DATABASE_URL="${ADMIN_URL%/*}/$DB" WORKER=off WEATHER_PROVIDER=off PORT ONOOBI_CONNECT_CONFIG="$WORK/connect.json"
cleanup() { kill ${SRV:-0} ${CON:-0} 2>/dev/null || true; }
trap cleanup EXIT

psql "$ADMIN_URL" -q -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"
(cd "$ROOT/server" && bun src/seed-demo.ts >/dev/null)
# Teste: aceita qualquer trabalho do jogo e dispensa a duração mínima (a viagem falsa dura segundos)
psql "$DATABASE_URL" -q -c "UPDATE onoobi.settings SET value = value || '{\"modo_correspondencia\":\"livre\",\"duracao_minima_viagem_s\":0}'::jsonb WHERE key='telemetria'"
# Pátio rápido no teste (no jogo real: 2 a 3 minutos por caminhão)
psql "$DATABASE_URL" -q -c "UPDATE onoobi.settings SET value = value || '{\"tempo_min_s\":3,\"tempo_max_s\":4}'::jsonb WHERE key='patio'"
g++ -std=c++17 -O2 -shared -fPIC -I"$SDK" "$ROOT/telemetry-plugin/src/onoobi_telemetry.cpp" -o "$WORK/libonoobi_telemetry.so"
g++ -std=c++17 -O1 -I"$SDK" "$ROOT/telemetry-plugin/test/fake_game.cpp" -ldl -o "$WORK/fake_game"

(cd "$ROOT/server" && exec bun src/index.ts > "$WORK/server.log" 2>&1) & SRV=$!
for i in $(seq 1 50); do curl -sf "http://localhost:$PORT/api/health" >/dev/null && break; sleep 0.2; done

api() { curl -sf -H "content-type: application/json" ${TOKEN:+-H "authorization: Bearer $TOKEN"} "$@"; }
TOKEN=$(api -d '{"email":"motorista2@onoobi.demo","password":"onoobi123"}' "http://localhost:$PORT/api/auth/login" | bun -e 'console.log(JSON.parse(await Bun.stdin.text()).token)')
# Maria sai da fila do seed e reserva o frete de milho
LOAD=$(api "http://localhost:$PORT/api/loads/mine" | bun -e 'const l=JSON.parse(await Bun.stdin.text()).find(x=>!["entregue","cancelado"].includes(x.status));console.log(l?l.id:"")')
[ -n "$LOAD" ] && api -X POST -d '{"motivo":"teste e2e"}' "http://localhost:$PORT/api/loads/$LOAD/cancel" >/dev/null
ORDER=$(api "http://localhost:$PORT/api/freights" | bun -e 'console.log(JSON.parse(await Bun.stdin.text()).find(f=>f.product_code==="milho").id)')
api -d '{}' "http://localhost:$PORT/api/freights/$ORDER/reserve" >/dev/null

(cd "$ROOT/connect" && exec bun src/index.ts --server "http://localhost:$PORT" --porta $UDP --nome "PC de teste" > "$WORK/connect.log" 2>&1) & CON=$!
for i in $(seq 1 50); do CODE=$(grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}" "$WORK/connect.log" || true); [ -n "$CODE" ] && break; sleep 0.2; done
echo "Código exibido pelo CONNECT: $CODE"
api -d "{\"code\":\"$CODE\"}" "http://localhost:$PORT/api/telemetry/pair" >/dev/null
for i in $(seq 1 30); do grep -q "Aguardando o plugin" "$WORK/connect.log" && break; sleep 0.5; done

# Pátio: quando o caminhão termina de carregar, Maria assina a nota e sai (como faria no app)
( for i in $(seq 1 60); do
    ST=$(api "http://localhost:$PORT/api/loads/mine" | bun -e 'const l=JSON.parse(await Bun.stdin.text()).find(x=>!["entregue","cancelado"].includes(x.status));console.log(l?`${l.id} ${l.status}`:"")')
    if [[ "$ST" == *carregado* ]]; then L=${ST%% *}; api -X POST -d '{}' "http://localhost:$PORT/api/loads/$L/sign" >/dev/null; api -X POST -d '{}' "http://localhost:$PORT/api/loads/$L/depart" >/dev/null; echo "Pátio: carregado, nota assinada, saída liberada"; break; fi
    sleep 0.5; done ) & POLL=$!
ONOOBI_UDP_PORT=$UDP "$WORK/fake_game" "$WORK/libonoobi_telemetry.so" 1
wait $POLL || true
for i in $(seq 1 40); do api "http://localhost:$PORT/api/loads/mine" | grep -q '"status":"entregue"' && api "http://localhost:$PORT/api/loads/mine" | bun -e 'process.exit(JSON.parse(await Bun.stdin.text())[0].status==="entregue"?0:1)' && break; sleep 0.5; done
DOCS=$(api "http://localhost:$PORT/api/documents" | bun -e 'const d=JSON.parse(await Bun.stdin.text());console.log([...new Set(d.map(x=>x.kind))].join(","))')
echo "Documentos da Maria: $DOCS"
RESULT=$(api "http://localhost:$PORT/api/loads/mine" | bun -e 'const l=JSON.parse(await Bun.stdin.text())[0];console.log(`${l.code} ${l.status} verificacao=${l.verification_status} avaria=${l.damage_pct}% liquido=${l.net_payment_cents/100} ONC`)')
echo "Resultado: $RESULT"
echo "--- log do CONNECT ---"; cat "$WORK/connect.log"
[[ "$RESULT" == *entregue* ]] && echo "E2E OK" || { echo "E2E FALHOU"; tail -30 "$WORK/server.log"; exit 1; }
