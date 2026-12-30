// Locate, EMER and area searches on screen (the rules are in team/signals.ts):
// - TeamSafetySection: in the Team section on Session.
// - EmerButton: on Session. Tap for the choices; press and hold 2 s to raise one on yourself.
// - EmerSheet: on me, on a callsign or on a place, sent with a 2-second hold.
// - TeamAlerts: over every screen: the EMER alert, the red bar while one is
//   live, "located you", Locate answers and area-search invitations.
// None of this replaces the radio: the terms say so, and the screens say what may not arrive.
import { router } from "expo-router";
import { useEffect, useState } from "react";
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  Vibration,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { formatDistance } from "../format";
import { distanceM } from "../geo";
import { useLocation } from "../location/LocationProvider";
import type { MessagePlace } from "../team/messages";
import { placeNow } from "../team/placeNow";
import { emerBlocked, emerHeadline, emerPlaceText, FRESHNESS_TEXT, SEARCH_RADII, type EmerState } from "../team/signals";
import { ALREADY_ASKING, locateRow } from "../team/locateRow";
import { EMER_UNCONFIRMED, failedText, UnconfirmedError } from "../team/sendOnce";
import { useSession } from "../session/SessionProvider";
import { store } from "../storage/store";
import { useTeam } from "../team/TeamProvider";
import {
  openStandDown,
  STAND_DOWN_YES,
  standDownQuestion,
  standDownTarget,
  type StandDownConfirm,
} from "../team/standDown";
import { colors, fonts } from "../theme";
import { useColors, useTextStyles } from "../textSize";
import { Button } from "./Button";
import { byLabel, whoLabel } from "../team/names";
import { useNoTextSelect } from "./noSelect";
import { ago, useNow } from "./TeamSection";

/** Opens Search with a route to a place (both routes, blue light too when it's on). */
export function routeTo(place: MessagePlace, from: string, note?: string) {
  router.navigate({
    pathname: "/search",
    params: {
      lat: String(place.lat),
      lng: String(place.lng),
      title: place.label || "EMER",
      from,
      ...(note ? { note } : {}),
    },
  });
}

const MAY_MISS = "It may not reach a phone that has BlueRoute closed.";
/** Lists longer than this start folded: a team can have many callsigns (4 Dec). */
export const FOLD_OVER = 3;

/** A heading that folds a list away, with how many are in it. */
export function Fold({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  const styles = useTextStyles(baseStyles);
  const [open, setOpen] = useState(count <= FOLD_OVER);
  return (
    <View style={styles.block}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}, ${count}`}
        onPress={() => setOpen(!open)}
        style={styles.foldHead}
      >
        <Text style={[styles.label, styles.flex]}>
          {title} ({count})
        </Text>
        <Text style={styles.foldChevron}>{open ? "▾" : "▸"}</Text>
      </Pressable>
      {open && children}
    </View>
  );
}

// ---------- Hold to send ----------

/** A red button that sends only after being held for 2 seconds, so it can't go off in a pocket. */
export function HoldToSend({ label, onSend, disabled }: { label: string; onSend: () => void; disabled?: boolean }) {
  const styles = useTextStyles(baseStyles);
  const progress = useState(() => new Animated.Value(0))[0];
  const [holding, setHolding] = useState(false);
  const noSelect = useNoTextSelect();
  const start = () => {
    if (disabled) return;
    setHolding(true);
    Animated.timing(progress, { toValue: 1, duration: 2000, useNativeDriver: false }).start();
  };
  const stop = () => {
    setHolding(false);
    progress.stopAnimation();
    progress.setValue(0);
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: press and hold for 2 seconds`}
      accessibilityState={{ disabled: !!disabled }}
      onPressIn={start}
      onPressOut={stop}
      delayLongPress={2000}
      onLongPress={() => {
        stop();
        if (!disabled) onSend();
      }}
      ref={noSelect}
      style={[styles.hold, disabled && styles.disabled]}
    >
      <Animated.View
        style={[styles.holdFill, { width: progress.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }]}
      />
      <Text style={styles.holdText} selectable={false}>
        {holding ? "Keep holding…" : label}
      </Text>
    </Pressable>
  );
}

// ---------- EMER on Session ----------

const NO_POSITION_SENT = "EMER sent. Your position follows when there’s GPS.";

