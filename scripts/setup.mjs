// What every command here needs first: the packages installed, the settings
// file present and the build up to date. Run by `pnpm start` and by the
// commands that use the built code, so that each works in a new clone.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { nodeVersionProblem } from "./node-version.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

const { engines, testedNodeVersion } = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const problem = nodeVersionProblem(process.version, engines.node, testedNodeVersion);
if (problem) {
  console.error(problem);
  process.exit(1);
}
// pnpm installs packages before it runs a command, so it is also told to come
// here first, for this check alone.
if (process.argv.includes("--check-node")) process.exit(0);

// Recent versions of pnpm do this before running a script. Older ones do not,
// and it is skipped when one script starts another.
if (!existsSync(resolve(root, "node_modules/.modules.yaml"))) {
  console.log("Installing...");
  const installed = spawnSync("pnpm", ["install", "--frozen-lockfile"], { cwd: root, stdio: "inherit" });
  if (installed.status !== 0) process.exit(installed.status ?? 1);
}

const { ensureEnvFile } = await import("./env.mjs");
if (!process.env.SLUICE_OPERATOR_SECRET && ensureEnvFile(resolve(root, ".env"))) {
  console.log("Created .env with a new test account key.");
}

console.log("Building...");
const built = spawnSync("pnpm", ["build"], { cwd: root, encoding: "utf8" });
if (built.status !== 0) {
  console.error(built.stdout, built.stderr, built.error ?? "");
  process.exit(built.status ?? 1);
}
