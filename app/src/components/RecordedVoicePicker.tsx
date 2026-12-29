// Account → Map and voice: BlueRoute's recorded voice, Emma (the default) or
// George, with a sample so the crew hear the voice the app will use. The
// phone's own voice (below it) is only the automatic fallback.
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { playVoiceSample, recordedVoice, setRecordedVoice } from "../navigation/clipPlayer";
import { RECORDED_VOICES, SAMPLE_CLIPS, type RecordedVoice } from "../navigation/clips";
import { colors, fonts } from "../theme";
import { useTextStyles } from "../textSize";
import { Button } from "./Button";

export function RecordedVoicePicker() {
  const styles = useTextStyles(baseStyles);
  const [voice, setVoice] = useState<RecordedVoice>(() => recordedVoice());
  const [sample, setSample] = useState<"idle" | "playing" | "failed">("idle");
  const play = (v: RecordedVoice) => {
    setSample("playing");
    void playVoiceSample(SAMPLE_CLIPS, v).then((ok) => setSample(ok ? "idle" : "failed"));
  };
  return (
    <View style={styles.field}>
      <Text style={styles.label}>Recorded voice</Text>
      <View style={styles.chips}>
        {RECORDED_VOICES.map((v) => {
          const on = voice === v.id;
          return (
            <Pressable
              key={v.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => {
                setRecordedVoice(v.id);
                setVoice(v.id);
              }}
              style={[styles.chip, on && styles.chipOn]}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>
                {v.name}
                {v.id === "emma" ? " (default)" : ""}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Button
        label={sample === "playing" ? "Playing…" : `Play ${RECORDED_VOICES.find((v) => v.id === voice)!.name}`}
        onPress={() => play(voice)}
      />
      {sample === "failed" && (
        <Text style={styles.warn} accessibilityLiveRegion="polite">
          The sample didn’t play. Check the volume; prompts still use the phone’s voice if a recording won’t play.
        </Text>
      )}
      <Text style={styles.meta}>
        Used for EMER callsigns and fixed prompts such as “Turn left now” and “Re-routing”. Road names and distances
        are still said by the phone’s voice.
      </Text>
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
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderColor: colors.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 12 },
  chipOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  chipText: { color: colors.fg, fontFamily: fonts.body, fontSize: 14 },
  chipTextOn: { color: "#ffffff", fontFamily: fonts.bodyMedium },
  meta: { color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
  warn: { color: colors.amber, fontFamily: fonts.bodyMedium, fontSize: 13 },
});
