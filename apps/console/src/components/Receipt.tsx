import { Link } from "react-router";
import type { Withdrawal } from "../api.js";
import { CLASS_NAME, grouped, when } from "../words.js";
import { AddressChip } from "./AddressChip.js";
import { Badge, Code, Disclosure, Hash } from "./basics.js";
import { CloseButton, Sheet } from "./Sheet.js";

/**
 * Proof that a withdrawal happened.
 *
 * It takes a withdrawal and shows nothing at all until the ledger record is in
 * it. There is no version of this sheet for a transfer that is still expected.
 */
export function Receipt({ withdrawal, onClose, onNew }: { withdrawal: Withdrawal; onClose: () => void; onNew?: () => void }) {
  const { receipt, destination, asset, amount } = withdrawal;
  if (!receipt?.hash) return null;
  const title = `${grouped(amount)} ${asset.code} sent to ${CLASS_NAME[destination.class]}`;

  return (
    <Sheet label={title} onClose={onClose}>
      <div className="row row--between">
        <Badge tone="settled">Confirmed on ledger</Badge>
        <CloseButton onClose={onClose} />
      </div>
      <h2 className="t-title">{title}</h2>
      <AddressChip address={destination.address} class={destination.class} id={destination.id} />

      <dl className="facts">
        <div>
          <dt className="t-label">Amount</dt>
          <dd className="t-data-lg">
            {grouped(amount)} {asset.code}
          </dd>
        </div>
        <div>
          <dt className="t-label">Reference</dt>
          <dd>
            <Hash hash={receipt.hash} url={receipt.explorerUrl} />
          </dd>
        </div>
        <div>
          <dt className="t-label">Ledger</dt>
          <dd>
            <span className="t-data">{receipt.ledger}</span>
            <span className="muted">{when(receipt.closedAt)}</span>
          </dd>
        </div>
        <div>
          <dt className="t-label">Fee paid</dt>
          <dd className="t-data">{receipt.feeCharged} XLM</dd>
        </div>
        {receipt.toMuxedId !== null && (
          <div>
            <dt className="t-label">Customer number</dt>
            <dd>
              <span className="t-data" data-testid="to-muxed-id">
                to_muxed_id: {receipt.toMuxedId}
              </span>
              <span className="muted">As recorded on the ledger. It matches the number in the address.</span>
            </dd>
          </div>
        )}
        {receipt.credit && (
          <div>
            <dt className="t-label">In the vault</dt>
            <dd aria-live="polite">
              {receipt.credit.state === "credited" ? (
                <>
                  <span>
                    Customer <span className="t-data">{receipt.toMuxedId}</span> now holds{" "}
                    <span className="t-data">
                      {grouped(receipt.credit.balance ?? "0")} {asset.code}
                    </span>
                  </span>
                  {receipt.credit.hash && receipt.credit.explorerUrl && (
                    <Hash hash={receipt.credit.hash} url={receipt.credit.explorerUrl} label="vault reference" />
                  )}
                </>
              ) : (
                <span className="muted">Adding this to the customer's balance</span>
              )}
            </dd>
          </div>
        )}
      </dl>

      <Disclosure label="Full ledger record">
        <Code label="ledger record" tall>
          {JSON.stringify(receipt.event, null, 2)}
        </Code>
      </Disclosure>

      <div className="row">
        <Link className="button" to="/queue">
          See it in the queue
        </Link>
        <Link className="button" to="/evidence">
          See the evidence
        </Link>
        {onNew && (
          <button type="button" className="button" onClick={onNew}>
            Send another
          </button>
        )}
      </div>
    </Sheet>
  );
}
