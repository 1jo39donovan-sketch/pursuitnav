// Codes for the officers who may add door numbers (DEPLOY.md, "Door numbers: officers' codes").
//   docker compose exec -T api node dist/doorCode.js                      makes one and prints it
//   docker compose exec -T api node dist/doorCode.js remove 7KQM-2XHD-PV9T  switches one off
import { loadConfig } from "./config.js";
import { DoorStore } from "./doors.js";

const store = new DoorStore(loadConfig().doorsDb);
const [what, code] = process.argv.slice(2);
if (!what) console.log(store.newCode());
else if (what === "remove" && code) console.log(store.removeCode(code) ? "Switched off." : "No such code.");
else {
  console.error("Usage: doorCode.js [remove CODE]");
  process.exitCode = 1;
}
