import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";

export const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
export const HORIZON = "https://horizon-testnet.stellar.org";
export const RPC = "https://soroban-testnet.stellar.org";

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until<T>(what: string, read: () => Promise<T | undefined | false>, timeoutMs = 90_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  for (;;) {
    try {
      const value = await read();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}${last ? `: ${String(last)}` : ""}`);
    await sleep(500);
  }
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

// Replies are asserted on field by field.
export type Json = any;

/** Talks to a running service the way any client would. */
export class Client {
  constructor(readonly url: string) {}

  async send(method: "GET" | "POST", path: string, body?: object, key?: string): Promise<{ status: number; body: Json; replayed: boolean }> {
    const response = await fetch(this.url + path, {
      method,
      headers: {
        ...(body ? { "content-type": "application/json" } : {}),
        ...(key ? { "idempotency-key": key } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json(), replayed: response.headers.get("idempotency-replayed") === "true" };
  }

  overview = async (): Promise<Json> => (await this.send("GET", "/api/operators/current")).body;
  read = async (id: string): Promise<Json> => (await this.send("GET", `/api/withdrawals/${id}`)).body;
  release = (id: string, key: string = randomUUID()) => this.send("POST", `/api/withdrawals/${id}/release`, undefined, key);

  ready(): Promise<Json> {
    return until(
      "the test account",
      async () => {
        const overview = await this.overview();
        return overview.setup.status === "ready" && overview;
      },
      240_000,
    );
  }

  async prepare(instruction: object): Promise<string> {
    const created = await this.send("POST", "/api/withdrawals", instruction, randomUUID());
    if (created.body.withdrawal?.state !== "planned") throw new Error(`Not planned: ${JSON.stringify(created.body.error ?? created.body.withdrawal.problem)}`);
    const { id } = created.body.withdrawal;
    const checked = await this.send("POST", `/api/withdrawals/${id}/dry-run`);
    if (checked.body.withdrawal?.state !== "simulated") throw new Error(`Dry run failed: ${JSON.stringify(checked.body)}`);
    return id;
  }

  /** Settled, and credited where the vault has something to credit. */
  finished(id: string): Promise<Json> {
    return until(`${id} to settle`, async () => {
      const { withdrawal } = await this.read(id);
      return withdrawal.state === "settled" && withdrawal.receipt.credit?.state !== "due" && withdrawal;
    });
  }

  async pay(instruction: object): Promise<Json> {
    const id = await this.prepare(instruction);
    const reply = await this.release(id);
    if (reply.status !== 202) throw new Error(`Release failed: ${JSON.stringify(reply.body)}`);
    return this.finished(id);
  }
}

export interface RunningService {
  client: Client;
  process: ChildProcess;
  database: string;
  stop: () => Promise<void>;
}

/** Starts the built service. Without `own`, it gets a new key and an empty database. */
export async function startService({ own = false } = {}): Promise<RunningService> {
  const port = await freePort();
  const database = own ? join(ROOT, "data/sluice.db") : join(mkdtempSync(join(tmpdir(), "sluice-")), "sluice.db");
  const child = spawn(process.execPath, ["packages/server/dist/main.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      SLUICE_PORT: String(port),
      ...(own ? {} : { SLUICE_DATABASE: database, SLUICE_OPERATOR_SECRET: Keypair.random().secret() }),
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const client = new Client(`http://localhost:${port}`);
  await until("the service", async () => (await client.send("GET", "/api/withdrawals")).status === 200, 20_000);
  return { client, process: child, database, stop: () => stopProcess(child) };
}

export function stopProcess(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
  });
}
