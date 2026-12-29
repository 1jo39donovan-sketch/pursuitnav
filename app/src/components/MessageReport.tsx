// Report and Block on a message from a colleague. Report first says what the
// email will hold and that emails are stored in the United States, then opens
// it in the crew's own mail app with the message filled in (nothing is sent by
// BlueRoute). Block asks once, then hides that sender's messages on
// this phone until it leaves or changes team.
import Constants from "expo-constants";
import { useState } from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { SUPPORT_EMAIL } from "../config";
import type { TeamMessage } from "../team/messages";
import { reportUrl } from "../team/moderation";
import { useTeam } from "../team/TeamProvider";
import { colors, fonts } from "../theme";
import { useTextStyles } from "../textSize";

export function MessageReport({ m, onDone }: { m: TeamMessage; onDone?: () => void }) {
  const styles = useTextStyles(baseStyles);
  const { block } = useTeam();
  const [asking, setAsking] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [noMail, setNoMail] = useState(false);
  if (m.mine) return null;
  const report = () => {
    const url = reportUrl(m, SUPPORT_EMAIL, Constants.expoConfig?.version ?? "unknown", Platform.OS);
    setReporting(false);
    Linking.openURL(url).catch(() => setNoMail(true));
  };
  return (
    <View style={styles.wrap}>
      {asking ? (
        <View style={styles.row}>
          <Text style={styles.ask}>Block {m.cs}? You won’t see their messages until you leave this team.</Text>
          <Small
            label="Block"
            danger
            onPress={() => {
              block(m.from);
              setAsking(false);
              onDone?.();
            }}
          />
          <Small label="Cancel" onPress={() => setAsking(false)} />
        </View>
      ) : reporting ? (
        <View style={styles.row}>
          <Text style={styles.ask}>
            This email includes the message{m.place ? ", its place" : ""} and the sender’s callsign. Emails are stored in
            the United States. Remove anything sensitive before you send it.
          </Text>
          <Small label="Open email" onPress={report} />
          <Small label="Cancel" onPress={() => setReporting(false)} />
        </View>
      ) : (
        <View style={styles.row}>
          <Small label="Report" onPress={() => setReporting(true)} />
          <Small label="Block sender" onPress={() => setAsking(true)} />
        </View>
      )}
      {noMail && <Text style={styles.ask}>No mail app opened: email {SUPPORT_EMAIL} about this message.</Text>}
    </View>
  );
}

function Small({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) {
  const styles = useTextStyles(baseStyles);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.button, danger && styles.danger, pressed && { opacity: 0.85 }]}
    >
      <Text style={[styles.text, danger && styles.dangerText]}>{label}</Text>
    </Pressable>
  );
}

const baseStyles = StyleSheet.create({
  wrap: { gap: 6 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  ask: {
    flexBasis: "100%",
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 13,
  },
  button: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
  },
  text: {
    color: colors.muted,
    fontFamily: fonts.displaySemiBold,
    fontSize: 14,
  },
  danger: { borderColor: colors.warn },
  dangerText: { color: colors.warn },
});
