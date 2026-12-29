// Reporting and blocking a team message (Google Play's rules for content
// users send each other). Report opens an email to support in the crew's own
// mail app, filled in with the message's type and time. Its text, place and
// sender go in only if the crew ticks to include them. BlueRoute sends nothing
// itself, and the crew sees exactly what goes. Block hides a
// sender's messages on this phone until it leaves or changes team. EMERs are
// never hidden: they're a safety call. Pure, so it can be tested.
import type { TeamMessage } from "./messages";

const KIND = { go: "Go here", caution: "Caution", note: "Note" } as const;

/** What a report leaves out unless asked, such as "message, place and sender’s callsign". */
export function reportContent(m: Pick<TeamMessage, "text" | "place">): string {
  const parts = [...(m.text ? ["message"] : []), ...(m.place ? ["place"] : [])];
  return parts.length ? `${parts.join(", ")} and sender’s callsign` : "sender’s callsign";
}

/** The email: its type and time, and room to say what's wrong. Its text, place and sender only when `include` is set. */
export function reportBody(m: TeamMessage, version: string, platform: string, include = false): string {
  return [
    "What's wrong with this message?",
    "",
    "",
    "",
    include ? "— The message, as received —" : "— Which message —",
    `Type: ${KIND[m.kind]}`,
    ...(include ? [`From: ${m.cs}`] : []),
    `Sent: ${new Date(m.at).toISOString()}`,
    ...(include && m.place ? [`Place: ${m.place.label}`] : []),
    ...(include && m.text ? [`Text: ${m.text}`] : []),
    ...(include ? [] : [`Not included: the ${reportContent(m)}`]),
    `App: ${version} (${platform})`,
  ].join("\n");
}

export function reportUrl(m: TeamMessage, email: string, version: string, platform: string, include = false): string {
  const subject = `BlueRoute: reporting a team message${include ? ` from ${m.cs}` : ""}`;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(
    reportBody(m, version, platform, include),
  )}`;
}

/** Messages with the blocked senders' left out. This phone's own are never blocked. */
export function withoutBlocked<T extends Pick<TeamMessage, "from" | "mine">>(
  messages: readonly T[],
  blocked: ReadonlySet<string>,
): T[] {
  return messages.filter((m) => m.mine || !blocked.has(m.from));
}
