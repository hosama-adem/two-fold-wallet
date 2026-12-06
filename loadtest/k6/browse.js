// Browse mix — the home screen a person actually uses.
//
//   60%  GET /v1/wallets          balance
//   25%  GET /v1/transactions     recent activity
//   10%  POST /v1/transfers/preview   fee quote, no money
//    5%  GET /v1/me               profile
//
// Ramp, then hold at PEAK_RPS (default 200, the latency NFR).
// Each iteration sleeps a short think time before the call.
//
//   k6 run loadtest/k6/browse.js
//   PEAK_RPS=200 HOLD=60s k6 run loadtest/k6/browse.js

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { authHeaders, baseURL, loadFixture, rampStages, thinkTime } from './common.js';

const fixture = loadFixture();
const peak = Number(__ENV.PEAK_RPS || 200);
const browseLatency = new Trend('browse_duration', true);

export const options = {
  scenarios: {
    browse: {
      executor: 'ramping-arrival-rate',
      startRate: 5,
      timeUnit: '1s',
      preAllocatedVUs: Math.min(40, Number(__ENV.MAX_VUS || 400)),
      maxVUs: Number(__ENV.MAX_VUS || 400),
      stages: rampStages(peak),
    },
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'min', 'max', 'count'],
};

export function setup() {
  return { base: baseURL(), n: fixture.wallets.length, peak };
}

export default function (data) {
  sleep(thinkTime());
  const wallet = fixture.wallets[Math.floor(Math.random() * fixture.wallets.length)];
  let other = wallet;
  while (other === wallet) {
    other = fixture.wallets[Math.floor(Math.random() * fixture.wallets.length)];
  }
  const headers = authHeaders(wallet.token);
  const roll = Math.random();
  let res;
  let name;

  if (roll < 0.60) {
    name = 'GET /v1/wallets';
    res = http.get(`${data.base}/v1/wallets`, { headers, tags: { name } });
  } else if (roll < 0.85) {
    name = 'GET /v1/transactions';
    res = http.get(`${data.base}/v1/transactions?limit=20`, { headers, tags: { name } });
  } else if (roll < 0.95) {
    name = 'POST /v1/transfers/preview';
    res = http.post(
      `${data.base}/v1/transfers/preview`,
      JSON.stringify({
        recipient: `@${other.handle}`,
        amount_minor: fixture.amount_minor,
        currency: 'ETB',
      }),
      {
        headers: authHeaders(wallet.token, { 'Content-Type': 'application/json' }),
        tags: { name },
      },
    );
  } else {
    name = 'GET /v1/me';
    res = http.get(`${data.base}/v1/me`, { headers, tags: { name } });
  }

  browseLatency.add(res.timings.duration);
  check(res, {
    'browse 2xx': (r) => r.status >= 200 && r.status < 300,
  });
}
