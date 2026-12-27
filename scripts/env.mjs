import { existsSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";

/**
 * Creates the settings file on first use, with a new test account key.
 * Readable only by the current user, and ignored by git.
 */
export function ensureEnvFile(path) {
  if (existsSync(path)) return false;
  writeFileSync(
    path,
    [
      "# Created on first start. The key controls a test network account only.",
      `SLUICE_OPERATOR_SECRET=${Keypair.random().secret()}`,
      "SLUICE_PORT=4780",
      "",
    ].join("\n"),
    { mode: 0o600, flag: "wx" },
  );
  return true;
}
