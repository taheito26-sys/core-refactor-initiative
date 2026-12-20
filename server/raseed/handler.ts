import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { Failure, book, check, prepare } from "./orders";

const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const date = z
  .string()
  .datetime({ offset: true })
  .refine((v) => Number.isFinite(Date.parse(v)));
const ending = z.string().regex(/^\d{4,40}$/);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,90}$/);
const money = z
  .number()
  .positive()
  .max(1e12)
  .refine((x) => Math.abs(x * 100 - Math.round(x * 100)) < 0.00001);
const currency = z.string().regex(/^[A-Z]{3,5}$/);
const checkBody = z
  .object({
    orderNumberEnding: ending,
    fiatAmount: money,
    fiatCurrency: currency,
    usdtQuantity: z.number().finite().positive().max(1e10),
    markedPaidAt: date,
  })
  .strict();
const cause = z
  .object({
    reason: z.string().trim().min(1).max(240),
    requestedBy: z.string().trim().min(1).max(80),
  })
  .strict();
const register = cause.extend({
  orderNumber: z.string().regex(/^\d{10,40}$/),
  buyerId: id,
});
const payment = cause.extend({
  amount: money,
  currency,
  paidAt: date,
  creditCash: z.literal(false),
});
const page = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(500).optional(),
  })
  .strict();
const list = page.extend({ search: ending.optional() });
const changes = page.extend({ since: date });
const key = z
  .string()
  .regex(/^[a-zA-Z0-9_.:-]{8,100}$/)
  .refine((k) => !k.includes("rsd_"));
const routes = [
  ["GET", "health", /^health$/],
  ["GET", "orders", /^orders$/],
  ["GET", "changes", /^changes$/],
  ["POST", "check", /^orders\/check$/],
  ["POST", "register", /^orders\/register$/],
  ["POST", "void", /^orders\/([\w-]{1,90})\/void$/],
  ["POST", "repayment", /^orders\/([\w-]{1,90})\/repayment$/],
  ["GET", "detail", /^orders\/([\w-]{1,90})$/],
] as const;
type Rpc = (p: Record<string, unknown>) => Promise<any>;
type Input = {
  method: string;
  path: string;
  query: Record<string, unknown>;
  auth?: string;
  key?: string;
  ip?: string;
  size: number;
  json: boolean;
  read: () => Promise<unknown>;
};
const codes: Record<number, string> = {
  400: "invalid_request",
  401: "unauthorized",
  403: "scope_denied",
  409: "conflict_or_unavailable",
  413: "too_large",
  429: "rate_limited",
  503: "unavailable",
};
const failure = (status: number, code = codes[status]) => ({
  status,
  body: { error: { code } },
});
const cursor = (v: unknown) =>
  Buffer.from(JSON.stringify(v)).toString("base64url");
