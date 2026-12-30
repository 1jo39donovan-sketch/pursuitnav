// Permanent teams over the API (standing.ts). A phone says who it is as it
// does for a team: "Authorization: Bearer <memberId>.<token>". Everything
// that says something about a person is sealed on the phones.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { teamReader } from "./app.js";
import { MAX_DOOR_CHARS } from "./doors.js";
import { network, RateLimiter } from "./rateLimit.js";
import {
  LastAdminError,
  MAX_SEALED_CHARS,
  MAX_STANDING_MEMBERS,
  NoDoorsError,
  NoInviteError,
  NoStandingError,
  NotAllowedError,
  StandingChangedError,
  StandingFullError,
  type NewKey,
  type StandingStore,
  type Who,
} from "./standing.js";
import { MAX_SEALED_CODE_CHARS } from "./teams.js";

const id = { type: "string", pattern: "^[0-9a-f]{32}$" } as const;
const sealed = { type: "string", minLength: 1, maxLength: MAX_SEALED_CHARS } as const;
const code = { type: "string", minLength: 1, maxLength: MAX_SEALED_CODE_CHARS } as const;
const only = <P extends Record<string, unknown>>(properties: P) =>
  ({ type: "object", required: Object.keys(properties), additionalProperties: false, properties }) as const;
const withOptional = <P extends Record<string, unknown>, O extends Record<string, unknown>>(properties: P, optional: O) => ({
  ...only(properties),
  properties: { ...properties, ...optional },
});
const params = { type: "object", required: ["id"], properties: { id } } as const;
const doorParams = { type: "object", required: ["id", "doorId"], properties: { id, doorId: id } } as const;
const memberParams = { type: "object", required: ["id", "memberId"], properties: { id, memberId: id } } as const;

/** New teams, invites, answers and removals a minute from one address. */
export const STANDING_CHANGES_PER_MINUTE = 30;
/** New teams an hour from one address. The store has a limit for everyone together (standing.ts). */
export const NEW_TEAMS_PER_HOUR = 10;
/** And from one IPv6 /48, so one site can't use up everyone's. */
export const NEW_TEAMS_PER_SITE = 20;

