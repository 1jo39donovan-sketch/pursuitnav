// Team sessions: officers on the same job see each other on the map, and can
// follow the way a colleague drove in.
//
// Everything a member shares (callsign, position, the track they drove) is
// encrypted on the phone with a key that's in the team code and never sent
// here. The server holds only sealed blobs, in memory, under a team ID that is
// a hash of the code: it can't read them. Since 5 Dec 2026 it also saves the
// same sealed data to a file on its own disk (TEAMS_FILE), so a deploy or
// restart brings every team back as it was; a team's saved data goes when the
// team ends.
// A team ends 12 hours after it starts (4 Dec 2026; it was a week), and
// everything in it (positions, tracks, messages, Locates, EMERs, area
// searches) is deleted then. Its code can't start it again. A member whose
// phone hasn't checked in for 10 minutes (MEMBER_STALE_MS) drops off.
//
// Team messages (an address to go to, a caution, a note) are sealed the same
// way. Only a member of the team can post one, only its sender can withdraw
// it, and each is deleted after its time is up: 12 hours at most, whatever
// the phone asks for.
//
// The team is loaded with a member's token. App versions from before that
// (up to 29 Dec 2026) don't send one, so while a phone running one is in the
// team, the team can be loaded as it was before (checkReader).
//
// Changing the code, or removing someone, moves the team to a new ID (`move`):
// the phone that started it picks who comes along, and each of them is handed
// the new code, sealed with the old one, against their own token. The old ID
// is finished with at once.
//
// A permanent team (standing.ts) uses the same store for what it shares while
// signed on. It has no end time of its own: it goes 12 hours after the last
// phone was in touch, and is there again when someone signs on. Who's in it is
// decided by StandingStore, not by who has the code.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** How long a team lasts from when it's started. */
export const TEAM_HOURS = 12;
/** An ended team's ID is remembered this long, so its code can't start it again. */
const ENDED_KEPT_MS = 24 * 3600_000;
/**
 * A member that hasn't shared in this long drops off the list (a phone shares
 * at least once a minute while BlueRoute is open). It was a day, which left a
 * rejoined phone's old entry listed twice (stress test, 4 Dec).
 */
export const MEMBER_STALE_MS = 10 * 60_000;
const MAX_TEAMS = 20_000;
const MAX_MEMBERS = 50;
/** Largest sealed blob a member may store (a track of a few hundred points fits easily). */
export const MAX_BLOB_CHARS = 32_000;

/** The longest a team message is kept, whatever the sender asks. */
export const MESSAGE_MAX_MS = 12 * 3600_000;
/** Largest sealed message (a note of a few hundred characters and a place fit easily). */
export const MAX_MESSAGE_CHARS = 4_000;
/**
 * Messages kept per team at once (it was 100). Over that, the oldest message
 * of whichever member holds the most goes first, so a busy member's "seen",
 * "responding" and Locates can't push out someone else's live EMER or
 * stand-down (finding 32). The server can't tell which is which (they're
 * sealed), so the share is by member: with 50 members, each keeps at least 4.
 */
export const MAX_MESSAGES = 200;

/** Drops messages until there are at most `max`: the oldest of the member holding the most first. */
export function fairTrim<T extends { from: string; at: number }>(messages: T[], max: number): T[] {
  if (messages.length <= max) return messages;
  const out = [...messages];
  const held = new Map<string, number>();
  for (const m of out) held.set(m.from, (held.get(m.from) ?? 0) + 1);
  while (out.length > max) {
    let most = "";
    let n = -1;
    for (const [from, count] of held) if (count > n) [most, n] = [from, count];
    let oldest = -1;
    for (let i = 0; i < out.length; i++) {
      if (out[i]!.from === most && (oldest < 0 || out[i]!.at < out[oldest]!.at)) oldest = i;
    }
    out.splice(oldest, 1);
    held.set(most, n - 1);
  }
  return out;
}

export interface MessageView {
  id: string;
  /** The member who sent it (their phone's random ID, not who they are). */
  from: string;
  blob: string;
  /** Server time it arrived, and when it's deleted, ms since 1970. */
  at: number;
  expiresAt: number;
}

export interface MemberView {
  memberId: string;
  blob: string;
  /** Server time of the member's last share, ms since 1970. */
  updatedAt: number;
}

interface Member {
  tokenHash: Buffer;
  blob: string;
  updatedAt: number;
  /** Its app sends its token when it loads the team (an older app doesn't). */
  sendsToken?: boolean;
}

