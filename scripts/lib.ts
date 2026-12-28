import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Address, Keypair, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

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

export interface LedgerFact {
  ledger: number;
  to: string;
  amount: bigint;
  id: bigint | undefined;
}

/**
 * What the ledger recorded, read with nothing of Sluice's: from the transfer
 * event itself, or from Horizon once the RPC server has let the event go, which
 * it does after about a week.
 */
export async function recorded(hash: string): Promise<LedgerFact> {
  const tx = await new rpc.Server(RPC).getTransaction(hash);
  if (tx.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return recordedByHorizon(hash);
  if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`${hash} is ${tx.status}`);
  for (const event of tx.events.contractEventsXdr.flat()) {
    const [kind, , to] = event.body.value.topics.map((topic) => scValToNative(topic) as unknown);
    if (kind !== "transfer") continue;
    const data = scValToNative(event.body.value.data) as bigint | { amount: bigint; to_muxed_id: bigint };
    return typeof data === "bigint"
      ? { ledger: tx.ledger, to: String(to), amount: data, id: undefined }
      : { ledger: tx.ledger, to: String(to), amount: data.amount, id: data.to_muxed_id };
  }
  throw new Error(`${hash} has no transfer event`);
}

/** Whether a transaction is on the network now, and succeeded. */
export async function onHorizon(hash: string): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    // A dropped connection is worth another try, like any other missing answer.
    const response = await fetch(`${HORIZON}/transactions/${hash}`).catch(() => undefined);
    if (response?.ok) return ((await response.json()) as { successful: boolean }).successful;
    if (response?.status === 404 && attempt >= 2) return false;
    await sleep(1_500);
  }
  // No answer is not the same as "not found".
  throw new Error(`Horizon did not answer for ${hash}`);
}

async function horizon(path: string): Promise<Json> {
  return until(`Horizon to answer ${path}`, async () => {
    const response = await fetch(`${HORIZON}${path}`);
    return response.ok && ((await response.json()) as Json);
  }, 20_000);
}

/** The same facts from Horizon, which keeps them for as long as the network lasts. */
export async function recordedByHorizon(hash: string): Promise<LedgerFact> {
  const [{ ledger }, operations] = await Promise.all([horizon(`/transactions/${hash}`), horizon(`/transactions/${hash}/operations`)]);
  const operation = operations._embedded.records[0];
  const change = operation.type === "payment" ? operation : operation.asset_balance_changes?.find((entry: Json) => entry.type === "transfer");
  if (!change) {
    // A custom token's transfer changes no asset balance, so Horizon does not
    // describe it. What was signed, and succeeded, is the best record left.
    const [, to, amount] = (await signedTransfer(hash)).map((value) => scValToNative(value) as unknown);
    return { ledger, to: String(to), amount: amount as bigint, id: undefined };
  }
  const id = operation.type === "payment" ? change.to_muxed_id : change.destination_muxed_id;
  return { ledger, to: change.to, amount: BigInt(change.amount.replace(".", "")), id: id === undefined ? undefined : BigInt(id) };
}

async function signedTransfer(hash: string): Promise<xdr.ScVal[]> {
  const { envelope_xdr, successful } = await horizon(`/transactions/${hash}`);
  if (!successful) throw new Error(`${hash} did not succeed`);
  const envelope = xdr.TransactionEnvelope.fromXDR(envelope_xdr, "base64");
  const body = envelope.type === "envelopeTypeTx" ? envelope.v1.tx.operations[0]?.body : undefined;
  if (body?.type !== "invokeHostFunction" || body.invokeHostFunctionOp.hostFunction.type !== "hostFunctionTypeInvokeContract") {
    throw new Error(`${hash} is not a contract transfer`);
  }
  return [...body.invokeHostFunctionOp.hostFunction.invokeContract.args];
}

/** The recipient exactly as it was signed, `W…` included, from the transaction's own bytes. */
export async function signedRecipient(hash: string): Promise<string> {
  return Address.fromScVal((await signedTransfer(hash))[1]!).toString();
}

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
