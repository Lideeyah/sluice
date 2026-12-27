import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { createApp, type App } from "../src/app.js";
import { loadConfig, type Config } from "../src/config.js";

export function newConfig(overrides: Partial<Config> = {}): Config {
  return {
    ...loadConfig({
      SLUICE_OPERATOR_SECRET: Keypair.random().secret(),
      SLUICE_DATABASE: join(mkdtempSync(join(tmpdir(), "sluice-")), "test.db"),
    }),
    ...overrides,
  };
}

export const openApp = (config: Config, autostart: boolean): Promise<App> => createApp(config, { quiet: true, autostart });

export interface Reply {
  status: number;
  // Tests assert on the fields they read.
  body: any;
  headers: Record<string, unknown>;
}

export async function call(app: App, method: "GET" | "POST", url: string, body?: object, key?: string): Promise<Reply> {
  const response = await app.server.inject({
    method,
    url,
    headers: { host: "localhost:4780", ...(key === undefined ? {} : { "idempotency-key": key }) },
    ...(body === undefined ? {} : { payload: body }),
  });
  return { status: response.statusCode, body: response.json(), headers: response.headers };
}

export const newKey = () => randomUUID();

export async function until<T>(read: () => Promise<T | undefined | false>, timeoutMs = 90_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("Timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
