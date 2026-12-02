import { simulatorFate, type SimulatorFate } from "../../src/lib/money-status/simulator";

import {
  ACCESS_TOKEN,
  DESTINATION_ID,
  HISTORY_COUNT,
  HISTORY_PAGE_SIZE,
  OPENING_BALANCE_MINOR,
  PAGE_TWO_NAME,
  RECIPIENT,
  REFRESH_COOKIE,
  REFRESH_VALUE,
  SEEDED_RECEIPT_REF,
  SEEDED_USER,
  TRANSFER_FEE_MINOR,
  WALLET_ID,
} from "./seed";

type Counterparty = {
  display_name?: string;
  handle?: string;
  phone_masked?: string;
};

type HistoryItem = {
  id: string;
  reference: string;
  kind: string;
  status: string;
  amount_minor: number;
  fee_minor: number;
  currency: string;
  created_at: string;
  direction: "in" | "out" | "neutral";
  signed_amount_minor: number;
  counterparty?: Counterparty;
  note?: string;
};

type TopUp = {
  id: string;
  reference: string;
  kind: "top_up";
  status: string;
  amount_minor: number;
  fee_minor: number;
  currency: string;
  to_wallet_id: string;
  provider: string;
  provider_ref: string;
  provider_status: string;
  created_at: string;
  completed_at?: string;
};

type Withdrawal = {
  id: string;
  reference: string;
  kind: "cash_out";
  status: string;
  amount_minor: number;
  fee_minor: number;
  currency: string;
  from_wallet_id: string;
  provider: string;
  provider_ref: string;
  provider_status: string;
  destination_id: string;
  destination_label: string;
  identifier_masked: string;
  created_at: string;
  completed_at?: string;
};

type Destination = {
  id: string;
  provider: string;
  kind: string;
  label: string;
  identifier_masked: string;
  created_at: string;
};

export type HandleInput = {
  method: string;
  path: string;
  search: URLSearchParams;
  headers: Record<string, string>;
  body: unknown;
};

export type HandleResult = {
  status: number;
  contentType: string;
  body: string;
  headers?: Record<string, string>;
};

type LedgerRequest = {
  id: string;
  box: "incoming" | "outgoing";
  amount_minor: number;
  currency: string;
  note?: string;
  status: "pending" | "paid" | "declined" | "cancelled" | "expired";
  expires_at: string;
  created_at: string;
  paid_transaction_id?: string;
  counterparty: Counterparty;
};

type SeedNotice = {
  id: string;
  topic: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  created_at: string;
  read_at?: string;
};

type SeedSession = {
  id: string;
  user_agent: string;
  ip: string;
  created_at: string;
  expires_at: string;
  current: boolean;
};

type MoneyMove = {
  fate: SimulatorFate;
  reads: number;
  /** Epoch ms after which a delayed move may settle. */
  readyAt: number;
  settled: boolean;
};

const DELAY_MS = 2_000;

/**
 * In-process stand-in for the Go API plus the provider simulator.
 * The browser still talks to Next; Playwright fulfills /v1 before the BFF.
 */
export class SeededLedger {
  private available = OPENING_BALANCE_MINOR;
  private history: HistoryItem[];
  private destinations: Destination[];
  private topups = new Map<string, { topup: TopUp; move: MoneyMove }>();
  private withdrawals = new Map<string, { withdrawal: Withdrawal; move: MoneyMove }>();
  private replays = new Map<string, HandleResult>();
  private requests: LedgerRequest[];
  private seq = HISTORY_COUNT;
  /** Selam's transaction PIN. A change sends old_pin; the first set sends password. */
  private pin: string = SEEDED_USER.pin;
  private pinFails = 0;
  private notices: SeedNotice[] = [
    {
      id: "00000000-0000-4000-8000-0000000000e1",
      topic: "transfer.completed",
      title: "Money received",
      body: `You received 12.00 ETB. Ref ${SEEDED_RECEIPT_REF}.`,
      data: { reference: SEEDED_RECEIPT_REF, amount_minor: 1200, currency: "ETB" },
      created_at: "2026-12-02T09:00:00Z",
    },
  ];
  private sessions: SeedSession[] = [
    {
      id: "00000000-0000-4000-8000-0000000000b1",
      user_agent: "Mozilla/5.0 Chrome/120",
      ip: "127.0.0.1",
      created_at: "2026-12-02T08:00:00Z",
      expires_at: "2026-12-09T08:00:00Z",
      current: true,
    },
    {
      id: "00000000-0000-4000-8000-0000000000b2",
      user_agent: "Mozilla/5.0 Firefox/121",
      ip: "196.188.0.12",
      created_at: "2026-11-20T08:00:00Z",
      expires_at: "2026-12-20T08:00:00Z",
      current: false,
    },
  ];

