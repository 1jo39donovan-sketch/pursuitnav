// This phone's permanent team: loading it, and what a member and an admin can
// do (the rules are in standing.ts). TeamProvider runs what's shared in it.
import { getRandomBytes } from "expo-crypto";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import {
  answerInvite,
  approveAsk,
  createStanding,
  declineAsk,
  endStanding,
  leaveStanding,
  loadStanding,
  NotAMemberError,
  postInvite,
  putAdmin,
  putMyInfo,
  removeMember,
  StandingChangedError,
  StandingEndedError,
  type StandingAnswer,
} from "../api/standing";
import { TeamError } from "../api/teams";
import { forgetTeamDoors, teamDoorsLoaded } from "../doors/addedDoors";
import { getSecret, setSecret } from "../storage/secrets";
import { newPhoneKeys } from "./box";
import {
  approval,
  inviteIn,
  inviteKeys,
  inviteMessage,
  myInfo,
  newAsk,
  newInvite,
  newStanding,
  parseSaved,
  readStanding,
  removal,
  sealInvite,
  type SavedStanding,
  type StandingAsk,
  type StandingMember,
  type StandingTeam,
} from "./standing";
import { noteFeature } from "../usage/usage";

const random = (n: number) => getRandomBytes(n);
/** Waiting to be let in: asked this often with the app open. */
const WAITING_CHECK_MS = 15_000;

/** The permanent team as the screens see it. */
export interface StandingState {
  name: string;
  /** Waiting for an admin to let this phone in. */
  waiting: boolean;
  /** This phone's team now; false while it's in a 12-hour team instead. */
  active: boolean;
  admin: boolean;
  /** Everyone in it, signed on or not. Empty until it has loaded. */
  members: StandingMember[];
  asks: StandingAsk[];
  /** Why it couldn't be loaded, if it couldn't. */
  problem: string | null;
}

export interface StandingActions {
  createStanding: (name: string, mine: string) => Promise<void>;
  /** The message to send someone, with an invite in it. */
  invite: () => Promise<string>;
  approve: (memberId: string) => Promise<void>;
  turnAway: (memberId: string) => Promise<void>;
  makeAdmin: (memberId: string, admin: boolean) => Promise<void>;
  removeFromStanding: (memberId: string) => Promise<void>;
  /** Leaves, or stops waiting to be let in. */
  leaveStanding: () => Promise<void>;
  endStanding: () => Promise<void>;
}

interface Deps {
  /** The code of the team this phone is in now, if any. */
  code: string | null;
  /** This person's own name (or their callsign, until they've given one). */
  name: string;
  /** Earlier codes of the team, so messages from before a removal still open. */
  earlier: () => readonly string[];
  /** Into the team (let in, or back from a 12-hour one). */
  enter: (saved: SavedStanding & { code: string }) => void;
  /** It has a new code. */
  follow: (next: string, from: string) => void;
  /** This phone is no longer in it. */
  gone: (code: string | null) => void;
  notify: (text: string) => void;
}

const keep = (s: SavedStanding | null) => setSecret("standingTeam", s ? JSON.stringify(s) : "");

