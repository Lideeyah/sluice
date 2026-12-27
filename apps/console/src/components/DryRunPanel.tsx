import type { Withdrawal } from "../api.js";
import { grouped, middle } from "../words.js";
import { Badge, Code, Disclosure } from "./basics.js";

/** What would happen. Everything here is a prediction, and says so first. */
export function DryRunPanel({ withdrawal }: { withdrawal: Withdrawal }) {
  const { simulation, destination, asset, amount, memo } = withdrawal;
  if (!simulation) return null;
  const predicted = simulation.event?.toMuxedId;
  return (
    <section className="well" aria-label="Dry run, simulated and not submitted" data-testid="dry-run">
      <div className="well__clip">
        <div className="well__body">
          <div>
            <Badge>Simulated, not submitted</Badge>
          </div>
          <p>
            {simulation.method === "network"
              ? "The network tried this transfer without sending it, and it would go through."
              : "Both accounts were checked on the ledger, and this payment would go through."}
          </p>
          <dl className="assembled">
            <div>
              <dt className="t-label">Send</dt>
              <dd className="t-data">
                {grouped(amount)} {asset.code}
              </dd>
            </div>
            <div>
              <dt className="t-label">To</dt>
              <dd className="t-data" title={destination.address}>
                {middle(destination.address)}
              </dd>
            </div>
            {predicted !== undefined && (
              <div>
                <dt className="t-label">Customer</dt>
                <dd className="t-data">{predicted}</dd>
              </div>
            )}
            {memo && (
              <div>
                <dt className="t-label">Memo</dt>
                <dd className="t-data wrap">{memo.value}</dd>
              </div>
            )}
            <div>
              <dt className="t-label">Fee</dt>
              <dd className="t-data">{simulation.fee} XLM at most</dd>
            </div>
          </dl>
          <Disclosure label="Assembled transaction">
            <Code label="assembled operation" tall>
              {JSON.stringify(simulation.operation, null, 2)}
            </Code>
            <p className="t-label muted">Unsigned, as it would go to the network, in base64:</p>
            <Code label="unsigned transaction" tall>
              {simulation.envelope}
            </Code>
          </Disclosure>
        </div>
      </div>
    </section>
  );
}
