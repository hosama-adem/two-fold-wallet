# Build journal

Two lines per merged day: what you learned, what surprised you.

## docs: rebrand to Twofold

- Learned: a buildable PRD needs requirement IDs, non-goals, and ledger postings written before code.
- Surprised: the first ship intentionally has zero application code — the product story leads.

## chore: scaffold the backend

- Learned: package-by-feature under `internal/` makes later money domains obvious homes before any SQL lands.
- Surprised: host `:5432` was already owned by another Postgres — published Twofold on `:5434` and verified via `/ready`.

## feat: migrations, sqlc, users

- Learned: Postgres unique/check constraints are the last line of defence — duplicate phones fail at the DB.
- Surprised: Cursor appeared as a GitHub co-author via commit trailers; stripping them + force-push cleaned contributors.

## feat: register-otp

- Learned: anti-enumeration means identical success shapes even when the phone already exists.
- Surprised: OTP cooldown must use the service clock for `created_at`, not DB `now()`, or tests flake.

## feat: login-refresh

- Learned: refresh reuse detection needs `FOR UPDATE` + family revoke, or concurrent refresh races win twice.
- Surprised: Ed25519 PEM in `.env` needs `\n` normalization or local boot fails while CI fixtures pass.

## feat: auth-hardening

- Learned: token-bucket limits per IP *and* phone catch credential stuffing that rotates only one dimension.
- Surprised: append-only `audit_logs` is one trigger away — UPDATE/DELETE fail at Postgres before app code.

## feat: append-only audit wrap

- Learned: a useful auth row is the actor, the action, the target, and the request id. `login.failure` always says `invalid_credentials`, even when the phone is unknown, so the log is not a second enumeration oracle. Password, OTP, refresh token, and PIN are not summary fields — `audit.Record` rejects those keys and the error names the field, never the value.
- Surprised: the UPDATE/DELETE trigger is real (Postgres raises `audit_logs is append-only`), and it still misses `TRUNCATE`. Row triggers do not fire for it, so one statement could empty the trail.
- Redo: append-only is three triggers (update, delete, truncate) plus the secret-key check in the recorder. A comment that says "please don't update" would not have survived the mutation test. `pin_set_before` stays, because that flag is the before/after, not the PIN.

## feat: transaction PIN set and change

- Learned: session proves identity; PIN proves intent. Set uses password step-up, change uses old PIN + the same lockout path money movement will call — wrong `old_pin` burns tries, malformed `old_pin` does not.
- Surprised: weak-PIN rejection must stay *before* any argon2 work, or a timing gap between "weak" and "strong-but-wrong-password" becomes a free oracle.

## feat: PIN lockout and verify helper

- Learned: PIN lockout must not soft-lock login — `pin.Verify` only gates money movement. Atomic `UPDATE … RETURNING` keeps concurrent wrong verifies from skipping the 5th-failure lock.
- Surprised: while locked, skipping argon2 is not just a perf win — a Match call would still burn CPU for an attacker who already knows the account is locked.

## feat: ledger schema

- Learned: a wallet is a liability. Crediting it means Twofold owes the user more. A posting keeps a direction and a positive `amount_minor`, so a café credited 300 and debited a fee of 3 is two readable lines, and `sum(debits) = sum(credits)` compares two positive totals.
- Surprised: Postgres already rejects a negative cached balance when `allow_negative` is false, and that flag defaults to false. The five system accounts opt in, because a fee reversal or a provider settlement can cross zero before the books catch up. The balanced-journal trigger is still absent on purpose. That check belongs to the posting engine.

## feat: posting engine that only accepts balanced journals

- Learned: `ledger.Post` is the only writer — `NewMoney` / `NewLine` / `NewJournal` hide the fields so callers cannot assemble an unbalanced journal without hitting `ErrEmptyJournal`, `ErrCurrencyMismatch`, or `ErrUnbalanced` first. Postgres still has the last word: a deferred constraint trigger rejects the same mistake at `COMMIT` even if someone inserts with raw SQL.
- Surprised: an immediate trigger makes double-entry impossible (the first line always looks unbalanced). `DEFERRABLE INITIALLY DEFERRED` is what lets you insert debit then credit inside one transaction and only check when the thought is finished.

## feat: wallets API with available and ledger balances

