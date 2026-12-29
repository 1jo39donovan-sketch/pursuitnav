// The app's one pursuit recorder, on the phone's own storage.
import { store } from "../storage/store";
import { PursuitRecorder } from "./recording";

export const pursuitRecorder = new PursuitRecorder(store);
// Old records go as soon as the app opens.
pursuitRecorder.tidy();
