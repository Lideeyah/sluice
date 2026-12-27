import { existsSync, readFileSync } from "node:fs";
import { encodeMuxedContract, SluiceError, problem } from "@sluice/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { App } from "../src/app.js";
import { deriveKeys } from "../src/keys.js";
import { call, newConfig, newKey, openApp, until, type Reply } from "./helpers.js";

/**
 * Runs against Stellar testnet. Nothing is mocked: accounts are opened,
 * contracts are deployed and every hash asserted here is on the ledger.
 */
describe("live testnet", { timeout: 240_000 }, () => {
  const config = newConfig();
  let app: App;
  let overview: any;
  let asset: string;
  let points: string;
  const customer = () => encodeMuxedContract(overview.samples.vault, BigInt(Math.floor(Math.random() * 2 ** 48)));

  beforeAll(async () => {
    app = await openApp(config, true);
    overview = await until(async () => {
      const { body } = await call(app, "GET", "/api/operators/current");
      if (body.setup.status === "failed") throw new Error(body.setup.failure);
      return body.setup.status === "ready" && body;
    }, 200_000);
    asset = overview.assets[0].ref;
    points = overview.assets[2].ref;
  }, 240_000);
  afterAll(() => app.server.close());

  const create = async (body: object, key = newKey()): Promise<Reply> => call(app, "POST", "/api/withdrawals", body, key);
  const dryRun = (id: string) => call(app, "POST", `/api/withdrawals/${id}/dry-run`);
  const release = (id: string, key = newKey()) => call(app, "POST", `/api/withdrawals/${id}/release`, undefined, key);
  const read = async (id: string) => (await call(app, "GET", `/api/withdrawals/${id}`)).body;
  const settled = (id: string) =>
    until(async () => {
      const { withdrawal } = await read(id);
      if (withdrawal.state === "failed") throw new Error(JSON.stringify(withdrawal.problem));
      return withdrawal.state === "settled" && withdrawal;
    });
  const ready = async (body: object): Promise<string> => {
    const { id } = (await create(body)).body.withdrawal;
    expect((await dryRun(id)).body.withdrawal.state).toBe("simulated");
    return id;
  };
  const horizon = async (hash: string) => (await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`)).json();

  it("settles to every address class", async () => {
    const destinations = {
      classic: overview.samples.classic,
      muxed: overview.samples.muxed,
      contract: overview.samples.contract,
      "muxed-contract": customer(),
    };
    for (const [name, destination] of Object.entries(destinations)) {
      const id = await ready({ destination, asset, amount: "2.5" });
      const reply = await release(id);
      expect(reply.status).toBe(202);
      expect(reply.body.hash).toMatch(/^[0-9a-f]{64}$/);

      const withdrawal = await settled(id);
      expect(withdrawal.destination.class).toBe(name);
      expect(withdrawal.receipt.hash).toBe(reply.body.hash);
      expect(withdrawal.receipt.toMuxedId).toBe(withdrawal.destination.id);
      expect(withdrawal.receipt.event.amount).toBe("25000000");
      expect(await horizon(reply.body.hash)).toMatchObject({ successful: true, ledger: withdrawal.receipt.ledger });
    }
  });

  it("credits the customer in the vault, and nobody else", async () => {
    const number = 7_000_000_000_000n + BigInt(Date.now() % 1_000_000);
    const balance = async (id: bigint) =>
      (await call(app, "GET", `/api/demo/balance?asset=${app.service.demo.contracts.assetContract}&customer=${id}`)).body.units;
    const id = await ready({ destination: encodeMuxedContract(overview.samples.vault, number), asset, amount: "3" });
    await release(id);
    await settled(id);
    await until(async () => (await read(id)).withdrawal.receipt.credit.state === "credited");
    expect(await balance(number)).toBe("30000000");
    expect(await balance(number + 1n)).toBe("0");
    expect(await balance(number - 1n)).toBe("0");
  });

  it("submits once however many times a release is repeated", async () => {
    const id = await ready({ destination: customer(), asset, amount: "1" });
    const key = newKey();
    const together = await Promise.all([release(id, key), release(id, key), release(id, key)]);
    const withdrawal = await settled(id);
    const later = await release(id, key);
    expect(new Set([...together, later].map((reply) => reply.body.hash))).toEqual(new Set([withdrawal.hash]));
    expect([...together, later].filter((reply) => reply.headers["idempotency-replayed"] === "false")).toHaveLength(1);
    expect((await read(id)).history.attempts).toHaveLength(1);
    expect((await release(id)).body.error.code).toBe("ALREADY_SENT");
  });

  it("creates once however many times a create is repeated", async () => {
    const body = { destination: customer(), asset, amount: "1" };
    const key = newKey();
    const replies = await Promise.all([create(body, key), create(body, key)]);
    expect(replies[0]!.body.withdrawal.id).toBe(replies[1]!.body.withdrawal.id);
    expect((await create({ ...body, amount: "2" }, key)).body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("sends different withdrawals released together, one after another", async () => {
    const ids = await Promise.all(["1.1", "1.2", "1.3"].map((amount) => ready({ destination: customer(), asset, amount })));
    const replies = await Promise.all(ids.map((id) => release(id)));
    expect(new Set(replies.map((reply) => reply.body.hash)).size).toBe(3);
    await Promise.all(ids.map(settled));
  });

  it("will not release without a dry run", async () => {
    const { id } = (await create({ destination: customer(), asset, amount: "1" })).body.withdrawal;
    expect((await release(id)).body.error.code).toBe("DRY_RUN_NEEDED");
  });

  it("finishes a payment after being stopped straight after sending", async () => {
    const id = await ready({ destination: customer(), asset, amount: "1" });
    const { hash } = (await release(id)).body;
    await app.server.close();
    app = await openApp(config, true);
    expect(await settled(id)).toMatchObject({ hash });
    expect((await read(id)).history.attempts).toHaveLength(1);
  });

  it("finishes a payment after stopping before the network received it", async () => {
    const id = await ready({ destination: customer(), asset, amount: "1" });
    await app.service.watcher.stop();
    app.service.sluice.submit = async () => {
      throw new SluiceError(problem("NETWORK_UNREACHABLE"));
    };
    const { hash, withdrawal } = (await release(id)).body;
    expect(withdrawal.state).toBe("submitting");
    await app.server.close();

    app = await openApp(config, true);
    expect(await settled(id)).toMatchObject({ hash });
    expect((await read(id)).history.attempts).toHaveLength(1);
  });

  it("explains blocked withdrawals and offers the fallback", async () => {
    const memo = await create({ destination: customer(), asset, amount: "1", memo: { type: "text", value: "x" } });
    expect(memo.body.withdrawal).toMatchObject({ state: "blocked", route: "blocked", problem: { code: "MEMO_ON_MUXED_CONTRACT" } });

    const fallback = overview.samples.classic;
    const token = await create({ destination: customer(), asset: points, amount: "1", fallbackDestination: fallback });
    expect(token.body.withdrawal.problem).toMatchObject({ code: "TOKEN_CANNOT_CARRY_ID", remedy: "use-fallback", fallback });

    const id = await ready({ destination: fallback, asset: points, amount: "1.25" });
    await release(id);
    expect((await settled(id)).receipt.event).toMatchObject({ contract: points, amount: "125" });

    const large = await create({ destination: customer(), asset, amount: "900000" });
    expect(large.body.withdrawal.problem.code).toBe("INSUFFICIENT_BALANCE");
  });

  it("tops up the operator", async () => {
    const before = Number(overview.assets[1].balance);
    const { body } = await call(app, "POST", "/api/operators/provision", { topUp: true });
    expect(Number(body.assets[1].balance)).toBeGreaterThan(before + 9_000);
  });

  it("lists every settled withdrawal as evidence", async () => {
    const { proofs } = (await call(app, "GET", "/api/evidence")).body;
    expect(new Set(proofs.map((proof: any) => proof.destination.class)).size).toBe(4);
    for (const proof of proofs) expect(proof.explorerUrl).toContain(proof.hash);
  });

  it("keeps every secret key out of the database and the API", async () => {
    const keys = Object.values(deriveKeys(config.operatorSecret));
    const replies = await Promise.all(
      ["/api/operators/current", "/api/withdrawals", "/api/evidence"].map((url) => call(app, "GET", url)),
    );
    const files = [config.database, `${config.database}-wal`].filter(existsSync).map((path) => readFileSync(path));
    for (const key of keys) {
      expect(JSON.stringify(replies)).not.toContain(key.secret());
      for (const file of files) {
        expect(file.includes(key.secret())).toBe(false);
        expect(file.includes(key.rawSecretKey())).toBe(false);
      }
    }
  });
});
