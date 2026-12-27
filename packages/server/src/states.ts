export const STATES = [
  "draft",
  "planned",
  "simulated",
  "submitting",
  "pending",
  "settled",
  "blocked",
  "failed",
] as const;

export type State = (typeof STATES)[number];

/** Every move a withdrawal can make. Nothing else in the service decides this. */
const ALLOWED: Record<State, readonly State[]> = {
  draft: ["planned", "blocked"],
  planned: ["simulated", "blocked"],
  simulated: ["planned", "submitting", "blocked"],
  // Submission can settle before the reply to it arrives.
  submitting: ["pending", "settled", "failed"],
  pending: ["settled", "failed"],
  blocked: ["planned"],
  failed: ["planned"],
  settled: [],
};

export class IllegalTransition extends Error {
  override readonly name = "IllegalTransition";
}

export function assertTransition(from: State, to: State): void {
  if (!ALLOWED[from].includes(to)) throw new IllegalTransition(`A withdrawal cannot move from ${from} to ${to}`);
}