export function standingRoutes(app: FastifyInstance, store: StandingStore, perMinute: number) {
  const limiter = perMinute > 0 ? new RateLimiter(Math.min(STANDING_CHANGES_PER_MINUTE, perMinute)) : undefined;
  const limited = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!limiter || limiter.allow(network(req.ip))) return;
    return reply
      .code(429)
      .header("retry-after", "60")
      .send({ error: "rate-limited", message: "Too many team changes. Try again in a minute." });
  };
  const starts = perMinute > 0 ? new RateLimiter(NEW_TEAMS_PER_HOUR, Date.now, 3600_000) : undefined;
  const sites = new RateLimiter(NEW_TEAMS_PER_SITE, Date.now, 3600_000);
  const limitedStarts = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!starts || (starts.allow(network(req.ip)) && sites.allow(network(req.ip, 3)))) return;
    return reply
      .code(429)
      .header("retry-after", "3600")
      .send({ error: "rate-limited", message: "Too many new teams from this connection. Try again in an hour." });
  };
  /** Runs it for whoever is asking, and answers with what went wrong if it did. */
  const answer = (req: FastifyRequest, reply: FastifyReply, run: (who: Who) => unknown) => {
    const teamId = (req.params as { id?: string }).id;
    try {
      const who = teamReader(req.headers.authorization);
      if (!who?.memberId) throw new NotAllowedError("Not in this team.");
      return run(who) ?? { ok: true };
    } catch (err) {
      const says = (status: number, error: string) => reply.code(status).send({ error, message: (err as Error).message });
      if (err instanceof NoStandingError)
        return teamId && store.wasEnded(teamId) ? says(410, "team-ended") : says(404, "no-team");
      if (err instanceof NotAllowedError) return says(403, "not-allowed");
      if (err instanceof NoInviteError) return says(404, "no-invite");
      if (err instanceof StandingFullError) return says(429, "team-full");
      if (err instanceof StandingChangedError) return says(409, "changed");
      if (err instanceof NoDoorsError) return says(404, "no-doors");
      if (err instanceof LastAdminError) return says(409, "last-admin");
      throw err;
    }
  };

  app.get<{ Params: { id: string } }>("/v1/standing/:id", { schema: { params } }, async (req, reply) =>
    answer(req, reply, (who) => store.load(req.params.id, who)),
  );

  app.put<{ Params: { id: string }; Body: { teamId: string; name: string; key: string; info: string } }>(
    "/v1/standing/:id",
    { onRequest: [limited, limitedStarts], schema: { params, body: only({ teamId: id, name: sealed, key: sealed, info: sealed }) } },
    async (req, reply) => answer(req, reply, (who) => store.create(req.params.id, who, req.body)),
  );

  app.post<{ Params: { id: string }; Body: { inviteId: string; sealed: string } }>(
    "/v1/standing/:id/invites",
    { onRequest: limited, schema: { params, body: only({ inviteId: id, sealed }) } },
    async (req, reply) => answer(req, reply, (who) => store.invite(req.params.id, who, req.body.inviteId, req.body.sealed)),
  );

  // The person invited doesn't know which team it is until they've answered.
  app.post<{ Body: { inviteId: string; blob: string } }>(
    "/v1/standing-invites",
    { onRequest: limited, schema: { body: only({ inviteId: id, blob: sealed }) } },
    async (req, reply) => answer(req, reply, (who) => store.ask(req.body.inviteId, who, req.body.blob)),
  );

  app.post<{ Params: { id: string; memberId: string }; Body: { teamId: string; key: string; info: string } }>(
    "/v1/standing/:id/asks/:memberId",
    { onRequest: limited, schema: { params: memberParams, body: only({ teamId: id, key: sealed, info: sealed }) } },
    async (req, reply) =>
      answer(req, reply, (who) =>
        store.approve(req.params.id, who, req.params.memberId, req.body.teamId, req.body.key, req.body.info),
      ),
  );

  app.delete<{ Params: { id: string; memberId: string } }>(
    "/v1/standing/:id/asks/:memberId",
    { onRequest: limited, schema: { params: memberParams } },
    async (req, reply) => answer(req, reply, (who) => store.decline(req.params.id, who, req.params.memberId)),
  );

  app.put<{ Params: { id: string; memberId: string }; Body: { admin: boolean } }>(
    "/v1/standing/:id/members/:memberId/admin",
    { onRequest: limited, schema: { params: memberParams, body: only({ admin: { type: "boolean" } }) } },
    async (req, reply) =>
      answer(req, reply, (who) => store.setAdmin(req.params.id, who, req.params.memberId, req.body.admin)),
  );

  app.put<{ Params: { id: string }; Body: { teamId: string; info: string } }>(
    "/v1/standing/:id/me",
    { onRequest: limited, schema: { params, body: only({ teamId: id, info: sealed }) } },
    async (req, reply) => answer(req, reply, (who) => store.setInfo(req.params.id, who, req.body.teamId, req.body.info)),
  );

  app.delete<{ Params: { id: string } }>(
    "/v1/standing/:id/me",
    { onRequest: limited, schema: { params } },
    async (req, reply) => answer(req, reply, (who) => store.leave(req.params.id, who)),
  );

  app.post<{
    Params: { id: string; memberId: string };
    Body: { teamId: string; name: string; keys: NewKey[]; sealedCode: string; before: string; doorKey?: string };
  }>(
    "/v1/standing/:id/members/:memberId/remove",
    {
      onRequest: limited,
      bodyLimit: MAX_STANDING_MEMBERS * (2 * MAX_SEALED_CHARS + 200) + 2 * MAX_SEALED_CODE_CHARS + 2_000,
      schema: {
        params: memberParams,
        body: withOptional(
          {
            teamId: id,
            name: sealed,
            keys: { type: "array", maxItems: MAX_STANDING_MEMBERS, items: only({ memberId: id, key: sealed, info: sealed }) },
            sealedCode: code,
            before: code,
          },
          { doorKey: { type: "string", maxLength: MAX_SEALED_CHARS } },
        ),
      },
    },
    async (req, reply) => answer(req, reply, (who) => store.remove(req.params.id, who, req.params.memberId, req.body)),
  );

  // Door numbers: sealed, for the team only (doors.ts).
  app.get<{ Params: { id: string } }>("/v1/standing/:id/doors", { schema: { params } }, async (req, reply) =>
    answer(req, reply, (who) => store.loadDoors(req.params.id, who)),
  );

  app.put<{ Params: { id: string; doorId: string }; Body: { blob: string; first?: { teamId: string; key: string } } }>(
    "/v1/standing/:id/doors/:doorId",
    {
      onRequest: limited,
      schema: {
        params: doorParams,
        body: withOptional(
          { blob: { type: "string", minLength: 1, maxLength: MAX_DOOR_CHARS } },
          { first: only({ teamId: id, key: sealed }) },
        ),
      },
    },
    async (req, reply) =>
      answer(req, reply, (who) =>
        store.addDoor(req.params.id, who, { id: req.params.doorId, blob: req.body.blob }, req.body.first),
      ),
  );

  app.delete<{ Params: { id: string; doorId: string } }>(
    "/v1/standing/:id/doors/:doorId",
    { onRequest: limited, schema: { params: doorParams } },
    async (req, reply) => answer(req, reply, (who) => store.removeDoor(req.params.id, who, req.params.doorId)),
  );

  app.delete<{ Params: { id: string } }>(
    "/v1/standing/:id",
    { onRequest: limited, schema: { params } },
    async (req, reply) => answer(req, reply, (who) => store.end(req.params.id, who)),
  );
}
