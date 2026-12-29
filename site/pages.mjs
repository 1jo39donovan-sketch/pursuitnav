// Writes the privacy, support and terms pages into the website as files of its
// own (privacy.html → bluerouteapp.com/privacy, a 200 with no redirect, as the
// stores ask). The words come from the server's pages (server/src/pages.ts),
// so the site and api.<domain> always say the same thing.
// Run by web.yml: node --experimental-strip-types site/pages.mjs <out dir> <contact email>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { privacyPage, supportPage, termsPage } from "../server/src/pages.ts";

const [out, email] = process.argv.slice(2);
if (!out || !email) {
  console.error("Usage: site/pages.mjs <out dir> <contact email>");
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const pages = { privacy: privacyPage, support: supportPage, terms: termsPage };
for (const [name, make] of Object.entries(pages)) {
  const html = make(email);
  if (!html.includes(email)) throw new Error(`${name}: the contact address is missing`);
  writeFileSync(join(out, `${name}.html`), html);
  console.log(`${name}.html: ${html.length} bytes`);
}
