import type { DestinationClass, MemoInput, Problem, Route } from "@sluice/core/routing";

export type State = "draft" | "planned" | "simulated" | "submitting" | "pending" | "settled" | "blocked" | "failed";

/** Service problems share the library's shape; only the list of codes is wider. */
export type ApiProblem = Omit<Problem, "code"> & { code: string };

export interface TransferEvent {
  type: "transfer" | "mint";
  contract: string;
  from?: string;
  to: string;
  asset?: string;
  amount: string;
  toMuxedId?: string;
}

export interface Credit {
  state: "due" | "credited";
  hash: string | null;
  explorerUrl: string | null;
  balance: string | null;
}

export interface DestinationView {
  address: string;
  class: DestinationClass;
  base: string;
  id: string | null;
}

export interface Withdrawal {
  id: string;
  state: State;
  destination: DestinationView;
  asset: { ref: string; code: string; decimals: number; contract: string };
  amount: string;
  memo: MemoInput | null;
  fallbackDestination: string | null;
  route: Route;
  explanation: string | null;
  simulation: {
    status: string;
    method: "network" | "ledger-state";
    fee: string;
    event?: TransferEvent;
    envelope: string;
    operation: { type: "payment" | "create-account" | "transfer" };
    at: string;
  } | null;
  problem: ApiProblem | null;
  hash: string | null;
  explorerUrl: string | null;
  receipt: {
    hash: string;
    explorerUrl: string;
    ledger: number;
    closedAt: string;
    feeCharged: string;
    toMuxedId: string | null;
    event: TransferEvent;
    credit: Credit | null;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface History {
  attempts: { number: number; hash: string; explorerUrl: string; outcome: string; createdAt: string }[];
  events: { kind: string; from: State | null; to: State | null; at: string }[];
}

export interface AssetHolding {
  ref: string;
  code: string;
  name: string;
  kind: "native" | "classic" | "token";
  balance: string | null;
}

export interface Overview {
  operator: { address: string; explorerUrl: string; funded: boolean };
  network: { name: string; rpcUrl: string; explorerUrl: string };
  assets: AssetHolding[];
  setup: {
    status: "waiting" | "running" | "ready" | "failed";
    steps: { id: string; label: string; status: "waiting" | "running" | "done" | "failed" }[];
    failure: string | null;
  };
  samples: { classic: string; muxed: string; contract: string; vault: string };
  hasSettled: boolean;
}

export interface Proof {
  claim: string;
  hash: string;
  explorerUrl: string;
  destination: DestinationView;
  amount: string;
  asset: { code: string };
  ledger: number;
  closedAt: string;
  toMuxedId: string | null;
  event: TransferEvent;
  credit: Credit | null;
  dryRun: { status: string; fee: string } | null;
}

export interface Instruction {
  destination: string;
  asset: string;
  amount: string;
  memo?: MemoInput;
  fallbackDestination?: string;
}

export class RequestFailed extends Error {
  constructor(readonly problem: ApiProblem) {
    super(problem.message);
  }
}

const UNREACHABLE: ApiProblem = {
  code: "SERVICE_UNREACHABLE",
  message: "The console cannot reach Sluice on this computer.",
  action: "Check that it is still running, then try again.",
};

export async function request<T>(method: "GET" | "POST", path: string, body?: unknown, key?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(key === undefined ? {} : { "idempotency-key": key }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new RequestFailed(UNREACHABLE);
  }
  const reply = (await response.json().catch(() => undefined)) as (T & { error?: ApiProblem }) | undefined;
  if (response.ok && reply !== undefined) return reply;
  throw new RequestFailed(reply?.error ?? UNREACHABLE);
}

type One = { withdrawal: Withdrawal };

export const api = {
  overview: () => request<Overview>("GET", "/api/operators/current"),
  seed: () => request<unknown>("POST", "/api/demo/seed", {}),
  topUp: () => request<Overview>("POST", "/api/operators/provision", { topUp: true }),
  create: (instruction: Instruction, key: string) =>
    request<One>("POST", "/api/withdrawals", instruction, key).then((reply) => reply.withdrawal),
  dryRun: (id: string) =>
    request<One>("POST", `/api/withdrawals/${id}/dry-run`).then((reply) => reply.withdrawal),
  release: (id: string, key: string) =>
    request<One & { hash: string }>("POST", `/api/withdrawals/${id}/release`, undefined, key).then((reply) => reply.withdrawal),
  withdrawal: (id: string) => request<One & { history: History }>("GET", `/api/withdrawals/${id}`),
  withdrawals: (filter: { state?: string; class?: string }) => {
    const query = new URLSearchParams(Object.entries(filter).filter(([, value]) => value !== ""));
    return request<{ withdrawals: Withdrawal[] }>("GET", `/api/withdrawals?${query}`).then((reply) => reply.withdrawals);
  },
  evidence: () => request<{ proofs: Proof[]; contracts: Record<string, string> }>("GET", "/api/evidence"),
};

export function problemFrom(error: unknown): ApiProblem {
  return error instanceof RequestFailed
    ? error.problem
    : { code: "CONSOLE_ERROR", message: "Something went wrong in the console.", action: "Reload the page and try again.", detail: String(error) };
}
