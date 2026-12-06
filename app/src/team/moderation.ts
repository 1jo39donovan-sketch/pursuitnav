// Reporting and blocking a team message (Google Play's rules for content
// users send each other). Report opens an email to support in the crew's own
// mail app, filled in with the message as this phone shows it: BlueRoute
// sends nothing itself, and the crew sees exactly what goes. Block hides a
// sender's messages on this phone until it leaves or changes team. EMERs are
// never hidden: they're a safety call. Pure, so it can be tested.
import type { TeamMessage } from "./messages";

const KIND = { go: "Go here", caution: "Caution", note: "Note" } as const;

/** The email: what was received, who from and when, and room to say what's wrong. */
export function reportBody(m: TeamMessage, version: string, platform: string): string {
  return [
    "What's wrong with this message?",
    "",
    "",
    "",
    "— The message, as received —",
    `Type: ${KIND[m.kind]}`,
    `From: ${m.cs}`,
    `Sent: ${new Date(m.at).toISOString()}`,
    ...(m.place ? [`Place: ${m.place.label}`] : []),
    ...(m.text ? [`Text: ${m.text}`] : []),
    `App: ${version} (${platform})`,
  ].join("\n");
}

export function reportUrl(m: TeamMessage, email: string, version: string, platform: string): string {
  const subject = `BlueRoute: reporting a team message from ${m.cs}`;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(
    reportBody(m, version, platform),
  )}`;
}

/** Messages with the blocked senders' left out. This phone's own are never blocked. */
export function withoutBlocked<T extends Pick<TeamMessage, "from" | "mine">>(
  messages: readonly T[],
  blocked: ReadonlySet<string>,
): T[] {
  return messages.filter((m) => m.mine || !blocked.has(m.from));
}