- Learned: the number a person can spend is not the ledger balance. Pending cash-outs are holds, so available is ledger minus those rows, computed in a view. The wallet row and its liability account have to be born in the same transaction as phone verification, or a crash leaves a verified user who owes nothing and owns nothing.
- Surprised: freeze is a fact you store now and a rule you enforce later, inside the money transaction. `GET /v1/wallets` still shows a frozen balance. `outbound` can receive; `full` cannot. Closing with money still on the books is rejected by Postgres, not by a comment.

## test: property-based ledger invariants

- Learned: a property is cheaper than a spreadsheet of examples — generate valid and invalid journals, then assert `debits = credits`, cache = recompute, non-negative stays non-negative, and `reverse(post(j))` restores every balance. Shrinking turns a 1,000-case failure into the smallest journal that still breaks the law.
- Surprised: the fast path is one funded world reused across checks, with a reverse after each case — 1,000 posts stay well under a minute because setup cost is paid once, not once per draw.

## test: concurrency suite — 1,000 parallel transfers, zero drift

- Learned: A→B and B→A stay deadlock-free only when both lock the two wallets in the same sorted id order. The waiter blocks on the first lock, then reads the balance the winner committed, which is why a drain cannot cross zero.
- Surprised: the hot row is the dangerous one. Locking `fee_revenue` would make every transfer in the platform queue on a single tuple, so those system accounts stay unlocked and the drift job owns their cache. Argon2 is also the wrong thing to measure here — a thousand PIN hashes would hide the ledger — so the suite keeps the real handler and skips the hasher.

## docs: OpenAPI 3.1 contract in CI

- Learned: the customer API contract is a file CI owns — Redocly lints the YAML, and kin-openapi checks live JSON against it, so renaming a response field without updating `docs/openapi.yaml` fails the build.
- Surprised: money fields stay plain int64 minors in the schema; “pretty ETB” belongs in clients. Serving `/docs` only in development keeps the explorer off production while the contract still ships in git.

## Week 3 review — send money with fee and limits

- Demo: register → verify → set PIN → preview fee → transfer under tier caps → history receipt. Fee preview and `expected_fee_minor` stop a stale quote; daily/per-txn limits refuse the next send with `limit_exceeded` and remaining room.
- Journal: M3 closes with an OpenAPI tripwire. The next week starts async — provider simulator, top-ups, withdrawals.

## feat: drift monitor and settlement reconciliation

- Learned: reconciliation is a report, not a fix — corrupting `accounts.balance_minor` must open an `integrity_reports` row and bump `twofold_ledger_drift_accounts`, while the cache stays wrong until a human (or later adjustment) owns the repair.
- Surprised: settlement matching is easiest as books↔rail on `provider_ref` for an Africa/Addis_Ababa day; unexplained money stays off the ledger until an approved suspense adjustment, never auto-posted by the job.

## test: BOLA authorization suite for every endpoint

- Learned: Bob using Alice's id must get the same 404 as a missing object — a 403 would confirm the resource exists. The suite is table-driven from OpenAPI `{id}` / `{reference}` paths so a new ID route without a case fails the build.
- Surprised: top-ups, withdrawals, and money-request actions still returned 403 for wrong owners; flipping those to 404 was the real security fix, and the Alice/Bob seed (session, receipt, request, top-up, destination, withdrawal, notification) closes Week 4 with a clean journal for the top-up → transfer → cash-out story.

## feat(web): scaffold the customer app with Twofold design tokens

- Learned: design tokens as CSS variables + a Tailwind theme keep highland/copper/paper one source of truth, while `formatMoney` / `parseAmount` force ETB minors through the UI so `10200` always reads `ETB 102.00` and three decimals never sneak in.
- Surprised: Next.js font loaders make Fraunces, Figtree, IBM Plex Mono, and Noto Sans Ethiopic easy, but dark mode still needs `suppressHydrationWarning` + `next-themes` so the shell does not flash the wrong paper colour on first paint.

## feat(web): generated API client and sign-up/login flows

