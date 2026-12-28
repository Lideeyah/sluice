// `pnpm start`: set up if needed, and run.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import "./setup.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

try {
  process.loadEnvFile(resolve(root, ".env"));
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
