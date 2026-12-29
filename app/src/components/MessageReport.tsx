// Report and Block on a message from a colleague. Report first says what the
// email will hold and that emails are stored in the United States, then opens
// it in the crew's own mail app (nothing is sent by BlueRoute). The message's
// text, place and sender are left out unless the crew ticks to include them.
// Block asks once, then hides that sender's messages on this phone until it
// leaves or changes team.
import Constants from "expo-constants";
import { useState } from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { SUPPORT_EMAIL } from "../config";
import type { TeamMessage } from "../team/messages";
import { reportContent, reportUrl } from "../team/moderation";
import { useTeam } from "../team/TeamProvider";
import { colors, fonts } from "../theme";
import { useTextStyles } from "../textSize";

export function MessageReport({ m, onDone }: { m: TeamMessage; onDone?: () => void }) {
  const styles = useTextStyles(baseStyles);
  const { block } = useTeam();
  const [asking, setAsking] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [include, setInclude] = useState(false);
  const [noMail, setNoMail] = useState(false);
  if (m.mine) return null;
  const content = reportContent(m);
  const startReport = (on: boolean) => {
    setInclude(false);
    setReporting(on);
  };
  const report = () => {
    const url = reportUrl(m, SUPPORT_EMAIL, Constants.expoConfig?.version ?? "unknown", Platform.OS, include);
    startReport(false);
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
            {include
              ? `This email includes the ${content}. Emails are stored in the United States. Remove anything sensitive before you send it.`
              : "This email says what type of message it was and when it was sent, not who sent it or what it says. Emails are stored in the United States."}
          </Text>
          <Pressable
            accessibilityRole="checkbox"
            aria-checked={include}
            accessibilityLabel={`Include the ${content}`}
            onPress={() => setInclude(!include)}
            style={styles.check}
          >
            <View style={[styles.box, include && styles.boxOn]}>
              <Text style={styles.tick}>{include ? "✓" : ""}</Text>
            </View>
            <Text style={[styles.text, styles.checkText]}>Include the {content}</Text>
          </Pressable>
          <Small label="Open email" onPress={report} />
          <Small label="Cancel" onPress={() => startReport(false)} />
        </View>
      ) : (
        <View style={styles.row}>
          <Small label="Report" onPress={() => startReport(true)} />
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
  check: {
    flexBasis: "100%",
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  checkText: { flexShrink: 1 },
  box: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.muted,
    alignItems: "center",
    justifyContent: "center",
  },
  boxOn: { borderColor: colors.blue },
  tick: { color: colors.blue, fontFamily: fonts.displaySemiBold, fontSize: 14 },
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
