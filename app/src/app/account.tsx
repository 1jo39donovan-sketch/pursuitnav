import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Linking, Platform, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ABOUT, STORE_LOOK } from "../build";
import { API_URL, DEMO_MODE } from "../config";

import { BoroughPicker } from "../components/BoroughPicker";
import { Button } from "../components/Button";
import { useImageryOffered } from "../components/imagery";
import { looksOffered, MAP_LOOK_NAMES, type MapLook } from "../components/mapLooks";
import { OfflineMapSection } from "../components/OfflineMapSection";
import { Section, settingsStyles as baseStyles } from "../components/SettingsSection";
import { NotificationSettings } from "../components/NotificationSettings";
import { ShareSettings } from "../components/TeamSection";
import { RecordedVoicePicker } from "../components/RecordedVoicePicker";
import { VoiceSettings } from "../components/VoiceSettings";
import { timingsText, useRouteTimings } from "../navigation/timings";
import { naturalPromptsOn, setNaturalPrompts } from "../navigation/clipPlayer";
import { voiceSettings } from "../navigation/speaker";
import { store } from "../storage/store";
import { useTeam } from "../team/TeamProvider";
import { SHARE_POLICIES } from "../team/sharePolicy";
import { setRecording, useRecorder } from "../fieldtest/instance";
import { serverLearns } from "../learning/queue";
import { useSearch } from "../search/SearchProvider";
import { useSession } from "../session/SessionProvider";
import { currentInstallId, evidenceOn, newInstallId, answerEvidence, setUsageOn, usageOn } from "../usage/usage";
import { APPEARANCES, type Appearance } from "../theme";
import { bcuFor } from "../search/boroughGroups";
import { COUNCIL_CREDITS } from "../search/estates";
import { pursuitRecorder } from "../pursuit/instance";
import { clock, day, summarise } from "../pursuit/record";
import { SERVICES, VEHICLES, vehiclesFor } from "../vehicles";
import { useTextStyles, useColors } from "../textSize";
import type { ErrorBoundaryProps } from "expo-router";
import { ReportProblem } from "../components/ReportProblem";
import { ScreenError } from "../components/ScreenError";
import { accountSummary } from "../session/account";

/** The browser version is for testing (the store app is the real one): testing tools start open. */
const TESTING_FIRST = Platform.OS === "web";

type SectionId = "profile" | "sharing" | "notifications" | "map" | "offline" | "saved" | "pursuits" | "testing" | "report" | "privacy" | "about";

/** Dark or light screens (the map has its own Day and Night). */
// One choice for the screens and the map together (PM, item 8).
const APPEARANCE_NAMES: Record<Appearance, string> = {
  auto: "Auto: sunrise and sunset",
  system: "◐ Match phone",
  light: "☀ Day",
  dark: "☾ Night",
};

const LOOK_HINTS: Record<MapLook, string> = {
  standard: "The everyday map.",
  clear: "High contrast, with wider roads and bold names.",
  plain: "Just the streets, no shop icons.",
  os: "Ordnance Survey's road map. Needs signal.",
  satellite: "Aerial photos with street names. Needs signal.",
};

/** Instead of a crash: try again, with the rest of the app still there. */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ScreenError {...props} />;
}

/**
 * Account: the settings set once and seldom changed (testers, 1 Dec: Session
 * was too busy). Opened from Session; Session keeps what changes each shift.
 */
