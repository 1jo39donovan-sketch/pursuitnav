import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { areaSummary, bcuFor } from "../search/boroughGroups";
import { useSession } from "../session/SessionProvider";
import { colors, fonts } from "../theme";
import { useThemed } from "../textSize";

export function Header() {
  const styles = useThemed(baseStyles);
  const insets = useSafeAreaInsets();
  const { callsign, boroughs, service } = useSession();
  // The same area name as Profile and Favourites: the BCU for police (W34).
  const bcu = service === "police" || service === null ? bcuFor(boroughs) : null;
  const area = bcu?.name ?? areaSummary(boroughs, true);
  return (
    <View
      style={[
        styles.bar,
        { paddingTop: insets.top + 12, paddingLeft: insets.left + 16, paddingRight: insets.right + 16 },
      ]}
    >
      <Text style={styles.brand}>
        Blue<Text style={styles.brandAccent}>Route</Text>
      </Text>
      <View style={styles.session}>
        <Text style={styles.callsignStrong} numberOfLines={1}>
          {callsign || "No callsign"}
        </Text>
        <Text style={styles.callsign} numberOfLines={1}>
          {area}
        </Text>
      </View>
    </View>
  );
}

const baseStyles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    backgroundColor: colors.bg,
  },
  brand: {
    color: colors.fg,
    fontFamily: fonts.displayBold,
    fontSize: 22,
    letterSpacing: 0.2,
  },
  brandAccent: { color: colors.blue },
  session: { alignItems: "flex-end", flexShrink: 1, marginLeft: 12 },
  callsignStrong: { color: colors.amber, fontFamily: fonts.mono, fontSize: 12 },
  callsign: { color: colors.muted, fontFamily: fonts.mono, fontSize: 12 },
});
