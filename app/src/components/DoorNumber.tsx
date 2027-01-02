// On a tapped building's card: add the door number the map is missing, or
// take a wrong added one off.
import { useState } from "react";
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { addDoor, removeDoor, streetsFor } from "../doors/addedDoors";
import { doorNumber, whyNoSave, type AddedDoor } from "../doors/doors";
import { colors, fonts } from "../theme";
import { useColors, useThemed } from "../textSize";

interface Props {
  /** Where the number is saved. */
  at: { lat: number; lng: number };
  /** In a permanent team, which the numbers are shared in. */
  on: boolean;
  /** The number the team added here, if any. */
  added?: AddedDoor;
  /** Typing: the card makes room for the keyboard. */
  onTyping: (typing: boolean) => void;
}

export function DoorNumber({ at, on, added, onTyping }: Props) {
  const palette = useColors();
  const styles = useThemed(baseStyles);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const number = doorNumber(text);
  // The streets by it. With more than one the officer picks: a terrace can back onto the next street.
  const [streets, setStreets] = useState<string[]>([]);
  const [street, setStreet] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  // Why there are no streets. Kept apart from the note, which goes as soon as they type.
  const [problem, setProblem] = useState<{ text: string; again: boolean } | null>(null);
  const ready = !!number && !!street && !busy;
  const said = whyNoSave({ typed: text, looking, problem: problem?.text ?? null, street }) ?? note;

  const findStreets = async () => {
    setLooking(true);
    setProblem(null);
    const found = await streetsFor(at);
    setLooking(false);
    setStreets(found.streets);
    if (found.streets.length === 1) setStreet(found.streets[0]!);
    if (found.problem) setProblem({ text: found.problem, again: !!found.again });
  };

  const start = async () => {
    if (!on) return setNote("Only a permanent team can add numbers. See Session, Team.");
    setNote(null);
    setText("");
    setStreet(null);
    setStreets([]);
    setOpen(true);
    onTyping(true);
    await findStreets();
  };

  const close = () => {
    // Before the box goes: once it has, Android leaves the keyboard up, over the card.
    Keyboard.dismiss();
    setOpen(false);
    onTyping(false);
  };
  const save = async () => {
    // A colleague's number got here while this one was being typed.
    if (added) return close();
    if (!number || !street || busy) return;
    Keyboard.dismiss();
    setBusy(true);
    const { saved, text: answer } = await addDoor(at, number, street);
    setBusy(false);
    setNote(answer);
    if (saved) close();
  };
  const wrong = async () => {
    if (!added || busy) return;
    setBusy(true);
    const problem = await removeDoor(added.id);
    setBusy(false);
    setNote(problem ?? "Taken off your team’s map.");
  };

  // Not while typing: the box has to close first, or its keyboard stays up.
  if (added && !open)
    return (
      <View style={styles.row}>
        <Text style={styles.note}>{note ?? "Number added by your team"}</Text>
        <Pressable accessibilityRole="button" onPress={() => void wrong()} disabled={busy} hitSlop={10} style={styles.link}>
          {busy ? <ActivityIndicator color={palette.fg} /> : <Text style={styles.linkText}>Wrong number</Text>}
        </Pressable>
      </View>
    );

  if (!open)
    return (
      <View style={styles.row}>
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {note ?? "No number on the map"}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void start()}
          hitSlop={10}
          style={styles.add}
        >
          <Text style={styles.linkText}>Add number</Text>
        </Pressable>
      </View>
    );

  return (
    <View style={styles.form}>
      <Text style={styles.note}>Only what you’ve seen on the door, not from another map or system.</Text>
      <View style={styles.row}>
        <TextInput
          value={text}
          onChangeText={(t) => {
            setText(t);
            setNote(null);
          }}
          onSubmitEditing={() => void save()}
          placeholder="14, 14A or 12-16"
          placeholderTextColor={palette.muted}
          accessibilityLabel="Door number"
          autoFocus
          autoCorrect={false}
          autoCapitalize="characters"
          keyboardType="numbers-and-punctuation"
          returnKeyType="done"
          maxLength={11}
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !ready }}
          disabled={!ready}
          onPress={() => void save()}
          style={[styles.save, !ready && { opacity: 0.5 }]}
        >
          {busy ? <ActivityIndicator color="#1a1200" /> : <Text style={styles.saveText}>Save</Text>}
        </Pressable>
        <Pressable accessibilityRole="button" onPress={close} hitSlop={8} style={styles.link}>
          <Text style={styles.linkText}>Cancel</Text>
        </Pressable>
      </View>
      {streets.length > 0 && (
        <View style={styles.streets} accessibilityRole="radiogroup" accessibilityLabel="Street">
          {streets.map((s) => (
            <Pressable
              key={s}
              accessibilityRole="radio"
              accessibilityState={{ checked: s === street }}
              onPress={() => setStreet(s)}
              style={[styles.street, s === street && styles.streetOn]}
            >
              <Text style={[styles.streetText, s === street && styles.streetTextOn]}>{s}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {said && (
        <View style={styles.row}>
          <Text style={[styles.note, styles.warn]} accessibilityRole="alert">
            {said}
          </Text>
          {problem?.again && (
            <Pressable accessibilityRole="button" onPress={() => void findStreets()} hitSlop={8} style={styles.link}>
              <Text style={styles.linkText}>Try again</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

/** From too far out to tap a building: the way in to one. */
export function ZoomInToAdd({ onZoom }: { onZoom: () => void }) {
  const styles = useThemed(baseStyles);
  return (
    <View style={styles.row}>
      <Text style={styles.note}>To add a door number</Text>
      <Pressable accessibilityRole="button" onPress={onZoom} hitSlop={10} style={styles.add}>
        <Text style={styles.linkText}>Zoom in</Text>
      </Pressable>
    </View>
  );
}

const baseStyles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
  form: { gap: 4, marginTop: 4 },
  note: { flex: 1, color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
  warn: { color: colors.amber, fontFamily: fonts.bodyMedium },
  link: { minHeight: 40, justifyContent: "center" },
  add: { minHeight: 40, justifyContent: "center", borderColor: colors.blue, borderWidth: 1, borderRadius: 8, paddingHorizontal: 14 },
  linkText: { color: colors.blue, fontFamily: fonts.bodyMedium, fontSize: 15 },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 8,
    color: colors.fg,
    fontFamily: fonts.bodySemiBold,
    fontSize: 18,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  streets: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  street: { borderColor: colors.line, borderWidth: 1, borderRadius: 16, minHeight: 36, justifyContent: "center", paddingHorizontal: 12 },
  streetOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  streetText: { color: colors.fg, fontFamily: fonts.body, fontSize: 14 },
  streetTextOn: { color: "#ffffff", fontFamily: fonts.bodyMedium },
  save: { backgroundColor: colors.amber, borderRadius: 8, paddingVertical: 10, paddingHorizontal: 16 },
  saveText: { color: "#1a1200", fontFamily: fonts.displayBold, fontSize: 16, textTransform: "uppercase" },
});
