// Sending a team message: a place to go or a caution (from a place picked on
// the map or searched for), or a note. To one callsign or everyone. Says
// plainly who can read it, how long it lasts, and that it may not arrive.
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { callsignsInUse, whoLabel } from "../team/names";
import { CAUTION_TAGS, MAX_TEXT, MESSAGE_KINDS, type CautionTag, type MessageKind, type MessagePlace } from "../team/messages";
import { SEARCH_RADII } from "../team/signals";
import { EmerSheet } from "./TeamSafety";
import { useSession } from "../session/SessionProvider";
import { useTeam, type SendTo } from "../team/TeamProvider";
import { colors, fonts } from "../theme";
import { useColors, useTextStyles } from "../textSize";

/** Shown where a caution is typed. */
const CAUTION_REMINDER = "Don’t type names or personal details.";

/** How long "Sent" stays up before the sheet closes. */
const SENT_SHOWN_MS = 1500;

export function SendToTeam({ place, onClose }: { place?: MessagePlace; onClose: () => void }) {
  const styles = useTextStyles(baseStyles);
  const palette = useColors();
  const team = useTeam();
  const { callsign, setCallsign } = useSession();
  const hasCallsign = team.signAs.length > 0;
  const kinds = MESSAGE_KINDS.filter((k) => (place ? k.needsPlace : !k.needsPlace));
  const [kind, setKind] = useState<MessageKind>(kinds[0]!.id);
  // On a place: also an EMER there, or an area search around it.
  const [special, setSpecial] = useState<"emer" | "search" | null>(null);
  const [radius, setRadius] = useState<number>(600);
  const [to, setTo] = useState<SendTo | null>(null);
  const [text, setText] = useState("");
  // What a caution is about (optional): one tap, read the same on every phone.
  const [tag, setTag] = useState<CautionTag | null>(null);
  const [state, setState] = useState<{ status: "idle" | "sending" | "sent" | "error"; error?: string }>({ status: "idle" });
  // Only colleagues with a callsign can be picked: "No callsign" says nothing about who it is.
  const others = team.contacts.filter((m) => !m.me && m.callsign.trim() && m.callsign !== "No callsign");
  // A callsign with a crew: one tap for all of them.
  const crews = callsignsInUse(others).filter((c) => c.memberIds.length > 1);
  const isTo = (ids: string[]) => to?.memberIds.join() === ids.join();
  const needsText = special !== "search" && kind !== "go" && !(kind === "caution" && tag);
  const typingCaution = !special && kind === "caution";
  const done = state.status === "sent";
  const canSend = hasCallsign && state.status !== "sending" && !done && (!needsText || text.trim().length > 0);

  const chip = (key: string, label: string, on: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={[styles.chip, on && styles.chipOn]}
    >
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );

  const send = async () => {
    setState({ status: "sending" });
    try {
      if (special === "search" && place) await team.startSearch({ place, r: radius, text });
      else await team.send({ kind, to, text, place, ...(kind === "caution" && tag ? { tag } : {}) });
      setState({ status: "sent" });
      // Long enough to read; the button itself says so (PM desk test, 28 Nov:
      // a Go here sheet closed with "Sent." scrolled out of sight).
      setTimeout(onClose, SENT_SHOWN_MS);
    } catch (e) {
      setState({ status: "error", error: (e as Error).message });
    }
  };

  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <ScrollView style={styles.sheet} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>Send to the team</Text>
          {/* Not in a team: said plainly, before anything is filled in (UX31). */}
          {!team.code && (
            <Text style={styles.errorBig}>You’re not in a team: start or join one in Session → Team.</Text>
          )}
          {/* It goes out under your callsign, so you must have one. */}
          {hasCallsign ? (
            <Text style={styles.from}>From {team.signAs}</Text>
          ) : (
            <>
              <Text style={styles.errorBig}>Put your callsign in first.</Text>
              <TextInput
                accessibilityLabel="Your callsign"
                value={callsign}
                onChangeText={setCallsign}
                placeholder="Your callsign, e.g. NI-31"
                placeholderTextColor={palette.muted}
                autoCapitalize="characters"
                autoCorrect={false}
                style={[styles.input, styles.callsignInput]}
              />
            </>
          )}
          {place && <Text style={styles.place}>{place.label}</Text>}
          <View style={styles.row}>
            {kinds.map((k) =>
              chip(k.id, k.label, !special && kind === k.id, () => {
                setSpecial(null);
                setKind(k.id);
              }),
            )}
            {place && chip("search", "Area search here", special === "search", () => setSpecial("search"))}
            {place && chip("emer", "EMER here", special === "emer", () => setSpecial("emer"))}
          </View>
          {special === "emer" && place && <EmerSheet place={place} onClose={onClose} />}
          {typingCaution && (
            <>
              <Text style={styles.label}>About</Text>
              <View style={styles.row}>
                {CAUTION_TAGS.map((t) => chip(`tag-${t.id}`, t.label, tag === t.id, () => setTag(tag === t.id ? null : t.id)))}
              </View>
            </>
          )}
          {special === "search" ? (
            <>
              <Text style={styles.label}>Radius</Text>
              <View style={styles.row}>
                {SEARCH_RADII.map((r) =>
                  chip(`r${r}`, r < 1000 ? `${r} m` : `${r / 1000} km`, radius === r, () => setRadius(r)),
                )}
              </View>
              <Text style={styles.small}>
                Invites the whole team. Units who join share their position while searching.
              </Text>
            </>
          ) : (
            <>
              <Text style={styles.label}>To</Text>
              <View style={styles.row}>
                {chip("all", "Everyone", to === null, () => setTo(null))}
                {crews.map((c) =>
                  chip(`crew-${c.callsign}`, `${c.callsign} (all ${c.memberIds.length})`, isTo(c.memberIds), () =>
                    setTo({ memberIds: c.memberIds, label: c.callsign }),
                  ),
                )}
                {others.map((m) =>
                  chip(m.memberId, whoLabel(m), isTo([m.memberId]), () => setTo({ memberIds: [m.memberId], label: m.name ?? m.callsign })),
                )}
              </View>
            </>
          )}
          {/* Above the box, so it stays in view while typing. Nothing to tap or confirm. */}
          {typingCaution && <Text style={styles.reminder}>{CAUTION_REMINDER}</Text>}
          <TextInput
            accessibilityLabel="Message"
            accessibilityHint={typingCaution ? CAUTION_REMINDER : undefined}
            value={text}
            onChangeText={(t) => setText(t.slice(0, MAX_TEXT))}
            placeholder={
              special === "search"
                ? "What's being searched for, e.g. shoplifter, grey hoodie"
                : kind === "caution"
                  ? "What to watch for, e.g. dog loose, side gate"
                  : kind === "go"
                    ? "Note (optional)"
                    : "Note"
            }
            placeholderTextColor={palette.muted}
            multiline
            style={styles.input}
          />
          <Text style={styles.small}>
            Everyone in the team can read it. Encrypted, and deleted within 12 hours. Only send what your
            organisation allows. Not for anything urgent: it can be late or not arrive.
          </Text>
          {state.status === "error" && <Text style={styles.error}>{state.error}</Text>}
          {state.status === "sent" && <Text style={styles.sent}>Sent.</Text>}
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              disabled={!canSend}
              onPress={() => void send()}
              style={({ pressed }) => [
                styles.send,
                done && styles.sendDone,
                !canSend && !done && { opacity: 0.4 },
                pressed && { opacity: 0.85 },
              ]}
            >
              <Text style={styles.sendText}>
                {state.status === "sending"
                  ? "Sending…"
                  : state.status === "sent"
                    ? "Sent ✓"
                    : special === "search"
                      ? "Start search"
                      : "Send"}
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onClose} style={styles.cancel}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const baseStyles = StyleSheet.create({
  errorBig: { color: colors.amber, fontFamily: fonts.bodySemiBold, fontSize: 16, lineHeight: 22 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" },
  sheet: { maxHeight: "90%", backgroundColor: colors.bg, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  content: { padding: 20, gap: 12 },
  title: { color: colors.fg, fontFamily: fonts.displayBold, fontSize: 22 },
  place: { color: colors.fg, fontFamily: fonts.displaySemiBold, fontSize: 17 },
  from: { color: colors.muted, fontFamily: fonts.bodySemiBold, fontSize: 15 },
  callsignInput: { minHeight: 0, fontFamily: fonts.mono, fontSize: 20 },
  label: { color: colors.muted, fontFamily: fonts.displaySemiBold, fontSize: 13, letterSpacing: 1.2, textTransform: "uppercase" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  chip: { borderColor: colors.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10 },
  chipOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  chipText: { color: colors.fg, fontFamily: fonts.body, fontSize: 15 },
  chipTextOn: { color: "#ffffff", fontFamily: fonts.bodyMedium },
  input: {
    minHeight: 80,
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 10,
    color: colors.fg,
    fontFamily: fonts.body,
    fontSize: 16,
    padding: 12,
    textAlignVertical: "top",
  },
  reminder: { color: colors.fg, fontFamily: fonts.bodyMedium, fontSize: 15, lineHeight: 20 },
  small: { color: colors.muted, fontFamily: fonts.body, fontSize: 13, lineHeight: 18 },
  error: { color: colors.warn, fontFamily: fonts.bodySemiBold, fontSize: 15 },
  sent: { color: colors.ok, fontFamily: fonts.bodySemiBold, fontSize: 15 },
  send: {
    minHeight: 52,
    paddingHorizontal: 28,
    borderRadius: 12,
    backgroundColor: colors.amber,
    alignItems: "center",
    justifyContent: "center",
  },
  sendDone: { backgroundColor: colors.ok },
  sendText: { color: "#1a1200", fontFamily: fonts.displayBold, fontSize: 18 },
  cancel: { minHeight: 52, paddingHorizontal: 16, justifyContent: "center" },
  cancelText: { color: colors.muted, fontFamily: fonts.displaySemiBold, fontSize: 16 },
});
