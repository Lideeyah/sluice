import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import type { DestinationClass, MemoInput, Route } from "@sluice/core";
import type { ApiProblem } from "./errors.js";
import { assertTransition, type State } from "./states.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS operators (
  id          INTEGER PRIMARY KEY,
  public_key  TEXT NOT NULL UNIQUE,
  network     TEXT NOT NULL,
  funded_at   TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id                TEXT PRIMARY KEY,
  operator_id       INTEGER NOT NULL REFERENCES operators(id),
  state             TEXT NOT NULL CHECK (state IN
    ('draft','planned','simulated','submitting','pending','settled','blocked','failed')),
  destination       TEXT NOT NULL,
  destination_class TEXT NOT NULL CHECK (destination_class IN ('classic','muxed','contract','muxed-contract')),
  destination_base  TEXT NOT NULL,
  destination_id    TEXT,
  asset             TEXT NOT NULL,
  asset_code        TEXT NOT NULL,
  asset_decimals    INTEGER NOT NULL,
  asset_contract    TEXT NOT NULL,
  amount            TEXT NOT NULL,
  memo              TEXT,
  fallback          TEXT,
  route             TEXT NOT NULL,
  plan              TEXT,
  simulation        TEXT,
  problem           TEXT,
  hash              TEXT,
  ledger            INTEGER,
  closed_at         TEXT,
  fee_charged       TEXT,
  to_muxed_id       TEXT,
  event             TEXT,
  credit_state      TEXT CHECK (credit_state IN ('due','credited')),
  credit_hash       TEXT,
  credit_balance    TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  -- A withdrawal is settled exactly when the ledger evidence for it is stored.
  CHECK (state <> 'settled' OR (hash IS NOT NULL AND ledger IS NOT NULL AND event IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS withdrawals_by_state ON withdrawals(state);

CREATE TABLE IF NOT EXISTS attempts (
  id            INTEGER PRIMARY KEY,
  withdrawal_id TEXT NOT NULL REFERENCES withdrawals(id),
  number        INTEGER NOT NULL,
  hash          TEXT NOT NULL UNIQUE,
  envelope      TEXT NOT NULL,
  valid_until   INTEGER NOT NULL,
  outcome       TEXT NOT NULL CHECK (outcome IN ('open','settled','failed')),
  problem       TEXT,
  created_at    TEXT NOT NULL,
  closed_at     TEXT,
  UNIQUE (withdrawal_id, number)
);
-- One open attempt per withdrawal, enforced by the database as well as the code.
CREATE UNIQUE INDEX IF NOT EXISTS one_open_attempt ON attempts(withdrawal_id) WHERE outcome = 'open';

CREATE TABLE IF NOT EXISTS events (
  id            INTEGER PRIMARY KEY,
  withdrawal_id TEXT NOT NULL REFERENCES withdrawals(id),
  kind          TEXT NOT NULL,
  from_state    TEXT,
  to_state      TEXT,
  detail        TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_by_withdrawal ON events(withdrawal_id);

CREATE TABLE IF NOT EXISTS idempotency (
  scope         TEXT NOT NULL,
  key           TEXT NOT NULL,
  fingerprint   TEXT NOT NULL,
  withdrawal_id TEXT NOT NULL REFERENCES withdrawals(id),
  created_at    TEXT NOT NULL,
  PRIMARY KEY (scope, key)
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** Row shape. Large integers are kept as decimal text so nothing rounds them. */
export interface WithdrawalRow {
  id: string;
  operator_id: number;
  state: State;
  destination: string;
  destination_class: DestinationClass;
  destination_base: string;
  destination_id: string | null;
  asset: string;
  asset_code: string;
  asset_decimals: number;
  asset_contract: string;
  amount: string;
  memo: string | null;
  fallback: string | null;
  route: Route;
  plan: string | null;
  simulation: string | null;
  problem: string | null;
  hash: string | null;
  ledger: number | null;
  closed_at: string | null;
  fee_charged: string | null;
  to_muxed_id: string | null;
  event: string | null;
  credit_state: "due" | "credited" | null;
  credit_hash: string | null;
  credit_balance: string | null;
  created_at: string;
  updated_at: string;
}

export interface AttemptRow {
  id: number;
  withdrawal_id: string;
  number: number;
  hash: string;
  envelope: string;
  valid_until: number;
  outcome: "open" | "settled" | "failed";
  problem: string | null;
  created_at: string;
  closed_at: string | null;
}

export interface EventRow {
  id: number;
  withdrawal_id: string;
  kind: string;
  from_state: State | null;
  to_state: State | null;
  detail: string | null;
  created_at: string;
}

export interface OperatorRow {
  id: number;
  public_key: string;
  network: string;
  funded_at: string | null;
  created_at: string;
}

export type NewWithdrawal = Pick<
  WithdrawalRow,
  | "operator_id"
  | "destination"
  | "destination_class"
  | "destination_base"
  | "destination_id"
  | "asset"
  | "asset_code"
  | "asset_decimals"
  | "asset_contract"
  | "amount"
  | "fallback"
> & { memo: MemoInput | undefined };

type Changes = Partial<Omit<WithdrawalRow, "id" | "state" | "created_at" | "updated_at">>;

/** JSON with 64-bit and 128-bit integers written as strings. */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
}

const now = () => new Date().toISOString();

export class Store {
  readonly #db: Database.Database;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.#db = new Database(path);
    this.#db.pragma("journal_mode = WAL");
    this.#db.pragma("synchronous = FULL");
    this.#db.pragma("foreign_keys = ON");
    this.#db.exec(SCHEMA);
  }

  close(): void {
    this.#db.close();
  }

  /** Runs everything inside or nothing. */
  atomically<T>(work: () => T): T {
    return this.#db.transaction(work).immediate();
  }

  // Operators

  ensureOperator(publicKey: string, network: string): OperatorRow {
    this.#db
      .prepare("INSERT INTO operators (public_key, network, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
      .run(publicKey, network, now());
    return this.#db.prepare("SELECT * FROM operators WHERE public_key = ?").get(publicKey) as OperatorRow;
  }

  markFunded(operatorId: number): void {
    this.#db.prepare("UPDATE operators SET funded_at = COALESCE(funded_at, ?) WHERE id = ?").run(now(), operatorId);
  }

  // Withdrawals

  createWithdrawal(input: NewWithdrawal): WithdrawalRow {
    const id = `wd_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const at = now();
    this.#db
      .prepare(
        `INSERT INTO withdrawals
          (id, operator_id, state, destination, destination_class, destination_base, destination_id, asset,
           asset_code, asset_decimals, asset_contract, amount, memo, fallback, route, created_at, updated_at)
         VALUES
          (@id, @operator_id, 'draft', @destination, @destination_class, @destination_base, @destination_id, @asset,
           @asset_code, @asset_decimals, @asset_contract, @amount, @memo, @fallback, 'blocked', @at, @at)`,
      )
      .run({ ...input, id, at, memo: input.memo ? toJson(input.memo) : null });
    this.recordEvent(id, "created", { to: "draft" });
    return this.withdrawal(id)!;
  }

  withdrawal(id: string): WithdrawalRow | undefined {
    return this.#db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(id) as WithdrawalRow | undefined;
  }

  withdrawals(operatorId: number, filter: { state?: State | undefined; class?: DestinationClass | undefined } = {}): WithdrawalRow[] {
    return this.#db
      .prepare(
        `SELECT * FROM withdrawals
         WHERE operator_id = @operatorId
           AND (@state IS NULL OR state = @state)
           AND (@class IS NULL OR destination_class = @class)
         ORDER BY created_at DESC, rowid DESC LIMIT 500`,
      )
      .all({ operatorId, state: filter.state ?? null, class: filter.class ?? null }) as WithdrawalRow[];
  }

  /** Changes stored fields without changing state. */
  update(id: string, changes: Changes): void {
    const names = Object.keys(changes) as (keyof Changes)[];
    if (names.length === 0) return;
    const sets = names.map((name) => `${name} = @${name}`).join(", ");
    this.#db.prepare(`UPDATE withdrawals SET ${sets}, updated_at = @at WHERE id = @id`).run({ ...changes, id, at: now() });
  }

  /** The only way a withdrawal changes state. Illegal moves throw and write nothing. */
  transition(id: string, to: State, changes: Changes = {}, detail?: unknown): void {
    this.atomically(() => {
      const row = this.withdrawal(id);
      if (!row) throw new Error(`No withdrawal ${id}`);
      assertTransition(row.state, to);
      // Fields first: the settled state is only accepted once its evidence is stored.
      this.update(id, changes);
      this.#db.prepare("UPDATE withdrawals SET state = ?, updated_at = ? WHERE id = ?").run(to, now(), id);
      this.recordEvent(id, "state", { from: row.state, to, detail });
    });
  }

  // History

  recordEvent(id: string, kind: string, entry: { from?: State; to?: State; detail?: unknown } = {}): void {
    this.#db
      .prepare(
        "INSERT INTO events (withdrawal_id, kind, from_state, to_state, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(id, kind, entry.from ?? null, entry.to ?? null, entry.detail === undefined ? null : toJson(entry.detail), now());
  }

  events(id: string): EventRow[] {
    return this.#db.prepare("SELECT * FROM events WHERE withdrawal_id = ? ORDER BY id").all(id) as EventRow[];
  }

  // Attempts

  openAttempt(id: string, attempt: { hash: string; envelope: string; validUntil: number }): AttemptRow {
    const { next } = this.#db
      .prepare("SELECT COALESCE(MAX(number), 0) + 1 AS next FROM attempts WHERE withdrawal_id = ?")
      .get(id) as { next: number };
    this.#db
      .prepare(
        `INSERT INTO attempts (withdrawal_id, number, hash, envelope, valid_until, outcome, created_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?)`,
      )
      .run(id, next, attempt.hash, attempt.envelope, attempt.validUntil, now());
    return this.attempts(id).at(-1)!;
  }

  closeAttempt(attemptId: number, outcome: "settled" | "failed", problem?: ApiProblem): void {
    this.#db
      .prepare("UPDATE attempts SET outcome = ?, problem = ?, closed_at = ? WHERE id = ? AND outcome = 'open'")
      .run(outcome, problem ? toJson(problem) : null, now(), attemptId);
  }

  attempts(id: string): AttemptRow[] {
    return this.#db.prepare("SELECT * FROM attempts WHERE withdrawal_id = ? ORDER BY number").all(id) as AttemptRow[];
  }

  openAttempts(): AttemptRow[] {
    return this.#db.prepare("SELECT * FROM attempts WHERE outcome = 'open' ORDER BY id").all() as AttemptRow[];
  }

  creditsDue(): WithdrawalRow[] {
    return this.#db
      .prepare("SELECT * FROM withdrawals WHERE credit_state = 'due' ORDER BY ledger, rowid")
      .all() as WithdrawalRow[];
  }

  // Idempotency

  remembered(scope: string, key: string): { fingerprint: string; withdrawal_id: string } | undefined {
    return this.#db.prepare("SELECT * FROM idempotency WHERE scope = ? AND key = ?").get(scope, key) as
      | { fingerprint: string; withdrawal_id: string }
      | undefined;
  }

  remember(scope: string, key: string, fingerprint: string, withdrawalId: string): void {
    this.#db
      .prepare("INSERT INTO idempotency (scope, key, fingerprint, withdrawal_id, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(scope, key, fingerprint, withdrawalId, now());
  }

  // Settings

  setting<T>(key: string): T | undefined {
    const row = this.#db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    return row && (JSON.parse(row.value) as T);
  }

  setSetting(key: string, value: unknown): void {
    this.#db
      .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
      .run(key, toJson(value));
  }
}
