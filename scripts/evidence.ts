// `pnpm evidence`: writes evidence/evidence.json, evidence/index.html and the
// transaction table in the documents from the settled withdrawals on record.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import { onHorizon, ROOT } from "./lib.ts";
import { ENOUGH, OUTSIDE } from "./outside.ts";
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
// The test network is reset now and then. What it no longer has is not evidence.
const present = await Promise.all(rows.map((row) => onHorizon(row.hash!)));
const gone = present.filter((found) => !found).length;
if (gone > 0) console.log(`Left out, because the network no longer has them: ${gone}`);
const all = rows.filter((_, index) => present[index]).map((row) => proofBlock(row, { explorerUrl }));
const isOutside = (proof: ProofBlock) => proof.destination.class === "muxed-contract" && OUTSIDE.includes(proof.destination.base);
const outside = all.filter(isOutside);
const proofs = all.filter((proof) => !isOutside(proof));
const contracts = setting ? (JSON.parse(setting.value) as { vault: string; assetContract: string; token: string }) : undefined;

const missing = (["classic", "muxed", "contract", "muxed-contract"] as const).filter(
  (name) => !proofs.some((proof) => proof.destination.class === name),
);
if (missing.length > 0 || !contracts) {
  console.error(`No settled withdrawal yet for: ${missing.join(", ")}. Run \`pnpm matrix\` first.`);
  process.exit(1);
}

const reached = new Set(outside.map((proof) => proof.destination.base)).size;
if (reached < ENOUGH) {
  console.error(`Only ${reached} contracts that Sluice did not deploy have been paid. Run \`pnpm interop\` first.`);
  process.exit(1);
}

mkdirSync(resolve(ROOT, "evidence"), { recursive: true });
writeFileSync(
  resolve(ROOT, "evidence/evidence.json"),
  `${JSON.stringify({ network: "Stellar testnet", contracts, proofs, outside }, null, 2)}\n`,
);
writeFileSync(resolve(ROOT, "evidence/index.html"), page());
for (const name of ["README.md", "SUBMISSION.md"]) updateDocument(resolve(ROOT, name));
console.log(`${all.length} settled withdrawals written to evidence/`);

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
        ${isOutside(proof) ? fact("Contract", link(destination.base, `${explorerUrl}/contract/${destination.base}`)) : ""}
        ${fact("Destination", data(destination.address))}
        ${isOutside(proof) ? fact("Customer", data(destination.id!)) : ""}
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
function page(): string {
  const read = (file: string) => readFileSync(resolve(ROOT, "apps/console", file), "utf8");
  const css = ["tokens", "base", "components"]
    .map((name) => read(`src/styles/${name}.css`))
    .join("\n")
    .replace(/url\("(\/fonts\/[^"]+)"\)/g, (_, font: string) => {
      const bytes = readFileSync(resolve(ROOT, `apps/console/public${font}`));
      return `url("data:font/woff2;base64,${bytes.toString("base64")}")`;
    });
  const mark = read("src/mark.svg");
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
      <div class="mark" style="width: 64px; height: 64px" aria-hidden="true">${mark.trim()}</div>
      <h1 class="t-display">Withdrawals the public ledger confirms</h1>
      <p>Each entry is a transfer Sluice sent on Stellar's public test network. Every link opens an explorer run by someone else, where the amount, the destination and the customer number can be checked without trusting this page.</p>
      <h2 class="t-title" id="outside">Paid into contracts Sluice did not deploy</h2>
      <p>These ${outside.length} destinations belong to contracts that other accounts put on the test network. Sluice did not deploy them and has no control over them. Each was paid through an address with its own customer number, and the ledger recorded that number.</p>
${outside.map(block).join("\n")}
      <h2 class="t-title">Every kind of address</h2>
      <p>These went to accounts and contracts that Sluice set up for its own demonstration.</p>
${proofs.map(block).join("\n")}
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
  const foreign = [
    "| Contract, then the full `W…` destination | Customer number in the address | Recorded `to_muxed_id` | Amount | Ledger | Transaction |",
    "|---|---|---|---|---|---|",
    ...outside.map(
      ({ destination, ...proof }) =>
        `| [\`${destination.base}\`](${explorerUrl}/contract/${destination.base})<br>\`${destination.address}\` | \`${destination.id}\` | \`${proof.toMuxedId}\` | ${proof.amount} ${proof.asset.code} | ${proof.ledger} | [\`${proof.hash}\`](${proof.explorerUrl}) |`,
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
  writeFileSync(file, fill(fill(fill(text, "transactions", table), "outside", foreign), "contracts", ids));
}
