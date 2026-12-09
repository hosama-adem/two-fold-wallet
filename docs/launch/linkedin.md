# LinkedIn draft

Post this with the demo, or without it if the recording is still pending. First person. The interesting sentence is the miss. Do not move it under the fold.

---

I spent 49 days building Twofold, a sandbox wallet for Ethiopia.

The rule I wanted was small enough to say in one line: every birr is recorded twice. A balance is not a column you update. It is what you get when you add up the journal.

Sending 25 birr to a friend writes two lines that sum to the same total. Tapping Send again returns that same transfer instead of posting another one. If I ask for someone else's receipt, the API answers 404, the same as if the receipt were not there. A thousand random journals and a thousand opposing transfers are in CI so those claims have somewhere to fail.

I also missed the latency target, and I am leaving it in the write-up. After a connection-pool deadlock was fixed, transfers ran at about 13 per second, with p95 around 3 seconds, on an 8-CPU machine. The profile was 94% argon2. That hash is what makes a stolen PIN expensive. I did not weaken it to make the chart match the spec.

The money is simulated. Telebirr and Chapa are a provider you can run on a laptop. This is a portfolio project, not a licensed payment service.

The five-minute version is the README. The longer version, with the trade-offs and the tables, is the case study.

[link the repo]

#golang #postgres #ledger #buildinpublic

---

## Notes before you paste

- Add the repo URL on its own line, above the hashtags.
- If `docs/launch/demo.mp4` is uploaded, put the video on the post and delete the sentence that says the README is the five-minute version. Replace it with: "Three minutes, with the fee on screen before the PIN."
- Keep "13 per second" and "94%". They are the measured figures from 6 Dec 2026 (`docs/perf.md`: 13.0 completed/s, p95 3,052 ms on the 32-VU storm; 94.0% argon2 on the 12s profile). The 10.8/s and 1,869 ms figures are the earlier 16-in-flight run, after the pool fix and before k6 raised the concurrency. Use those only if you are talking about that run.
- Four hashtags is enough. More reads like a different post.
