// On a tapped building's card: add the door number the map is missing, or
// take a wrong added one off.
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { addDoor, doorCode, reportDoor, saveDoorCode, streetsFor } from "../doors/addedDoors";
import { doorNumber, type AddedDoor, type MyDoor } from "../doors/doors";
import { colors, fonts } from "../theme";
import { useColors, useThemed } from "../textSize";

interface Props {
  /** Where the number is saved. */
  at: { lat: number; lng: number };
  /** The confirmed number officers added here, if any. */
  added?: AddedDoor;
  /** This phone's own, waiting for a second person. */
  mine?: MyDoor;
  /** Typing: the card makes room for the keyboard. */
  onTyping: (typing: boolean) => void;
}

export function DoorNumber({ at, added, mine, onTyping }: Props) {
  const palette = useColors();
  const styles = useThemed(baseStyles);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const number = doorNumber(text);
  // No code on this phone yet: asked for once, then on to what they tapped.
  const [codeFor, setCodeFor] = useState<"add" | "wrong" | null>(null);
  // The streets by it. With more than one the officer picks: a terrace can back onto the next street.
  const [streets, setStreets] = useState<string[]>([]);
  const [street, setStreet] = useState<string | null>(null);
  const ready = !!number && !!street && !busy;

  const askCode = (then: "add" | "wrong") => {
    setNote(null);
    setText("");
    setCodeFor(then);
    onTyping(true);
  };
  const cancelCode = () => {
    setCodeFor(null);
    setNote(null);
    onTyping(false);
  };
  const saveCode = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const problem = await saveDoorCode(text);
    setBusy(false);
    if (problem) return setNote(problem);
    const then = codeFor;
    cancelCode();
    if (then === "add") void start();
    else void wrong();
  };

  const start = async () => {
    if (!doorCode()) return askCode("add");
    setNote(null);
    setText("");
    setStreet(null);
    setStreets([]);
    setOpen(true);
    onTyping(true);
    const found = await streetsFor(at);
    setStreets(found.streets);
    if (found.streets.length === 1) setStreet(found.streets[0]!);
    if (found.problem) setNote(found.problem);
  };

  const close = () => {
    setOpen(false);
    onTyping(false);
  };
  const save = async () => {
    if (!number || !street || busy) return;
    setBusy(true);
    const { saved, text: said } = await addDoor(at, number, street);
    setBusy(false);
    setNote(said);
    if (saved) close();
  };
  const wrong = async () => {
    if (!added || busy) return;
    if (!doorCode()) return askCode("wrong");
    setBusy(true);
    const problem = await reportDoor(added.id);
    setBusy(false);
    setNote(problem ?? "Taken off the map.");
  };

  if (codeFor)
    return (
      <View style={styles.form}>
        <Text style={styles.note}>Your code for door numbers. You’ll only need it once.</Text>
        <View style={styles.row}>
          <TextInput
            value={text}
            onChangeText={(t) => {
              setText(t);
              setNote(null);
            }}
            onSubmitEditing={() => void saveCode()}
            placeholder="Code"
            placeholderTextColor={palette.muted}
            accessibilityLabel="Your code for door numbers"
            autoFocus
            autoCorrect={false}
            autoCapitalize="characters"
            returnKeyType="done"
            maxLength={20}
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !text.trim() || busy }}
            disabled={!text.trim() || busy}
            onPress={() => void saveCode()}
            style={[styles.save, (!text.trim() || busy) && { opacity: 0.5 }]}
          >
            {busy ? <ActivityIndicator color="#1a1200" /> : <Text style={styles.saveText}>Next</Text>}
          </Pressable>
          <Pressable accessibilityRole="button" onPress={cancelCode} hitSlop={8} style={styles.link}>
            <Text style={styles.linkText}>Cancel</Text>
          </Pressable>
        </View>
        {note && (
          <Text style={[styles.note, styles.warn]} accessibilityRole="alert">
            {note}
          </Text>
        )}
      </View>
    );

  if (added)
    return (
      <View style={styles.row}>
        <Text style={styles.note}>{note ?? "Number added by officers"}</Text>
        <Pressable accessibilityRole="button" onPress={() => void wrong()} disabled={busy} hitSlop={10} style={styles.link}>
          {busy ? <ActivityIndicator color={palette.fg} /> : <Text style={styles.linkText}>Wrong number</Text>}
        </Pressable>
      </View>
    );

  if (!open)
    return (
      <View style={styles.row}>
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {note ?? (mine ? `You added ${mine.number}. Waiting for a second person.` : "No number on the map")}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void start()}
          hitSlop={10}
          style={styles.link}
        >
          <Text style={styles.linkText}>{mine ? "Change" : "Add number"}</Text>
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
      {note && (
        <Text style={[styles.note, styles.warn]} accessibilityRole="alert">
          {note}
        </Text>
      )}
    </View>
  );
}

const baseStyles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
  form: { gap: 4, marginTop: 4 },
  note: { flex: 1, color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
  warn: { color: colors.amber, fontFamily: fonts.bodyMedium },
  link: { minHeight: 40, justifyContent: "center" },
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
