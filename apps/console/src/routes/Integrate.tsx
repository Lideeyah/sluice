import { encodeMuxedContract } from "@sluice/core/routing";
import { useEffect, useState, type CSSProperties } from "react";
import example from "../../../../docs/examples/payout.mjs?raw";
import { api, RequestFailed, problemFrom, type Withdrawal } from "../api.js";
import { Badge, Code, Loading } from "../components/basics.js";
import { useOverview } from "../overview.js";

const SETTINGS = [
  ["rpcUrl", "Address of a Stellar RPC server.", "Required"],
  ["networkPassphrase", "Which network to sign for.", "Testnet"],
  ["maxFee", "The most to bid for inclusion, in stroops.", "10000"],
  ["validForSeconds", "How long a transaction can still settle after it is built.", "60"],
] as const;

const ROUTES = [
  ["G…", "Classic payment operation"],
  ["M…", "Classic payment operation, id kept"],
  ["C…", "SAC TRANSFER, an InvokeHostFunction operation"],
  ["W…", "SAC TRANSFER with a CAP-84 muxed contract address as the recipient"],
] as const;

const order = (i: number) => ({ "--i": i }) as CSSProperties;

export function Integrate() {
  const { overview } = useOverview();
  const vault = overview?.setup.status === "ready" ? overview.samples.vault : undefined;
  const [destination, setDestination] = useState("");
  const [result, setResult] = useState<{ ok: boolean; body: string }>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (vault) setDestination((current) => current || encodeMuxedContract(vault, 4242n));
  }, [vault]);

  const instruction = { destination: destination.trim(), asset: overview?.assets[0]?.ref ?? "", amount: "1" };
  const run = async () => {
    setBusy(true);
    setResult(undefined);
    try {
      const created = await api.create(instruction, crypto.randomUUID());
      const done = created.state === "blocked" ? created : await api.dryRun(created.id);
      setResult({ ok: done.state === "simulated", body: JSON.stringify(summary(done), null, 2) });
    } catch (error) {
      setResult({ ok: false, body: JSON.stringify({ error: error instanceof RequestFailed ? error.problem : problemFrom(error) }, null, 2) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="content">
      <h1 className="t-display enter">Add Sluice to a payout path</h1>

      <section className="panel enter" style={order(1)}>
        <h2 className="t-title">Install</h2>
        <p>This installation serves the library it runs on, so the line below works as it is.</p>
        <Code label="install command">{`npm install ${location.origin}/downloads/sluice-core.tgz @stellar/stellar-sdk@17.5.0`}</Code>
      </section>

      <section className="panel enter" style={order(2)}>
        <h2 className="t-title">Pay any address</h2>
        <p>One function replaces the code that builds a payment operation. It takes all four address classes.</p>
        <Code label="payout example">{example.trim()}</Code>
      </section>

      <section className="panel enter" style={order(3)}>
        <h2 className="t-title">What gets built</h2>
        <table className="table">
          <thead className="t-label">
            <tr>
              <th scope="col">Destination</th>
              <th scope="col">Operation</th>
            </tr>
          </thead>
          <tbody>
            {ROUTES.map(([prefix, operation]) => (
              <tr key={prefix}>
                <td className="t-data">{prefix}</td>
                <td>{operation}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel enter" style={order(4)}>
        <h2 className="t-title">Configuration</h2>
        <table className="table">
          <thead className="t-label">
            <tr>
              <th scope="col">Option</th>
              <th scope="col">Meaning</th>
              <th scope="col">Default</th>
            </tr>
          </thead>
          <tbody>
            {SETTINGS.map(([name, meaning, standard]) => (
              <tr key={name}>
                <td className="t-data">{name}</td>
                <td>{meaning}</td>
                <td className="t-data">{standard}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel enter" style={order(5)} aria-label="Live dry run">
        {busy && <Loading label="Running" />}
        <h2 className="t-title">Try it against the running service</h2>
        <p>
          This sends the two requests below to the service behind this page, which simulates the transfer on testnet. The
          result also appears in the queue.
        </p>
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          <div className="field">
            <label className="t-label" htmlFor="integrate-destination">
              Destination
            </label>
            <input
              id="integrate-destination"
              className="input t-data"
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
          </div>
          <Code label="requests">
            {`POST /api/withdrawals\nIdempotency-Key: <a new key for each instruction>\n${JSON.stringify(instruction, null, 2)}\n\nPOST /api/withdrawals/:id/dry-run`}
          </Code>
          <div className="row">
            <button type="submit" className="button button--primary" disabled={busy || !vault || destination.trim() === ""}>
              Do a dry run
            </button>
          </div>
        </form>
        <div aria-live="polite" className="stack">
          {result && (
            <>
              <div>
                <Badge tone={result.ok ? "neutral" : "blocked"}>{result.ok ? "Simulated, not submitted" : "Blocked"}</Badge>
              </div>
              <Code label="response" tall>
                {result.body}
              </Code>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

/** The parts of the reply an integrator reads first. */
function summary({ id, state, route, destination, explanation, simulation, problem }: Withdrawal) {
  return { id, state, route, destination, explanation, ...(simulation ? { simulation } : {}), ...(problem ? { problem } : {}) };
}
