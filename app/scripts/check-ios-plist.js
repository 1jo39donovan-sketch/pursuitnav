// Checks an iPhone build's Info.plist declares only what BlueRoute uses:
// location while the app is in use (with app.json's wording), no "always"
// location, no motion, no background modes, and in a Release build no local
// network access (that's Expo's development launcher). Run by the iOS check
// on the plist prebuild generates and on the one inside the built app.
//   node scripts/check-ios-plist.js <Info.plist> [--release]
// Uses macOS's plutil to read the plist, so run it on a Mac.
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

/** Problems with the plist, [] if none. */
function plistProblems(plist, whenInUseText, { release = false } = {}) {
  const problems = [];
  const has = (k) => Object.prototype.hasOwnProperty.call(plist, k);
  if (plist.NSLocationWhenInUseUsageDescription !== whenInUseText)
    problems.push(`NSLocationWhenInUseUsageDescription isn't app.json's text: ${JSON.stringify(plist.NSLocationWhenInUseUsageDescription)}`);
  for (const k of ["NSLocationAlwaysUsageDescription", "NSLocationAlwaysAndWhenInUseUsageDescription", "NSLocationUsageDescription"])
    if (has(k)) problems.push(`${k} is declared: the app only uses location while in use`);
  if (has("NSMotionUsageDescription")) problems.push("NSMotionUsageDescription is declared: the app doesn't use motion");
  if (has("UIBackgroundModes")) problems.push(`UIBackgroundModes is declared: ${JSON.stringify(plist.UIBackgroundModes)}`);
  if (release && has("NSLocalNetworkUsageDescription"))
    problems.push("NSLocalNetworkUsageDescription is in a Release build: it's only for the development launcher");
  // Any other usage text means a library asked for a permission nobody chose.
  const known = new Set(["NSLocationWhenInUseUsageDescription", "NSLocalNetworkUsageDescription"]);
  for (const k of Object.keys(plist))
    if (/UsageDescription$/.test(k) && !known.has(k) && !problems.some((p) => p.startsWith(k)))
      problems.push(`${k} is declared: check the app uses it and say so in STORE.md`);
  return problems;
}

function whenInUseText(appDir) {
  const app = JSON.parse(readFileSync(join(appDir, "app.json"), "utf8")).expo;
  const loc = app.plugins.find((p) => Array.isArray(p) && p[0] === "expo-location");
  return loc[1].locationWhenInUsePermission;
}

module.exports = { plistProblems, whenInUseText };

if (require.main === module) {
  const [file, flag] = process.argv.slice(2);
  if (!file) {
    console.error("Usage: node scripts/check-ios-plist.js <Info.plist> [--release]");
    process.exit(2);
  }
  const plist = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8" }));
  const problems = plistProblems(plist, whenInUseText(join(__dirname, "..")), { release: flag === "--release" });
  const usage = Object.keys(plist).filter((k) => /UsageDescription$/.test(k) || k === "UIBackgroundModes");
  console.log(`${file}: ${usage.length ? usage.join(", ") : "no usage descriptions or background modes"}`);
  for (const p of problems) console.log(`::error::Info.plist: ${p}`);
  process.exit(problems.length ? 1 : 0);
}
