// Shared pieces for the browse mix and the transfer storm.
// The fixture is produced by `make seed-load` and is not committed
// (it contains access tokens).

export const FIXTURE_PATH = '../fixtures/wallets.json';

export function loadFixture() {
  const raw = open(FIXTURE_PATH);
  const doc = JSON.parse(raw);
  if (!doc.wallets || doc.wallets.length < 2) {
    throw new Error('fixture needs at least 2 wallets — run make seed-load');
  }
  return doc;
}

// uuidv4 is local so the scripts do not fetch jslib at run time.
export function uuidv4() {
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) out += '-';
    else if (i === 14) out += '4';
    else if (i === 19) out += hex[(Math.floor(Math.random() * 4) + 8)];
    else out += hex[Math.floor(Math.random() * 16)];
  }
  return out;
}

export function baseURL() {
  return __ENV.BASE_URL || 'http://127.0.0.1:8080';
}

export function authHeaders(token, extra) {
  const headers = {
    Authorization: `Bearer ${token}`,
    'User-Agent': 'k6-twofold',
    Accept: 'application/json',
  };
  if (extra) {
    Object.assign(headers, extra);
  }
  return headers;
}

// thinkTime is the pause a person leaves between taps. Arrival-rate
// scenarios still hit the target rate; k6 adds VUs to cover the pause.
export function thinkTime() {
  const min = Number(__ENV.THINK_MIN || 0.25);
  const max = Number(__ENV.THINK_MAX || 0.75);
  const span = Math.max(0, max - min);
  return min + Math.random() * span;
}

export function rampStages(peak) {
  const ramp = __ENV.RAMP || '20s';
  const hold = __ENV.HOLD || '30s';
  const mid = Math.max(1, Math.round(peak / 4));
  return [
    { duration: ramp, target: mid },
    { duration: ramp, target: peak },
    { duration: hold, target: peak },
    { duration: '10s', target: 0 },
  ];
}
