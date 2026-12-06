# Load test — Day 46

Measured on **6 Dec 2026** on this machine: Windows, **8 logical CPUs**, Postgres 16 in Docker, API built with `GIN_MODE=release`, `DB_MAX_CONNS=10`, `PPROF_ADDR=:6060`. The NFR box is 2 vCPU. This host is larger, and the transfer targets still missed.

The scripts of record are [`loadtest/k6/browse.js`](../loadtest/k6/browse.js) and [`loadtest/k6/storm.js`](../loadtest/k6/storm.js), k6 1.4.0. Think time was turned down (`THINK_MIN=0`) on the storm so the pause would not be the thing that missed the rate. The storm was capped at **32 VUs** and the browse at **80**. Each PIN hash wants 64 MiB, so a few hundred VUs would be a memory test, not a ledger test. Thirty-two was already enough to show the rate.

## Verdict

| NFR | Target | What happened | Met |
|---|---|---|---|
| Latency | P2P p95 < 150 ms and p99 < 400 ms **at 200 requests/second** | k6 aimed at 200 rps and completed **13.0/s**. p95 **3,052 ms**, p99 **3,783 ms**. It dropped **5,879** iterations it could not start. | **No** |
| Throughput | 500 transfers/s, errors only when a business rule says no | **13.0 completed/s**, 670 posts, **0** HTTP failures. | **No** |
| Drift | 0 accounts after the storm | The 1,000 seeded wallets: **0 mismatches**. Debits = credits. The monitor still reports **9**, all created before this seed. | **No** for the gauge. The storm itself added none. |

The browse mix (60/25/10/5), aimed at 200 rps for 15 seconds after a 10 second ramp: **4,458** responses, **0** non-2xx, scenario rate **99 rps** (the live meter sat on 200 until the 80 VU cap), median **112 ms**, p95 **673 ms**. Median is inside 150 ms. p95 is not, once history and preview join the wallets call and the VU cap is hit. That mix is not the transfer NFR. The transfer NFR missed by a much wider gap.

`GET /v1/wallets` alone, 40 in flight, 200 calls: **582 rps**, p95 **75 ms**. One cheap read is inside the line. The product NFR is the transfer.

```mermaid
xychart-beta
    title "Transfer p95 with 16 in flight"
    x-axis ["pool waits", "after the fix"]
    y-axis "milliseconds" 0 --> 11000
    bar [10050, 1869]
```

```mermaid
xychart-beta
    title "Completed transfers per second, 16 in flight"
    x-axis ["pool waits", "after the fix"]
    y-axis "transfers/s" 0 --> 12
    bar [1.6, 10.8]
```

The 150 ms line is not on that first chart on purpose. 1,869 ms is more than twelve times the line. A chart that starts at 150 would hide the shape of the miss.

## How the test is shaped

1,000 wallets, phones `+251910000000`–`+251910000999`, tier 2, each opened with a real top-up journal of ETB 50,000.00 when the balance was below that. PIN `1357`. Transfer amount **100 minor** (ETB 1.00), fee **0** (tier 2 has no p2p rule, so the quote is zero and `expected_fee_minor` matches).

The storm is one-way. Wallets `0..499` only send. Wallets `500..999` only receive. A sender who also receives the same birr trips the rapid-in-out hold, and the run would measure that rule instead of posting. Amount 100 sits under the new-device hold (ETB 1,000) and under the amount-spike floor (ETB 2,000).

k6 shape, in the scripts:

| Knob | Browse | Storm |
|---|---|---|
| Mix | 60% wallets, 25% history, 10% fee preview, 5% `/v1/me` | `POST /v1/transfers` only |
| Arrival | ramp, then hold at 200 rps | ramp, then hold at 500 rps |
| Think time | 250–750 ms inside each iteration | same |
| Business outcomes | 2xx is the check | 401/403/409/422 counted aside from 5xx. `needs_review` is a hold, not a post. |

`make seed-load` writes `loadtest/fixtures/wallets.json` (tokens, gitignored). Then:

```bash
PPROF_ADDR=:6060 GIN_MODE=release ./dev.sh run
# other shell
k6 run loadtest/k6/browse.js
PEAK_RPS=500 HOLD=45s k6 run loadtest/k6/storm.js
make load-drift
```

`./loadtest/run.sh` prepares Postgres (`pg_stat_statements` preloaded), seeds, starts the API, and dumps the hot SQL after a k6 run.

## k6, after the fixes

Storm, `PEAK_RPS=200 HOLD=20s RAMP=10s MAX_VUS=32`, one-way ETB 1.00 between the 1,000 wallets:

| | |
|---|---|
| Completed (`transfers_posted`) | 670, all HTTP 201 |
| Holds / business rejections / 5xx | 0 / 0 / 0 |
| Achieved | **13.0 req/s** |
| Dropped iterations | 5,879 (114/s) while the schedule asked for up to 200/s |
| p50 / p95 / p99 | 2,255 / **3,052** / 3,783 ms |

Sixteen in flight, before k6, had p95 at 1.9 s and 10.8/s. Adding VUs up to 32 made p95 worse (3.1 s) and the rate only 13/s. More concurrency queues on the hash. It does not approach 200.

Browse, `PEAK_RPS=200 HOLD=15s RAMP=10s MAX_VUS=80 THINK_MIN=0.05 THINK_MAX=0.15`:

