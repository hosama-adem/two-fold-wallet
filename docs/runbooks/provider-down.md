# Provider down

**Alerts:** `TwofoldPayoutsStuck` when a payout is still `pending` after one hour. `TwofoldWebhookVerificationFailures` when more than 5 signature rejections land in 10 minutes.

Top-ups and cash-outs move only when the provider says so, and only when that callback verifies. A silent provider leaves money in `payouts_pending` or a top-up in `pending`. A provider (or an attacker) sending bad signatures must not move money; the counter going up is the system refusing them.

## Confirm

1. Grafana → **Payouts stuck** and **Webhook verify failures**.
2. Stuck payouts:

```sql
SELECT id, provider, provider_ref, status, amount_minor, currency, created_at
FROM provider_payments
WHERE direction = 'payout'
  AND status = 'pending'
  AND created_at < clock_timestamp() - interval '1 hour'
ORDER BY created_at;
```

3. Recent webhook decisions, without dumping the body (it can carry a destination):

```sql
SELECT provider, event_id, received_at, transaction_id
FROM webhook_events
ORDER BY received_at DESC
LIMIT 20;
```

4. Worker logs for `topup poll` and API logs for `webhook signature rejected`. The API line includes `provider` and `trace_id`. Open that trace in Tempo (Explore → Tempo, or a latency exemplar) and read the webhook span. You want the status and the provider name, not the signature header.

## Payouts stuck, provider not answering

The reserve journal already moved the wallet balance into `payouts_pending`. The customer cannot spend it. That is correct until the provider returns succeeded or failed.

- Check the simulator or the real rail is up (`PROVIDER_BASE_URL`). The worker polls stale top-ups; payouts complete on the webhook.
- If the provider is down, leave the reserve. Do not credit the wallet a second time and do not release the hold because the panel is red.
- When the provider comes back, a succeeded webhook settles the payout (pending → provider clearing). A failed webhook reverses the reserve. Both paths are idempotent on `(provider, event_id)`.
- If the provider will never answer for a specific `provider_ref`, that is an incident decision: reverse through the funding service's refund path, once, with an audit line. It is not an `UPDATE` on `provider_payments`.

## Signature failures are spiking

Money did not move. The handler returns 401 before the body is applied.

- **Our secret rotated, theirs did not** (or the reverse). `PROVIDER_HMAC_SECRET` / `SIMULATOR_HMAC_SECRET` must match the sender. Fix the env, restart the API, and watch the counter go flat.
- **Clock skew.** Verification allows a short timestamp window. A sender more than a few minutes off is rejected on purpose.
- **Someone is probing.** A steady 401 rate from unknown sources is not an outage. Do not loosen HMAC to make the chart quiet. Rate-limit at the edge if the volume hurts the API.

A single rejection during a deploy is noise. The alert is a spike: more than 5 in 10 minutes, held for 2 minutes.

## What not to do

Do not disable signature checks to "let the webhook through." A forged callback can credit a wallet.

Do not insert a balancing journal by hand to unstick a payout. The reserve and the provider status have to move together, in `funding`, or the next webhook double-applies.

## After

Stuck payouts are 0 or each remaining row has an owner and a provider ticket. The verification counter is flat. Customers waiting on cash-out see a processing state, not a second debit.
