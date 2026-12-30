// Keeps BlueRoute's files out of Android backups. app.json's allowBackup: false
// stops Google Drive backups, but from Android 12 some makers still copy an
// app's files when setting up a new phone from the old one. Rules that exclude
// every kind of file stop that too:
// https://developer.android.com/identity/data/autobackup
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const NAME = "blueroute_data_extraction_rules";
// Each domain is backed up separately, so "root" alone doesn't cover the rest.
const DOMAINS = ["root", "file", "database", "sharedpref", "external", "device_root", "device_file", "device_database", "device_sharedpref"];

function rulesXml() {
  const section = (name) => [`  <${name}>`, ...DOMAINS.map((d) => `    <exclude domain="${d}" path="." />`), `  </${name}>`];
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    "<data-extraction-rules>",
    ...section("cloud-backup"),
    ...section("device-transfer"),
    "</data-extraction-rules>",
    "",
  ].join("\n");
}

const withoutAndroidBackup = (config) => {
  config = withAndroidManifest(config, (c) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
    app.$["android:dataExtractionRules"] = `@xml/${NAME}`;
    return c;
  });
  return withDangerousMod(config, [
    "android",
    (c) => {
      const dir = join(c.modRequest.platformProjectRoot, "app/src/main/res/xml");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${NAME}.xml`), rulesXml());
      return c;
    },
  ]);
};

module.exports = withoutAndroidBackup;
