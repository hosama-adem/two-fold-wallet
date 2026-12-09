# Open findings

**Reviewed:** Day 47, against the tree that contains this file.
**Rule:** a **high** or **critical** finding stays open only with a written reason. Low and medium stay here too, so the next pass does not rediscover them and call them new.

Scanners (`govulncheck`, `pnpm audit --audit-level=high`, Trivy on the simulator image) are the `security` job in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml). They fail the build on a high or critical result. This file is for what those tools do not score, and for anything we deliberately keep.

## High and critical

None open.

| ID | Severity | Item | Reason |
|---|---|---|---|
| — | — | — | No high or critical item is accepted. A scanner hit is fixed or it does not merge. |

## Accepted, below high

| ID | Severity | Finding | Why it stays |
|---|---|---|---|
| F-01 | Medium | Customer passwords are at least 10 characters. ASVS 2.1.1 asks for 12. | PRD ID-1 sets 10, with a local common-password blocklist. Changing the contract in a security review would reject existing sandbox users for two characters. Rate limit plus argon2id is the brute-force control. |
| F-02 | Medium | There is no password-change or password-recovery route. | ASVS 2.1.5 and 2.5.6 want a change path and a safe recovery path. There is no recovery path to abuse: no email link, no security question, no "we texted you the password". A forgotten password is a dead account in this sandbox. Building recovery badly would be worse than not having it. |
| F-03 | Medium | Phone OTP is the enrollment factor. NIST calls SMS a restricted authenticator. | The OTP is 6 digits, hashed, single use, 5 minutes, attempt-capped, and the simulator does not send a real SMS. It is the product's sign-up, matching a mobile-money story. It is not a second channel beside a password. The password still exists. |
| F-04 | Medium | Signup used to put the password in `sessionStorage`. It is now a process memory variable. A full reload drops it. | XSS in the same tab can still read the variable until PIN setup clears it. The CSP nonce is the control for that script. Browser storage no longer holds it (ASVS 8.2.2). |
| F-05 | Medium | `/metrics` is on the API listener with no auth. Grafana's local compose login is anonymous admin. | Both are the developer machine. Metrics are counters, not per-user balances. Do not publish `:8080/metrics` or Grafana `:3001` on a host that is not yours. Day 48's deploy is the place that split becomes a network rule. |
| F-06 | Medium | Local Postgres, the API, and the simulator speak plaintext. Compose uses `sslmode` disable and `http://`. | This is the laptop sandbox. Production boot refuses the dev HMAC secret, the dev payout key, and the dev TOTP key. TLS between components is a deploy property, not a header this process can invent. |
| F-07 | Low | `style-src` is `'self' 'unsafe-inline'` on both web apps. | A nonce on `style-src` makes browsers ignore `'unsafe-inline'`, and the balance bar sets its width with a style attribute. Styles do not run script. Scripts use a nonce and `'strict-dynamic'`. |
| F-08 | Low | The password blocklist is a short local set, not the top 1,000 or a HIBP lookup. | ASVS 2.1.7 allows a local list. Ours is smaller than the example. There is no composition rule forcing symbols (2.1.9 passes). Growing the list is a follow-up, not an open critical. |
| F-09 | Low | No password-strength meter and no custom "show password" control. | 2.1.8 and 2.1.12. Paste, `autocomplete`, and the platform's own reveal are not blocked. A meter does not stop a bad password; the blocklist and the length check do. |
| F-10 | Low | `/docs` in development loads Redoc from `cdn.redoc.ly` without subresource integrity. | The route is mounted only when `APP_ENV=development`. Production does not serve it. The URL is `latest`, so a hash would rot every upstream release. |
| F-11 | Low | Customer access token lives in JavaScript memory. | It is not `localStorage` and not a URL parameter. The refresh token is the httpOnly cookie. A reload re-reads that cookie through the BFF. |
| F-12 | Low | `__Host-` cookie prefix is production-only. | The prefix requires `Secure`. Browsers drop it on `http://localhost`, which would log every developer out. Production sets `Secure` and the prefix. |

## Fixed in this pass

| Item | Change |
|---|---|
| No CSP or HSTS on the customer web. The console had a partial header set and no CSP. | Both apps send HSTS, CSP, `nosniff`, frame denial, `no-referrer`, and a permissions policy. |
| API responses had no download disposition, cache policy, or CSP. | `SecurityHeaders` on the Gin stack. |
| Production would boot with the dev HMAC secret, dev payout key, and dev TOTP key. | `APP_ENV=production` refuses those three. |
| Simulator image ran as root on Alpine 3.20, then Trivy flagged busybox/openssl on Alpine 3.23. | Scratch runtime, uid 10001, CA bundle only. No OS package surface. |
| Signup password in `sessionStorage`. | Memory only, cleared when the PIN is saved. |
| `govulncheck` reported reachable Go and OpenTelemetry issues. | Go 1.26.11, OpenTelemetry 1.47, `x/net` 0.60, gRPC 1.83.2. The Gin module moved with the otelgin release that carries those fixes. |
| `pnpm audit` reported critical Next.js, Vitest, Vite, and PostCSS issues. | Next.js 15.5.29, Vitest 4.1.12, Vite 6.4.6. Next's locked PostCSS 8.4.31 is overridden to 8.5.34. |