function decode(v: string) {
  try {
    return JSON.parse(Buffer.from(v, "base64url").toString());
  } catch {
    throw new Failure(400, "invalid_cursor");
  }
}
export async function dispatch(req: Input, rpc: Rpc) {
  const route = routes.find(
    ([method, , re]) => method === req.method && re.test(req.path),
  );
  const name = route?.[1] ?? "unknown";
  const target = route?.[2].exec(req.path)?.[1];
  const write = ["register", "void", "repayment"].includes(name);
  const token = /^Bearer (rsd_[0-9a-f]{64})$/.exec(req.auth ?? "")?.[1];
  const digest = token ? hash(token) : null;
  const validKey = key.safeParse(req.key);
  const search = ending.safeParse(req.query.search);
  let reference = search.success
    ? search.data
    : target && !target.includes("rsd_")
      ? target
      : undefined;
  // Limit and sanitize before extracting the numeric audit hint. Authentication
  // still precedes validation and any access to the owner's orders.
  let raw: unknown, bodyError: unknown;
  if (req.method === "POST" && req.json && req.size <= 8192 && route) {
    try {
      raw = await req.read();
      if (raw && typeof raw === "object") {
        const candidate =
          name === "check" && "orderNumberEnding" in raw
            ? raw.orderNumberEnding
            : name === "register" && "orderNumber" in raw
              ? raw.orderNumber
              : undefined;
        const hint = ending.safeParse(candidate);
        if (hint.success) reference = hint.data;
      }
    } catch (e) {
      bodyError = e;
    }
  }
  try {
    const gate = await rpc({
      op: "begin",
      digest,
      endpoint: route
        ? route[0] +
          " " +
          (name === "detail"
            ? "orders/:id"
            : name === "check" || name === "register"
              ? "orders/" + name
              : write
                ? "orders/:id/" + name
                : name)
        : "unknown",
      scope: write ? "orders:write" : "orders:read",
      bucket: hash(req.ip ?? "unknown").slice(0, 4),
      key: validKey.success ? validKey.data : null,
      reference,
    });
    if (gate.status) return failure(gate.status);
    if (!gate.ticket || !token) return failure(503);
    async function invoke(op: string, params: Record<string, unknown> = {}) {
      const reply = await rpc({ op, ticket: gate.ticket, digest, ...params });
      if (reply.status) throw new Failure(reply.status, codes[reply.status]);
      return reply;
    }
    async function run() {
      if (!route) throw new Failure(404, "not_found");
      if (bodyError) throw bodyError;
      if (req.size > 8192) throw new Failure(413, "too_large");
      if (req.method === "GET" && req.size)
        throw new Failure(400, "unexpected_body");
      if (!["orders", "changes"].includes(name))
        z.object({}).strict().parse(req.query);
      if (name === "health")
        return {
          status: 200,
          body: {
            ok: true,
            scopes: gate.write
              ? ["orders:read", "orders:write"]
              : ["orders:read"],
          },
        };
      if (name === "changes") {
        const { since, limit, cursor: next } = changes.parse(req.query);
        const pos = next
          ? z
              .object({
                since: z.literal(since),
                until: date,
                after: z.string().regex(/^\d{1,18}$/),
              })
              .strict()
              .parse(decode(next))
          : null;
        const out = await invoke("changes", {
          since,
          until: pos?.until,
          after: pos?.after ?? "0",
          take: limit + 1,
        });
        const items = out.items.slice(0, limit);
        return {
          status: 200,
          body: {
            items,
            watermark: out.watermark,
            nextCursor:
              out.items.length > limit
                ? cursor({
                    since,
                    until: out.watermark,
                    after: items.at(-1).id,
                  })
                : null,
          },
        };
      }
      if (req.method === "POST" && !req.json)
        throw new Failure(415, "json_required");
      if (name === "check") {
        const input = checkBody.parse(raw) as Parameters<typeof check>[1];
        reference = input.orderNumberEnding;
        const out = check(await invoke("read", { suffix: reference }), input);
        reference = out.order?.orderNumber ?? reference;
        return { status: 200, body: out };
      }
      if (write) {
        if (!validKey.success)
          throw new Failure(400, "idempotency_key_required");

        const input =
          name === "register"
            ? register.parse(raw)
            : name === "repayment"
              ? payment.parse(raw)
              : cause.parse(raw);
        if (input.reason.includes("rsd_") || input.requestedBy.includes("rsd_"))
          throw new Failure(400, "invalid_request");
        const action =
          name === "register"
            ? { kind: "register" as const, ...register.parse(input) }
            : name === "repayment"
              ? {
                  kind: "repayment" as const,
                  id: target!,
                  ...payment.parse(input),
                }
              : { kind: "void" as const, id: target! };
        if (action.kind === "register") reference = action.orderNumber;
        const fingerprint = hash(JSON.stringify({ action, input }));
        const respond = (v: any) => {
          reference = v.preview.order.orderNumber ?? reference;
          if (v.action === "applied" || v.action === "already_registered")
            return {
              status: 200,
              body: { status: v.action, order: v.preview.order },
            };
          if (v.action !== "pending") throw new Failure(409, v.action);
          return {
            status: 202,
            body: {
              status: "pending_owner_approval",
              requestId: v.id,
              preview: v.preview.order,
            },
          };
        };
        const data = await invoke("read", { fingerprint });
        if (data.action) return respond(data);
        const prepared = prepare(data, action as Parameters<typeof prepare>[1]);
        const order = prepared.existing ?? prepared.order;
        const patch = prepared.existing
          ? { kind: "already_registered" }
          : prepared.patch;
        reference = order.orderNumber ?? reference;
        const preview = {
          action: name,
          requestedBy: input.requestedBy,
          reason: input.reason,
          order,
          ...(action.kind === "repayment"
            ? {
                amount: action.amount,
                currency: action.currency,
                paidAt: action.paidAt,
                creditCash: false,
              }
            : {}),
        };
        return respond(
          await invoke("stage", {
            fingerprint,
            preview,
            patch,
            version: data.version,
          }),
        );
      }
      const { rows } = book(await invoke("read"));
      if (name === "detail") {
        const row = rows.find((r) => r.t.id === target);
        if (!row) throw new Failure(404, "not_found");
        reference = row.order.orderNumber ?? undefined;
        return { status: 200, body: { order: row.order } };
      }
      const { limit, search, cursor: next } = list.parse(req.query);
      const pos = next
        ? z
            .object({ search: z.literal(search ?? ""), ts: z.number(), id })
            .strict()
            .parse(decode(next))
        : null;
      const all = rows
        .filter(
          (r) =>
            (!search || r.order.orderNumber?.includes(search)) &&
            (!pos || r.t.ts < pos.ts || (r.t.ts === pos.ts && r.t.id > pos.id)),
        )
        .sort((a, b) => b.t.ts - a.t.ts || (a.t.id > b.t.id ? 1 : -1));
      const items = all.slice(0, limit).map((r) => r.order);
      const last = all[limit - 1]?.t;
      return {
        status: 200,
        body: {
          items,
          nextCursor:
            all.length > limit
              ? cursor({ ts: last.ts, id: last.id, search: search ?? "" })
              : null,
        },
      };
    }
    let response;
    try {
      response = await run();
      if (Buffer.byteLength(JSON.stringify(response.body)) > 3000000)
        response = failure(413);
    } catch (e) {
      response =
        e instanceof Failure
          ? failure(e.status, e.code)
          : e instanceof z.ZodError
            ? failure(400)
            : failure(503);
    }
    await invoke("finish", { status: response.status, reference });
    return response;
  } catch {
    return failure(503);
  }
}