/** Who's asking: a member and their token. */
export interface Reader {
  memberId: string;
  token: string;
}

/** What a member is told when it loads the team. */
export interface TeamView {
  expiresAt: number;
  members: MemberView[];
  messages: MessageView[];
  /** The member whose phone started the team: it can change the code or remove someone. */
  lead?: string;
  /** Codes the team had before, sealed with this one: they open messages sent before the change. */
  before?: string;
  /** The team has moved to a new code: this is it, sealed with the old one. */
  moved?: string;
  /** A permanent team's: goes up when its members change, so the phone loads them again. */
  standing?: number;
}

/** Who may use a permanent team (standing.ts). */
export interface StandingTeams {
  owns(teamId: string): boolean;
  allows(teamId: string, memberId: string, token: string): boolean;
  rev(teamId: string): number | undefined;
}

/** A team that has moved: who may be told where to, until the team ends. */
interface Moved {
  expiresAt: number;
  to: string;
  lead: { memberId: string; tokenHash: Buffer };
  members: Map<string, Buffer>;
  sealedCode: string;
}

/** A message as kept: with the sender's request ID, so a retried send isn't stored twice. Never sent out. */
interface StoredMessage extends MessageView {
  requestId?: string;
}

interface Team {
  /** Belongs to a permanent team. */
  standing?: true;
  expiresAt: number;
  members: Map<string, Member>;
  messages: StoredMessage[];
  /** Goes up by one for each message posted or withdrawn: phones waiting on it are told at once. */
  version: number;
  /** Whose phone started it; none for a team saved by an older server. */
  lead?: { memberId: string; tokenHash: Buffer };
  /**
   * Members that dropped off the list (MEMBER_STALE_MS) and may come back:
   * their random ID and hashed token only. So an ID stays its own phone's,
   * and a phone locked for a while still moves with the team.
   */
  away: Map<string, Buffer>;
  before?: string;
  /** Times its code has changed. */
  moves?: number;
  /**
   * Phones signed on that asked for push alerts, by member: Apple's token for
   * each, or none once signed off, and the phone's number for that request, so
   * one that arrives late is ignored (setPush).
   */
  push: Map<string, { token?: string; at: number }>;
  /** When each member last alerted the team (ALERT_EVERY_MS). */
  alerted: Map<string, number>;
}

/** One member can set off the team's phones at most this often. */
export const ALERT_EVERY_MS = 10_000;

/** Members away remembered per team; over that, the longest away goes first. */
export const MAX_AWAY = 200;
/** Times one team's code can change in its 12 hours. */
export const MAX_MOVES = 20;
/** Moves remembered in all; past this, no more until some of those teams end. */
export const MAX_MOVED = 20_000;
/** Ended teams remembered in all; over that, the longest ended goes first. */
export const MAX_ENDED = 50_000;
/** Largest sealed code, or list of earlier codes. */
export const MAX_SEALED_CODE_CHARS = 4_000;

/** The longest a phone's "tell me when something's posted" request is held open. */
export const WAIT_MAX_MS = 25_000;
/** Phones waiting at once, per team and in all: more are answered at once (they fall back to checking every 15 s). */
const MAX_WAITERS_PER_TEAM = 100;
const MAX_WAITERS = 20_000;

const view = ({ requestId: _r, ...m }: StoredMessage): MessageView => m;

/** How soon a change is saved: one write for a burst of shares, and never more than this lost to a crash. */
export const SAVE_DELAY_MS = 1_000;

/** The saved file: what the server holds in memory, as JSON. */
interface SavedTeams {
  v: 1;
  teams: {
    id: string;
    expiresAt: number;
    version: number;
    members: { memberId: string; tokenHash: string; blob: string; updatedAt: number; sendsToken?: boolean }[];
    messages: StoredMessage[];
    lead?: { memberId: string; tokenHash: string };
    away?: [string, string][];
    before?: string;
    moves?: number;
    push?: [string, { token?: string; at: number }][];
    standing?: true;
  }[];
  ended: [string, number][];
  moved?: {
    id: string;
    expiresAt: number;
    to: string;
    lead: { memberId: string; tokenHash: string };
    members: [string, string][];
    sealedCode: string;
  }[];
}

export class TeamFullError extends Error {}
export class TeamTokenError extends Error {}
export class NoSuchTeamError extends Error {}
/** The team's code has changed MAX_MOVES times. */
export class TooManyMovesError extends Error {}
/** The new code's team is already there (never by chance: codes are 120 random bits). */
export class TeamExistsError extends Error {}

