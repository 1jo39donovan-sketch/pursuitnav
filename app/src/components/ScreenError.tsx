// What a screen shows instead of crashing the app (each route exports one as
// its ErrorBoundary). Plain colours and no app state, so it still draws when
// the thing that failed was the app's own settings or providers.
import { usePathname, type ErrorBoundaryProps } from "expo-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { BUILD_ID } from "../build";
import { SUPPORT_EMAIL } from "../config";
import { noteScreenError } from "../problems/lastError";
import { errorEmail, errorReport } from "./errorReport";

export function ScreenError({ error, retry, children }: ErrorBoundaryProps & { children?: ReactNode }) {
  // The crew sees plain words (stress test, 4 Dec: "TypeError: Cannot read
  // properties of null…" meant nothing to a crew), with a short error code,
  // the build and the screen underneath, and the error itself a tap away,
  // so a fault can be reported and found fast (Josh, 6 Dec 2026).
  const screen = useScreenPath();
  const report = useMemo(() => errorReport(error, BUILD_ID, Platform.OS, screen), [error, screen]);
  const [details, setDetails] = useState(false);
  useEffect(() => {
    console.warn(`Screen error ${report.code}: ${report.summary}`);
    noteScreenError(report.code);
  }, [report]);
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Something went wrong</Text>
      <Text style={styles.text}>
        BlueRoute hit a problem on this screen. Your log, settings and saved places are safe.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => void retry()}
        style={({ pressed }) => [styles.button, pressed && { opacity: 0.8 }]}
      >
        <Text style={styles.buttonText}>Try again</Text>
      </Pressable>
      {children}
      <View style={styles.report} accessibilityRole="text">
        <Text style={styles.small}>
          Error reference <Text style={styles.code}>{report.code}</Text> · build {report.build} · {report.platform} ·{" "}
          {report.screen}
        </Text>
        {details && (
          <Text style={styles.small} selectable>
            {report.summary}
            {report.where ? `\n${report.where}` : ""}
          </Text>
        )}
        <Text style={styles.small}>
          Email support opens an email to us. Emails are stored in the United States. Don’t include names, addresses or
          anything about a job.
        </Text>
        <View style={styles.row}>
          <Pressable accessibilityRole="button" onPress={() => setDetails((d) => !d)} style={styles.link}>
            <Text style={styles.linkText}>{details ? "Hide details" : "Show details"}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => void Linking.openURL(errorEmail(report, SUPPORT_EMAIL)).catch(() => setDetails(true))}
            style={styles.link}
          >
            <Text style={styles.linkText}>Email support</Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}

/** The screen it happened on ("/navigate"), or "unknown" if the router itself failed. */
function useScreenPath(): string {
  try {
    return usePathname() || "/";
  } catch {
    return "unknown";
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#0c1220" },
  content: { padding: 24, paddingTop: 80, gap: 16 },
  title: { color: "#ffffff", fontSize: 26, fontWeight: "700" },
  text: { color: "#c7cfdd", fontSize: 17, lineHeight: 24 },
  button: {
    minHeight: 56,
    borderRadius: 12,
    backgroundColor: "#ffb627",
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { color: "#1a1200", fontSize: 20, fontWeight: "700" },
  report: { gap: 8, marginTop: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: "#26324a" },
  small: { color: "#8c98b0", fontSize: 14, lineHeight: 20 },
  code: { color: "#ffffff", fontWeight: "700" },
  row: { flexDirection: "row", gap: 20 },
  link: { minHeight: 44, justifyContent: "center" },
  linkText: { color: "#3d8bff", fontSize: 16, fontWeight: "600" },
});
