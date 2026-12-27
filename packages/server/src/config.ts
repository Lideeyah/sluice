import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Networks } from "@stellar/stellar-sdk";
import { z } from "zod";

/** The repository root, from either `src` or `dist`. */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const schema = z.object({
  SLUICE_OPERATOR_SECRET: z
    .string({ error: "SLUICE_OPERATOR_SECRET is not set. `pnpm start` creates one for you." })
    .regex(/^S[A-Z2-7]{55}$/, "SLUICE_OPERATOR_SECRET is not a Stellar secret key"),
  SLUICE_PORT: z.coerce.number().int().min(0).max(65535).default(4780),
  SLUICE_HOST: z.string().default("127.0.0.1"),
  SLUICE_DATABASE: z.string().default("data/sluice.db"),
  SLUICE_RPC_URL: z.url().default("https://soroban-testnet.stellar.org"),
  SLUICE_FRIENDBOT_URL: z.url().default("https://friendbot.stellar.org"),
});

export interface Config {
  operatorSecret: string;
  port: number;
  host: string;
  database: string;
  rpcUrl: string;
  friendbotUrl: string;
  networkPassphrase: string;
  explorerUrl: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => issue.message).join("\n"));
  }
  const values = parsed.data;
  return {
    operatorSecret: values.SLUICE_OPERATOR_SECRET,
    port: values.SLUICE_PORT,
    host: values.SLUICE_HOST,
    database: values.SLUICE_DATABASE === ":memory:" ? ":memory:" : resolve(ROOT, values.SLUICE_DATABASE),
    rpcUrl: values.SLUICE_RPC_URL,
    friendbotUrl: values.SLUICE_FRIENDBOT_URL,
    // Fixed on purpose: this build signs with a key held in a file and must
    // never be pointed at real money.
    networkPassphrase: Networks.TESTNET,
    explorerUrl: "https://stellar.expert/explorer/testnet",
  };
}

export function loadEnvFile(path = resolve(ROOT, ".env")): void {
  if (existsSync(path)) process.loadEnvFile(path);
}
