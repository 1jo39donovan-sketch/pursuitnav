// Team sessions: everyone on the job shares where they are, and the way they
// drove there, with the rest of the team, while BlueRoute is open.
//
// Shares are sealed on this phone with the team code's key (team/crypto.ts),
// so the server can't read them. The team code and token are kept in the
// phone's secure storage, and the member ID in settings, so a team survives the
// app being closed; the track is only ever in memory.
import { getRandomBytes } from "expo-crypto";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";

import {
  deleteMember,
  deleteMessage,
  getMembers,
  moveTeam,
  NoTeamError,
  NotInTeamError,
  postMessage,
  putMember,
  TeamError,
  waitForTeam,
} from "../api/teams";
import {
  newCodeFor,
  openEarlierCodes,
  openMessage,
  openNewCode,
  phonesIn,
  whoComes,
  type TeamPhone,
} from "./codeChange";
import { keepLinked } from "./instantLink";
import { reportSend, type EmerSend } from "./emerSend";
import { useDutyService } from "../location/drivingService";
import { everyWithFixes, onTick, pauseWithFixes, stayAwake } from "../location/fixClock";
import { deliverOnce, EMER_UNCONFIRMED, failedText, newRequestId, PENDING_MS, sendThenAddress, settlePending, UnconfirmedError, type PendingAction } from "./sendOnce";
import { emerBand } from "../usage/events";
import { noteEvent, noteFeature } from "../usage/usage";
import { asVehicles, byLabel, readName, signature } from "./names";
import { ageText, everyPerson, onePerPerson } from "./people";
import { oneAtATime } from "./oneAtATime";
import { firstAnswer, linkWaits, onOpened } from "./opening";
import { brokenInvite, SIGN_OFF_AFTER_MS, signOffDue, type SavedStanding } from "./standing";
import { noticesFor, readChoices, readsMessagesAloud, saveChoice, type NoticeChoice, type NoticeChoices } from "./teamNotices";
import { showNotice, usePushAlerts } from "./usePushAlerts";
import { useStanding, type StandingActions, type StandingState } from "./useStanding";
import { onDuty as onDutyNow, signedOffValue, startsSignedOff } from "./duty";
import { SETUP_DONE_KEY } from "../setup/steps";
import { noTeamAnswer, REJOIN_TRIES } from "./rejoin";
import { useLocation } from "../location/LocationProvider";
import { useNavigation } from "../navigation/NavigationProvider";
import { announceEmer, say } from "../navigation/speaker";
import { BEEPS, playEmerBeeps, readyEmerSound } from "../navigation/alertSound";
import { emerClips } from "../navigation/clips";
import { recordedVoice } from "../navigation/clipPlayer";
import { CAUTION_NEAR_CLIPS } from "../navigation/teamClips";
import { BOROUGHS } from "../search/boroughs";
import { useSearch } from "../search/SearchProvider";
import { useSession } from "../session/SessionProvider";
import { getSecret, setSecret, storageFailed } from "../storage/secrets";
import { store } from "../storage/store";
import { codeIn, formatCode, newTeamCode, normaliseCode, open, randomHex, seal, teamKeys } from "./crypto";
import {
  ACK_KIND,
  ackState,
  cautionsNear,
  MAX_TEXT,
  MESSAGE_KEEP_MS,
  spokenArrival,
  spokenArrivalClips,
  toAck,
  toMessage,
  type Ack,
  type CautionTag,
  type MessageBody,
  type MessageKind,
  type MessagePlace,
  type SealedMessage,
  type TeamMessage,
} from "./messages";
import { withoutBlocked } from "./moderation";
import { placeNow } from "./placeNow";
import { atPoliceStation, shareDecision, type SharePolicy } from "./sharePolicy";
import {
  autoEndedText,
  coverageSummary,
  liveEmers,
  liveSearches,
  locatedForMe,
  locatesToAnswer,
  myLocates,
  searchCoverage,
  addressKeepMs,
  SIGNAL_KEEP_MS,
  signalFeatures,
  spokenEmer,
  toSignal,
  type EmerState,
  type LocateStatus,
  type SearchState,
  type Signal,
  type SignalBody,
  type SignalKind,
  type WaitingEmer,
  type Freshness,
  withAddresses,
  withPositions,
  latePositions,
  parseWaiting,
} from "./signals";
import { addFix, decodeTrack, encodeTimes, encodeTrack, withTimes, type TrackPoint } from "./track";
import { fetchWhere } from "../api/where";
import { addressOf } from "../location/whereDetails";
import { distanceM } from "../geo";
import { boroughAt } from "../area/area";

export interface TeamMember {
  memberId: string;
  callsign: string;
  /** Their own name, in a permanent team. */
  name?: string;
  lat: number;
  lng: number;
  heading: number | null;
  /** When their phone took this position, ms since 1970. */
  at: number;
  /** How far off their position may be, in metres; null if their app doesn't say. */
  accuracy: number | null;
  /** Where they've driven lately, oldest first, ending where they are. */
  track: { lat: number; lng: number }[];
  /** The same with when each point was driven (newer apps), for area searches; null if not sent. */
  timedTrack: { lat: number; lng: number; at: number }[] | null;
  me: boolean;
}

export interface TeamContact {
  memberId: string;
  callsign: string;
  /** Their own name, in a permanent team. */
  name?: string;
  me: boolean;
  /** When the server last heard from them, ms since 1970. */
  updatedAt?: number;
  /** Signed off: nothing shared, Locate not answered (B12). */
  signedOff?: boolean;
}

/** Who a message goes to: one person, or everyone on a callsign. */
export interface SendTo {
  memberIds: string[];
  label: string;
}

// "notfound": no team has this code (yet), so nothing is shared. Joining
// never makes a team: only "Start a team" does.
export type TeamStatus = "off" | "connecting" | "live" | "offline" | "notfound" | "ended";

interface TeamValue extends StandingActions {
  /** The permanent team this phone is in, or waiting to be let into. */
  standing: StandingState | null;
  /** Members of the permanent team signed on now, by ID. */
  online: ReadonlySet<string>;
  /** What this phone's messages and EMERs go out under: its callsign, or on none in a permanent team, the person's own name. */
  signAs: string;
  /** The team code, formatted for sharing; null when not in a team. */
  code: string | null;
  status: TeamStatus;
  /** Everyone in the team, you included, most recently seen first. */
  members: TeamMember[];
  /** When the team ends, ms since 1970 (12 hours after it started). */
  expiresAt: number | null;
  /** Colleagues seen in the last half hour, for a map's team prop. */
  mapPoints: GeoJSON.FeatureCollection;
  /** Whether this phone is sharing its position now, and why (or why not), for the crew to see. */
  sharing: { share: boolean; why: string };
  /** When to share (Session). */
  policy: SharePolicy;
  setPolicy: (p: SharePolicy) => void;
  /** Shares only while navigating, and less often. */
  batterySaver: boolean;
  setBatterySaver: (on: boolean) => void;
  /** Shares even at a police station (off by default). */
  shareAtPolice: boolean;
  setShareAtPolice: (on: boolean) => void;
  /** Signed off (Session): nothing shared, off colleagues' maps, the drive forgotten. Kept for next time. */
  signedOff: boolean;
  /** Signed on in a running team: on the phone apps, alerts, Locate and sharing carry on with the screen locked. */
  onDuty: boolean;
  setSignedOff: (off: boolean) => void;
  /** Everyone in the team, sharing their position or not (a desk member), to address messages to. */
  contacts: TeamContact[];
  /** Team messages this phone can see (sent to everyone, to it, or by it), newest first. */
  messages: TeamMessage[];
  /** Messages from colleagues not yet put away, newest first. */
  unread: TeamMessage[];
  /** Sends a message; throws (with a message for the crew) if it isn't sent. */
  send: (m: { kind: MessageKind; to: SendTo | null; text: string; place?: MessagePlace; tag?: CautionTag }) => Promise<void>;
  /** "Received"s for Go here and Caution messages, from anyone in the team. */
  receipts: Ack[];
  /** Tells the sender this crew has received a Go here or Caution; throws if it isn't sent. */
  confirmReceived: (m: TeamMessage) => Promise<void>;
  /** Whether this phone has already sent "Received" for a message. */
  receivedByMe: (m: TeamMessage) => boolean;
  /** Withdraws a message this phone sent. */
  withdraw: (id: string) => Promise<void>;
  /** Puts a message away (it stays in the list on Session until it runs out). */
  dismiss: (id: string) => void;
  /** Hides a sender's messages on this phone until it leaves or changes team. EMERs still come through. */
  block: (memberId: string) => void;
  /** The last team ended (12 hours after it started) and was wiped from this phone. */
  teamEnded: boolean;
  /** Tries again to reach (or remake) the team now. */
  retry: () => void;
  /** Lets team members ask this phone for its position now (Account; on by default). */
  allowLocate: boolean;
  setAllowLocate: (on: boolean) => void;
  /** Which notifications show while in another app (Account; iPhone). An EMER always does. */
  noticeChoices: NoticeChoices;
  setNoticeChoice: (kind: NoticeChoice, on: boolean) => void;
  /** Asks a colleague's phone for its position now. */
  locate: (to: TeamContact) => Promise<void>;
  /** This phone's Locates, newest first, with their answers. */
  locates: LocateStatus[];
  /** Answers to this phone's Locates, newest first. */
  located: Signal[];
  /** "NI-31 located you": shown to whoever was located, newest first. */
  notices: { id: string; text: string; at: number; kind?: "located" | "info" }[];
  dismissNotice: (id: string) => void;
  /** Shows a short note to the crew (as "Message sent" is shown). */
  notify: (text: string) => void;
  /** Live EMERs, newest first. */
  emers: EmerState[];
  /** Sent at once. `lookUp`: the place is a bare position, so its address follows as an update. */
  /** Without a place: sent at once, and this phone's position follows when it has one. */
  raiseEmer: (e: { place?: MessagePlace; lookUp?: boolean; onCs?: string; fixAt?: number; text?: string }) => Promise<void>;
  /** How the EMER last raised here is going, until it's put away. */
  emerSend: EmerSend | null;
  clearEmerSend: () => void;
  standDown: (emerId: string) => Promise<void>;
  respond: (emerId: string) => Promise<void>;
  /** EMERs this phone has seen and acknowledged (the alert is put away). */
  acknowledged: ReadonlySet<string>;
  acknowledge: (emerId: string) => void;
  /** Area searches going on, newest first, with what's been driven. */
  searches: (SearchState & { coverage: Record<Freshness, number>; coverageLine: string })[];
  /** "Seen, can't attend" for an EMER: shown to the team (B7). */
  markSeen: (emerId: string) => void;
  startSearch: (s: { place: MessagePlace; lookUp?: boolean; r: number; text?: string }) => Promise<void>;
  joinSearch: (searchId: string) => Promise<void>;
  leaveSearch: (searchId: string) => Promise<void>;
  endSearch: (searchId: string) => Promise<void>;
  /** Searches put away without joining. */
  declined: ReadonlySet<string>;
  decline: (searchId: string) => void;
  /** This phone started the team, so it can change the code and remove someone. */
  lead: boolean;
  /** Every phone in the team, this one included, sharing its position or not. */
  phones: TeamPhone[];
  /** Phones in the team whose details can't be read. */
  unknownPhones: number;
  /** Gives the team a new code and moves everyone to it, without `remove` if given. Throws if it isn't done. */
  changeCode: (remove?: TeamPhone) => Promise<void>;
  create: () => void;
  /** Joins with a code or an invite, as typed or pasted. False if there isn't one in it; throws if it can't be used. */
  join: (typed: string, myName?: string) => Promise<boolean>;
  leave: () => void;
}

