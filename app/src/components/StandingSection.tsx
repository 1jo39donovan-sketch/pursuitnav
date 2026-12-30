// The permanent team on Session: who's in it and on now, inviting, and for
// its admins, letting people in, removing them and making others admins.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { StandingMember } from "../team/standing";
import { useTeam } from "../team/TeamProvider";
import { useTextStyles } from "../textSize";
import { colors, fonts } from "../theme";
import { Button } from "./Button";
import { shareText } from "./TeamSection";
import { Fold } from "./TeamSafety";

export function StandingSection() {
  const styles = useTextStyles(baseStyles);
  const team = useTeam();
  const { standing } = team;
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  /** Asked first: "leave", "end", or the member being removed. */
  const [asking, setAsking] = useState<"leave" | "end" | StandingMember | null>(null);
  if (!standing) return null;

  const run = async (what: () => Promise<string | null | void>) => {
    if (busy) return;
    setBusy(true);
    setSaid(null);
    try {
      const text = await what();
      if (text) setSaid({ ok: true, text });
      setAsking(null);
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const outcome = said && <Text style={said.ok ? styles.meta : styles.error}>{said.text}</Text>;
  const confirm = (text: string, label: string, go: () => Promise<string | null | void>) => (
    <View style={styles.block}>
      <Text style={styles.meta}>{text}</Text>
      <View style={styles.row}>
        <Button label={busy ? "One moment…" : label} variant="danger" onPress={() => void run(go)} />
        <Button label="Cancel" onPress={() => setAsking(null)} />
      </View>
    </View>
  );

  if (standing.waiting)
    return (
      <View style={styles.block}>
        <Text style={styles.name}>Waiting for an admin to let you in</Text>
        <Button label="Stop waiting" onPress={() => void run(team.leaveStanding)} />
        {outcome}
      </View>
    );

  const on = (m: StandingMember) => (m.me ? !team.signedOff && standing.active : team.online.has(m.memberId));
  const members = [...standing.members].sort((a, b) => Number(on(b)) - Number(on(a)));
  const online = members.filter(on).length;
  const admins = members.filter((m) => m.admin).length;
  const invite = async () => {
    const how = await shareText(await team.invite());
    if (how === "failed") throw new Error("Couldn’t copy the invite. Try again.");
    return how === "copied" ? "Invite copied. It works once, within 24 hours." : null;
  };
  return (
    <View style={styles.block}>
      <Text style={styles.name}>{standing.name}</Text>
      {members.length > 0 && (
        <Text style={styles.meta}>
          {online} of {members.length} online
        </Text>
      )}
      {standing.problem && <Text style={styles.error}>{standing.problem}</Text>}
      {standing.asks.map((a) => (
        <View key={a.memberId} style={styles.ask}>
          <Text style={styles.callsign}>{a.callsign ? `${a.callsign} wants to join` : "Someone who can’t be checked wants to join"}</Text>
          {a.callsign && <Text style={styles.meta}>Let them in only if you know it’s them.</Text>}
          <View style={styles.row}>
            {a.callsign && (
              <Button label="Let in" variant="primary" onPress={() => void run(() => team.approve(a.memberId))} />
            )}
            <Button label="Turn away" onPress={() => void run(() => team.turnAway(a.memberId))} />
          </View>
        </View>
      ))}
      <View style={styles.row}>
        <Button label="Invite" variant="primary" onPress={() => void run(invite)} />
      </View>
      {standing.admin && admins === 1 && members.length > 1 && (
        <Text style={styles.meta}>Make someone else an admin too, in case you lose this phone.</Text>
      )}
      {outcome}
      <Fold title="Members" count={members.length}>
        {members.map((m) => (
          <View key={m.memberId} style={styles.member}>
            <Text style={styles.callsign}>
              {m.callsign}
              {m.me ? " (you)" : ""}
            </Text>
            <Text style={styles.meta}>
              {on(m) ? "● Online" : "○ Offline"}
              {m.admin ? " · Admin" : ""}
            </Text>
            {standing.admin && !m.me && (
              <View style={styles.row}>
                <Button
                  label={m.admin ? "Stop as admin" : "Make admin"}
                  accessibilityLabel={`${m.admin ? "Stop as admin" : "Make admin"}: ${m.callsign}`}
                  onPress={() => void run(() => team.makeAdmin(m.memberId, !m.admin))}
                />
                <Button
                  label="Remove"
                  accessibilityLabel={`Remove ${m.callsign}`}
                  variant="danger"
                  onPress={() => setAsking(m)}
                />
              </View>
            )}
            {asking !== null &&
              typeof asking === "object" &&
              asking.memberId === m.memberId &&
              confirm(
                `Remove ${m.callsign}? They’re out at once. Open invites stop working too.`,
                `Yes, remove ${m.callsign}`,
                () => team.removeFromStanding(m.memberId).then(() => `${m.callsign} removed.`),
              )}
          </View>
        ))}
        {asking === "leave" ? (
          confirm(`Leave ${standing.name}? You’ll need a new invite to come back.`, "Yes, leave", team.leaveStanding)
        ) : asking === "end" ? (
          confirm(`End ${standing.name} for everyone? This can’t be undone.`, "Yes, end it", team.endStanding)
        ) : (
          <View style={styles.row}>
            <Button label="Leave team" variant="danger" onPress={() => setAsking("leave")} />
            {standing.admin && <Button label="End team" variant="danger" onPress={() => setAsking("end")} />}
          </View>
        )}
      </Fold>
    </View>
  );
}

const baseStyles = StyleSheet.create({
  block: { gap: 10 },
  name: { color: colors.fg, fontFamily: fonts.displaySemiBold, fontSize: 24 },
  callsign: { color: colors.fg, fontFamily: fonts.displaySemiBold, fontSize: 20 },
  meta: { color: colors.muted, fontFamily: fonts.body, fontSize: 14 },
  error: { color: colors.amber, fontFamily: fonts.bodyMedium, fontSize: 14 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  ask: {
    gap: 8,
    borderColor: colors.amber,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  member: {
    gap: 6,
    paddingVertical: 8,
    borderBottomColor: colors.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
