// Keeps the car's screen in step with the phone: the navigation screen's
// turn card and the team's live EMERs. An EMER acknowledged on the car does
// what "Seen" does on the phone. Draws nothing on the phone.
import { useEffect, useState, useSyncExternalStore } from "react";

import { useTeam } from "../team/TeamProvider";
import { carNav, onCarAcknowledge, sendCarScreen, subscribeCarNav } from "./carBridge";
import { carScreen } from "./carScreen";

export function CarSync() {
  const team = useTeam();
  const nav = useSyncExternalStore(subscribeCarNav, carNav, carNav);
  const [acknowledged, setAcknowledged] = useState<ReadonlySet<string>>(() => new Set());
  const { emers, markSeen } = team;

  useEffect(
    () =>
      onCarAcknowledge((id) => {
        setAcknowledged((s) => new Set([...s, id]));
        markSeen(id);
      }),
    [markSeen],
  );

  useEffect(() => {
    sendCarScreen(carScreen({ nav, emers, acknowledged, now: Date.now() }));
  }, [nav, emers, acknowledged]);

  return null;
}