- Learned: `openapi-typescript` + `openapi-fetch` make the browser speak the same contract as CI, while a Next BFF keeps the refresh token in an httpOnly cookie and the access token in memory — never `localStorage`. Forms map `problem+json` onto react-hook-form fields, and a single 401→refresh→retry pass keeps TanStack Query calm.
- Surprised: verify does not return tokens, so a short-lived `sessionStorage` password handoff after register lets OTP auto-login into set-PIN without teaching the browser to remember secrets.

## feat(web): send money flow with fee preview and PIN

- Learned: each send step lives in the URL so Back restores it, and the Idempotency-Key is minted once per attempt — a second tap reuses it, a wrong PIN rotates it because the body changed.
- Surprised: the success screen has to wait for 201. A dropped response retries the same key, so Twofold replays the first transfer instead of posting another.

## feat(web): top-up and cash-out with live status

- Learned: pending cash needs a timeline with a reason and a next step, then polling with backoff that stops the moment the status is final — a bare spinner is not a product.
- Surprised: a declined cash-out is not “lost money”; the hold reverses and available balance comes back, so the failed screen has to say refunded in plain words.

## feat: merchant profiles and QR payments

- Learned: a QR is only a string, so trust comes from the signature, not the camera — each shop signs `m`, `a`, and `c` with its own HMAC key, and the API answers one `invalid_qr` whether the merchant id, the amount, or the signature was changed.
- Surprised: the fee belongs to the shop, so the payer's history shows no fee and the shop sees the sale less 1%. The journal credits the sale before debiting the fee so the receipt balance is the final one.

## feat(admin): staff login with TOTP and the console shell

- Learned: "separate identity" has to hold at every layer to mean anything — staff live in `staff_users` and `staff_sessions`, sign HS256 tokens under their own key, issuer, and audience, and audit against `actor_staff_id`, so a customer Ed25519 token fails the console before any database lookup. The test walks the real router, so a new `/admin` route without `RequireStaff` fails CI.
- Surprised: TOTP is twenty lines of RFC 6238; the work is around it — a code is good once (`totp_last_step` moves forward atomically), wrong codes count toward the same lock as wrong passwords, and the secret is sealed with AES-GCM bound to the staff row so a database dump is not a second factor.

## feat(admin): user search, KYC review, and wallet freeze

- Learned: a staff decision is three writes that must agree — the row (KYC status or wallet freeze), the side effect (the tier, only on approval and never downwards), and the `audit_logs` row with reason, before, and after — so all three commit in one transaction under `SELECT … FOR UPDATE`, and the response returns the audit row's id. A second reviewer racing the first gets `409 kyc_already_decided`, not a double approval.
- Surprised: the confirm dialog is where the product lives. It reads "Their limits become ETB 25,000 per transfer…" from `tier_limits` rather than a generic "Are you sure?", and send-only versus full freeze changes the sentence about incoming money — the words are unit-tested like code because staff act on them.

## feat(admin): transaction explorer and integrity dashboard

- Learned: a journal is two columns. The page that proves the books balance has to add the lines itself — `debits − credits = 0` from what is on screen — and refuse to trust a boolean the server sent along. The API still ships `totals` and `balanced` so a second client can check without redoing the sum; the console treats a disagreement as an alarm, not a preference.
- Surprised: platform clearing accounts are posted without a row lock (so P2P does not serialise on telebirr clearing), which means their `balance_after_minor` is not trustworthy. The explorer hides that number for every platform account and only shows the wallet after for customer liabilities — otherwise finance would read a running balance that never really ran.

## feat(admin): maker-checker adjustments and the audit log viewer

- Learned: four eyes is a person, and the database has to agree. `created_by <> decided_by` rejects the UPDATE even if the service is skipped, and an `approved` row is illegal unless `journal_id` and `transaction_id` are set — so "approved" means `ledger.Post` ran. The draft stores lines. It never writes `accounts.balance_minor`. Approval is the only moment a balanced `adjustment` journal exists, in the same transaction as the audit row.
- Surprised: both permissions can sit on the finance role. Segregation of duties here is two people, not two job titles — a finance officer may approve every draft except the one they wrote, and the queue says so on their own card. The balance check happens twice: the row will not store an unbalanced draft, and `NewJournal` checks again before `Post`. A draft is not money until that post.

## Week 6 review — requests, QR, and the staff console

