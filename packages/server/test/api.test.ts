import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { App } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { call, newConfig, newKey, openApp } from "./helpers.js";

/** Requests that are refused before the network is involved. */
describe("request handling", () => {
  let app: App;
  // An address nothing listens on, so any network call would show up as a failure.
  beforeAll(async () => (app = await openApp(newConfig({ rpcUrl: "http://127.0.0.1:1" }), false)));
  afterAll(() => app.server.close());

  const good = { destination: Keypair.random().publicKey(), asset: "native", amount: "1" };

  it.each([
    ["an empty body", {}],
    ["a missing amount", { destination: "G", asset: "native" }],
    ["a numeric amount, which could lose precision", { ...good, amount: 1 }],
    ["an unknown field", { ...good, source: "G" }],
    ["an unknown memo type", { ...good, memo: { type: "hash", value: "x" } }],
    ["a very long destination", { ...good, destination: "G".repeat(500) }],
  ])("refuses %s", async (_, body) => {
    const reply = await call(app, "POST", "/api/withdrawals", body, newKey());
    expect(reply.status).toBe(400);
    expect(reply.body.error).toMatchObject({ code: "REQUEST_INVALID", message: expect.any(String), action: expect.any(String) });
  });

  it("refuses to create without an idempotency key", async () => {
    expect((await call(app, "POST", "/api/withdrawals", good)).body.error.code).toBe("IDEMPOTENCY_KEY_MISSING");
  });

  it("reports a mistyped address without storing it", async () => {
    const reply = await call(app, "POST", "/api/withdrawals", { ...good, destination: good.destination.slice(0, -1) }, newKey());
    expect(reply.status).toBe(422);
    expect(reply.body.error.code).toBe("ADDRESS_MISTYPED");
    expect((await call(app, "GET", "/api/withdrawals")).body.withdrawals).toEqual([]);
  });

  it("never repeats or stores a secret key pasted as an address", async () => {
    const secret = Keypair.random().secret();
    const reply = await call(app, "POST", "/api/withdrawals", { ...good, destination: secret }, newKey());
    expect(reply.body.error.code).toBe("ADDRESS_IS_SECRET");
    expect(JSON.stringify(reply.body)).not.toContain(secret);
  });

  it("says so when the network cannot be reached", async () => {
    const reply = await call(app, "POST", "/api/withdrawals", good, newKey());
    expect(reply.status).toBe(503);
    expect(reply.body.error.code).toBe("NETWORK_UNREACHABLE");
  });

  it.each([
    ["GET", "/api/withdrawals/nope", 400],
    ["GET", "/api/withdrawals/wd_00000000000000000000", 404],
    ["GET", "/api/withdrawals?state=lost", 400],
    ["GET", "/api/unknown", 404],
    ["POST", "/api/unknown", 404],
  ] as const)("%s %s answers %i with the standard error", async (method, url, status) => {
    const reply = await call(app, method, url);
    expect(reply.status).toBe(status);
    expect(reply.body.error).toMatchObject({ code: expect.any(String), message: expect.any(String), action: expect.any(String) });
  });

  it.each([
    ["another website", { host: "localhost:4780", origin: "https://example.com" }],
    ["a lookalike origin", { host: "localhost:4780", origin: "http://localhost.example.com" }],
    ["a name pointed at this machine", { host: "example.com" }],
  ])("refuses a request from %s", async (_, headers) => {
    const response = await app.server.inject({ method: "GET", url: "/api/withdrawals", headers });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("ORIGIN_REFUSED");
  });
});

describe("configuration", () => {
  it("explains a missing key", () => expect(() => loadConfig({})).toThrow(/pnpm start/));
  it("does not repeat a malformed key", () => {
    expect(() => loadConfig({ SLUICE_OPERATOR_SECRET: "SNOTAKEY" })).toThrow(expect.not.stringContaining("SNOTAKEY"));
  });
});
