<p align="center">
  <img src="docs/brand/hero.svg" alt="Twofold home screen: available balance 500.00 ETB, actions for send, request, top up, and cash out, and a recent send to Hana. Tagline: every birr, recorded twice." width="880">
</p>

# Twofold

**Every birr, recorded twice.**

A ledger-grade wallet for Ethiopia. You send, request, top up, and cash out. Underneath, every movement is a journal: a debit and a credit that sum to the same total. Balances are rebuilt from those lines. A retry returns the original transfer. Someone else's receipt answers as if it were not there.

> Sandbox only. No real money. Telebirr and Chapa are simulated. This is a portfolio project by Hosama Adem, not an NBE-licensed payment service.

The illustration above is the customer home, drawn to match the product: highland balance card, ETB to two decimals, the fee and the send in the same type. It is not a photograph of a hosted deploy.

| | |
|---|---|
| **Try it** | [Two ways in](#try-it). Images: `make demo-up`. Cast, including `@hana`: the dev database. |
| **Why the books hold** | [Property, concurrency, drift, BOLA](#how-we-know-it-is-correct) |
| **The engineering story** | [Case study](docs/case-study.md) · [ADR index](docs/adr/README.md) |
| **Show it** | [3-minute demo script](docs/launch/demo.md) · [LinkedIn draft](docs/launch/linkedin.md) |

There is no public URL in this repository. The images from `make demo-up` are what a host would run. Steps, secrets, and the difference between `APP_ENV=demo` and production: [docs/deploy.md](docs/deploy.md).

---

## What a friend should be able to say

Twofold is a pretend Ethiopian wallet that refuses to lose track of money. Sending birr writes two ledger lines. Doing it twice does not move the money twice. The tests check the books, the races, the cache, and the question "is this receipt yours?".

That is the product. The rest of this file is how to run it and where the proof lives.

## Try it

Two entry points. They are not the same database.

### Images, with the published code

```bash
make demo-up
```

Open http://localhost:3000. The customer image is built with the demo banner. The API is `APP_ENV=demo`.

1. Create an account. The verification code is `424242`.
2. Set a PIN. That credits **500.00 ETB** through a top-up journal.

The compose database is not published on the host, and the image has no seed binary. `@hana` is not in that database. API `:8080`, customer app `:3000`, staff console `:3001`, simulator `:8091`.

### Dev database, with the cast

This is the path that can send to `@hana`. In `.env`, set `APP_ENV=demo`. For the web app, set `NEXT_PUBLIC_DEMO_MODE=true` so the banner is on. `424242` is accepted only when the API is in demo mode.

```bash
cp .env.example .env
./dev.sh up              # Postgres on host port 5434
./dev.sh migrate-up
APP_ENV=demo ./dev.sh seed-demo
./dev.sh run             # API on :8080
pnpm install && pnpm dev:web
```

Send **25.00 ETB** to `@hana`. Peer transfers under 100 ETB have a zero fee. The preview shows `0.00` before you confirm, and that is the number the server charges.

`seed-demo` writes `@hana`, `@abel`, `@meron`, Tomoca Coffee, and Shola Market. A second run posts nothing: each movement has a stable idempotency key. It refuses `APP_ENV=production`. Seeded sign-in for that history is in [docs/deploy.md](docs/deploy.md).

## Architecture

Customer and staff apps talk only to the API. The API writes the journal, the idempotency claim, and the outbox row in one Postgres transaction. A separate worker delivers the outbox to River. The provider simulator settles top-ups and cash-outs and calls back with a signed webhook. Drift reads postings and compares them to cached balances. It reports. It does not rewrite the cache.

```mermaid
flowchart LR
  subgraph clients
    Web["Customer app"]
    Admin["Staff console"]
  end
  API["Go API"]
  PG[("Postgres")]
  Worker["Worker"]
  Sim["Provider simulator"]

  Web --> API
  Admin --> API
  API -->|"journal, idempotency, outbox"| PG
  Worker -->|"SKIP LOCKED, then River"| PG
  Sim -->|"signed webhook"| API
  API -->|"collect or pay"| Sim
  Worker -->|"drift is a report"| PG
```

| Piece | Choice |
|---|---|
| API | Go, Gin, pgx, sqlc, goose, Postgres 16 |
| Jobs | Transactional outbox, River, `cmd/worker` |
| Apps | Next.js, TypeScript, one design-token source |
| Staff | Separate users, separate JWT, TOTP, maker-checker |
| Ops | OpenTelemetry, Prometheus, Grafana, k6 |

Decisions, in plain language: [docs/adr/README.md](docs/adr/README.md).

## How we know it is correct

Anecdotes lie. These four checks fail the build, or they refuse to print a comforting number.

| Check | What has to be true | Where |
|---|---|---|
| **Property** | Accepted journals balance. Invalid shapes never leave `NewJournal`. Reversing a post restores every balance. The cache matches a recompute. A wallet that must not go negative never does, and a rejected overdraft changes nothing. | `backend/internal/ledger/`, ×1000 via [rapid](https://pkg.go.dev/pgregory.net/rapid). A failure shrinks to the smallest journal. |
| **Concurrency** | 500 transfers each way, ten debits against one balance, 50 calls on one idempotency key. Twenty passes, `-race`. No deadlock (`40P01`). The balance does not go negative. Fifty callers insert one `transactions` row. | `make test-concurrency` |
| **Drift** | Cached balances are recomputed from postings. A mismatch opens an integrity report and bumps a gauge. The job does not "fix" the row. After the k6 storm, all 1,000 seeded wallets matched, and debits equalled credits. The gauge still read 9, from rows this storm did not create. That miss stays in the write-up. | [docs/perf.md](docs/perf.md), [drift runbook](docs/runbooks/drift-detected.md) |
| **BOLA** | Bob, using Alice's id, gets the same **404** as a missing object. A 403 would admit the row exists. New `{id}` routes without a case fail CI. | `backend/internal/security/bola_integration_test.go` |

```bash
cd backend && go test ./internal/ledger/ -run 'TestProperty(Valid|Invalid|Flip|BalanceDelta|ApplyLines|LedgerInvariants)' -rapid.checks=1000
make test-concurrency
```

The transfer latency target was missed, on purpose as a published result. On 8 CPUs the storm completed **13.0 transfers/s** with p95 **3,052 ms**. A CPU profile of the path was **94% argon2id**. The PIN hash stayed at 64 MiB and time 3. Weakening it would make the chart look like the spec and make a stolen PIN cheaper. `GET /v1/wallets` with no PIN was 582 rps, p95 75 ms. The story, the pool deadlock that came before the hash, and what I would do next: [docs/case-study.md](docs/case-study.md).

## What it does

- Phone OTP, sessions, and a PIN that gates money movement. Login stays available while the PIN is locked.
- Wallets born in the same transaction as phone verification. Available balance is the ledger cache minus holds.
- Peer send with a fee preview. The previewed fee is what confirm is allowed to charge.
- Top-up and cash-out through the simulator, with a status and a next step. A declined cash-out reverses the hold.
- Money requests, and merchant QR payments signed by the shop.
- Staff console: TOTP, KYC review, freeze, a journal page that adds debits and credits itself, maker-checker adjustments.
- Risk rules that allow, flag, hold, or block. A block still leaves a decision on disk. A hold does not move the books.

## Run it without the full demo stack

```bash
cp .env.example .env
./dev.sh up           # Postgres, host port 5434
./dev.sh migrate-up
./dev.sh run          # API on :8080
curl -s localhost:8080/health
curl -s localhost:8080/ready
```

`make` mirrors the same targets when GNU make is installed. `migrate-down`, `migrate-new`, `generate` (sqlc), `test`, `seed`.

Customer web:

```bash
pnpm install
pnpm dev:web          # http://localhost:3000
pnpm test:web
```

`make seed` is dev-only. It opens `+251911000042` and, when the ledger balance is zero, credits 500.00 ETB with a real top-up journal. It refuses `APP_ENV=production`.

Images are distroless. Migrations are a separate `/migrate` binary, run once before the new API takes traffic, under a Postgres advisory lock. Secrets stay on the host.

```bash
make images           # api, worker, simulator
make images-web
make demo-up
```

Observability: `./dev.sh observe-up`, then the API and the worker export `/metrics`. Grafana is http://localhost:3001 when that compose file is up (the demo compose uses host port 3001 for the admin app instead). Traces go to Tempo. Runbooks: [drift](docs/runbooks/drift-detected.md), [outbox lag](docs/runbooks/outbox-lag.md), [provider down](docs/runbooks/provider-down.md).

## Guarantees in the request path

**Idempotency.** Money routes require `Idempotency-Key` (UUID v4), scoped per user, kept 24 hours. The hash is `sha256(method + path + canonical JSON)`. Same key and same body replays, with `Idempotent-Replayed: true`. A different body is `422 idempotency_key_reused`. In flight is `409 request_in_progress`. A 5xx is not stored, so a retry can claim the key again. [ADR 0002](docs/adr/0002-idempotency.md).

**Lock order.** `POST /v1/transfers` locks both wallets in sorted id order before it reads the available balance. A→B and B→A take that same order. `fee_revenue` and `provider_clearing:*` stay unlocked, so a fee line cannot pull the platform into a queue of one. [ADR 0003](docs/adr/0003-lock-ordering.md).

**Auth.** Register, verify, resend, and login are rate-limited per IP and per phone. Sessions can be listed and revoked. `audit_logs` rejects UPDATE, DELETE, and TRUNCATE. The recorder rejects password, OTP, refresh token, and PIN fields before insert.

**Wallets.** `freeze_mode` is `none`, `debit`, or `full`. The check runs inside the money transaction. Reading a balance does not apply it. Lookup by phone or `@handle` returns a display name and a masked phone.

## Docs

| Doc | What it is |
|---|---|
| [docs/case-study.md](docs/case-study.md) | Problem, decisions, trade-offs, numbers, what is next |
| [docs/adr/README.md](docs/adr/README.md) | The four ADRs, in my own words |
| [docs/launch/demo.md](docs/launch/demo.md) | Shot list for the three-minute video |
| [docs/launch/linkedin.md](docs/launch/linkedin.md) | Post draft, with the figures named |
| [docs/PRD.md](docs/PRD.md) | Product, ledger, concurrency, API, NFRs |
| [docs/perf.md](docs/perf.md) | k6, the pool deadlock, the hash, the drift gauge |
| [docs/security/threat-model.md](docs/security/threat-model.md) | STRIDE per component |
| [docs/security/asvs-l1.md](docs/security/asvs-l1.md) | OWASP ASVS 4.0.3 Level 1, with evidence |
| [docs/security/findings.md](docs/security/findings.md) | Open findings |
| [docs/implementation-plan.md](docs/implementation-plan.md) | 49 days, 7 milestones |
| [docs/design-system.md](docs/design-system.md) | Colour, type, money formatting |
| [docs/deploy.md](docs/deploy.md) | Images, secrets, demo seed |
| [docs/journal.md](docs/journal.md) | What each day taught |

## Principles

1. **Correct before fast.** A slow transfer is a bug. A wrong balance is an incident.
2. **The ledger is the truth.** Every balance can be rebuilt from postings.
3. **Nothing is edited; everything is appended.** Mistakes are fixed with reversals.
4. **Every retry is safe.** Any request that moves money can be sent twice.
5. **Show the exact number.** Fees previewed before confirm, enforced at confirm.
6. **Explain every state.** Pending always has a reason and a next step.

## License / credit

Engineering portfolio project by **Hosama Adem**. Prior RealLedger notes: [docs/archive/realledger/](docs/archive/realledger/).
