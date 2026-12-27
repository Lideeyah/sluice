// `pnpm start`: install if needed, build, create a test account key if there is
// none, and run.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const env = resolve(root, ".env");

// Recent versions of pnpm do this before running a script. Older ones do not,
// and it is skipped when one script starts another.
if (!existsSync(resolve(root, "node_modules/.modules.yaml"))) {
  console.log("Installing...");
  const installed = spawnSync("pnpm", ["install", "--frozen-lockfile"], { cwd: root, stdio: "inherit" });
  if (installed.status !== 0) process.exit(installed.status ?? 1);
}
const { ensureEnvFile } = await import("./env.mjs");

if (!process.env.SLUICE_OPERATOR_SECRET && ensureEnvFile(env)) console.log("Created .env with a new test account key.");

if (!process.argv.includes("--no-build")) {
  console.log("Building...");
  const built = spawnSync("pnpm", ["build"], { cwd: root, encoding: "utf8" });
  if (built.status !== 0) {
    console.error(built.stdout, built.stderr);
    process.exit(built.status ?? 1);
  }
}

try {
  process.loadEnvFile(env);
} catch {
  // Settings came from the environment instead.
}
const port = process.env.SLUICE_PORT ?? "4780";
const url = `http://localhost:${port}`;

const server = spawn(process.execPath, ["packages/server/dist/main.js"], {
  cwd: root,
  env: process.env,
  stdio: ["ignore", "ignore", "inherit"],
});
server.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));

for (let i = 0; i < 100; i++) {
  try {
    const response = await fetch(`${url}/api/operators/current`);
    if (response.ok) {
      console.log(`\nSluice is running at ${url}\nPress Ctrl+C to stop.`);
      break;
    }
  } catch {
    // Not listening yet.
  }
  await new Promise((done) => setTimeout(done, 200));
}
