#!/usr/bin/env bash
# Drive a load run: Postgres stats, the API with pprof, k6, then the drift monitor.
# Usage: ./loadtest/run.sh {prepare|seed|api|browse|storm|profile|drift|stop}
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BACKEND="$ROOT/backend"
OUT="${OUTDIR:-$ROOT/loadtest/results}"
COMPOSE=(docker compose -f "$ROOT/docker-compose.yml")

mkdir -p "$OUT"

if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT/.env"
  set +a
fi

psql_exec() {
  "${COMPOSE[@]}" exec -T db psql -U twofold -d twofold -v ON_ERROR_STOP=1 "$@"
}

cmd="${1:-}"
case "$cmd" in
  prepare)
    "${COMPOSE[@]}" up -d db
    echo "waiting for postgres..."
    until "${COMPOSE[@]}" exec -T db pg_isready -U twofold -d twofold >/dev/null 2>&1; do
      sleep 1
    done
    psql_exec < "$ROOT/loadtest/sql/reset.sql"
    (cd "$BACKEND" && DATABASE_URL="${DATABASE_URL}" go run ./cmd/migrate -command=up -dir=migrations)
    echo "postgres ready, pg_stat_statements reset, migrations applied"
    ;;
  seed)
    (cd "$BACKEND" && go run ./cmd/seedload -n "${N:-1000}" -out ../loadtest/fixtures/wallets.json)
    ;;
  api)
    if curl -sf "http://127.0.0.1:8080/health" >/dev/null 2>&1; then
      echo "something is already listening on :8080 — stop it before this script starts the API"
      exit 1
    fi
    (cd "$BACKEND" && go build -o bin/api ./cmd/api)
    PPROF_ADDR="${PPROF_ADDR:-:6060}" GIN_MODE=release \
      "$BACKEND/bin/api" >"$OUT/api.log" 2>&1 &
    echo $! >"$OUT/api.pid"
    for _ in $(seq 1 40); do
      if curl -sf "http://127.0.0.1:8080/ready" >/dev/null 2>&1; then
        echo "API ready (pid $(cat "$OUT/api.pid"), pprof ${PPROF_ADDR:-:6060})"
        exit 0
      fi
      sleep 0.5
    done
    echo "API did not become ready — see $OUT/api.log"
    exit 1
    ;;
  browse|storm)
    script="browse.js"
    if [[ "$cmd" == "storm" ]]; then
      script="storm.js"
    fi
    mkdir -p "$OUT"
    psql_exec < "$ROOT/loadtest/sql/reset.sql" || true
    set +e
    k6 run --summary-export "$OUT/${cmd}-summary.json" "$ROOT/loadtest/k6/$script" | tee "$OUT/${cmd}.txt"
    code=${PIPESTATUS[0]}
    set -e
    psql_exec -f - < "$ROOT/loadtest/sql/top.sql" | tee "$OUT/${cmd}-sql.txt" || true
    exit "$code"
    ;;
  profile)
    seconds="${2:-15}"
    curl -fsS "http://127.0.0.1:6060/debug/pprof/profile?seconds=${seconds}" -o "$OUT/cpu.pb.gz"
    go tool pprof -top -cum "$BACKEND/bin/api" "$OUT/cpu.pb.gz" | tee "$OUT/pprof.txt"
    ;;
  drift)
    (cd "$BACKEND" && go run ./cmd/seedload -drift | tee "$OUT/drift.txt")
    ;;
  stop)
    if [[ -f "$OUT/api.pid" ]]; then
      kill "$(cat "$OUT/api.pid")" 2>/dev/null || true
      rm -f "$OUT/api.pid"
      echo "stopped API"
    fi
    ;;
  *)
    echo "usage: ./loadtest/run.sh {prepare|seed|api|browse|storm|profile|drift|stop}"
    exit 1
    ;;
esac