export function EmerButton() {
  const styles = useTextStyles(baseStyles);
  const team = useTeam();
  const { fix } = useLocation();
  const [open, setOpen] = useState(false);
  const blocked = emerBlocked(!!team.code, team.signAs);
  const [said, setSaid] = useState<{ text: string; blocked: string | null } | null>(null);
  const setQuick = (text: string) => setSaid({ text, blocked });
  // Gone once it no longer applies: a team joined, say.
  const quick = said?.blocked === blocked ? said.text : null;
  const noSelect = useNoTextSelect();
  const progress = useState(() => new Animated.Value(0))[0];
  const quickSend = async () => {
    if (blocked) return setQuick(`Not sent. ${blocked}.`);
    try {
      if (!fix) {
        await team.raiseEmer({});
        return setQuick(NO_POSITION_SENT);
      }
      await team.raiseEmer({ place: placeNow(fix.lat, fix.lng), lookUp: true, onCs: undefined, fixAt: fix.timestamp });
      setQuick("EMER sent on your position.");
    } catch (e) {
      const trying = { text: (e as Error).message, blocked };
      setSaid(trying);
      // Still being tried: how it ended goes in its place, unless something else has.
      if (e instanceof UnconfirmedError)
        void e.outcome.then((arrived) =>
          setSaid((s) => (s === trying ? { text: arrived ? "EMER sent." : `${EMER_UNCONFIRMED}.`, blocked } : s)),
        );
    }
  };
  return (
    <View style={styles.emerWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          blocked
            ? `EMER. ${blocked}`
            : "EMER: send an emergency location to the team. Tap for choices; press and hold 2 seconds to send on your own position."
        }
        onPress={() => (blocked ? setQuick(`Not sent. ${blocked}.`) : setOpen(true))}
        onPressIn={() => Animated.timing(progress, { toValue: 1, duration: 2000, useNativeDriver: false }).start()}
        onPressOut={() => {
          progress.stopAnimation();
          progress.setValue(0);
        }}
        delayLongPress={2000}
        onLongPress={() => void quickSend()}
        ref={noSelect}
        style={[styles.emerButton, blocked && styles.emerButtonOff]}
      >
        <Animated.View
          style={[
            styles.holdFill,
            { width: progress.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) },
          ]}
        />
        <Text style={[styles.emerTitle, blocked && styles.emerTextOff]} selectable={false}>
          EMER
        </Text>
        <Text style={[styles.emerSub, blocked && styles.emerSubOff]} selectable={false}>
          {blocked ?? "Tap for choices · hold 2 s to send on you"}
        </Text>
      </Pressable>
      {quick && (
        <Text style={blocked ? styles.warn : styles.status} accessibilityRole="alert">
          {quick}
        </Text>
      )}
      {open && <EmerSheet onClose={() => setOpen(false)} />}
    </View>
  );
}

type On = "me" | "callsign" | "place";