const SHARE_EVERY_MS = 15_000;

/** What the crew are told once an unconfirmed action is confirmed, or isn't after 2 minutes. */
const SIGNAL_WORDS: Record<SignalKind, { ok: string; failed: string }> = {
  locate: { ok: "Locate sent", failed: "Locate not confirmed" },
  located: { ok: "Position sent", failed: "Position not confirmed" },
  emer: { ok: "EMER sent", failed: EMER_UNCONFIRMED },
  "emer-end": { ok: "EMER stood down", failed: "Stand-down not confirmed: try again" },
  responding: { ok: "Marked as responding", failed: "Responding not confirmed" },
  "emer-seen": { ok: "Marked as seen", failed: "Seen not confirmed" },
  address: { ok: "Address sent", failed: "Address not sent" },
  search: { ok: "Search started", failed: "Search not confirmed: check the Team list" },
  "search-join": { ok: "You've joined the search", failed: "Join not confirmed" },
  "search-leave": { ok: "You left the search", failed: "Leave not confirmed: try again" },
  "search-end": { ok: "Search ended", failed: "End not confirmed: try again" },
};
const random = (n: number) => getRandomBytes(n);

interface Shared {
  v: 1;
  cs: string;
  n?: string;
  p: [number, number];
  h: number | null;
  t: number;
  tr: number[];
  /** Seconds before t each track point was driven (newer apps, for area searches). */
  tt?: number[];
  /** Accuracy in metres (newer apps). */
  a?: number;
}

/** Not sharing: no position (so any app, old or new, leaves this member off the map). */
interface Hidden {
  v: 1;
  cs: string;
  n?: string;
  t: number;
  hidden: true;
  /** Signed off: colleagues show "Signed off" rather than a Locate button that can't be answered (B12). */
  off?: true;
}

/** Standing still, a share is sent at most this often (moving: every 15 s). */
const STILL_SHARE_MS = 60_000;
/** Moved less than this since the last share: standing still. */
const STILL_M = 25;

const TeamContext = createContext<TeamValue | null>(null);

