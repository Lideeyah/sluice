import type { Withdrawal } from "../api.js";
import { Badge, Hash, Loading } from "./basics.js";

/** Between sending and confirmation. Amber, and careful not to say it arrived. */
export function SendingPanel({ withdrawal }: { withdrawal: Withdrawal }) {
  return (
    <section className="panel enter" aria-label="Waiting for the network" role="status">
      <Loading label="Waiting for the network to confirm" />
      <div>
        <Badge tone="pending">Not confirmed yet</Badge>
      </div>
      <p>The transfer has been handed to the network. This usually takes about five seconds.</p>
      {withdrawal.hash && withdrawal.explorerUrl && (
        <div className="row row--tight">
          <span className="t-label muted">Reference</span>
          <Hash hash={withdrawal.hash} url={withdrawal.explorerUrl} />
        </div>
      )}
    </section>
  );
}
