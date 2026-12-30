// Permanent teams (Josh, 30 Dec 2026): joined once, by an invite an admin
// lets in, and signed on and off without a new code each shift.
//
// Only the membership lasts. What a team shares while it's signed on
// (positions, drives, messages, EMERs) is kept by TeamStore exactly as for a
// 12-hour team, and nothing there outlives 12 hours. This file holds who may
// use that: random member IDs with hashed tokens, who is an admin, and sealed
// data the server can't read (the team's name, each member's callsign and
// public key, and the team's key sealed to each phone).
//
// The team's key is a team code like any other, never shown to anyone. When
// someone is removed, the admin's phone makes a new one and seals it to each
// phone that stays, so one that's been off for weeks still gets it and the
// one removed can't. Leaving, or lapsing after 90 days, needs no new key: the
// server refuses that phone from then on.
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { DoorStore, SealedDoor } from "./doors.js";
import { RateLimiter } from "./rateLimit.js";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** A member whose phone hasn't used the team in this long drops out of it. */
export const LAPSE_DAYS = 90;
/** An invite works once, and for this long. */
export const INVITE_MS = 24 * HOUR;
/** Someone waiting to be let in is forgotten after this. */
export const ASK_MS = 7 * DAY;
export const MAX_STANDING_MEMBERS = 50;
/** Open invites, and people waiting, per team. */
export const MAX_OPEN = 20;
const MAX_TEAMS = 20_000;
/** New teams an hour from everyone together, so using many addresses doesn't fill the places quickly. */
export const MAX_NEW_TEAMS_PER_HOUR = 100;
/** Largest sealed key, name or member detail. */
export const MAX_SEALED_CHARS = 1_000;

export interface Who {
  memberId: string;
  token: string;
}

/** One member's share of a new team key. */
export interface NewKey {
  memberId: string;
  /** The team's key, sealed to this member's phone. */
  key: string;
  /** Their callsign and public key, sealed with the team's key. */
  info: string;
}

interface Member {
  tokenHash: string;
  admin: boolean;
  key: string;
  info: string;
  /** The day the team was last used, as days since 1970: no time of day is kept. */
  usedDay: number;
}

interface Invite {
  /** The invite's secret, sealed with the team's key, so an admin can check who answers it. */
  sealed: string;
  expiresAt: number;
}

interface Ask {
  tokenHash: string;
  /** Their callsign and public key, sealed with the invite. */
  blob: string;
  /** The invite they used, sealed as above. */
  invite: string;
  expiresAt: number;
}

interface Standing {
  /** Where TeamStore files what's shared now: changes when someone is removed. */
  teamId: string;
  name: string;
  /** Goes up with each change, so phones know to load it again. */
  rev: number;
  /** In the order they joined. */
  members: Map<string, Member>;
  invites: Map<string, Invite>;
  asks: Map<string, Ask>;
  /** The key its door numbers are sealed with, itself sealed with the team's; from the first number on. */
  doorKey?: string;
  /** Goes up with each number added or taken off. */
  doorRev?: number;
}

export type StandingView =
  | { waiting: true }
  | {
      waiting: false;
      rev: number;
      teamId: string;
      name: string;
      key: string;
      admin: boolean;
      members: { memberId: string; admin: boolean; info: string }[];
      /** People waiting to be let in: admins only. */
      asks: { memberId: string; blob: string; invite: string }[];
      /** Its door numbers' key, and when to load them again; left out if this server doesn't keep them. */
      doors?: { rev: number; key: string | null };
    };

/** What TeamStore does when a permanent team changes. */
export interface LiveTeams {
  taken(teamId: string): boolean;
  touch(teamId: string): void;
  drop(teamId: string, memberId: string): void;
  relocate(from: string, to: string, admin: string, members: Map<string, Buffer>, sealedCode: string, before: string): void;
  close(teamId: string): void;
}

export class NoStandingError extends Error {}
/** Not (or no longer) in the team, or not an admin. */
export class NotAllowedError extends Error {}
export class NoInviteError extends Error {}
export class StandingFullError extends Error {}
/** The team has changed since the phone loaded it: load it and try again. */
export class StandingChangedError extends Error {}
export class LastAdminError extends Error {}
export class NoDoorsError extends Error {}

