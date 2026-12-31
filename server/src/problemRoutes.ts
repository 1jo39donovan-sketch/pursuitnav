// Problem reports (problems.ts): anyone with the app may send one; only
// whoever has the STATS_TOKEN may read or delete them.
import { createHmac, timingSafeEqual } from "node:crypto";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { basicMatches } from "./app.js";
import { problemsPage } from "./privatePages.js";
import { MAX_TEXT, PROBLEM_KINDS, type NewProblem, type ProblemStore } from "./problems.js";
import { network, RateLimiter } from "./rateLimit.js";

const HOUR_MS = 60 * 60_000;
/** Reports an hour from one address, and from everyone, so the page can't be flooded. */
export const REPORTS_PER_HOUR = 5;
export const ALL_REPORTS_PER_HOUR = 60;

/**
 * What the delete button for one report carries. A browser sends the page's
 * password with any request to this server, even one another site made it
 * send; that site can't know this.
 */
export function deleteKey(id: number, statsToken: string): string {
  return createHmac("sha256", statsToken).update(`delete problem ${id}`).digest("hex");
}

/** Line breaks stay; other control characters, and the marks that reorder text on screen, go. */
const clean = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .trim();

export function problemRoutes(
  app: FastifyInstance,
  problems: ProblemStore | undefined,
  statsToken: string | undefined,
  counted: () => void,
) {
  const each = new RateLimiter(REPORTS_PER_HOUR, Date.now, HOUR_MS);
  const all = new RateLimiter(ALL_REPORTS_PER_HOUR, Date.now, HOUR_MS);

  app.post<{ Body: NewProblem }>(
    "/v1/problems",
    {
      bodyLimit: 8_000,
      schema: {
        body: {
          type: "object",
          required: ["kind", "text", "version", "platform"],
          additionalProperties: false,
          properties: {
            kind: { type: "string", enum: Object.keys(PROBLEM_KINDS) },
            text: { type: "string", minLength: 1, maxLength: MAX_TEXT },
            version: { type: "string", pattern: "^[0-9A-Za-z.+ -]{1,60}$" },
            platform: { type: "string", enum: ["ios", "android", "web"] },
            error: { type: "string", pattern: "^BR-[0-9A-F]{4}$" },
          },
        },
      },
    },
    async (req, reply) => {
      if (!problems) return reply.code(404).send({ error: "reports-off", message: "Reports aren't set up on this server." });
      const text = clean(req.body.text);
      if (!text) return reply.code(400).send({ error: "empty", message: "Say what went wrong." });
      // One address's own limit first, so its extra tries don't use up everyone's.
      if (!each.allow(network(req.ip)) || !all.allow("all")) {
        return reply
          .code(429)
          .header("retry-after", "3600")
          .send({ error: "too-many-reports", message: "Too many reports just now. Try again in an hour." });
      }
      const { kind, version, platform, error } = req.body;
      if (!problems.add({ kind, text, version, platform, ...(error ? { error } : {}) })) {
        return reply.code(503).send({ error: "full", message: "Can't take more reports just now. Try again tomorrow." });
      }
      counted();
      return { ok: true };
    },
  );

  const refused = (req: FastifyRequest, reply: FastifyReply) => {
    if (!statsToken || !problems) return reply.code(404).send({ error: "not-found" });
    reply.header("cache-control", "no-store").header("x-robots-tag", "noindex");
    if (basicMatches(req.headers.authorization, statsToken)) return null;
    return reply
      .code(401)
      .header("www-authenticate", 'Basic realm="BlueRoute usage", charset="UTF-8"')
      .send({ error: "unauthorized" });
  };

  app.get("/problems", async (req, reply) => {
    const no = refused(req, reply);
    if (no) return no;
    return reply
      .type("text/html; charset=utf-8")
      // Crews' own words are on this page: whatever they typed, nothing on it may run or load.
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
      .send(problemsPage(problems!.list().map((p) => ({ ...p, deleteKey: deleteKey(p.id, statsToken!) }))));
  });

  // Its own scope: a browser's form is read here and nowhere else.
  app.register(async (forms) => {
    forms.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: 1_000 }, (_req, body, done) =>
      done(null, Object.fromEntries(new URLSearchParams(body as string))),
    );
    forms.post<{ Params: { id: number }; Body: { key?: unknown } | null }>(
      "/problems/:id/delete",
      {
        schema: {
          params: { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } },
        },
      },
      async (req, reply) => {
        const no = refused(req, reply);
        if (no) return no;
        const given = Buffer.from(String(req.body?.key ?? ""));
        const right = Buffer.from(deleteKey(req.params.id, statsToken!));
        if (given.length !== right.length || !timingSafeEqual(given, right)) return reply.code(403).send({ error: "forbidden" });
        problems!.remove(req.params.id);
        return reply.redirect("/problems", 303);
      },
    );
  });
}