  constructor() {
    this.history = seedHistory(Date.now());
    this.requests = seedRequests(Date.now());
    this.destinations = [
      {
        id: DESTINATION_ID,
        provider: "telebirr",
        kind: "mobile_money",
        label: "My Telebirr",
        identifier_masked: "+2519•••0035",
        created_at: "2026-11-01T06:00:00Z",
      },
    ];
  }

  handle(input: HandleInput): HandleResult {
    const { method, path } = input;

    if (method === "POST" && path === "auth/login") return this.login(input.body);
    if (method === "POST" && path === "auth/refresh") return this.refresh(input.headers);
    if (method === "POST" && path === "auth/logout") {
      return json(200, { message: "Signed out" });
    }
    if (method === "PUT" && path === "me/pin") {
      if (!this.authed(input.headers)) return unauthorized();
      return this.changePin(input.body);
    }

    if (!this.authed(input.headers)) return unauthorized();

    if (method === "GET" && path === "wallets") return json(200, { wallets: [this.wallet()] });
    if (method === "GET" && path === "me") return json(200, this.me());
    if (method === "GET" && path === "recipients/lookup") return this.lookup(input.search);
    if (method === "POST" && path === "transfers/preview") return this.preview(input.body);
    if (method === "POST" && path === "transfers") return this.transfer(input);
    if (method === "POST" && path === "topups") return this.createTopUp(input);
    if (method === "GET" && path.startsWith("topups/")) return this.readTopUp(path.slice("topups/".length));
    if (method === "GET" && path === "payout-destinations") {
      return json(200, { items: this.destinations });
    }
    if (method === "POST" && path === "payout-destinations") return this.createDestination(input.body);
    if (method === "POST" && path === "withdrawals") return this.createWithdrawal(input);
    if (method === "GET" && path.startsWith("withdrawals/")) {
      return this.readWithdrawal(path.slice("withdrawals/".length));
    }
    if (method === "GET" && path === "transactions/export.csv") return this.exportCsv(input.search);
    if (method === "GET" && path.startsWith("transactions/")) {
      return this.receipt(decodeURIComponent(path.slice("transactions/".length)));
    }
    if (method === "GET" && path === "transactions") return this.listTransactions(input.search);
    if (method === "GET" && path === "requests") return this.listRequests(input.search);
    if (method === "POST" && path === "requests") return this.createRequest(input.body);
    const requestAction = /^requests\/([^/]+)\/(pay|decline|cancel)$/.exec(path);
    if (requestAction && method === "POST") {
      const id = decodeURIComponent(requestAction[1] ?? "");
      const action = requestAction[2];
      if (action === "pay") return this.payRequest(id, input);
      if (action === "decline") return this.declineRequest(id);
      if (action === "cancel") return this.cancelRequest(id);
    }
    if (method === "GET" && path === "notifications") return this.listNotices();
    const noticeRead = /^notifications\/([^/]+)\/read$/.exec(path);
    if (method === "POST" && noticeRead) {
      return this.markNotice(decodeURIComponent(noticeRead[1] ?? ""));
    }
    if (method === "GET" && path === "me/sessions") return this.listSessions();
    if (method === "DELETE" && path.startsWith("me/sessions/")) {
      return this.revokeSession(decodeURIComponent(path.slice("me/sessions/".length)));
    }

    return problem(404, "not_found", `No e2e route for ${method} ${path}`);
  }

