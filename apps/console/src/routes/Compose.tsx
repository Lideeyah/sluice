import {
  checkAsset,
  checkMemo,
  classify,
  encodeMuxedContract,
  routeFor,
  SluiceError,
  type Destination,
  type MemoInput,
  type Problem,
  type Remedy,
} from "@sluice/core/routing";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useSearchParams } from "react-router";
import { api, problemFrom, type ApiProblem, type Instruction, type Overview, type Withdrawal } from "../api.js";
import { AddressChip } from "../components/AddressChip.js";
import { Disclosure, Loading, Select } from "../components/basics.js";
import { DryRunPanel } from "../components/DryRunPanel.js";
import { ProblemNote } from "../components/ProblemNote.js";
import { Receipt } from "../components/Receipt.js";
import { RouteCard } from "../components/RouteCard.js";
import { SendingPanel } from "../components/SendingPanel.js";
import { useOverview } from "../overview.js";
import { CLASS_NAME, grouped } from "../words.js";

interface Form {
  destination: string;
  asset: string;
  otherAsset: string;
  amount: string;
  memoType: MemoInput["type"];
  memo: string;
  fallback: string;
}

const EMPTY: Form = { destination: "", asset: "", otherAsset: "", amount: "", memoType: "text", memo: "", fallback: "" };
const OTHER = "other";
const SAMPLE_AMOUNT = "25";

const memoOf = (form: Form): MemoInput | undefined =>
  form.memo.trim() === "" ? undefined : { type: form.memoType, value: form.memo.trim() };

function instructionOf(form: Form): Instruction {
  const memo = memoOf(form);
  return {
    destination: form.destination.trim(),
    asset: form.asset === OTHER ? form.otherAsset.trim() : form.asset,
    amount: form.amount.trim().replaceAll(",", ""),
    ...(memo ? { memo } : {}),
    ...(form.fallback.trim() ? { fallbackDestination: form.fallback.trim() } : {}),
  };
}

type Reading = { destination: Destination } | { problem: Problem } | undefined;

function read(address: string): Reading {
  if (address.trim() === "") return undefined;
  try {
    return { destination: classify(address) };
  } catch (error) {
    if (error instanceof SluiceError) return { problem: error.problem };
    throw error;
  }
}

const order = (i: number) => ({ "--i": i }) as CSSProperties;

