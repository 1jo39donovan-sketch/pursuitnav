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
}

/** A message as kept: with the sender's request ID, so a retried send isn't stored twice. Never sent out. */
interface StoredMessage extends MessageView {
  requestId?: string;
}

interface Team {
  expiresAt: number;
  members: Map<string, Member>;
  messages: StoredMessage[];
  /** Goes up by one for each message posted or withdrawn: phones waiting on it are told at once. */
  version: number;
}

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
    members: { memberId: string; tokenHash: string; blob: string; updatedAt: number }[];
    messages: StoredMessage[];
  }[];
  ended: [string, number][];
}

export class TeamFullError extends Error {}
export class TeamTokenError extends Error {}
export class NoSuchTeamError extends Error {}

const hash = (s: string) => createHash("sha256").update(s).digest();

export class TeamStore {
  private teams = new Map<string, Team>();
  /** Phones waiting for a team's next message (EMERs within a second, not at the next 15-second check). */
  private waiters = new Map<string, Set<(version: number) => void>>();
  private waiting = 0;
  /** Teams that have ended (their hashed IDs only), and when: the code can't start them again. */
  private ended = new Map<string, number>();
  private sweptAt = 0;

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
        })),
        messages: t.messages,
      })),
      ended: [...this.ended],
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
    for (const [id, at] of saved.ended ?? []) if (now - at <= ENDED_KEPT_MS) this.ended.set(id, at);
    for (const t of saved.teams) {
      if (t.expiresAt < now) {
        this.ended.set(t.id, now);
        continue;
      }
      this.teams.set(t.id, {
        expiresAt: t.expiresAt,
        version: t.version ?? 0,
        members: new Map(
          t.members.map((m) => [m.memberId, { tokenHash: Buffer.from(m.tokenHash, "hex"), blob: m.blob, updatedAt: m.updatedAt }]),
        ),
        messages: t.messages.filter((m) => m.expiresAt > now),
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
  ): { expiresAt: number } {
    this.sweep();
    let team = this.teams.get(teamId);
    if (team && team.expiresAt < this.now()) {
      this.end(teamId);
      team = undefined;
    }
    if (!team) {
      if (!create || this.ended.has(teamId)) throw new NoSuchTeamError("No such team, or it has ended.");
      if (this.teams.size >= MAX_TEAMS) throw new TeamFullError("Too many teams right now.");
      const latest = this.now() + TEAM_HOURS * 3600_000;
      const expiresAt = endsAt && endsAt > this.now() ? Math.min(endsAt, latest) : latest;
      team = { expiresAt, members: new Map(), messages: [], version: 0 };
      this.teams.set(teamId, team);
    }
    const existing = team.members.get(memberId);
    const tokenHash = hash(token);
    if (existing) {
      if (!timingSafeEqual(existing.tokenHash, tokenHash)) throw new TeamTokenError("Not your entry.");
    } else if (team.members.size >= MAX_MEMBERS) {
      throw new TeamFullError("This team is full.");
    }
    team.members.set(memberId, { tokenHash, blob, updatedAt: this.now() });
    this.changedSoSave();
    return { expiresAt: team.expiresAt };
  }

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
  ): MessageView {
    this.sweep();
    const team = this.live(teamId);
    this.checkToken(team, memberId, token);
    const now = this.now();
    if (requestId) {
      const already = team.messages.find((m) => m.from === memberId && m.requestId === requestId && m.expiresAt > now);
      if (already) return view(already);
    }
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
    return view(message);
  }

  /** Withdraws a message: only its sender can. */
  deleteMessage(teamId: string, messageId: string, memberId: string, token: string) {
    const team = this.live(teamId);
    this.checkToken(team, memberId, token);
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
  waitForChange(teamId: string, since: number, maxMs = WAIT_MAX_MS, cancelled?: (stop: () => void) => void): Promise<number> {
    this.sweep();
    const team = this.live(teamId);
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
    const set = this.waiters.get(teamId);
    if (set) for (const w of [...set]) w(team.version);
  }

  private live(teamId: string): Team {
    const team = this.teams.get(teamId);
    if (!team || team.expiresAt < this.now()) throw new NoSuchTeamError("No such team, or it has ended.");
    return team;
  }

  /** Only someone in the team (holding their member token) may post or withdraw. */
  private checkToken(team: Team, memberId: string, token: string) {
    const m = team.members.get(memberId);
    if (!m || !timingSafeEqual(m.tokenHash, hash(token))) throw new TeamTokenError("Not in this team.");
  }

  /** Leaves the team: the member's entry is deleted. */
  remove(teamId: string, memberId: string, token: string) {
    const m = this.teams.get(teamId)?.members.get(memberId);
    if (!m) return;
    if (!timingSafeEqual(m.tokenHash, hash(token))) throw new TeamTokenError("Not your entry.");
    this.teams.get(teamId)!.members.delete(memberId);
    this.changedSoSave();
  }

  /** A team's time is up: everything in it is deleted, and its code can't start it again. */
  private end(teamId: string) {
    this.teams.delete(teamId);
    this.changedSoSave();
    const set = this.waiters.get(teamId);
    if (set) for (const w of [...set]) w(-1);
    this.ended.set(teamId, this.now());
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
    for (const [id, team] of this.teams) {
      if (team.expiresAt < now) {
        this.end(id);
        continue;
      }
      for (const [mid, m] of team.members) if (now - m.updatedAt > MEMBER_STALE_MS) team.members.delete(mid);
      team.messages = team.messages.filter((m) => m.expiresAt > now);
    }
    // What was dropped goes from the saved file too.
    this.changedSoSave();
  }
}

/** For tests: a random ID in the format the app sends. */
export const randomId = () => randomBytes(16).toString("hex");
