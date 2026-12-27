import type { ReactNode } from "react";
import type { ApiProblem } from "../api.js";
import { Disclosure } from "./basics.js";

/** Cause first, then the next step, then a way to take it. The raw diagnostic stays closed. */
export function ProblemNote({ problem, children }: { problem: ApiProblem; children?: ReactNode }) {
  return (
    <div className="problem">
      <p className="problem__cause">{problem.message}</p>
      <p>{problem.action}</p>
      {children}
      {problem.detail && (
        <Disclosure label="Technical detail">
          <p className="t-data wrap">{problem.detail}</p>
        </Disclosure>
      )}
    </div>
  );
}
