import { SluiceError, type Problem, type ProblemCode } from "@sluice/core";

/** Problems that belong to the service rather than to a withdrawal's route. */
const SERVICE_PROBLEMS = {
  REQUEST_INVALID: [400, "The request is missing something or has a value in the wrong form.", "Check the fields named in the detail and send it again."],
  IDEMPOTENCY_KEY_MISSING: [400, "This request needs an Idempotency-Key header.", "Send a unique key with each new instruction, and the same key when repeating one."],
  IDEMPOTENCY_KEY_REUSED: [409, "This Idempotency-Key was already used for a different instruction.", "Use a new key for a new instruction."],
  ORIGIN_REFUSED: [403, "This request came from another website.", "Use the console served by Sluice itself."],
  NOT_FOUND: [404, "There is nothing at this address.", "Check the reference and try again."],
  ALREADY_SENT: [409, "This withdrawal has already been sent.", "Open it in the queue to see its progress."],
  DRY_RUN_NEEDED: [409, "This withdrawal needs a dry run before it can be sent.", "Do the dry run, check the result, then send."],
  FUNDS_ALREADY_MOVED: [409, "Money already moved for this withdrawal, so it cannot be sent again.", "Contact the receiving institution with the transaction reference."],
  EARLIER_PAYMENT_UNCONFIRMED: [409, "An earlier payment is still waiting for the network, and payments are sent one at a time.", "Wait for it to confirm, then send this one."],
  SETUP_FAILED: [502, "The test account could not be finished because the network did not respond as expected.", "Try the set-up again."],
  HISTORY_UNAVAILABLE: [409, "The network no longer keeps records from when this was sent, so its result cannot be read automatically.", "Look up the transaction reference on a public explorer. Do not send again before checking."],
  INTERNAL: [500, "Something went wrong inside Sluice.", "Try again. If it keeps happening, check the server log."],
} as const satisfies Record<string, readonly [number, string, string]>;

export type ServiceCode = keyof typeof SERVICE_PROBLEMS;

/** The one error shape every endpoint returns. */
export type ApiProblem = Omit<Problem, "code"> & { code: ProblemCode | ServiceCode };

export class ApiError extends Error {
  override readonly name = "ApiError";
  constructor(
    readonly status: number,
    readonly problem: ApiProblem,
  ) {
    super(problem.message);
  }
}

export function serviceProblem(code: ServiceCode, detail?: string): ApiProblem {
  const [, message, action] = SERVICE_PROBLEMS[code];
  return { code, message, action, ...(detail === undefined ? {} : { detail }) };
}

export function refuse(code: ServiceCode, detail?: string): never {
  throw new ApiError(SERVICE_PROBLEMS[code][0], serviceProblem(code, detail));
}

/** Turns anything thrown into the shape above. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof SluiceError) {
    const status = error.code === "NETWORK_UNREACHABLE" || error.code === "NETWORK_BUSY" ? 503 : 422;
    return new ApiError(status, error.problem);
  }
  return new ApiError(500, serviceProblem("INTERNAL"));
}
