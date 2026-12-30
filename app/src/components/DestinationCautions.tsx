// Colleagues' cautions at a destination, shown as soon as it's chosen (route
// card) and again on the navigation screen: before setting off, not only
// within 150 m of it. Newest first; the sender and how long ago on each.
// None is ever left out: past CAUTIONS_WITHOUT_SCROLL the count and every type
// stay in sight at the top, and the full list scrolls below them, so a long
// list can't push the turn or the routes off the screen.
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { byLabel } from "../team/names";
import { cautionLine, cautionsAt, cautionTypes, CAUTIONS_WITHOUT_SCROLL } from "../team/messages";
import { useTeam } from "../team/TeamProvider";
import { colors, fonts } from "../theme";
import { useTextStyles } from "../textSize";
import { ago, useNow } from "./TeamSection";

export function DestinationCautions({ point }: { point: { lat: number; lng: number } }) {
  const styles = useTextStyles(baseStyles);
  const { messages } = useTeam();
  const now = useNow();
  const { height } = useWindowDimensions();
  const here = cautionsAt(messages, point);
  if (!here.length) return null;
  const many = here.length > CAUTIONS_WITHOUT_SCROLL;
  const lines = here.map((m) => (
    <Text key={m.id} style={styles.line} accessibilityLabel={`Caution from ${m.cs}: ${cautionLine(m)}`}>
      {cautionLine(m)}
      <Text style={styles.from}>{` · ${m.mine ? "you" : byLabel(m)}, ${ago(now - m.at)}`}</Text>
    </Text>
  ));
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Text style={styles.title}>{many ? `⚠ ${here.length} CAUTIONS · SCROLL FOR ALL` : "⚠ CAUTION AT DESTINATION"}</Text>
      {many ? (
        <>
          <Text style={styles.line}>{cautionTypes(here)}</Text>
          <ScrollView
            style={[styles.list, { maxHeight: height < 700 ? 44 : 66 }]}
            contentContainerStyle={styles.listContent}
            nestedScrollEnabled
            persistentScrollbar
          >
            {lines}
          </ScrollView>
        </>
      ) : (
        lines
      )}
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
  list: { flexGrow: 0 },
  listContent: { gap: 4 },
  title: { color: colors.amber, fontFamily: fonts.displayBold, fontSize: 14, letterSpacing: 1 },
  line: { color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 16, lineHeight: 21 },
  from: { color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
});
