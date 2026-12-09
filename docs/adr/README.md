# ADR index

Four decisions carry the product. Each note below is the version I would say out loud. The files next to this one are the record: context, the rejected options, and the consequences.

| ADR | Status | In one line |
|---|---|---|
| [0001](0001-double-entry-ledger.md) | Accepted · 9 Nov 2026 | A posting is a direction and a positive amount. |
| [0002](0002-idempotency.md) | Accepted · 11 Nov 2026 | The same tap returns the same response. A different body does not. |
| [0003](0003-lock-ordering.md) | Accepted · 12 Nov 2026 | Wallets lock in sorted id order. Hot system accounts do not lock. |
| [0004](0004-outbox.md) | Accepted · 25 Nov 2026 | The side effect is a row in the same transaction as the money. |

## 0001 — Direction and a positive amount

A customer wallet is a liability. Crediting it means Twofold owes that person more. Cash at a provider is an asset. Fees are revenue. The same word, credit, moves those accounts in opposite economic directions, so the posting has to name its column.

I store `direction` and a strictly positive `amount_minor`. The café case is why. A 300 ETB sale with a 3 ETB fee charged to the shop is two lines on the same wallet, both positive: a credit for the sale and a debit for the fee. Debits 303, credits 303. A signed amount would have made one of those lines negative, and the sign would have meant "this is the other column", which is a different fact from "the balance fell".

Postgres rejects zero, a negative amount, a bad direction, and a currency that is not the account's. `ledger.Post` is the only writer. The balanced-journal check waits until `COMMIT`, because the first line of a double entry always looks unbalanced on its own.

## 0002 — Idempotency keys, hashed, then replayed

Phones retry. A second Send must not post a second journal.

The client sends one UUID per intent, scoped to that user, kept for 24 hours. The server hashes method, path, and canonical JSON, so key order in the body does not matter. Same key and same hash returns the stored status and body with `Idempotent-Replayed: true`. Same key and a different body is `422 idempotency_key_reused`. A second request while the first is still running is `409 request_in_progress`.

A 5xx is not stored. A transient failure has to be retryable with the same key. The unique index on `(initiator_user_id, idempotency_key)` in `transactions` is a second net. The HTTP table is what makes the replay possible. A unique violation alone has nothing to play back.

## 0003 — Sorted locks, and the rows we refuse to lock

Two transfers that each read a balance and each write their own number back will lose an update. Two transfers that lock sender then recipient in request order will deadlock when the money is going both ways. Postgres reports `40P01`. Retrying that hides the bug on the hottest path.

Every transfer locks the wallets it touches in sorted wallet-id order, then reads the balance. A→B and B→A take the same order. One waits. It does not hold the row the other needs. The waiter then sees the balance the winner committed, which is why a drain cannot cross zero. The balance update still carries `WHERE version = <the version we locked>`, so a path that forgets the lock fails loudly instead of overwriting a newer cache.

`fee_revenue` and the provider clearing accounts stay unlocked. They sit on almost every movement. Locking them would make the platform a queue of one. Their cache is allowed to lag. The drift job rebuilds it from postings. User wallets are the opposite: the cache is updated under the lock, and `allow_negative` stays false, because that number is what the next send is allowed to spend.

## 0004 — The outbox is the intent; River is the worker

Commit the money, then call the queue, and a crash between the two loses the notification. Enqueue first, and a rollback leaves a worker acting on a world that never existed.

The money transaction inserts `outbox_events` before `COMMIT`. Rollback drops the event. Commit keeps it. A dispatcher claims undispatched rows with `FOR UPDATE SKIP LOCKED`, publishes them to River, and stamps `dispatched_at` in that same claim. A crash before the stamp just means the next tick delivers the row. Consumers are idempotent, because delivery is at least once.

The API process does not run those loops. `cmd/worker` does: dispatch, idempotency cleanup, request expiry, stale top-up polling. Money packages never talk to River for a notification. They write a row.
