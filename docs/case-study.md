# Case study — Twofold

**Every birr, recorded twice.** Forty-nine days of building a sandbox wallet whose balances are a double-entry ledger. Simulated Telebirr and Chapa. No real money. Not a licensed payment service.

This is the version I would walk through in an interview. The [README](../README.md) is the five-minute cut. The [ADR index](adr/README.md) is the decisions in my own words. The measurements below are from [docs/perf.md](perf.md), the property tests, the concurrency suite, and the BOLA suite. I am not rounding them into a win.

## The problem

The wallet most of us write first is one statement:

```sql
UPDATE wallets SET balance = balance - 100 WHERE id = $1;
```

It works on a laptop. It breaks in four ordinary ways.

1. Two requests read the same balance and both subtract. One write destroys the other. The wallet can go negative, or the same birr can leave twice.
2. The phone retries. The server posts again.
3. A→B and B→A lock in opposite orders. Postgres aborts both with a deadlock.
4. The balance column drifts from history, and nothing notices, because there is no history. The column *is* the history.

Twofold exists to make those four failures visible, tested, and expensive to reintroduce. The UI is a customer app for Ethiopia: send, request, top up, cash out, pay a signed shop QR. The backend is the point.

## What shipped

| Layer | What it does |
|---|---|
| Ledger | Journals and postings. `ledger.Post` is the only writer. Balances rebuild from lines. |
| Money API | Peer transfer, fees, limits, top-up, cash-out, money requests, merchant QR. |
| Integrity | Idempotency keys, sorted locks, transactional outbox, drift monitor, settlement match. |
| People | Phone OTP, sessions, PIN for intent, staff console with TOTP, maker-checker adjustments. |
| Proof | Property tests, a concurrency suite, a BOLA suite driven from the OpenAPI paths, k6. |

A new visitor on an `APP_ENV=demo` API verifies with `424242` and receives 500.00 ETB through a real top-up journal. After `seed-demo`, they can send to `@hana`. The banner says the money is simulated. `make demo-up` boots that API and the banner. It does not load the cast: the compose database is not published, and the image has no seed binary.

## Decisions

Four ADRs. The short version is [the index](adr/README.md).

**Direction, not a sign.** A posting stores `debit` or `credit` and a positive amount in santim. A café that is credited 300 and debited a fee of 3 has two readable lines. `sum(debits) = sum(credits)` compares two positive totals. A signed column would have mixed "this is the other column" with "the balance fell".

**Replay, not a unique-violation 500.** `Idempotency-Key` is claimed per user. Same key and same canonical body returns the original response. A different body is 422. An in-flight duplicate is 409. Server errors are not cached, so a blip can be retried. The transactions table still has a unique key, as a second net that cannot replay a body by itself.

**One lock order, and a few rows we will not lock.** Wallets lock by sorted id. Opposing transfers cannot deadlock, and the waiter reads the committed balance, so a drain stops at zero. `fee_revenue` and provider clearing stay unlocked. Locking them would serialise the platform on a tuple the user never sees. Their cache may lag. The drift job owns that freshness.

**Outbox, then River.** The notification row is inserted in the money transaction. River retries and schedules. The API does not enqueue as a second write after commit.

## Trade-offs I would defend

**Hot caches lag on purpose.** User wallets update `balance_minor` under the row lock before commit. System accounts do not. A fee reversal or a settlement can also cross zero on those accounts, so `allow_negative` is true there and false on every customer wallet. The cost is a dashboard that can show a stale platform total. The gain is that peer transfers do not queue behind one revenue row. I would rather explain a lagging cache than a single-threaded send path.

**The drift job reports. It does not repair.** Corrupting a cached balance opens an `integrity_reports` row and bumps a gauge. A human, or a later maker-checker adjustment, owns the fix. Auto-posting a "correction" would hide the bug inside the tool that is supposed to find it. Unexplained provider money waits in suspense for the same reason.

**Wrong owner, same answer as missing.** Bob using Alice's id gets 404, not 403. A 403 confirms the object exists. That choice cost a pass through top-ups, withdrawals, and money requests, which had been returning 403. The suite is table-driven from OpenAPI `{id}` paths, so a new route without a case fails the build.

**Argon2id stays expensive.** PIN verify uses 64 MiB and time 3. That is most of the transfer CPU. I did not lower it to pass a latency target. A faster hash would make the chart look like the NFR and make a stolen PIN cheaper. The parameter and the 150 ms line cannot both be true on this box. I wrote that down instead of editing the hash in the load-test diff.

**Demo OTP is a config switch.** `APP_ENV=demo` publishes `424242`. `APP_ENV=production` refuses to boot if that switch is left on, and it refuses the sandbox HMAC and payout defaults. The portfolio host is allowed to be obvious. A production host is not.

