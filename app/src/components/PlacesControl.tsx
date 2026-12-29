// "Places" button on the map, opening three switches: police stations as dots,
// the Tube and rail lines, and block and estate names. Field test, 12 Dec 2026: the map was "visually
// overwhelming" with 13 kinds of coloured dot, so everything else is left to
// search (still found by name or kind, just not dotted on the map).
import { useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";

import { colors, fonts } from "../theme";
import { useThemed, useColors } from "../textSize";

interface Props {
  police: boolean;
  onPolice: (on: boolean) => void;
  lines: boolean;
  onLines: (on: boolean) => void;
  blockNames: boolean;
  onBlockNames: (on: boolean) => void;
  /** Police stations dotted in your areas now, or null if place data isn't on the phone. */
  policeCount: number | null;
}

export function PlacesControl({ police, onPolice, lines, onLines, blockNames, onBlockNames, policeCount }: Props) {
  const palette = useColors();
  const styles = useThemed(baseStyles);
  const [open, setOpen] = useState(false);
  const anyOn = police || lines || blockNames;
  const row = (id: string, label: string, detail: string, value: boolean, set: (on: boolean) => void) => (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={styles.label} nativeID={id}>
          {label}
        </Text>
        <Text style={styles.note}>{detail}</Text>
      </View>
      <Switch
        accessibilityLabelledBy={id}
        value={value}
        onValueChange={set}
        trackColor={{ false: palette.line, true: palette.amber }}
      />
    </View>
  );

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)}
        style={[styles.button, anyOn && styles.buttonOn]}
      >
        <Text style={[styles.buttonText, anyOn && styles.buttonTextOn]}>Places</Text>
      </Pressable>
      {open && (
        <View style={styles.sheet}>
          {row(
            "places-police",
            "Police stations",
            policeCount === null
              ? "Place data hasn’t downloaded yet."
              : `${policeCount.toLocaleString("en-GB")} in your areas, custody marked`,
            police,
            onPolice,
          )}
          {row("places-lines", "Tube and rail lines", "Lines and stations in their colours", lines, onLines)}
          {row("places-blocks", "Block and estate names", "The blue names at street level", blockNames, onBlockNames)}
          <Text style={styles.note}>Anything else: search for it by name or kind (“coffee shops”, “schools”).</Text>
          <Pressable accessibilityRole="button" onPress={() => setOpen(false)} style={styles.link}>
            <Text style={styles.linkText}>Done</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const baseStyles = StyleSheet.create({
  wrap: { position: "absolute", top: 12, left: 12, right: 64, alignItems: "flex-start", gap: 8 },
  button: {
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  buttonOn: { borderColor: colors.amber },
  buttonText: { color: colors.fg, fontFamily: fonts.displaySemiBold, fontSize: 15, letterSpacing: 1, textTransform: "uppercase" },
  buttonTextOn: { color: colors.amber },
  sheet: {
    backgroundColor: colors.bg,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 12,
    alignSelf: "stretch",
  },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  rowText: { flex: 1, gap: 2 },
  label: { color: colors.fg, fontFamily: fonts.displaySemiBold, fontSize: 16 },
  note: { color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
  link: { alignSelf: "flex-end", paddingVertical: 4 },
  linkText: { color: colors.blue, fontFamily: fonts.bodyMedium, fontSize: 15 },
});
