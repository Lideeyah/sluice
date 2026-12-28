// `pnpm verify`: the definition of done. Exits non-zero if anything fails.
//
// Ledger results are read back with the Stellar SDK and Horizon directly, not
// through Sluice, so that a mistake in Sluice cannot vouch for itself.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Browser, type Page } from "@playwright/test";
import {
  buildTransaction,
  classify,
  encodeMuxed,
  encodeMuxedContract,
  MAX_ID,
  plan,
  readContract,
  type AssetSnapshot,
  type PlanInput,
} from "@sluice/core";
import { Account, Address, Asset, Keypair, Networks, rpc, StrKey, xdr } from "@stellar/stellar-sdk";
import { checkDesign } from "./design.ts";
import { Client, freePort, onHorizon, recorded, recordedByHorizon, ROOT, RPC, signedRecipient, sleep, startService, stopProcess, until, type Json, type RunningService } from "./lib.ts";
import { nodeVersionProblem } from "./node-version.mjs";
import { ENOUGH, OUTSIDE } from "./outside.ts";

const NETWORK = Networks.TESTNET;
const ledger = new rpc.Server(RPC);
const lines: string[] = [];
let failures = 0;

function say(line: string): void {
  console.log(line);
  lines.push(line);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function same(actual: unknown, expected: unknown, what: string): void {
  assert(Object.is(actual, expected), `${what}: expected ${String(expected)}, got ${String(actual)}`);
}

async function check(number: number, title: string, run: () => Promise<string | void> | string | void): Promise<void> {
  const label = String(number).padStart(2);
  const started = Date.now();
  try {
    const note = await run();
    say(`PASS ${label}  ${title} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    if (note) for (const line of note.split("\n")) say(`          ${line}`);
  } catch (error) {
    failures++;
    say(`FAIL ${label}  ${title}`);
    say(`          ${(error as Error).message.split("\n").slice(0, 12).join("\n          ")}`);
  }
}

const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
const newContract = () => StrKey.encodeContract(crypto.getRandomValues(new Uint8Array(32)));

// ---------------------------------------------------------------------------

async function routing(): Promise<void> {
  say("\nRouting correctness");
  const account = Keypair.random().publicKey();
  const contract = newContract();
  const id = BigInt(randomInt(2 ** 47)) * 65_537n;
  const addresses = {
    classic: account,
    muxed: encodeMuxed(account, id),
    contract,
    "muxed-contract": encodeMuxedContract(contract, id),
  } as const;

  await check(1, "Each address class is recognised, with ids decoded exactly", () => {
    for (const [name, address] of Object.entries(addresses)) {
      const result = classify(address);
      same(result.class, name, "class");
      same(result.base, name.includes("contract") ? contract : account, "base address");
      same(result.id, name.startsWith("muxed") ? id : undefined, "id");
    }
  });

  await check(2, "Muxed contract addresses survive a round trip at 0, 1 and 2^64 - 1", () => {
    for (const n of [0n, 1n, MAX_ID]) {
      const address = encodeMuxedContract(contract, n);
      const decoded = classify(address);
      same(decoded.id, n, "id");
      same(decoded.base, contract, "contract");
      // The bytes, read by the SDK alone: contract first, then the id, big-endian.
      const raw = Buffer.from(StrKey.decodeMuxedContract(address));
      same(raw.readBigUInt64BE(32), n, "id in the address bytes");
      same(StrKey.encodeContract(raw.subarray(0, 32)), contract, "contract in the address bytes");
    }
  });

  const issuer = Keypair.random().publicKey();
  const classicAsset: AssetSnapshot = {
    ref: `TUSD:${issuer}`,
    kind: "classic",
    code: "TUSD",
    issuer,
    decimals: 7,
    contract: new Asset("TUSD", issuer).contractId(NETWORK),
    contractDeployed: true,
  };
  const native: AssetSnapshot = {
    ref: "native",
    kind: "native",
    code: "XLM",
    decimals: 7,
    contract: Asset.native().contractId(NETWORK),
    contractDeployed: true,
  };
  const input = (destination: string, extra: Partial<PlanInput> = {}): PlanInput => ({
    destination,
    amount: "12.5",
    asset: classicAsset,
    source: {
      address: Keypair.random().publicKey(),
      exists: true,
      holdsAsset: true,
      authorised: true,
      available: 10n ** 12n,
      availableForFees: 10n ** 9n,
    },
    recipient: { exists: true, holdsAsset: true, authorised: true },
    ...extra,
  });

  await check(3, "A memo with a muxed contract destination is blocked", () => {
    for (const memo of [{ type: "text", value: "hello" }, { type: "id", value: "7" }] as const) {
      const result = plan(input(addresses["muxed-contract"], { memo }));
      assert(result.status === "blocked", "was not blocked");
      same(result.reasons[0].code, "MEMO_ON_MUXED_CONTRACT", "code");
    }
  });

  await check(4, "A classic operation is never built for a contract destination", () => {
    let built = 0;
    for (const [name, address] of Object.entries(addresses)) {
      for (const asset of [native, classicAsset]) {
        const planned = plan(input(address, { asset }));
        const tx = buildTransaction(planned, new Account(planned.source, "1"), { networkPassphrase: NETWORK });
        const envelope = xdr.TransactionEnvelope.fromXDR(tx.toXDR(), "base64");
        assert(envelope.type === "envelopeTypeTx", "unexpected envelope");
        const { operations } = envelope.v1.tx;
        same(operations.length, 1, "operation count");
        const body = operations[0]!.body;
        same(body.type, name.includes("contract") ? "invokeHostFunction" : "payment", `operation for ${name}`);
        if (body.type === "invokeHostFunction" && body.invokeHostFunctionOp.hostFunction.type === "hostFunctionTypeInvokeContract") {
          const { args } = body.invokeHostFunctionOp.hostFunction.invokeContract;
          same(Address.fromScVal(args[1]!).toString(), address, "recipient on the wire");
        }
        built++;
      }
    }
    return `${built} transactions decoded from their encoded bytes`;
  });
}

// ---------------------------------------------------------------------------

async function live(service: RunningService): Promise<void> {
  say("\nLive ledger");
  const { client } = service;
  const overview = await client.ready();
  const asset: string = overview.assets[0].ref;
  const token = new Asset("TUSD", asset.split(":")[1]!).contractId(NETWORK);
  const { samples } = overview;
  const customer = BigInt(randomInt(2 ** 47)) + 2n ** 63n;
  const vaultBalance = async (id: bigint) =>
    (await readContract(ledger, NETWORK, samples.vault, "balance_of", [
      Address.fromString(token).toScVal(),
      xdr.ScVal.scvU64(id),
    ])) as bigint;
  const vaultTotal = async () =>
    (await readContract(ledger, NETWORK, samples.vault, "credited", [Address.fromString(token).toScVal()])) as bigint;

  const others = [0n, 1n, customer - 1n, customer + 1n, MAX_ID];
  const before = { mine: 0n, total: 0n, others: [] as bigint[] };
  let paid: Json;

  await check(5, "A transfer to a muxed contract address settles on testnet", async () => {
    before.mine = await vaultBalance(customer);
    before.total = await vaultTotal();
    before.others = await Promise.all(others.map(vaultBalance));
    paid = await client.pay({ destination: encodeMuxedContract(samples.vault, customer), asset, amount: "37.5" });
    assert(await onHorizon(paid.receipt.hash), "Horizon does not know this transaction");
    return paid.receipt.hash;
  });

  await check(6, "The recorded to_muxed_id is the id in the address", async () => {
    const fact = await recorded(paid.receipt.hash);
    same(fact.id, customer, "to_muxed_id on the ledger");
    same(fact.to, samples.vault, "recipient");
    same(fact.amount, 375_000_000n, "amount");
    same(paid.receipt.toMuxedId, customer.toString(), "to_muxed_id on the receipt");
    same(paid.receipt.ledger, fact.ledger, "ledger on the receipt");
    return `to_muxed_id ${fact.id} in ledger ${fact.ledger}`;
  });

  await check(7, "The vault credits that customer and no other", async () => {
    same((await vaultBalance(customer)) - before.mine, 375_000_000n, "customer's increase");
    same((await vaultTotal()) - before.total, 375_000_000n, "increase over all customers");
    const after = await Promise.all(others.map(vaultBalance));
    after.forEach((balance, i) => same(balance, before.others[i], `balance of customer ${others[i]}`));
  });

  await check(8, "A transfer settles for each of the four address classes", async () => {
    const notes = [`muxed-contract  ${paid.receipt.hash}`];
    for (const name of ["classic", "muxed", "contract"] as const) {
      const settled = await client.pay({ destination: samples[name], asset, amount: "2" });
      same(settled.destination.class, name, "class");
      const fact = await recorded(settled.receipt.hash);
      same(fact.id?.toString() ?? null, settled.destination.id, "recorded id");
      assert(await onHorizon(settled.receipt.hash), "Horizon does not know this transaction");
      notes.push(`${name.padEnd(14)}  ${settled.receipt.hash}`);
    }
    return notes.join("\n");
  });

  await check(9, "Repeating a release never submits twice", async () => {
    const sequence = async () => BigInt((await ledger.getAccount(overview.operator.address)).sequenceNumber());
    const id = await client.prepare({ destination: encodeMuxedContract(samples.vault, customer), asset, amount: "1" });
    const start = await sequence();
    const key = randomUUID();
    const together = await Promise.all([1, 2, 3, 4].map(() => client.release(id, key)));
    const settled = await client.finished(id);
    const late = await client.release(id, key);
    const other = await client.release(id);
    for (const reply of [...together, late]) same(reply.body.hash, settled.receipt.hash, "hash");
    same([...together, late].filter((reply) => !reply.replayed).length, 1, "first-time replies");
    same(other.body.error.code, "ALREADY_SENT", "release with a new key");
    await sleep(6_000); // Long enough for a second transaction to have reached a ledger.
    same((await sequence()) - start, 1n, "transactions sent by the account");
    return "6 release requests, 1 transaction from the paying account";
  });
}

// ---------------------------------------------------------------------------

/** Tracked files as text. The lock files hold only package names and checksums. */
function trackedText(): [string, string][] {
  return git("ls-files", "--cached", "--others", "--exclude-standard", "-z")
    .split("\0")
    .filter((file) => file && !/\.(woff2|wasm|png)$|(^|\/)(pnpm-lock\.yaml|Cargo\.lock)$/.test(file))
    .map((file) => [file, readFileSync(join(ROOT, file), "utf8")]);
}

async function completeness(): Promise<void> {
  say("\nCompleteness");

  await check(10, "Every hash in the documents and the evidence is on the live network", async () => {
    const hashes = new Map<string, string>();
    for (const [file, text] of trackedText()) {
      if (!/\.md$|^evidence\//.test(file)) continue;
      for (const [hash] of text.matchAll(/\b[0-9a-f]{64}\b/g)) hashes.set(hash, file);
    }
    assert(hashes.size >= 9, `Only ${hashes.size} hashes were found`);
    for (const [hash, file] of hashes) assert(await onHorizon(hash), `${hash} in ${file} was not found`);

    const evidence = JSON.parse(readFileSync(join(ROOT, "evidence/evidence.json"), "utf8")) as { proofs: Json[] };
    same(new Set(evidence.proofs.map((proof) => proof.destination.class)).size, 4, "address classes in the evidence");
    for (const proof of evidence.proofs) {
      assert(proof.explorerUrl.endsWith(proof.hash), "A proof has no link to its own transaction");
      const fact = await recorded(proof.hash);
      same(fact.id?.toString() ?? null, proof.toMuxedId, `recorded id for ${proof.hash}`);
    }
    return `${hashes.size} hashes found on Horizon, ${evidence.proofs.length} proofs matched to their events`;
  });

  await check(24, "Contracts Sluice did not deploy were paid, and each number matches its address", async () => {
    const evidence = JSON.parse(readFileSync(join(ROOT, "evidence/evidence.json"), "utf8")) as { contracts: Json; outside: Json[] };
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    const page = readFileSync(join(ROOT, "evidence/index.html"), "utf8");
    const own = Object.values(evidence.contracts);
    const paid = new Set<string>();
    const numbers = new Set<bigint>();
    let events = 0;
    for (const { hash, destination, ...proof } of evidence.outside) {
      // The address as it was signed, and split by the SDK alone.
      const address = await signedRecipient(hash);
      same(address, destination.address, "address in the signed transaction");
      const raw = Buffer.from(StrKey.decodeMuxedContract(address));
      const contract = StrKey.encodeContract(raw.subarray(0, 32));
      const number = raw.readBigUInt64BE(32);
      assert(OUTSIDE.includes(contract) && !own.includes(contract), `${contract} is not one of the outside contracts`);

      const facts = [await recordedByHorizon(hash)];
      if ((await ledger.getTransaction(hash)).status === rpc.Api.GetTransactionStatus.SUCCESS) {
        facts.push(await recorded(hash));
        events++;
      }
      for (const fact of facts) {
        same(fact.id, number, `number recorded for ${hash}`);
        same(fact.to, contract, "contract paid");
        same(fact.ledger, proof.ledger, "ledger");
        assert(fact.amount > 0n && fact.amount < 10_000_000n, "The amount is not under one XLM");
        same(fact.amount, BigInt(Math.round(Number(proof.amount) * 1e7)), "amount");
      }
      for (const [where, text] of [["README.md", readme], ["evidence/index.html", page]] as const) {
        for (const value of [hash, contract, address, String(number), String(proof.ledger)]) assert(text.includes(value), `${value} is missing from ${where}`);
      }
      paid.add(contract);
      numbers.add(number);
    }
    assert(paid.size >= ENOUGH, `Only ${paid.size} contracts were paid`);
    same(numbers.size, evidence.outside.length, "distinct customer numbers");
    return `${paid.size} contracts, ${numbers.size} numbers matched on Horizon and ${events} in the contract events`;
  });

  await check(11, "Nothing in the repository is unfinished or made up", () => {
    // Assembled from parts so that this file does not match itself.
    const banned = [
      new RegExp(`\\b(${["TO" + "DO", "FIX" + "ME", "XX" + "X"].join("|")})\\b`),
      new RegExp(["lorem", "ipsum"].join("\\s+"), "i"),
      new RegExp(["not", "implemented"].join("[\\s_-]*"), "i"),
      /\b(?=[0-9a-f]*([0-9a-f])\1{11})[0-9a-f]{64}\b/,
      new RegExp(["dead" + "beef", "0123456789" + "abcdef"].join("|"), "i"),
    ];
    const files = trackedText();
    for (const [file, text] of files) {
      text.split("\n").forEach((line, i) => {
        // Font data in the evidence page is random letters.
        if (line.includes("base64,")) return;
        for (const pattern of banned) assert(!pattern.test(line), `${file}:${i + 1} matches ${pattern}`);
      });
    }
    return `${files.length} files read`;
  });

  await check(26, "An unsupported version of Node is told to install the one Sluice is tested on", () => {
    const { engines, testedNodeVersion: tested } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
      engines: { node: string };
      testedNodeVersion: number;
    };
    const problem = (version: string) => nodeVersionProblem(`v${version}`, engines.node, tested);

    assert(Number.isInteger(tested), `testedNodeVersion is ${tested}, not a whole number`);
    same(tested % 2, 0, `remainder of testedNodeVersion ${tested}`);
    // "Install Node 24" gets the newest 24, so that is what the range has to accept.
    same(problem(`${tested}.999.999`), null, `message for the tested version, ${tested}`);
    assert(readFileSync(join(ROOT, "AGENTS.md"), "utf8").includes(`Tested on ${tested}.`), `AGENTS.md does not say Sluice is tested on ${tested}`);

    for (const version of ["22.22.0", "24.24.0", "26.0.0"]) same(problem(version), null, `message for ${version}`);
    for (const version of ["22.21.0", "23.5.0", "25.1.0"]) {
      const message = problem(version);
      assert(message !== null, `${version} was accepted`);
      assert(message.includes(`Node ${version}`), `${version} was not named: ${message}`);
      assert(!/[\^|<>=~]/.test(message), `The message contains version syntax: ${message}`);
      const suggested = [...message.matchAll(/Install Node (\S+?),/g)].map((match) => match[1]);
      same(suggested.join(), String(tested), `version suggested for ${version}`);
    }
    return problem("23.5.0")!;
  });

  await check(12, "A clean clone installs, builds and starts with one command", async () => {
    const vault = await startClone("pnpm", ["start"]);
    return `pnpm start, then a funded account and vault ${vault}`;
  });

  await check(25, "A clean clone also starts where pnpm is not installed", async () => {
    const { packageManager } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { packageManager: string };
    const command = `npx --yes ${packageManager} start`;
    for (const file of ["AGENTS.md", "README.md"]) {
      assert(readFileSync(join(ROOT, file), "utf8").includes(command), `${file} does not give the command ${command}`);
    }
    // A path with Node and the system's own tools, and nothing else.
    const tools = mkdtempSync(join(tmpdir(), "sluice-path-"));
    for (const name of ["node", "npm", "npx"]) symlinkSync(join(dirname(process.execPath), name), join(tools, name));
    const PATH = `${tools}:/usr/bin:/bin`;
    try {
      const found = spawnSync("/bin/sh", ["-c", "command -v pnpm"], { env: { PATH }, encoding: "utf8" }).stdout.trim();
      assert(found === "", `pnpm is still on the path at ${found}`);
      const [program, ...args] = command.split(" ");
      const vault = await startClone(program!, args, { PATH });
      return `${command}, then a funded account and vault ${vault}`;
    } finally {
      rmSync(tools, { recursive: true, force: true });
    }
  });
}

/** Clones the last commit, starts it, and waits for its account and vault. */
async function startClone(program: string, args: string[], extra: Record<string, string> = {}): Promise<string> {
  const generated = /^(docs\/(screenshots\/|verification-run\.txt)|evidence\/|README\.md|SUBMISSION\.md)/;
  const dirty = git("status", "--porcelain").split("\n").filter((line) => line && !generated.test(line.slice(3)));
  assert(dirty.length === 0, `Commit first, or the clone will not contain what is being checked:\n${dirty.join("\n")}`);

  const directory = mkdtempSync(join(tmpdir(), "sluice-clone-"));
  const clone = join(directory, "sluice");
  execFileSync("git", ["clone", "--quiet", ROOT, clone]);
  const port = await freePort();
  // What a new shell would have: none of this project's settings, nor those pnpm passes to scripts.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SLUICE_|p?npm_|INIT_CWD$|NODE_ENV$)/i.test(name)));
  const child = spawn(program, args, {
    cwd: clone,
    env: { ...env, ...extra, SLUICE_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  let output = "";
  let exited: number | null | undefined;
  child.on("exit", (code) => (exited = code));
  child.stdout.on("data", (chunk: Buffer) => (output += chunk));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk));
  try {
    const client = new Client(`http://localhost:${port}`);
    const answered = async () => exited !== undefined || (await client.overview()).operator;
    await until("the clone to answer", answered, 240_000).catch((error: Error) => {
      throw new Error(`${error.message}\n${output.slice(-1_500)}`);
    });
    assert(exited === undefined, `It stopped with code ${exited}:\n${output.slice(-1_500)}`);
    const page = await (await fetch(client.url)).text();
    assert(page.includes('<div id="root">'), "The console was not served");
    return (await client.ready()).samples.vault as string;
  } finally {
    // The whole process group, so that the service under pnpm stops too.
    if (exited === undefined) process.kill(-child.pid!, "SIGTERM");
    await sleep(1_500);
    rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}

// ---------------------------------------------------------------------------

const JARGON = new RegExp(["CAP-84", "strkey", "XDR", "Soroban"].join("|"), "i");
const ROUTES = { compose: "/", queue: "/queue", integrate: "/integrate", evidence: "/evidence" } as const;

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", typeof name === "string" ? { name, exact: true } : { name });

async function assertPlain(page: Page, where: string): Promise<void> {
  // Visible words, plus what a screen reader is given.
  const text = await page.evaluate(() =>
    [
      document.body.innerText,
      ...[...document.querySelectorAll("[aria-label], [placeholder]")].flatMap((e) => [
        e.getAttribute("aria-label") ?? "",
        e.getAttribute("placeholder") ?? "",
      ]),
    ].join("\n"),
  );
  const found = JARGON.exec(text);
  assert(!found, `"${found?.[0]}" appears on ${where}`);
}

async function assertAccessible(page: Page, where: string): Promise<void> {
  // Entry animations fade text in, which would be measured as low contrast.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
  assert(
    bad.length === 0,
    `${where}: ${bad.map((v) => `${v.id} (${v.nodes.map((n) => `${n.target.join(" ")}: ${n.any[0]?.message ?? ""}`).slice(0, 3).join("; ")})`).join(", ")}`,
  );
}

async function interfaceChecks(browser: Browser, fresh: RunningService): Promise<void> {
  say("\nInterface");
  const base = fresh.client.url;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  let plainScreens = 0;
  const plain = async (where: string) => {
    await assertPlain(page, where);
    plainScreens++;
  };
  const jargon: Error[] = [];
  const watchWords = (where: string) => plain(where).catch((error: Error) => void jargon.push(error));

  await check(13, "The seven-step walk completes in the console on an empty database", async () => {
    same((await fresh.client.send("GET", "/api/withdrawals")).body.withdrawals.length, 0, "withdrawals at the start");
    // 1. The account is opened and funded without being asked.
    await page.goto(base);
    await watchWords("set-up");
    const first = button(page, "Use this address and do a dry run");
    await first.waitFor({ timeout: 240_000 });
    await watchWords("the first run");
    // 2 and 3. A sample address is chosen, explained, and tried without sending.
    await first.click();
    await page.getByTestId("dry-run").waitFor({ timeout: 45_000 });
    const card = page.getByTestId("route-card");
    assert((await card.innerText()).includes("smart contract address with a customer number"), "The route was not explained");
    assert(/simulated, not submitted/i.test(await page.getByTestId("dry-run").innerText()), "The dry run is not labelled");
    await watchWords("the dry run");
    // 4. Sent. The button says how much and to what.
    await button(page, "Send 25 TUSD to a contract address with a customer number").click();
    // 5. The receipt.
    const receipt = page.getByRole("dialog");
    await receipt.waitFor({ timeout: 90_000 });
    const text = await receipt.innerText();
    assert(/confirmed on ledger/i.test(text), "The receipt is not headed as confirmed");
    assert(text.includes("25 TUSD sent to a contract address with a customer number"), "The receipt does not restate the facts");
    const [row] = (await fresh.client.send("GET", "/api/withdrawals")).body.withdrawals;
    const fact = await recorded(row.receipt.hash);
    assert(text.includes(`to_muxed_id: ${fact.id}`), "The receipt does not show the recorded id");
    assert(text.includes(String(fact.ledger)), "The receipt does not show the ledger");
    same(await receipt.locator(`a[href$="${row.receipt.hash}"]`).count(), 1, "links to the transaction");
    await watchWords("the receipt");
    // 6. The queue.
    await receipt.getByRole("link", { name: "See it in the queue" }).click();
    await page.locator('tr[data-state="settled"]').waitFor();
    await watchWords("the queue");
    // 7. The evidence.
    await page.getByRole("link", { name: "Evidence", exact: true }).click();
    const proof = page.getByTestId("proof");
    await proof.first().waitFor();
    same(await proof.locator(`a[href$="${row.receipt.hash}"]`).count(), 1, "evidence links to the transaction");
    await watchWords("the evidence");
    // The prompt has done its job and does not come back.
    await page.getByRole("link", { name: "Compose", exact: true }).click();
    await button(page, "muxed contract").waitFor();
    same(await button(page, "Use this address and do a dry run").count(), 0, "first-run prompts after sending");
    assert(problems.length === 0, `Browser errors: ${problems.join("; ")}`);
    return `2 clicks from first screen to receipt, nothing typed\n${row.receipt.hash}`;
  });

  await check(14, "The route card answers a muxed contract address within 500ms", async () => {
    const { samples } = await fresh.client.overview();
    await page.goto(base);
    await button(page, "muxed contract").waitFor();
    const address = encodeMuxedContract(samples.vault, 987_654_321n);
    const elapsed = await page.evaluate(async (value) => {
      const field = document.querySelector<HTMLInputElement>("input[aria-describedby]")!;
      const card = document.querySelector('[data-testid="route-card"]')!;
      const started = performance.now();
      const answered = new Promise<number>((resolve) => {
        new MutationObserver(() => {
          const text = card.textContent ?? "";
          if (/Contract transfer/.test(text) && text.includes("987654321")) resolve(performance.now() - started);
        }).observe(card, { childList: true, subtree: true, characterData: true });
      });
      field.focus();
      document.execCommand("insertText", false, value);
      return Promise.race([answered, new Promise<number>((resolve) => setTimeout(() => resolve(Infinity), 5_000))]);
    }, address);
    assert(elapsed < 500, `It took ${elapsed}ms`);
    return `${elapsed.toFixed(0)}ms`;
  });

  await check(15, "The receipt appears only once the ledger's record has arrived", async () => {
    await page.goto(base);
    await button(page, "muxed contract").click();
    await button(page, "Do a dry run").click();
    await page.getByTestId("dry-run").waitFor({ timeout: 45_000 });

    // Let the transfer settle, but keep that news from the page.
    let holding = true;
    let hash = "";
    await page.route(/\/api\/withdrawals\/wd_[0-9a-f]+$/, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as Json;
      if (body.withdrawal.receipt) hash = body.withdrawal.receipt.hash;
      if (holding && body.withdrawal.receipt) {
        // Worse than late: it claims to be settled and has no record to show.
        body.withdrawal.receipt = null;
        return route.fulfill({ response, json: body });
      }
      return route.fulfill({ response, json: body });
    });
    await button(page, /^Send 25 TUSD/).click();
    await until("the transfer to settle", async () => hash !== "", 90_000);
    await sleep(2_500);
    same(await page.getByRole("dialog").count(), 0, "receipts shown without a ledger record");
    holding = false;
    // The page stopped asking when told it was settled, so open it from the queue.
    await page.goto(`${base}/queue`);
    await page.getByRole("button", { name: /^Open/ }).first().click();
    const receipt = page.getByRole("dialog");
    await receipt.waitFor();
    same(await receipt.locator(`a[href$="${hash}"]`).count(), 1, "links to the transaction");
    await page.unroute(/\/api\/withdrawals\/wd_[0-9a-f]+$/);
  });

  await check(22, "A slow, older reading never replaces a newer one", async () => {
    await page.goto(base);
    await button(page, "muxed contract").click();
    await button(page, "Do a dry run").click();
    await page.getByTestId("dry-run").waitFor({ timeout: 45_000 });
    const rail = page.locator("header.rail");
    // Hold one reading taken before the payment, and deliver it after.
    let deliver: (() => void) | undefined;
    let caught: (() => void) | undefined;
    const taken = new Promise<void>((resolve) => (caught = resolve));
    const landed = new Promise<void>((resolve) => {
      void page.route("**/api/operators/current", async (route) => {
        if (deliver) return route.continue();
        const response = await route.fetch();
        const body = (await response.json()) as Json;
        body.assets[0].balance = "11111";
        await new Promise<void>((release) => {
          deliver = release;
          caught!();
        });
        await route.fulfill({ response, json: body });
        resolve();
      });
    });
    await taken;
    await button(page, /^Send 25 TUSD/).click();
    await page.getByRole("dialog").waitFor({ timeout: 90_000 });
    await sleep(3_000);
    deliver!();
    await landed;
    await sleep(500);
    assert(!(await rail.innerText()).includes("11,111"), "An old balance came back");
    await page.unroute("**/api/operators/current");
  });

  await check(16, "The main flow uses no protocol terms", async () => {
    await page.goto(base);
    await button(page, "muxed contract").click();
    await page.getByText("Memo and backup address").click();
    await page.getByLabel("Memo", { exact: true }).fill("order 7");
    await page.getByTestId("route-card").getByText("Blocked", { exact: true }).waitFor();
    await watchWords("a blocked memo");
    await button(page, "Remove the memo").click();
    await page.getByLabel("Asset", { exact: true }).selectOption({ label: "PTS: Points, a custom token" });
    await watchWords("a blocked token");
    await button(page, "Use a sample account").click();
    await button(page, "Use the backup address").click();
    await watchWords("the backup address");
    await button(page, "Cancel").click();
    await page.getByLabel("Destination").fill("GABC");
    await button(page, "Do a dry run").click();
    await watchWords("an unreadable address");
    for (const name of ["classic", "muxed", "contract"]) {
      await button(page, name).click();
      await watchWords(`a ${name} address`);
    }
    if (jargon[0]) throw jargon[0];
    return `${plainScreens} screens read`;
  });

  mkdirSync(join(ROOT, "docs/screenshots"), { recursive: true });
  const themed = async (theme: "light" | "dark", visit: (name: string, target: Page) => Promise<void>) => {
    const themedContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await themedContext.addInitScript((value) => localStorage.setItem("sluice-theme", value), theme);
    const target = await themedContext.newPage();
    for (const [name, path] of Object.entries(ROUTES)) {
      await target.goto(base + path);
      await target.getByText("Paying account", { exact: true }).waitFor();
      if (name === "compose") {
        await button(target, "muxed contract").click();
        await button(target, "Do a dry run").click();
        await target.getByTestId("dry-run").waitFor({ timeout: 45_000 });
      }
      if (name === "queue") await target.locator("tbody tr").first().waitFor();
      if (name === "evidence") await target.getByTestId("proof").first().waitFor();
      await target.waitForLoadState("networkidle");
      await target.evaluate(() => document.fonts.ready.then(() => undefined));
      await sleep(1_200);
      await visit(name, target);
    }
    await themedContext.close();
  };

  await check(17, "No serious or critical accessibility problems on any route", async () => {
    let screens = 0;
    for (const theme of ["light", "dark"] as const) {
      await themed(theme, async (name, target) => {
        await assertAccessible(target, `${name} in ${theme}`);
        screens++;
        if (name === "queue") {
          await target.locator('tr[data-state="settled"]').first().getByRole("button", { name: /^Open/ }).click();
          await target.getByRole("dialog").waitFor();
          await assertAccessible(target, `receipt in ${theme}`);
          screens++;
        }
        if (name === "compose") {
          await target.getByText("Memo and backup address").click();
          await target.getByLabel("Memo", { exact: true }).fill("order 7");
          await assertAccessible(target, `blocked compose in ${theme}`);
          screens++;
        }
      });
    }
    // The static evidence file is read by the same people.
    await page.goto(`file://${join(ROOT, "evidence/index.html")}`);
    await assertAccessible(page, "evidence/index.html");
    // Every control on Compose can be reached with Tab alone, and shows it.
    await page.goto(base);
    await button(page, "muxed contract").waitFor();
    const expected = await page.locator("a[href]:visible, button:visible:enabled, input:visible:enabled, select:visible:enabled, summary:visible").count();
    const reached = new Set<string>();
    for (let i = 0; i < expected + 4; i++) {
      await page.keyboard.press("Tab");
      const focus = await page.evaluate(() => {
        const element = document.activeElement!;
        const all = [...document.querySelectorAll("*")];
        const { outlineStyle, outlineWidth } = getComputedStyle(element);
        return { at: all.indexOf(element), body: element === document.body, ring: outlineStyle === "solid" && outlineWidth === "3px", html: element.outerHTML.slice(0, 90) };
      });
      if (focus.body) continue;
      assert(focus.ring, `No visible focus on ${focus.html}`);
      reached.add(String(focus.at));
    }
    assert(reached.size >= expected, `Tab reached ${reached.size} of ${expected} controls`);
    return `${screens + 1} screens, and ${reached.size} controls reached by keyboard`;
  });

  await check(18, "Every route is captured in light and dark at 1280x800", async () => {
    for (const theme of ["light", "dark"] as const) {
      await themed(theme, async (name, target) => {
        await target.screenshot({ path: join(ROOT, `docs/screenshots/${name}-${theme}.png`) });
      });
    }
    same(readdirSync(join(ROOT, "docs/screenshots")).filter((file) => file.endsWith(".png")).length, 8, "screenshots");
  });

  await context.close();
}

// ---------------------------------------------------------------------------

async function design(browser: Browser, fresh: RunningService): Promise<void> {
  say("\nDesign conformance");
  await check(19, "Every colour, type size, radius and spacing value is a design token", () => {
    const directory = join(ROOT, "apps/console/dist/assets");
    const files = readdirSync(directory).filter((file) => file.endsWith(".css"));
    assert(files.length > 0, "No compiled CSS was found");
    const result = checkDesign(files.map((file) => readFileSync(join(directory, file), "utf8")).join("\n"));
    assert(result.problems.length === 0, result.problems.join("\n"));
    return `${result.checked} values checked in the compiled CSS`;
  });

  await check(23, "Only open fonts are shipped, and one mark is used everywhere", async () => {
    const shipped = git("ls-files", "--cached", "--others", "--exclude-standard").split("\n").filter((file) => /\.(woff2?|ttf|otf)$/.test(file));
    const licences: Record<string, string> = { "schibsted-grotesk": "SCHIBSTED-GROTESK-LICENSE.txt", "jetbrains-mono": "JetBrainsMono-LICENSE.txt" };
    for (const file of shipped) {
      const family = Object.keys(licences).find((name) => file.startsWith(`apps/console/public/fonts/${name}-`));
      assert(family, `${file} has no licence on record`);
      const text = readFileSync(join(ROOT, "apps/console/public/fonts", licences[family]!), "utf8");
      assert(/SIL Open Font License, Version 1\.1/i.test(text), `${licences[family]} is not the Open Font License`);
    }
    const drawing = (svg: string) =>
      [...svg.matchAll(/<path d="([^"]+)"(?: stroke-width="([^"]+)")? fill="([^"]+)" stroke="([^"]+)"/g)].map((path) => path.slice(1).join("|")).join("\n");
    const mark = drawing(readFileSync(join(ROOT, "apps/console/src/mark.svg"), "utf8"));
    same(mark.split("\n").length, 6, "strokes and leaves in the mark");

    const context = await browser.newContext();
    const page = await context.newPage();
    const places: [string, string][] = [
      ["rail", `${fresh.client.url}/`],
      ["evidence page", `${fresh.client.url}/evidence`],
      ["static evidence", `file://${join(ROOT, "evidence/index.html")}`],
    ];
    for (const [where, url] of places) {
      await page.goto(url);
      await page.locator(".mark svg").first().waitFor();
      const used = await page.locator(".mark").evaluateAll((marks) => marks.map((element) => element.innerHTML));
      same(used.length, where === "evidence page" ? 2 : 1, `marks on the ${where}`);
      for (const svg of used) same(drawing(svg), mark, `mark on the ${where}`);
      assert(await page.evaluate(() => document.fonts.ready.then(() => document.fonts.check('600 32px "Schibsted Grotesk"'))), `The typeface did not load on the ${where}`);
    }
    await page.goto(fresh.client.url);
    const icon = await page.evaluate(async () => (await fetch(document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href)).text());
    same(drawing(icon.replaceAll("'", '"')), mark, "browser icon");
    await context.close();
    return `${shipped.length} font files, all under the SIL Open Font License 1.1`;
  });

  await check(20, "Reduced motion keeps the fades and drops every movement", async () => {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto(fresh.client.url);
    await button(page, "muxed contract").waitFor();
    const result = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return {
        rises: [root.getPropertyValue("--rise-panel"), root.getPropertyValue("--rise-sheet")].map((value) => parseFloat(value)),
        drawn: document.querySelectorAll(".mark--draw").length,
        fades: getComputedStyle(document.querySelector(".enter")!).animationName,
      };
    });
    same(result.rises.join(), "0,0", "distances moved");
    same(result.drawn, 0, "animated marks");
    same(result.fades, "enter", "entry animation");
    await context.close();
  });
}

