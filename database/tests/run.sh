#!/usr/bin/env bash
# Cria um banco temporário, aplica todas as migrations e executa os testes SQL.
# Uso: DATABASE_ADMIN_URL=postgres://postgres@localhost:5432/postgres ./database/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ADMIN_URL="${DATABASE_ADMIN_URL:-postgres://postgres@localhost:5432/postgres}"
DB="onoobi_sqltest_$$"
TEST_URL="${ADMIN_URL%/*}/${DB}"

psql "$ADMIN_URL" -q -c "CREATE DATABASE ${DB}"
trap 'psql "$ADMIN_URL" -q -c "DROP DATABASE IF EXISTS ${DB}" >/dev/null' EXIT

for f in migrations/*.sql; do
  psql "$TEST_URL" -q -v ON_ERROR_STOP=1 -1 -f "$f" >/dev/null
done
echo "Migrations aplicadas: $(ls migrations/*.sql | wc -l)"

for t in tests/*.sql; do
  psql "$TEST_URL" -q -v ON_ERROR_STOP=1 -f "$t" 2>&1 | grep -E "NOTICE|ERROR|ASSERT" || true
  psql "$TEST_URL" -q -v ON_ERROR_STOP=1 -f "$t" >/dev/null 2>&1 || { echo "FALHOU: $t"; exit 1; }
done
echo "Testes SQL concluídos com sucesso."
