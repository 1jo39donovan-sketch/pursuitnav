import { launchedOnSession } from "../../navigation/launch";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Switch, Text, TextInput, View } from "react-native";

import { Section, settingsStyles as baseStyles } from "../../components/SettingsSection";
import { FavouritesSection } from "../../components/FavouritesSection";
import { TeamSection } from "../../components/TeamSection";
import { EmerButton } from "../../components/TeamSafety";
import { useFavourites } from "../../search/favourites";
import { store } from "../../storage/store";
import { useTeam } from "../../team/TeamProvider";
import { useLog } from "../../log/LogProvider";
import { useSession } from "../../session/SessionProvider";
import { profileMissing, shiftSummary } from "../../session/account";
import { useTextStyles, useColors } from "../../textSize";
import type { ErrorBoundaryProps } from "expo-router";
import { ScreenError } from "../../components/ScreenError";

// Once a shift is set up, the app opens on Search: the job is usually to type
// an address straight away. Only on the first screen shown after launch.
let openedThisLaunch = false;

type SectionId = "shift" | "favourites" | "team";

/** Instead of a crash: try again, with the rest of the app still there. */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ScreenError {...props} />;
}

/**
 * Session: what changes from shift to shift. Signed on or off, callsign, blue
 * light, favourites and the team. Everything set once lives in Account
 * (testers, 1 Dec: Session was too busy and unclear).
 */
