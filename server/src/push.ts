// Push alerts to iPhones, straight to Apple (APNs). iOS suspends BlueRoute when
// it's closed or in the background, so an EMER can't reach it by itself; this
// asks the phone to show "Team alert: open BlueRoute" with the EMER's beeps.
//
// The alert says the same whatever happened: no callsign, place or team, since
// it passes through Apple. The server can't read an EMER (team messages are
// sealed); the sender's phone only says that this message should alert the
// team. Nothing here is logged but a failure's reason: no push tokens.
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { connect, constants, type ClientHttp2Session } from "node:http2";

export interface ApnsSettings {
  /** The .p8 key from Apple, as it is or in base64 (one line, for a settings file). */
  key: string;
  keyId: string;
  teamId: string;
  /** The app's bundle ID. */
  topic: string;
  /** Apple's address; another only in tests. */
  url?: string;
}

export const APNS_URL = "https://api.push.apple.com";
/** Apple refuses a token over an hour old, and one remade within 20 minutes. */
const JWT_FOR_MS = 40 * 60_000;
const ANSWER_MS = 10_000;

/** What every alert says. */
export const ALERT = {
  aps: {
    alert: { title: "BlueRoute", body: "Team alert: open BlueRoute" },
    sound: "emer-beeps.wav",
    // Lights the screen and gets through Focus; the silent switch still silences it.
    "interruption-level": "time-sensitive",
  },
};

export interface PushSender {
  /** Sends the alert to each phone; answers with the tokens Apple says are no longer in use. */
  alert(tokens: readonly string[], expiresAt: number): Promise<string[]>;
}

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

export class ApnsSender implements PushSender {
  private readonly key: KeyObject;
  private jwt: { value: string; at: number } | undefined;
  private session: ClientHttp2Session | undefined;

  constructor(
    private readonly settings: ApnsSettings,
    private readonly failed: (reason: string) => void = () => {},
    private readonly now = () => Date.now(),
    /** Apple took an alert. Only counted: which phone isn't said. */
    private readonly accepted: () => void = () => {},
  ) {
    const pem = settings.key.includes("BEGIN") ? settings.key : Buffer.from(settings.key, "base64").toString("utf8");
    this.key = createPrivateKey(pem);
    // Apple's push keys are all of this kind: another one would only fail at the first EMER.
    if (this.key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("Not an Apple push key.");
  }

  async alert(tokens: readonly string[], expiresAt: number): Promise<string[]> {
    const gone: string[] = [];
    await Promise.all(
      tokens.map(async (token) => {
        try {
          let answer = await this.send(token, expiresAt).catch(() => {
            // A connection that had quietly died: once more, on a new one.
            this.drop();
            return this.send(token, expiresAt);
          });
          if (answer.status === 429 || answer.status >= 500) answer = await this.send(token, expiresAt);
          if (answer.status === 200) return this.accepted();
          if (answer.status === 410 || answer.reason === "BadDeviceToken" || answer.reason === "DeviceTokenNotForTopic") gone.push(token);
          if (answer.reason === "ExpiredProviderToken") this.jwt = undefined;
          this.failed(`Apple refused a push alert (${answer.status} ${answer.reason})`);
        } catch (err) {
          this.failed(`Couldn't send a push alert: ${(err as Error).message}`);
        }
      }),
    );
    return gone;
  }

  close() {
    this.drop();
  }

  private drop() {
    this.session?.destroy();
    this.session = undefined;
  }

  private auth(): string {
    const now = this.now();
    if (!this.jwt || now - this.jwt.at > JWT_FOR_MS) {
      const body = `${b64({ alg: "ES256", kid: this.settings.keyId })}.${b64({ iss: this.settings.teamId, iat: Math.floor(now / 1000) })}`;
      const signature = sign("sha256", Buffer.from(body), { key: this.key, dsaEncoding: "ieee-p1363" });
      this.jwt = { value: `${body}.${signature.toString("base64url")}`, at: now };
    }
    return this.jwt.value;
  }

  private connection(): ClientHttp2Session {
    if (this.session && !this.session.closed && !this.session.destroyed) return this.session;
    const session = connect(this.settings.url ?? APNS_URL);
    session.on("error", () => session.destroy());
    session.on("goaway", () => session.close());
    // Doesn't keep the server running when it's told to stop.
    session.unref();
    this.session = session;
    return session;
  }

  private send(token: string, expiresAt: number): Promise<{ status: number; reason: string }> {
    return new Promise((resolve, reject) => {
      const session = this.connection();
      const req = session.request({
        [constants.HTTP2_HEADER_METHOD]: "POST",
        [constants.HTTP2_HEADER_PATH]: `/3/device/${token}`,
        authorization: `bearer ${this.auth()}`,
        "apns-topic": this.settings.topic,
        "apns-push-type": "alert",
        "apns-priority": "10",
        // The phone's own notification of the EMER has this ID too (app/src/team/teamNotices.ts): one shows, not two.
        "apns-collapse-id": "emer",
        // A phone with no signal gets it when it's back, unless the EMER is over by then.
        "apns-expiration": String(Math.floor(expiresAt / 1000)),
      });
      let status = 0;
      let text = "";
      req.setEncoding("utf8");
      req.setTimeout(ANSWER_MS, () => req.destroy(new Error("no answer from Apple")));
      req.on("response", (h) => (status = Number(h[constants.HTTP2_HEADER_STATUS])));
      req.on("data", (d: string) => (text += d));
      req.on("error", reject);
      req.on("close", () => reject(new Error("connection closed")));
      req.on("end", () => {
        let reason = "";
        try {
          reason = (JSON.parse(text) as { reason?: string }).reason ?? "";
        } catch {
          // 200 has no body.
        }
        if (status) resolve({ status, reason });
      });
      req.end(JSON.stringify(ALERT));
    });
  }
}
