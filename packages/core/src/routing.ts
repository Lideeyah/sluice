/** The part that needs no network. Safe to load in a browser. */
export { classify, encodeMuxed, encodeMuxedContract, MAX_ID } from "./classify.js";
export type { Destination, DestinationClass } from "./classify.js";
export { plan, routeFor, checkAsset, checkMemo } from "./plan.js";
export type {
  AssetSnapshot,
  BlockedPlan,
  MemoInput,
  PlanInput,
  PlannedOperation,
  ReadyPlan,
  RecipientSnapshot,
  Route,
  RouteRule,
  SourceSnapshot,
  WithdrawalPlan,
} from "./plan.js";
export { formatAmount, parseAmount } from "./amount.js";
export { problem, SluiceError, PROBLEM_CODES } from "./problems.js";
export type { Problem, ProblemCode, Remedy } from "./problems.js";
