// Transfer storm — one-way sends across the seeded block.
//
// The first half only sends. The second half only receives. That keeps the
// rapid-in-out hold quiet, so the run measures posting capacity instead of
// the risk rule that freezes a wallet which immediately forwards the same
// birr. Amount is 100 minor (ETB 1.00) with a zero fee.
//
// Business rejections (limits, frozen, fee drift) are counted apart from
// 5xx. The throughput NFR allows the former and not the latter.
//
//   k6 run loadtest/k6/storm.js
//   PEAK_RPS=500 HOLD=45s k6 run loadtest/k6/storm.js

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { authHeaders, baseURL, loadFixture, rampStages, thinkTime, uuidv4 } from './common.js';

const fixture = loadFixture();
const peak = Number(__ENV.PEAK_RPS || 500);
const posted = new Counter('transfers_posted');
const held = new Counter('transfers_held');
const business = new Counter('business_rejections');
const serverErrors = new Counter('server_errors');
const transferLatency = new Trend('transfer_duration', true);

export const options = {
  scenarios: {
    storm: {
      executor: 'ramping-arrival-rate',
      startRate: 10,
      timeUnit: '1s',
      preAllocatedVUs: Math.min(80, Number(__ENV.MAX_VUS || 500)),
      maxVUs: Number(__ENV.MAX_VUS || 500),
      stages: rampStages(peak),
    },
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'min', 'max', 'count'],
};

export function setup() {
  const n = fixture.wallets.length;
  if (n < 2) {
    throw new Error('need at least 2 wallets');
  }
  return { base: baseURL(), half: Math.floor(n / 2), n, peak };
}

export default function (data) {
  sleep(thinkTime());
  const sender = fixture.wallets[Math.floor(Math.random() * data.half)];
  const slot = data.half + Math.floor(Math.random() * (data.n - data.half));
  const recipient = fixture.wallets[slot];
  const name = 'POST /v1/transfers';
  const res = http.post(
    `${data.base}/v1/transfers`,
    JSON.stringify({
      recipient: `@${recipient.handle}`,
      amount_minor: fixture.amount_minor,
      currency: 'ETB',
      pin: fixture.pin,
      expected_fee_minor: fixture.expected_fee_minor,
      note: 'load',
    }),
    {
      headers: authHeaders(sender.token, {
        'Content-Type': 'application/json',
        'Idempotency-Key': uuidv4(),
      }),
      tags: { name },
      timeout: '10s',
    },
  );

  transferLatency.add(res.timings.duration);
  classify(res);
  check(res, {
    'transfer not 5xx': (r) => r.status < 500,
  });
}

function classify(res) {
  if (res.status === 201) {
    let status = '';
    try {
      status = res.json().transaction.status;
    } catch (e) {
      status = '';
    }
    if (status === 'needs_review') held.add(1);
    else posted.add(1);
    return;
  }
  if (res.status === 401 || res.status === 403 || res.status === 409 || res.status === 422) {
    business.add(1);
    return;
  }
  serverErrors.add(1);
}
