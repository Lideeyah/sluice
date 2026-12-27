// `pnpm evidence`: writes evidence/evidence.json, evidence/index.html and the
// transaction table in the documents from the settled withdrawals on record.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import { ROOT } from "./lib.ts";
import type { WithdrawalRow } from "../packages/server/src/store.ts";
import { proofBlock, type ProofBlock } from "../packages/server/src/views.ts";

const path = resolve(ROOT, process.env["SLUICE_DATABASE"] ?? "data/sluice.db");
if (!existsSync(path)) {
  console.error("There is no database yet. Run `pnpm start` and send a withdrawal, or run `pnpm matrix`.");
  process.exit(1);
}

const db = new Database(path, { readonly: true });
const rows = db.prepare("SELECT * FROM withdrawals WHERE state = 'settled' ORDER BY ledger").all() as WithdrawalRow[];
const setting = db.prepare("SELECT value FROM settings WHERE key = 'contracts'").get() as { value: string } | undefined;
db.close();

const explorerUrl = "https://stellar.expert/explorer/testnet";
const proofs = rows.map((row) => proofBlock(row, { explorerUrl }));
const contracts = setting ? (JSON.parse(setting.value) as { vault: string; assetContract: string; token: string }) : undefined;

const missing = (["classic", "muxed", "contract", "muxed-contract"] as const).filter(
  (name) => !proofs.some((proof) => proof.destination.class === name),
);
if (missing.length > 0 || !contracts) {
  console.error(`No settled withdrawal yet for: ${missing.join(", ")}. Run \`pnpm matrix\` first.`);
  process.exit(1);
}

mkdirSync(resolve(ROOT, "evidence"), { recursive: true });
writeFileSync(
  resolve(ROOT, "evidence/evidence.json"),
  `${JSON.stringify({ network: "Stellar testnet", contracts, proofs }, null, 2)}\n`,
);
writeFileSync(resolve(ROOT, "evidence/index.html"), page(proofs));
for (const name of ["README.md", "SUBMISSION.md"]) updateDocument(resolve(ROOT, name));
console.log(`${proofs.length} settled withdrawals written to evidence/`);

function escape(text: string | number): string {
  return String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function middle(value: string): string {
  return `${value.slice(0, 8)}…${value.slice(-6)}`;
}

function link(hash: string, url: string): string {
  return `<a class="t-data wrap" href="${escape(url)}">${escape(hash)}</a>`;
}

function block(proof: ProofBlock): string {
  const { destination } = proof;
  const name = { classic: "Classic", muxed: "Muxed", contract: "Contract", "muxed-contract": "Muxed contract" }[destination.class];
  const fact = (label: string, value: string) => `<div><dt class="t-label">${label}</dt><dd>${value}</dd></div>`;
  const data = (value: string | number) => `<span class="t-data wrap">${escape(value)}</span>`;
  return `
    <article class="proof">
      <p>${escape(proof.claim)}</p>
      <div class="chip chip--${destination.class}">
        <span class="chip__class t-micro">${name}</span>
        <span class="t-data" title="${escape(destination.address)}">${escape(middle(destination.address))}</span>
        ${destination.class === "muxed-contract" ? `<span class="chip__id"><span class="t-micro muted">Mux ID</span>${data(destination.id!)}</span>` : ""}
      </div>
      <dl class="facts">
        ${fact("Transaction", link(proof.hash, proof.explorerUrl))}
        ${fact("Destination", data(destination.address))}
        ${fact("Amount", data(`${proof.amount} ${proof.asset.code}`))}
        ${fact("Ledger", `${data(proof.ledger)} <span class="muted">${escape(proof.closedAt)}</span>`)}
        ${proof.toMuxedId === null ? "" : fact("Recorded id", data(`to_muxed_id: ${proof.toMuxedId}`))}
        ${proof.credit?.hash && proof.credit.explorerUrl ? fact("Credited in", link(proof.credit.hash, proof.credit.explorerUrl)) : ""}
      </dl>
      <details class="disclosure">
        <summary class="t-label">Full ledger record</summary>
        <div class="disclosure__body"><div class="code"><pre tabindex="0" role="region" aria-label="Ledger record"><code>${escape(JSON.stringify(proof.event, null, 2))}</code></pre></div></div>
      </details>
      ${
        proof.dryRun
          ? `<div class="proof__simulated"><span class="badge badge--neutral t-micro">Simulated, not submitted</span><p class="t-label muted">The dry run before this transfer predicted a fee of at most ${escape(proof.dryRun.fee)} XLM.</p></div>`
          : ""
      }
    </article>`;
}

/** One file with nothing to fetch, styled by the same sheets as the console. */
function page(all: ProofBlock[]): string {
  const read = (file: string) => readFileSync(resolve(ROOT, "apps/console", file), "utf8");
  const css = ["tokens", "base", "components"]
    .map((name) => read(`src/styles/${name}.css`))
    .join("\n")
    .replace(/url\("(\/fonts\/[^"]+)"\)/g, (_, font: string) => {
      const bytes = readFileSync(resolve(ROOT, `apps/console/public${font}`));
      return `url("data:font/woff2;base64,${bytes.toString("base64")}")`;
    });
  const mark = read("public/mark.svg").replace(' color="#1B5E8C"', ' class="mark" width="64" height="64" aria-hidden="true"');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Evidence · Sluice</title>
    <style>
${css}
    </style>
  </head>
  <body>
    <main class="content content--reading">
      ${mark.trim()}
      <h1 class="t-display">Withdrawals the public ledger confirms</h1>
      <p>Each entry is a transfer Sluice sent on Stellar's public test network. Every link opens an explorer run by someone else, where the amount, the destination and the customer number can be checked without trusting this page.</p>
${all.map(block).join("\n")}
    </main>
  </body>
</html>
`;
}

/** Replaces the generated part of a document, between its two markers. */
function updateDocument(file: string): void {
  if (!existsSync(file)) return;
  const text = readFileSync(file, "utf8");
  const names = { classic: "`G…` account", muxed: "`M…` account with an id", contract: "`C…` contract", "muxed-contract": "`W…` contract with an id" };
  const table = [
    "| Destination | Amount | Recorded `to_muxed_id` | Ledger | Transaction |",
    "|---|---|---|---|---|",
    ...proofs.map(
      (proof) =>
        `| ${names[proof.destination.class]} | ${proof.amount} ${proof.asset.code} | ${proof.toMuxedId === null ? "none" : `\`${proof.toMuxedId}\``} | ${proof.ledger} | [\`${proof.hash}\`](${proof.explorerUrl}) |`,
    ),
  ].join("\n");
  const ids = [
    "| Contract | Id |",
    "|---|---|",
    `| Demo vault | [\`${contracts!.vault}\`](${explorerUrl}/contract/${contracts!.vault}) |`,
    `| Test dollar asset contract | [\`${contracts!.assetContract}\`](${explorerUrl}/contract/${contracts!.assetContract}) |`,
    `| Custom token | [\`${contracts!.token}\`](${explorerUrl}/contract/${contracts!.token}) |`,
  ].join("\n");
  const fill = (source: string, name: string, content: string) =>
    source.replace(new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`), `$1\n${content}\n$2`);
  writeFileSync(file, fill(fill(text, "transactions", table), "contracts", ids));
}
