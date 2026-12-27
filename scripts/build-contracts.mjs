// Rebuilds the contracts and refreshes the wasm files that ship in the
// repository. Only needed after changing a contract: a normal start uses the
// committed files and does not need Rust.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const result = spawnSync(
  "stellar",
  ["contract", "build", "--manifest-path", "contracts/Cargo.toml", "--out-dir", "contracts/wasm"],
  { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "inherit" },
);
process.exit(result.status ?? 1);
