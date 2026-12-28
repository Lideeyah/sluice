import { useState } from "react";
import mark from "../mark.svg?raw";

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
    <span
      className={`mark${draw ? " mark--draw" : ""}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: mark }}
    />
  );
}
