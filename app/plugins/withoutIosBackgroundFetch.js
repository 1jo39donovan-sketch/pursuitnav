// expo-task-manager adds the iOS "fetch" background mode to every app that
// installs it. BlueRoute uses the task manager only for Android's screen-off
// driving service (location/drivingService.ts); on iPhone nothing runs in the
// background, so the build shouldn't declare that it does. Removes "fetch"
// (and the key, if nothing else is left). Android is untouched.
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
