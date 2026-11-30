# `@twofold/web`

Customer app — Next.js App Router, design tokens from [`docs/design-system.md`](../../docs/design-system.md).

Auth traffic goes browser → Next BFF (`/api/v1/*`, rewritten from `/v1/*`) → Go API. Refresh tokens live in an httpOnly `twofold_refresh` cookie; access tokens stay in memory.

## Scripts

```bash
pnpm --filter @twofold/web gen:api   # regenerate src/api/schema.d.ts from docs/openapi.yaml
pnpm --filter @twofold/web dev
pnpm --filter @twofold/web typecheck
pnpm --filter @twofold/web lint
pnpm --filter @twofold/web test
pnpm --filter @twofold/web build
```

From the repo root: `pnpm gen:api`, `pnpm dev:web`, `pnpm test:web`, …

Copy `.env.example` → `.env.local` and point `API_BASE_URL` at the local API (default `http://127.0.0.1:8080`).