export function TeamProvider({ children }: { children: ReactNode }) {
  const { callsign, ownName, voice } = useSession();
  const { fix } = useLocation();
  const { active, lastDestination } = useNavigation();
  const { data, places } = useSearch();

  // When to share, kept on the phone.
  const [policy, setPolicyState] = useState<SharePolicy>(() => {
    const p = store.getSetting("teamShare");
    return p === "navigating" || p === "arrived" || p === "never" ? p : "always";
  });
  const [batterySaver, setBatterySaverState] = useState(() => store.getSetting("batterySaver") === "1");
  const [shareAtPolice, setShareAtPoliceState] = useState(() => store.getSetting("teamShareAtPolice") === "1");
  const setPolicy = useCallback((p: SharePolicy) => {
    setPolicyState(p);
    store.setSetting("teamShare", p);
  }, []);
  const setBatterySaver = useCallback((on: boolean) => {
    setBatterySaverState(on);
    store.setSetting("batterySaver", on ? "1" : "");
  }, []);
  const setShareAtPolice = useCallback((on: boolean) => {
    setShareAtPoliceState(on);
    store.setSetting("teamShareAtPolice", on ? "1" : "");
  }, []);
  // A new install starts signed off (UX29), and that's stored at once, so it
  // stays off after set-up until the officer signs on.
  const [signedOff, setSignedOffState] = useState(() => {
    const stored = store.getSetting("signedOff");
    const off = startsSignedOff(stored, store.getSetting(SETUP_DONE_KEY));
    if (stored == null) store.setSetting("signedOff", signedOffValue(off));
    return off;
  });
  const signedOffRef = useRef(signedOff);
  // Whether the crew has been told it's about to be signed off, and is in an EMER (so isn't).
  const signOffSaid = useRef(false);
  const inEmer = useRef(false);
  useEffect(() => {
    signedOffRef.current = signedOff;
  }, [signedOff]);
  const [allowLocate, setAllowLocateState] = useState(() => store.getSetting("allowLocate") !== "0");
  const setAllowLocate = useCallback((on: boolean) => {
    setAllowLocateState(on);
    store.setSetting("allowLocate", on ? "" : "0");
  }, []);
  const [noticeChoices, setNoticeChoices] = useState(() => readChoices(store));
  const setNoticeChoice = useCallback((kind: NoticeChoice, on: boolean) => {
    setNoticeChoices((c) => ({ ...c, [kind]: on }));
    saveChoice(store, kind, on);
  }, []);
  // Locate, EMER and area searches (team/signals.ts).
  const [signals, setSignals] = useState<Signal[]>([]);
  const [online, setOnline] = useState<ReadonlySet<string>>(() => new Set());
  const [notices, setNotices] = useState<{ id: string; text: string; at: number; kind?: "located" | "info" }[]>(
    [],
  );
  const notify = useCallback(
    (text: string) => setNotices((n) => [{ id: `note:${newRequestId()}`, text, at: Date.now(), kind: "info" }, ...n]),
    [],
  );
  const [emerSend, setEmerSend] = useState<EmerSend | null>(null);
  // The newest raise is the one shown.
  const emerSendNo = useRef(0);
  const clearEmerSend = useCallback(() => {
    emerSendNo.current++;
    setEmerSend(null);
  }, []);
  // EMER alerts put away, kept on the phone: a reload or restart doesn't sound one again.
  const [acknowledged, setAcknowledged] = useState<ReadonlySet<string>>(() => loadIds("emerSeen"));
  useEffect(() => saveIds("emerSeen", acknowledged), [acknowledged]);
  // Search invitations put away with "Not now" (or left), kept on the phone: not shown again after a reload (UX25).
  const [declined, setDeclined] = useState<ReadonlySet<string>>(() => loadIds("searchDeclined"));
  useEffect(() => saveIds("searchDeclined", declined), [declined]);
  const answered = useRef(new Set<string>());
  // The live EMERs at the last refresh, to tell when one ends by itself (B15).
  const liveBefore = useRef(new Map<string, Signal>());
  // The time of the last share and refresh, and this phone's own drive then
  // (for its part of an area search): both set by the 15-second tick.
  const [clock, setClock] = useState(() => Date.now());
  const [myTrack, setMyTrack] = useState<TrackPoint[]>([]);
  const meId = signals.find((s) => s.mine)?.from ?? "";
  const searchStates = useMemo(() => liveSearches(signals, meId, clock), [signals, meId, clock]);
  const inSearch = searchStates.some((s) => s.imIn);

  // Police stations from OpenStreetMap (public: amenity=police, in the weekly
  // places list). Inside one, by default, this phone isn't shown to the team.
  const stations = useMemo(
    () =>
      data.status === "ready" && places.status === "ready"
        ? data.index
            .pointsOfInterestIn(new Set(BOROUGHS), new Set(["emergency"]))
            .filter((p) => p.type === "Police station")
        : [],
    // The places list arrives after the roads.
    [data, places.status],
  );
  const [atPolice, setAtPolice] = useState(false);
  const [atPoliceFixAt, setAtPoliceFixAt] = useState(0);
  if (fix && fix.timestamp !== atPoliceFixAt) {
    setAtPoliceFixAt(fix.timestamp);
    const now = atPoliceStation(atPolice, fix, stations);
    if (now !== atPolice) setAtPolice(now);
  }
  const sharing = shareDecision({
    signedOff,
    inSearch,
    policy,
    batterySaver,
    shareAtPolice,
    atPolice,
    navigating: active != null,
    destination: active?.destination ?? lastDestination,
    fix,
  });
  const [code, setCode] = useState(() => normaliseCode(getSecret("teamCode")));
  const [status, setStatus] = useState<TeamStatus>(code ? "connecting" : "off");
  const [members, setMembers] = useState<TeamMember[]>([]);
  // When the team ends: 12 hours after it was started. Kept on the phone, and
  // never moved later: a server restart remakes the team with a fresh 12 hours,
  // but the phones still end it at the first time they were told (4 Dec).
  const [expiresAt, setExpiresAt] = useState<number | null>(() => Number(store.getSetting("teamExpiresAt")) || null);
  useEffect(() => store.setSetting("teamExpiresAt", expiresAt ? String(expiresAt) : ""), [expiresAt]);
  const endsAtRef = useRef<number | null>(expiresAt);
  useEffect(() => {
    endsAtRef.current = expiresAt;
  }, [expiresAt]);
  // The last team ended on time and its data was wiped from this phone: said once on Session.
  const [teamEnded, setTeamEnded] = useState(false);
  // Secure storage failed: nothing is lost yet, but it could be when the app closes.
  useEffect(() => {
    if (!code || !storageFailed()) return;
    const id = "secure-storage";
    const text = "Couldn't save your team securely on this phone. You may need to join again if BlueRoute closes.";
    const t = setTimeout(
      () => setNotices((n) => [{ id, text, at: Date.now(), kind: "info" }, ...n.filter((x) => x.id !== id)]),
      0,
    );
    return () => clearTimeout(t);
  }, [code]);
  // On duty: signed on in a running team keeps it all going with the screen
  // locked (Android: under the "BlueRoute: on duty" notice).
  const onDuty = onDutyNow({ code, signedOff, status });
  useDutyService(onDuty);
  const [messages, setMessages] = useState<TeamMessage[]>([]);
  const [receipts, setReceipts] = useState<Ack[]>([]);
  // Senders blocked on this phone (member IDs), for this team only.
  const blocked = useRef(new Set<string>());
  const [contacts, setContacts] = useState<TeamContact[]>([]);
  // Messages put away, kept on the phone: one dealt with doesn't pop up again
  // after a reload or restart (two-browser check, 20 Nov).
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => loadDismissed());
  useEffect(() => saveDismissed(dismissed), [dismissed]);
  // Messages and EMERs already announced, kept on the phone for the life of
  // the team, so a restart doesn't sound or read them again (finding 66); and
  // cautions already warned of nearby (this launch).
  const announced = useRef(new Set<string>(loadAnnounced()));
  const warned = useRef(new Set<string>());
  // A share-and-refresh now (after sending), set by the polling effect.
  const refreshNow = useRef<() => Promise<void> | void>(() => {});
  // Request IDs of this phone's own messages and signals, as seen in the
  // team, and actions sent but not yet confirmed (H1, stress test 4 Dec).
  const seenRids = useRef(new Set<string>());
  const pending = useRef(new Map<string, PendingAction>());
  /** EMERs and searches not confirmed yet, each keeping a locked phone awake. */
  const awakeFor = useRef(new Map<string, () => void>());
  const letDoze = useCallback(() => {
    for (const [rid, end] of awakeFor.current)
      if (!pending.current.has(rid)) {
        awakeFor.current.delete(rid);
        end();
      }
  }, []);
  /** An EMER sent before this phone had a position: it follows with the first one, also after a restart. */
  const [firstWaiting] = useState(() => (code ? parseWaiting(getSecret("teamEmerWaiting")) : null));
  const needsPosition = useRef<WaitingEmer | null>(firstWaiting);
  const waitForPosition = useCallback((w: WaitingEmer | null) => {
    needsPosition.current = w;
    setSecret("teamEmerWaiting", w ? JSON.stringify(w) : "");
  }, []);
  // Go here and Caution messages whose sender has been told they're unconfirmed.
  const chased = useRef(new Set<string>());
  // Share at the next check even if one went recently: remaking a team the
  // server forgot, or the crew tapping retry (finding 30).
  const forceShare = useRef(false);

  // This phone's place in the team; made on joining, kept until leaving.
  const me = useRef({
    memberId: store.getSetting("teamMember") ?? "",
    token: getSecret("teamToken"),
  });
  // Whether this phone started the team. Its shares (re)make the team, so
  // the team comes back if the server restarts; nobody else's can.
  const starter = useRef(store.getSetting("teamStarter") === "1");
  // A permanent team: it has no end time, and the server always has it.
  const lasting = useRef(store.getSetting("teamLasting") === "1");
  const loadStanding = useRef<() => Promise<unknown> | void>(() => {});
  const standingRev = useRef<(rev: number) => void>(() => {});
  // Codes the team had before this one, and their keys: messages sent before a change open with them.
  const [firstEarlier] = useState(() => (code ? parseIds(getSecret("teamEarlierCodes")) : []));
  const earlierCodes = useRef<string[]>(firstEarlier);
  const earlierKeys = useRef<Uint8Array[]>(firstEarlier.map((c) => teamKeys(c).key));
  const setEarlier = useCallback((codes: string[]) => {
    if (codes.join() === earlierCodes.current.join()) return;
    earlierCodes.current = codes;
    earlierKeys.current = codes.map((c) => teamKeys(c).key);
    setSecret("teamEarlierCodes", codes.length ? JSON.stringify(codes.slice(-100)) : "");
  }, []);
  const [lead, setLead] = useState(false);
  const [phones, setPhones] = useState<TeamPhone[]>([]);
  const [unknownPhones, setUnknownPhones] = useState(0);
  // Phones seen in this team since the app was opened: one that has dropped off still moves with it.
  const seenPhones = useRef(new Map<string, TeamPhone>());
  // Times in a row the server said this phone isn't in the team.
  const refused = useRef(0);
  // Whether this team has been seen, so a 404 after that means it ended.
  const seen = useRef(getSecret("teamCode") ? store.getSetting("teamSeen") === "1" : false);
  // Remaking the team after the server forgot it, and how often that's been tried.
  const remake = useRef(false);
  const remakeTries = useRef(0);
  const track = useRef<TrackPoint[]>([]);
  // iPhone: a push alert for an EMER too, for when BlueRoute is closed.
  usePushAlerts(
    code ? teamKeys(code).teamId : null,
    () => me.current,
    onDuty,
    () => void refreshNow.current(),
  );
  const latest = useRef({ fix, callsign, ownName, share: sharing.share, slow: batterySaver, voice });
  useEffect(() => {
    latest.current = { fix, callsign, ownName, share: sharing.share, slow: batterySaver, voice };
  }, [fix, callsign, ownName, sharing.share, batterySaver, voice]);

  // Arriving at a police station: the drive there is forgotten, so following
  // it in can't lead a colleague to whoever is inside.
  useEffect(() => {
    if (atPolice && !shareAtPolice) track.current = [];
  }, [atPolice, shareAtPolice]);

  // Record the drive while in a team and sharing, so colleagues can follow you in.
  useEffect(() => {
    if (code && fix && sharing.share)
      track.current = addFix(track.current, {
        lat: fix.lat,
        lng: fix.lng,
        at: fix.timestamp,
      });
  }, [code, fix, sharing.share]);

  const enter = useCallback((normalised: string, started: boolean, standing?: SavedStanding) => {
    lasting.current = !!standing;
    store.setSetting("teamLasting", standing ? "1" : "");
    starter.current = started;
    seen.current = false;
    store.setSetting("teamSeen", "");
    remake.current = false;
    remakeTries.current = 0;
    store.setSetting("teamStarter", started ? "1" : "");
    me.current = standing
      ? { memberId: standing.memberId, token: standing.token }
      : { memberId: randomHex(random, 16), token: randomHex(random, 24) };
    setOnline(new Set());
    setSecret("teamCode", normalised);
    store.setSetting("teamMember", me.current.memberId);
    setSecret("teamToken", me.current.token);
    track.current = [];
    setMembers([]);
    setMessages([]);
    setReceipts([]);
    store.setSetting(MESSAGES_KEPT_KEY, "");
    setSignals([]);
    setMyTrack([]);
    setContacts([]);
    clearEmerSend();
    setDismissed(new Set());
    announced.current = new Set();
    store.setSetting(ANNOUNCED_KEY, "");
    warned.current = new Set();
    blocked.current = new Set();
    // Nothing from the last team is retried or reported in this one (finding 67).
    pending.current.clear();
    letDoze();
    waitForPosition(null);
    seenRids.current.clear();
    chased.current.clear();
    setEarlier([]);
    setLead(false);
    setPhones([]);
    setUnknownPhones(0);
    seenPhones.current.clear();
    refused.current = 0;
    setExpiresAt(null);
    setTeamEnded(false);
    setStatus("connecting");
    setCode(normalised);
  }, [waitForPosition, setEarlier, letDoze, clearEmerSend]);
  // The team has a new code: this phone carries on in it as it was (same
  // member, messages, end time), and shares again at once with the new code.
  const follow = useCallback(
    (next: string, from: string) => {
      if (getSecret("teamCode") !== from) return;
      setEarlier([from, ...earlierCodes.current]);
      setSecret("teamCode", next);
      remake.current = false;
      remakeTries.current = 0;
      setCode(next);
    },
    [setEarlier],
  );

  /** Who this phone says it is: the person's own name goes to a permanent team only. */
  const signing = useCallback(
    () => signature(latest.current.callsign, lasting.current ? latest.current.ownName : ""),
    [],
  );
  // On another callsign: the team sees it now, not in up to a minute.
  useEffect(() => {
    const t = setTimeout(() => {
      forceShare.current = true;
      refreshNow.current();
    }, 2_000);
    return () => clearTimeout(t);
  }, [callsign, ownName]);

  // Into a 12-hour team from a permanent one: off its map at once, not in 10 minutes.
  const stepOut = useCallback(() => {
    if (code && lasting.current) void deleteMember(teamKeys(code).teamId, me.current.memberId, me.current.token);
  }, [code]);
  const create = useCallback(() => {
    stepOut();
    noteFeature("teamStart");
    enter(normaliseCode(newTeamCode(random))!, true);
  }, [enter, stepOut]);

  // Signing off forgets the drive and takes this phone off colleagues' maps
  // straight away, not at the next 15-second share.
  const setSignedOff = useCallback((off: boolean) => {
    setSignedOffState(off);
    store.setSetting("signedOff", signedOffValue(off));
    store.setSetting("signedOnAt", off ? "" : String(Date.now()));
    signOffSaid.current = false;
    if (off) track.current = [];
  }, []);
  /**
   * A permanent team never ends, so a phone left signed on would show the
   * drive home: signed off after 12 hours instead. Checked before each share,
   * so one opened again the next day shares nothing first.
   */
  const signOffIfDue = useCallback(() => {
    if (!lasting.current || signedOffRef.current) return;
    const now = Date.now();
    const since = Number(store.getSetting("signedOnAt"));
    // Signed on before this was kept, or the phone's clock has gone back.
    if (!since || since > now) return store.setSetting("signedOnAt", String(now));
    const due = signOffDue({ signedOnAt: since, now, inEmer: inEmer.current });
    if (due === "soon" && !signOffSaid.current) {
      signOffSaid.current = true;
      const at = new Date(since + SIGN_OFF_AFTER_MS).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      notify(`Signing off at ${at}. Still on duty? Sign off, then on again.`);
    }
    if (due !== "now") return;
    setSignedOff(true);
    signedOffRef.current = true;
    latest.current = { ...latest.current, share: false };
    notify("Signed off after 12 hours. Still on duty? Sign on again.");
  }, [setSignedOff, notify]);
  useEffect(() => {
    latest.current = { ...latest.current, share: sharing.share };
    refreshNow.current();
    // Only on signing on or off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedOff]);
  // Everything this phone holds about the team goes: positions, drives,
  // messages, Locates, EMERs and searches, and what was put away. The crew's
  // own callsign, profile and settings stay.
  // Messages kept from last time, shown until the team answers (no signal after a restart).
  useEffect(() => {
    if (!code) return;
    const { key } = teamKeys(code);
    const kept = keptMessages()
      .map((m) => toMessage(m, openMessage(key, earlierKeys.current, m.blob), me.current.memberId, Date.now()))
      .filter((m): m is TeamMessage => m !== null)
      .sort((a, b) => b.at - a.at);
    if (!kept.length) return;
    // Already seen before the restart: shown, not announced again.
    kept.forEach((m) => announced.current.add(m.id));
    setMessages((cur) => (cur.length ? cur : kept));
    // Only on a fresh start with this team.
  }, [code]);
  const wipe = useCallback(() => {
    setSecret("teamCode", "");
    store.setSetting("teamSeen", "");
    store.setSetting("teamMember", "");
    setSecret("teamToken", "");
    store.setSetting("teamStarter", "");
    lasting.current = false;
    store.setSetting("teamLasting", "");
    setOnline(new Set());
    track.current = [];
    answered.current = new Set();
    announced.current = new Set();
    store.setSetting(ANNOUNCED_KEY, "");
    warned.current = new Set();
    blocked.current = new Set();
    pending.current.clear();
    letDoze();
    waitForPosition(null);
    seenRids.current.clear();
    chased.current.clear();
    setMembers([]);
    setContacts([]);
    setMessages([]);
    setReceipts([]);
    store.setSetting(MESSAGES_KEPT_KEY, "");
    setSignals([]);
    setMyTrack([]);
    setNotices([]);
    clearEmerSend();
    setDismissed(new Set());
    setAcknowledged(new Set());
    setDeclined(new Set());
    setEarlier([]);
    setLead(false);
    setPhones([]);
    setUnknownPhones(0);
    seenPhones.current.clear();
    refused.current = 0;
    setExpiresAt(null);
    setStatus("off");
    setCode(null);
  }, [waitForPosition, setEarlier, letDoze, clearEmerSend]);
  const leave = useCallback(() => {
    if (code) void deleteMember(teamKeys(code).teamId, me.current.memberId, me.current.token);
    setTeamEnded(false);
    wipe();
  }, [code, wipe]);

  const standing = useStanding({
    code,
    name: ownName.trim() || callsign,
    earlier: () => (standing.active ? earlierCodes.current : []),
    enter: (saved) => {
      // Back from a 12-hour team that has just ended.
      if (teamEnded) notify(`Your 12-hour team has ended. You're back in ${saved.name}.`);
      enter(saved.code, false, saved);
    },
    follow,
    gone: (was) => {
      if (was && getSecret("teamCode") === was) wipe();
    },
    notify,
  });
  useEffect(() => {
    loadStanding.current = standing.load;
    standingRev.current = standing.seenRev;
  }, [standing.load, standing.seenRev]);
  const { joinInvite } = standing;
  const join = useCallback(
    async (typed: string, myName = "") => {
      if (await joinInvite(typed, myName)) return true;
      const normalised = codeIn(typed);
      if (!normalised) {
        if (brokenInvite(typed)) throw new TeamError("Part of that invite is missing. Copy the whole message and paste it again.");
        return false;
      }
      if (normalised !== code) {
        stepOut();
        noteFeature("teamJoin");
        enter(normalised, false);
      }
      return true;
    },
    [code, enter, joinInvite, stepOut],
  );

  // 12 hours after it started, the team ends: the server deletes it, and this
  // phone wipes it too, even with no signal.
  useEffect(() => {
    if (!code || !expiresAt) return;
    const end = () => {
      setTeamEnded(true);
      wipe();
    };
    const left = expiresAt - Date.now();
    if (left <= 0) {
      end();
      return;
    }
    const t = setTimeout(end, Math.min(left, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [code, expiresAt, wipe]);

  // Share and refresh every 15 seconds while the app is open.
  useEffect(() => {
    if (!code) return;
    const { teamId, key } = teamKeys(code);
    let stopped = false;
    // The last share sent, to send less often standing still (battery).
    let last: { at: number; lat: number; lng: number; hidden: boolean } | null = null;
    // The app has just been opened again: load the team before sharing (opening.ts).
    let opening = false;
    let requests = new AbortController();
    const tick = async () => {
      const { signal } = requests;
      const loadFirst = opening;
      opening = false;
      signOffIfDue();
      const { fix: f, share, slow, voice: speak } = latest.current;
      const signed = signing();
      const now = Date.now();
      if (forceShare.current) {
        forceShare.current = false;
        last = null;
      }
      try {
        try {
          if (loadFirst) {
            // Shared by the check straight after this one.
          } else if (!f || !share) {
            // Not sharing (or no position, as on a desk computer): say so once,
            // taking this phone off colleagues' maps, then now and then to stay
            // in the team, so it can still send and receive messages.
            if (!last?.hidden || now - last.at >= STILL_SHARE_MS) {
              const hidden: Hidden = {
                v: 1,
                ...signed,
                cs: signed.cs || "No callsign",
                t: now,
                hidden: true,
                ...(signedOffRef.current ? { off: true as const } : {}),
              };
              await putMember(
                teamId,
                me.current.memberId,
                me.current.token,
                seal(key, hidden, random),
                starter.current || remake.current,
                endsAtRef.current,
                signal,
              );
              last = { at: now, lat: f?.lat ?? 0, lng: f?.lng ?? 0, hidden: true };
            }
          } else {
            const still =
              last && !last.hidden && Math.hypot((f.lat - last.lat) * 111_320, (f.lng - last.lng) * 69_000) < STILL_M;
            const every = slow || still ? STILL_SHARE_MS : SHARE_EVERY_MS;
            if (last && !last.hidden && now - last.at < every - 1000) {
              // Nothing new worth sending yet.
            } else {
              const shared: Shared = {
                v: 1,
                ...signed,
                cs: signed.cs || "No callsign",
                p: [f.lat, f.lng],
                h: f.course,
                t: f.timestamp,
                tr: encodeTrack(track.current),
                tt: encodeTimes(track.current, now),
                ...(f.accuracy != null ? { a: Math.round(f.accuracy) } : {}),
              };
              await putMember(
                teamId,
                me.current.memberId,
                me.current.token,
                seal(key, shared, random),
                starter.current || remake.current,
                endsAtRef.current,
                signal,
              );
              last = { at: now, lat: f.lat, lng: f.lng, hidden: false };
            }
          }
        } catch {
          // Not shared this time (finding 13). The team is still loaded below,
          // so EMERs and messages still come in; the share goes again next
          // check. No such team: the load says so too (or that it has a new
          // code), and is handled there.
          if (stopped || signal.aborted) return;
        }
        const team = loadFirst
          ? await firstAnswer(
              (s) => getMembers(teamId, me.current, s),
              (err) => err instanceof NoTeamError || err instanceof NotInTeamError,
              signal,
            )
          : await getMembers(teamId, me.current, signal);
        if (stopped) return;
        refused.current = 0;
        const isLasting = team.standing !== undefined;
        if (isLasting) standingRev.current(team.standing!);
        if (team.moved) {
          const next = openNewCode(key, team.moved);
          if (!next) throw new NoTeamError("This team has ended.");
          follow(next, code);
          if (lasting.current) return void loadStanding.current();
          setNotices((n) => [
            { id: `code:${next.slice(0, 8)}`, text: "Your team has a new code. You've moved to it.", at: Date.now(), kind: "info" },
            ...n,
          ]);
          return;
        }
        if (team.before) setEarlier(openEarlierCodes(key, team.before));
        const openMsg = (blob: string) => openMessage(key, earlierKeys.current, blob);
        const inTeam = phonesIn(key, team.members, me.current.memberId);
        for (const p of inTeam.phones) seenPhones.current.set(p.memberId, p);
        setPhones(inTeam.phones);
        setUnknownPhones(inTeam.unknown);
        setLead(team.lead !== undefined && team.lead === me.current.memberId);
        setExpiresAt((prev) => (isLasting ? null : prev ? Math.min(prev, team.expiresAt) : team.expiresAt));
        const all = team.members
          .map((m) => toMember(m.memberId, open(key, m.blob), m.memberId === me.current.memberId))
          .filter((m): m is TeamMember => m !== null)
          .sort((a, b) => b.at - a.at);
        // One row per person, this phone kept apart, stale entries left out (H4).
        const others = isLasting
          ? everyPerson(all, (m) => m.at, Date.now())
          : onePerPerson(all, (m) => m.at, latest.current.callsign, Date.now());
        const list = [...all.filter((m) => m.me), ...others];
        setMembers(list);
        const everyone = team.members
          .map((m) => {
            const raw = open(key, m.blob) as { cs?: unknown; off?: unknown } | null;
            return raw && typeof raw.cs === "string"
              ? {
                  memberId: m.memberId,
                  callsign: raw.cs.slice(0, 20),
                  ...readName(raw),
                  me: m.memberId === me.current.memberId,
                  updatedAt: m.updatedAt,
                  signedOff: raw.off === true,
                }
              : null;
          })
          .filter((c): c is TeamContact & { updatedAt: number; signedOff: boolean } => c !== null);
        setOnline(new Set(everyone.filter((c) => !c.signedOff).map((c) => c.memberId)));
        setContacts([
          ...everyone.filter((c) => c.me),
          ...(isLasting
            ? everyPerson(everyone, (c) => c.updatedAt, Date.now())
            : onePerPerson(everyone, (c) => c.updatedAt, latest.current.callsign, Date.now())),
        ]);
        const msgs = withoutBlocked(
          team.messages
            .map((m) => toMessage(m, openMsg(m.blob), me.current.memberId, Date.now()))
            .filter((m): m is TeamMessage => m !== null),
          blocked.current,
        ).sort((a, b) => b.at - a.at);
        // Said aloud as it arrives (newest only if several came at once);
        // what was there when the team was joined is shown, not read out.
        const fresh = msgs.filter((m) => !m.mine && !announced.current.has(m.id));
        const onScreen = AppState.currentState === "active";
        if (seen.current && fresh[0] && readsMessagesAloud({ onScreen, choices: readChoices(store), voice: speak }))
          say(spokenArrival(fresh[0]), fresh[0].kind === "caution" ? "urgent" : "normal", spokenArrivalClips(fresh[0]));
        msgs.forEach((m) => announced.current.add(m.id));
        setMessages(msgs);
        setReceipts(
          team.messages.map((m) => toAck(m, openMsg(m.blob), Date.now())).filter((a): a is Ack => a !== null),
        );
        // Kept on the phone (still sealed) for their lifetime, so a restart with
        // no signal still shows cautions and places sent to this crew.
        keepMessages(team.messages.filter((m) => msgs.some((x) => x.id === m.id)));
        for (const m of msgs) if (m.mine && m.rid) seenRids.current.add(m.rid);
        const each = team.messages
          .map((m) => toSignal(m, openMsg(m.blob), me.current.memberId, Date.now()))
          .filter((s): s is Signal => s !== null);
        const sigs = withPositions(withAddresses(each));
        // A new EMER from a colleague is heard at once, voice on or off.
        const freshEmers = liveEmers(sigs, Date.now()).filter(
          (e) => !e.emer.mine && !announced.current.has(e.emer.id),
        );
        // Three beeps, then the callsign and "needs urgent assistance" from
        // recorded clips if all are recorded, else the phone's voice. Nothing
        // else is said in between (speaker.announceEmer).
        const first = freshEmers[0];
        if (seen.current && !signedOffRef.current) for (const e of freshEmers) noteEvent(emerBand(Date.now() - e.emer.at));
        if (seen.current && first)
          void announceEmer(emerClips(first.who, recordedVoice()), spokenEmer(first), playEmerBeeps, BEEPS);
        // In another app, or locked: a notification too (iPhone).
        const freshSearches = liveSearches(sigs, me.current.memberId, Date.now()).filter(
          (s) => !s.search.mine && !announced.current.has(s.search.id),
        );
        if (seen.current && !signedOffRef.current)
          noticesFor({
            onScreen,
            choices: readChoices(store),
            voice: speak,
            emers: freshEmers.length,
            messages: fresh.map((m) => m.kind),
            searches: freshSearches.length,
          }).forEach(showNotice);
        sigs.forEach((s) => announced.current.add(s.id));
        setSignals(sigs);
        for (const s of each) if (s.mine && s.rid) seenRids.current.add(s.rid);
        saveAnnounced(announced.current);
        // An EMER that vanished because its hour ran out (not stood down) is said (B15).
        const liveNow = new Map(liveEmers(sigs, Date.now()).map((e) => [e.emer.id, e.emer]));
        const stood = new Set(sigs.filter((s) => s.sig === "emer-end").map((s) => s.ref));
        for (const [id, e] of liveBefore.current) {
          if (!liveNow.has(id) && !stood.has(id) && e.expiresAt <= Date.now() + SHARE_EVERY_MS) {
            setNotices((n) => [{ id: `auto:${id}`, text: autoEndedText(e), at: Date.now(), kind: "info" }, ...n]);
          }
        }
        liveBefore.current = liveNow;
        setMyTrack([...track.current]);
        if (!seen.current) store.setSetting("teamSeen", "1");
        seen.current = true;
        remake.current = false;
        remakeTries.current = 0;
        setStatus("live");
      } catch (err) {
        // Dropped because the app was opened: the check that follows says how things are.
        if (stopped || signal.aborted) return;
        if (lasting.current && (err instanceof NotInTeamError || err instanceof NoTeamError)) {
          // Removed, or the team has ended or has a new code: the permanent team says which.
          setStatus("connecting");
          forceShare.current = true;
          void loadStanding.current();
        } else if (err instanceof NotInTeamError) {
          // Its share puts it in the team: shared again now, not in up to a minute.
          setStatus("connecting");
          forceShare.current = true;
          if (++refused.current <= REJOIN_TRIES)
            setTimeout(() => {
              if (!stopped) void check();
            }, 2_000);
        } else if (!(err instanceof NoTeamError)) setStatus("offline");
        else {
          // The server forgot a team this phone was in (a restart): remade
          // with its original end time on the next share (team/rejoin.ts).
          const answer = noTeamAnswer({
            seen: seen.current,
            starter: starter.current,
            endsAt: endsAtRef.current,
            now: Date.now(),
            tries: ++remakeTries.current,
            hasFix: !!f,
          });
          remake.current = answer.remake;
          setStatus(answer.status);
          // Remaking: share at once, not at the next check up to a minute
          // away, so each try is a real one (finding 30).
          if (answer.remake && remakeTries.current <= REJOIN_TRIES) {
            forceShare.current = true;
            setTimeout(() => {
              if (!stopped) void check();
            }, 2_000);
          }
        }
      } finally {
        if (!stopped) {
          settle();
          // The team clock runs whether or not the server answered, so ages
          // and EMER timers don't freeze offline (finding 13).
          setClock(Date.now());
        }
      }
    };
    // Actions sent without an answer: confirmed once they show up; else
    // posted again (stored once, whatever) until they do or 2 min pass. Run
    // after every check, answered or not, so an action that can't be
    // confirmed offline is reported on time (finding 13).
    const settle = () => {
      settlePending(pending.current, seenRids.current, (id, text) =>
        setNotices((n) => [{ id, text, at: Date.now(), kind: "info" }, ...n]),
      );
      letDoze();
    };
    // One check at a time (finding 13).
    const check = oneAtATime(tick);
    const first = check();
    refreshNow.current = check;
    // Every 15 s, carrying on with the screen locked while on duty (Android):
    // the service's positions stand in for the timer, which stops in the background.
    const stopEvery = everyWithFixes(SHARE_EVERY_MS, () => void check(), onTick);
    // The instant link: an EMER (or any message) posted by a colleague is
    // loaded within a second, not at the next 15-second check.
    const link = linkWaits((ms) => pauseWithFixes(ms, onTick));
    // The beeps loaded now, so an EMER sounds the moment it arrives.
    readyEmerSound();
    // After the first check, which puts this phone in the team.
    void first.then(() =>
      keepLinked({
        wait: (since) => waitForTeam(teamId, me.current, since, link.signal()),
        changed: () => void check(),
        stopped: () => stopped,
        pause: link.pause,
        now: () => Date.now(),
      }),
    );
    // Unlocked, or back from another app: an EMER sent meanwhile shows at once.
    const appState = AppState.addEventListener(
      "change",
      onOpened(() => {
        opening = true;
        requests.abort();
        requests = new AbortController();
        link.opened();
        void check().then(() => {
          if (!stopped) void check();
        });
      }),
    );
    return () => {
      stopped = true;
      appState.remove();
      stopEvery();
      link.stop();
    };
  }, [code, follow, setEarlier, letDoze, signOffIfDue, signing]);

  // A Go here or Caution to one callsign that hasn't been confirmed in time:
  // the sender is told once.
  useEffect(() => {
    const check = () => {
      const now = Date.now();
      for (const m of messages) {
        if (chased.current.has(m.id) || !ackState(m, receipts, now)?.overdue) continue;
        chased.current.add(m.id);
        // Long gone (after a restart, say): flagged on Session, not popped up again.
        if (now - m.at > 15 * 60_000) continue;
        const what = m.kind === "go" ? "Go here" : "Caution";
        setNotices((n) => [
          {
            id: `unconfirmed:${m.id}`,
            text: `${m.toCs ?? "They"} hasn't confirmed your ${what}${m.place ? ` (${m.place.label})` : ""}.`,
            at: now,
            kind: "info",
          },
          ...n,
        ]);
      }
    };
    check();
    const t = setInterval(check, 15_000);
    return () => clearInterval(t);
  }, [messages, receipts]);

  // A colleague's caution nearby: said again (and shown again), once a launch.
  useEffect(() => {
    if (!fix) return;
    const near = cautionsNear(messages, fix).filter((m) => !warned.current.has(m.id));
    if (!near.length) return;
    near.forEach((m) => warned.current.add(m.id));
    if (voice) say(`Caution near here. ${near[0]!.text || near[0]!.place?.label || ""}`.trim(), "urgent", CAUTION_NEAR_CLIPS);
    setDismissed((d) => new Set([...d].filter((id) => !near.some((m) => m.id === id))));
  }, [fix, messages, voice]);

  /**
   * Posts an action once (see sendOnce): after no answer it checks the team
   * for the action's request ID before saying anything. Unconfirmed: it's
   * kept and checked (and safely re-posted) every refresh, and the crew are
   * told "Couldn't confirm: checking again", then the real outcome. `urgent`
   * ones are kept from the start (deliverOnce).
   */
  const deliver = useCallback(
    async (rid: string, words: { ok: string; failed: string }, post: () => Promise<void>, urgent = false) => {
      const arrived = async () => {
        await refreshNow.current();
        return seenRids.current.has(rid);
      };
      // An EMER on a phone that locks before it's confirmed: kept awake until it is, or given up.
      if (urgent) awakeFor.current.set(rid, stayAwake(2 * PENDING_MS));
      try {
        await deliverOnce(pending.current, rid, words, post, arrived, urgent);
      } finally {
        // Not confirmed yet: it's posted again at each check, and let go there.
        letDoze();
      }
      void refreshNow.current();
    },
    [letDoze],
  );

  const send = useCallback(
    async ({
      kind,
      to,
      text,
      place,
      tag,
    }: {
      kind: MessageKind;
      to: SendTo | null;
      text: string;
      place?: MessagePlace;
      tag?: CautionTag;
    }) => {
      if (!code) throw new Error("Not in a team.");
      // Messages go out under the sender's own callsign: none, no message.
      const signed = signing();
      if (!signed.cs) throw new Error("Put your callsign in first, so the team knows who it's from.");
      const { teamId, key } = teamKeys(code);
      const rid = newRequestId();
      const body: MessageBody = {
        v: 1,
        kind,
        ...signed,
        to: to?.memberIds[0] ?? null,
        ...(to && to.memberIds.length > 1 ? { also: to.memberIds.slice(1) } : {}),
        ...(to ? { toCs: to.label } : {}),
        text: text.trim().slice(0, MAX_TEXT),
        ...(place ? { place } : {}),
        ...(kind === "caution" && tag ? { tag } : {}),
        rid,
      };
      const blob = seal(key, body, random);
      await deliver(rid, { ok: "Message sent", failed: "Message not confirmed: send it again if needed" }, () =>
        postMessage(teamId, me.current.memberId, me.current.token, blob, MESSAGE_KEEP_MS, rid),
      );
      noteEvent("message");
    },
    [code, deliver, signing],
  );
  // "Received": sealed like a message, to the sender, and kept as long as the message.
  const confirmReceived = useCallback(
    async (m: TeamMessage) => {
      if (!code) throw new Error("Not in a team.");
      const { teamId, key } = teamKeys(code);
      const cs = signing().cs || "No callsign";
      const blob = seal(key, { v: 1, kind: ACK_KIND, cs, to: m.from, ref: m.id }, random);
      const keepMs = Math.max(60_000, m.expiresAt - Date.now());
      const rid = newRequestId();
      const post = () => postMessage(teamId, me.current.memberId, me.current.token, blob, keepMs, rid);
      try {
        await post();
      } catch (err) {
        // Worth one more go (stored once, whatever): after a check, which also
        // puts this phone back in the team if it had dropped out (finding 14).
        if (!(err instanceof TeamError && err.unsure)) throw err;
        await refreshNow.current();
        await post().catch(() => {
          throw new TeamError("Received not sent. Try again.");
        });
      }
      // Shown at once; the next check brings the server's copy.
      setReceipts((r) => [...r, { ref: m.id, from: me.current.memberId, cs, at: Date.now() }]);
    },
    [code, signing],
  );
  const receivedByMe = useCallback(
    (m: TeamMessage) => receipts.some((a) => a.ref === m.id && a.from === me.current.memberId),
    [receipts],
  );
  const changeCode = useCallback(
    async (remove?: TeamPhone) => {
      if (!code) throw new Error("Not in a team.");
      const { teamId, key } = teamKeys(code);
      // Who's in the team as of now, not up to 15 seconds ago.
      const team = await getMembers(teamId, me.current);
      const { phones: here } = phonesIn(key, team.members, me.current.memberId);
      const keep = whoComes(here, [...seenPhones.current.values()], remove ?? null, Date.now());
      const { code: next, ...move } = newCodeFor(code, earlierCodes.current, random);
      const post = () => moveTeam(teamId, me.current, { ...move, keep });
      try {
        await post();
      } catch (err) {
        if (!(err instanceof TeamError && err.unsure)) throw err;
        // It may have been done: asking again is safe. If there's still no
        // answer, the next check finds the new code if it was.
        await post().catch(() => {
          throw new TeamError("Couldn't confirm the new code. If it hasn't changed in a minute, try again.", true);
        });
      }
      if (remove) seenPhones.current.delete(remove.memberId);
      follow(next, code);
    },
    [code, follow],
  );
  const withdraw = useCallback(
    async (id: string) => {
      if (!code) return;
      await deleteMessage(teamKeys(code).teamId, id, me.current.memberId, me.current.token);
      setMessages((list) => list.filter((m) => m.id !== id));
    },
    [code],
  );
  const dismiss = useCallback((id: string) => setDismissed((d) => new Set(d).add(id)), []);
  const block = useCallback((memberId: string) => {
    blocked.current.add(memberId);
    setMessages((list) => withoutBlocked(list, blocked.current));
  }, []);

  // ---- Locate, EMER and area searches ----
  const sendSignal = useCallback(
    async (body: Omit<SignalBody, "v" | "cs" | "to"> & { to?: string | null }, rid = newRequestId(), keepMs = SIGNAL_KEEP_MS[body.sig], alert = body.sig === "emer") => {
      if (!code) throw new Error("Not in a team.");
      const signed = signing();
      if (!signed.cs) throw new Error("Put your callsign in first, so the team knows who it's from.");
      const { teamId, key } = teamKeys(code);
      // One request ID per action: a retry of this one is stored once.
      const sealed: SignalBody = { v: 1, ...signed, to: null, ...body, rid };
      const blob = seal(key, sealed, random);
      const post = () =>
        postMessage(teamId, me.current.memberId, me.current.token, blob, keepMs, rid, alert);
      // An address is extra: nobody is told whether it went.
      if (body.sig === "address") return post();
      const sending = deliver(rid, SIGNAL_WORDS[body.sig], post, body.sig === "emer" || body.sig === "search");
      // Whether it got there in the end. Not a position following an EMER that already did.
      if (body.sig === "emer" && alert) {
        sending.then(
          () => noteEvent("emerSent"),
          async (err: unknown) =>
            noteEvent(err instanceof UnconfirmedError && (await err.outcome) ? "emerSent" : "emerUnsent"),
        );
      }
      await sending;
    },
    [code, deliver, signing],
  );
  /** An EMER or search at a bare position: sent at once, its address after it (sendThenAddress). */
  const sendAtPosition = useCallback(
    (
      body: Omit<SignalBody, "v" | "cs" | "to"> & { sig: "emer" | "search"; place: MessagePlace },
      lookUp: boolean,
      raisedAt = Date.now(),
      keepMs?: number,
      /** False: these phones have been alerted to this EMER already. */
      alert?: boolean,
    ) => {
      if (!lookUp) return sendSignal(body);
      const rid = newRequestId();
      const { lat, lng } = body.place;
      const addressRid = newRequestId();
      return sendThenAddress(
        () => sendSignal(body, rid, keepMs, alert),
        async () => addressOf(await fetchWhere(lat, lng)),
        async (label) => {
          // Deleted with its EMER or search, however late it goes.
          const keepMs = addressKeepMs(body.sig, raisedAt, Date.now());
          if (keepMs != null) await sendSignal({ sig: "address", ref: rid, place: { lat, lng, label } }, addressRid, keepMs);
        },
      );
    },
    [sendSignal],
  );
  // After asking, check every 3 s for 45 s rather than every 15 s, so the
  // answer shows as soon as it's there (B17).
  const locate = useCallback(
    async (to: TeamContact) => {
      await sendSignal({ sig: "locate", to: to.memberId });
      noteEvent("locate");
      for (let i = 1; i <= 15; i++) setTimeout(() => void refreshNow.current(), i * 3000);
    },
    [sendSignal],
  );
  const postEmer = useCallback(
    async (e: { place?: MessagePlace; lookUp?: boolean; onCs?: string; fixAt?: number; text?: string }) => {
      const text = e.text?.trim() ? { text: e.text.trim().slice(0, 140) } : {};
      // This one replaces it (liveEmers): one per person.
      if (e.place && !e.onCs) waitForPosition(null);
      if (e.place)
        return sendAtPosition({
          sig: "emer",
          place: e.place,
          ...(e.onCs ? { onCs: e.onCs } : {}),
          ...(e.fixAt ? { fixAt: e.fixAt } : {}),
          ...text,
        }, !!e.lookUp);
      const rid = newRequestId();
      const waiting = { rid, raisedAt: Date.now(), ...text };
      waitForPosition(waiting);
      try {
        await sendSignal({ sig: "emer", ...text }, rid);
      } catch (err) {
        // Refused, not just unconfirmed: there's no EMER for a position to follow.
        if (!(err instanceof TeamError && err.unsure) && needsPosition.current === waiting) waitForPosition(null);
        throw err;
      }
    },
    [sendAtPosition, sendSignal, waitForPosition],
  );
  const raiseEmer = useCallback(
    (e: Parameters<typeof postEmer>[0]) => {
      const no = ++emerSendNo.current;
      return reportSend(
        () => postEmer(e),
        (s) => {
          if (no === emerSendNo.current) setEmerSend(s);
        },
        !e.place,
      );
    },
    [postEmer],
  );
  // The first position after an EMER that went without one.
  useEffect(() => {
    const w = needsPosition.current;
    if (!fix || !w) return;
    // Never ahead of the EMER itself, or phones would sound it twice. Given up
    // on, this goes in its place; not after a restart, when nobody's waiting.
    const arrived = seenRids.current.has(w.rid);
    if (!arrived && (w === firstWaiting || pending.current.has(w.rid))) return;
    waitForPosition(null);
    const first = signals.find((s) => s.sig === "emer" && s.mine && s.rid === w.rid);
    if (first && signals.some((s) => s.sig === "emer-end" && s.ref === first.id)) return;
    // Gone when the EMER itself is.
    const keepMs = addressKeepMs("emer", w.raisedAt, Date.now());
    if (keepMs == null) return;
    const { rid, raisedAt, ...text } = w;
    sendAtPosition(
      { sig: "emer", ref: rid, place: placeNow(fix.lat, fix.lng), fixAt: fix.timestamp, ...text },
      true,
      raisedAt,
      keepMs,
      !arrived,
    ).then(
      () => notify("EMER: position sent"),
      (err: unknown) => notify(failedText("Position", err, "Tell the team where you are.")),
    );
  }, [fix, signals, sendAtPosition, notify, waitForPosition, firstWaiting]);
  // A position that was on its way when its EMER was stood down: taken back,
  // or an app that doesn't join the two shows it as a live EMER.
  useEffect(() => {
    if (!code) return;
    for (const id of latePositions(signals))
      void deleteMessage(teamKeys(code).teamId, id, me.current.memberId, me.current.token).catch(() => {});
  }, [code, signals]);
  const standDown = useCallback(
    async (ref: string) => {
      // An app that only shows the one with the position ends it too.
      const emer = signals.find((s) => s.id === ref);
      if (emer?.positionId) void sendSignal({ sig: "emer-end", ref: emer.positionId }).catch(() => {});
      // Its position stays here from now on, unless this doesn't go.
      const w = needsPosition.current;
      const held = w && emer?.mine && emer.rid === w.rid ? w : null;
      if (held) waitForPosition(null);
      if (emer?.mine) clearEmerSend();
      try {
        await sendSignal({ sig: "emer-end", ref });
      } catch (err) {
        if (held && !needsPosition.current) waitForPosition(held);
        throw err;
      }
    },
    [sendSignal, signals, waitForPosition, clearEmerSend],
  );
  const respond = useCallback((ref: string) => sendSignal({ sig: "responding", ref }), [sendSignal]);
  const acknowledge = useCallback((id: string) => setAcknowledged((a) => new Set(a).add(id)), []);
  /** "Seen, can't attend": put away here, and shown to the team as "Seen by …" (B7). */
  const markSeen = useCallback(
    (id: string) => {
      setAcknowledged((a) => new Set(a).add(id));
      void sendSignal({ sig: "emer-seen", ref: id }).catch(() => {});
    },
    [sendSignal],
  );
  // Search actions say what happened once confirmed ("Search started"…).
  const confirmed = useCallback((text: string) => {
    setNotices((n) => [{ id: `ok:${Date.now()}`, text, at: Date.now(), kind: "info" }, ...n]);
  }, []);
  const startSearch = useCallback(
    (s: { place: MessagePlace; lookUp?: boolean; r: number; text?: string }) =>
      sendAtPosition({
        sig: "search",
        place: s.place,
        r: s.r,
        ...(s.text?.trim() ? { text: s.text.trim().slice(0, 140) } : {}),
      }, !!s.lookUp).then(() => {
        noteEvent("areaSearch");
        confirmed("Search started");
      }),
    [sendAtPosition, confirmed],
  );
  const joinSearch = useCallback(
    (ref: string) => sendSignal({ sig: "search-join", ref }).then(() => confirmed("You've joined the search")),
    [sendSignal, confirmed],
  );
  const leaveSearch = useCallback(
    (ref: string) =>
      sendSignal({ sig: "search-leave", ref }).then(() => {
        setDeclined((d) => new Set(d).add(ref));
        confirmed("You left the search");
      }),
    [sendSignal, confirmed],
  );
  const endSearch = useCallback(
    (ref: string) => sendSignal({ sig: "search-end", ref }).then(() => confirmed("Search ended")),
    [sendSignal, confirmed],
  );
  const decline = useCallback((id: string) => setDeclined((d) => new Set(d).add(id)), []);
  const retry = useCallback(() => {
    remakeTries.current = 0;
    forceShare.current = true;
    void refreshNow.current();
  }, []);
  const dismissNotice = useCallback((id: string) => setNotices((n) => n.filter((x) => x.id !== id)), []);

  // Answering a Locate: one position, sent once, and the crew is told. Not
  // while signed off or with Locate turned off; at a police station (unless
  // the crew shares there) it says so instead of giving the spot.
  useEffect(() => {
    const due = locatesToAnswer(signals, answered.current);
    if (!due.length || !code) return;
    for (const req of due) {
      answered.current.add(req.id);
      if (signedOff || !allowLocate) continue;
      const f = latest.current.fix;
      if (!f) continue;
      const hide = atPolice && !shareAtPolice;
      void (async () => {
        const label = hide
          ? "At a police station"
          : (addressOf(
              // The address only if it comes quickly: the answer isn't held up for it (B17).
              await Promise.race([fetchWhere(f.lat, f.lng), pauseWithFixes(2000, onTick).then(() => null)]),
            ) ??
            [boroughAt(f.lat, f.lng), `${f.lat.toFixed(5)}, ${f.lng.toFixed(5)}`].filter(Boolean).join(" · "));
        await sendSignal({
          sig: "located",
          to: req.from,
          ref: req.id,
          fixAt: f.timestamp,
          ...(hide ? { station: true } : { place: { lat: f.lat, lng: f.lng, label } }),
        }).catch(() => {});
      })();
      setNotices((n) => [
        { id: req.id, text: `${byLabel(req)} located you. Your position was sent once.`, at: Date.now(), kind: "located" },
        ...n,
      ]);
    }
  }, [signals, code, signedOff, allowLocate, atPolice, shareAtPolice, sendSignal]);

  const emers = useMemo(() => liveEmers(signals, clock), [signals, clock]);
  useEffect(() => {
    inEmer.current = emers.some((e) => e.emer.mine || e.imResponding);
  }, [emers]);
  // Responding counts as seen.
  const seenEmers = useMemo(
    () => new Set([...acknowledged, ...emers.filter((e) => e.imResponding).map((e) => e.emer.id)]),
    [acknowledged, emers],
  );
  const searches = useMemo(
    () =>
      searchStates.map((state) => {
        const tracks = members
          .filter((m) => state.units.includes(m.memberId) && !m.me)
          .map((m) => m.timedTrack ?? []);
        if (state.imIn) tracks.push(myTrack);
        const { pieces, metres } = searchCoverage(state.search, tracks, clock);
        return { ...state, pieces, coverage: metres };
      }),
    [searchStates, members, myTrack, clock],
  );
  // The most each search has had driven: its total never goes down as old
  // points drop off the shared drives (B10).
  // Updated while rendering, only when a total has grown (as atPolice is, above).
  const [mostDriven, setMostDriven] = useState<Record<string, number>>({});
  let grown: Record<string, number> | null = null;
  for (const s of searches) {
    const total = s.coverage.fresh + s.coverage.recent + s.coverage.old;
    if (total > ((grown ?? mostDriven)[s.search.id] ?? 0)) grown = { ...(grown ?? mostDriven), [s.search.id]: total };
  }
  if (grown) setMostDriven(grown);
  const searchesShown = useMemo(
    () =>
      searches.map((s) => ({ ...s, coverageLine: coverageSummary(s.coverage, mostDriven[s.search.id] ?? 0).text })),
    [searches, mostDriven],
  );
  const locates = useMemo(() => myLocates(signals, clock), [signals, clock]);
  const located = useMemo(() => locatedForMe(signals), [signals]);
  const unread = useMemo(() => messages.filter((m) => !m.mine && !dismissed.has(m.id)), [messages, dismissed]);
  // Colleagues on the map, aged on the running clock (finding 13): an old position says how old.
  const mapPoints = useMemo(() => teamPoints(members, clock), [members, clock]);
  // Colleagues' cautions on the maps too, in amber.
  const pointsWithCautions = useMemo(
    () => ({
      ...mapPoints,
      features: [
        ...signalFeatures(
          emers,
          searches.map((s) => ({ state: s, pieces: s.pieces })),
        ),
        ...mapPoints.features,
        ...cautionPoints(messages),
      ],
    }),
    [mapPoints, messages, emers, searches],
  );

  const value = useMemo(
    () => ({
      code: code ? formatCode(code) : null,
      signAs: signature(callsign, standing.active ? ownName : "").cs,
      sharing: { share: sharing.share, why: sharing.why },
      policy,
      setPolicy,
      batterySaver,
      setBatterySaver,
      shareAtPolice,
      setShareAtPolice,
      signedOff,
      onDuty,
      setSignedOff,
      teamEnded,
      retry,
      allowLocate,
      setAllowLocate,
      noticeChoices,
      setNoticeChoice,
      locate,
      locates,
      located,
      notices,
      dismissNotice,
      notify,
      emers,
      raiseEmer,
      emerSend,
      clearEmerSend,
      standDown,
      respond,
      acknowledged: seenEmers,
      acknowledge,
      searches: searchesShown,
      markSeen,
      startSearch,
      joinSearch,
      leaveSearch,
      endSearch,
      declined,
      decline,
      status,
      members,
      expiresAt,
      mapPoints: pointsWithCautions,
      contacts,
      messages,
      unread,
      send,
      receipts,
      confirmReceived,
      receivedByMe,
      withdraw,
      dismiss,
      block,
      lead,
      phones,
      unknownPhones,
      changeCode,
      create,
      join,
      leave,
      standing: standing.state,
      online,
      ...standing.actions,
    }),
    [
      callsign, ownName, standing.active,
      contacts,
      pointsWithCautions,
      messages,
      unread,
      send,
      receipts,
      confirmReceived,
      receivedByMe,
      withdraw,
      dismiss,
      block,
      code,
      status,
      members,
      expiresAt,
      lead,
      phones,
      unknownPhones,
      changeCode,
      create,
      join,
      leave,
      sharing.share,
      sharing.why,
      standing.state,
      standing.actions,
      online,
      policy,
      setPolicy,
      batterySaver,
      setBatterySaver,
      shareAtPolice,
      setShareAtPolice,
      signedOff,
      onDuty,
      setSignedOff,
      teamEnded,
      retry,
      allowLocate,
      setAllowLocate,
      noticeChoices,
      setNoticeChoice,
      locate,
      locates,
      located,
      notices,
      dismissNotice,
      notify,
      emers,
      raiseEmer,
      emerSend,
      clearEmerSend,
      standDown,
      respond,
      seenEmers,
      acknowledge,
      searchesShown,
      markSeen,
      startSearch,
      joinSearch,
      leaveSearch,
      endSearch,
      declined,
      decline,
    ],
  );
  return <TeamContext.Provider value={value}>{children}</TeamContext.Provider>;
}

function toMember(memberId: string, raw: unknown, me: boolean): TeamMember | null {
  const s = raw as Partial<Shared> | null;
  if (!s || s.v !== 1 || !Array.isArray(s.p) || typeof s.t !== "number") return null;
  const [lat, lng] = s.p;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  return {
    memberId,
    callsign: String(s.cs ?? "").slice(0, 20),
    ...readName(s),
    lat,
    lng,
    heading: typeof s.h === "number" ? s.h : null,
    at: s.t,
    accuracy: typeof s.a === "number" ? s.a : null,
    track: decodeTrack(s.tr),
    timedTrack: withTimes(decodeTrack(s.tr), (s as { tt?: unknown }).tt, s.t),
    me,
  };
}

export function useTeam(): TeamValue {
  const ctx = useContext(TeamContext);
  if (!ctx) throw new Error("useTeam must be used inside TeamProvider");
  return ctx;
}

function teamPoints(members: TeamMember[], now: number): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: asVehicles(
      members.filter((m) => now - m.at < 30 * 60_000),
      distanceM,
    )
      .map((m) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [m.lng, m.lat] },
        // A rough position says so on the map, and is drawn faint.
        properties: {
          id: m.memberId,
          name: [m.label, roughFix(m.accuracy) ? accuracyText(m.accuracy!) : "", ageText(now - m.at)]
            .filter(Boolean)
            .join(" "),
          rough: roughFix(m.accuracy),
        },
      })),
  };
}