  private changePin(body: unknown): HandleResult {
    const rec = record(body);
    const next = str(rec.pin);
    if (!/^\d{4}$/.test(next)) {
      return problem(422, "validation_failed", "PIN must be 4 digits.");
    }
    const old = str(rec.old_pin);
    const password = str(rec.password);
    if (old) {
      if (this.pinFails >= 5) {
        return problem(403, "pin_locked", "Too many wrong PINs. Changing it is paused until the lock lifts.");
      }
      if (old !== this.pin) {
        this.pinFails += 1;
        if (this.pinFails >= 5) {
          return problem(403, "pin_locked", "Too many wrong PINs. Changing it is paused until the lock lifts.");
        }
        return problem(401, "invalid_pin", "That PIN is wrong.", {
          tries_remaining: 5 - this.pinFails,
        });
      }
      if (old === next) {
        return problem(422, "validation_failed", "New PIN must be different from the current PIN.");
      }
      this.pin = next;
      this.pinFails = 0;
      return json(200, { message: "PIN changed." });
    }
    if (password) {
      this.pin = next;
      return json(200, { message: "PIN saved" });
    }
    return problem(422, "validation_failed", "Current PIN is required to change PIN.");
  }

  private listNotices(): HandleResult {
    return json(200, {
      items: this.notices.map((notice) => ({
        id: notice.id,
        topic: notice.topic,
        title: notice.title,
        body: notice.body,
        data: notice.data,
        created_at: notice.created_at,
        ...(notice.read_at ? { read_at: notice.read_at } : {}),
      })),
      unread_count: this.notices.filter((notice) => !notice.read_at).length,
    });
  }

  private markNotice(id: string): HandleResult {
    const notice = this.notices.find((item) => item.id === id);
    if (!notice) return problem(404, "not_found", "Notification not found.");
    if (!notice.read_at) notice.read_at = new Date().toISOString();
    return json(200, {
      id: notice.id,
      topic: notice.topic,
      title: notice.title,
      body: notice.body,
      data: notice.data,
      created_at: notice.created_at,
      read_at: notice.read_at,
    });
  }

  private listSessions(): HandleResult {
    return json(200, { sessions: this.sessions });
  }

  private revokeSession(id: string): HandleResult {
    const index = this.sessions.findIndex((session) => session.id === id);
    if (index < 0) return problem(404, "not_found", "Session not found.");
    this.sessions.splice(index, 1);
    return { status: 204, contentType: "text/plain", body: "" };
  }

