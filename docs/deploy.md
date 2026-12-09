# Deploy

Public demo. Simulated money.

## Two minutes

On the hosted customer app, with `APP_ENV=demo` and the database seeded once:

1. Create an account. The code is `424242`.
2. Set a PIN. Verification credits 500.00 ETB through a top-up journal.
3. Send a little to `@hana`.

```bash
APP_ENV=demo make seed-demo
```

That writes Hana, Abel, Meron, Tomoca Coffee (`T0M0CA11`), Shola Market (`SH0A2211`), and a month of history. It refuses `APP_ENV=production`. A second run posts nothing.

Seeded sign-in, if you want to look at that history: `+251911100101`, password `demo-pass-1`, PIN `2580`.

The banner on both apps reads: Simulated money. Twofold is a portfolio project.

## Images

Distroless, uid 65532, no shell. Migrations are a binary, not a script.

| Piece | Image | Host |
|---|---|---|
| API | `backend/Dockerfile` target `api` | Fly.io or Railway |
| Worker | target `worker` | Fly.io or Railway |
| Simulator | target `simulator` | Fly.io or Railway, private network only |
| Customer app | `apps/web/Dockerfile` | Vercel |
| Admin console | `apps/admin/Dockerfile` | Vercel |
| Postgres | 16 | Fly Postgres, Neon, or Railway Postgres |

`make images` and `make images-web` build the five images locally. `docker compose -f docker-compose.demo.yml up -d --build` runs them together on a laptop.

## Migrations

The API image contains `/migrate` and `/migrations`. It does not migrate on boot. A rolling restart that migrated itself would apply the same file from two machines.

On Fly the API app runs this before the new machines take traffic:

```text
/migrate -command=up -dir=/migrations
```

That binary takes a Postgres advisory lock, then applies pending goose files in order. The worker has no release command. One migrator is enough.

On Railway, set the API service pre-deploy command to the same line. Leave the worker and the simulator without one.

## Secrets

`APP_ENV=production` refuses the sandbox defaults (`dev-only-…` TOTP key, `dev-simulator-hmac-secret`, the dev payout key) and refuses `DEMO_OTP`. The public portfolio host is `APP_ENV=demo`: the OTP is published, the signing keys are not.

Generate fresh values. Do not paste `.env.example` into the host.

```bash
openssl genpkey -algorithm Ed25519 -out jwt.pem
openssl rand -base64 32   # payout key, TOTP key, HMAC, staff JWT
```

Set these on the API and the worker. The simulator only needs the HMAC and `CALLBACK_URL`.

| Name | Notes |
|---|---|
| `DATABASE_URL` | Managed Postgres. `sslmode=require` on a host. |
| `JWT_SIGNING_KEY` | Ed25519 PKCS8 PEM. Use literal `\n` if the host wants one line. |
| `JWT_KID` | Any id, for example `demo-1`. |
| `STAFF_JWT_SIGNING_KEY` | Separate from the customer key. |
| `STAFF_TOTP_ENCRYPTION_KEY` | Seals staff TOTP secrets. Rotating it locks every console out. |
| `PROVIDER_HMAC_SECRET` | Same value as `SIMULATOR_HMAC_SECRET` on the simulator. |
| `PAYOUT_ENCRYPTION_KEY` | 32 raw bytes, or standard base64 of 32 bytes. |
| `PROVIDER_BASE_URL` | Private simulator URL. Not a public hostname. |
| `APP_ENV` | `demo` for the portfolio. `production` has no published OTP. |
| `DEMO_OTP` | Six digits. Default `424242`. Ignored unless `APP_ENV=demo`. |
| `DEMO_WELCOME_MINOR` | Santim credited on first verify. Default `50000` (500.00 ETB). Must sit inside tier 0's max balance. |

Fly:

```bash
cd backend
fly secrets set -a twofold-api APP_ENV=demo DATABASE_URL="postgres://…" DEMO_OTP=424242
fly secrets set -a twofold-worker APP_ENV=demo DATABASE_URL="postgres://…"
fly secrets set -a twofold-simulator SIMULATOR_HMAC_SECRET="…" CALLBACK_URL="http://twofold-api.internal:8080/webhooks/providers/simulator"
```

`fly secrets set` replaces the process env. Quote PEM values. A missing secret fails boot; the process does not fall open.

## Fly.io

App names are global. Rename `app` in the toml if `twofold-api` is taken. Region `jnb` is the default; change `primary_region` if you want.

```bash
cd backend
fly apps create twofold-api
fly postgres create --name twofold-db --region jnb
fly postgres attach twofold-db -a twofold-api
fly postgres attach twofold-db -a twofold-worker
fly deploy --config fly.api.toml
fly deploy --config fly.worker.toml
fly deploy --config fly.simulator.toml
```

Then point the API at the simulator over the private network:

```text
PROVIDER_BASE_URL=http://twofold-simulator.internal:8091
```

Release any public address on the simulator and the worker. `/metrics` sits next to the worker health check. Counters are not balances, and they still do not belong on a link you hand to a visitor. See finding F-05.

```bash
fly ips list -a twofold-simulator
fly ips release <address> -a twofold-simulator
```

## Railway

One Railway project, four services: Postgres, API, worker, simulator.

For each Go service set the Dockerfile to `backend/Dockerfile` and the build target to `api`, `worker`, or `simulator`. The files in `deploy/railway/` are those settings written down. Railway reads a single `railway.toml` from the repo root, so either copy `deploy/railway/api.toml` to `railway.toml` or enter the same fields in the UI.

API pre-deploy command:

```text
/migrate -command=up -dir=/migrations
```

The worker listens on `METRICS_ADDR` (default `:9092`), not `PORT`. Set `METRICS_ADDR` to the port Railway routes, and set the health check path to `/health`.

Give the simulator a private address only. `PROVIDER_BASE_URL` on the API is that address. `CALLBACK_URL` on the simulator is the API's private origin plus `/webhooks/providers/simulator`.

## Vercel

Two projects from this repo.

| | Customer | Console |
|---|---|---|
| Root directory | `apps/web` | `apps/admin` |
| Framework | Next.js | Next.js |

Vercel installs the pnpm workspace from the lockfile at the repo root when the root directory is a workspace package. Leave the install command empty unless an install fails, then set it to `cd ../.. && pnpm install --frozen-lockfile`.

Environment, both projects:

| Name | Value |
|---|---|
| `API_BASE_URL` | `https://<api-host>` — server only, no `NEXT_PUBLIC_` prefix |
| `NEXT_PUBLIC_DEMO_MODE` | `true` on the customer app |
| `NEXT_PUBLIC_DEMO_OTP` | `424242`, must match the API's `DEMO_OTP` |

`NEXT_PUBLIC_*` is baked at build time. Changing the code means a redeploy. `API_BASE_URL` is read when a request is proxied.

The browser never calls the Go API directly. Next.js proxies `/v1/*` and `/admin/v1/*` and keeps the refresh cookie on the Vercel host.

## Local images

```bash
docker compose -f docker-compose.demo.yml up -d --build
```

API on `:8080`, customer app on `:3000`, console on `:3001`, simulator on `:8091`. The database is not published. This stack uses demo secrets that live in the compose file so a laptop can boot. Do not point it at a shared network and call it production.