const hashHex = (s: string) => createHash("sha256").update(s).digest("hex");
const matches = (stored: string | undefined, token: string) => {
  const a = Buffer.from(stored ?? "", "hex");
  const b = createHash("sha256").update(token).digest();
  return a.length === b.length && timingSafeEqual(a, b);
};

interface Saved {
  v: 1;
  teams: (Omit<Standing, "members" | "invites" | "asks"> & {
    id: string;
    members: [string, Member][];
    invites: [string, Invite][];
    asks: [string, Ask][];
  })[];
  ended: [string, number][];
}

export class StandingStore {
  private teams = new Map<string, Standing>();
  /** The permanent team behind each live team ID. */
  private byTeamId = new Map<string, string>();
  /** Teams an admin ended (IDs only), so members' phones are told; kept as long as a member would be. */
  private ended = new Map<string, number>();
  /** Where door numbers are kept; none are taken without it. */
  doors?: DoorStore;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly starts = new RateLimiter(MAX_NEW_TEAMS_PER_HOUR, () => this.now(), HOUR);

  constructor(
    private readonly live: LiveTeams,
    private readonly now = () => Date.now(),
    private readonly file?: string,
  ) {
    if (file) this.restore(file);
  }

  // ---- What TeamStore asks ----

  /** Whether this live team belongs to a permanent one. */
  owns(teamId: string): boolean {
    return this.byTeamId.has(teamId);
  }

  /** Whether they're a member of the permanent team behind this live one. Counts as using it. */
  allows(teamId: string, memberId: string, token: string): boolean {
    const id = this.byTeamId.get(teamId);
    const m = id === undefined ? undefined : this.teams.get(id)?.members.get(memberId);
    if (!m || !matches(m.tokenHash, token)) return false;
    this.used(m);
    return true;
  }

  rev(teamId: string): number | undefined {
    const id = this.byTeamId.get(teamId);
    return id === undefined ? undefined : this.teams.get(id)?.rev;
  }

  // ---- What phones ask ----

  create(id: string, who: Who, first: { teamId: string; name: string; key: string; info: string }): void {
    const there = this.teams.get(id);
    // Asked twice (no answer the first time): done once.
    if (there && matches(there.members.get(who.memberId)?.tokenHash, who.token)) return;
    if (there || this.ended.has(id) || this.byTeamId.has(first.teamId) || this.live.taken(first.teamId))
      throw new StandingChangedError("Try again.");
    if (this.teams.size >= MAX_TEAMS) throw new StandingFullError("Too many teams right now.");
    if (!this.starts.allow("all")) throw new StandingFullError("Too many new teams right now. Try again in an hour.");
    this.teams.set(id, {
      teamId: first.teamId,
      name: first.name,
      rev: 1,
      members: new Map([
        [who.memberId, { tokenHash: hashHex(who.token), admin: true, key: first.key, info: first.info, usedDay: this.today() }],
      ]),
      invites: new Map(),
      asks: new Map(),
    });
    this.byTeamId.set(first.teamId, id);
    this.saveNow();
  }

  load(id: string, who: Who): StandingView {
    const team = this.find(id);
    const ask = team.asks.get(who.memberId);
    if (ask && ask.expiresAt > this.now() && matches(ask.tokenHash, who.token)) return { waiting: true };
    const me = this.member(team, who);
    this.used(me);
    return {
      waiting: false,
      rev: team.rev,
      teamId: team.teamId,
      name: team.name,
      key: me.key,
      admin: me.admin,
      members: [...team.members].map(([memberId, m]) => ({ memberId, admin: m.admin, info: m.info })),
      asks: me.admin
        ? [...team.asks]
            .filter(([, a]) => a.expiresAt > this.now())
            .map(([memberId, a]) => ({ memberId, blob: a.blob, invite: a.invite }))
        : [],
      ...(this.doors ? { doors: { rev: team.doorRev ?? 0, key: team.doorKey ?? null } } : {}),
    };
  }

  // ---- Door numbers (doors.ts): any member can read, add and take off ----

