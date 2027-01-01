// Account → Notifications (iPhone): which team notifications this phone shows
// while another app is open or it's locked.
import { useEffect, useState } from "react";
import { AppState, Linking, StyleSheet, Switch, Text, View } from "react-native";

import { useColors, useTextStyles } from "../textSize";
import { useTeam } from "../team/TeamProvider";
import type { NoticeChoice } from "../team/teamNotices";
import { notificationsAllowed } from "../team/usePushAlerts";
import { colors, fonts } from "../theme";
import { Button } from "./Button";

const CHOICES: { id: NoticeChoice; label: string }[] = [
  { id: "message", label: "Team messages" },
  { id: "search", label: "Area searches" },
];

export function NotificationSettings() {
  const palette = useColors();
  const styles = useTextStyles(baseStyles);
  const { noticeChoices, setNoticeChoice } = useTeam();
  const [allowed, setAllowed] = useState(true);
  // Read again on coming back from the iPhone's Settings.
  useEffect(() => {
    let gone = false;
    const check = () =>
      void notificationsAllowed().then((a) => {
        if (!gone) setAllowed(a);
      });
    check();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") check();
    });
    return () => {
      gone = true;
      sub.remove();
    };
  }, []);
  return (
    <View style={styles.field}>
      {!allowed && (
        <>
          <Text style={styles.warning}>Notifications are off for BlueRoute on this iPhone, so none will show.</Text>
          <Button label="Open iPhone Settings" onPress={() => void Linking.openSettings()} />
        </>
      )}
      <Text style={styles.meta}>For when you’re in another app or the phone is locked. Off: messages aren’t read aloud then either.</Text>
      <View style={styles.row}>
        <Text style={styles.name}>EMER</Text>
        <Text style={styles.meta}>Always on</Text>
      </View>
      {CHOICES.map((c) => (
        <View key={c.id} style={styles.row}>
          <Text style={styles.name} nativeID={`notify-${c.id}`}>
            {c.label}
          </Text>
          <Switch
            accessibilityLabelledBy={`notify-${c.id}`}
            accessibilityLabel={c.label}
            value={noticeChoices[c.id]}
            onValueChange={(on) => setNoticeChoice(c.id, on)}
            trackColor={{ false: palette.line, true: palette.amber }}
          />
        </View>
      ))}
    </View>
  );
}

const baseStyles = StyleSheet.create({
  field: { gap: 12 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, minHeight: 36 },
  name: { color: colors.fg, fontFamily: fonts.bodyMedium, fontSize: 16, flex: 1 },
  meta: { color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
  warning: { color: colors.amber, fontFamily: fonts.bodyMedium, fontSize: 14 },
});