- Demo: a customer asks for money and pays a signed shop QR; staff sign in with TOTP, review KYC, freeze a wallet, and open a journal whose debits and credits sum to zero on the page. Then one finance officer drafts an adjustment and a second posts it. The first is refused with `self_approval`, and the books only move on the second.
- Journal: M6 closes the console's money controls. Week 7 starts the risk engine. Held-payment review stays a later queue.

## feat: risk rules engine — allow, flag, hold, block

- Learned: the strongest rule must win, and the decision has to survive a rolled-back payment. `Evaluate` commits `risk_decisions` on its own short transaction so a freeze block still leaves a trail, then transfer returns `risk_blocked` without inserting a journal. A hold is the opposite shape: insert the transaction, place a `wallet_holds` row of kind `risk`, mark `needs_review`, and leave the books alone for Day 44.
- Surprised: goose splits statements on `;` even inside `--` comments — a remark that said `config; each decision…` blew up migrate until the semicolon left the comment. Fail-closed is also real: if the fact queries error, the outcome is hold, not allow.

## feat: risk rules engine — allow, flag, hold, block

- Learned: the strongest rule must win, and the decision has to survive a rolled-back payment. `Evaluate` commits `risk_decisions` on its own short transaction so a freeze block still leaves a trail, then transfer returns `risk_blocked` without inserting a journal. A hold is the opposite shape: insert the transaction, place a `wallet_holds` row of kind `risk`, mark `needs_review`, and leave the books alone for Day 44.
- Surprised: goose splits statements on `;` even inside `--` comments — a remark that said `config; each decision…` blew up migrate until the semicolon left the comment. Fail-closed is also real: if the fact queries error, the outcome is hold, not allow.

## perf: k6, the pool deadlock, and an honest miss

- Learned: a quiet allow has to store `[]` rules, not JSON `null`, or Postgres rejects the decision and every small transfer is a 500. And a risk decision that begins its own connection while the money transaction still holds one will stall the whole pool once `DB_MAX_CONNS` callers are in flight — the log says `risk: insert decision: timeout`, and p95 sits on the 10 second deadline.
- Surprised: after that deadlock was gone, pprof was still ~94% argon2id. Sixteen in flight completed 10.8 transfers/s with p95 at 1.9 s. The 150 ms / 200 rps line and the 500 transfers/s line both missed, on 8 CPUs. The 1,000 seeded wallets matched the journal; the drift gauge stayed at 9 because of rows from November and early December, so the gauge NFR missed too.

## security: threat model and ASVS level 1

- Learned: Level 1 is a checklist with file paths, and STRIDE only helps when each row names the control that already exists. The signup password was in `sessionStorage` for the PIN handoff. Memory is enough, because a reload already falls back to login.
- Surprised: HSTS and a script nonce are the easy headers. `upgrade-insecure-requests` on `http://localhost` blanks the dev app, and a style nonce silently disables `'unsafe-inline'`, which the balance bar needs.

## chore: production images, deployment, and demo seed data

- Learned: a distroless image has no shell, so the migrate step is its own binary and a release command, with the advisory lock as the second guard. The published OTP is a config switch (`APP_ENV=demo`), and production refuses to boot if that switch is left on.
- Surprised: the activity feed can show a month of dates while the journals themselves stay append-only at insert time. The books still match, because the seed posts through `ledger.Post` and a second run finds the same idempotency keys.

## docs: launch — what the 49 days taught

- Learned: the thing worth keeping is a balance you can rebuild. One column updated in place works on a laptop and loses the update, the retry, and the deadlock. Direction plus a positive amount, a claimed idempotency key, sorted wallet locks, and an outbox row in the same transaction are the four decisions I can still say without the files open. The tests that match them — a thousand random journals, a thousand opposing transfers, a 404 for the wrong owner, a drift gauge that refuses to pretend — are how I know the sentence is still true. The latency line was missed, at 13 transfers a second with the profile 94% argon2, and writing the miss down taught me more than a chart that had been helped.
- Surprised: the first week felt like delay, because the schema and the ADRs shipped before a screen anyone could tap. By the end, the screen was the easy part. The hard part was refusing to repair a drifted cache automatically, refusing to lock `fee_revenue` just so its total looked fresh, and refusing to weaken a PIN hash so a load test would pass. Forty-nine days did not make me faster at features. They made me slower to trust a number I had not rebuilt from the lines.
