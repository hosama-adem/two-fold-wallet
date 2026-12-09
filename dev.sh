#!/usr/bin/env bash
# Lightweight stand-in when GNU make is unavailable (common on Windows Git Bash).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$ROOT/backend"

export GOPATH="${GOPATH:-$HOME/go}"
export GOMODCACHE="${GOMODCACHE:-$GOPATH/pkg/mod}"
export GOCACHE="${GOCACHE:-$GOPATH/cache}"

if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT/.env"
  set +a
fi

DATABASE_URL="${DATABASE_URL:-postgres://twofold:twofold@127.0.0.1:5434/twofold?sslmode=disable}"

cmd="${1:-}"
case "$cmd" in
  up)
    docker compose -f "$ROOT/docker-compose.yml" up -d db simulator
    echo "waiting for postgres..."
    until docker compose -f "$ROOT/docker-compose.yml" exec -T db pg_isready -U twofold -d twofold >/dev/null 2>&1; do sleep 1; done
    echo "twofold-db is ready"
    echo "simulator on :8091"
    ;;
  down)
    docker compose -f "$ROOT/docker-compose.yml" down
    ;;
  run)
    [[ -f "$ROOT/.env" ]] || { echo "missing .env — copy .env.example to .env"; exit 1; }
    cd "$BACKEND" && go run ./cmd/api
    ;;
  worker)
    [[ -f "$ROOT/.env" ]] || { echo "missing .env — copy .env.example to .env"; exit 1; }
    cd "$BACKEND" && go run ./cmd/worker
    ;;
  simulator)
    [[ -f "$ROOT/.env" ]] || { echo "missing .env — copy .env.example to .env"; exit 1; }
    cd "$BACKEND" && go run ./cmd/simulator
    ;;
  build)
    cd "$BACKEND" && go build -o bin/api ./cmd/api && go build -o bin/simulator ./cmd/simulator
    ;;
  test)
    # -p 1: packages may share one Postgres; avoid migrate/user races
    cd "$BACKEND" && go test -p 1 ./...
    ;;
  test-concurrency)
    # 500 A→B + 500 B→A, a 10-way drain, and a 50-way idempotency race.
    # Twenty passes with the race detector. Needs a C compiler for -race.
    cd "$BACKEND" && go test -race -count=20 -timeout 40m -p 1 ./internal/transfer/ -run '^TestConcurrency'
    ;;
  vet|lint)
    cd "$BACKEND" && go vet ./...
    echo "lint ok"
    ;;
  health)
    curl -sf http://localhost:8080/health
    echo
    ;;
  ready)
    curl -sf http://localhost:8080/ready
    echo
    ;;
  migrate-up)
    cd "$BACKEND" && DATABASE_URL="$DATABASE_URL" go run ./cmd/migrate -command=up -dir=migrations
    ;;
  migrate-down)
    cd "$BACKEND" && DATABASE_URL="$DATABASE_URL" go run ./cmd/migrate -command=down -dir=migrations
    ;;
  migrate-new)
    name="${2:-}"
    [[ -n "$name" ]] || { echo "usage: ./dev.sh migrate-new add_foo"; exit 1; }
    cd "$BACKEND" && go run ./cmd/migrate -command=new -dir=migrations -name="$name"
    ;;
  generate)
    cd "$BACKEND" && sqlc generate
    ;;
  observe-up)
    docker compose -f "$ROOT/docker-compose.observability.yml" up -d
    echo "Grafana    http://localhost:3001  (anonymous admin, or admin / twofold)"
    echo "Prometheus http://localhost:9090"
    echo "Traces     set OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 and restart the API and worker"
    ;;
  observe-down)
    docker compose -f "$ROOT/docker-compose.observability.yml" down
    ;;
  seed)
    if [[ "${APP_ENV:-}" == "production" ]]; then
      echo "refusing to seed production"
      exit 1
    fi
    cd "$BACKEND" && go run ./cmd/seed
    ;;
  seed-demo)
    if [[ "${APP_ENV:-}" == "production" ]]; then
      echo "refusing to seed production"
      exit 1
    fi
    cd "$BACKEND" && go run ./cmd/seeddemo
    ;;
  seed-load)
    if [[ "${APP_ENV:-}" == "production" ]]; then
      echo "refusing to seed production"
      exit 1
    fi
    cd "$BACKEND" && go run ./cmd/seedload -n 1000 -out ../loadtest/fixtures/wallets.json
    ;;
  load-drift)
    cd "$BACKEND" && go run ./cmd/seedload -drift
    ;;
  *)
    echo "usage: ./dev.sh {up|down|run|worker|build|test|test-concurrency|vet|lint|health|ready|migrate-up|migrate-down|migrate-new|generate|seed|seed-demo|seed-load|load-drift|observe-up|observe-down}"
    exit 1
    ;;
esac
