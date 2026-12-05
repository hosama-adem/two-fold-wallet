# Ledger drift detected

**Alert:** `TwofoldLedgerDrift` when `twofold_ledger_drift_accounts > 0`.

The cached balance on at least one account does not match the sum of its postings. The books are no longer a trustworthy source of "how much is in this wallet." Stop treating the cache as money until this is 0 again.

## Confirm

1. Grafana → **Twofold** → **Ledger drift**. The stat is red above 0.
2. Read the latest report:

```sql
SELECT id, status, accounts_checked, finished_at, mismatches
FROM integrity_reports
WHERE kind = 'drift'
ORDER BY finished_at DESC
LIMIT 1;
```

3. `mismatches` lines with `"type": "balance_cache"` are the accounts. `"type": "global_imbalance"` means total debits ≠ total credits, which is worse: a journal was posted that does not balance, or a row was changed under the ledger.

Logs from the worker or the admin "run check" action include `report_id` and, when the call was traced, `trace_id`.

## What to do

1. Freeze new money movement if the number is climbing or `global_imbalance` is present. Drift does not repair itself by sending another transfer.
2. Identify the account `code` in the mismatch. Recompute it:

```sql
SELECT a.code,
       a.balance_minor AS cached,
       COALESCE(SUM(
           CASE
               WHEN p.direction = a.normal_balance THEN p.amount_minor
               ELSE -p.amount_minor
           END
       ), 0) AS recomputed
FROM accounts a
LEFT JOIN postings p ON p.account_id = a.id
WHERE a.code = '<code from the report>'
GROUP BY a.code, a.balance_minor;
```

3. Walk the journals that touched that account since the previous clean report. The bug is a writer that updated the cache without a posting, or a posting path that skipped the cache trigger. Fix the writer. Add a regression test that fails when the cache and the journal disagree.
4. Run the drift check again from the admin console, or wait for the worker's nightly `integrity.drift` job. The gauge follows the latest report. It is healthy only when the stat is 0 and the report status is `ok`.

## What not to do

Do not `UPDATE accounts SET balance_minor = …` to silence the gauge. That hides the bug and makes the next real transfer post against a lie. The cache is a projection. The journal is the money.

Do not delete postings. The ledger is append-only; a correction is a reversing journal, written by the posting engine, after you understand the original entry.

## After

The stat is green and the new `integrity_reports` row is `ok`. Write down the writer that drifted, in the incident note, so the next person does not rediscover it from a red panel.
