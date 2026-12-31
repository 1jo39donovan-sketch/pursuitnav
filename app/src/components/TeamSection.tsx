// Team on Session: start or join a team, share the code, see who's where, and
// follow a colleague's way in.
import { useEffect, useState } from "react";
import { ActivityIndicator, Keyboard, Platform, Pressable, Share, StyleSheet, Switch, Text, TextInput, View } from "react-native";

import { boroughAt } from "../area/area";
import { formatDistance } from "../format";
import { distanceM } from "../geo";
import { useSession } from "../session/SessionProvider";
import { useLocation } from "../location/LocationProvider";
import { inviteIn, MAX_NAME } from "../team/standing";
import { accuracyText, roughFix, useTeam } from "../team/TeamProvider";
import { lockedLine, SHARE_POLICIES } from "../team/sharePolicy";
import type { TeamPhone } from "../team/codeChange";
import { useFollowIn } from "../team/useFollowIn";
import { byLabel, MAX_WHO, whoLabel } from "../team/names";
import { SendToTeam } from "./SendToTeam";
import { Fold, TeamSafetySection } from "./TeamSafety";
import { ackState, cautionTagLabel, toText, wantsAck, type TeamMessage } from "../team/messages";
import { routeToMessage } from "../team/routeToMessage";
import { colors, fonts } from "../theme";
import { Button } from "./Button";
import { StandingSection } from "./StandingSection";
import { MessageReport } from "./MessageReport";
import { useTextStyles, useColors } from "../textSize";

const STATUS: Record<string, string> = {
  connecting: "Connecting…",
  live: "Live: sharing every 15 seconds",
  offline: "No signal: will share again when it's back",
  notfound: "Team not found. Paste the whole message you were sent, or ask for a new code.",
  ended: "Couldn't rejoin your team. Tap to retry, or ask for the new code.",
};

/** The message sent with the code. Pasting all of it into Join works too. */
export const shareMessage = (code: string) =>
  `Join my BlueRoute team: in BlueRoute, go to Session → Team → Join, and paste this message.\n\nCode: ${code}`;

/** Opens the share sheet; where a browser has none, copies instead. What to tell the crew, if anything. */
export async function shareText(message: string): Promise<"copied" | "failed" | null> {
  if (Platform.OS !== "web") {
    await Share.share({ message });
    return null;
  }
  const nav = navigator as Navigator & { share?: (d: { text: string }) => Promise<void> };
  if (nav.share) {
    try {
      await nav.share({ text: message });
      return null;
    } catch (e) {
      // Closing the share sheet isn't a failure.
      if ((e as Error).name === "AbortError") return null;
    }
  }
  return (await copy(message)) ? "copied" : "failed";
}