export default function SessionScreen() {
  const palette = useColors();
  const styles = useTextStyles(baseStyles);
  const { callsign, setCallsign, boroughs, policeRoutes, setPoliceRoutes, service } = useSession();
  useEffect(() => {
    if (openedThisLaunch) return;
    openedThisLaunch = true;
    // Only when the app opened here: not on a first visit after reopening on another tab.
    if (callsign && boroughs.length > 0 && launchedOnSession()) router.navigate("/search");
    // Only on launch: later edits to the session shouldn't jump screens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const team = useTeam();
  const favourites = useFavourites();
  // Which sections are open, kept for next time. At first: start of shift
  // until a callsign is set, and the team while in one.
  const [open, setOpen] = useState<Set<SectionId>>(() => {
    try {
      const kept = store.getSetting("sessionOpen");
      if (kept)
        return new Set(
          (JSON.parse(kept) as string[]).filter((id): id is SectionId => ["shift", "favourites", "team"].includes(id)),
        );
    } catch {
      // Start afresh.
    }
    const first: SectionId[] = [];
    if (!callsign) first.push("shift");
    if (team.code) first.push("team");
    return new Set(first);
  });
  const toggle = (id: string) => {
    const next = new Set(open);
    if (next.has(id as SectionId)) next.delete(id as SectionId);
    else next.add(id as SectionId);
    setOpen(next);
    store.setSetting("sessionOpen", JSON.stringify([...next]));
  };
  const logCount = useLog().entries.length;
  const missing = profileMissing({ service, areas: boroughs.length });

  const others = team.members.filter((m) => !m.me).length;
  const teamSummary = !team.code
    ? "Off · see colleagues on the map"
    : team.status === "live"
      ? `Live · ${others === 0 ? "nobody else yet" : `${others} other${others === 1 ? "" : "s"}`}${team.sharing.share ? "" : " · you're hidden"}`
      : team.status === "offline"
        ? "In a team · no signal"
        : team.status === "ended" || team.status === "notfound"
          ? "In a team · check the code"
          : "In a team · connecting";

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {/* Signed on or off: at a glance, and one tap to stop sharing anything. */}
      <View style={styles.dutyCard}>
        <View
          style={[styles.dutyDot, { backgroundColor: team.signedOff ? palette.muted : palette.ok }]}
          accessible={false}
        />
        <View style={styles.areaText}>
          <Text style={styles.sectionTitle}>{team.signedOff ? "Signed off" : "Signed on"}</Text>
          <Text style={styles.logMeta}>
            {team.signedOff
              ? "Nothing is shared and you're off the team map."
              : team.code
                ? team.sharing.why
                : "Not in a team: nothing is shared."}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={team.signedOff ? "Sign on" : "Sign off: stop sharing anything"}
          onPress={() => team.setSignedOff(!team.signedOff)}
          style={({ pressed }) => [
            styles.dutyButton,
            team.signedOff && styles.dutyButtonOn,
            pressed && { opacity: 0.7 },
          ]}
        >
          <Text style={[styles.dutyButtonText, team.signedOff && styles.dutyButtonTextOn]}>
            {team.signedOff ? "Sign on" : "Sign off"}
          </Text>
        </Pressable>
      </View>

      {/* Emergency location to the team: tap for choices, hold 2 s to send on yourself. */}
      <EmerButton />

      {/* Profile, sharing, map and voice, offline map, testing and privacy. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={missing.length ? `Account: set your ${missing.join(" and ")}` : "Account"}
        onPress={() => router.push("/account")}
        style={({ pressed }) => [styles.logRow, styles.rowTight, missing.length > 0 && styles.rowAlert, pressed && { opacity: 0.7 }]}
      >
        <View style={styles.areaText}>
          <Text style={styles.logText}>Account</Text>
          <Text style={styles.logMeta} numberOfLines={2}>
            {missing.length
              ? `Set your ${missing.join(" and ")} first`
              : "Profile, location sharing, map and voice, offline map, privacy"}
          </Text>
        </View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>

      {/* The search log, one tap away, rather than taking a tab. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Search log, ${logCount} entries`}
        onPress={() => router.push("/log")}
        style={({ pressed }) => [styles.logRow, styles.rowTight, pressed && { opacity: 0.7 }]}
      >
        <Text style={styles.logText}>Search log</Text>
        <Text style={styles.logMeta}>
          {logCount === 0 ? "empty" : `${logCount} entr${logCount === 1 ? "y" : "ies"}`} ›
        </Text>
      </Pressable>

      <Section
        id="shift"
        title="Start of shift"
        summary={shiftSummary(callsign, policeRoutes)}
        open={open}
        toggle={toggle}
      >
        <View style={styles.field}>
          <Text style={styles.label} nativeID="callsign-label">
            Callsign
          </Text>
          <TextInput
            accessibilityLabelledBy="callsign-label"
            value={callsign}
            onChangeText={setCallsign}
            placeholder="e.g. NI-31"
            placeholderTextColor={palette.muted}
            autoCapitalize="characters"
            autoCorrect={false}
            style={styles.input}
          />
        </View>

        <View style={styles.field}>
          <View style={styles.toggleRow}>
            <Text style={[styles.label, styles.placeText]} nativeID="bluelight-label">
              Blue-light routes
            </Text>
            <Switch
              accessibilityLabelledBy="bluelight-label"
              value={policeRoutes}
              onValueChange={setPoliceRoutes}
              trackColor={{ false: palette.line, true: palette.amber }}
            />
          </View>
          <Text style={styles.placeMeta}>
            {policeRoutes
              ? "Shown beside the standard route when meaningfully faster. They can use bus lanes, bus gates and bus-only roads and ignore turn restrictions where permitted (never the wrong way down a one-way street), and list the restrictions they use. Only for drivers authorised to use them: you choose each time."
              : "Off: standard, fully legal routes only."}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.navigate("/search")}
          style={({ pressed }) => [styles.button, pressed && { opacity: 0.85 }]}
        >
          <Text style={styles.buttonText}>Go to search</Text>
        </Pressable>
      </Section>

      <Section
        id="favourites"
        title="Favourites"
        summary={
          favourites.length ? `${favourites.length} saved: tap one to route there` : "None yet: star a place in Search"
        }
        open={open}
        toggle={toggle}
      >
        <FavouritesSection />
      </Section>

      <Section id="team" title="Team" summary={teamSummary} open={open} toggle={toggle}>
        <TeamSection />
      </Section>
    </ScrollView>
  );
}
