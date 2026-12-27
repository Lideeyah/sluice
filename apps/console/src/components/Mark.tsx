import { useState } from "react";

/** Draws itself the first time it appears in a session, then stays still. */
function firstTime(scene: string): boolean {
  const key = `sluice-mark-${scene}`;
  if (sessionStorage.getItem(key) !== null) return false;
  sessionStorage.setItem(key, "drawn");
  return !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function Mark({ size, scene }: { size: number; scene: "console" | "evidence" }) {
  const [draw] = useState(() => firstTime(scene));
  return (
    <svg className={`mark${draw ? " mark--draw" : ""}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square">
        <path className="mark__in" pathLength="1" d="M 2 8 H 11" />
        <path className="mark__in" pathLength="1" d="M 2 16 H 11" />
        <path className="mark__in" pathLength="1" d="M 2 24 H 11" />
      </g>
      <path className="mark__upper" d="M 14 2 H 20 V 12 H 14 Z" fill="currentColor" />
      <path className="mark__lower" d="M 14 20 H 20 V 30 H 14 Z" fill="currentColor" />
      <path className="mark__out" pathLength="1" d="M 20 16 H 30" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" />
    </svg>
  );
}
