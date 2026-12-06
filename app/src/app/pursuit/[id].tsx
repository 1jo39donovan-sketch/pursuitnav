// One pursuit record: the route on a map, the summary, the stretches over
// the limit and a timeline of key moments, for the officer's statement.
// Read only (an aide-memoire can't be edited). Shared as text and CSV
// through the phone's share sheet, or deleted. Opened from Account.
import Constants from "expo-constants";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LiveMap } from "../../components/LiveMap";
import type { MapRoute } from "../../components/mapShared";
import { shareFile } from "../../fieldtest/share";
import { pursuitRecorder } from "../../pursuit/instance";
import { AIDE_MEMOIRE, clock, day, keyMoments, reportText, summarise, toCsv } from "../../pursuit/record";
import { colors, fonts } from "../../theme";
import { useThemed } from "../../textSize";

const mins = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`);

export default function PursuitRecordScreen() {
  const styles = useThemed(baseStyles);
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const record = useMemo(() => pursuitRecorder.list().find((r) => r.id === id) ?? null, [id]);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const track = useMemo(() => (record ? record.points.map((p) => [p.lng, p.lat] as [number, number]) : []), [record]);
  const routes = useMemo<MapRoute[]>(
    () => (track.length > 1 ? [{ id: "pursuit", shape: track, color: colors.blue }] : []),
    [track],
  );

  const back = () => (router.canGoBack() ? router.back() : router.navigate("/account"));
  if (!record) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 40, alignItems: "center" }]}>
        <Text style={styles.hint}>This pursuit record isn’t on the phone any more (they’re deleted after 7 days).</Text>
      </View>
    );
  }
  const s = summarise(record);
  const name = `pursuit-${day(record.startedAt).replace(/ /g, "-")}-${clock(record.startedAt).replace(/:/g, "")}`;
  const share = (kind: "text" | "csv") => {
    setError(null);
    const version = Constants.expoConfig?.version ?? "unknown";
    const go =
      kind === "text"
        ? shareFile(`${name}.txt`, reportText(record, `${version} (${Platform.OS})`), "text/plain")
        : shareFile(`${name}.csv`, toCsv(record), "text/csv");
    go.catch((e: unknown) => setError(`Couldn’t share: ${e instanceof Error ? e.message : String(e)}`));
  };
  const remove = () => {
    if (!confirmDelete) return setConfirmDelete(true);
    pursuitRecorder.remove(record.id);
    back();
  };
  const line = (label: string, value: string) => (
    <View style={styles.line} key={label}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <Pressable accessibilityRole="button" onPress={back} style={styles.back} hitSlop={8}>
        <Text style={styles.backText}>‹ Account</Text>
      </Pressable>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Pursuit, {day(record.startedAt)}</Text>
        <Text style={styles.hint}>
          {clock(record.startedAt)} to {record.endedAt !== null ? clock(record.endedAt) : "not ended"}
          {record.callsign ? ` · ${record.callsign}` : ""}
        </Text>
        <View style={styles.notice} accessibilityRole="text">
          <Text style={styles.noticeText}>{AIDE_MEMOIRE}</Text>
        </View>
        <View style={styles.map}>
          <LiveMap compact routes={routes} fitTo={track.length ? track : null} />
        </View>
        {line("Duration", mins(s.durationS))}
        {line("Distance", `${s.miles.toFixed(1)} miles`)}
        {line("Top speed", s.topMph !== null ? `${s.topMph} mph` : "—")}
        {line("Roads", s.roads.join(" → ") || "None recorded")}

        {s.overLimit.length > 0 && <Text style={styles.section}>Over the speed limit</Text>}
        {s.overLimit.map((o) => (
          <Text key={o.from} style={styles.value}>
            {clock(o.from)}
            {o.to !== o.from ? `–${clock(o.to)}` : ""} · {o.road ?? "road unknown"}: up to {o.topMph} mph in a {o.limit}
          </Text>
        ))}

        <Text style={styles.section}>Timeline</Text>
        {keyMoments(record).map((m, i) => (
          <View key={`${m.t}-${i}`} style={styles.moment}>
            <Text style={styles.time}>{clock(m.t)}</Text>
            <Text style={styles.value}>{m.text}</Text>
          </View>
        ))}
        <Text style={styles.hint}>
          {record.points.length} points, about every 2 seconds. Every point is in the CSV file.
        </Text>

        <Text style={styles.section}>Share or delete</Text>
        <Text style={styles.hint}>
          Opens your phone’s share sheet, for example to email it to your work address. Nothing is sent unless you
          choose where.
        </Text>
        <View style={styles.buttons}>
          <Pressable accessibilityRole="button" onPress={() => share("text")} style={styles.button}>
            <Text style={styles.buttonText}>Share as text</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => share("csv")} style={styles.button}>
            <Text style={styles.buttonText}>Share CSV</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={remove}
            style={[styles.button, styles.danger]}
            accessibilityHint={confirmDelete ? "Deletes this record from the phone" : "Asks again before deleting"}
          >
            <Text style={[styles.buttonText, styles.dangerText]}>
              {confirmDelete ? "Tap again to delete" : "Delete"}
            </Text>
          </Pressable>
        </View>
        {error && <Text style={styles.warn}>{error}</Text>}
      </ScrollView>
    </View>
  );
}

const baseStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  back: { paddingHorizontal: 16, paddingVertical: 12, alignSelf: "flex-start" },
  backText: { color: colors.blue, fontFamily: fonts.bodyMedium, fontSize: 17 },
  content: { padding: 16, paddingBottom: 40, gap: 8 },
  title: { color: colors.fg, fontFamily: fonts.displaySemiBold, fontSize: 24 },
  hint: { color: colors.muted, fontFamily: fonts.body, fontSize: 14 },
  notice: { borderColor: colors.amber, borderWidth: 1, borderRadius: 10, padding: 12 },
  noticeText: { color: colors.fg, fontFamily: fonts.body, fontSize: 14, lineHeight: 20 },
  map: { height: 260, borderRadius: 12, overflow: "hidden", marginVertical: 8 },
  line: { flexDirection: "row", gap: 12, paddingVertical: 4 },
  label: { width: 90, color: colors.muted, fontFamily: fonts.body, fontSize: 14 },
  value: { flex: 1, color: colors.fg, fontFamily: fonts.body, fontSize: 14, lineHeight: 20 },
  section: {
    marginTop: 16,
    color: colors.muted,
    fontFamily: fonts.displaySemiBold,
    fontSize: 13,
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  moment: { flexDirection: "row", gap: 12, paddingVertical: 4 },
  time: { width: 70, color: colors.muted, fontFamily: fonts.mono, fontSize: 14 },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  button: {
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
    minHeight: 48,
    justifyContent: "center",
  },
  buttonText: { color: colors.fg, fontFamily: fonts.displaySemiBold, fontSize: 16 },
  danger: { borderColor: colors.warn },
  dangerText: { color: colors.warn },
  warn: { color: colors.amber, fontFamily: fonts.bodyMedium, fontSize: 14 },
});
