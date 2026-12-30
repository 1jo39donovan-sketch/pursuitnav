// Gives the iPhone build just uploaded to the outside testers: waits for
// Apple to process it, fills in "What to Test", adds it to the TestFlight
// group and sends it for Apple's beta review. Run by the Store builds
// workflow. Safe to run again: anything already done is left as it is.
//   node scripts/send-to-testers.mjs <group> <what-to-test.txt> <uploaded since, ISO time | build number>
// Needs ASC_KEY_PATH, ASC_KEY_ID, ASC_ISSUER_ID and ASC_APP_ID.
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const [groupName, textFile, which] = process.argv.slice(2);
const { ASC_KEY_PATH, ASC_KEY_ID, ASC_ISSUER_ID, ASC_APP_ID } = process.env;
const API = process.env.ASC_API ?? "https://api.appstoreconnect.apple.com";
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 60_000);
const WAIT_MS = 100 * PAUSE_MS;
const LOCALE = "en-GB";

const key = createPrivateKey(readFileSync(ASC_KEY_PATH));
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
/** Apple's tokens last 20 minutes at most, so each request makes its own. */
function token() {
  const now = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: "ES256", kid: ASC_KEY_ID, typ: "JWT" })}.${part({ iss: ASC_ISSUER_ID, iat: now, exp: now + 600, aud: "appstoreconnect-v1" })}`;
  return `${body}.${sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

/** One request. `fine`: refusals that mean it was already done. */
async function call(method, path, data, fine = []) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: data && JSON.stringify({ data }),
  });
  const text = await res.text();
  if (res.ok) return text ? JSON.parse(text) : {};
  if (fine.includes(res.status)) return null;
  throw new Error(`${method} ${path.split("?")[0]}: ${res.status} ${text.slice(0, 600)}`);
}
const query = (o) => `?${new URLSearchParams(o)}`;
const pause = () => new Promise((r) => setTimeout(r, PAUSE_MS));

const text = readFileSync(textFile, "utf8").trim();
if (!text) throw new Error(`${textFile} is empty: say what testers should try.`);

const groups = await call("GET", `/v1/betaGroups${query({ "filter[app]": ASC_APP_ID, "filter[name]": groupName, limit: "10" })}`);
const group = groups.data.find((g) => g.attributes.name === groupName && !g.attributes.isInternalGroup);
if (!group) throw new Error(`No outside testers' group called "${groupName}".`);

/** The build asked for once Apple has processed it, or null while it hasn't. */
async function find() {
  const byNumber = /^\d+$/.test(which);
  const { data } = await call(
    "GET",
    `/v1/builds${query({ "filter[app]": ASC_APP_ID, sort: "-uploadedDate", limit: "5", ...(byNumber && { "filter[version]": which }) })}`,
  );
  const build = data.find((b) => byNumber || Date.parse(b.attributes.uploadedDate) >= Date.parse(which));
  const state = build?.attributes.processingState;
  console.log(build ? `Build ${build.attributes.version}: ${state}` : "Not there yet");
  if (state === "FAILED" || state === "INVALID") throw new Error(`Apple refused build ${build.attributes.version}: ${state}`);
  return state === "VALID" ? build : null;
}
const until = Date.now() + WAIT_MS;
let build = await find();
while (!build) {
  if (Date.now() > until) throw new Error("Apple hadn't processed the build in time. Run this step again later.");
  await pause();
  build = await find();
}

const notes = await call("GET", `/v1/builds/${build.id}/betaBuildLocalizations`);
const mine = notes.data.find((n) => n.attributes.locale === LOCALE);
if (mine) await call("PATCH", `/v1/betaBuildLocalizations/${mine.id}`, { type: "betaBuildLocalizations", id: mine.id, attributes: { whatsNew: text } });
else
  await call("POST", "/v1/betaBuildLocalizations", {
    type: "betaBuildLocalizations",
    attributes: { locale: LOCALE, whatsNew: text },
    relationships: { build: { data: { type: "builds", id: build.id } } },
  });

await call("POST", `/v1/betaGroups/${group.id}/relationships/builds`, [{ type: "builds", id: build.id }], [409]);
// 409 or 422: already sent, or this version needs no further review. The state below says which.
await call(
  "POST",
  "/v1/betaAppReviewSubmissions",
  { type: "betaAppReviewSubmissions", relationships: { build: { data: { type: "builds", id: build.id } } } },
  [409, 422],
);

const { data: detail } = await call("GET", `/v1/builds/${build.id}/buildBetaDetail`);
const state = detail.attributes.externalBuildState;
console.log(`Build ${build.attributes.version} for "${groupName}": ${state}`);
if (!["IN_BETA_TESTING", "BETA_APPROVED", "READY_FOR_BETA_TESTING", "WAITING_FOR_BETA_REVIEW", "IN_BETA_REVIEW"].includes(state))
  throw new Error(`The outside testers don't have build ${build.attributes.version}, and Apple isn't reviewing it: ${state}`);
