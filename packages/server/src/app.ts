import { existsSync } from "node:fs";
import { resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify, { LogController, type FastifyInstance, type FastifyRequest } from "fastify";
import { z } from "zod";
import { ROOT, type Config } from "./config.js";
import { ApiError, refuse, serviceProblem, toApiError } from "./errors.js";
import { Service } from "./service.js";
import { STATES } from "./states.js";
import { historyView, proofBlock, withdrawalView } from "./views.js";

const text = (max: number) => z.string().trim().min(1).max(max);

const createBody = z.strictObject({
  destination: text(200),
  asset: text(200),
  amount: text(50),
  memo: z.strictObject({ type: z.enum(["text", "id"]), value: text(64) }).optional(),
  fallbackDestination: text(200).optional(),
});
const provisionBody = z.strictObject({ topUp: z.boolean().default(false) }).default({ topUp: false });
const emptyBody = z.strictObject({}).optional();
const listQuery = z.strictObject({
  state: z.enum(STATES).optional(),
  class: z.enum(["classic", "muxed", "contract", "muxed-contract"]).optional(),
});
const idParams = z.object({ id: z.string().regex(/^wd_[0-9a-f]{20}$/) });
const balanceQuery = z.strictObject({
  asset: z.string().regex(/^C[A-Z2-7]{55}$/),
  customer: z.string().regex(/^\d{1,20}$/).refine((value) => BigInt(value) < 2n ** 64n),
});

function valid<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const detail = result.error.issues.map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`).join("; ");
  return refuse("REQUEST_INVALID", detail);
}

function idempotencyKey(request: FastifyRequest): string {
  const key = request.headers["idempotency-key"];
  if (typeof key !== "string" || key.trim() === "") return refuse("IDEMPOTENCY_KEY_MISSING");
  return valid(text(200), key);
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * This service signs payments and has no login, so it answers only to its own
 * machine. Another website open in the same browser is refused by its Origin,
 * and one pointing its own name at this address is refused by Host.
 */
function refuseOtherSites(request: FastifyRequest): void {
  const { host, origin } = request.headers;
  if (!host || !LOCAL.test(host)) refuse("ORIGIN_REFUSED");
  if (origin !== undefined && !(URL.canParse(origin) && LOCAL.test(new URL(origin).host))) refuse("ORIGIN_REFUSED");
}

export interface App {
  server: FastifyInstance;
  service: Service;
}

export async function createApp(config: Config, options: { quiet?: boolean; autostart?: boolean } = {}): Promise<App> {
  const server = Fastify({
    logger: options.quiet
      ? false
      : { level: "info", redact: ["req.headers.authorization", "req.headers.cookie"] },
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 16_384,
    forceCloseConnections: true,
  });
  const service = new Service(config, server.log);
  const { withdrawals, store } = service;

  server.addHook("onRequest", async (request) => refuseOtherSites(request));
  // An empty JSON body is a common way to call an endpoint that takes none.
  server.removeContentTypeParser("application/json");
  server.addContentTypeParser("application/json", { parseAs: "string" }, (_, body, done) => {
    if (body === "") return done(null, undefined);
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new ApiError(400, serviceProblem("REQUEST_INVALID", "The body is not valid JSON.")));
    }
  });
  server.setErrorHandler((error, _request, reply) => {
    const failure =
      error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" && error.statusCode < 500
        ? new ApiError(error.statusCode, serviceProblem("REQUEST_INVALID", error.message))
        : toApiError(error);
    if (failure.status === 500) server.log.error({ err: error }, "unexpected error");
    return reply.status(failure.status).send({ error: failure.problem });
  });

  server.post("/api/operators/provision", async (request) => {
    await service.provision(valid(provisionBody, request.body).topUp);
    return service.overview();
  });

  server.get("/api/operators/current", () => service.overview());

  server.post("/api/demo/seed", async (request) => {
    valid(emptyBody, request.body);
    await service.seed();
    return { contracts: service.demo.contracts, samples: service.demo.addresses };
  });

  server.get("/api/demo/balance", async (request) => {
    const { asset, customer } = valid(balanceQuery, request.query);
    return { vault: service.vault.vault, asset, customer, units: String(await service.vault.balanceOf(asset, customer)) };
  });

  server.post("/api/withdrawals", async (request, reply) => {
    const key = idempotencyKey(request);
    const { row, replayed } = await withdrawals.create(valid(createBody, request.body), key);
    return reply
      .status(replayed ? 200 : 201)
      .header("idempotency-replayed", String(replayed))
      .send({ withdrawal: withdrawalView(row, config) });
  });

  server.get("/api/withdrawals", async (request) => {
    const rows = store.withdrawals(service.operator.id, valid(listQuery, request.query));
    return { withdrawals: rows.map((row) => withdrawalView(row, config)) };
  });

  server.get("/api/withdrawals/:id", async (request) => {
    const { id } = valid(idParams, request.params);
    const row = withdrawals.get(id);
    return { withdrawal: withdrawalView(row, config), history: historyView(store.attempts(id), store.events(id), config) };
  });

  server.post("/api/withdrawals/:id/dry-run", async (request) => {
    const { id } = valid(idParams, request.params);
    valid(emptyBody, request.body);
    return { withdrawal: withdrawalView(await withdrawals.dryRun(id), config) };
  });

  server.post("/api/withdrawals/:id/release", async (request, reply) => {
    const { id } = valid(idParams, request.params);
    valid(emptyBody, request.body);
    const { row, replayed } = await withdrawals.release(id, idempotencyKey(request));
    return reply
      .status(replayed ? 200 : 202)
      .header("idempotency-replayed", String(replayed))
      .send({ hash: row.hash, withdrawal: withdrawalView(row, config) });
  });

  server.get("/api/evidence", async () => {
    const settled = store.withdrawals(service.operator.id, { state: "settled" });
    return { network: "Stellar testnet", contracts: service.demo.contracts, proofs: settled.map((row) => proofBlock(row, config)) };
  });

  server.all("/api/*", async () => refuse("NOT_FOUND"));

  await serveConsole(server);
  if (options.autostart !== false) server.addHook("onReady", async () => service.start());
  server.addHook("onClose", async () => service.stop());
  return { server, service };
}

async function serveConsole(server: FastifyInstance): Promise<void> {
  const consoleDist = resolve(ROOT, "apps/console/dist");
  const downloads = resolve(ROOT, "packages/core/dist-pack");
  if (existsSync(downloads)) {
    await server.register(fastifyStatic, { root: downloads, prefix: "/downloads/", decorateReply: false });
  }
  if (!existsSync(consoleDist)) return;
  await server.register(fastifyStatic, { root: consoleDist, prefix: "/" });
  // Console routes are resolved in the browser, so they all load the same page.
  server.setNotFoundHandler((request, reply) => {
    if (request.method === "GET") return reply.sendFile("index.html");
    return reply.status(404).send({ error: serviceProblem("NOT_FOUND") });
  });
}