const hash = (s: string) => createHash("sha256").update(s).digest();
/** False too for a stored hash of the wrong length (a damaged file): timingSafeEqual would throw. */
const matches = (tokenHash: Buffer | undefined, token: string) => {
  const given = hash(token);
  return tokenHash !== undefined && tokenHash.length === given.length && timingSafeEqual(tokenHash, given);
};
const toHex = (m: Map<string, Buffer>): [string, string][] => [...m].map(([id, h]) => [id, h.toString("hex")]);
const fromHex = (list: [string, string][] | undefined) =>
  new Map((list ?? []).map(([id, h]) => [id, Buffer.from(h, "hex")] as const));

export class TeamStore {
  private teams = new Map<string, Team>();
  /** Phones waiting for a team's next message (EMERs within a second, not at the next 15-second check). */
  private waiters = new Map<string, Set<(version: number) => void>>();
  private waiting = 0;
  /** Teams that have ended (their hashed IDs only), and when: the code can't start them again. */
  private ended = new Map<string, number>();
  /** Teams that have moved to a new code, by their old ID, until they end. */
  private moved = new Map<string, Moved>();
  private sweptAt = 0;
  /**
   * Sends push alerts (server.ts sets it, with push.ts): the phones to alert,
   * and when the message runs out. Never told whose they are.
   */
  onAlert: ((tokens: string[], expiresAt: number) => void) | undefined;
  /** Who may use permanent teams (app.ts sets it). */
  standing: StandingTeams | undefined;

  /** A save is due (waiting SAVE_DELAY_MS so a burst of shares is one write). */
  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * `file`: where teams are saved, so a deploy or restart brings every team
   * back as it was (Josh, 5 Dec 2026: testers lost their team mid-shift on
   * each deploy). Without one, teams live in memory only (tests).
   */
  constructor(
    private readonly now = () => Date.now(),
    private readonly file?: string,
  ) {
    if (file) this.restore(file);
  }

