import { buildApp } from "./app.js";
import { avoidingClosures, ClosureFeed } from "./closures.js";
import { combinedFeed, HighwaysFeed } from "./highwaysClosures.js";
import { loadConfig } from "./config.js";
import { LearningStore } from "./learning.js";
import { ApnsSender } from "./push.js";
import { DoorStore } from "./doors.js";
import { ProblemStore } from "./problems.js";
import { StandingStore } from "./standing.js";
import { TeamStore } from "./teams.js";
import { UsageStore } from "./usage.js";
import { AddressSearch, type Provider } from "./addressSearch.js";
import { BoroughLookup } from "./boroughArea.js";
import { cachedNearestDoor, NominatimClient } from "./nominatim.js";
import { OsNamesClient } from "./osNames.js";
import { OsPlacesClient } from "./places.js";
import { ValhallaClient } from "./valhalla.js";

const config = loadConfig();
// Address search: whatever this server has. With none, /v1/addresses says it isn't set up.
const boroughs = BoroughLookup.fromFile();
const providers: Provider[] = [];
if (config.osNamesKey)
  providers.push({ source: "os-names", client: new OsNamesClient(config.osNamesKey, boroughs), cacheable: true });
const nominatim = config.nominatimUrl ? new NominatimClient(config.nominatimUrl, boroughs) : undefined;
if (nominatim) providers.push({ source: "osm", client: nominatim, cacheable: true });
if (config.osPlacesKey)
  providers.push({ source: "os-places", client: new OsPlacesClient(config.osPlacesKey), cacheable: false });
const places = providers.length ? new AddressSearch(providers) : undefined;
const valhalla = new ValhallaClient(config.valhallaUrl);
const tfl = config.tflClosures ? new ClosureFeed(undefined, config.tflAppKey) : undefined;
tfl?.start();
// Motorways and major A-roads (Kent and Essex, and London's), once there's a key.
const highways = config.highwaysKey
  ? new HighwaysFeed(config.highwaysKey, config.bounds, undefined, undefined, (status) =>
      console.warn(`National Highways closures: ${status}`),
    )
  : undefined;
highways?.start();
const closures = tfl || highways ? combinedFeed(tfl, highways) : undefined;
const router = closures ? avoidingClosures(valhalla, closures) : valhalla;
const learning = config.learning ? new LearningStore(`${config.learnedDir}/totals.json`) : undefined;
await learning?.load();
const learnedCsv = `${config.learnedDir}/practical_speeds.csv`;
setInterval(() => void learning?.save(learnedCsv).catch((err) => app.log.error(err)), 10 * 60_000).unref();
const usage = openUsage(config.usageDb);
setInterval(() => {
  try {
    usage?.rollup();
  } catch (err) {
    app.log.error(err);
  }
}, 60 * 60_000).unref();
// Someone has to be able to read them: no STATS_TOKEN, no reports.
const problems = config.statsToken ? openProblems(config.problemsDb) : undefined;
setInterval(() => problems?.sweep(), 60 * 60_000).unref();
setInterval(() => usage?.forgetIdle(), 60_000).unref();
const nearestDoor = nominatim ? cachedNearestDoor((lat, lng) => nominatim.nearestDoor(lat, lng)) : undefined;
const whereIs = nominatim ? (lat: number, lng: number) => nominatim.reverse(lat, lng) : undefined;
// Live teams, saved so a deploy or restart brings them back as they were.
const teams = new TeamStore(undefined, config.teamsFile);
const standing = new StandingStore(teams, undefined, config.standingFile);
if (nominatim) standing.doors = openDoors(config.doorsDb);
const app = buildApp(config, router, places, valhalla, closures, teams, learning, usage, nearestDoor, whereIs, standing,
  nominatim && ((lat, lng) => nominatim.doorAt(lat, lng)),
  problems,
);

const push = openPush();
if (push)
  teams.onAlert = (tokens, expiresAt) => void push.alert(tokens, expiresAt).then((gone) => teams.forgetPush(gone));

/** Push alerts to iPhones; teams carry on without them if the key isn't set or can't be read. */
function openPush(): ApnsSender | undefined {
  if (!config.apns) return undefined;
  try {
    return new ApnsSender(
      config.apns,
      (reason) => {
        app.log.warn(reason);
        countPush("push_failed");
      },
      undefined,
      () => countPush("push_accepted"),
    );
  } catch {
    console.error("Push alerts are off: APNS_KEY isn't a key this server can read.");
    return undefined;
  }
}

/** Counting never gets in the way of an alert. */
function countPush(metric: "push_accepted" | "push_failed") {
  try {
    usage?.add(metric);
  } catch (err) {
    app.log.warn(`usage counting failed: ${(err as Error).message}`);
  }
}

/** Problem reports; everything else carries on without them if the file can't be opened. */
function openProblems(file: string | undefined): ProblemStore | undefined {
  if (!file) return undefined;
  try {
    return new ProblemStore(file);
  } catch (err) {
    console.error(`Problem reports are off: can't open ${file}: ${(err as Error).message}`);
    return undefined;
  }
}

/** Teams' door numbers; the rest carries on without them if the file can't be opened. */
function openDoors(file: string | undefined): DoorStore | undefined {
  if (!file) return undefined;
  try {
    return new DoorStore(file);
  } catch (err) {
    console.error(`Adding door numbers is off: can't open ${file}: ${(err as Error).message}`);
    return undefined;
  }
}

/** The usage database; routing carries on without counts if it can't be opened. */
function openUsage(file: string | undefined): UsageStore | undefined {
  if (!file) return undefined;
  try {
    return new UsageStore(file);
  } catch (err) {
    console.error(`Usage counts are off: can't open ${file}: ${(err as Error).message}`);
    return undefined;
  }
}

app.listen({ port: config.port, host: config.host }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    // Saved now, not up to a second later: a deploy stops the server this way.
    teams.saveNow();
    standing.saveNow();
    app
      .close()
      .then(() => learning?.save(learnedCsv))
      .finally(() => process.exit(0));
  });
}