  /** The team, once it's sure they're in it, and where its numbers are. */
  private withDoors(id: string, who: Who) {
    const team = this.find(id);
    this.member(team, who);
    if (!this.doors) throw new NoDoorsError("Door numbers aren't set up on this server.");
    return { team, doors: this.doors };
  }

  loadDoors(id: string, who: Who): { rev: number; doors: SealedDoor[] } {
    const { team, doors } = this.withDoors(id, who);
    return { rev: team.doorRev ?? 0, doors: doors.list(id) };
  }

  /** `first`: the team's first number brings the key they're all sealed with, sealed for the team as it is now. */
  addDoor(id: string, who: Who, door: SealedDoor, first?: { teamId: string; key: string }): void {
    const { team, doors } = this.withDoors(id, who);
    // Asked twice (no answer the first time): done once.
    if (doors.list(id).some((d) => d.id === door.id)) return;
    // Someone else's first number got here first, or its key was dropped or is for an old team key.
    if (first ? !!team.doorKey || first.teamId !== team.teamId : !team.doorKey)
      throw new StandingChangedError("The team has just changed. Try again.");
    if (!doors.add(id, door)) throw new StandingFullError("Your team's list of door numbers is full.");
    if (first) team.doorKey = first.key;
    this.doorsChanged(team);
  }

  removeDoor(id: string, who: Who, doorId: string): void {
    const { team, doors } = this.withDoors(id, who);
    if (doors.remove(id, doorId)) this.doorsChanged(team);
  }

  private doorsChanged(team: Standing) {
    team.doorRev = (team.doorRev ?? 0) + 1;
    this.changed(team);
  }

  /** Any member can invite; an admin still has to let the person in. */
  invite(id: string, who: Who, inviteId: string, sealed: string): { expiresAt: number } {
    const team = this.find(id);
    this.member(team, who);
    this.tidy(team);
    if (team.invites.size >= MAX_OPEN) throw new StandingFullError("Too many open invites. They run out after 24 hours.");
    const expiresAt = this.now() + INVITE_MS;
    team.invites.set(inviteId, { sealed, expiresAt });
    this.saveNow();
    return { expiresAt };
  }

  /** Answers an invite, which uses it up. The person then waits for an admin. */
  ask(inviteId: string, who: Who, blob: string): { id: string } {
    const now = this.now();
    for (const [id, team] of this.teams) {
      // Asked twice (no answer the first time): still waiting.
      if (matches(team.asks.get(who.memberId)?.tokenHash, who.token)) return { id };
      const invite = team.invites.get(inviteId);
      if (!invite || invite.expiresAt <= now) continue;
      this.tidy(team);
      if (team.members.has(who.memberId) || team.asks.has(who.memberId)) throw new NotAllowedError("Not your entry.");
      if (team.asks.size >= MAX_OPEN || team.members.size >= MAX_STANDING_MEMBERS)
        throw new StandingFullError("This team is full.");
      team.invites.delete(inviteId);
      team.asks.set(who.memberId, { tokenHash: hashHex(who.token), blob, invite: invite.sealed, expiresAt: now + ASK_MS });
      this.changed(team);
      return { id };
    }
    throw new NoInviteError("This invite has been used or has run out. Ask for a new one.");
  }

  /** Lets someone in. `teamId`: the key sealed for them is this one's, so it mustn't have changed meanwhile. */
  approve(id: string, who: Who, memberId: string, teamId: string, key: string, info: string): void {
    const team = this.find(id);
    this.admin(team, who);
    if (team.members.has(memberId)) return;
    if (team.teamId !== teamId) throw new StandingChangedError("The team has just changed. Try again.");
    const ask = team.asks.get(memberId);
    if (!ask || ask.expiresAt <= this.now()) throw new NoInviteError("They're no longer waiting. Send a new invite.");
    if (team.members.size >= MAX_STANDING_MEMBERS) throw new StandingFullError("This team is full.");
    team.asks.delete(memberId);
    team.members.set(memberId, { tokenHash: ask.tokenHash, admin: false, key, info, usedDay: this.today() });
    this.changed(team);
  }

  decline(id: string, who: Who, memberId: string): void {
    const team = this.find(id);
    this.admin(team, who);
    if (team.asks.delete(memberId)) this.changed(team);
  }

