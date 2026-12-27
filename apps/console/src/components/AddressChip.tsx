import type { DestinationClass } from "@sluice/core/routing";
import { CLASS_BADGE, middle } from "../words.js";
import { Copy } from "./basics.js";

interface Props {
  address: string;
  class: DestinationClass;
  id?: string | null | undefined;
  /** One line, for table rows. The id then has its own column. */
  inline?: boolean;
}

export function AddressChip({ address, class: kind, id, inline = false }: Props) {
  const badge = <span className="chip__class t-micro">{CLASS_BADGE[kind]}</span>;
  const value = (
    <span className="chip__address">
      <span className="t-data" title={address}>
        {middle(address)}
      </span>
      <Copy value={address} label="address" />
    </span>
  );
  return (
    <div className={`chip chip--${kind}${inline ? " chip--inline" : ""}`}>
      {inline ? (
        <>
          {value}
          {badge}
        </>
      ) : (
        <>
          {badge}
          {value}
          {kind === "muxed-contract" && id != null && (
            <span className="chip__id">
              <span className="t-micro muted">Mux ID</span>
              <span className="t-data">{id}</span>
            </span>
          )}
        </>
      )}
    </div>
  );
}
