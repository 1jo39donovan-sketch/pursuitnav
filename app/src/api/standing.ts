// Permanent teams on the server (server/src/standing.ts). Everything that
// says something about a person is sealed first (team/standing.ts).
import { API_URL } from "../config";
import { serverJson } from "./http";
import { TeamError, teamFailure, type TeamMe } from "./teams";

export type StandingAnswer =
  | { waiting: true }
  | {
      waiting: false;
      rev: number;
      teamId: string;
      name: string;
      key: string;
      admin: boolean;
      members: { memberId: string; admin: boolean; info: string }[];
      asks: { memberId: string; blob: string; invite: string }[];
      /** Its door numbers (doors/addedDoors.ts); left out by a server that doesn't keep them. */
      doors?: { rev: number; key: string | null };
    };

export interface NewMemberKey {
  memberId: string;
  key: string;
  info: string;
}

/** This phone isn't in the team: removed, not let in, or lapsed. */
export class NotAMemberError extends TeamError {}
/** An admin ended the team. */
export class StandingEndedError extends TeamError {}
/** The team changed since it was loaded: load it and try again. */
export class StandingChangedError extends TeamError {}

async function ask<T>(method: "GET" | "PUT" | "POST" | "DELETE", path: string, me: TeamMe, body?: object): Promise<T> {
  if (!API_URL) throw new TeamError("Teams need the BlueRoute server, which isn't set up in this build.");
  let res: { ok: boolean; status: number; body: unknown };
  try {
    res = await serverJson(`${API_URL}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${me.memberId}.${me.token}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (err) {
    throw teamFailure(err);
  }
  if (res.ok) return res.body as T;
  const { error, message } = (res.body ?? {}) as { error?: string; message?: string };
  if (error === "not-allowed") throw new NotAMemberError(message ?? "Not in this team.");
  if (error === "team-ended") throw new StandingEndedError("This team has ended.");
  if (error === "changed") throw new StandingChangedError(message ?? "The team has just changed. Try again.");
  // Its own words for an address it doesn't know: a server from before permanent teams.
  if (error === "Not Found") throw new TeamError("The BlueRoute server needs an update for this. Try again later.");
  if (res.status >= 500) throw new TeamError(`The BlueRoute server couldn't do that (${res.status}). Try again.`, true);
  throw new TeamError(message && error ? message : `Couldn't do that (${res.status}). Try again.`);
}

const at = (id: string) => `/v1/standing/${id}`;

export const loadStanding = (id: string, me: TeamMe) => ask<StandingAnswer>("GET", at(id), me);
export const createStanding = (id: string, me: TeamMe, first: { teamId: string; name: string; key: string; info: string }) =>
  ask("PUT", at(id), me, first);
export const postInvite = (id: string, me: TeamMe, inviteId: string, sealed: string) =>
  ask("POST", `${at(id)}/invites`, me, { inviteId, sealed });
export const answerInvite = (me: TeamMe, inviteId: string, blob: string) =>
  ask<{ id: string }>("POST", "/v1/standing-invites", me, { inviteId, blob });
export const approveAsk = (id: string, me: TeamMe, memberId: string, body: { teamId: string; key: string; info: string }) =>
  ask("POST", `${at(id)}/asks/${memberId}`, me, body);
export const declineAsk = (id: string, me: TeamMe, memberId: string) => ask("DELETE", `${at(id)}/asks/${memberId}`, me);
export const putAdmin = (id: string, me: TeamMe, memberId: string, admin: boolean) =>
  ask("PUT", `${at(id)}/members/${memberId}/admin`, me, { admin });
export const putMyInfo = (id: string, me: TeamMe, body: { teamId: string; info: string }) => ask("PUT", `${at(id)}/me`, me, body);
export const removeMember = (
  id: string,
  me: TeamMe,
  memberId: string,
  body: { teamId: string; name: string; keys: NewMemberKey[]; sealedCode: string; before: string; doorKey?: string },
) => ask("POST", `${at(id)}/members/${memberId}/remove`, me, body);
export const leaveStanding = (id: string, me: TeamMe) => ask("DELETE", `${at(id)}/me`, me);
export const endStanding = (id: string, me: TeamMe) => ask("DELETE", at(id), me);

export const loadDoors = (id: string, me: TeamMe) =>
  ask<{ rev: number; doors: { id: string; blob: string }[] }>("GET", `${at(id)}/doors`, me);
export const postDoor = (
  id: string,
  me: TeamMe,
  door: { id: string; blob: string; first?: { teamId: string; key: string } },
) => ask("PUT", `${at(id)}/doors/${door.id}`, me, { blob: door.blob, ...(door.first ? { first: door.first } : {}) });
export const deleteDoor = (id: string, me: TeamMe, doorId: string) => ask("DELETE", `${at(id)}/doors/${doorId}`, me);