  setAdmin(id: string, who: Who, memberId: string, admin: boolean): void {
    const team = this.find(id);
    this.admin(team, who);
    const m = team.members.get(memberId);
    if (!m) throw new StandingChangedError("They're no longer in the team.");
    if (m.admin === admin) return;
    if (!admin && this.admins(team) === 1) throw new LastAdminError("Make someone else an admin first.");
    m.admin = admin;
    this.changed(team);
  }

  /** A member's own callsign, when it changes. */
  setInfo(id: string, who: Who, teamId: string, info: string): void {
    const team = this.find(id);
    const m = this.member(team, who);
    if (team.teamId !== teamId) throw new StandingChangedError("The team has just changed. Try again.");
    if (m.info === info) return;
    m.info = info;
    this.changed(team);
  }

  /**
   * Removes someone, with a new team key for everyone who stays. `keys` must
   * cover exactly those, or someone who joined meanwhile would be locked out.
   * Open invites and people waiting go too: the person removed may have made
   * them, and they're sealed with the old key.
   */
  remove(
    id: string,
    who: Who,
    memberId: string,
    next: { teamId: string; name: string; keys: readonly NewKey[]; sealedCode: string; before: string; doorKey?: string },
  ): void {
    const team = this.find(id);
    this.admin(team, who);
    // Asked twice (no answer the first time): done once.
    if (team.teamId === next.teamId) return;
    if (memberId === who.memberId) throw new NotAllowedError("Leave the team instead.");
    const staying = [...team.members.keys()].filter((m) => m !== memberId);
    const keys = new Map(next.keys.map((k) => [k.memberId, k]));
    if (!team.members.has(memberId) || keys.size !== staying.length || !staying.every((m) => keys.has(m)))
      throw new StandingChangedError("The team has just changed. Try again.");
    if (this.byTeamId.has(next.teamId) || this.live.taken(next.teamId)) throw new StandingChangedError("Try again.");
    // From a phone that doesn't know about them yet: the numbers would be lost.
    if (team.doorKey && next.doorKey === undefined)
      throw new StandingChangedError("Close BlueRoute, open it again and try once more: it needs an update.");
    const from = team.teamId;
    if (team.doorKey) {
      team.doorKey = next.doorKey || undefined;
      if (!team.doorKey) {
        // The phone couldn't open the key, so nobody can read them.
        this.doors?.clear(id);
        team.doorRev = (team.doorRev ?? 0) + 1;
      }
    }
    team.members.delete(memberId);
    for (const [mid, m] of team.members) {
      m.key = keys.get(mid)!.key;
      m.info = keys.get(mid)!.info;
    }
    team.name = next.name;
    team.teamId = next.teamId;
    team.invites.clear();
    team.asks.clear();
    team.rev++;
    this.byTeamId.delete(from);
    this.byTeamId.set(next.teamId, id);
    // Saved before the live team moves, so a crash between the two can't let them back in.
    this.saveNow();
    const members = new Map([...team.members].map(([mid, m]) => [mid, Buffer.from(m.tokenHash, "hex")] as const));
    this.live.relocate(from, next.teamId, who.memberId, members, next.sealedCode, next.before);
  }

  /** Leaves the team, or stops waiting to be let in. The last one out ends it. */
  leave(id: string, who: Who): void {
    const team = this.teams.get(id);
    if (!team) return;
    if (matches(team.asks.get(who.memberId)?.tokenHash, who.token)) {
      team.asks.delete(who.memberId);
      return this.changed(team);
    }
    const m = team.members.get(who.memberId);
    if (!m) return;
    this.member(team, who);
    if (team.members.size === 1) return this.finish(id, team);
    if (m.admin && this.admins(team) === 1) throw new LastAdminError("Make someone else an admin first.");
    team.members.delete(who.memberId);
    this.live.drop(team.teamId, who.memberId);
    this.changed(team);
  }

  /** Ends the team for everyone. */
  end(id: string, who: Who): void {
    if (this.ended.has(id)) return;
    const team = this.find(id);
    this.admin(team, who);
    this.finish(id, team);
  }

  /** Whether an admin ended it (rather than the server never having had it). */
  wasEnded(id: string): boolean {
    return this.ended.has(id);
  }