  /**
   * Saves every live team now: the same sealed blobs, hashed tokens and
   * times the server holds in memory, nothing more. Written to a new file
   * and swapped in, so a crash mid-write never leaves half a file. Ended
   * teams aren't in it: when a team ends, its saved data goes with it.
   */
  saveNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (!this.file) return;
    const snapshot: SavedTeams = {
      v: 1,
      teams: [...this.teams].map(([id, t]) => ({
        id,
        expiresAt: t.expiresAt,
        version: t.version,
        members: [...t.members].map(([memberId, m]) => ({
          memberId,
          tokenHash: m.tokenHash.toString("hex"),
          blob: m.blob,
          updatedAt: m.updatedAt,
          ...(m.sendsToken ? { sendsToken: true } : {}),
        })),
        messages: t.messages,
        ...(t.lead ? { lead: { memberId: t.lead.memberId, tokenHash: t.lead.tokenHash.toString("hex") } } : {}),
        away: toHex(t.away),
        ...(t.before ? { before: t.before } : {}),
        ...(t.moves ? { moves: t.moves } : {}),
        ...(t.push.size ? { push: [...t.push] } : {}),
        ...(t.standing ? { standing: t.standing } : {}),
      })),
      ended: [...this.ended],
      moved: [...this.moved].map(([id, m]) => ({
        id,
        expiresAt: m.expiresAt,
        to: m.to,
        lead: { memberId: m.lead.memberId, tokenHash: m.lead.tokenHash.toString("hex") },
        members: toHex(m.members),
        sealedCode: m.sealedCode,
      })),
    };
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(snapshot), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (err) {
      // Teams carry on in memory; only a restart would lose them, as before.
      console.error(`Couldn't save teams: ${(err as Error).message}`);
    }
  }

  /** Something changed: saved within SAVE_DELAY_MS. */
  private changedSoSave() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.saveNow(), SAVE_DELAY_MS);
    this.saveTimer.unref?.();
  }

  /** Brings back the teams saved before a restart; any that ended meanwhile are deleted, and their codes stay dead. */
  private restore(file: string) {
    let saved: SavedTeams;
    try {
      if (!existsSync(file)) return;
      saved = JSON.parse(readFileSync(file, "utf8")) as SavedTeams;
      if (saved.v !== 1 || !Array.isArray(saved.teams)) throw new Error("unknown format");
    } catch (err) {
      console.error(`Couldn't restore teams, starting empty: ${(err as Error).message}`);
      return;
    }
    const now = this.now();
    for (const [id, at] of saved.ended ?? []) if (now - at <= ENDED_KEPT_MS) this.setEnded(id, at);
    for (const t of saved.teams) {
      if (t.expiresAt < now) {
        if (!t.standing) this.setEnded(t.id, now);
        continue;
      }
      this.teams.set(t.id, {
        ...(t.standing ? { standing: t.standing } : {}),
        expiresAt: t.expiresAt,
        version: t.version ?? 0,
        members: new Map(
          t.members.map((m) => [
            m.memberId,
            {
              tokenHash: Buffer.from(m.tokenHash, "hex"),
              blob: m.blob,
              updatedAt: m.updatedAt,
              ...(m.sendsToken ? { sendsToken: true } : {}),
            },
          ]),
        ),
        messages: t.messages.filter((m) => m.expiresAt > now),
        ...(t.lead ? { lead: { memberId: t.lead.memberId, tokenHash: Buffer.from(t.lead.tokenHash, "hex") } } : {}),
        away: fromHex(t.away),
        ...(t.before ? { before: t.before } : {}),
        ...(t.moves ? { moves: t.moves } : {}),
        push: new Map(t.push ?? []),
        alerted: new Map(),
      });
    }
    for (const m of saved.moved ?? []) {
      if (m.expiresAt < now) continue;
      this.moved.set(m.id, {
        expiresAt: m.expiresAt,
        to: m.to,
        lead: { memberId: m.lead.memberId, tokenHash: Buffer.from(m.lead.tokenHash, "hex") },
        members: fromHex(m.members),
        sealedCode: m.sealedCode,
      });
    }
    // Rewrite at once, so ended teams' data is gone from the file too.
    this.saveNow();
  }

  /**
   * Stores a member's sealed blob. A team is only made when its starter asks
   * (`create`): a code typed wrong, or made up, is refused, rather than
   * quietly starting a team nobody else is in. The first write for a member
   * sets its token; later writes must carry the same one, so nobody else in
   * the team can overwrite you.
   */
  /**
   * `endsAt`, with `create`: when the team was due to end. A phone remaking a
   * team the server forgot (a restart: teams are in memory only) sends the
   * end time it was told, so the team still ends 12 hours after it was first
   * started, the same on every phone (stress test, 4 Dec: 23:01 and 23:35).
   */
  put(
    teamId: string,
    memberId: string,
    token: string,
    blob: string,
    create = false,
    endsAt?: number,
    /** This app sends its token when it loads the team (checkReader). */
    sendsToken = false,
  ): { expiresAt: number } {
    this.sweep();
    if (this.standing?.owns(teamId)) return this.putStanding(teamId, memberId, token, blob);
    let team = this.teams.get(teamId);
    if (team && team.expiresAt < this.now()) {
      this.end(teamId);
      team = undefined;
    }
    if (!team) {
      if (!create || this.ended.has(teamId) || this.moved.has(teamId)) throw new NoSuchTeamError("No such team, or it has ended.");
      if (this.teams.size >= MAX_TEAMS) throw new TeamFullError("Too many teams right now.");
      const latest = this.now() + TEAM_HOURS * 3600_000;
      const expiresAt = endsAt && endsAt > this.now() ? Math.min(endsAt, latest) : latest;
      team = {
        expiresAt,
        members: new Map(),
        messages: [],
        version: 0,
        lead: { memberId, tokenHash: hash(token) },
        away: new Map(),
        push: new Map(),
        alerted: new Map(),
      };
      this.teams.set(teamId, team);
    }
    const existing = team.members.get(memberId);
    const known =
      existing?.tokenHash ??
      team.away.get(memberId) ??
      (team.lead?.memberId === memberId ? team.lead.tokenHash : undefined);
    if (known && !matches(known, token)) throw new TeamTokenError("Not your entry.");
    if (existing) {
      // Its own entry: replaced below.
    } else if (team.members.size >= MAX_MEMBERS) {
      throw new TeamFullError("This team is full.");
    }
    team.members.set(memberId, {
      tokenHash: hash(token),
      blob,
      updatedAt: this.now(),
      ...(sendsToken ? { sendsToken } : {}),
    });
    team.away.delete(memberId);
    this.changedSoSave();
    return { expiresAt: team.expiresAt };
  }

  /** A permanent team's member: there's nothing to start, and the time runs from the last share. */
  private putStanding(teamId: string, memberId: string, token: string, blob: string): { expiresAt: number } {
    const team = this.live(teamId);
    this.checkToken(team, memberId, token, teamId);
    team.members.set(memberId, { tokenHash: hash(token), blob, updatedAt: this.now(), sendsToken: true });
    team.expiresAt = this.now() + TEAM_HOURS * 3600_000;
    this.changedSoSave();
    return { expiresAt: team.expiresAt };
  }

  /**
   * The team, for a phone asking over the API. `reader`: the member and token
   * it sent, if any. A member of a team that has moved is told the new code
   * (sealed); anyone else, that there's no such team.
   */
  load(teamId: string, reader?: Reader): TeamView {
    this.sweep();
    const moved = this.movedFor(teamId, reader);
    if (moved) return { expiresAt: moved.expiresAt, members: [], messages: [], moved: moved.sealedCode };
    const team = this.live(teamId);
    this.checkReader(team, reader, teamId);
    const standing = team.standing ? this.standing?.rev(teamId) : undefined;
    return {
      ...this.get(teamId),
      ...(standing !== undefined ? { standing } : {}),
      ...(reader && team.lead ? { lead: team.lead.memberId } : {}),
      ...(reader && team.before ? { before: team.before } : {}),
    };
  }

  /**
   * Only a member loads the team, by their token. An app from before tokens
   * were sent has none to show: allowed while a phone running one is in the
   * team, so it carries on working until it's updated.
   */
  private checkReader(team: Team, reader: Reader | undefined, teamId: string) {
    if (reader) return this.checkToken(team, reader.memberId, reader.token, teamId);
    const now = this.now();
    if (!team.standing) for (const m of team.members.values()) if (!m.sendsToken && now - m.updatedAt <= MEMBER_STALE_MS) return;
    throw new TeamTokenError("Not in this team.");
  }

  /** The move this member may be told about, if the team has moved. */
  private movedFor(teamId: string, reader?: Reader): Moved | undefined {
    const moved = this.moved.get(teamId);
    if (!moved || !reader || moved.expiresAt < this.now()) return undefined;
    return matches(moved.members.get(reader.memberId), reader.token) ? moved : undefined;
  }

  /**
   * Moves the team to a new ID (a new code), with the members in `keep`; anyone
   * else is left behind. Only the phone that started the team can. Messages
   * from those kept come along (a live EMER stays live), as does the end time.
   * Positions don't: each phone shares again, sealed with the new code. Asked
   * twice (a retry after no answer), it's done once.
   */
  move(
    teamId: string,
    lead: Reader,
    to: string,
    keep: readonly string[],
    sealedCode: string,
    before: string,
  ): { expiresAt: number } {
    this.sweep();
    const done = this.moved.get(teamId);
    if (done && done.to === to && done.lead.memberId === lead.memberId && matches(done.lead.tokenHash, lead.token)) {
      return { expiresAt: done.expiresAt };
    }
    const team = this.live(teamId);
    if (team.lead?.memberId !== lead.memberId || !matches(team.lead.tokenHash, lead.token)) {
      throw new TeamTokenError("Only the phone that started the team can do this.");
    }
    if (this.teams.has(to) || this.ended.has(to) || this.moved.has(to)) throw new TeamExistsError("Choose another code.");
    const moves = (team.moves ?? 0) + 1;
    if (moves > MAX_MOVES) throw new TooManyMovesError("This team's code has changed too many times.");
    if (this.moved.size >= MAX_MOVED) throw new TeamFullError("Too many teams right now.");
    const now = this.now();
    const members = new Map([[lead.memberId, team.lead.tokenHash]]);
    for (const id of keep) {
      const tokenHash = team.members.get(id)?.tokenHash ?? team.away.get(id);
      if (tokenHash) members.set(id, tokenHash);
    }
    this.carryOver(teamId, team, to, team.lead, members, sealedCode, before, moves);
    return { expiresAt: team.expiresAt };
  }

  /** The second half of a move: what goes along, and the old ID finished with. */
  private carryOver(
    teamId: string,
    team: Team,
    to: string,
    lead: { memberId: string; tokenHash: Buffer },
    members: Map<string, Buffer>,
    sealedCode: string,
    before: string,
    moves: number,
  ) {
    const now = this.now();
    this.teams.set(to, {
      ...(team.standing ? { standing: team.standing } : {}),
      expiresAt: team.expiresAt,
      members: new Map(),
      messages: team.messages.filter((m) => m.expiresAt > now && members.has(m.from)),
      version: team.version + 1,
      ...(team.standing ? {} : { lead }),
      // Expected: each comes back with its next share.
      away: team.standing ? new Map() : new Map(members),
      before,
      moves,
      push: new Map([...team.push].filter(([id]) => members.has(id))),
      alerted: new Map(team.alerted),
    });
    this.moved.set(teamId, { expiresAt: team.expiresAt, to, lead, members, sealedCode });
    this.teams.delete(teamId);
    this.setEnded(teamId, now);
    this.changedSoSave();
    // Phones waiting on the old ID load it now, and are told where to go.
    this.wake(teamId, team.version + 1);
  }

  // ---- For permanent teams (standing.ts, LiveTeams) ----

  taken(teamId: string): boolean {
    return this.teams.has(teamId) || this.ended.has(teamId) || this.moved.has(teamId);
  }

  /** Its members have changed: phones signed on load it now. */
  touch(teamId: string) {
    const team = this.teams.get(teamId);
    if (team) this.changed(teamId, team);
  }

  /** A member has left: what they shared goes. */
  drop(teamId: string, memberId: string) {
    const team = this.teams.get(teamId);
    if (!team) return;
    team.members.delete(memberId);
    team.push.delete(memberId);
    this.changedSoSave();
  }

  /** The team has a new key: what its members shared goes along, as in move(). */
  relocate(from: string, to: string, admin: string, members: Map<string, Buffer>, sealedCode: string, before: string) {
    const team = this.teams.get(from);
    if (!team) {
      // Nobody signed on: phones get the new key from StandingStore.
      this.setEnded(from, this.now());
      return this.changedSoSave();
    }
    this.carryOver(from, team, to, { memberId: admin, tokenHash: members.get(admin)! }, members, sealedCode, before, 0);
  }

  /** Ended by an admin, or nobody left in it. */
  close(teamId: string) {
    this.end(teamId);
  }

  /** The team as held, whoever asks (load() checks who). */
  get(teamId: string): { expiresAt: number; members: MemberView[]; messages: MessageView[] } {
    this.sweep();
    const team = this.live(teamId);
    const now = this.now();
    team.messages = team.messages.filter((m) => m.expiresAt > now);
    return {
      expiresAt: team.expiresAt,
      members: [...team.members]
        .filter(([, m]) => now - m.updatedAt <= MEMBER_STALE_MS)
        .map(([memberId, m]) => ({ memberId, blob: m.blob, updatedAt: m.updatedAt })),
      messages: team.messages.map(view),
    };
  }

  /**
   * Posts a sealed message from a member (checked by their token). Kept for
   * `keepMs`, never more than MESSAGE_MAX_MS, and never past the team's end.
   */
  /**
   * Stores a sealed message. With a `requestId`, a second post of the same
   * request from the same member (a retry after a timeout, where the first
   * did arrive) returns the message already stored instead of adding another:
   * one EMER per hold, one note per send (stress test, 4 Dec).
   */
  postMessage(
    teamId: string,
    memberId: string,
    token: string,
    blob: string,
    keepMs = MESSAGE_MAX_MS,
    requestId?: string,
    /** The sender's phone asks for the team's other phones to be alerted (an EMER). */
    alert = false,
  ): MessageView {
    this.sweep();
    teamId = this.nowAt(teamId, { memberId, token });
    const team = this.live(teamId);
    this.checkKnown(team, memberId, token, teamId);
    const now = this.now();
    if (requestId) {
      const already = team.messages.find((m) => m.from === memberId && m.requestId === requestId && m.expiresAt > now);
      if (already) return view(already);
    }
    if (team.standing) team.expiresAt = now + TEAM_HOURS * 3600_000;
    const keep = Math.max(60_000, Math.min(MESSAGE_MAX_MS, Number.isFinite(keepMs) ? keepMs : MESSAGE_MAX_MS));
    const message: StoredMessage = {
      id: randomBytes(12).toString("hex"),
      from: memberId,
      blob,
      at: now,
      expiresAt: Math.min(now + keep, team.expiresAt),
      ...(requestId ? { requestId } : {}),
    };
    team.messages = fairTrim([...team.messages.filter((m) => m.expiresAt > now), message], MAX_MESSAGES);
    this.changed(teamId, team);
    if (alert) this.alert(team, memberId, message.expiresAt);
    return view(message);
  }

  /** Alerts every phone that asked, bar the sender's. A locked phone may have dropped off the list: it's still alerted. */
  private alert(team: Team, from: string, expiresAt: number) {
    const now = this.now();
    if (now - (team.alerted.get(from) ?? -Infinity) < ALERT_EVERY_MS) return;
    team.alerted.set(from, now);
    const mine = team.push.get(from)?.token;
    const tokens = new Set<string>();
    for (const { token } of team.push.values()) if (token && token !== mine) tokens.add(token);
    if (tokens.size) this.onAlert?.([...tokens], expiresAt);
  }

  /**
   * Turns push alerts on for a member's phone (Apple's token for it), or off
   * (null: signed off). `at` goes up with each request from the phone: one
   * older than the last is ignored, so an "on" that was held up on the way
   * can't undo signing off, nor an old "off" undo signing on.
   */
  setPush(teamId: string, memberId: string, token: string, push: string | null, at: number) {
    this.sweep();
    teamId = this.nowAt(teamId, { memberId, token });
    const team = this.live(teamId);
    this.checkKnown(team, memberId, token, teamId);
    // No later than now, so a phone whose clock was ahead isn't ignored once it's put right.
    at = Math.min(at, this.now());
    if (at < (team.push.get(memberId)?.at ?? 0)) return;
    // A phone that left and joined again has a new member ID: alerted once, not twice.
    if (push) for (const [id, p] of team.push) if (p.token === push && id !== memberId) team.push.delete(id);
    team.push.set(memberId, { ...(push ? { token: push } : {}), at });
    this.changedSoSave();
  }

  /** Apple says these are no longer in use (BlueRoute was removed, say). */
  forgetPush(tokens: readonly string[]) {
    if (!tokens.length) return;
    for (const team of this.teams.values())
      for (const p of team.push.values()) if (p.token && tokens.includes(p.token)) delete p.token;
    this.changedSoSave();
  }

  /** Withdraws a message: only its sender can. */
  deleteMessage(teamId: string, messageId: string, memberId: string, token: string) {
    teamId = this.nowAt(teamId, { memberId, token });
    const team = this.live(teamId);
    this.checkKnown(team, memberId, token, teamId);
    const m = team.messages.find((x) => x.id === messageId);
    if (!m) return;
    if (m.from !== memberId) throw new TeamTokenError("Not your message.");
    team.messages = team.messages.filter((x) => x.id !== messageId);
    this.changed(teamId, team);
  }

  /**
   * Answers when a message is posted or withdrawn in the team after
   * `since` (the version a phone last saw), or after `maxMs`, with the
   * team's version now. At once if it has already moved on, or if `since`
   * is ahead of it (the server restarted). `cancelled` ends the wait early
   * (the phone went away). Throws NoSuchTeamError for a team that's gone.
   */
  waitForChange(
    teamId: string,
    since: number,
    maxMs = WAIT_MAX_MS,
    cancelled?: (stop: () => void) => void,
    /** Over the API: who's asking, checked as load() does. Left out (tests): not checked. */
    asked?: { reader: Reader | undefined },
  ): Promise<number> {
    this.sweep();
    const team = this.live(teamId);
    if (asked) this.checkReader(team, asked.reader, teamId);
    if (team.version !== since) return Promise.resolve(team.version);
    let set = this.waiters.get(teamId);
    if ((set?.size ?? 0) >= MAX_WAITERS_PER_TEAM || this.waiting >= MAX_WAITERS) return Promise.resolve(team.version);
    if (!set) {
      set = new Set();
      this.waiters.set(teamId, set);
    }
    const waiters = set;
    return new Promise<number>((answer) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (version: number) => {
        if (!waiters.delete(done)) return;
        this.waiting--;
        if (!waiters.size && this.waiters.get(teamId) === waiters) this.waiters.delete(teamId);
        clearTimeout(timer);
        answer(version);
      };
      waiters.add(done);
      this.waiting++;
      timer = setTimeout(() => done(this.teams.get(teamId)?.version ?? since), Math.max(0, Math.min(maxMs, WAIT_MAX_MS)));
      cancelled?.(() => done(since));
    });
  }

  /** Phones waiting now, for tests and limits. */
  waitingCount(): number {
    return this.waiting;
  }

  private changed(teamId: string, team: Team) {
    team.version++;
    this.changedSoSave();
    this.wake(teamId, team.version);
  }

  /** Answers the phones waiting on a team. */
  private wake(teamId: string, version: number) {
    const set = this.waiters.get(teamId);
    if (set) for (const w of [...set]) w(version);
  }

  private live(teamId: string): Team {
    let team = this.teams.get(teamId);
    if (this.standing?.owns(teamId)) {
      // Nobody has been in touch for 12 hours: nothing is left of what was shared.
      if (team && team.expiresAt < this.now()) team = undefined;
      if (!team) {
        team = {
          standing: true,
          expiresAt: this.now() + TEAM_HOURS * 3600_000,
          members: new Map(),
          messages: [],
          version: 0,
          away: new Map(),
          push: new Map(),
          alerted: new Map(),
        };
        this.teams.set(teamId, team);
      }
      return team;
    }
    // No longer a permanent team's (someone was removed, or it ended), whatever is left here.
    if (team?.standing) throw new NoSuchTeamError("No such team, or it has ended.");
    if (!team || team.expiresAt < this.now()) throw new NoSuchTeamError("No such team, or it has ended.");
    return team;
  }

  /**
   * Where the team is now, for a member who moved with it: something sent just
   * as the code changed (an EMER, say) still reaches the team.
   */
  private nowAt(teamId: string, reader: Reader): string {
    for (let moved; (moved = this.movedFor(teamId, reader)); ) teamId = moved.to;
    return teamId;
  }

  /** As checkToken, and a member that's away is let in: its phone may be on its way back. */
  private checkKnown(team: Team, memberId: string, token: string, teamId: string) {
    if (!matches(team.away.get(memberId), token)) this.checkToken(team, memberId, token, teamId);
  }

  /** Only someone in the team, holding their member token. */
  private checkToken(team: Team, memberId: string, token: string, teamId: string) {
    if (team.standing) {
      if (!this.standing?.allows(teamId, memberId, token)) throw new TeamTokenError("Not in this team.");
    } else if (!matches(team.members.get(memberId)?.tokenHash, token)) throw new TeamTokenError("Not in this team.");
  }

  /** Leaves the team: the member's entry is deleted. */
  remove(teamId: string, memberId: string, token: string): void {
    const moved = this.moved.get(teamId);
    if (moved && matches(moved.members.get(memberId), token)) {
      moved.members.delete(memberId);
      this.changedSoSave();
      return this.remove(moved.to, memberId, token);
    }
    const team = this.teams.get(teamId);
    const tokenHash = team?.members.get(memberId)?.tokenHash ?? team?.away.get(memberId);
    if (!team || !tokenHash) return;
    if (!matches(tokenHash, token)) throw new TeamTokenError("Not your entry.");
    team.members.delete(memberId);
    team.away.delete(memberId);
    team.push.delete(memberId);
    this.changedSoSave();
  }

  /** A team's time is up: everything in it is deleted, and its code can't start it again. */
  private end(teamId: string) {
    this.teams.delete(teamId);
    this.changedSoSave();
    this.wake(teamId, -1);
    this.setEnded(teamId, this.now());
  }

  private setEnded(teamId: string, at: number) {
    this.ended.set(teamId, at);
    for (const oldest of this.ended.keys()) {
      if (this.ended.size <= MAX_ENDED) break;
      this.ended.delete(oldest);
    }
  }

  /** Deletes ended teams now. Called every minute by the server, and before each request. */
  sweepNow() {
    this.sweptAt = 0;
    this.sweep();
  }

  private sweep() {
    const now = this.now();
    if (now - this.sweptAt < 60_000) return;
    this.sweptAt = now;
    for (const [id, at] of this.ended) if (now - at > ENDED_KEPT_MS) this.ended.delete(id);
    for (const [id, m] of this.moved) if (m.expiresAt < now) this.moved.delete(id);
    for (const [id, team] of this.teams) {
      if (team.expiresAt < now) {
        // A permanent team is there again when someone signs on.
        if (team.standing) this.teams.delete(id);
        else this.end(id);
        continue;
      }
      if (team.standing) for (const [mid, p] of team.push) if (now - p.at > TEAM_HOURS * 3600_000) team.push.delete(mid);
      for (const [mid, m] of team.members) {
        if (now - m.updatedAt <= MEMBER_STALE_MS) continue;
        team.members.delete(mid);
        if (team.standing) continue;
        team.away.delete(mid);
        team.away.set(mid, m.tokenHash);
        for (const oldest of team.away.keys()) {
          if (team.away.size <= MAX_AWAY) break;
          team.away.delete(oldest);
          team.push.delete(oldest);
        }
      }
      team.messages = team.messages.filter((m) => m.expiresAt > now);
    }
    // What was dropped goes from the saved file too.
    this.changedSoSave();
  }
}

/** For tests: a random ID in the format the app sends. */
export const randomId = () => randomBytes(16).toString("hex");
