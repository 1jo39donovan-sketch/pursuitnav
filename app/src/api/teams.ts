// Team sessions and follow-in on the server. Team blobs are sealed on the
// phone (team/crypto.ts) before they're sent.
import { API_URL } from "../config";
import type { RoadChoice } from "../session/SessionProvider";
import type { VehicleType } from "../vehicles";
import { isNoAnswer, isNoSignal, ROUTE_TIMEOUT_MS, serverJson } from "./http";
import { RouteError, routeFailure, type PoliceRoute } from "./routes";

export interface SealedMember {
  memberId: string;
  blob: string;
  updatedAt: number;
}

export class NoTeamError extends Error {}

export interface SealedMessageView {
  id: string;
  from: string;
  blob: string;
  at: number;
  expiresAt: number;
}

/** This phone's place in the team: sent with each request about it. */
export interface TeamMe {
  memberId: string;
  token: string;
}
const asMember = (me: TeamMe) => ({ authorization: `Bearer ${me.memberId}.${me.token}` });

type Answer = { ok: boolean; status: number; body: unknown };

/**
 * A team request that didn't go through. `unsure`: no answer came (a timeout
 * or no signal), so it may have arrived after all: check before saying it
 * failed. Team requests (EMER, notes, searches, Locate) never say anything
 * about routing (stress test, 4 Dec).
 */
export class TeamError extends Error {
  constructor(
    message: string,
    readonly unsure = false,
  ) {
    super(message);
  }
}

/** The team's own wording for a request that got no answer. */
export function teamFailure(err: unknown): unknown {
  if (isNoSignal(err)) return new TeamError("No signal: not confirmed yet.", true);
  if (isNoAnswer(err)) return new TeamError("No answer from the BlueRoute server: not confirmed yet.", true);
  return err;
}

async function call(path: string, init?: RequestInit, timeoutMs?: number, routing = false): Promise<Answer> {
  if (!API_URL) throw new TeamError("Team sessions need the BlueRoute server, which isn't set up in this build.");
  try {
    return await serverJson(
      `${API_URL}${path}`,
      { ...init, headers: { ...(init?.headers as Record<string, string>), ...(init?.body ? { "content-type": "application/json" } : {}) } },
      { timeoutMs },
    );
  } catch (err) {
    throw routing ? routeFailure(err) : teamFailure(err);
  }
}

/** Shares this phone's sealed blob. Only the phone that started the team sends `create`. */
export async function putMember(
  teamId: string,
  memberId: string,
  token: string,
  blob: string,
  create: boolean,
  /** Remaking a team the server forgot: when it was due to end, so every phone keeps the same end time. */
  endsAt?: number | null,
  signal?: AbortSignal,
): Promise<void> {
  const res = await call(`/v1/teams/${teamId}/members/${memberId}`, {
    method: "PUT",
    headers: asMember({ memberId, token }),
    body: JSON.stringify({ token, blob, create, ...(create && endsAt ? { endsAt: Math.round(endsAt) } : {}) }),
    signal,
  });
  if (res.status === 404) throw new NoTeamError("No team with this code.");
  if (!res.ok) throw new TeamError(`Couldn't share with the team (${res.status}).`);
}

/** The server doesn't have this phone in the team (yet): its next share puts it in. */
export class NotInTeamError extends TeamError {}

export interface SealedTeam {
  expiresAt: number;
  members: SealedMember[];
  messages: SealedMessageView[];
  /** The member whose phone started the team; not from an older server. */
  lead?: string;
  /** Sealed: the codes the team had before, and (once it has moved) its new one (team/codeChange.ts). */
  before?: string;
  moved?: string;
  /** A permanent team's: goes up when its members change. */
  standing?: number;
}

export async function getMembers(teamId: string, me: TeamMe, signal?: AbortSignal): Promise<SealedTeam> {
  const res = await call(`/v1/teams/${teamId}`, { headers: asMember(me), signal });
  if (res.status === 404) throw new NoTeamError("This team has ended.");
  if (res.status === 403) throw new NotInTeamError("This phone isn't in the team yet.");
  if (!res.ok) throw new TeamError(`Couldn't load the team (${res.status}).`);
  const body = res.body as Omit<SealedTeam, "messages"> & { messages?: SealedMessageView[] };
  // Older servers don't have messages.
  return { ...body, messages: body.messages ?? [] };
}

/**
 * Posts a sealed team message, kept for `keepMs` (the server allows 12 hours
 * at most). `requestId` is made once per action (one EMER hold, one send) and
 * reused on a retry: the server stores the action once however often it's sent.
 */