/** Copies to the clipboard in a browser (the phone app copies from the share sheet). */
async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Ticks every 15 s, for "2 min ago". */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function ago(ms: number): string {
  const mins = Math.round(ms / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} h ago`;
}

export function TeamSection() {
  const palette = useColors();
  const styles = useTextStyles(baseStyles);
  const team = useTeam();
  const { fix } = useLocation();
  const { follow, following, error } = useFollowIn();
  const now = useNow();
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 3000);
    return () => clearTimeout(t);
  }, [copied]);

  const { standing } = team;
  if (!team.code) {
    return (
      <View style={styles.field}>
        {team.teamEnded && (
          <Text style={styles.error}>
            Your last team ended after 12 hours, and everything shared in it has been deleted.
          </Text>
        )}
        {standing ? (
          <StandingSection />
        ) : (
          <Text style={styles.meta}>See each other on the map, send messages and EMERs, and follow a colleague’s way in.</Text>
        )}
        <StartOrJoin />
        <Text style={styles.small}>
          {Platform.OS !== "web"
            ? "Shares while BlueRoute is open, or signed on with the screen locked."
            : "Shares only while BlueRoute is open."}{" "}
          Positions are encrypted. Not an official system: follow your organisation’s policy.
        </Text>
      </View>
    );
  }

  const others = team.members.filter((m) => !m.me);
  // Three groups of four a line, so the whole code shows on a narrow phone.
  const groups = team.code.split("-");
  const lines = [groups.slice(0, 3).join(" "), groups.slice(3).join(" ")];
  const share = async () => setCopied(await shareText(shareMessage(team.code!)));
  const lasting = !!standing?.active;
  return (
    <View style={styles.field}>
      {lasting ? (
        <StandingSection />
      ) : (
        <View style={styles.codeBox} accessible accessibilityLabel={`Team code ${team.code}`}>
          {lines.map((l) => (
            <Text key={l} style={styles.code} selectable>
              {l}
            </Text>
          ))}
        </View>
      )}
      {standing && !lasting && (
        <Text style={styles.meta}>
          {standing.waiting
            ? "Waiting to be let into a permanent team."
            : `You’re out of ${standing.name} until this team ends or you leave it: its EMERs won’t reach you.`}
        </Text>
      )}
      <Text style={[styles.meta, (team.status === "ended" || team.status === "notfound") && styles.error]}>
        {STATUS[team.status] ?? ""}
        {team.expiresAt && team.status === "live"
          ? ` · ends ${new Date(team.expiresAt).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}`
          : ""}
      </Text>
      {team.status === "ended" && <Button label="Retry" variant="primary" onPress={team.retry} />}
      {!lasting && (
        <View style={styles.row}>
          <Button label="Share code" variant="primary" onPress={() => void share()} />
          {Platform.OS === "web" && (
            <Button
              label={copied === "copied" ? "Copied ✓" : "Copy code"}
              onPress={() => void copy(team.code!).then((ok) => setCopied(ok ? "copied" : "failed"))}
            />
          )}
          {confirmLeave ? (
            <>
              <Button
                label="Yes, leave"
                variant="danger"
                onPress={() => {
                  // Joining again later shouldn't find "Yes, leave" still showing.
                  setConfirmLeave(false);
                  team.leave();
                }}
              />
              <Button label="Stay" onPress={() => setConfirmLeave(false)} />
            </>
          ) : (
            <Button label="Leave team" variant="danger" onPress={() => setConfirmLeave(true)} />
          )}
        </View>
      )}

      <Text style={[styles.meta, !team.sharing.share && styles.error]}>
        {team.sharing.share ? "● " : "○ "}
        {team.sharing.why}. To change it: Account › Location sharing.
      </Text>
      <TeamMessages />
      <TeamSafetySection />
      {!lasting && <TeamPhones />}
      {copied === "copied" && <Text style={styles.meta}>Copied. Paste it in a message to your colleagues.</Text>}
      {copied === "failed" && <Text style={styles.error}>Couldn’t copy: press and hold the code to select it.</Text>}
      {others.length === 0 ? (
        <Text style={styles.meta}>
          {lasting ? "Nobody else on the map." : "Nobody else yet. Share the code with your colleagues."}
        </Text>
      ) : (
        <Fold title="Follow in" count={others.length}>
          {others.map((m) => {
            const borough = boroughAt(m.lat, m.lng);
            return (
              <View key={m.memberId} style={styles.member}>
                <View style={styles.memberText}>
                  <Text style={styles.callsign}>{whoLabel(m)}</Text>
                  <Text style={styles.meta}>
                    {[borough, fix ? `${formatDistance(distanceM(fix, m))} away` : null, ago(now - m.at)]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {m.accuracy != null && (
                    <Text style={roughFix(m.accuracy) ? styles.error : styles.meta}>
                      GPS {accuracyText(m.accuracy)}
                      {roughFix(m.accuracy) ? ": their position may be well off" : ""}
                    </Text>
                  )}
                </View>
                {following === m.memberId ? (
                  <ActivityIndicator color={palette.amber} />
                ) : m.track.length >= 2 ? (
                  <Button label="Follow in" variant="primary" onPress={() => void follow(m)} />
                ) : (
                  <Text style={styles.small}>No drive yet</Text>
                )}
              </View>
            );
          })}
        </Fold>
      )}
      {error && <Text style={styles.error}>{error}</Text>}
      <Text style={styles.small}>
        Follow in takes you along the way they came. It may use bus lanes or banned turns as they did: each is listed.
        Never the wrong way down a one-way street.
      </Text>
      {lasting && (
        <OneJob name={standing.name} />
      )}
    </View>
  );
}

/** From a permanent team, into a 12-hour one for a job with other people. */
function OneJob({ name }: { name: string }) {
  const styles = useTextStyles(baseStyles);
  const [open, setOpen] = useState(false);
  if (!open) return <Button label="12-hour team for one job" onPress={() => setOpen(true)} />;
  return (
    <View style={styles.settings}>
      <Text style={styles.error}>Until you leave it, you’re out of {name}: its EMERs won’t reach you.</Text>
      <StartOrJoin />
      <Button label={`Stay in ${name}`} onPress={() => setOpen(false)} />
    </View>
  );
}

/** Start a permanent or a 12-hour team, or join either with what a colleague sent. */
function StartOrJoin() {
  const palette = useColors();
  const styles = useTextStyles(baseStyles);
  const team = useTeam();
  const [open, setOpen] = useState<"start" | "join" | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { ownName, setOwnName } = useSession();
  const [name, setName] = useState(ownName);
  /** Kept only once it's used, so a half-typed name goes nowhere. */
  const keepName = () => {
    if (!name.trim()) throw new Error("Put your name or badge number in first.");
    setOwnName(name.trim());
    return name.trim();
  };
  const nameInput = (
    <TextInput
      accessibilityLabel="Your name or badge number"
      value={name}
      onChangeText={(t) => {
        setName(t);
        setError(null);
      }}
      placeholder="Your name or badge number"
      placeholderTextColor={palette.muted}
      autoCorrect={false}
      maxLength={MAX_WHO}
      style={styles.input}
    />
  );
  const show = (what: "start" | "join" | null) => {
    setOpen(what);
    setTyped("");
    setError(null);
  };
  const run = async (what: () => Promise<string | null>) => {
    if (busy) return;
    // Before the box goes: Android leaves the keyboard up otherwise.
    Keyboard.dismiss();
    setBusy(true);
    setError(null);
    try {
      const wrong = await what();
      if (wrong) setError(wrong);
      else show(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!open)
    return (
      <View style={styles.row}>
        <Button label="Start a team" variant={team.standing ? "secondary" : "primary"} onPress={() => show("start")} />
        <Button label="Join" onPress={() => show("join")} />
      </View>
    );
  const input = (placeholder: string, label: string, caps: "characters" | "words", maxLength?: number) => (
    <TextInput
      accessibilityLabel={label}
      value={typed}
      onChangeText={(t) => {
        setTyped(t);
        setError(null);
      }}
      placeholder={placeholder}
      placeholderTextColor={palette.muted}
      autoCapitalize={caps}
      autoCorrect={false}
      maxLength={maxLength}
      style={styles.input}
    />
  );
  return (
    <View style={styles.settings}>
      {open === "join" ? (
        <>
          <View style={styles.joinRow}>{input("Paste the code, invite or whole message", "Code or invite", "characters")}</View>
          {inviteIn(typed) !== null && <View style={styles.joinRow}>{nameInput}</View>}
          <View style={styles.row}>
            <Button
              label={busy ? "Joining…" : "Join"}
              variant="primary"
              onPress={() => void run(async () => ((await team.join(typed, inviteIn(typed) !== null ? keepName() : undefined)) ? null : "No team code or invite found in that."))}
            />
            <Button label="Cancel" onPress={() => show(null)} />
          </View>
        </>
      ) : (
        <>
          {!team.standing && (
            <>
              <Text style={styles.label}>Permanent</Text>
              <Text style={styles.meta}>Join once, then sign on and off. You let people in.</Text>
              <View style={styles.joinRow}>{input("Team name", "Team name", "words", MAX_NAME)}</View>
              <View style={styles.joinRow}>{nameInput}</View>
              <Button
                label={busy ? "Starting…" : "Start permanent team"}
                variant="primary"
                onPress={() => void run(async () => team.createStanding(typed, keepName()).then(() => null))}
              />
            </>
          )}
          <Text style={styles.label}>One job</Text>
          <Text style={styles.meta}>Anyone with the code can join. Ends after 12 hours.</Text>
          <Button label="Start 12-hour team" onPress={team.create} />
          <Button label="Cancel" onPress={() => show(null)} />
        </>
      )}
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

/**
 * Who's in the team, for the phone that started it: remove someone, or give
 * the team a new code. Everyone is told if a phone in the team can't be named.
 */
function TeamPhones() {
  const styles = useTextStyles(baseStyles);
  const team = useTeam();
  const now = useNow();
  // Asking first: "code", or the phone being removed.
  const [asking, setAsking] = useState<"code" | TeamPhone | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const others = team.phones.filter((p) => !p.me);
  const change = async (remove?: TeamPhone) => {
    if (busy) return;
    setBusy(true);
    setSaid(null);
    try {
      await team.changeCode(remove);
      setSaid({
        ok: true,
        text: `${remove ? `${remove.callsign} removed. ` : ""}New code shown above. Colleagues move to it by themselves: give it to anyone who isn’t back in a minute or two.`,
      });
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
      setAsking(null);
    }
  };
  const confirm = (what: string, label: string, go: () => void) => (
    <View style={styles.settings}>
      <Text style={styles.meta}>
        {what} The old code stops working and everyone else moves to the new one by themselves. A phone that’s been
        closed may need it from you.
      </Text>
      <View style={styles.row}>
        <Button label={busy ? "Changing…" : label} variant="danger" onPress={go} />
        <Button label="Cancel" onPress={() => setAsking(null)} />
      </View>
    </View>
  );
  const unknown = team.unknownPhones > 0 && (
    <Text style={styles.error}>
      {team.unknownPhones === 1 ? "1 phone" : `${team.unknownPhones} phones`} in the team can’t be named.{" "}
      {team.lead
        ? "Change the team code to leave it out."
        : "Whoever started the team can change the code to leave it out."}
    </Text>
  );
  if (!team.lead) return unknown || null;
  return (
    <>
      {unknown}
      <Fold title="Manage team" count={others.length}>
        {others.map((p) => (
          <View key={p.memberId} style={styles.settings}>
            <View style={styles.member}>
              <View style={styles.memberText}>
                <Text style={styles.callsign}>{p.callsign}</Text>
                <Text style={styles.meta}>{ago(now - p.updatedAt)}</Text>
              </View>
              <Button label="Remove" variant="danger" onPress={() => setAsking(p)} />
            </View>
            {asking !== null &&
              asking !== "code" &&
              asking.memberId === p.memberId &&
              confirm(`Remove ${p.callsign} from the team?`, `Yes, remove ${p.callsign}`, () => void change(p))}
          </View>
        ))}
        {asking === "code" ? (
          confirm("Change the team code?", "Yes, change it", () => void change())
        ) : (
          <Button label="Change team code" onPress={() => setAsking("code")} />
        )}
      </Fold>
      {said && <Text style={said.ok ? styles.meta : styles.error}>{said.text}</Text>}
    </>
  );
}

/**
 * For the sender of a Go here or Caution: who has said "Received", and a
 * clear flag when the one callsign it went to hasn't, after ACK_DUE_MS.
 */
function ReceivedLine({ m }: { m: TeamMessage }) {
  const styles = useTextStyles(baseStyles);
  const team = useTeam();
  const now = useNow();
  const state = ackState(m, team.receipts, now);
  if (!state) return null;
  if (state.overdue) {
    return <Text style={styles.error}>{`Not confirmed by ${m.toCs ?? "them"}`}</Text>;
  }
  if (state.confirmedBy.length) return <Text style={styles.small}>{`Received ✓ ${state.confirmedBy.join(", ")}`}</Text>;
  return <Text style={styles.small}>{m.to ? `Waiting for ${m.toCs ?? "them"} to confirm` : "No one has confirmed yet"}</Text>;
}

/** Team messages on this phone, with Send a note, Route here, Withdraw, and Report and Block on colleagues'. */
function TeamMessages() {
  const styles = useTextStyles(baseStyles);
  const team = useTeam();
  const now = useNow();
  const [composing, setComposing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <View style={styles.settings}>
      <Text style={styles.label}>Team messages</Text>
      {team.messages.length === 0 ? (
        <Text style={styles.meta}>
          None. Send a note here, or a place or caution from Search.
        </Text>
      ) : (
        team.messages.map((m) => (
          <View key={m.id} style={styles.member}>
            <View style={styles.memberText}>
              <Text style={styles.callsign}>
                {m.kind === "go" ? "Go here" : m.kind === "caution" ? "⚠ Caution" : "Note"}
                {cautionTagLabel(m.tag) ? ` (${cautionTagLabel(m.tag)})` : ""}
                {m.place ? `: ${m.place.label}` : ""}
              </Text>
              {m.text ? <Text style={styles.meta}>{m.text}</Text> : null}
              <Text style={styles.small}>
                {m.mine ? `You, to ${m.toCs ?? "everyone"}` : `From ${byLabel(m)}${m.to ? ` ${toText(m)}` : ""}`} ·{" "}
                {ago(now - m.at)} · deleted in {Math.max(1, Math.round((m.expiresAt - now) / 3600_000))} h
              </Text>
              <ReceivedLine m={m} />
              <MessageReport m={m} />
            </View>
            {!m.mine && wantsAck(m) && !team.receivedByMe(m) ? (
              <Button
                label="Received"
                variant="primary"
                onPress={() => void team.confirmReceived(m).catch((e: Error) => setError(e.message))}
              />
            ) : m.mine ? (
              <Button
                label="Withdraw"
                variant="danger"
                onPress={() => void team.withdraw(m.id).catch((e: Error) => setError(e.message))}
              />
            ) : m.place && m.kind === "go" ? (
              <Button label="Route here" variant="primary" onPress={() => routeToMessage(m)} />
            ) : null}
          </View>
        ))
      )}
      {error && <Text style={styles.error}>{error}</Text>}
      <Button label="Send a note" onPress={() => setComposing(true)} />
      {composing && <SendToTeam onClose={() => setComposing(false)} />}
    </View>
  );
}

/** What this phone shares, said plainly, and the crew's choices about it. */
export function ShareSettings() {
  const palette = useColors();
  const styles = useTextStyles(baseStyles);
  const team = useTeam();
  const hint = SHARE_POLICIES.find((p) => p.id === team.policy)?.hint;
  return (
    <View style={styles.settings}>
      <View style={[styles.sharing, !team.sharing.share && styles.notSharing]} accessibilityRole="text">
        <Text style={styles.sharingText}>
          {team.sharing.share ? "● " : "○ "}
          {team.sharing.why}
        </Text>
      </View>
      <Text style={styles.label}>Share my position</Text>
      <View style={styles.row}>
        {SHARE_POLICIES.map((p) => {
          const on = team.policy === p.id;
          return (
            <Pressable
              key={p.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityHint={p.hint}
              onPress={() => team.setPolicy(p.id)}
              style={[styles.chip, on && styles.chipOn]}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{p.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {hint && (
        <Text style={styles.meta}>
          {hint} {lockedLine(Platform.OS)}
        </Text>
      )}
      <View style={styles.toggle}>
        <View style={styles.memberText}>
          <Text style={styles.toggleName} nativeID="battery-label">
            Battery saver
          </Text>
          <Text style={styles.meta}>Shares only while navigating.</Text>
        </View>
        <Switch
          accessibilityLabelledBy="battery-label"
          value={team.batterySaver}
          onValueChange={team.setBatterySaver}
          trackColor={{ false: palette.line, true: palette.amber }}
        />
      </View>
      <View style={styles.toggle}>
        <View style={styles.memberText}>
          <Text style={styles.toggleName} nativeID="locate-label">
            Allow Locate
          </Text>
          <Text style={styles.meta}>
            Anyone in your team can ask where you are now, whatever you chose above. You’re told each time. Never
            while signed off; at a police station it says only that.
          </Text>
        </View>
        <Switch
          accessibilityLabelledBy="locate-label"
          value={team.allowLocate}
          onValueChange={team.setAllowLocate}
          trackColor={{ false: palette.line, true: palette.amber }}
        />
      </View>
      <View style={styles.toggle}>
        <View style={styles.memberText}>
          <Text style={styles.toggleName} nativeID="police-share-label">
            Share at police stations
          </Text>
          <Text style={styles.meta}>
            Off: you’re hidden at police stations, and your drive there isn’t kept.
          </Text>
        </View>
        <Switch
          accessibilityLabelledBy="police-share-label"
          value={team.shareAtPolice}
          onValueChange={team.setShareAtPolice}
          trackColor={{ false: palette.line, true: palette.amber }}
        />
      </View>
    </View>
  );
}

const baseStyles = StyleSheet.create({
  field: { gap: 10 },
  label: {
    color: colors.muted,
    fontFamily: fonts.displaySemiBold,
    fontSize: 13,
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  meta: { color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
  small: {
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
    opacity: 0.9,
  },
  error: { color: colors.amber, fontFamily: fonts.bodyMedium, fontSize: 13 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  joinRow: { flexDirection: "row", gap: 10, alignItems: "center" },
  input: {
    flex: 1,
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 8,
    color: colors.fg,
    fontFamily: fonts.mono,
    fontSize: 16,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  codeBox: {
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    gap: 2,
  },
  code: {
    color: colors.fg,
    fontFamily: fonts.mono,
    fontSize: 22,
    letterSpacing: 2,
  },
  member: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    borderBottomColor: colors.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  memberText: { flex: 1, minWidth: 0 },
  settings: { gap: 10 },
  sharing: { borderRadius: 8, borderWidth: 1, borderColor: colors.ok, paddingHorizontal: 12, paddingVertical: 8 },
  notSharing: { borderColor: colors.line },
  sharingText: { color: colors.fg, fontFamily: fonts.bodyMedium, fontSize: 15 },
  chip: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    justifyContent: "center",
  },
  chipOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  chipText: { color: colors.fg, fontFamily: fonts.bodyMedium, fontSize: 16 },
  chipTextOn: { color: "#ffffff" },
  toggle: { flexDirection: "row", alignItems: "center", gap: 12 },
  toggleName: { color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 16 },
  callsign: {
    color: colors.fg,
    fontFamily: fonts.displaySemiBold,
    fontSize: 20,
  },
});
