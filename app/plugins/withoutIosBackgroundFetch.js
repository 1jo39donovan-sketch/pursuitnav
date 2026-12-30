// expo-task-manager adds the iOS "fetch" background mode to every app that
// installs it. BlueRoute uses the task manager only for positions with the
// screen locked (location/drivingService.ts), which needs "location", so the
// build shouldn't declare "fetch" too. Removes it (and the key, if nothing else
// is left). Android is untouched.
const { withInfoPlist } = require("expo/config-plugins");

function withoutFetch(plist) {
  const modes = Array.isArray(plist.UIBackgroundModes) ? plist.UIBackgroundModes.filter((m) => m !== "fetch") : [];
  if (modes.length) plist.UIBackgroundModes = modes;
  else delete plist.UIBackgroundModes;
  return plist;
}

const withoutIosBackgroundFetch = (config) =>
  withInfoPlist(config, (c) => {
    c.modResults = withoutFetch(c.modResults);
    return c;
  });

module.exports = withoutIosBackgroundFetch;
module.exports.withoutFetch = withoutFetch;