export function useStanding(deps: Deps) {
  const [saved, setSavedState] = useState<SavedStanding | null>(() => parseSaved(getSecret("standingTeam")));
  const [team, setTeam] = useState<StandingTeam | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Read by what happens later (an answer, a timer), always as it is then.
  const now = useRef({ saved, rev: 0, deps });
  useEffect(() => {
    now.current.deps = deps;
  });
  /** People waiting whom this admin has been told of. */
  const told = useRef(new Set<string>());
  const setSaved = useCallback((s: SavedStanding | null) => {
    now.current.saved = s;
    keep(s);
    setSavedState(s);
  }, []);

  const forget = useCallback(
    (text: string | null) => {
      const s = now.current.saved;
      if (!s) return;
      forgetTeamDoors();
      setSaved(null);
      setTeam(null);
      setProblem(null);
      now.current.rev = 0;
      now.current.deps.gone(s.code);
      if (text) now.current.deps.notify(text);
    },
    [setSaved],
  );

  const reload = useRef<() => Promise<unknown>>(async () => null);
  /** What the server says, taken in. The answer, once this phone is in the team. */
  const take = useCallback(
    (s: SavedStanding, answer: StandingAnswer) => {
      setProblem(null);
      if (answer.waiting) return null;
      const read = readStanding(s, answer);
      if (!read) {
        setProblem("Couldn't open this team on this phone. Leave it, and ask for a new invite.");
        return null;
      }
      now.current.rev = read.rev;
      setTeam(read);
      void teamDoorsLoaded(s, read.code, answer.doors, () => reload.current());
      // Said once each, wherever the admin is in the app.
      for (const a of read.asks) {
        if (told.current.has(a.memberId)) continue;
        told.current.add(a.memberId);
        now.current.deps.notify(`${a.callsign ?? "Someone"} wants to join ${read.name}: see Session, Team`);
      }
      const { deps: d } = now.current;
      if (read.code !== s.code || read.name !== s.name) {
        setSaved({ ...s, code: read.code, name: read.name });
        if (s.code && d.code === s.code && read.code !== s.code) d.follow(read.code, s.code);
        else if (!s.code) d.notify(`You're in ${read.name}`);
      }
      // Changed on this phone: the team's list shows the latest.
      const cs = d.name.trim().slice(0, 20);
      const mine = read.members.find((m) => m.me);
      if (cs && mine && mine.callsign !== cs) void putMyInfo(s.id, s, myInfo(s, read.code, cs, random)).catch(() => {});
      return { answer, read };
    },
    [setSaved],
  );

  const load = useCallback(async () => {
    const s = now.current.saved;
    if (!s) return null;
    // Left, or joined another, while this was on its way.
    const stale = () => now.current.saved?.id !== s.id || now.current.saved.memberId !== s.memberId;
    try {
      const answer = await loadStanding(s.id, s);
      return stale() ? null : take(now.current.saved!, answer);
    } catch (err) {
      if (stale()) return null;
      if (err instanceof StandingEndedError) forget(`${s.name || "Your team"} has been ended by an admin.`);
      else if (err instanceof NotAMemberError)
        forget(s.code ? `You're no longer in ${s.name || "your team"}.` : "You weren't let in. Ask for a new invite.");
      else setProblem((err as Error).message);
      return null;
    }
  }, [take, forget]);

  useEffect(() => {
    reload.current = load;
  }, [load]);

  // Loaded when the app opens, and again each time it's opened from another one.
  const id = saved?.id;
  const waiting = saved !== null && saved.code === null;
  useEffect(() => {
    if (!id) return;
    void load();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void load();
    });
    const t = waiting ? setInterval(() => void load(), WAITING_CHECK_MS) : undefined;
    return () => {
      sub.remove();
      clearInterval(t);
    };
  }, [id, waiting, load]);
  // A new name, once it's been typed.
  const { name } = deps;
  useEffect(() => {
    if (!id || !name.trim()) return;
    const t = setTimeout(() => void load(), 5_000);
    return () => clearTimeout(t);
  }, [id, name, load]);

  // In no other team: in this one.
  const { code } = deps;
  useEffect(() => {
    if (!code && saved?.code) now.current.deps.enter({ ...saved, code: saved.code });
  }, [code, saved]);

  /** Checked at each of TeamProvider's refreshes: loaded again if the members have changed. */
  const seenRev = useCallback((rev: number) => {
    if (rev !== now.current.rev) void load();
  }, [load]);

  const actions = useMemo<StandingActions>(() => {
    const mine = (): SavedStanding & { code: string } => {
      const s = now.current.saved;
      if (!s?.code) throw new TeamError("You're not in a permanent team.");
      return { ...s, code: s.code };
    };
    const named = (name: string) => {
      const cs = name.trim();
      if (!cs) throw new TeamError("Put your name or badge number in first.");
      return cs.slice(0, 20);
    };
    const free = () => {
      if (now.current.saved) throw new TeamError("You can be in one permanent team at a time: leave yours first.");
    };
    /** As the team is now, or why not. */
    const fresh = async () => {
      const s = mine();
      const answer = await loadStanding(s.id, s);
      const got = take(now.current.saved ?? s, answer);
      if (!got) throw new TeamError("Couldn't load the team. Try again.");
      return { s: mine(), ...got };
    };
    /** Again after no answer (safe: the server does each once), or if the team had just changed. */
    const twice = async (run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (err) {
        if (!(err instanceof StandingChangedError) && !(err instanceof TeamError && err.unsure)) throw err;
        await run();
      }
    };
    return {
      createStanding: async (name, myName) => {
        free();
        if (!name.trim()) throw new TeamError("Give the team a name.");
        const { saved: s, first } = newStanding(name, named(myName), newPhoneKeys(random), random);
        await twice(() => createStanding(s.id, s, first));
        noteFeature("permanentStart");
        setSaved(s);
      },
      invite: async () => {
        const { s } = await fresh();
        const invite = newInvite(random);
        await postInvite(s.id, s, inviteKeys(inviteIn(invite)!).inviteId, sealInvite(s.code, invite, random));
        return inviteMessage(invite, s.name);
      },
      approve: async (memberId) => {
        await twice(async () => {
          const { s, answer } = await fresh();
          // Let in already (no answer the first time), or by another admin.
          if (answer.members.some((m) => m.memberId === memberId)) return;
          const body = approval(s.code, answer, memberId, random);
          if (!body) throw new TeamError("They're no longer waiting, or can't be checked. Send a new invite.");
          await approveAsk(s.id, s, memberId, body);
        });
        await load();
      },
      turnAway: async (memberId) => {
        const s = mine();
        await twice(() => declineAsk(s.id, s, memberId));
        await load();
      },
      makeAdmin: async (memberId, admin) => {
        const s = mine();
        await twice(() => putAdmin(s.id, s, memberId, admin));
        await load();
      },
      removeFromStanding: async (memberId) => {
        await twice(async () => {
          const { s, answer } = await fresh();
          if (!answer.members.some((m) => m.memberId === memberId)) return;
          const { unreadable, body } = removal(s.code, now.current.deps.earlier(), answer, memberId, s.name, random);
          if (unreadable) throw new TeamError("Remove anyone shown as Unknown first.");
          await removeMember(s.id, s, memberId, body);
        });
        // Brings this phone its own copy of the new key.
        await load();
      },
      leaveStanding: async () => {
        const s = now.current.saved;
        if (!s) return;
        await twice(() => leaveStanding(s.id, s));
        forget(null);
      },
      endStanding: async () => {
        const s = mine();
        await twice(() => endStanding(s.id, s));
        forget(null);
      },
    };
  }, [load, take, forget, setSaved]);

  /** Answers an invite in what was typed or pasted; false if there's none in it. */
  const joinInvite = useCallback(
    async (typed: string, myName: string): Promise<boolean> => {
      const secret = inviteIn(typed);
      if (!secret) return false;
      if (now.current.saved) throw new TeamError("You can be in one permanent team at a time: leave yours first.");
      const cs = myName.trim().slice(0, 20);
      if (!cs) throw new TeamError("Put your name or badge number in first.");
      const { me, inviteId, blob } = newAsk(secret, cs, newPhoneKeys(random), random);
      const post = () => answerInvite(me, inviteId, blob);
      const { id: joined } = await post().catch((err: unknown) => {
        if (err instanceof TeamError && err.unsure) return post();
        throw err;
      });
      noteFeature("permanentJoin");
      setSaved({ ...me, id: joined, code: null, name: "" });
      return true;
    },
    [setSaved],
  );

  const active = !!saved?.code && saved.code === code;
  const state = useMemo<StandingState | null>(
    () =>
      saved && {
        name: team?.name ?? saved.name,
        waiting: saved.code === null,
        active,
        admin: team?.admin ?? false,
        members: team?.members ?? [],
        asks: team?.asks ?? [],
        problem,
      },
    [saved, team, active, problem],
  );
  return { state, active, load, seenRev, joinInvite, actions };
}
