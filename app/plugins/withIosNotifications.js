// The iPhone half of expo-notifications' own plugin: Apple's push setting and
// the EMER's beeps as a notification sound. Its Android half isn't wanted, as
// Google's push isn't in that build (package.json), and refuses the file's name.
const { withNotificationsIOS } = require("expo-notifications/plugin/build/withNotificationsIOS");

module.exports = (config) =>
  withNotificationsIOS(config, { mode: "production", sounds: ["./assets/sounds/emer-beeps.wav"] });
