# Threat model

**Day 47.** STRIDE on the system that actually ships, not a generic bank diagram.

Sandbox only. Simulated money. The model still treats a balance as something an attacker would want, because the controls are the portfolio.

Method: [STRIDE](https://owasp.org/www-community/Threat_Modeling) per component, across the trust boundaries below. Severity is what is left after the control, not the threat in the abstract.

Accepted residuals are written down in [`findings.md`](findings.md). Nothing **high** or **critical** is open without a reason there.

## What we are protecting

| Asset | Where it lives | If it leaks or changes |
|---|---|---|
| Ledger postings | Postgres `journals` / `postings` | Money appears or disappears. The product claim dies. |
| Balances | Rebuilt from postings; `wallets` is a cache | A user spends birr the books do not have. |
| Passwords and PINs | argon2id hashes | Offline cracking after a database copy. |
| Refresh token | httpOnly cookie on the customer web | Session theft. |
| Staff access token | httpOnly cookie on the console | A stranger freezes wallets or drafts an adjustment. |
| Staff TOTP secret | AES-GCM ciphertext, key from the environment | Console MFA collapses. |
| Provider HMAC secret | Environment, shared with the simulator | Forged top-up or cash-out webhooks. |
| Payout account numbers | AES-GCM | A cash-out destination is readable from a row copy. |
| Audit log | Append-only `audit_logs` | The trail of who froze a wallet can be edited. |
| KYC document keys | `kyc_submissions.document_keys` | Object names, not the files. The files are not in this app yet. |

## Trust boundaries

```mermaid
flowchart LR
  subgraph browsers [Untrusted browsers]
    customer[Customer]
    staff[Staff]
  end

  subgraph edge [Next.js BFFs]
    web[Customer web]
    admin[Admin console]
  end

  subgraph core [Go processes]
    api[API]
    worker[Worker]
  end

  db[(Postgres)]
  sim[Provider simulator]
  obs[Prometheus / Grafana / Tempo]

  customer --> web --> api
  staff --> admin --> api
  sim -->|HMAC webhook| api
  api -->|initiate| sim
  api --> db
  worker --> db
  api --> obs
  worker --> obs
```

The browser never talks to Postgres, and it never holds the refresh token in JavaScript. The customer web and the console are the only components that see that cookie. They attach a bearer token when they call the API.

The simulator is outside the core even though we wrote it. A webhook is untrusted until the HMAC check passes.

Grafana, Prometheus, and Tempo sit on the operator side of the laptop. They are not a customer surface. They are still a boundary, because the compose file publishes them.

## Customer web

Next.js app in `apps/web`. The browser calls `/v1/*`. A route handler proxies to the Go API and keeps the refresh token in an httpOnly cookie (`apps/web/src/lib/api/upstream.ts`). The access token stays in memory (`apps/web/src/lib/api/session.ts`).

| STRIDE | Threat | What we do | Left over |
|---|---|---|---|
| Spoofing | A script reads the refresh cookie, or a signup password parked in the tab. | Cookie is httpOnly, SameSite=Lax, Secure in production, `__Host-` prefixed in production. The signup password is a module variable, not `sessionStorage`. | An XSS that runs before the password is cleared can still read that variable. CSP is the other half. See findings. |
| Tampering | A malicious page frames the app, or injects a script. | CSP with a per-request script nonce and `frame-ancestors 'none'`. `X-Frame-Options: DENY`. | `style-src` allows `'unsafe-inline'` so the balance bar can set a width. That is not script execution. |
| Repudiation | A user denies a send. | The API writes the journal and an audit row. The web does not keep a second book. | The browser can lie about its clock. The books use the server clock. |
| Information disclosure | A receipt URL leaks through `Referer`. Camera permission used for tracking. | `Referrer-Policy: no-referrer`. Camera is `camera=(self)` because shop QR needs it. Microphone and geolocation are off. | The phone number is in the verify URL. It is already the account id the user just typed. |
| Denial of service | A huge body, or a tab that caches a balance. | The API rejects bodies over 1 MiB. Document responses send `Cache-Control: no-store`. | The web process itself has no rate limit. Auth limits live on the API. |
| Elevation | The UI hides a button and calls that access control. | Middleware does not authorize money. The API does. | A crafted `/v1` call skips the button and still hits the API, which is the point. |

## Admin console

Next.js app in `apps/admin`. Staff token cookie `twofold_staff` (production: `__Host-twofold_staff`), httpOnly, SameSite=Strict, Secure in production. The browser-side gate in `apps/admin/src/middleware.ts` only avoids a flash of the shell. The API rejects a console route with no staff session.

| STRIDE | Threat | What we do | Left over |
|---|---|---|---|
| Spoofing | Password-only entry to the console. | Email, password, then TOTP before a session exists. | Enrollment is the first TOTP step. A stolen password still needs the factor. |
| Tampering | A finance officer approves their own adjustment. | Maker-checker refuses `self_approval`. Roles do not inherit each other (`backend/internal/admin/roles.go`). | Two colluding officers are outside this control. That is the residual of any two-person rule. |
| Repudiation | A freeze with no actor. | Staff actions go to `audit_logs` with `actor_staff_id`. The table rejects UPDATE, DELETE, and TRUNCATE. | A database superuser can drop the trigger. The app role should not be that user. Day 48 owns the production role. |
| Information disclosure | The console is indexed, or framed. | `robots` noindex. Same CSP and frame denial as the customer app. Camera is off. | Staff screens still show full customer data to a signed-in role that is allowed to see it. |
| Denial of service | A locked-out officer retries forever. | Failed attempts and `locked_until` on `staff_users`. | Lockout is per account, not a global console throttle. |
| Elevation | A support role opens the adjustment queue. | `Role.Can` is checked on the API. Unknown roles hold nothing. | The UI also hides links. Hiding is not the control. |

## API

Go process in `backend/cmd/api`. Gin, one listener. Customer routes, staff routes, provider webhooks, `/health`, `/ready`, `/metrics`.

| STRIDE | Threat | What we do | Left over |
|---|---|---|---|
| Spoofing | A forged access token, or a guessed session id. | Ed25519 JWT plus a live session row. Revoked, expired, or mismatched sessions fail closed (`backend/internal/auth/middleware.go`). | The signing key is an env var. Production must set it. There is no default. |
| Tampering | A retried transfer posts twice. A webhook body is edited in flight. | Idempotency-Key hashed with the canonical body ([ADR 0002](../adr/0002-idempotency.md)). Webhooks fail HMAC before any journal (`backend/internal/provider/client.go`). | The HMAC secret defaults to a dev value. Production boot now refuses that value. |
| Repudiation | Login failures that reveal whether the phone exists. | Same error and an argon2id run either way. Audit summaries are `ok` or `invalid_credentials`. The recorder rejects password, OTP, refresh, and PIN fields. | The audit row still stores IP and user agent. That is intentional. |
| Information disclosure | `/metrics` on the same port as the wallet API. A problem response with a stack trace. | Panics become a generic problem+json. API responses are `nosniff`, `no-store`, and `Content-Disposition: attachment`. | `/metrics` is unauthenticated. Accepted for this sandbox. See findings. |
| Denial of service | Credential stuffing, or a 50 MB body. | Token bucket on register, verify, resend, and login, per IP and per phone. Body cap 1 MiB. Trusted proxies are nil, so `X-Forwarded-For` is not the client. | The limiter is in-memory. Two API processes do not share a bucket. |
| Elevation | Wallet id in the URL is someone else's. A staff route without a role check. | Handlers scope money to the session user. Cross-owner reads of top-ups, withdrawals, and requests are 404. Staff routes use the permission list. | A new route that forgets `RequireAccess` would be open. The review for that is the route list, not the UI. |

## Worker

`backend/cmd/worker`. River jobs: outbox delivery, settlement, notifications. It shares Postgres with the API and does not take customer traffic.

| STRIDE | Threat | What we do | Left over |
|---|---|---|---|
| Spoofing | A job inserted by something other than the API transaction. | Jobs are written in the same transaction as the money change (outbox). | A database writer can insert a job. That is already game over for the ledger. |
| Tampering | A notification job rewritten to a different user. | The row is consumed by id. The trace id is stripped before the notification is stored. | No separate signature on the job payload. The database is the trust boundary. |
| Repudiation | A delivered webhook we cannot connect to a trace. | The outbox carries the trace until the worker continues it. | Logs are local unless OTLP is configured. |
| Information disclosure | Provider payloads in job args. | The worker logs outcomes, not OTP or PIN. | A debug dump of `river_job` would show the payload. Do not publish that table. |
| Denial of service | A stuck job holding the pool. | River retries with the usual backoff. The API pool and the worker pool are separate connections. | A poison payload can retry until it is parked. That is operability, not a customer outage by itself. |
| Elevation | The worker pays out using the API's database role. | Same database, same role, today. | Split roles are a deploy concern (Day 48), not a second auth system inside the job. |

## Postgres

Source of truth for the ledger. Local compose publishes `5434` with user `twofold` / password `twofold`.

| STRIDE | Threat | What we do | Left over |
|---|---|---|---|
| Spoofing | Anything that can speak Postgres is the application. | The URL is required. There is no second database. | Local auth is trust-the-network. Production TLS and a real password are Day 48. |
| Tampering | An UPDATE on a posting, or on the audit log. | Ledger immutability is the posting model (reversals, not edits). `audit_logs` has UPDATE, DELETE, and TRUNCATE triggers. | The table owner can disable a trigger. |
| Repudiation | A balance that cannot be rebuilt. | Balances are a cache of postings. Drift is a metric and a runbook. | Drift detection does not by itself freeze spending. |
| Information disclosure | A laptop backup of the volume. | Passwords and PINs are argon2id. TOTP secrets and payout destinations are encrypted. | Phone numbers and names are plaintext. They have to be, to look a person up. |
| Denial of service | Fill the disk, or exhaust connections. | `max_connections=200` in compose. The API pool is small by default. | No disk quota in the local volume. |
| Elevation | The app role is a superuser. | Local compose uses the database owner. | Production must not. Written down, not done in this image. |

## Provider simulator

`backend/cmd/simulator`, image `backend/Dockerfile.simulator`. It signs webhooks with the shared HMAC secret and calls back to the API.

| STRIDE | Threat | What we do | Left over |
|---|---|---|---|
| Spoofing | An outsider posts `/webhooks/providers/simulator` and credits a wallet. | `VerifyWebhookSignature` runs before a journal. Failures increment a metric. | The dev secret is in compose. Production boot refuses it. |
| Tampering | Replay of a captured webhook. | Event id is inserted first. A duplicate is `duplicate: true` and does not post again. | A new event id with a stolen secret still posts. The secret is the control. |
| Repudiation | A top-up with no provider event. | The webhook row stores a payload hash. | The simulator is not a real PSP. There is no bank statement to compare. |
| Information disclosure | The container runs as root and a shell escape reads the secret. | Scratch image, uid 10001, no shell. | The secret is still an env var in the process. |
| Denial of service | Amount suffixes that delay or stay silent. | Those suffixes are the test rail. The customer sees a pending state with a reason. | They are not an availability control. |
| Elevation | The simulator is treated as production Telebirr. | The README and the demo banner say simulated money. The API provider name is `simulator`. | A deploy that points `PROVIDER_BASE_URL` at a real host with the dev secret would be a misconfiguration. Production refuses the dev secret. |

## Observability

Prometheus scrapes the API `:8080/metrics` and the worker `:9092`. Grafana on `:3001` is anonymous admin in the local compose. Tempo holds traces.

| STRIDE | Threat | What we do | Left over |
|---|---|---|---|
| Spoofing | Anyone who can open Grafana is admin. | The compose file is for the developer machine. | Do not publish port 3001. Accepted. See findings. |
| Tampering | A trace rewritten to hide a transfer. | Traces are diagnostic. The ledger is the record. | Tempo is not an audit log. |
| Repudiation | A page with no request id. | Access logs carry `request_id` and `trace_id`. The API echoes `X-Trace-ID` and `X-Request-ID`. | `/metrics` scrapes are not access lines, on purpose. |
| Information disclosure | Exemplars and labels that contain a phone number. | User id on the access line is a UUID. The recorder drops secrets. | A span that logs a request body would break this. The access log does not log bodies. |
| Denial of service | Cardinality blow-up on a label. | Metrics are RED, money counters, and known labels. | A future label of raw user input would be the mistake. |
| Elevation | `/metrics` beside the wallet routes. | It exposes process and business counters, not balances per user. | Still unauthenticated. Accepted for the sandbox. |

## Dependency and image supply chain

CI job `security` runs three scanners:

| Scanner | What it sees | Fails the job when |
|---|---|---|
| `govulncheck ./...` | Go module in `backend/`, call-graph aware | A reachable vulnerability |
| `pnpm audit --audit-level=high` | The lockfile | High or critical advisory |
| Trivy, on `twofold-simulator:ci` | The simulator image | A fixed high or critical CVE in the OS packages or the binary |

Unfixed image CVEs do not fail the build (`ignore-unfixed: true`). If one appears, it is written into [`findings.md`](findings.md) with the reason, not silenced in a ignore file with no sentence.

The API, worker, customer app, and admin console use the same shape: multi-stage build, distroless runtime, uid 65532. This scan still covers the simulator image, which is the smallest of that set.