export async function postMessage(
  teamId: string,
  memberId: string,
  token: string,
  blob: string,
  keepMs: number,
  requestId?: string,
  /** An EMER: iPhones in the team are sent a push alert, so it reaches one that's closed. */
  alert = false,
) {
  const res = await call(`/v1/teams/${teamId}/messages`, {
    method: "POST",
    body: JSON.stringify({ memberId, token, blob, keepMs, ...(requestId ? { requestId } : {}), ...(alert ? { alert } : {}) }),
  });
  if (res.status === 404) throw new NoTeamError("This team has ended.");
  // Worth sending again with the same request ID (stored once whatever), so
  // these are "unsure", and retried (finding 14): this phone not in the team
  // (it was away over 10 minutes; its next share puts it back), too many
  // requests, or a server error.
  if (res.status === 403)
    throw new TeamError("Not sent yet: this phone is rejoining the team. Trying again.", true);
  if (res.status === 429 || res.status >= 500) throw new TeamError(`Not sent yet (${res.status}). Trying again.`, true);
  if (!res.ok) throw new TeamError(`Not sent (${res.status}).`);
}

/**
 * Asks for push alerts on this iPhone (Apple's token for it), or none (null:
 * signed off). `at` goes up with each one: the server ignores one that arrives
 * after a later one, so a slow "on" can't undo signing off.
 */
export async function setPush(teamId: string, me: TeamMe, push: string | null, at: number): Promise<void> {
  const res = await call(`/v1/teams/${teamId}/members/${me.memberId}/push`, {
    method: "PUT",
    body: JSON.stringify({ token: me.token, push, at }),
  });
  if (!res.ok) throw new TeamError(`Couldn't set push alerts (${res.status}).`, true);
}

/** Withdraws a message this phone sent. */
export async function deleteMessage(teamId: string, messageId: string, memberId: string, token: string) {
  const res = await call(`/v1/teams/${teamId}/messages/${messageId}`, {
    method: "DELETE",
    body: JSON.stringify({ memberId, token }),
  });
  if (!res.ok && res.status !== 404) throw new TeamError(`Couldn't withdraw it (${res.status}).`);
}

/** Moves the team to a new code with the members in `keep` (team/codeChange.ts). Safe to send twice. */
export async function moveTeam(
  teamId: string,
  me: TeamMe,
  move: { to: string; keep: string[]; sealedCode: string; before: string },
): Promise<void> {
  const res = await call(`/v1/teams/${teamId}/move`, {
    method: "POST",
    body: JSON.stringify({ memberId: me.memberId, token: me.token, ...move }),
  });
  if (res.ok) return;
  if (res.status === 403) throw new TeamError("Only the phone that started the team can do this.");
  if (res.status === 429 || res.status >= 500) throw new TeamError(`Not done yet (${res.status}).`, true);
  if ((res.body as { error?: string } | null)?.error === "too-many-changes")
    throw new TeamError("This team's code has changed too many times. Start a new team instead.");
  throw new TeamError(`Couldn't change the code (${res.status}). Try again.`);
}

export async function deleteMember(teamId: string, memberId: string, token: string): Promise<void> {
  await call(`/v1/teams/${teamId}/members/${memberId}`, { method: "DELETE", body: JSON.stringify({ token }) }).catch(
    () => undefined,
  );
}

export interface FollowPlan {
  route: PoliceRoute;
  joinedAtM: number;
}

/** The way a colleague drove in, from here: to the nearest point of their track, then along it. */
export async function fetchFollow(
  from: { lat: number; lng: number; heading?: number },
  track: { lat: number; lng: number }[],
  vehicle: VehicleType,
  roads: RoadChoice,
  signal?: AbortSignal,
): Promise<FollowPlan> {
  const res = await call("/v1/follow", {
    method: "POST",
    body: JSON.stringify({ from, track: track.map((p) => [p.lng, p.lat]), vehicle, roads }),
    signal,
  }, ROUTE_TIMEOUT_MS, true);
  if (!res.ok || !res.body) {
    const message = (res.body as { message?: string } | null)?.message;
    throw new RouteError(message ?? `Couldn't work out their way in (${res.status}).`);
  }
  return res.body as FollowPlan;
}

/** How long the phone waits on the server's held request: a little over the server's 25 s. */
export const TEAM_WAIT_MS = 30_000;

/**
 * Waits until a message (an EMER, a stand-down, a note) is posted or
 * withdrawn in the team after version `since`, then answers the team's
 * version; after about 25 s with nothing new, the same version. -1 asks for
 * the version now. Null: this server can't wait (an older one), or there's
 * no answer: the 15-second check carries on regardless. NoTeamError: the
 * team has ended.
 */
export async function waitForTeam(teamId: string, me: TeamMe, since: number, signal?: AbortSignal): Promise<number | null> {
  if (!API_URL) return null;
  const res = await serverJson<{ version?: number; error?: string }>(
    `${API_URL}/v1/teams/${teamId}/wait?since=${since}`,
    { signal, headers: asMember(me) },
    { timeoutMs: TEAM_WAIT_MS, uncounted: true },
  ).catch(() => null);
  if (!res) return null;
  if (res.status === 404 && res.body?.error === "no-team") throw new NoTeamError("This team has ended.");
  return res.ok && typeof res.body?.version === "number" ? res.body.version : null;
}