  /** Drops what has run out. Called every minute by the server. */
  sweep(): void {
    const today = this.today();
    let dropped = false;
    for (const [id, at] of this.ended) if (this.now() - at > LAPSE_DAYS * DAY) dropped = this.ended.delete(id);
    for (const [id, team] of this.teams) {
      if (this.tidy(team)) dropped = true;
      const lapsed = [...team.members].filter(([, m]) => today - m.usedDay > LAPSE_DAYS).map(([mid]) => mid);
      if (!lapsed.length) continue;
      dropped = true;
      if (lapsed.length === team.members.size) {
        this.finish(id, team);
        continue;
      }
      for (const mid of lapsed) {
        team.members.delete(mid);
        this.live.drop(team.teamId, mid);
      }
      // Never left without an admin: whoever has been in it longest.
      if (this.admins(team) === 0) [...team.members.values()][0]!.admin = true;
      this.changed(team);
    }
    if (dropped) this.saveNow();
  }

  // ---- Inside ----

  private today() {
    return Math.floor(this.now() / DAY);
  }

  private used(m: Member) {
    const today = this.today();
    if (m.usedDay === today) return;
    m.usedDay = today;
    this.saveSoon();
  }

  private find(id: string): Standing {
    const team = this.teams.get(id);
    if (!team) throw new NoStandingError("No such team, or it has ended.");
    return team;
  }

  private member(team: Standing, who: Who): Member {
    const m = team.members.get(who.memberId);
    if (!m || !matches(m.tokenHash, who.token)) throw new NotAllowedError("Not in this team.");
    return m;
  }

  private admin(team: Standing, who: Who) {
    if (!this.member(team, who).admin) throw new NotAllowedError("Only an admin can do this.");
  }

  private admins(team: Standing) {
    let n = 0;
    for (const m of team.members.values()) if (m.admin) n++;
    return n;
  }

  /** Forgets invites and people waiting whose time is up. */
  private tidy(team: Standing): boolean {
    const now = this.now();
    let gone = false;
    for (const [k, i] of team.invites) if (i.expiresAt <= now) gone = team.invites.delete(k);
    for (const [k, a] of team.asks) if (a.expiresAt <= now) gone = team.asks.delete(k);
    return gone;
  }

  private changed(team: Standing) {
    team.rev++;
    this.saveNow();
    this.live.touch(team.teamId);
  }

  private finish(id: string, team: Standing) {
    this.teams.delete(id);
    this.byTeamId.delete(team.teamId);
    this.ended.set(id, this.now());
    this.doors?.clear(id);
    this.saveNow();
    this.live.close(team.teamId);
  }

  private saveSoon() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.saveNow(), 1_000);
    this.saveTimer.unref?.();
  }

  /** Written to a new file and swapped in, so a crash mid-write never leaves half a file. */
  saveNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (!this.file) return;
    const saved: Saved = {
      v: 1,
      teams: [...this.teams].map(([id, t]) => ({
        id,
        ...t,
        members: [...t.members],
        invites: [...t.invites],
        asks: [...t.asks],
      })),
      ended: [...this.ended],
    };
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(saved), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (err) {
      console.error(`Couldn't save permanent teams: ${(err as Error).message}`);
    }
  }

  private restore(file: string) {
    if (!existsSync(file)) return;
    let saved: Saved;
    try {
      saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
      if (saved.v !== 1 || !Array.isArray(saved.teams)) throw new Error("unknown format");
    } catch (err) {
      // Put aside, not overwritten by the next save: unlike a 12-hour team, these can't be remade.
      const aside = `${file}.unreadable-${this.now()}`;
      try {
        renameSync(file, aside);
      } catch {
        // Still there; the message below says why it matters.
      }
      console.error(`Couldn't restore permanent teams, kept as ${aside}: ${(err as Error).message}`);
      return;
    }
    for (const { id, members, invites, asks, ...t } of saved.teams) {
      this.teams.set(id, { ...t, members: new Map(members), invites: new Map(invites), asks: new Map(asks) });
      this.byTeamId.set(t.teamId, id);
    }
    this.ended = new Map(saved.ended ?? []);
  }
}