async function rpc(p: Record<string, unknown>) {
  const secret = process.env.RASEED_AGENT_GATEWAY;
  const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const apikey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!secret || secret.length < 32 || !url?.startsWith("https://") || !apikey)
    throw new Error("disabled");
  const r = await fetch(new URL("/rest/v1/rpc/raseed_agent_call", url), {
    method: "POST",
    redirect: "error",
    headers: {
      apikey,
      "x-raseed-gateway": secret,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p }),
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new Error("database");
  return r.json();
}
export default async function handler(
  req: IncomingMessage & {
    query?: Record<string, string | string[]>;
    body?: unknown;
  },
  res: ServerResponse,
) {
  const url = new URL(req.url ?? "/", "https://localhost");
  const query = { ...(req.query ?? Object.fromEntries(url.searchParams)) };
  const path = url.pathname.startsWith("/api/agent/")
    ? url.pathname.slice(11)
    : String(query.route ?? "");
  delete query.route;
  const size = Number(req.headers["content-length"] ?? 0);
  const out = await dispatch(
    {
      method: req.method ?? "",
      path,
      query,
      auth: req.headers.authorization,
      key: String(req.headers["idempotency-key"] ?? ""),
      ip: String(
        req.headers["x-vercel-forwarded-for"] ?? req.socket?.remoteAddress,
      ),
      size,
      json: /^application\/json(?:;|$)/i.test(
        req.headers["content-type"] ?? "",
      ),
      read: async () => {
        try {
          let body = req.body;
          if (body === undefined) {
            const chunks: Buffer[] = [];
            let n = 0;
            for await (const chunk of req) {
              n += chunk.length;
              if (n > 8192) throw new Failure(413, "too_large");
              chunks.push(Buffer.from(chunk));
            }
            body = Buffer.concat(chunks).toString();
          }
          const raw = typeof body === "string" ? body : JSON.stringify(body);
          if (Buffer.byteLength(raw) > 8192)
            throw new Failure(413, "too_large");
          return JSON.parse(raw);
        } catch (e) {
          throw e instanceof Failure ? e : new Failure(400, "invalid_json");
        }
      },
    },
    rpc,
  );
  res.writeHead(out.status, {
    "Content-Type": "application/json",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(out.body));
}
