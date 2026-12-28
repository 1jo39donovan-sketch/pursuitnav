// Colleagues' cautions at a destination, shown as soon as it's chosen (route
// card) and again on the navigation screen: before setting off, not only
// within 150 m of it. Newest first; the sender and how long ago on each.
import { StyleSheet, Text, View } from "react-native";

import { cautionLine, cautionsAt } from "../team/messages";
import { useTeam } from "../team/TeamProvider";
import { colors, fonts } from "../theme";
import { useTextStyles } from "../textSize";
import { ago, useNow } from "./TeamSection";

export function DestinationCautions({ point }: { point: { lat: number; lng: number } }) {
  const styles = useTextStyles(baseStyles);
  const { messages } = useTeam();
  const now = useNow();
  const here = cautionsAt(messages, point);
  if (!here.length) return null;
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Text style={styles.title}>⚠ CAUTION AT DESTINATION</Text>
      {here.slice(0, 3).map((m) => (
        <Text key={m.id} style={styles.line} accessibilityLabel={`Caution from ${m.cs}: ${cautionLine(m)}`}>
          {cautionLine(m)}
          <Text style={styles.from}>{` · ${m.mine ? "you" : m.cs}, ${ago(now - m.at)}`}</Text>
        </Text>
      ))}
      {here.length > 3 && <Text style={styles.from}>{`+${here.length - 3} more on Session`}</Text>}
    </View>
  );
}

const baseStyles = StyleSheet.create({
  box: {
    borderColor: colors.amber,
    borderWidth: 2,
    borderRadius: 10,
    padding: 10,
    gap: 4,
    marginTop: 6,
  },
  title: { color: colors.amber, fontFamily: fonts.displayBold, fontSize: 14, letterSpacing: 1 },
  line: { color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 16, lineHeight: 21 },
  from: { color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
});
