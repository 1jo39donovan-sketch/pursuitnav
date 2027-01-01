// What the crew is told about an EMER they've raised, from the moment the hold
// is done: sending, sent, not confirmed yet, or not sent (Josh, 1 Jan 2027).
//
// "Sent" means the BlueRoute server answered that it has it, for every phone
// in the team to pick up. It can't tell that a colleague's phone has shown it,
// so nothing here says so; that they've answered it is said once they have.
import { UnconfirmedError } from "./sendOnce";

export interface EmerSend {
  state: "sending" | "trying" | "sent" | "failed";
  /** Went without a position: it follows. */
  noPosition?: boolean;
  /** Why it failed. */
  why?: string;
  /** Given up on with no answer: it may have got there. */
  unsure?: boolean;
}

/** Sends, reporting each step. Throws what `send` throws. */
export async function reportSend(
  send: () => Promise<void>,
  report: (s: EmerSend) => void,
  noPosition = false,
): Promise<void> {
  report({ state: "sending" });
  try {
    await send();
    report({ state: "sent", noPosition });
  } catch (err) {
    if (err instanceof UnconfirmedError) {
      report({ state: "trying" });
      void err.outcome.then((arrived) =>
        report(arrived ? { state: "sent", noPosition } : { state: "failed", unsure: true }),
      );
    } else report({ state: "failed", why: err instanceof Error ? err.message : "" });
    throw err;
  }
}

/** The words: a headline read at a glance, and a line under it. `others`: colleagues signed on in the team. */
export function emerSendText(s: EmerSend, others: number): { title: string; detail: string } {
  switch (s.state) {
    case "sending":
      return { title: "EMER – SENDING…", detail: "Not sent yet." };
    case "trying":
      return { title: "EMER – NOT CONFIRMED", detail: "No answer yet. Still trying." };
    case "failed":
      return s.unsure
        ? { title: "EMER – NOT CONFIRMED", detail: "No answer came. Send it again." }
        : { title: "EMER – NOT SENT", detail: `${s.why ?? ""} Send it again.`.trim() };
    case "sent":
      return {
        title: "EMER – SENT",
        detail: [
          others === 0 ? "But nobody else is signed on in your team." : `To your team: ${others} other${others === 1 ? "" : "s"}.`,
          s.noPosition ? "Your position follows when there’s GPS." : "",
        ]
          .filter(Boolean)
          .join(" "),
      };
  }
}

/** The red pill for your own live EMER: that it went, and who has answered. */
export function ownEmerPill(e: { responders: readonly string[]; seenBy: readonly string[] }): string {
  if (e.responders.length) return `EMER SENT · ${e.responders.length} responding`;
  return e.seenBy.length ? "EMER SENT · seen" : "EMER SENT · no reply yet";
}
