# Three-minute demo

Record this once, from a clean `make demo-up`, and drop the file at `docs/launch/demo.mp4` when it exists. The script is the deliverable in git. The mp4 is the recording.

**Length:** 3:00. Cut on the timestamps. If a beat runs long, drop the second tap, not the fee line or the closing sentence.

**On screen:** customer app at http://localhost:3000, from the dev database, because that is the database `seed-demo` can reach. `make demo-up` shows the same banner and the same welcome journal, and it does not contain `@hana`. One terminal, prepared before you hit record, so you are not waiting on a compile. Phone-width browser (390 CSS pixels) so the layout matches the product. Banner visible: "Simulated money. Twofold is a portfolio project."

**Do not show:** `.env`, PEM keys, the demo password for the seeded cast, or a staff session. `make seed-demo` does not create a console user. Leave the admin app out of this cut.

**Cast:** you are a new visitor. `@hana` already exists from the demo seed. Peer transfers under 100 ETB are free (`waive_below_minor = 10000`), so 25.00 ETB previews a fee of 0.00. Say that the preview and the charge are the same number.

## Before you hit record

In `.env`, set `APP_ENV=demo`. Start the web app with `NEXT_PUBLIC_DEMO_MODE=true` so the banner renders. The published code is accepted only in demo mode.

```bash
./dev.sh up
./dev.sh migrate-up
APP_ENV=demo ./dev.sh seed-demo
./dev.sh run
NEXT_PUBLIC_DEMO_MODE=true pnpm dev:web
```

Wait until http://localhost:3000 loads and the banner is on the page. Have a second terminal already in the repo, with this command sitting unsent:

```bash
make test-concurrency
```

You will not wait for it to finish on camera. You show the command and a previous successful tail, or you start it and cut away. Preparing a 15-second screen recording of a green run the day before is the reliable version. Paste that clip at 2:15.

Say the numbers from the last real run, not round numbers:

- concurrency: 500 transfers each way, twenty passes, race detector on, zero deadlock
- property: ×1000 journals, debits equal credits
- k6: 13 transfers/s, p95 about 3 seconds, argon2 was 94% of the profile

## Script

### 0:00 — The failure this is built to avoid

Full frame on you, or on a title card with the tagline.

> Most wallet tutorials update one balance column. Two requests can both read it and both write it back. A retry posts twice. Twofold is a sandbox wallet for Ethiopia where every birr is a debit and a credit, so the books can be rebuilt. The money is simulated. This is a portfolio project, not a licensed payment service.

Cut to the browser. The banner is in frame.

### 0:25 — A new wallet is a journal

Register with a phone you have not used. On the code screen:

> The code is 424242. That value is public because this host is `APP_ENV=demo`. A production boot refuses to start if that switch is left on.

Enter it. Set a PIN.

> The session proved who I am. The PIN is intent, and it is checked again when money moves. Verification just credited 500.00 ETB through a top-up journal, not by setting a column.

Hold on the home balance. Point at "Ledger matches".

### 1:05 — Send, with the fee before the PIN

Send → `@hana` → `25` → wait for the preview.

> Under 100 birr the peer fee is zero. The screen says 0.00. Confirm sends that number as `expected_fee_minor`. If the rule had changed, the server would reject the stale quote instead of charging a surprise.

Enter the PIN. Wait until the success screen is up. Do not cut on the spinner.

> This waited for 201. The idempotency key was minted once for this attempt.

Tap Send again with the same amount only if you can do it by going back and replaying the same attempt. Safer line, if the UI starts a new attempt:

> A dropped response retries the same key. Twofold replays the first transfer instead of posting another. Same key and a different body is a 422, not a second journal.

Open the receipt.

> The history row is the journal the customer is allowed to see. The full entry is two lines that sum to the same total: Hana's wallet credited, mine debited.

### 2:05 — How we know

Cut to the terminal clip, or the README section "How we know it is correct".

> Three checks, plus one I will not dress up. Property tests throw a thousand random journals at the posting engine and shrink any failure to the smallest case. The concurrency suite runs a thousand opposing transfers, twenty times, with the race detector. Deadlock fails the build. Drift is a report: if a cached balance disagrees with postings, a gauge moves, and nothing auto-repairs it. And if I ask for someone else's receipt, the answer is 404, the same as if it did not exist.

### 2:35 — The miss, then stop

> Load tests missed the latency line. After a pool deadlock was fixed, a transfer profile was still 94 percent argon2. I left the PIN hash where it is. A faster hash would have made the chart look finished and made a stolen PIN cheaper. Correctness held: the seeded wallets matched their journals, and debits equalled credits.

End on the home screen, balance visible, banner visible.

> Twofold. Every birr, recorded twice.

## Shot list

| Time | Picture | Must be true in frame |
|---|---|---|
| 0:00 | Title or face | Tagline. "Simulated." |
| 0:25 | Register → code → PIN → home | `424242`, then 500.00 ETB |
| 1:05 | Send to `@hana`, fee preview, PIN, success | Fee 0.00 before confirm. Success only after the response |
| 1:45 | Receipt | Amount 25.00, completed, counterparty Hana |
| 2:05 | Terminal or README proof table | The four names: property, concurrency, drift, BOLA |
| 2:35 | Home | Banner still visible |

## Captions

Burn these three, or put them in the description. They are the sentences a viewer who watches on mute should still get.

1. Every movement is a debit and a credit. The balance is rebuilt from those lines.
2. The same tap returns the same transfer. A different body is rejected.
3. The latency target was missed. The hash stayed expensive on purpose.

## If something goes wrong while recording

| What you see | What to do |
|---|---|
| Fee is not 0.00 | The amount is at or above 100 ETB, or the tier rule differs. Use 25.00. Do not invent a fee on camera. |
| Send is held for review | The amount or the new device tripped a risk rule. Use 25.00 on the account you just created, and say the hold if it still happens: the books did not move, and the decision was stored anyway. |
| Home balance is not 500.00 | Verification did not post the welcome journal. Stop and check `APP_ENV=demo` and `DEMO_WELCOME_MINOR`. Do not edit the balance in SQL for the video. |
| `@hana` is missing | `make seed-demo` has not been applied on this database. Seed, then record. |