  private login(body: unknown): HandleResult {
    const rec = record(body);
    if (str(rec.phone) !== SEEDED_USER.phone || str(rec.password) !== SEEDED_USER.password) {
      return problem(401, "unauthorized", "Phone or password does not match.");
    }
    return json(
      200,
      {
        access_token: ACCESS_TOKEN,
        token_type: "Bearer",
        expires_in: 900,
      },
      {
        "set-cookie": `${REFRESH_COOKIE}=${REFRESH_VALUE}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
      },
    );
  }

  private refresh(headers: Record<string, string>): HandleResult {
    const cookie = headers.cookie ?? "";
    const ok = cookie.split(";").some((part) => part.trim() === `${REFRESH_COOKIE}=${REFRESH_VALUE}`);
    if (!ok) return unauthorized();
    return json(200, {
      access_token: ACCESS_TOKEN,
      token_type: "Bearer",
      expires_in: 900,
    });
  }

  private authed(headers: Record<string, string>): boolean {
    return (headers.authorization ?? "") === `Bearer ${ACCESS_TOKEN}`;
  }

  private wallet() {
    return {
      id: WALLET_ID,
      currency: "ETB",
      status: "active",
      freeze_mode: "none",
      ledger_balance_minor: this.available,
      available_balance_minor: this.available,
      held_minor: 0,
    };
  }

  private me() {
    const daily = 10_000_000;
    return {
      id: SEEDED_USER.id,
      phone: SEEDED_USER.phone,
      handle: SEEDED_USER.handle,
      display_name: SEEDED_USER.displayName,
      kyc_tier: 1,
      status: "active",
      phone_verified_at: "2026-11-01T06:00:00Z",
      created_at: "2026-11-01T06:00:00Z",
      updated_at: "2026-11-01T06:00:00Z",
      limits: {
        tier: 1,
        caps: {
          max_balance_minor: 50_000_000,
          per_txn_minor: 5_000_000,
          daily_minor: daily,
          monthly_minor: 50_000_000,
          can_withdraw: true,
        },
        balance_minor: this.available,
        daily_used_minor: 0,
        monthly_used_minor: 0,
        daily_remaining_minor: daily,
        monthly_remaining_minor: 50_000_000,
        balance_remaining_minor: 50_000_000 - this.available,
      },
    };
  }

  private lookup(search: URLSearchParams): HandleResult {
    const q = (search.get("q") ?? "").trim().toLowerCase().replace(/^@/, "");
    const phone = RECIPIENT.phone.toLowerCase();
    if (q === phone || q === RECIPIENT.handle) {
      return json(200, {
        id: RECIPIENT.id,
        display_name: RECIPIENT.displayName,
        handle: RECIPIENT.handle,
        phone_masked: RECIPIENT.phoneMasked,
      });
    }
    return problem(404, "not_found", "Check the phone number or @handle and search again.");
  }

  private preview(body: unknown): HandleResult {
    const rec = record(body);
    const amount = num(rec.amount_minor);
    if (amount <= 0) return problem(422, "validation_failed", "Amount must be positive.");
    return json(200, {
      amount_minor: amount,
      fee_minor: TRANSFER_FEE_MINOR,
      total_debit_minor: amount + TRANSFER_FEE_MINOR,
      currency: "ETB",
      recipient: {
        display_name: RECIPIENT.displayName,
        handle: RECIPIENT.handle,
        phone_masked: RECIPIENT.phoneMasked,
      },
    });
  }

  private transfer(input: HandleInput): HandleResult {
    const key = input.headers["idempotency-key"] ?? "";
    if (!key) return problem(400, "idempotency_key_required", "The send did not include an attempt id.");
    const prior = this.replays.get(key);
    if (prior) return prior;

    const rec = record(input.body);
    if (str(rec.pin) !== SEEDED_USER.pin) {
      return problem(401, "invalid_pin", "That PIN is wrong.", { tries_remaining: 2 });
    }
    const amount = num(rec.amount_minor);
    const fee = num(rec.expected_fee_minor);
    if (fee !== TRANSFER_FEE_MINOR) {
      return problem(409, "fee_changed", "The quote no longer matches.");
    }
    const total = amount + fee;
    if (total > this.available) {
      return problem(422, "insufficient_funds", "Your available balance does not cover the amount plus the fee.");
    }

    this.available -= total;
    const item = this.pushHistory({
      kind: "p2p",
      status: "completed",
      amount,
      fee,
      direction: "out",
      signed: -amount,
      counterparty: {
        display_name: RECIPIENT.displayName,
        handle: RECIPIENT.handle,
        phone_masked: RECIPIENT.phoneMasked,
      },
      ...(str(rec.note) ? { note: str(rec.note) } : {}),
    });
    const result = json(201, {
      transaction: {
        id: item.id,
        reference: item.reference,
        kind: item.kind,
        status: item.status,
        amount_minor: amount,
        fee_minor: fee,
        currency: "ETB",
        note: item.note,
        from_wallet_id: WALLET_ID,
        to_wallet_id: RECIPIENT.id,
        created_at: item.created_at,
        completed_at: item.created_at,
        idempotency_key: key,
      },
    });
    this.replays.set(key, result);
    return result;
  }

  private createTopUp(input: HandleInput): HandleResult {
    const key = input.headers["idempotency-key"] ?? "";
    if (!key) return problem(400, "idempotency_key_required", "The top-up did not include an attempt id.");
    const prior = this.replays.get(key);
    if (prior) return prior;

    const rec = record(input.body);
    const amount = num(rec.amount_minor);
    const provider = str(rec.provider) || "simulator";
    const fate = simulatorFate(amount);
    const now = new Date().toISOString();
    const id = nextId(this.bump());
    const topup: TopUp = {
      id,
      reference: `TU${String(this.seq).padStart(6, "0")}`,
      kind: "top_up",
      status: "pending",
      amount_minor: amount,
      fee_minor: 0,
      currency: "ETB",
      to_wallet_id: WALLET_ID,
      provider,
      provider_ref: `sim_${amount}`,
      provider_status: fate === "clear" ? "succeeded" : "pending",
      created_at: now,
    };
    const move: MoneyMove = {
      fate,
      reads: 0,
      readyAt: Date.now() + (fate === "delay" ? DELAY_MS : 0),
      settled: false,
    };
    this.settleTopUp(topup, move);
    this.topups.set(id, { topup, move });
    const result = json(201, {
      top_up: topup,
      checkout: {
        provider,
        provider_ref: topup.provider_ref,
        status: topup.status,
      },
    });
    this.replays.set(key, result);
    return result;
  }

  private readTopUp(id: string): HandleResult {
    const row = this.topups.get(id);
    if (!row) return problem(404, "not_found", "That top-up is not on your account.");
    row.move.reads += 1;
    this.settleTopUp(row.topup, row.move);
    return json(200, row.topup);
  }

  private settleTopUp(topup: TopUp, move: MoneyMove) {
    if (move.settled || move.fate === "silent") return;
    if (move.fate === "delay" && Date.now() < move.readyAt) return;
    move.settled = true;
    if (move.fate === "decline") {
      topup.status = "failed";
      topup.provider_status = "failed";
      return;
    }
    topup.status = "completed";
    topup.provider_status = "succeeded";
    topup.completed_at = new Date().toISOString();
    this.available += topup.amount_minor;
    this.pushHistory({
      kind: "top_up",
      status: "completed",
      amount: topup.amount_minor,
      fee: 0,
      direction: "in",
      signed: topup.amount_minor,
      reference: topup.reference,
      id: topup.id,
    });
  }

  private createDestination(body: unknown): HandleResult {
    const rec = record(body);
    const identifier = str(rec.identifier);
    if (!identifier) return problem(422, "validation_failed", "Phone or account is required.");
    const created: Destination = {
      id: nextId(this.bump()),
      provider: str(rec.provider) || "telebirr",
      kind: str(rec.kind) || "mobile_money",
      label: str(rec.label) || "New destination",
      identifier_masked: maskIdentifier(identifier),
      created_at: new Date().toISOString(),
    };
    this.destinations = [created, ...this.destinations];
    return json(201, created);
  }

  private createWithdrawal(input: HandleInput): HandleResult {
    const key = input.headers["idempotency-key"] ?? "";
    if (!key) return problem(400, "idempotency_key_required", "The cash-out did not include an attempt id.");
    const prior = this.replays.get(key);
    if (prior) return prior;

    const rec = record(input.body);
    if (str(rec.pin) !== SEEDED_USER.pin) {
      return problem(401, "invalid_pin", "That PIN is wrong.", { tries_remaining: 2 });
    }
    const destination = this.destinations.find((item) => item.id === str(rec.destination_id));
    if (!destination) return problem(404, "not_found", "That destination is not on your account.");

    const amount = num(rec.amount_minor);
    const fee = num(rec.expected_fee_minor);
    if (fee !== 0) return problem(409, "fee_changed", "fee is now 0");
    if (amount + fee > this.available) {
      return problem(422, "insufficient_funds", "Your available balance does not cover the cash-out.");
    }

    const fate = simulatorFate(amount);
    const now = new Date().toISOString();
    const id = nextId(this.bump());
    const withdrawal: Withdrawal = {
      id,
      reference: `CO${String(this.seq).padStart(6, "0")}`,
      kind: "cash_out",
      status: "processing",
      amount_minor: amount,
      fee_minor: fee,
      currency: "ETB",
      from_wallet_id: WALLET_ID,
      provider: destination.provider,
      provider_ref: `sim_${amount}`,
      provider_status: "pending",
      destination_id: destination.id,
      destination_label: destination.label,
      identifier_masked: destination.identifier_masked,
      created_at: now,
    };
    const move: MoneyMove = {
      fate,
      reads: 0,
      readyAt: Date.now() + (fate === "delay" ? DELAY_MS : 0),
      settled: false,
    };
    this.settleWithdrawal(withdrawal, move);
    this.withdrawals.set(id, { withdrawal, move });
    const result = json(201, withdrawal);
    this.replays.set(key, result);
    return result;
  }

  private readWithdrawal(id: string): HandleResult {
    const row = this.withdrawals.get(id);
    if (!row) return problem(404, "not_found", "That cash-out is not on your account.");
    row.move.reads += 1;
    this.settleWithdrawal(row.withdrawal, row.move);
    return json(200, row.withdrawal);
  }

  private settleWithdrawal(withdrawal: Withdrawal, move: MoneyMove) {
    if (move.settled || move.fate === "silent") return;
    if (move.fate === "delay" && Date.now() < move.readyAt) return;
    move.settled = true;
    if (move.fate === "decline") {
      withdrawal.status = "failed";
      withdrawal.provider_status = "failed";
      withdrawal.completed_at = new Date().toISOString();
      return;
    }
    withdrawal.status = "completed";
    withdrawal.provider_status = "succeeded";
    withdrawal.completed_at = new Date().toISOString();
    this.available -= withdrawal.amount_minor + withdrawal.fee_minor;
    this.pushHistory({
      kind: "cash_out",
      status: "completed",
      amount: withdrawal.amount_minor,
      fee: withdrawal.fee_minor,
      direction: "out",
      signed: -withdrawal.amount_minor,
      reference: withdrawal.reference,
      id: withdrawal.id,
      counterparty: { display_name: withdrawal.destination_label },
    });
  }

  private listTransactions(search: URLSearchParams): HandleResult {
    const filtered = this.filterHistory(search);
    const offset = Number(search.get("cursor") ?? "0") || 0;
    const limit = Number(search.get("limit") ?? String(HISTORY_PAGE_SIZE)) || HISTORY_PAGE_SIZE;
    const items = filtered.slice(offset, offset + limit);
    const next = offset + limit < filtered.length ? String(offset + limit) : undefined;
    return json(200, next ? { items, next_cursor: next } : { items });
  }

  private receipt(reference: string): HandleResult {
    const item = this.history.find((row) => row.reference === reference);
    if (!item) return problem(404, "not_found", "That reference is not on your account.");
    return json(200, {
      reference: item.reference,
      created_at: item.created_at,
      created_at_addis: addisLabel(item.created_at),
      amount_minor: item.amount_minor,
      fee_minor: item.fee_minor,
      currency: item.currency,
      status: item.status,
      kind: item.kind,
      note: item.note,
      direction: item.direction,
      counterparty: item.counterparty,
      balance_after_minor: this.available,
    });
  }

  private exportCsv(search: URLSearchParams): HandleResult {
    const rows = this.filterHistory(search);
    const lines = [
      "reference,kind,status,direction,amount_minor,currency,counterparty",
      ...rows.map((item) =>
        [
          item.reference,
          item.kind,
          item.status,
          item.direction,
          String(item.amount_minor),
          item.currency,
          csvCell(item.counterparty?.display_name ?? ""),
        ].join(","),
      ),
    ];
    return {
      status: 200,
      contentType: "text/csv; charset=utf-8",
      body: lines.join("\n"),
      headers: {
        "content-disposition": 'attachment; filename="twofold-statement.csv"',
      },
    };
  }

  private filterHistory(search: URLSearchParams): HistoryItem[] {
    const kind = search.get("kind");
    const status = search.get("status");
    const from = search.get("from");
    const to = search.get("to");
    return this.history.filter((item) => {
      if (kind && item.kind !== kind) return false;
      if (status && item.status !== status) return false;
      if (from && item.created_at < from) return false;
      if (to && item.created_at >= to) return false;
      return true;
    });
  }

  private pushHistory(input: {
    kind: string;
    status: string;
    amount: number;
    fee: number;
    direction: HistoryItem["direction"];
    signed: number;
    counterparty?: Counterparty;
    note?: string;
    reference?: string;
    id?: string;
  }): HistoryItem {
    const n = input.id ? this.seq : this.bump();
    const item: HistoryItem = {
      id: input.id ?? nextId(n),
      reference: input.reference ?? ledgerRef(n),
      kind: input.kind,
      status: input.status,
      amount_minor: input.amount,
      fee_minor: input.fee,
      currency: "ETB",
      created_at: new Date().toISOString(),
      direction: input.direction,
      signed_amount_minor: input.signed,
      ...(input.counterparty ? { counterparty: input.counterparty } : {}),
      ...(input.note ? { note: input.note } : {}),
    };
    this.history = [item, ...this.history];
    return item;
  }

  private bump(): number {
    this.seq += 1;
    return this.seq;
  }

  private listRequests(search: URLSearchParams): HandleResult {
    const box = search.get("box") === "outgoing" ? "outgoing" : "incoming";
    const items = this.requests.filter((row) => row.box === box).map(toRequestView);
    return json(200, { items });
  }

  private createRequest(body: unknown): HandleResult {
    const rec = record(body);
    const payer = str(rec.payer).trim().toLowerCase().replace(/^@/, "");
    const self = payer === SEEDED_USER.phone.toLowerCase() || payer === SEEDED_USER.handle;
    if (self) {
      return problem(422, "validation_failed", "You cannot request money from yourself.");
    }
    const known = payer === RECIPIENT.phone.toLowerCase() || payer === RECIPIENT.handle;
    if (!known) return problem(404, "not_found", "Check the phone number or @handle and search again.");
    const amount = num(rec.amount_minor);
    if (amount <= 0) return problem(422, "validation_failed", "Amount must be positive.");
    const now = new Date();
    const row: LedgerRequest = {
      id: nextId(this.bump()),
      box: "outgoing",
      amount_minor: amount,
      currency: "ETB",
      status: "pending",
      expires_at: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      created_at: now.toISOString(),
      counterparty: {
        display_name: RECIPIENT.displayName,
        handle: RECIPIENT.handle,
        phone_masked: RECIPIENT.phoneMasked,
      },
      ...(str(rec.note) ? { note: str(rec.note) } : {}),
    };
    this.requests = [row, ...this.requests];
    return json(201, toRequestView(row));
  }

  private payRequest(id: string, input: HandleInput): HandleResult {
    const key = input.headers["idempotency-key"] ?? "";
    if (!key) return problem(400, "idempotency_key_required", "The send did not include an attempt id.");
    const prior = this.replays.get(key);
    if (prior) return prior;

    const row = this.requests.find((item) => item.id === id && item.box === "incoming");
    if (!row) return problem(404, "not_found", "This request is not in your inbox or outbox.");
    if (row.status !== "pending") {
      return problem(409, "request_not_pending", "This money request is no longer pending.");
    }

    const rec = record(input.body);
    if (str(rec.pin) !== SEEDED_USER.pin) {
      return problem(401, "invalid_pin", "That PIN is wrong.", { tries_remaining: 2 });
    }
    const fee = num(rec.expected_fee_minor);
    if (fee !== TRANSFER_FEE_MINOR) {
      return problem(
        409,
        "fee_changed",
        `Fee changed: you expected ${fee} minor units but the fee is now ${TRANSFER_FEE_MINOR}.`,
      );
    }
    const total = row.amount_minor + fee;
    if (total > this.available) {
      return problem(422, "insufficient_funds", "Your available balance does not cover the amount plus the fee.");
    }

    this.available -= total;
    const item = this.pushHistory({
      kind: "p2p",
      status: "completed",
      amount: row.amount_minor,
      fee,
      direction: "out",
      signed: -row.amount_minor,
      counterparty: row.counterparty,
      ...(row.note ? { note: row.note } : {}),
    });
    row.status = "paid";
    row.paid_transaction_id = item.id;
    const result = json(200, {
      request: toRequestView(row),
      transaction: {
        id: item.id,
        reference: item.reference,
        kind: item.kind,
        status: item.status,
        amount_minor: row.amount_minor,
        fee_minor: fee,
        currency: "ETB",
        from_wallet_id: WALLET_ID,
        to_wallet_id: RECIPIENT.id,
        created_at: item.created_at,
        completed_at: item.created_at,
        idempotency_key: key,
      },
    });
    this.replays.set(key, result);
    return result;
  }

  private declineRequest(id: string): HandleResult {
    const row = this.requests.find((item) => item.id === id && item.box === "incoming");
    if (!row) return problem(404, "not_found", "This request is not in your inbox or outbox.");
    if (row.status !== "pending") {
      return problem(409, "request_not_pending", "This money request is no longer pending.");
    }
    row.status = "declined";
    return json(200, toRequestView(row));
  }

  private cancelRequest(id: string): HandleResult {
    const row = this.requests.find((item) => item.id === id && item.box === "outgoing");
    if (!row) return problem(404, "not_found", "This request is not in your inbox or outbox.");
    if (row.status !== "pending") {
      return problem(409, "request_not_pending", "This money request is no longer pending.");
    }
    row.status = "cancelled";
    return json(200, toRequestView(row));
  }
}

function toRequestView(row: LedgerRequest) {
  return {
    id: row.id,
    amount_minor: row.amount_minor,
    currency: row.currency,
    status: row.status,
    expires_at: row.expires_at,
    created_at: row.created_at,
    counterparty: row.counterparty,
    ...(row.note ? { note: row.note } : {}),
    ...(row.paid_transaction_id ? { paid_transaction_id: row.paid_transaction_id } : {}),
  };
}

function seedRequests(now: number): LedgerRequest[] {
  return [
    {
      id: "00000000-0000-4000-8000-0000000000b1",
      box: "incoming",
      amount_minor: 2_000,
      currency: "ETB",
      note: "Coffee",
      status: "pending",
      expires_at: new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString(),
      created_at: new Date(now).toISOString(),
      counterparty: {
        display_name: RECIPIENT.displayName,
        handle: RECIPIENT.handle,
        phone_masked: RECIPIENT.phoneMasked,
      },
    },
  ];
}

function seedHistory(now: number): HistoryItem[] {
  const items: HistoryItem[] = [];
  for (let i = 0; i < HISTORY_COUNT; i += 1) {
    const n = HISTORY_COUNT - i;
    const oldest = i === HISTORY_COUNT - 1;
    const kind = oldest ? "p2p" : (["p2p", "top_up", "cash_out"] as const)[i % 3]!;
    const amount = 1_000 + n * 100;
    const out = kind !== "top_up";
    const name = oldest ? PAGE_TWO_NAME : RECIPIENT.displayName;
    const counterparty: Counterparty | undefined =
      kind === "p2p"
        ? {
            display_name: name,
            handle: oldest ? "hirut" : RECIPIENT.handle,
            phone_masked: oldest ? "+2519•••0001" : RECIPIENT.phoneMasked,
          }
        : undefined;
    items.push({
      id: nextId(n),
      reference: `TF${String(n).padStart(6, "0")}`,
      kind,
      status: "completed",
      amount_minor: amount,
      fee_minor: kind === "p2p" ? TRANSFER_FEE_MINOR : 0,
      currency: "ETB",
      created_at: new Date(now - i * 20 * 60 * 60 * 1000).toISOString(),
      direction: out ? "out" : "in",
      signed_amount_minor: out ? -amount : amount,
      ...(counterparty ? { counterparty } : {}),
    });
  }
  if (items[0]?.reference !== SEEDED_RECEIPT_REF) {
    throw new Error(`seeded receipt drift: ${items[0]?.reference}`);
  }
  return items;
}

/** Send's done step only keeps references shaped TF-XXXX-XXXX. */
function ledgerRef(n: number): string {
  const hex = n.toString(16).toUpperCase().padStart(8, "0");
  return `TF-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

function nextId(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function maskIdentifier(value: string): string {
  const tail = value.slice(-4);
  return `••••${tail}`;
}

function addisLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Addis_Ababa",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

function record(body: unknown): Record<string, unknown> {
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function json(status: number, body: unknown, headers?: Record<string, string>): HandleResult {
  return {
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
    ...(headers ? { headers } : {}),
  };
}

function problem(
  status: number,
  code: string,
  detail: string,
  extra?: Record<string, unknown>,
): HandleResult {
  return {
    status,
    contentType: "application/problem+json",
    body: JSON.stringify({
      type: `https://twofold.dev/errors/${code}`,
      title: code,
      status,
      detail,
      code,
      ...extra,
    }),
  };
}

function unauthorized(): HandleResult {
  return problem(401, "unauthorized", "Sign in to continue.");
}
