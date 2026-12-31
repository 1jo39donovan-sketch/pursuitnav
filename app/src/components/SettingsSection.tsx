import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, fonts } from "../theme";
import { useTextStyles } from "../textSize";

// The open-and-close sections Session and Account are made of, and the styles they share.

/** A heading with a one-line summary that opens to show its settings, so Session isn't one long page. */
export function Section({
  id,
  title,
  summary,
  open,
  toggle,
  children,
}: {
  id: string;
  title: string;
  summary: string;
  open: Set<string>;
  toggle: (id: string) => void;
  children: React.ReactNode;
}) {
  const styles = useTextStyles(settingsStyles);
  const isOpen = open.has(id);
  return (
    <View style={[styles.section, isOpen && styles.sectionOpen]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: isOpen }}
        accessibilityLabel={`${title}: ${summary}`}
        onPress={() => toggle(id)}
        style={({ pressed }) => [styles.sectionHead, pressed && { opacity: 0.7 }]}
      >
        <View style={styles.areaText}>
          <Text style={styles.sectionTitle}>{title}</Text>
          {/* Two lines: one cut "Police · Car · DEMO1 · Central South · blue…" (30 Oct). */}
          <Text style={styles.logMeta} numberOfLines={isOpen ? 3 : 2}>
            {summary}
          </Text>
        </View>
        <Text style={styles.chevron}>{isOpen ? "▾" : "▸"}</Text>
      </Pressable>
      {isOpen && <View style={styles.sectionBody}>{children}</View>}
    </View>
  );
}

export const settingsStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 12 },
  topBar: { flexDirection: "row", alignItems: "center", paddingRight: 16 },
  back: { paddingHorizontal: 16, paddingVertical: 12 },
  backText: { color: colors.blue, fontFamily: fonts.bodyMedium, fontSize: 17 },
  screenTitle: {
    flex: 1,
    color: colors.fg,
    fontFamily: fonts.displaySemiBold,
    fontSize: 22,
    textAlign: "right",
  },
  questionCard: {
    gap: 8,
    padding: 16,
    borderRadius: 12,
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
  },
  dutyCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 72,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
  },
  dutyDot: { width: 14, height: 14, borderRadius: 7 },
  dutyButton: {
    minHeight: 44,
    minWidth: 96,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.line,
  },
  dutyButtonOn: { backgroundColor: colors.ok, borderColor: colors.ok },
  dutyButtonText: {
    color: colors.fg,
    fontFamily: fonts.bodySemiBold,
    fontSize: 16,
  },
  dutyButtonTextOn: { color: "#04170e" },
  rowAlert: { borderColor: colors.amber },
  rowTight: { marginBottom: 0 },
  section: {
    borderRadius: 12,
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
  },
  sectionOpen: { backgroundColor: colors.bg },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 64,
    paddingHorizontal: 16,
  },
  sectionTitle: {
    color: colors.fg,
    fontFamily: fonts.displaySemiBold,
    fontSize: 20,
  },
  sectionBody: { paddingHorizontal: 14, paddingBottom: 16, gap: 20 },
  intro: { gap: 6 },
  logRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    minHeight: 56,
    paddingHorizontal: 16,
    marginBottom: 16,
    borderRadius: 12,
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
  },
  logText: {
    color: colors.fg,
    fontFamily: fonts.displaySemiBold,
    fontSize: 20,
  },
  logMeta: { color: colors.muted, fontFamily: fonts.body, fontSize: 15 },
  areaText: { flex: 1, minWidth: 0, paddingVertical: 8 },
  chevron: {
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 24,
    paddingLeft: 8,
  },
  title: { color: colors.fg, fontFamily: fonts.displaySemiBold, fontSize: 26 },
  hint: {
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 22,
  },
  field: { gap: 10 },
  label: {
    color: colors.muted,
    fontFamily: fonts.displaySemiBold,
    fontSize: 13,
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  input: {
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 8,
    color: colors.fg,
    fontFamily: fonts.mono,
    fontSize: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  chipText: { color: colors.fg, fontFamily: fonts.body, fontSize: 14 },
  chipTextOn: { color: "#ffffff", fontFamily: fonts.bodyMedium },
  vehicleChip: { paddingHorizontal: 16, paddingVertical: 12 },
  button: {
    backgroundColor: colors.amber,
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: "center",
  },
  buttonText: {
    color: "#1a1200",
    fontFamily: fonts.displayBold,
    fontSize: 18,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  placeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    borderBottomColor: colors.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  placeText: { flex: 1, minWidth: 0 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  placeName: { color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 16 },
  placeMeta: { color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
  linkRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  attribution: {
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 17,
  },
});
