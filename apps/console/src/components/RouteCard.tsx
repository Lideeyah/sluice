import type { Destination, Remedy, Route } from "@sluice/core/routing";
import type { CSSProperties } from "react";
import type { ApiProblem } from "../api.js";
import { ROUTE_BADGE } from "../words.js";
import { AddressChip } from "./AddressChip.js";
import { Badge, CrossFade, Icon } from "./basics.js";
import { ProblemNote } from "./ProblemNote.js";

const REMEDY_LABEL: Record<Exclude<Remedy, "wait">, string> = {
  "edit-destination": "Change the destination",
  "edit-amount": "Change the amount",
  "remove-memo": "Remove the memo",
  "choose-asset": "Choose another asset",
  "use-fallback": "Use the backup address",
  "add-fallback": "Add a backup address",
  "top-up": "Add test funds",
  "dry-run-again": "Do the dry run again",
};

interface Props {
  destination: Destination | undefined;
  /** Something has been typed that is not yet a whole address. */
  incomplete: boolean;
  route: Route | undefined;
  explanation: string | undefined;
  problem: ApiProblem | undefined;
  busy: boolean;
  onRemedy: (remedy: Remedy, problem: ApiProblem) => void;
  style?: CSSProperties;
}

/** Says how a destination will be paid, or why it will not be, before anything is submitted. */
export function RouteCard({ destination, incomplete, route, explanation, problem, busy, onRemedy, style }: Props) {
  const shown: Route | undefined = problem ? "blocked" : route;
  return (
    <section className="panel enter" style={style} aria-label="How this will be sent" data-testid="route-card">
      <h2 className="t-title">How this will be sent</h2>
      <div className="route" aria-live="polite">
        {destination && <AddressChip address={destination.address} class={destination.class} id={destination.id?.toString()} />}
        {shown && (
          <div className="route__line">
            <Icon name="arrow" className="route__arrow" />
            <CrossFade id={shown}>
              <Badge tone={shown === "blocked" ? "blocked" : "neutral"}>{ROUTE_BADGE[shown]}</Badge>
            </CrossFade>
          </div>
        )}
        {problem ? (
          <ProblemNote problem={problem}>
            {problem.remedy && problem.remedy !== "wait" && (
              <button type="button" className="button button--small" disabled={busy} onClick={() => onRemedy(problem.remedy!, problem)}>
                {REMEDY_LABEL[problem.remedy]}
              </button>
            )}
          </ProblemNote>
        ) : destination ? (
          <p>{explanation}</p>
        ) : (
          <p className="muted">
            {incomplete ? "This is not a complete address yet." : "Enter a destination to see how it will be sent."}
          </p>
        )}
      </div>
    </section>
  );
}