export default function AccountScreen() {
  const palette = useColors();
  const styles = useTextStyles(baseStyles);
  const insets = useSafeAreaInsets();
  const {
    boroughs,
    demoDrive,
    setDemoDrive,
    vehicle,
    setVehicle,
    service,
    setService,
    voice,
    setVoice,
    showPursuit,
    setShowPursuit,
    mapLook,
    setMapLook,
    transport,
    setTransport,
    services: servicesOn,
    setServices,
    largeText,
    setLargeText,
    mapTheme,
    appearance,
    setAppearance,
    roads,
    setRoads,
    learning,
    setLearning,
  } = useSession();
  const imagery = useImageryOffered();
  // Offered only once the server takes it (switched on after the privacy steps).
  const [canLearn, setCanLearn] = useState(false);
  useEffect(() => {
    void serverLearns().then(setCanLearn);
  }, []);
  const { savedPlaces, deletePlace, places } = useSearch();
  // Pursuit records on this phone, read again whenever Account is shown (one may have just ended or been deleted).
  const [pursuits, setPursuits] = useState(() => pursuitRecorder.list());
  useFocusEffect(useCallback(() => setPursuits(pursuitRecorder.list()), []));
  const team = useTeam();
  const [naturalPrompts, setNaturalPromptsState] = useState(() => naturalPromptsOn());
  // The voice and speed live outside the session: re-read for the summary when changed.
  const [, setVoiceTick] = useState(0);
  // Which sections are open, kept for next time. At first: the profile until
  // it's filled in, and testing in the browser version.
  // The profile is always open while something in it is missing (Search's
  // "Pick area" comes here).
  const [open, setOpen] = useState<Set<SectionId>>(() => {
    const first = new Set<SectionId>();
    try {
      const kept = store.getSetting("accountOpen");
      if (kept) (JSON.parse(kept) as SectionId[]).forEach((id) => first.add(id));
      else if (TESTING_FIRST) first.add("testing");
    } catch {
      // Start afresh.
    }
    if (!service || boroughs.length === 0) first.add("profile");
    return first;
  });
  const toggle = (id: string) => {
    const next = new Set(open);
    if (next.has(id as SectionId)) next.delete(id as SectionId);
    else next.add(id as SectionId);
    setOpen(next);
    store.setSetting("accountOpen", JSON.stringify([...next]));
  };
  const recording = useRecorder();
  const police = service === "police" || service === null;
  const bcu = useMemo(() => bcuFor(boroughs), [boroughs]);

  const profileSummary = accountSummary({
    service: SERVICES.find((sv) => sv.id === service)?.label ?? null,
    vehicle: VEHICLES.find((v) => v.id === vehicle)?.label ?? null,
    area: boroughs.length === 0 ? null : (police && bcu?.name) || (boroughs[0] ?? null),
    moreAreas: police && bcu?.name ? 0 : Math.max(0, boroughs.length - 1),
    roads,
  });
  const shareLabel = SHARE_POLICIES.find((p) => p.id === team.policy)?.label ?? "Always";
  const { voiceName, rate: voiceRate } = voiceSettings();
  const mapSummary = [
    appearance === "auto"
      ? `day/night by the sun (${mapTheme === "night" ? "night" : "day"} now)`
      : appearance === "system"
        ? "day/night matches phone"
        : appearance === "dark"
          ? "night"
          : "day",
    MAP_LOOK_NAMES[mapLook],
    voice ? `voice: ${voiceName ?? "best on phone"}${voiceRate === "faster" ? ", faster" : ""}` : "voice off",
    largeText ? "larger text" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const timings = useRouteTimings();
  const testingSummary = [
    DEMO_MODE ? "Demo version" : demoDrive ? "Demo drive on" : "Demo drive off",
    recording.enabled ? "recording trips" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const demoToggle = (
    <View style={styles.toggleRow}>
      <View style={styles.placeText}>
        <Text style={styles.placeName} nativeID="demo-drive-label">
          Demo drive
        </Text>
        <Text style={styles.placeMeta}>
          A pretend drive from Holloway Road to Whitechapel. Your real GPS is ignored while it’s on.
        </Text>
      </View>
      <Switch
        accessibilityLabelledBy="demo-drive-label"
        value={demoDrive}
        onValueChange={setDemoDrive}
        trackColor={{ false: palette.line, true: palette.amber }}
      />
    </View>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.navigate("/"))}
          style={styles.back}
          hitSlop={8}
        >
          <Text style={styles.backText}>‹ Back</Text>
        </Pressable>
        <Text style={styles.screenTitle} accessibilityRole="header">
          Account
        </Text>
      </View>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.hint}>Kept on this phone. Shift settings are on Session.</Text>
        <Section id="profile" title="Profile" summary={profileSummary} open={open} toggle={toggle}>
          <View style={styles.intro}>
            <Text style={styles.hint}>
              Searches show matches in your area first.
            </Text>
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Service</Text>
            <View style={styles.chips}>
              {SERVICES.map((sv) => {
                const on = service === sv.id;
                return (
                  <Pressable
                    key={sv.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    onPress={() => setService(sv.id)}
                    style={[styles.chip, styles.vehicleChip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{sv.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Vehicle</Text>
            <Text style={styles.placeMeta}>Routes avoid low bridges and weight limits it can’t take.</Text>
            <View style={styles.chips}>
              {VEHICLES.filter((v) => vehiclesFor(service).includes(v.id)).map((v) => {
                const on = vehicle === v.id;
                return (
                  <Pressable
                    key={v.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityHint={v.detail}
                    onPress={() => setVehicle(v.id)}
                    style={[styles.chip, styles.vehicleChip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{v.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <BoroughPicker />


          <View style={styles.field}>
            <Text style={styles.label}>Roads</Text>
            <View style={styles.chips}>
              {(
                [
                  ["main", "Prefer main roads"],
                  ["any", "Any roads"],
                ] as const
              ).map(([value, label]) => {
                const on = roads === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    onPress={() => setRoads(value)}
                    style={[styles.chip, styles.vehicleChip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.placeMeta}>
              {roads === "main"
                ? "Keeps to main roads where it can."
                : "Uses side streets too, unless a main road is much quicker."}
            </Text>
          </View>
        </Section>

        <Section
        id="sharing"
        title="Location sharing"
        summary={team.code ? team.sharing.why : `${shareLabel}: once you're in a team`}
        open={open}
        toggle={toggle}
      >
          <ShareSettings />
        </Section>

        {Platform.OS === "ios" && (
          <Section
            id="notifications"
            title="Notifications"
            summary={[
              "EMER",
              team.noticeChoices.message ? "team messages" : null,
              team.noticeChoices.search ? "area searches" : null,
            ]
              .filter(Boolean)
              .join(", ")}
            open={open}
            toggle={toggle}
          >
            <NotificationSettings />
          </Section>
        )}

        <Section id="map" title="Map and voice" summary={mapSummary} open={open} toggle={toggle}>
          <View style={styles.field}>
            <Text style={styles.label}>Map, voice and tabs</Text>
            <View style={styles.toggleRow}>
              <Text style={[styles.placeName, styles.placeText]} nativeID="voice-label">
                Spoken directions
              </Text>
              <Switch
                accessibilityLabelledBy="voice-label"
                value={voice}
                onValueChange={setVoice}
                trackColor={{ false: palette.line, true: palette.amber }}
              />
            </View>
            {voice && <RecordedVoicePicker />}
            {voice && <VoiceSettings onChange={() => setVoiceTick((n) => n + 1)} />}
            <View style={styles.toggleRow}>
              <View style={styles.placeText}>
                <Text style={styles.placeName} nativeID="clips-label">
                  Natural recorded prompts
                </Text>
                <Text style={styles.placeMeta}>
                  Off: the phone’s voice says everything.
                </Text>
              </View>
              <Switch
                accessibilityLabelledBy="clips-label"
                value={naturalPrompts}
                onValueChange={(on) => {
                  setNaturalPrompts(on);
                  setNaturalPromptsState(on);
                }}
                trackColor={{ false: palette.line, true: palette.amber }}
              />
            </View>
            <View style={styles.toggleRow}>
              <Text style={[styles.placeName, styles.placeText]} nativeID="pursuit-label">
                Pursuit tab
              </Text>
              <Switch
                accessibilityLabelledBy="pursuit-label"
                value={showPursuit}
                onValueChange={setShowPursuit}
                trackColor={{ false: palette.line, true: palette.amber }}
              />
            </View>
            <View style={styles.chips} accessibilityLabel="Day and night: screens and map">
              {APPEARANCES.map((a) => {
                const on = appearance === a;
                return (
                  <Pressable
                    key={a}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    onPress={() => setAppearance(a)}
                    style={[styles.chip, styles.vehicleChip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{APPEARANCE_NAMES[a]}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.chips} accessibilityLabel="Map style">
              {looksOffered(imagery).map((l) => {
                const on = mapLook === l;
                return (
                  <Pressable
                    key={l}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityHint={LOOK_HINTS[l]}
                    onPress={() => setMapLook(l)}
                    style={[styles.chip, styles.vehicleChip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{MAP_LOOK_NAMES[l]}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.placeMeta}>{LOOK_HINTS[mapLook]}</Text>
            <View style={styles.toggleRow}>
              <Text style={[styles.placeName, styles.placeText]} nativeID="transport-label">
                Stations and lines
              </Text>
              <Switch
                accessibilityLabelledBy="transport-label"
                value={transport}
                onValueChange={setTransport}
                trackColor={{ false: palette.line, true: palette.amber }}
              />
            </View>
            <Text style={styles.placeMeta}>
              Tube, Overground, DLR, tram, rail and bus stations.
            </Text>
            <View style={styles.toggleRow}>
              <Text style={[styles.placeName, styles.placeText]} nativeID="services-label">
                Police, fire, ambulance and A&E
              </Text>
              <Switch
                accessibilityLabelledBy="services-label"
                value={servicesOn}
                onValueChange={setServices}
                trackColor={{ false: palette.line, true: palette.amber }}
              />
            </View>
            <Text style={styles.placeMeta}>
              Also courts and prisons. C marks custody.
            </Text>
            <View style={styles.toggleRow}>
              <Text style={[styles.placeName, styles.placeText]} nativeID="large-text-label">
                Larger text
              </Text>
              <Switch
                accessibilityLabelledBy="large-text-label"
                value={largeText}
                onValueChange={setLargeText}
                trackColor={{ false: palette.line, true: palette.amber }}
              />
            </View>
          </View>
        </Section>

        <Section
          id="offline"
          title="Offline map"
          summary="For no signal: download on Wi-Fi"
          open={open}
          toggle={toggle}
        >
          <OfflineMapSection />
        </Section>

        {savedPlaces.length > 0 && (
          <Section
            id="saved"
            title="Saved blocks and estates"
            summary={`${savedPlaces.length} saved on this phone`}
            open={open}
            toggle={toggle}
          >
            <View style={styles.field}>
              {savedPlaces.map((p) => (
                <View key={p.id} style={styles.placeRow}>
                  <View style={styles.placeText}>
                    <Text style={styles.placeName}>{p.name}</Text>
                    <Text style={styles.placeMeta}>
                      {p.borough} · off {p.road}
                    </Text>
                  </View>
                  <Button label="Remove" variant="danger" onPress={() => deletePlace(p.id)} />
                </View>
              ))}
            </View>
          </Section>
        )}

        <Section
          id="pursuits"
          title="Pursuit records"
          summary={pursuits.length ? `${pursuits.length} on this phone` : "None"}
          open={open}
          toggle={toggle}
        >
          <View style={styles.field}>
            <Text style={styles.placeMeta}>
              Your speed, the limit, road and route, to help with your statement. Kept only on this phone and deleted
              after 7 days. Shared only if you choose to.
            </Text>
            {pursuits.map((r) => {
              const s = summarise(r);
              return (
                <Pressable
                  key={r.id}
                  accessibilityRole="button"
                  onPress={() => router.push(`/pursuit/${r.id}`)}
                  style={styles.placeRow}
                >
                  <View style={styles.placeText}>
                    <Text style={styles.placeName}>
                      {day(r.startedAt)}, {clock(r.startedAt).slice(0, 5)}
                    </Text>
                    <Text style={styles.placeMeta}>
                      {s.roads[0] ?? "No road recorded"}
                      {s.roads.length > 1 ? ` → ${s.roads.at(-1)}` : ""} · {Math.max(1, Math.round(s.durationS / 60))} min
                    </Text>
                  </View>
                  <Text style={styles.placeMeta}>›</Text>
                </Pressable>
              );
            })}
          </View>
        </Section>

        {STORE_LOOK ? (
          // In the stores, only the demo drive (for reviewers): the test tools stay out of sight.
          <Section id="testing" title="Demo drive" summary={demoDrive ? "On" : "Off"} open={open} toggle={toggle}>
            {demoToggle}
          </Section>
        ) : (
          <Section id="testing" title="Testing" summary={testingSummary} open={open} toggle={toggle}>
            {!DEMO_MODE && demoToggle}
            <View style={styles.field}>
              <View style={styles.toggleRow}>
                <Text style={[styles.label, styles.placeText]} nativeID="fieldtest-label">
                  Field-test recording
                </Text>
                <Switch
                  accessibilityLabelledBy="fieldtest-label"
                  value={recording.enabled}
                  onValueChange={setRecording}
                  trackColor={{ false: palette.line, true: palette.amber }}
                />
              </View>
              <Text style={styles.placeMeta}>
                Kept on this phone only. Export or delete from the Log.
              </Text>
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>Last route timings</Text>
              <Text style={styles.placeMeta}>
                {timingsText(timings) ?? "Plan a route to see how long each step takes."}
              </Text>
            </View>
          </Section>
        )}

        {API_URL !== "" && (
          <Section id="report" title="Report a problem" summary="Tell us what went wrong" open={open} toggle={toggle}>
            <ReportProblem />
          </Section>
        )}

        <Section
          id="privacy"
          title="Privacy and data"
          summary="What’s sent, usage counts, terms"
          open={open}
          toggle={toggle}
        >
          {(canLearn || learning) && (
            <View style={styles.field}>
              <View style={styles.toggleRow}>
                <Text style={[styles.label, styles.placeText]} nativeID="learning-label">
                  Help improve journey times
                </Text>
                <Switch
                  accessibilityLabelledBy="learning-label"
                  value={learning}
                  onValueChange={setLearning}
                  trackColor={{ false: palette.line, true: palette.amber }}
                />
              </View>
              <Text style={styles.placeMeta}>
                Off unless you turn it on. While you navigate, your phone times each road it drives along and later
                sends only “this road took this long”: never your position, your route, where you started or stopped
                (the first and last 500 m are left out), your callsign or anything about you. Times wait on your phone
                for at least 6 hours and go mixed with other drives. Turning this off deletes anything not yet sent.
              </Text>
            </View>
          )}
          <UsageNote />

          {API_URL !== "" && (
            <View style={styles.linkRow}>
              <Button label="Privacy" onPress={() => Linking.openURL(`${API_URL}/privacy`)} />
              <Button label="Help and support" onPress={() => Linking.openURL(`${API_URL}/support`)} />
              <Button label="Terms" onPress={() => Linking.openURL(`${API_URL}/terms`)} />
            </View>
          )}

          <Text style={styles.attribution}>
            {places.status === "ready"
              ? `Places: ${places.count.toLocaleString("en-GB")} shops, cafés, schools, parks and more, from ${places.builtOn}.`
              : "Places (shops, cafés, schools, parks…) download from the BlueRoute server when it’s connected."}
          </Text>
          <Text style={styles.attribution}>
            BlueRoute is made by OPSVALE LTD, registered in England and Wales, company number 17605107.
          </Text>
          <Text style={styles.attribution}>
            Search data: contains OS data © Crown copyright and database right; Royal Mail data © Royal Mail copyright
            and database right; National Statistics data © Crown copyright and database right. Map data © OpenStreetMap
            contributors (places and map).
          </Text>
          <Text style={styles.attribution}>
            {COUNCIL_CREDITS.join(" ")}
          </Text>
          <Text style={styles.attribution}>
            {"Road closures: Powered by TfL Open Data. Powered by National Highways' Transport Data Feeds. "}
            Satellite imagery: Esri, Maxar, Earthstar Geographics.
          </Text>
        </Section>

        {/* Shown on the heading too, so it can be read without opening it. */}
        <Section id="about" title="About this app" summary={ABOUT.summary} open={open} toggle={toggle}>
          {ABOUT.rows.map(([label, value]) => (
            <View key={label} style={styles.field}>
              <Text style={styles.label}>{label}</Text>
              <Text style={styles.placeName} selectable>
                {value}
              </Text>
            </View>
          ))}
        </Section>
      </ScrollView>
    </View>
  );
}

/** Exactly what usage counting sends, and a way to start again as a new install. */
function UsageNote() {
  const styles = useTextStyles(baseStyles);
  const palette = useColors();
  const [id, setId] = useState(() => currentInstallId());
  const [on, setOn] = useState(() => usageOn());
  const [evidence, setEvidence] = useState(() => evidenceOn());
  const [asking, setAsking] = useState(false);
  const turn = (v: boolean) => {
    setUsageOn(v);
    setOn(v);
    setEvidence(evidenceOn());
    setAsking(false);
  };
  return (
    <View style={styles.field}>
      <Text style={styles.label}>Usage data</Text>
      <Text style={styles.placeMeta}>
        Shows us what to fix and improve. We count which features, map settings and search areas are used, the borough
        routes go to, EMERs and how fast they arrive, errors, and iPhone, Android or website. Never your name,
        callsign, position, what you search for, or an address. Each request carries a random ID made on this phone,
        and the app checks in every two minutes while it&apos;s open. The server scrambles the ID, deletes it within a
        week and keeps only totals.
      </Text>
      <View style={styles.toggleRow}>
        <Text style={[styles.placeName, styles.placeText]} nativeID="usage-label">
          Count my usage
        </Text>
        <Switch
          accessibilityLabelledBy="usage-label"
          value={on}
          onValueChange={(v) => {
            // Off asks once first; on is one tap.
            if (v) turn(true);
            else setAsking(true);
          }}
          trackColor={{ false: palette.line, true: palette.amber }}
        />
      </View>
      {asking && (
        <View accessibilityRole="alert">
          <Text style={styles.placeName}>Turn off usage counts?</Text>
          <Text style={styles.placeMeta}>
            They&apos;re important for improving BlueRoute, and kept only as anonymous totals.
          </Text>
          <View style={styles.toggleRow}>
            <Button label="Keep on" onPress={() => setAsking(false)} />
            <Button label="Turn off" onPress={() => turn(false)} />
          </View>
        </View>
      )}
      {on && (
        <View style={styles.toggleRow}>
          <View style={styles.placeText}>
            <Text style={styles.placeName} nativeID="evidence-label">
              Share my counts as evidence
            </Text>
            <Text style={styles.placeMeta}>
              Adds your counts to totals we may show emergency services considering BlueRoute. Never fewer than 10 phones together.
            </Text>
          </View>
          <Switch
            accessibilityLabelledBy="evidence-label"
            value={evidence}
            onValueChange={(v) => {
              answerEvidence(v);
              setEvidence(v);
            }}
            trackColor={{ false: palette.line, true: palette.amber }}
          />
        </View>
      )}
      {on ? (
        <View style={styles.toggleRow}>
          <Text style={[styles.placeMeta, styles.placeText]} selectable>
            Install ID: {id.slice(0, 8)}…
          </Text>
          <Button label="Reset ID" onPress={() => setId(newInstallId())} />
        </View>
      ) : (
        <Text style={styles.placeMeta}>
          Off: no install ID is sent and this phone counts nothing. The server still adds each route planned to its
          daily total, with nothing that tells this phone apart.
        </Text>
      )}
    </View>
  );
}
