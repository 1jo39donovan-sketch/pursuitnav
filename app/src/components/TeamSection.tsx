// Team on Session: start or join a team, share the code, see who's where, and
// follow a colleague's way in.
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Share, StyleSheet, Switch, Text, TextInput, View } from "react-native";

import { boroughAt } from "../area/area";
import { formatDistance } from "../format";
import { distanceM } from "../geo";
import { useLocation } from "../location/LocationProvider";
import { accuracyText, roughFix, useTeam } from "../team/TeamProvider";
import { lockedLine, SHARE_POLICIES } from "../team/sharePolicy";
import type { TeamPhone } from "../team/codeChange";
import { useFollowIn } from "../team/useFollowIn";
import { SendToTeam } from "./SendToTeam";
import { Fold, TeamSafetySection } from "./TeamSafety";
import { ackState, cautionTagLabel, wantsAck, type TeamMessage } from "../team/messages";
import { routeToMessage } from "../team/routeToMessage";
import { colors, fonts } from "../theme";
import { Button } from "./Button";
import { MessageReport } from "./MessageReport";
import { useTextStyles, useColors } from "../textSize";

const STATUS: Record<string, string> = {
  connecting: "Connecting…",
  live: "Live: sharing every 15 seconds",
  offline: "No signal: will share again when it's back",
  notfound: "Team not found. Check the code with whoever started it: it shows here once they share.",
  ended: "Couldn't rejoin your team. If its code was changed, ask for the new one. Or tap to retry.",
};

/** The message sent with the code. Pasting all of it into Join works too. */
export const shareMessage = (code: string) =>
  `Join my BlueRoute team: in BlueRoute, go to Session → Team → Join with a code, and paste this message.\n\nCode: ${code}`;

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
  const [joining, setJoining] = useState(false);
  const [typed, setTyped] = useState("");
  const [badCode, setBadCode] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 3000);
    return () => clearTimeout(t);
  }, [copied]);

  if (!team.code) {
    return (
      <View style={styles.field}>
        {team.teamEnded && (
          <Text style={styles.error}>
            Your last team ended 12 hours after it started. Everything shared in it has been deleted from this phone and
            the server. Start or join a new one.
          </Text>
        )}
        <Text style={styles.meta}>
          On a job with others? See each other on the map, and follow a colleague’s way in to somewhere hard to find.
          A team lasts 12 hours from when it’s started.
        </Text>
        {joining ? (
          <View style={styles.joinRow}>
            <TextInput
              value={typed}
              onChangeText={(t) => {
                setTyped(t);
                setBadCode(false);
              }}
              placeholder="Paste the code or the whole message"
              placeholderTextColor={palette.muted}
              autoCapitalize="characters"
              autoCorrect={false}
              autoFocus
              style={styles.input}
            />
            <Button label="Join" variant="primary" onPress={() => setBadCode(!team.join(typed))} />
            <Button label="Cancel" onPress={() => setJoining(false)} />
          </View>
        ) : (
          <View style={styles.row}>
            <Button label="Start a team" variant="primary" onPress={team.create} />
            <Button label="Join with a code" onPress={() => setJoining(true)} />
          </View>
        )}
        {badCode && (
          <Text style={styles.error}>No team code found: it’s 24 letters and numbers, in groups of four.</Text>
        )}
        <Text style={styles.small}>
          {Platform.OS === "android"
            ? "Shares while BlueRoute is open or you’re signed on (on duty, with the screen locked too)."
            : "Shares only while BlueRoute is open."}{" "}
          Positions are encrypted on your phone; the server can’t read them. Not an official system: follow your
          organisation’s policy, and use your radio.
        </Text>
      </View>
    );
  }

  const others = team.members.filter((m) => !m.me);
  // Three groups of four a line, so the whole code shows on a narrow phone.
  const groups = team.code.split("-");
  const lines = [groups.slice(0, 3).join(" "), groups.slice(3).join(" ")];
  const share = async () => {
    const message = shareMessage(team.code!);
    if (Platform.OS !== "web") return void Share.share({ message });
    const nav = navigator as Navigator & { share?: (d: { text: string }) => Promise<void> };
    if (nav.share) {
      try {
        return await nav.share({ text: message });
      } catch (e) {
        // Closing the share sheet isn't a failure.
        if ((e as Error).name === "AbortError") return;
      }
    }
    setCopied((await copy(message)) ? "copied" : "failed");
  };
  return (
    <View style={styles.field}>
      <View style={styles.codeBox} accessible accessibilityLabel={`Team code ${team.code}`}>
        {lines.map((l) => (
          <Text key={l} style={styles.code} selectable>
            {l}
          </Text>
        ))}
      </View>
      <Text style={[styles.meta, (team.status === "ended" || team.status === "notfound") && styles.error]}>
        {STATUS[team.status] ?? ""}
        {team.expiresAt && team.status === "live"
          ? ` · ends ${new Date(team.expiresAt).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}`
          : ""}
      </Text>
      {team.status === "ended" && <Button label="Retry" variant="primary" onPress={team.retry} />}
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

      <Text style={[styles.meta, !team.sharing.share && styles.error]}>
        {team.sharing.share ? "● " : "○ "}
        {team.sharing.why}. To change it: Account › Location sharing.
      </Text>
      <TeamMessages />
      <TeamSafetySection />
      <TeamPhones />
      {copied === "copied" && <Text style={styles.meta}>Copied. Paste it in a message to your colleagues.</Text>}
      {copied === "failed" && <Text style={styles.error}>Couldn’t copy: press and hold the code to select it.</Text>}
      {others.length === 0 ? (
        <Text style={styles.meta}>Nobody else yet. Share the code with your colleagues.</Text>
      ) : (
        <Fold title="Follow in" count={others.length}>
          {others.map((m) => {
            const borough = boroughAt(m.lat, m.lng);
            return (
              <View key={m.memberId} style={styles.member}>
                <View style={styles.memberText}>
                  <Text style={styles.callsign}>{m.callsign}</Text>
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
        Follow in drives you to the nearest point of the way they came, then along it. It may use bus lanes or ignore
        turn bans as they did; each one is listed. It won’t follow them the wrong way down a one-way street.
      </Text>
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
        text: `${remove ? `${remove.callsign} removed. ` : ""}The team has a new code, shown above. Colleagues move to it by themselves; anyone who doesn’t appear again in a minute or two needs the new code from you.`,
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
        {what} The code changes and the old one stops working. Everyone else moves to the new code by themselves, and
        live EMERs and messages carry on. A phone on an older version of BlueRoute, or closed for a while, may need the
        new code from you.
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
        : "Tell whoever started the team: they can change the team code to leave it out."}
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
    return <Text style={styles.error}>{`Not confirmed by ${m.toCs ?? "them"}: check by radio`}</Text>;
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
          None. Send a place to go or a caution from the map or Search (Send to team), or a note here.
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
                {m.mine ? `You, to ${m.toCs ?? "everyone"}` : `From ${m.cs}${m.to ? " to you" : ""}`} ·{" "}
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
          <Text style={styles.meta}>Shares only while navigating, and once a minute when you’re standing still.</Text>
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
            On: anyone in your team can ask your phone for its position now, whatever you chose above. You’re told each
            time. Never while you’re signed off; at a police station it says so instead of giving the spot.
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
            Off: at a police station (public OpenStreetMap locations) you’re hidden from the team, and your drive there
            isn’t kept.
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
