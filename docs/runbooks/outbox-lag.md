# Outbox lag

**Alerts:** `TwofoldOutboxLag` when the oldest undispatched row is older than 60 seconds for 5 minutes. `TwofoldJobDeadLetters` when any River job is `discarded`.

Money commits and the outbox row commit in the same transaction. The customer is already told the transfer worked. Notifications, and anything else hanging off that row, are waiting on the worker. Lag means the worker is not draining. A dead letter means it tried, failed, and gave up.

## Confirm

1. Grafana → **Outbox lag**, **Dead letters**, **Outbox waiting**, **Job queue**.
2. Oldest waiting rows:

```sql
SELECT id, topic, created_at, clock_timestamp() - created_at AS age
FROM outbox_events
WHERE dispatched_at IS NULL
ORDER BY created_at
LIMIT 20;
```

3. Dead letters:

```sql
SELECT id, kind, attempt, max_attempts, finalized_at, errors
FROM river_job
WHERE state = 'discarded'
ORDER BY finalized_at DESC
LIMIT 20;
```

`errors` is River's attempt log. It is operational text. It must not contain a phone number, PIN, token, or raw payout destination — if it does, that is a second bug.

## Lag, worker still alive

`up{job="twofold-worker"}` is 1, but lag is climbing.

- Queue `available` or `retryable` is growing: the worker is slower than the writers. Look at **Job queue** and the worker logs for the kind that is slow (`outbox.dispatch`, `outbox.deliver`). A trace id on those log lines opens the job span in Tempo.
- `available` is 0 and undispatched rows exist: the dispatcher is not claiming. `outbox.dispatch` runs every 5 seconds. If those jobs are not `running` or `completed`, the periodic scheduler is not leading. Restart one worker. Do not start a second worker with the same River client id.
- The database is refusing connections. The API `/ready` fails the same way. Fix Postgres before touching jobs.

## Dead letters

The job's `errors` say why the last attempts failed. Fix the cause (a bad payload, a missing recipient, a notifier that returns an error). Re-inserting the same job without a fix just discards it again.

A discarded `outbox.deliver` did not send the notification. The ledger entry is still committed. Tell the customer from the product if the notification mattered; do not reverse the transfer because a push failed.

## What not to do

Do not delete `outbox_events` to make the lag panel green. Those rows are the record that a side effect is owed.

Do not mark a row dispatched by hand unless you have actually performed the side effect. `dispatched_at` means "River accepted it," not "the user saw it."

## After

Lag is back under a few seconds, discarded stays 0, and a new transfer produces a notification. If the worker was down, say so in the note — the next lag will look the same.
