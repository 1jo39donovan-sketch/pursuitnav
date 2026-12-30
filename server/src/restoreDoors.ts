// Puts back the door numbers officers added, from a saved copy (DEPLOY.md, "Door numbers: the daily copy").
//   docker compose exec -T api node dist/restoreDoors.js < doors.json
import { text } from "node:stream/consumers";

import { loadConfig } from "./config.js";
import { DoorStore } from "./doors.js";

const copy: unknown = JSON.parse(await text(process.stdin));
const n = new DoorStore(loadConfig().doorsDb).restore(copy);
console.log(`Put back ${n} door numbers.`);