/** Cautions as amber points on the maps, labelled with their note. */
function cautionPoints(messages: readonly TeamMessage[]): GeoJSON.Feature[] {
  return messages
    .filter((m) => m.kind === "caution" && m.place)
    .map((m) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [m.place!.lng, m.place!.lat] },
      properties: { id: `msg:${m.id}`, name: `⚠ ${(m.text || "Caution").slice(0, 28)}`, caution: true },
    }));
}

/** Further off than this, a colleague's position is shown as rough. */
const ROUGH_M = 250;
export const roughFix = (accuracy: number | null) => accuracy != null && accuracy > ROUGH_M;

/** "±40 m", "±13 km". */
export function accuracyText(m: number): string {
  return m < 1000 ? `±${Math.round(m)} m` : `±${Math.round(m / 1000)} km`;
}

/** A set of ids kept in a setting (at most the last 100). */
function loadIds(key: string): ReadonlySet<string> {
  return new Set(parseIds(store.getSetting(key)));
}
function parseIds(text: string | null): string[] {
  try {
    const raw = JSON.parse(text || "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}
function saveIds(key: string, ids: ReadonlySet<string>) {
  store.setSetting(key, JSON.stringify([...ids].slice(-100)));
}

const DISMISSED_KEY = "teamDismissed";
/** Message ids put away; more than a day's worth would be old (messages last 12 hours). */
const DISMISSED_MAX = 300;

function loadDismissed(): ReadonlySet<string> {
  try {
    const ids = JSON.parse(store.getSetting(DISMISSED_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function saveDismissed(ids: ReadonlySet<string>) {
  try {
    store.setSetting(DISMISSED_KEY, JSON.stringify([...ids].slice(-DISMISSED_MAX)));
  } catch {
    // Storage blocked: they're put away for this visit only.
  }
}

const ANNOUNCED_KEY = "teamAnnounced";
/** Ids kept: the server keeps 200 messages a team at most. */
const ANNOUNCED_MAX = 300;

function loadAnnounced(): string[] {
  if (!getSecret("teamCode")) return [];
  try {
    const raw: unknown = JSON.parse(store.getSetting(ANNOUNCED_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function saveAnnounced(ids: ReadonlySet<string>) {
  try {
    store.setSetting(ANNOUNCED_KEY, JSON.stringify([...ids].slice(-ANNOUNCED_MAX)));
  } catch {
    // Kept for this launch only.
  }
}

const MESSAGES_KEPT_KEY = "teamMessagesKept";
/** At most this many kept (the server keeps up to 200 a team, most of them short-lived signals). */
const MESSAGES_KEPT_MAX = 100;

/** Team messages as they came (still sealed), kept on the phone until they run out. */
function keepMessages(list: readonly SealedMessage[]) {
  try {
    store.setSetting(MESSAGES_KEPT_KEY, JSON.stringify(list.slice(0, MESSAGES_KEPT_MAX)));
  } catch {
    // Kept next time.
  }
}

function keptMessages(): SealedMessage[] {
  try {
    const raw: unknown = JSON.parse(store.getSetting(MESSAGES_KEPT_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (m): m is SealedMessage =>
        !!m &&
        typeof m.id === "string" &&
        typeof m.from === "string" &&
        typeof m.blob === "string" &&
        typeof m.at === "number" &&
        typeof m.expiresAt === "number" &&
        m.expiresAt > Date.now(),
    );
  } catch {
    return [];
  }
}