| | |
|---|---|
| Responses | 4,458, all 2xx |
| Scenario rate | 99 req/s, with the meter on 200 until VUs ran out |
| Dropped iterations | 1,066 |
| p50 / p95 / p99 | 112 / **673** / 1,127 ms |

## What the first runs actually did

### 1. A quiet transfer was a 500

A single `POST /v1/transfers` returned **500 in 349 ms**. The log:

`risk: insert decision: new row violates check constraint risk_decisions_rules_array`

`evaluateRules` returned a nil slice when nothing fired. `json.Marshal(nil)` is `null`. The column requires `jsonb_typeof(rules_fired) = 'array'`. Every allow — the common case for ETB 1.00 — failed before a journal existed.

Eight in flight, 48 calls, **before** that fix:

| | |
|---|---|
| HTTP | 48 × 500 |
| Achieved | 11.3 rps |
| p50 / p95 / p99 | 612 / 999 / 1,050 ms |

After encoding a quiet allow as `[]`, eight in flight, 40 calls:

| | |
|---|---|
| HTTP | 40 × 201, all `completed` |
| Achieved | 7.8 rps |
| p50 / p95 / p99 | 923 / 1,199 / 1,279 ms |

Slower, because the request now does the work. Still nowhere near 150 ms.

### 2. Sixteen in flight deadlocked the pool

pprof for 12 seconds during that storm, **11.40 s** of samples (95% of the window):

| Flat | Cum | Function |
|---|---|---|
| 50.1% | 50.1% | `argon2.blamkaSSE4` |
| 23.3% | 23.3% | `argon2.mixBlocksSSE2` |
| 13.9% | 13.9% | `argon2.xorBlocksSSE2` |
| 0.4% | **94.0%** | `argon2.processBlocks` |

CPU is the PIN hash (`argon2id`, 64 MiB, time 3, parallelism 1). That cost is left as it is. Cutting it would make the chart look like the NFR and make a stolen PIN cheaper.

The failures were not the hash. With `DB_MAX_CONNS=10`, each transfer held one connection for the money transaction and then called `risk.Evaluate`, which begins a **second** connection to commit the decision. At 16 in flight every slot was held by a caller waiting for a slot. The log line was `risk: insert decision: timeout: context deadline exceeded`. The handler's own deadline is 10 seconds, and the latency sat on it.

Sixteen in flight, 160 calls, **before** moving the decision:

| | |
|---|---|
| HTTP | 160 × 500, deadline |
| Achieved | 1.6 rps |
| p50 / p95 / p99 | 10,015 / 10,050 / 10,258 ms |

`pg_stat_statements` on that run did not show a slow scan. Means were milliseconds. The top statements by total time were `ClaimKey` (4.3 ms mean) and `ResetPinLockout` (1.9 ms mean). `CountNewRecipients` was 0.38 ms. An index would not have unstuck the pool.

The fix commits the risk decision **before** `pool.Begin` on `POST /v1/transfers` and merchant pay. The money transaction then holds one connection, not two. Money-request pay still scores inside the caller's transaction, and that path still needs a free pool slot for the decision's own commit.

Sixteen in flight, 80 calls, **after**:

| | |
|---|---|
| HTTP | 80 × 201, all `completed` |
| Achieved | **10.8 rps** |
| p50 / p95 / p99 | **1,438 / 1,869 / 2,066 ms** |

```mermaid
xychart-beta
    title "Share of a 12s CPU profile"
    x-axis ["argon2", "everything else"]
    y-axis "percent of samples" 0 --> 100
    bar [94, 6]
```

After the same successful posts, the hottest SQL is the ledger write path, about 1–2 ms mean: `UpdateAccountBalance`, `InsertTransaction`, `InsertPosting`, `ClaimKey`. The pool is no longer the outage. The hash still is. Ten transfers a second, with p95 near two seconds, is what this PIN parameter and this pool produce together. 200 rps and 500 transfers/s need on the order of twenty to fifty times that, before the 2-vCPU box is even the limit.

`GET /v1/wallets`, 40 in flight, 200 calls, no PIN:

| | |
|---|---|
| HTTP | 200 × 200 |
| Achieved | 582 rps |
| p50 / p95 / p99 | 52 / 75 / 87 ms |

## Drift

`make load-drift` after the storm:

| | |
|---|---|
| status | `mismatch` |
| drift_accounts | **9** |
| accounts_checked | 1,369 |
| debits | 3,000,005,141,997,856 |
| credits | 3,000,005,141,997,856 |

Debits equal credits. All **1,000** seeded wallets recompute to their cached balance (**0 mismatches**), including after the k6 storm's 670 posts.

The 9 rows the monitor lists were not created by this seed (first load user `2026-12-06 11:04:20Z`):

| Account | Created |
|---|---|
| `fee_revenue`, `payouts_pending`, `provider_clearing:telebirr`, `suspense` | 2026-11-12 |
| five customer wallets | 2026-12-02 and 2026-12-03 |

Those system accounts are the unlocked hot rows from the lock-order ADR, and the five wallets belong to earlier runs on this same database. This storm did not add a drifted load wallet. The gauge is still not zero, so the drift NFR is not met on this database. The monitor is doing its job by refusing to say otherwise. Balances were not edited to make the 9 go away.

## What I will not change to chase the number

Argon2id at 64 MiB and time 3 is why p95 sits near two seconds once the pool deadlock is gone. The NFR and that parameter cannot both be true on 2 vCPU, and they are not both true on 8. Lowering the hash would be a PIN-policy change, recorded on its own, not a line in a load-test diff.
