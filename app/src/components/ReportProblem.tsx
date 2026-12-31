// "Report a problem" in Account: pick what it's about, say what happened,
// send. It goes to BlueRoute's own server, not through a mail app
// (problems/problems.ts says exactly what's in it).
import Constants from "expo-constants";
import { useState } from "react";
import { Platform, Pressable, Text, TextInput, View } from "react-native";

import { BUILD_ID } from "../build";
import { API_URL } from "../config";
import { lastErrorCode } from "../problems/lastError";
import { KINDS, MAX_TEXT, sendReport, type Kind } from "../problems/problems";
import { useColors, useTextStyles } from "../textSize";
import { Button } from "./Button";
import { settingsStyles } from "./SettingsSection";

export function ReportProblem() {
  const styles = useTextStyles(settingsStyles);
  const palette = useColors();
  const [kind, setKind] = useState<Kind | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error] = useState(lastErrorCode);

  const send = async () => {
    if (sending) return;
    if (!kind) return setNote("Pick what it’s about.");
    if (!text.trim()) return setNote("Say what went wrong.");
    setSending(true);
    setNote(null);
    const failed = await sendReport(API_URL, {
      kind,
      text,
      version: `${Constants.expoConfig?.version ?? "unknown"} ${BUILD_ID}`,
      platform: Platform.OS,
      error,
    });
    setSending(false);
    setNote(failed ?? "Sent. Thank you.");
    if (failed) return;
    setKind(null);
    setText("");
  };

  return (
    <View style={styles.field}>
      <View style={styles.chips} accessibilityLabel="What it’s about">
        {KINDS.map((k) => {
          const on = kind === k.id;
          return (
            <Pressable
              key={k.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => {
                setKind(k.id);
                setNote(null);
              }}
              style={[styles.chip, styles.vehicleChip, on && styles.chipOn]}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{k.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        accessibilityLabel="What went wrong"
        placeholder="What went wrong?"
        placeholderTextColor={palette.muted}
        value={text}
        onChangeText={(t) => {
          setText(t);
          setNote(null);
        }}
        maxLength={MAX_TEXT}
        multiline
        style={[styles.input, { minHeight: 110, textAlignVertical: "top" }]}
      />
      <Text style={styles.placeMeta}>
        Don’t include names, addresses or anything about a job. Sent with the app version and phone type
        {error ? `, and error ${error}` : ""}. We can’t reply.
      </Text>
      <Button label={sending ? "Sending…" : "Send report"} variant="primary" onPress={() => void send()} />
      {note && (
        <Text style={styles.placeName} accessibilityLiveRegion="polite">
          {note}
        </Text>
      )}
    </View>
  );
}