async function adoption(fresh: RunningService): Promise<void> {
  say("\nAdoption");
  await check(21, "The documented install line and example work, and the old path does not", async () => {
    const directory = mkdtempSync(join(tmpdir(), "sluice-adopt-"));
    try {
      writeFileSync(join(directory, "package.json"), '{ "name": "payouts", "private": true, "type": "module" }');
      execFileSync(
        "npm",
        ["install", "--no-audit", "--no-fund", `${fresh.client.url}/downloads/sluice-core.tgz`, "@stellar/stellar-sdk@17.5.0"],
        { cwd: directory, stdio: "pipe" },
      );
      for (const file of ["before.mjs", "payout.mjs"]) {
        writeFileSync(join(directory, file), readFileSync(join(ROOT, "docs/examples", file)));
      }
      const signer = Keypair.random();
      await ledger.fundAddress(signer.publicKey());
      const { samples } = await fresh.client.overview();
      const destination = encodeMuxedContract(samples.vault, 77n);
      writeFileSync(
        join(directory, "run.mjs"),
        `import { Keypair } from "@stellar/stellar-sdk";
         import { payOut } from "./payout.mjs";
         import { payOut as before } from "./before.mjs";
         const signer = Keypair.fromSecret(process.env.SIGNER);
         const payment = { signer, destination: ${JSON.stringify(destination)}, asset: "native", amount: "1.5" };
         const old = await before(payment).then(() => "sent", (error) => error.message);
         const { sent, receipt } = await payOut(payment);
         console.log(JSON.stringify({ old, sent, hash: receipt?.hash, id: String(receipt?.toMuxedId) }));`,
      );
      const output = execFileSync("node", ["run.mjs"], {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, SIGNER: signer.secret() },
      });
      const result = JSON.parse(output) as { old: string; sent: boolean; hash: string; id: string };
      same(result.old, "destination is invalid", "error from the old path");
      same(result.sent, true, "sent");
      same(result.id, "77", "id on the receipt");
      same((await recorded(result.hash)).id, 77n, "id on the ledger");
      return result.hash;
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

// ---------------------------------------------------------------------------

say(`Sluice verification, ${new Date().toISOString()}`);
say(`Commit ${git("rev-parse", "--short", "HEAD").trim()}, Node ${process.version}, Stellar testnet`);

await check(0, "Types and unit tests pass", () => {
  execFileSync("pnpm", ["typecheck"], { cwd: ROOT, stdio: "pipe" });
  execFileSync("pnpm", ["test"], { cwd: ROOT, stdio: "pipe" });
});

if (!existsSync(chromium.executablePath())) {
  console.log("Installing the browser used for the interface checks...");
  execFileSync("pnpm", ["exec", "playwright", "install", "chromium"], { cwd: ROOT, stdio: "inherit" });
}
const browser = await chromium.launch();
const services: RunningService[] = [];
try {
  await routing();
  const forLedger = await startService();
  services.push(forLedger);
  await live(forLedger);
  const forConsole = await startService();
  services.push(forConsole);
  await interfaceChecks(browser, forConsole);
  await design(browser, forConsole);
  await adoption(forConsole);
  await completeness();
} catch (error) {
  failures++;
  say(`FAIL      ${(error as Error).stack ?? String(error)}`);
} finally {
  await browser.close();
  await Promise.all(services.map((service) => stopProcess(service.process)));
}

say(failures === 0 ? "\nAll checks passed." : `\n${failures} failed.`);
writeFileSync(join(ROOT, "docs/verification-run.txt"), `${lines.join("\n")}\n`);
process.exit(failures === 0 ? 0 : 1);