export function EmerSheet({ place, onClose }: { place?: MessagePlace; onClose: () => void }) {
  const styles = useTextStyles(baseStyles);
  const palette = useColors();
  const team = useTeam();
  const blocked = emerBlocked(!!team.code, team.signAs);
  const { fix } = useLocation();
  const now = useNow();
  const [on, setOn] = useState<On>(place ? "place" : "me");
  const [who, setWho] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [state, setState] = useState<{ status: "idle" | "sending" | "sent" | "error"; error?: string; note?: string }>({
    status: "idle",
  });
  const others = team.members.filter((m) => !m.me && m.callsign && m.callsign !== "No callsign");
  const picked = others.find((m) => m.memberId === who);
  const ready =
    !blocked &&
    state.status !== "sending" &&
    state.status !== "sent" &&
    (on === "me" || (on === "callsign" ? !!picked : !!place));
  const send = async () => {
    setState({ status: "sending" });
    try {
      if (on === "me" && fix) {
        await team.raiseEmer({ place: placeNow(fix.lat, fix.lng), lookUp: true, fixAt: fix.timestamp, text });
      } else if (on === "me") {
        await team.raiseEmer({ text });
        // Left open: they need to read it.
        return setState({ status: "sent", note: NO_POSITION_SENT });
      } else if (on === "callsign" && picked) {
        await team.raiseEmer({
          place: placeNow(picked.lat, picked.lng),
          lookUp: true,
          onCs: picked.callsign,
          fixAt: picked.at,
          text,
        });
      } else if (place) {
        await team.raiseEmer({ place, text });
      }
      setState({ status: "sent" });
      setTimeout(onClose, 1500);
    } catch (e) {
      const trying = { status: "error" as const, error: (e as Error).message };
      setState(trying);
      if (e instanceof UnconfirmedError)
        void e.outcome.then((arrived) =>
          setState((s) => (s === trying ? (arrived ? { status: "sent" } : { status: "error", error: `${EMER_UNCONFIRMED}.` }) : s)),
        );
    }
  };
  const option = (id: On, title: string, meta: string, disabled = false) => (
    <Pressable
      key={id}
      accessibilityRole="radio"
      accessibilityState={{ checked: on === id, disabled }}
      onPress={() => !disabled && setOn(id)}
      style={[styles.option, on === id && styles.optionOn, disabled && styles.disabled]}
    >
      <Text style={styles.optionTitle}>{title}</Text>
      <Text style={styles.meta}>{meta}</Text>
    </Pressable>
  );
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <ScrollView style={styles.sheet} contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
          <Text style={styles.sheetTitle}>Send EMER to the team</Text>
          <Text style={styles.meta}>
            Sends the team an alert and a route. {MAY_MISS}
          </Text>
          {blocked && <Text style={styles.warn}>{blocked}.</Text>}
          {option("me", "On me", fix ? "Your position now" : "No position yet: it follows")}
          {option(
            "callsign",
            "On a callsign",
            others.length ? "Their last shared position" : "Nobody in the team is sharing a position",
            others.length === 0,
          )}
          {on === "callsign" && (
            <View style={styles.chips}>
              {others.map((m) => {
                const sel = who === m.memberId;
                return (
                  <Pressable
                    key={m.memberId}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: sel }}
                    onPress={() => setWho(m.memberId)}
                    style={[styles.chip, sel && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, sel && styles.chipTextOn]}>
                      {whoLabel(m)} · {ago(now - m.at)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          {option(
            "place",
            "On a place",
            place ? place.label : "Pick the place in Search or on the map, then Send to team → EMER",
            !place,
          )}
          <TextInput
            accessibilityLabel="Note (optional)"
            value={text}
            onChangeText={setText}
            placeholder="Optional note, e.g. 2 suspects, officer injured"
            placeholderTextColor={palette.muted}
            maxLength={140}
            style={styles.input}
          />
          {state.status === "sent" ? (
            <Text style={styles.sent}>{state.note ?? "EMER sent to the team."}</Text>
          ) : (
            <HoldToSend
              label={state.status === "sending" ? "Sending…" : "Hold 2 seconds to send EMER"}
              onSend={() => void send()}
              disabled={!ready}
            />
          )}
          {state.error && <Text style={styles.warn}>{state.error}</Text>}
          <Button label={state.status === "sent" ? "Close" : "Cancel"} onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}

// ---------- In the Team section ----------

export function TeamSafetySection() {
  const styles = useTextStyles(baseStyles);
  const team = useTeam();
  const { fix } = useLocation();
  const now = useNow();
  const [error, setError] = useState<string | null>(null);
  const [radius, setRadius] = useState<number>(600);
  const [name, setName] = useState("");
  const [starting, setStarting] = useState(false);
  // While a search is being started: the button is off, so one tap is one search (H1).
  const [startingSending, setStartingSending] = useState(false);
  const palette = useColors();
  const run = (p: Promise<unknown>) => void p.then(() => setError(null)).catch((e: Error) => setError(e.message));
  const people = team.contacts.filter((c) => !c.me && c.callsign && c.callsign !== "No callsign");
  const [standConfirm, setStandConfirm] = useState<StandDownConfirm | null>(null);
  const [confirmSearch, setConfirmSearch] = useState<string | null>(null);
  const standTarget = standDownTarget(standConfirm, team.emers);
  const lastLocate = (memberId: string) => team.locates.find((l) => l.request.to === memberId);
  return (
    <View style={styles.block}>
      {team.emers.length > 0 && (
        <View style={styles.block}>
          <Text style={styles.label}>EMER live</Text>
          {/* One confirm, naming its EMER; it closes if the list changes (H2). */}
          {standTarget && (
            <View style={[styles.card, styles.confirmCard]} accessibilityRole="alert">
              <Text style={styles.callsign}>{standDownQuestion(standTarget)}</Text>
              <View style={styles.buttons}>
                <Button
                  label={STAND_DOWN_YES}
                  variant="danger"
                  onPress={() => {
                    const id = standTarget.emer.id;
                    setStandConfirm(null);
                    void team.standDown(id).catch((x: Error) => setError(x.message));
                  }}
                />
                <Button label="No" onPress={() => setStandConfirm(null)} />
              </View>
            </View>
          )}
          {team.emers.map((e) => (
            <EmerRow
              key={e.emer.id}
              e={e}
              now={now}
              onError={setError}
              onStandDown={() => setStandConfirm(openStandDown(e.emer.id, team.emers))}
            />
          ))}
        </View>
      )}

      <Fold title="Locate" count={people.length}>
        <Text style={styles.meta}>
          Asks a colleague’s phone where it is now, whatever their sharing setting. They’re told. Needs BlueRoute open
          or signed on.
        </Text>
        {people.length === 0 ? (
          <Text style={styles.meta}>Nobody else in the team yet.</Text>
        ) : (
          people.map((c) => {
            const l = lastLocate(c.memberId);
            const answer = l?.answer;
            const row = locateRow(l, c, now, (a) =>
              a.station
                ? `At a police station · ${ago(now - (a.fixAt ?? a.at))}`
                : `${a.place?.label || "Position"} · ${
                    fix && a.place ? `${formatDistance(distanceM(fix, a.place))} · ` : ""
                  }${ago(now - (a.fixAt ?? a.at))}`,
            );
            return (
              <View key={c.memberId} style={styles.row}>
                <View style={styles.rowText}>
                  <Text style={styles.callsign}>{whoLabel(c)}</Text>
                  {row.text && <Text style={row.tone === "warn" ? styles.warn : styles.meta}>{row.text}</Text>}
                </View>
                {answer?.place ? (
                  <Button
                    label="Show"
                    onPress={() => routeTo(answer.place!, `located-${answer.id}`, `${whoLabel(c)} located`)}
                  />
                ) : null}
                {!c.signedOff && (
                  <Button
                    label={row.button}
                    variant={row.canLocate ? "primary" : "secondary"}
                    accessibilityLabel={row.canLocate ? `Locate ${whoLabel(c)}` : `${ALREADY_ASKING} ${whoLabel(c)}`}
                    onPress={() => (row.canLocate ? run(team.locate(c)) : setError(ALREADY_ASKING))}
                  />
                )}
              </View>
            );
          })
        )}
      </Fold>

      <Text style={styles.label}>Area search</Text>
      {team.searches.map((s) => (
        <View key={s.search.id} style={styles.card}>
          <Text style={styles.callsign}>
            {s.search.text || `Area search near ${s.search.place?.label || "here"}`}
          </Text>
          <Text style={styles.meta}>
            {s.search.place?.label} · {s.search.r ?? 600} m · started by {byLabel(s.search)} {ago(now - s.search.at)}
          </Text>
          <Text style={styles.meta}>
            {unitsText(s.units, s.search, team.contacts, team.members)} · {s.coverageLine}
          </Text>
          <View style={styles.legend}>
            {(["fresh", "recent", "old"] as const).map((f) => (
              <Text key={f} style={styles.small}>
                <Text style={{ color: f === "fresh" ? "#3ccf8e" : f === "recent" ? "#ffb627" : "#b9822a" }}>━ </Text>
                {FRESHNESS_TEXT[f]}
              </Text>
            ))}
          </View>
          <View style={styles.buttons}>
            <Button label="Show on map" onPress={() => routeTo(s.search.place!, `search-${s.search.id}`)} />
            {s.imIn ? (
              // End or leave asks first (UX24), and says what happened.
              confirmSearch === s.search.id ? (
                <>
                  <Button
                    label={s.search.mine ? "Yes, end it for everyone" : "Yes, leave"}
                    variant="danger"
                    onPress={() => {
                      setConfirmSearch(null);
                      run(s.search.mine ? team.endSearch(s.search.id) : team.leaveSearch(s.search.id));
                    }}
                  />
                  <Button label="No" onPress={() => setConfirmSearch(null)} />
                </>
              ) : (
                <Button
                  label={s.search.mine ? "End search…" : "Leave…"}
                  variant={s.search.mine ? "danger" : "secondary"}
                  onPress={() => setConfirmSearch(s.search.id)}
                />
              )
            ) : team.signedOff ? (
              // A signed-off phone shares nothing, so it can't search (B13).
              <Button label="Sign on to join" onPress={() => setError("Sign on (top of Session) to join the search.")} />
            ) : (
              <Button label="Join search" variant="primary" onPress={() => run(team.joinSearch(s.search.id))} />
            )}
          </View>
        </View>
      ))}
      {starting ? (
        <View style={styles.card}>
          <Text style={styles.meta}>
            Centred on you. Units who join share their position.
          </Text>
          <TextInput
            accessibilityLabel="What's being searched for"
            value={name}
            onChangeText={setName}
            placeholder="e.g. Shoplifter, grey hoodie"
            placeholderTextColor={palette.muted}
            maxLength={140}
            style={styles.input}
          />
          <View style={styles.chips}>
            {SEARCH_RADII.map((r) => (
              <Pressable
                key={r}
                accessibilityRole="radio"
                accessibilityState={{ checked: radius === r }}
                onPress={() => setRadius(r)}
                style={[styles.chip, radius === r && styles.chipOn]}
              >
                <Text style={[styles.chipText, radius === r && styles.chipTextOn]}>
                  {r < 1000 ? `${r} m` : `${r / 1000} km`}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.buttons}>
            <Button
              label={startingSending ? "Starting…" : "Start and invite the team"}
              variant="primary"
              onPress={() => {
                if (startingSending) return;
                if (!fix) {
                  setError("No position yet. Pick a place instead: Search → Send to team.");
                  return;
                }
                setStartingSending(true);
                const done = () => {
                  setStartingSending(false);
                  setStarting(false);
                  setName("");
                };
                void team
                  .startSearch({ place: placeNow(fix.lat, fix.lng), lookUp: true, r: radius, text: name })
                  .then(() => {
                    done();
                    setError(null);
                  })
                  .catch((e: Error & { unsure?: boolean }) => {
                    // Unconfirmed: the form closes and the outcome follows; a real failure keeps it open.
                    if (e.unsure) done();
                    else setStartingSending(false);
                    setError(e.message);
                  });
              }}
            />
            <Button label="Cancel" onPress={() => setStarting(false)} />
          </View>
        </View>
      ) : (
        <Button label="Start an area search here" onPress={() => setStarting(true)} />
      )}
      {error && <Text style={styles.warn}>{error}</Text>}
    </View>
  );
}

function EmerRow({
  e,
  now,
  onError,
  onStandDown,
}: {
  e: EmerState;
  now: number;
  onError: (m: string) => void;
  onStandDown: () => void;
}) {
  const styles = useTextStyles(baseStyles);
  const team = useTeam();
  return (
    <View style={[styles.card, styles.emerCard]}>
      <Text style={styles.emerCardTitle}>EMER {e.who}</Text>
      <Text style={styles.metaLight}>
        {emerPlaceText(e.emer)} · raised by {byLabel(e.emer)} {ago(now - e.emer.at)}
        {e.emer.text ? ` · “${e.emer.text}”` : ""}
      </Text>
      <Text style={styles.metaLight}>
        {e.responders.length ? `Responding: ${e.responders.join(", ")}` : "Nobody responding yet"}
      </Text>
      {e.seenBy.length > 0 && <Text style={styles.metaLight}>Seen by {e.seenBy.join(", ")}</Text>}
      <View style={styles.buttons}>
        {aboutMe(e, team.signAs) ? (
          // Their own EMER: no route to themselves (UX18).
          <>
            <Text style={styles.metaLight}>Colleagues have been told.</Text>
            <Button label="I’m OK, stand down" variant="primary" onPress={onStandDown} />
          </>
        ) : (
          <>
            <Button
              label={e.imResponding && e.emer.place ? "Route there" : "Respond"}
              variant="primary"
              onPress={() => {
                if (!e.imResponding) void team.respond(e.emer.id).catch((x: Error) => onError(x.message));
                if (e.emer.place) routeTo(e.emer.place, `emer-${e.emer.id}`, `EMER ${e.who}`);
              }}
            />
            <Button label="Stand down…" onPress={onStandDown} />
          </>
        )}
      </View>
    </View>
  );
}

/**
 * How many units are searching: only phones still in the team (not stale or
 * gone), and those outside the circle said separately (B8).
 */
function unitsText(
  units: readonly string[],
  search: { place?: { lat: number; lng: number }; r?: number },
  contacts: readonly { memberId: string; me: boolean }[],
  members: readonly { memberId: string; lat: number; lng: number }[],
): string {
  const here = units.filter((u) => contacts.some((c) => c.memberId === u));
  const outside = search.place
    ? here.filter((u) => {
        const m = members.find((x) => x.memberId === u);
        return m ? distanceM(m, search.place!) > (search.r ?? 600) : false;
      }).length
    : 0;
  const n = here.length;
  return `${n} unit${n === 1 ? "" : "s"} searching${outside ? ` (${outside} not inside the area yet)` : ""}`;
}

/** The EMER is about this phone's crew: raised on them, or by them on themselves (UX18). */
function aboutMe(e: EmerState, callsign: string): boolean {
  const mine = callsign.trim().toUpperCase();
  if (!mine) return e.emer.mine && !e.emer.onCs;
  // Raised by a named person on themselves: theirs alone. Others on their callsign may be apart from them, and can respond.
  if (e.emer.n && !e.emer.onCs) return e.emer.mine;
  return e.who.trim().toUpperCase() === mine || (e.emer.mine && !e.emer.onCs);
}

const SEEN_LOCATED_KEY = "locatedSeen";
function loadSeenLocated(): ReadonlySet<string> {
  try {
    const raw = JSON.parse(store.getSetting(SEEN_LOCATED_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}
function saveSeenLocated(ids: ReadonlySet<string>) {
  store.setSetting(SEEN_LOCATED_KEY, JSON.stringify([...ids].slice(-100)));
}

// ---------- Over every screen ----------

export function TeamAlerts() {
  const styles = useTextStyles(baseStyles);
  const insets = useSafeAreaInsets();
  const team = useTeam();
  const { fix } = useLocation();
  const now = useNow();
  // The alert's stand-down confirm, for the EMER it was opened on only (H2).
  const [confirmStand, setConfirmStand] = useState<string | null>(null);
  // Locate answers shown, kept on the phone: none replays after a reload (B11).
  const [seenLocated, setSeenLocatedState] = useState<ReadonlySet<string>>(() => loadSeenLocated());
  const setSeenLocated = (f: (s: ReadonlySet<string>) => ReadonlySet<string>) =>
    setSeenLocatedState((s) => {
      const next = f(s);
      saveSeenLocated(next);
      return next;
    });
  // Tapping the red bar opens the alert again (yours too).
  const [reopened, setReopened] = useState<string | null>(null);
  const alert =
    team.emers.find((e) => e.emer.id === reopened) ??
    team.emers.find((e) => !e.emer.mine && !team.acknowledged.has(e.emer.id));
  const alsoNew = alert
    ? team.emers.filter((e) => e.emer.id !== alert.emer.id && !e.emer.mine && !team.acknowledged.has(e.emer.id))
    : [];
  const close = (id: string) => {
    team.acknowledge(id);
    setReopened(null);
  };
  const live = team.emers[0];

  // The phone buzzes until the alert is answered.
  useEffect(() => {
    if (!alert || alert.emer.id === reopened || Platform.OS === "web") return;
    Vibration.vibrate([0, 600, 400, 600, 400], true);
    return () => Vibration.cancel();
  }, [alert, reopened]);

  // "Located you" goes by itself after a while.
  const notice = team.notices[0];
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => team.dismissNotice(notice.id), 10_000);
    return () => clearTimeout(t);
  }, [notice, team]);

  const answer = team.located.find((l) => !seenLocated.has(l.id) && now - l.at < 5 * 60_000);
  // One toast per answer, gone by itself after 10 s (B11).
  const answerId = answer?.id;
  useEffect(() => {
    if (!answerId) return;
    const t = setTimeout(() => {
      setSeenLocatedState((s) => {
        const next = new Set(s).add(answerId);
        saveSeenLocated(next);
        return next;
      });
    }, 10_000);
    return () => clearTimeout(t);
  }, [answerId]);
  const invite = team.searches.find((s) => !s.imIn && !s.search.mine && !team.declined.has(s.search.id));

  return (
    <>
      {alert && (
        <Modal transparent={false} animationType="fade" onRequestClose={() => close(alert.emer.id)}>
          <FlashingBackground>
            <ScrollView contentContainerStyle={[styles.alertBody, { paddingTop: insets.top + 24 }]}>
              <Text style={styles.alertTitle} accessibilityRole="header">
                EMER
              </Text>
              <Text style={styles.alertHeadline}>{emerHeadline(alert)}</Text>
              <Text style={styles.alertText}>{emerPlaceText(alert.emer)}</Text>
              <Text style={styles.alertMeta}>
                {[
                  fix && alert.emer.place ? formatDistance(distanceM(fix, alert.emer.place)) : null,
                  `raised by ${byLabel(alert.emer)} ${ago(now - alert.emer.at)}`,
                  alert.emer.onCs && alert.emer.fixAt ? `their position from ${ago(now - alert.emer.fixAt)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {alert.emer.text ? <Text style={styles.alertText}>“{alert.emer.text}”</Text> : null}
              {alert.responders.length > 0 && (
                <Text style={styles.alertMeta}>Responding: {alert.responders.join(", ")}</Text>
              )}
              {alert.seenBy.length > 0 && <Text style={styles.alertMeta}>Seen by {alert.seenBy.join(", ")}</Text>}
              {/* Several new at once: listed here, one tap each, not one alert after another (UX23). */}
              {alsoNew.length > 0 && (
                <View style={styles.block}>
                  <Text style={styles.alertText}>Also new:</Text>
                  {alsoNew.map((e) => (
                    <Pressable
                      key={e.emer.id}
                      accessibilityRole="button"
                      onPress={() => setReopened(e.emer.id)}
                      style={styles.alertSecondary}
                    >
                      <Text style={styles.alertSecondaryText}>
                        EMER {e.who} · {emerPlaceText(e.emer)} ›
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {aboutMe(alert, team.signAs) ? (
                // Their own EMER (reopened from the pill): no route to themselves (UX18).
                <>
                  <Text style={styles.alertText}>Colleagues have been told.</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setConfirmStand(alert.emer.id)}
                    style={styles.alertPrimary}
                  >
                    <Text style={styles.alertPrimaryText}>I’m OK, stand down</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={() => close(alert.emer.id)} style={styles.alertSecondary}>
                    <Text style={styles.alertSecondaryText}>Close</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      close(alert.emer.id);
                      void team
                        .respond(alert.emer.id)
                        .catch((x: unknown) => team.notify(failedText("Responding", x, "")));
                      if (alert.emer.place) routeTo(alert.emer.place, `emer-${alert.emer.id}`, `EMER ${alert.who}`);
                    }}
                    style={styles.alertPrimary}
                  >
                    <Text style={styles.alertPrimaryText}>{alert.emer.place ? "Respond: route there" : "Respond"}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      team.markSeen(alert.emer.id);
                      setReopened(null);
                    }}
                    style={styles.alertSecondary}
                  >
                    <Text style={styles.alertSecondaryText}>Seen, can’t attend</Text>
                  </Pressable>
                </>
              )}
              {confirmStand === alert.emer.id ? (
                <View style={styles.block}>
                  <Text style={styles.alertText}>{standDownQuestion(alert)}</Text>
                  <View style={styles.buttons}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        const id = alert.emer.id;
                        close(id);
                        setConfirmStand(null);
                        void team
                          .standDown(id)
                          .catch((x: unknown) =>
                            team.notify(
                              failedText("Stand-down", x, "Stand down again from the Team list."),
                            ),
                          );
                      }}
                      style={[styles.alertSecondary, styles.flex]}
                    >
                      <Text style={styles.alertSecondaryText}>{STAND_DOWN_YES}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setConfirmStand(null)}
                      style={[styles.alertSecondary, styles.flex]}
                    >
                      <Text style={styles.alertSecondaryText}>No</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConfirmStand(alert.emer.id)}
                  style={styles.alertSecondary}
                >
                  <Text style={styles.alertSecondaryText}>Stand down EMER…</Text>
                </Pressable>
              )}
            </ScrollView>
          </FlashingBackground>
        </Modal>
      )}

      {/* While an EMER is live: a small red pill, below Search's box, that opens it again. */}
      {live && !alert && (
        // Left, below the header: clear of Sign off and the search box (UX19).
        <View pointerEvents="box-none" style={[styles.pillWrap, { top: insets.top + 68 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`EMER live: ${emerHeadline(live)}. Open`}
            onPress={() => setReopened(live.emer.id)}
            style={styles.emerBar}
          >
            <Text style={styles.emerBarText} numberOfLines={1}>
              ● EMER {live.who}
              {team.emers.length > 1 ? ` +${team.emers.length - 1}` : ""} ›
            </Text>
          </Pressable>
        </View>
      )}
      {/* Toasts sit below the EMER pill when one is live, so they never hide it (UX19). */}
      <View pointerEvents="box-none" style={[styles.overlay, { top: insets.top + (live && !alert ? 120 : 4) }]}>
        {notice && (
          <Pressable accessibilityRole="alert" onPress={() => team.dismissNotice(notice.id)} style={styles.toast}>
            <Text style={styles.toastText}>{notice.text}</Text>
            {notice.kind === "located" && (
              <Text style={styles.small}>Turn Locate off in Account › Location sharing.</Text>
            )}
          </Pressable>
        )}
        {answer && (
          <View accessibilityRole="alert" style={styles.toast}>
            <Text style={styles.toastText}>
              {byLabel(answer)} located:{" "}
              {answer.station
                ? "at a police station"
                : `${answer.place?.label || "position"}${fix && answer.place ? `, ${formatDistance(distanceM(fix, answer.place))}` : ""}`}
            </Text>
            <View style={styles.buttons}>
              {answer.place && (
                <Button
                  label="Show"
                  variant="primary"
                  onPress={() => {
                    setSeenLocated((s) => new Set(s).add(answer.id));
                    routeTo(answer.place!, `located-${answer.id}`, `${byLabel(answer)} located`);
                  }}
                />
              )}
              <Button label="OK" onPress={() => setSeenLocated((s) => new Set(s).add(answer.id))} />
            </View>
          </View>
        )}
        {invite && !alert && (
          <View accessibilityRole="alert" style={styles.toast}>
            <Text style={styles.toastText}>
              {byLabel(invite.search)} started an area search{invite.search.text ? `: “${invite.search.text}”` : ""}
            </Text>
            <Text style={styles.small}>
              {invite.search.place?.label}
              {fix && invite.search.place ? ` · ${formatDistance(distanceM(fix, invite.search.place))} from you` : ""}
            </Text>
            <View style={styles.buttons}>
              <Button
                label="Join search"
                variant="primary"
                onPress={() => {
                  void team
                    .joinSearch(invite.search.id)
                    .catch((x: unknown) => team.notify(failedText("Join search", x, "Join again from the Team list.")));
                  routeTo(invite.search.place!, `search-${invite.search.id}`);
                }}
              />
              <Button label="Not now" onPress={() => team.decline(invite.search.id)} />
            </View>
          </View>
        )}
      </View>
    </>
  );
}

/** Red, flashing darker and lighter, behind the EMER alert. */
function FlashingBackground({ children }: { children: React.ReactNode }) {
  const v = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 500, useNativeDriver: false }),
        Animated.timing(v, { toValue: 0, duration: 500, useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  const bg = v.interpolate({ inputRange: [0, 1], outputRange: ["#3a0808", "#8a1010"] });
  return <Animated.View style={{ flex: 1, backgroundColor: bg }}>{children}</Animated.View>;
}

const baseStyles = StyleSheet.create({
  block: { gap: 10 },
  label: {
    color: colors.muted,
    fontFamily: fonts.displaySemiBold,
    fontSize: 13,
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  meta: { color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
  metaLight: { color: "#ffd6d3", fontFamily: fonts.body, fontSize: 15 },
  small: { color: colors.muted, fontFamily: fonts.body, fontSize: 12 },
  // How a send went: read at a glance, so as big as the rest of the card (Josh, 30 Dec 2026).
  status: { color: colors.fg, fontFamily: fonts.bodyMedium, fontSize: 17, lineHeight: 23 },
  warn: { color: colors.amber, fontFamily: fonts.bodyMedium, fontSize: 17, lineHeight: 23 },
  sent: { color: colors.ok, fontFamily: fonts.bodySemiBold, fontSize: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  rowText: { flex: 1, minWidth: 0 },
  callsign: { color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 16 },
  card: { borderColor: colors.line, borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  emerCard: { backgroundColor: "#3a0d0d", borderColor: colors.warn, borderWidth: 2 },
  confirmCard: { borderColor: colors.warn, borderWidth: 2 },
  emerCardTitle: { color: "#ffffff", fontFamily: fonts.displayBold, fontSize: 18, letterSpacing: 1 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  buttons: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  flex: { flex: 1 },
  foldHead: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: 8 },
  foldChevron: { color: colors.muted, fontSize: 18 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderColor: colors.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10 },
  chipOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  chipText: { color: colors.fg, fontFamily: fonts.body, fontSize: 14 },
  chipTextOn: { color: "#ffffff", fontFamily: fonts.bodyMedium },
  input: {
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 8,
    color: colors.fg,
    fontFamily: fonts.body,
    fontSize: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  disabled: { opacity: 0.45 },
  hold: {
    minHeight: 56,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.warn,
    backgroundColor: "#3a0d0d",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  holdFill: { position: "absolute", left: 0, top: 0, bottom: 0, backgroundColor: "rgba(255,90,79,0.55)" },
  holdText: { color: "#ffffff", fontFamily: fonts.displayBold, fontSize: 17, letterSpacing: 0.5 },
  emerWrap: { gap: 6 },
  emerButton: {
    minHeight: 72,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.warn,
    backgroundColor: "#3a0d0d",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    paddingVertical: 10,
  },
  // Not ready to use: outlined, not filled red.
  emerButtonOff: { backgroundColor: "transparent", borderColor: colors.muted, borderStyle: "dashed" },
  emerTextOff: { color: colors.fg },
  emerTitle: { color: "#ffffff", fontFamily: fonts.displayBold, fontSize: 24, letterSpacing: 4 },
  emerSub: { color: "#ffb3ae", fontFamily: fonts.body, fontSize: 15, textAlign: "center" },
  emerSubOff: { color: colors.fg, fontFamily: fonts.bodyMedium, fontSize: 17, lineHeight: 23 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  sheet: {
    maxHeight: "92%",
    backgroundColor: colors.panel,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderColor: colors.line,
    borderWidth: 1,
  },
  sheetBody: { padding: 16, gap: 12, paddingBottom: 32 },
  sheetTitle: { color: colors.warn, fontFamily: fonts.displayBold, fontSize: 22 },
  option: { borderColor: colors.line, borderWidth: 1, borderRadius: 12, padding: 12, gap: 2 },
  // Readable in day and night: a tint, not a dark fill under day-theme text (B20).
  optionOn: { borderColor: colors.warn, borderWidth: 2, backgroundColor: "rgba(255,90,79,0.14)" },
  optionTitle: { color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 16 },
  alertBody: { padding: 20, gap: 14, paddingBottom: 40 },
  alertTitle: { color: "#ffffff", fontFamily: fonts.displayBold, fontSize: 44, letterSpacing: 8 },
  alertHeadline: { color: "#ffffff", fontFamily: fonts.displayBold, fontSize: 24 },
  alertText: { color: "#ffffff", fontFamily: fonts.bodyMedium, fontSize: 18 },
  alertMeta: { color: "#ffd6d3", fontFamily: fonts.body, fontSize: 14 },
  alertPrimary: {
    minHeight: 60,
    borderRadius: 12,
    backgroundColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  alertPrimaryText: { color: "#8a1010", fontFamily: fonts.displayBold, fontSize: 19 },
  alertSecondary: {
    minHeight: 52,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  alertSecondaryText: { color: "#ffffff", fontFamily: fonts.displaySemiBold, fontSize: 16 },
  overlay: { position: "absolute", left: 12, right: 12, gap: 8 },
  pillWrap: { position: "absolute", right: 12, left: 12, alignItems: "flex-start" },
  emerBar: {
    minHeight: 44,
    maxWidth: 240,
    borderRadius: 999,
    backgroundColor: "#c62828",
    borderColor: "#ffffff",
    borderWidth: 1,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  emerBarText: { color: "#ffffff", fontFamily: fonts.displayBold, fontSize: 15 },
  toast: {
    backgroundColor: colors.panel,
    borderColor: colors.blue,
    borderWidth: 2,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  toastText: { color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 15 },
});
