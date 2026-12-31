// The permanent team on Session: who's in it and on now, inviting, and for
// its admins, letting people in, removing them and making others admins.
import { useState } from "react";
import { Keyboard, StyleSheet, Text, TextInput, View } from "react-native";

import { boroughAt } from "../area/area";
import { formatDistance } from "../format";
import { distanceM } from "../geo";
import { useLocation } from "../location/LocationProvider";
import { useSession } from "../session/SessionProvider";
import { callsignsInUse, MAX_WHO, matches, sameCallsign } from "../team/names";
import type { StandingMember } from "../team/standing";
import { useTeam } from "../team/TeamProvider";
import { useColors, useTextStyles } from "../textSize";
import { colors, fonts } from "../theme";
import { Button } from "./Button";
import { ago, shareText, useNow } from "./TeamSection";
import { Fold, routeTo } from "./TeamSafety";

export function StandingSection() {
  const styles = useTextStyles(baseStyles);
  const palette = useColors();
  const team = useTeam();
  const { fix } = useLocation();
  const now = useNow();
  const [finding, setFinding] = useState("");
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
  /** Someone's callsign and where they are, from what they're sharing now. */
  const seen = (m: StandingMember) => ({
    contact: on(m) ? team.contacts.find((c) => c.memberId === m.memberId) : undefined,
    place: on(m) ? team.members.find((x) => x.memberId === m.memberId) : undefined,
  });
  const callsignOf = (m: StandingMember) => {
    const cs = seen(m).contact?.callsign ?? "";
    return cs === "No callsign" || sameCallsign(cs, m.callsign) ? "" : cs;
  };
  const found = members.filter((m) => matches({ name: m.callsign, callsign: callsignOf(m) }, finding));
  const row = (m: StandingMember, manage: boolean) => {
    const cs = callsignOf(m);
    const { place } = seen(m);
    return (
      <View key={m.memberId} style={styles.member}>
        <Text style={styles.callsign}>
          {m.callsign}
          {m.me ? " (you)" : ""}
        </Text>
        <Text style={styles.meta}>
          {on(m) ? "● Online" : "○ Offline"}
          {cs ? ` · on ${cs}` : ""}
          {m.admin ? " · Admin" : ""}
        </Text>
        {on(m) && !m.me && (
          <Text style={styles.meta}>
            {place
              ? [boroughAt(place.lat, place.lng), fix ? `${formatDistance(distanceM(fix, place))} away` : null, ago(now - place.at)]
                  .filter(Boolean)
                  .join(" · ")
              : "Not sharing a position. You can ask with Locate."}
          </Text>
        )}
        {!manage && place && !m.me && (
          <View style={styles.row}>
            <Button
              label="Show"
              variant="primary"
              accessibilityLabel={`Show ${m.callsign}`}
              onPress={() =>
                routeTo({ lat: place.lat, lng: place.lng, label: cs ? `${m.callsign} · ${cs}` : m.callsign }, `member-${m.memberId}-${place.at}`)
              }
            />
          </View>
        )}
        {manage && standing.admin && !m.me && (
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
        {manage &&
          asking !== null &&
          typeof asking === "object" &&
          asking.memberId === m.memberId &&
          confirm(
            `Remove ${m.callsign}? They’re out at once. Open invites stop working too.`,
            `Yes, remove ${m.callsign}`,
            () => team.removeFromStanding(m.memberId).then(() => `${m.callsign} removed.`),
          )}
      </View>
    );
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
      {standing.active && <OwnName />}
      {standing.active && !team.signedOff && <CallsignBlock />}
      {members.length > 1 && (
        <TextInput
          accessibilityLabel="Find a person or callsign"
          value={finding}
          onChangeText={setFinding}
          placeholder="Find a person or callsign"
          placeholderTextColor={palette.muted}
          autoCorrect={false}
          style={styles.input}
        />
      )}
      {finding.trim() !== "" && (found.length ? found.map((m) => row(m, false)) : <Text style={styles.meta}>Nobody found.</Text>)}
      <Fold title="Members" count={members.length}>
        {members.map((m) => row(m, true))}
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

/** This person's own name in the team, for someone who joined before names, or to change it. */
function OwnName() {
  const styles = useTextStyles(baseStyles);
  const palette = useColors();
  const { ownName, setOwnName } = useSession();
  const [typed, setTyped] = useState<string | null>(null);
  if (typed === null && ownName)
    return (
      <View style={styles.row}>
        <Text style={[styles.meta, styles.flex]}>You’re {ownName}</Text>
        <Button label="Change name" onPress={() => setTyped(ownName)} />
      </View>
    );
  return (
    <View style={styles.block}>
      <TextInput
        accessibilityLabel="Your name or badge number"
        value={typed ?? ""}
        onChangeText={setTyped}
        placeholder="Your name or badge number"
        placeholderTextColor={palette.muted}
        autoCorrect={false}
        maxLength={MAX_WHO}
        style={styles.input}
      />
      <Button
        label="Save name"
        variant="primary"
        onPress={() => {
          if (!typed?.trim()) return;
          // Before the box goes: Android leaves the keyboard up otherwise.
          Keyboard.dismiss();
          setOwnName(typed.trim());
          setTyped(null);
        }}
      />
    </View>
  );
}

/** The callsign this person is on, or one to join or start: a vehicle can carry several people. */
function CallsignBlock() {
  const styles = useTextStyles(baseStyles);
  const palette = useColors();
  const team = useTeam();
  const { callsign, setCallsign, ownName } = useSession();
  const [typed, setTyped] = useState("");
  if (!ownName) return null;
  const inUse = callsignsInUse(team.contacts.filter((c) => !c.me));
  if (callsign.trim() && !sameCallsign(callsign, ownName)) {
    const crew = inUse.find((c) => sameCallsign(c.callsign, callsign))?.names ?? [];
    return (
      <View style={styles.row}>
        <Text style={[styles.callsign, styles.flex]}>
          On {callsign.trim()}
          {crew.length ? ` with ${crew.join(", ")}` : ""}
        </Text>
        <Button label="Leave callsign" onPress={() => setCallsign("")} />
      </View>
    );
  }
  const go = () => {
    const cs = typed.trim();
    if (!cs) return;
    Keyboard.dismiss();
    // One already in use is joined as it's written there.
    setCallsign(inUse.find((c) => sameCallsign(c.callsign, cs))?.callsign ?? cs);
    setTyped("");
  };
  return (
    <View style={styles.block}>
      <Text style={styles.meta}>Not on a callsign. Join one, or start your own.</Text>
      {inUse.map((c) => (
        <View key={c.callsign} style={styles.row}>
          <Text style={[styles.callsign, styles.flex]}>
            {c.callsign} · {c.names.join(", ")}
          </Text>
          <Button label="Join" accessibilityLabel={`Join ${c.callsign}`} variant="primary" onPress={() => setCallsign(c.callsign)} />
        </View>
      ))}
      <TextInput
        accessibilityLabel="New callsign"
        value={typed}
        onChangeText={setTyped}
        placeholder="New callsign, e.g. NI-31"
        placeholderTextColor={palette.muted}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={MAX_WHO}
        style={styles.input}
      />
      <Button label="Start callsign" onPress={go} />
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
  flex: { flex: 1 },
  input: {
    minHeight: 48,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    color: colors.fg,
    backgroundColor: colors.panel,
    fontFamily: fonts.body,
    fontSize: 17,
  },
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