**Maker-checker is two people, not two job titles.** Both permissions can sit on the finance role. The database rejects `created_by = decided_by`. An approved row is illegal unless the journal id is set, so "approved" means `ledger.Post` ran in that transaction. A draft stores lines. It does not move `accounts.balance_minor`.

## Numbers

### The books hold

Property tests in `backend/internal/ledger/` draw journals with `pgregory.net/rapid` and assert:

- accepted journals have equal debits and credits
- invalid shapes never leave `NewJournal`
- reversing a posted journal restores every balance
- the cached balance matches a recompute from postings
- accounts with `allow_negative = false` never go below zero, and a rejected overdraft mutates nothing

CI runs the ×1000 suite. A failure shrinks to the smallest journal that still breaks the law.

The concurrency suite fires 500 transfers each way, ten debits against one balance, and 50 requests on one idempotency key. Twenty passes, with `-race`. A deadlock (`40P01`) fails the build. The committed balance does not go negative. Fifty callers insert one `transactions` row.

The BOLA suite walks the id routes as Bob with Alice's identifiers. The status is 404.

### The storm, honestly

Measured 6 Dec 2026 on this machine: Windows, 8 logical CPUs, Postgres 16 in Docker, `DB_MAX_CONNS=10`. The NFR box in the PRD is 2 vCPU. This host is larger, and the transfer targets still missed. Full write-up: [docs/perf.md](perf.md).

| NFR | Target | Measured | Met |
|---|---|---|---|
| Transfer latency | p95 < 150 ms and p99 < 400 ms at 200 rps | 13.0 completed/s, p95 **3,052 ms**, p99 3,783 ms, 0 HTTP failures, 5,879 iterations dropped | No |
| Throughput | 500 transfers/s | **13.0/s**, 670 posts, all HTTP 201 | No |
| Drift after the storm | 0 accounts | **0 mismatches** on the 1,000 seeded wallets. Debits = credits (`3,000,005,141,997,856` both sides). The gauge still read **9**, all created before this seed | No for the gauge. The storm added none |

`GET /v1/wallets` alone, 40 in flight, no PIN: **582 rps**, p95 **75 ms**. The read path is inside the line. The product NFR is the transfer.

Two bugs were in the way before the hash was.

A quiet risk allow stored JSON `null` instead of `[]`. Postgres rejected the decision. Every small transfer was a 500 before a journal existed.

Then each transfer held a pool connection for the money transaction and opened a second one to commit the risk decision. At 16 in flight the pool deadlocked. p95 sat on the 10 second deadline (10,050 ms) at 1.6 completed/s. Moving the decision to before `pool.Begin` made the same shape **10.8/s**, p95 **1,869 ms**, 80 × HTTP 201.

After that, a 12 second CPU profile was **94% argon2**. Sixteen in flight was already the ledger-plus-hash number. Raising k6 to 32 VUs made p95 worse (3.1 s) and the rate only 13/s. More concurrency queues on the hash. The hottest SQL after the fix is about 1–2 ms mean: balance update, insert transaction, insert posting, claim key.

I did not edit the nine drifted rows to make the gauge say zero. Four are the unlocked system accounts from November. Five are customer wallets from earlier runs on the same database. The monitor's job is to refuse a comforting number.

## What I would do next

1. **Take the PIN hash off the transfer's critical section.** Verify the PIN, then post. Or cache a short-lived step-up so a burst of sends does not repeat a 64 MiB hash. That is a product decision about how long a step-up lives, written as its own change, with a new latency measurement beside it. I would not lower the argon2 parameters to decorate the chart.
2. **Give the drift gauge a repair queue that is still human.** The nine pre-existing rows need an adjustment through maker-checker, not an `UPDATE` in a seed. After that, alert when the gauge moves, using the runbook that already exists.
3. **Publish the demo.** The images and `make demo-up` are the host. A public URL is the remaining step, with `APP_ENV=demo` and production boot still refusing that OTP.
4. **Score money-request pay the way transfers are scored.** The risk decision on that path still commits on its own connection inside the caller's transaction. It can stall the pool the same way transfers did.
5. **Record the demo from [docs/launch/demo.md](launch/demo.md).** The script is three minutes. The recording is the piece that has to be a person on camera, not a markdown file.

## What I would say if asked "did it work?"

The invariant worked. A thousand random journals, a thousand opposing transfers, and 670 posts under k6 left debits equal to credits, and the seeded wallets matched their journals. The latency target did not. I can point at the profile and say the hash is 94% of it, and I can point at the pool deadlock and say that one was a real bug, found because the test was allowed to miss.