export function Compose() {
  const { overview, problem: unreachable, refresh, noteSettled } = useOverview();
  const [form, setForm] = useState<Form>(EMPTY);
  const [withdrawal, setWithdrawal] = useState<Withdrawal>();
  const [failure, setFailure] = useState<ApiProblem>();
  const [busy, setBusy] = useState<"dry-run" | "send" | "top-up">();
  const [attempted, setAttempted] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [query, setQuery] = useSearchParams();
  const [sampleCustomer] = useState(() => BigInt(1000 + Math.floor(Math.random() * 9000)));
  /** One key per dry run, so pressing Send twice is one instruction. */
  const releaseKey = useRef("");
  const generation = useRef(0);
  const ids = useId();
  const destinationField = useRef<HTMLInputElement>(null);
  const amountField = useRef<HTMLInputElement>(null);
  const fallbackField = useRef<HTMLInputElement>(null);

  // The paying account's first asset is the obvious one to start with.
  const firstAsset = overview?.assets[0]?.ref;
  useEffect(() => {
    if (firstAsset) setForm((current) => (current.asset === "" ? { ...current, asset: firstAsset } : current));
  }, [firstAsset]);

  const reading = useMemo(() => read(form.destination), [form.destination]);
  const destination = reading && "destination" in reading ? reading.destination : undefined;
  const held = overview?.assets.find((asset) => asset.ref === form.asset);

  /** What can be said before asking the network anything. */
  const localProblem = useMemo(() => {
    if (!destination) return undefined;
    const asset = held && { kind: held.kind, contractDeployed: true };
    return checkMemo(destination.class, memoOf(form)) ?? (asset && checkAsset(destination.class, asset, form.fallback));
  }, [destination, held, form]);

  const change = useCallback((changes: Partial<Form>) => {
    generation.current++;
    setForm((current) => ({ ...current, ...changes }));
    setWithdrawal(undefined);
    setFailure(undefined);
    setAttempted(false);
  }, []);

  const clear = useCallback(() => {
    change({ ...EMPTY, asset: firstAsset ?? "" });
    setReceiptOpen(false);
    setOptionsOpen(false);
  }, [change, firstAsset]);

  // Opened from the queue to continue one that was started earlier.
  const resumed = query.get("withdrawal");
  useEffect(() => {
    if (!resumed || !overview) return;
    setQuery({}, { replace: true });
    void api
      .withdrawal(resumed)
      .then(({ withdrawal: found }) => {
        const listed = overview.assets.some((asset) => asset.ref === found.asset.ref);
        change({
          destination: found.destination.address,
          asset: listed ? found.asset.ref : OTHER,
          otherAsset: listed ? "" : found.asset.ref,
          amount: found.amount,
          memoType: found.memo?.type ?? "text",
          memo: found.memo?.value ?? "",
          fallback: found.fallbackDestination ?? "",
        });
        releaseKey.current = crypto.randomUUID();
        setWithdrawal(found);
      })
      .catch((error: unknown) => setFailure(problemFrom(error)));
  }, [resumed, overview, setQuery, change]);

  const dryRun = async (from: Form = form, existing: Withdrawal | undefined = withdrawal) => {
    setAttempted(true);
    setFailure(undefined);
    const parsed = read(from.destination);
    if (!parsed || "problem" in parsed) {
      destinationField.current?.focus();
      return;
    }
    if (from.amount.trim() === "") {
      amountField.current?.focus();
      return;
    }
    const mine = generation.current;
    setBusy("dry-run");
    try {
      let next = existing ?? (await api.create(instructionOf(from), crypto.randomUUID()));
      if (next.state !== "blocked" || existing) next = await api.dryRun(next.id);
      if (mine !== generation.current) return; // The form changed while this was running.
      releaseKey.current = crypto.randomUUID();
      setWithdrawal(next);
    } catch (error) {
      if (mine === generation.current) setFailure(problemFrom(error));
    } finally {
      setBusy(undefined);
    }
  };

  const send = async () => {
    if (!withdrawal) return;
    setBusy("send");
    setFailure(undefined);
    try {
      setWithdrawal(await api.release(withdrawal.id, releaseKey.current));
    } catch (error) {
      setFailure(problemFrom(error));
      // The service may have moved it on, for example to blocked.
      const latest = await api.withdrawal(withdrawal.id).catch(() => undefined);
      if (latest) setWithdrawal(latest.withdrawal);
    } finally {
      setBusy(undefined);
    }
  };

  const topUp = async () => {
    setBusy("top-up");
    try {
      await api.topUp();
      await refresh();
      await dryRun();
    } catch (error) {
      setFailure(problemFrom(error));
    } finally {
      setBusy(undefined);
    }
  };

  // Follow it until the ledger has answered, and then until the vault has.
  const inFlight = withdrawal?.state === "submitting" || withdrawal?.state === "pending";
  const creditDue = withdrawal?.receipt?.credit?.state === "due";
  const id = withdrawal?.id;
  useEffect(() => {
    if (!id || !(inFlight || creditDue)) return;
    let stopped = false;
    let timer: number;
    const look = async () => {
      const latest = await api.withdrawal(id).catch(() => undefined);
      if (stopped) return;
      if (latest) setWithdrawal(latest.withdrawal);
      timer = window.setTimeout(() => void look(), 800);
    };
    timer = window.setTimeout(() => void look(), 800);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id, inFlight, creditDue]);

  const settledHash = withdrawal?.receipt?.hash;
  useEffect(() => {
    if (!settledHash) return;
    setReceiptOpen(true);
    noteSettled();
    void refresh();
  }, [settledHash, refresh, noteSettled]);

  const useSample = (address: string) => {
    const next: Form = { ...EMPTY, destination: address, asset: firstAsset ?? "", amount: form.amount || SAMPLE_AMOUNT };
    change(next);
    return next;
  };

  const act = (remedy: Remedy, problem: ApiProblem) => {
    switch (remedy) {
      case "edit-destination":
        return destinationField.current?.focus();
      case "edit-amount":
        return amountField.current?.focus();
      case "remove-memo":
        return change({ memo: "" });
      case "choose-asset":
        return document.getElementById(`${ids}asset`)?.focus();
      case "use-fallback":
        return change({ destination: problem.fallback ?? form.fallback, fallback: "" });
      case "add-fallback":
        setOptionsOpen(true);
        return requestAnimationFrame(() => fallbackField.current?.focus());
      case "top-up":
        return void topUp();
      case "dry-run-again":
        return void dryRun();
      case "wait":
        return undefined;
    }
  };

  const ready = overview?.setup.status === "ready";
  const checked = withdrawal?.state === "simulated";
  const sent = inFlight || withdrawal?.state === "settled";
  const unreadable = reading && "problem" in reading ? reading.problem : undefined;
  // Someone still typing has not made a mistake. A secret key is the exception.
  const showUnreadable = unreadable && (attempted || unreadable.code === "ADDRESS_IS_SECRET");
  const amountMissing = attempted && destination !== undefined && form.amount.trim() === "";
  const shownProblem: ApiProblem | undefined =
    (showUnreadable ? unreadable : undefined) ?? localProblem ?? failure ?? withdrawal?.problem ?? undefined;

  return (
    <div className="content">
      <h1 className="t-display enter">Send a withdrawal</h1>

      <div className="compose">
        <div className="stack stack--loose">
          {unreachable && !overview && (
            <section className="panel" role="alert">
              <ProblemNote problem={unreachable} />
            </section>
          )}
          {overview && !ready && <SetupPanel overview={overview} onRetry={() => void api.seed().catch(() => undefined).then(refresh)} />}
          {overview && ready && !overview.hasSettled && form.destination === "" && (
            <FirstRun
              customer={sampleCustomer}
              address={encodeMuxedContract(overview.samples.vault, sampleCustomer)}
              onUse={(address) => void dryRun(useSample(address), undefined)}
            />
          )}

          <form
            className="panel enter"
            style={order(1)}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (busy || sent) return;
              void (checked ? send() : dryRun());
            }}
          >
            {busy === "dry-run" && <Loading label="Doing the dry run" />}

            <div className="field">
              <label className="t-label" htmlFor={`${ids}destination`}>
                Destination
              </label>
              <input
                ref={destinationField}
                id={`${ids}destination`}
                className="input t-data"
                value={form.destination}
                onChange={(event) => change({ destination: event.target.value })}
                placeholder="Paste the address the customer gave you"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                disabled={sent}
                aria-invalid={showUnreadable ? true : undefined}
                aria-describedby={`${ids}route`}
              />
              {overview && ready && !sent && (
                <div className="row row--tight">
                  <span className="t-label muted">Try a sample:</span>
                  {(
                    [
                      ["muxed contract", encodeMuxedContract(overview.samples.vault, sampleCustomer)],
                      ["contract", overview.samples.contract],
                      ["muxed", overview.samples.muxed],
                      ["classic", overview.samples.classic],
                    ] as const
                  ).map(([name, address]) => (
                    <button key={name} type="button" className="text-button" onClick={() => useSample(address)}>
                      {name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="fields">
              <div className="field">
                <label className="t-label" htmlFor={`${ids}amount`}>
                  Amount
                </label>
                <input
                  ref={amountField}
                  id={`${ids}amount`}
                  className="input t-data-lg"
                  value={form.amount}
                  onChange={(event) => change({ amount: event.target.value })}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                  disabled={sent}
                  aria-invalid={amountMissing ? true : undefined}
                  aria-describedby={`${ids}available`}
                />
                <p className="t-label muted" id={`${ids}available`}>
                  {amountMissing
                    ? "Enter the amount to send."
                    : held?.balance != null
                      ? `${grouped(held.balance)} ${held.code} available`
                      : ""}
                </p>
              </div>
              <div className="field">
                <label className="t-label" htmlFor={`${ids}asset`}>
                  Asset
                </label>
                <Select
                  id={`${ids}asset`}
                  value={form.asset}
                  onChange={(asset) => change({ asset })}
                  options={[
                    ...(overview?.assets ?? []).map((asset) => ({ value: asset.ref, label: `${asset.code}: ${asset.name}` })),
                    { value: OTHER, label: "Another asset" },
                  ]}
                />
                {form.asset === OTHER && (
                  <input
                    className="input t-data"
                    aria-label="Asset code and issuer, or token contract address"
                    placeholder="CODE:ISSUER or contract address"
                    value={form.otherAsset}
                    onChange={(event) => change({ otherAsset: event.target.value })}
                    spellCheck={false}
                  />
                )}
              </div>
            </div>

            <details className="disclosure" open={optionsOpen} onToggle={(event) => setOptionsOpen(event.currentTarget.open)}>
              <summary className="t-label">
                <OptionsArrow />
                Memo and backup address
              </summary>
              <div className="disclosure__body">
                <div className="fields">
                  <div className="field">
                    <label className="t-label" htmlFor={`${ids}memo`}>
                      Memo
                    </label>
                    <input
                      id={`${ids}memo`}
                      className="input"
                      value={form.memo}
                      onChange={(event) => change({ memo: event.target.value })}
                      disabled={sent}
                    />
                  </div>
                  <div className="field">
                    <label className="t-label" htmlFor={`${ids}memo-type`}>
                      Memo is
                    </label>
                    <Select
                      id={`${ids}memo-type`}
                      value={form.memoType}
                      onChange={(memoType) => change({ memoType: memoType as MemoInput["type"] })}
                      options={[
                        { value: "text", label: "Text" },
                        { value: "id", label: "A number" },
                      ]}
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="t-label" htmlFor={`${ids}fallback`}>
                    Backup address
                  </label>
                  <input
                    ref={fallbackField}
                    id={`${ids}fallback`}
                    className="input t-data"
                    value={form.fallback}
                    onChange={(event) => change({ fallback: event.target.value })}
                    placeholder="A standard account for the same customer, starting with G"
                    spellCheck={false}
                    disabled={sent}
                    aria-describedby={`${ids}fallback-help`}
                  />
                  <p className="t-label muted" id={`${ids}fallback-help`}>
                    Offered if the asset cannot reach the destination.
                    {overview && ready && (
                      <>
                        {" "}
                        <button type="button" className="text-button" onClick={() => change({ fallback: overview.samples.classic })}>
                          Use a sample account
                        </button>
                      </>
                    )}
                  </p>
                </div>
              </div>
            </details>

            <div className="row">
              <button type="submit" className="button button--primary" disabled={!ready || busy !== undefined || sent}>
                {busy === "send" || inFlight
                  ? "Sending"
                  : sent
                    ? "Sent"
                    : busy === "dry-run"
                      ? "Doing the dry run"
                      : checked && destination
                        ? `Send ${grouped(withdrawal.amount)} ${withdrawal.asset.code} to ${CLASS_NAME[destination.class]}`
                        : "Do a dry run"}
              </button>
              {(form.destination !== "" || form.amount !== "") && !sent && (
                <button type="button" className="button" onClick={clear}>
                  Cancel
                </button>
              )}
            </div>
            <p className="t-label muted">
              {checked
                ? "Sending cannot be undone. This is the last step."
                : sent
                  ? ""
                  : "A dry run tries the transfer without sending anything."}
            </p>
          </form>
        </div>

        <div className="compose__aside" id={`${ids}route`}>
          <RouteCard
            style={order(2)}
            destination={destination}
            incomplete={unreadable !== undefined && !showUnreadable}
            route={destination && (withdrawal && withdrawal.route !== "blocked" ? withdrawal.route : routeForAsset(destination, held?.kind))}
            explanation={withdrawal?.explanation ?? (destination && routeFor(destination.class).explanation)}
            problem={shownProblem}
            busy={busy !== undefined}
            onRemedy={act}
          />
          {withdrawal?.simulation && !sent && !shownProblem && <DryRunPanel withdrawal={withdrawal} />}
          {inFlight && withdrawal && <SendingPanel withdrawal={withdrawal} />}
        </div>
      </div>

      {receiptOpen && withdrawal && <Receipt withdrawal={withdrawal} onClose={clear} onNew={clear} />}
    </div>
  );
}

/** A custom token always moves through its contract, whatever kind of address receives it. */
function routeForAsset(destination: Destination, kind: Overview["assets"][number]["kind"] | undefined) {
  return kind === "token" ? "contract-transfer" : routeFor(destination.class).route;
}

function OptionsArrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M 6 3.5 L 10.5 8 L 6 12.5" />
    </svg>
  );
}

function FirstRun({ customer, address, onUse }: { customer: bigint; address: string; onUse: (address: string) => void }) {
  return (
    <section className="panel enter" aria-label="Your first transfer">
      <h2 className="t-title">Make your first transfer</h2>
      <p>
        This address belongs to customer {customer.toString()} of a demo institution. One contract receives for every
        customer, and the number inside the address says who the money is for.
      </p>
      <AddressChip address={address} class="muxed-contract" id={customer.toString()} />
      <div className="row">
        <button type="button" className="button button--primary" onClick={() => onUse(address)}>
          Use this address and do a dry run
        </button>
      </div>
    </section>
  );
}

const STEP_STATUS = { waiting: "Waiting", running: "In progress", done: "Done", failed: "Stopped" } as const;

function SetupPanel({ overview, onRetry }: { overview: Overview; onRetry: () => void }) {
  const { setup } = overview;
  const failed = setup.status === "failed";
  return (
    <section className="panel enter" aria-label="Setting up">
      {!failed && <Loading label="Setting up your test account" />}
      <h2 className="t-title">Setting up your test account</h2>
      <p>This happens once and takes about a minute. The money is test money and has no value.</p>
      <ol className="steps" role="status">
        {setup.steps.map((step) => (
          <li key={step.id}>
            <span>{step.label}</span>
            <span className="t-label muted">{STEP_STATUS[step.status]}</span>
          </li>
        ))}
      </ol>
      {failed && (
        <>
          <p>The test network did not answer as expected. Nothing is lost, and set-up continues from where it stopped.</p>
          <div className="row">
            <button type="button" className="button" onClick={onRetry}>
              Try again
            </button>
          </div>
          {setup.failure && (
            <Disclosure label="Technical detail">
              <p className="t-data wrap">{setup.failure}</p>
            </Disclosure>
          )}
        </>
      )}
    </section>
  );
}
