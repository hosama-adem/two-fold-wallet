.PHONY: up down logs run worker build test test-concurrency vet lint tidy health ready migrate-up migrate-down migrate-new generate seed seed-demo seed-load load-browse load-storm load-drift admin observe-up observe-down images images-web demo-up demo-down

ROOT := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
BACKEND := $(ROOT)/backend
DATABASE_URL ?= postgres://twofold:twofold@127.0.0.1:5434/twofold?sslmode=disable

ifneq (,$(wildcard $(ROOT)/.env))
include $(ROOT)/.env
export
endif

up: ## Start Postgres (twofold-db)
	docker compose up -d db
	@echo "waiting for postgres..."
	@until docker compose exec -T db pg_isready -U twofold -d twofold >/dev/null 2>&1; do sleep 1; done
	@echo "twofold-db is ready"

down: ## Stop containers (keeps twofold-pgdata volume)
	docker compose down

logs: ## Tail database logs
	docker compose logs -f db

tidy: ## Refresh Go module sums
	cd $(BACKEND) && go mod tidy

build: ## Compile the API
	cd $(BACKEND) && go build -o bin/api ./cmd/api

images: ## Distroless api, worker, and simulator images
	docker build -f $(BACKEND)/Dockerfile --target api -t twofold-api:local $(BACKEND)
	docker build -f $(BACKEND)/Dockerfile --target worker -t twofold-worker:local $(BACKEND)
	docker build -f $(BACKEND)/Dockerfile --target simulator -t twofold-simulator:local $(BACKEND)

images-web: ## Distroless Next.js images for the customer app and the console
	docker build -f apps/web/Dockerfile -t twofold-web:local .
	docker build -f apps/admin/Dockerfile -t twofold-admin:local .

demo-up: ## Run the distroless images with a local demo database
	docker compose -f docker-compose.demo.yml up -d --build

demo-down: ## Stop the local demo stack (keeps twofold-demo-pgdata)
	docker compose -f docker-compose.demo.yml down

worker: ## Run River workers (outbox, expiry, top-up poll, drift, settlement)
	@test -f $(ROOT)/.env || (echo "missing .env — copy .env.example to .env" && exit 1)
	cd $(BACKEND) && go run ./cmd/worker

test: ## Run unit + integration tests
	cd $(BACKEND) && go test -p 1 ./...

test-concurrency: ## 1,000 parallel transfers, 20×, with the race detector
	cd $(BACKEND) && go test -race -count=20 -timeout 40m -p 1 ./internal/transfer/ -run '^TestConcurrency'

vet: ## Static checks
	cd $(BACKEND) && go vet ./...

lint: vet ## Lint gate (vet today; golangci-lint later)
	@echo "lint ok"

run: ## Run the API (requires make up + .env)
	@test -f $(ROOT)/.env || (echo "missing .env — copy .env.example to .env" && exit 1)
	cd $(BACKEND) && go run ./cmd/api

health: ## Probe liveness
	curl -sf http://localhost:8080/health | tee /dev/stderr

ready: ## Probe readiness (DB)
	curl -sf http://localhost:8080/ready | tee /dev/stderr

migrate-up: ## Apply goose migrations
	cd $(BACKEND) && DATABASE_URL="$(DATABASE_URL)" go run ./cmd/migrate -command=up -dir=migrations

migrate-down: ## Roll back one goose migration
	cd $(BACKEND) && DATABASE_URL="$(DATABASE_URL)" go run ./cmd/migrate -command=down -dir=migrations

migrate-new: ## Create a new goose migration: make migrate-new name=add_foo
	@test -n "$(name)" || (echo "usage: make migrate-new name=add_foo" && exit 1)
	cd $(BACKEND) && go run ./cmd/migrate -command=new -dir=migrations -name=$(name)

generate: ## Regenerate sqlc code (requires sqlc CLI on PATH)
	cd $(BACKEND) && sqlc generate

seed: ## Dev-only: open the sample ETB wallet and fund it with a journal
	@test "$${APP_ENV}" != "production" || (echo "refusing to seed production" && exit 1)
	cd $(BACKEND) && go run ./cmd/seed

seed-demo: ## Demo cast: people, two shops, and a month of history
	@test "$${APP_ENV}" != "production" || (echo "refusing to seed production" && exit 1)
	cd $(BACKEND) && go run ./cmd/seeddemo

seed-load: ## Dev-only: 1,000 funded wallets and a k6 fixture
	@test "$${APP_ENV}" != "production" || (echo "refusing to seed production" && exit 1)
	cd $(BACKEND) && go run ./cmd/seedload -n 1000 -out ../loadtest/fixtures/wallets.json

load-browse: ## k6 browse mix at 200 rps (API must be up, fixture present)
	k6 run $(ROOT)/loadtest/k6/browse.js

load-storm: ## k6 transfer storm at 500 rps (API must be up, fixture present)
	k6 run $(ROOT)/loadtest/k6/storm.js

load-drift: ## Drift monitor after a run; exits 1 when any account disagrees
	cd $(BACKEND) && go run ./cmd/seedload -drift

observe-up: ## Prometheus, Grafana (http://localhost:3001), and Tempo
	docker compose -f docker-compose.observability.yml up -d
	@echo "Grafana    http://localhost:3001  (anonymous admin, or admin / twofold)"
	@echo "Prometheus http://localhost:9090"
	@echo "Traces     set OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 and restart the API and worker"

observe-down: ## Stop the observability stack (keeps its volumes)
	docker compose -f docker-compose.observability.yml down

admin: ## Create the first console admin: make admin EMAIL=ops@twofold.et NAME="Ops Lead"
	@test -n "$(EMAIL)" && test -n "$(NAME)" || (echo "usage: make admin EMAIL=... NAME=..." && exit 1)
	cd $(BACKEND) && go run ./cmd/admin create-first-admin -email "$(EMAIL)" -name "$(NAME)"
