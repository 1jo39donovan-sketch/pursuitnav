// The privacy policy and support pages the app stores ask for. Plain HTML,
// served by the API so they live at the same address as the server.
import { KEEP_DAYS, PROBLEM_KINDS, type Problem } from "./problems.js";
import {
  AREA_MIN_PHONES,
  EVIDENCE_MIN_PHONES,
  FEATURES,
  PLATFORMS,
  SETTINGS,
  type EvidenceWeek,
  type Metric,
  type Stats,
  type Used,
  type UsedWeek,
} from "./usage.js";

/** Who makes BlueRoute, as named on its pages: the company's registered name. */
const MAKER = "OPSVALE LTD";
/**
 * The company details UK law asks a company's website to show (Companies
 * House, 26 Nov 2026), on every page.
 */
const COMPANY =
  'OPSVALE LTD, registered in England and Wales, company number 17605107. Registered office: 128 City Road, London EC1V 2NX. <a href="https://opsvale.co.uk/">opsvale.co.uk</a>';
const ISSUES_URL = "https://github.com/1jo39donovan-sketch/pursuitnav/issues";
// The terms' date. Change TERMS_VERSION in app/src/legal/termsState.ts with it, so crews agree again.
const UPDATED = "30 December 2026";
/** The privacy policy's own date: it can change without crews agreeing to the terms again. */
const PRIVACY_UPDATED = "31 December 2026";

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function contact(email: string | undefined): string {
  return email
    ? `email <a href="mailto:${escape(email)}">${escape(email)}</a>`
    : `open an issue at <a href="${ISSUES_URL}">${ISSUES_URL}</a> (don’t include addresses or anything identifying)`;
}

/** Said beside the address, before anyone writes (Josh, 29 Dec 2026). Nothing to say without an address. */
function emailNotice(email: string | undefined): string {
  return email
    ? `\n<p>Emails to us are stored in the United States by our email provider, Purelymail. Please don’t include names,
addresses or anything about a job. <a href="/privacy#emails">What this means</a>.</p>`
    : "";
}

// The logo (brand/logo.svg), inline: no extra request, and it's also the tab icon.
const LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="180" fill="#0c1220"/>' +
  '<path d="M300 700V520a120 120 0 0 1 120-120h180" fill="none" stroke="#ffb627" stroke-width="88"/>' +
  '<circle cx="300" cy="760" r="106" fill="#0c1220"/><circle cx="300" cy="760" r="78" fill="#3d8bff"/>' +
  '<polygon points="600,290 760,400 600,508" fill="#fff" stroke="#fff" stroke-width="36" stroke-linejoin="round"/></svg>';
const FAVICON = `data:image/svg+xml,${encodeURIComponent(LOGO)}`;

function page(title: string, body: string, head = ""): string {
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · BlueRoute</title>
<link rel="icon" href="${FAVICON}">${head}
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #0c1220; color: #e6ebf5; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 42rem; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { color: #f5b301; font-size: 1.8rem; margin: 0 0 4px; }
  h2 { font-size: 1.15rem; margin: 28px 0 6px; }
  a { color: #f5b301; }
  .muted { color: #8a96ad; font-size: 0.9rem; }
  .brand { display: flex; align-items: center; gap: 10px; margin-bottom: 20px; font-weight: 700; font-size: 1.1rem; }
  .brand svg { width: 40px; height: 40px; }
  .brand b { color: #3d8bff; }
  li { margin: 4px 0; }
</style>
</head>
<body><main>
<div class="brand">${LOGO}<span>Blue<b>Route</b></span></div>
<h1>${title}</h1>
${body}
<p class="muted">BlueRoute is an ${MAKER} product. ${COMPANY}</p>
</main></body>
</html>`;
}

export function privacyPage(email?: string): string {
  return page(
    "Privacy policy",
    `<p class="muted">BlueRoute · last updated ${PRIVACY_UPDATED}</p>

<p>BlueRoute is a navigation tool for people who work in or respond to emergency situations, made by ${MAKER}.
It’s independent: it is not made, approved or endorsed by any emergency service or other public body, and isn’t
their system. It has no accounts and no third-party analytics. It counts how much it's used, in the way described
under “Usage counts” below.</p>
<p>${MAKER} is the data controller for the information this policy describes (see “Questions” below to reach us).
${COMPANY}</p>

<h2>Kept on your phone only</h2>
<ul>
  <li>Your callsign, your own name for a permanent team, the boroughs you pick, and your settings. Your callsign and
    name are shared only with a team you’re in (see “Team sessions”).</li>
  <li>Blocks and estates you save, and your notes for a BCU or borough.</li>
  <li>The log of your searches and the routes you picked.</li>
  <li>Spots you save from Where am I (the last five): the time, the address and the position. Sent only if you share
    one yourself.</li>
</ul>
<p>None of this is sent anywhere. It stays until you clear the log in the app or uninstall it.</p>

<h2>Sent to the BlueRoute server, and not kept</h2>
<p>To answer a request the app sends the BlueRoute server only what that request needs:</p>
<ul>
  <li><strong>Routes:</strong> your current position (and direction of travel, when moving) and the destination’s
    position.</li>
  <li><strong>Address search:</strong> the address you typed. The server looks up house numbers itself, in its own
    copy of OpenStreetMap, and passes the search to Ordnance Survey’s OS Names API for postcodes, roads and places
    (and to OS Places too, only on a server set up with it). For speed, the server keeps searches and their answers
    in memory for up to 24 hours; they’re never written to disk or logged.</li>
  <li><strong>Pursuit mode:</strong> your last few positions and direction of travel, to find the road and its speed
    limit.</li>
  <li><strong>Where am I</strong> and <strong>tapping a building on the map:</strong> that point, to find the nearest
    address and postcode.</li>
  <li><strong>Building entrances:</strong> the destination’s position, to find the ways into the building there.</li>
  <li><strong>OS road map</strong> (only if you pick that map style): which part of the map is being shown. The server
    fetches it from Ordnance Survey itself, so OS doesn’t see your phone.</li>
  <li><strong>Satellite map</strong> (only if you pick that map style): which part of the map is being shown. The
    server fetches the photos from Esri itself, so Esri doesn’t see your phone.</li>
  <li><strong>Follow in</strong> (team sessions): your position and the colleague’s recent track, to work out the way
    they drove.</li>
</ul>
<p>The server works out the answer in memory and keeps nothing: it doesn’t log requests, positions or addresses, and
has no database of users. Connections use HTTPS.</p>

<h2>Team sessions (only if you start or join one)</h2>
<p>In a team, while BlueRoute is open (in the phone apps, also with the screen locked while you’re signed on: see “Location
permission”), your phone shares your callsign, position (and how accurate it is) and the way you’ve
driven in the last two hours with the others in the team, every 15 seconds. It’s encrypted on your phone with a key that’s part of the team
code and is never sent to the server, so the server holds only data it can’t read. It keeps that in memory, with a copy
of the same sealed data on its own disk so that restarting the server doesn’t break up the team; the copy is never
sent anywhere else. It drops your entry when you leave.</p>
<p><strong>12-hour teams</strong> are joined with a code and end 12 hours after they start. The server then deletes everything
shared in the team, the saved copy included: positions, drives, messages, Locates, EMERs and area searches. The code can’t be
used again. Anyone you give the team code to can see your position, so share it only with colleagues on the job.</p>
<p><strong>Permanent teams</strong> are joined once, with an invite that works once and only after one of the team’s admins
lets you in. Signing on and off puts you on and off the team’s map. What the team shares is still deleted within 12 hours. What
lasts is the membership. For as long as you’re in the team, the server keeps a random member ID for your phone, which team that
ID is in, whether it’s an admin and the day it last used the team. It also keeps the team’s name and key, and each member’s
name and phone key, all encrypted so that the server can’t read them. You choose your name: it can be a badge number, which
can identify you, so use one only if you’re happy for the team to see it. The others in the team see your name, the callsign
you’re on, and your position when you share it. They can look you up by name, and your name goes with your messages, Locates and EMERs. They also see whether
you’re an admin and whether you’re online, but not when you were last online. This is deleted when you leave or are removed,
when an admin ends the team, or once your phone hasn’t used the team for 90 days. An invite is deleted after 24 hours, and a
request to join after 7 days. After a team is ended, the server keeps only its random ID, for up to 90 days, so that members’
phones can be told. So that a phone left signed on doesn’t share a journey home, BlueRoute signs you off a permanent team 12
hours after you signed on, unless an EMER you sent or are going to is still on.</p>
<p><strong>Door numbers.</strong> In a permanent team you can add the number of a building the map has none for. Your phone
sends our server the building’s position to check that the map has no number there; nothing is kept from that. The
number, street and position are then encrypted on your phone with a key only the team has, so the server can’t read
them. It doesn’t save who added a number or when, though the team may be able to tell. The team’s numbers are kept until someone in it takes one off or the
team ends, and also on each member’s phone until they leave. Now and then your phone checks a few of them against the
map in the same way, and takes off any the map now has itself.</p>
<p>You choose when it shares (Account → Location sharing): always (while BlueRoute is open, or you’re signed on in the phone app), only while navigating, or only once
you’re within 150 m of where you navigated to. Battery saver shares only while navigating, and less often when you’re
standing still. <strong>Sign off</strong>, at the top of Session, stops all sharing at once until you sign on again. At a police station (public locations from OpenStreetMap) you’re hidden from the team and your drive
there isn’t kept, unless you turn on sharing there. When you’re not sharing, your position isn’t sent and you drop off
the others’ maps and team list. Nothing is shared once BlueRoute is closed.</p>

<h2>Team messages (only in a team)</h2>
<p>Anyone in a team can send a place to go, a caution or a short note to one callsign or to the whole team. A message
is encrypted on the sender’s phone with the team key, like positions, so the server can’t read it. The server keeps the
sealed message, the sender’s random member ID (not who they are) and when it was sent, kept like positions (in memory,
with the saved copy), and deletes it
within 12 hours, sooner if the sender withdraws it or the team ends. Phones show messages until then and don’t save
them. Everyone in the team can read every team message, whoever it’s addressed to. In a team you can also choose
not to share your position at all (Never (desk)), for example in an office, and still send and receive messages.</p>
<p><strong>Report</strong> on a message from a colleague opens an email to us in your own mail app, filled in with
the message’s type, when it was sent and the app version. The message’s text, its place and the sender’s callsign are
left out unless you tick to include them. You can read and change the email first, and nothing is sent unless you do. <strong>Block sender</strong> hides that sender’s messages on
your phone until you leave or change team; nothing about it is sent anywhere. EMERs are never hidden.</p>
<p>Senders decide what goes in a message. Don’t put anything in one that your service doesn’t allow on this app,
including personal details about members of the public, unless your service has authorised you to.</p>

<h2>Locate, EMER and area searches (only in a team)</h2>
<p>These go out like team messages: encrypted on the sender’s phone with the team key, kept by the server like team
messages, and deleted within 4 hours at most (a Locate request within 2 minutes, its answer within 15 minutes, an EMER within
an hour).</p>
<p><strong>Locate.</strong> Anyone in your team can ask your phone for its position now, even if you’ve chosen not to
share it. Your phone answers once, to whoever asked, with your position and the nearest address, and tells you who
asked. It never answers while you’re signed off or with Locate turned off (Account → Location sharing). At a police
station, unless you share there, it says only that you’re at a police station.</p>
<p><strong>EMER.</strong> Anyone in a team can send an emergency location to the whole team: their own position, a
colleague’s last shared position, or a place. Everyone in the team sees it until someone stands it down or an hour
passes. EMER is not an emergency service: it can be late, or not arrive at all. Always use your radio.</p>
<p><strong>Push alerts (iPhone).</strong> If you allow notifications, an EMER also sends a notification to your iPhone
while you’re signed on in the team, so it can reach you when BlueRoute is closed. For this, Apple gives your phone a
push token, an ID for BlueRoute on that phone, and the app gives it to our server, which keeps it with your place in
the team. The server deletes it when you sign off, leave the team or the team ends; if your phone has no signal when you sign off, within 12 hours. The sender’s phone tells the server that the message should alert the team, so the server learns that an alert was
sent and by which random member ID, but not what it says. The notification goes through Apple and always says the same:
“Team alert: open BlueRoute”, with no callsign, place or team. Apple handles it under its own privacy policy. To stop
these, turn off BlueRoute’s notifications in your iPhone’s Settings. While BlueRoute is running, your iPhone also makes
its own notifications for EMERs, team messages and area searches. They show no callsign, place or message, and nothing
about them is sent to us or to Apple. You can turn off the ones for messages and searches in Account → Notifications.</p>
<p><strong>Area searches.</strong> When you join an area search, your position and the times of the roads you drive
are shared with the team while you’re in it, whatever you chose for sharing, so everyone can see which roads have been
searched. Leave the search, or sign off, to stop.</p>

<h2>Helping improve journey times (only if you turn it on)</h2>
<p>Off unless you turn it on in Account → Privacy and data. While you navigate, the phone times each road it drives along and
keeps only the road’s OpenStreetMap ID, the seconds it took, its length, and whether it was night, rush hour or
daytime. The first and last 500 m of every drive are left out. These wait on your phone for at least 6 hours and are
then sent mixed with your other drives, with no position, route, time, callsign or device ID. The server adds them to
totals per road and discards them; a road’s learned speed is used only once at least 5 drives have been timed on it.
Turning it off deletes anything not yet sent.</p>

<h2>Usage counts</h2>
<p>So we know how many crews use BlueRoute, every request to the server carries a random install ID, made on your
phone the first time the app runs, and the app's version number. You can reset the ID in Account → Privacy and data, after which
the app counts as a new install, or switch usage counting off there (Privacy and data → Count my usage): then no
install ID is sent and the app reports nothing, and the server only counts what it does itself (see below). The app also reports, as plain
numbers: how many times it was opened, navigation and pursuit sessions started, requests that got no answer in time,
screens that failed, team messages, Locates and area searches sent, EMERs sent or not sent, and how quickly colleagues’
EMERs reached the phone (within 10, 30 or 60 seconds, or later). So we can see what’s used and what isn’t, it also reports which
features were used and how often, which map and voice settings are on, which boroughs or districts are picked as search areas, which borough or
district each route went to, and whether it’s an iPhone, Android or the website. Never an address, a street, a position, what was searched for,
a name or a callsign, and never where an EMER was. We use these only to improve BlueRoute. While the app is open on screen it also checks in every two
minutes, with the install ID, the app version and any of these numbers not yet sent, so we can see how many are using BlueRoute at that moment.</p>
<p>For each week the server keeps how many phones used each feature, setting, borough and phone type, and how many times. Each one has its own salt, so
the scrambled ID under one borough can’t be matched to the one under another, or to anything else that phone did. We see a
borough’s numbers only if at least ${AREA_MIN_PHONES} phones are in them; the rest are only shown, and after the week only kept, added together.</p>
<p>The server keeps, for each day: how many different installs it heard from (and on which app versions), the
numbers the app reports, and what it counts itself: routes planned, requests that failed, how often a blue-light route was quicker and by how
much on our own estimates, how many EMER notifications Apple accepted, and how many problem reports came in. To count each install once a day, it keeps a scrambled form of the ID (a hash with a random “salt” made for
that day only), and to count it once a week, another (with a salt made for that week only). Neither can be turned back
into the ID, and with a new salt each day and each week, one install can't be linked from one day, or week, to the
next. Within an hour of a day ending, its totals are saved and its scrambled IDs and salt are deleted; the same when a
week ends. Nothing more than a week's worth is ever held. To count how many are using BlueRoute now, it also holds a separate
scrambled ID and the time it last heard from it, in memory only, and drops them within about six minutes of last hearing
from that install. We see only the number. No positions, addresses,
search text, callsigns or IP addresses are kept with these counts, and no third-party analytics service is used.</p>
<p><strong>Share my counts as evidence (only if you turn it on).</strong> Off unless you turn it on in Account → Privacy and
data. We may show totals to emergency services that are considering BlueRoute, and the numbers your app reports are
included only if you agree. While it’s on, the server also adds them to separate weekly totals, and counts how many
phones agreed with the same weekly scrambled ID. We show a week’s totals only if at least ${EVIDENCE_MIN_PHONES} phones are in them. Turn it
off at any time and nothing more is added; numbers already in a total can’t be taken out, because nothing says which
are yours. We may also show the totals the server counts itself, which don’t come from your phone’s own counts.</p>

<h2>Problem reports</h2>
<p><strong>Report a problem</strong> in Account sends what you type to our own server in Germany, with the kind of
problem you pick, the app version, whether it’s an iPhone, Android or web app, and the code of the last error screen if
there was one. We use it only to fix and improve BlueRoute. It’s kept with the day it arrived, and not with your name, callsign, install ID, position or IP address, so
we can’t reply to it or tell which reports are yours. Only we can read it, and it’s deleted within ${KEEP_DAYS} days. Please don’t include names,
addresses or anything about a job; we delete a report that does when we see it.</p>

<h2 id="emails">Waitlist and emails to us</h2>
<p><strong>Reporting a route</strong> you flagged opens an email in your own mail app, with the app version and a
summary of the route (length, time, vehicle and how many restrictions it used; no addresses, positions or road names). You can read and change it before you
send it, and nothing is sent unless you do. If a screen fails, <strong>Email support</strong> on it does the same, with
an error code, the app version, the screen's name and the error message; no location or anything about a job.</p>
<p>If you email us to join the waitlist, we use your email address (and the service or role, if you give it) only to
tell you when BlueRoute is in the App Store and Google Play. It isn't used for marketing or anything else, isn't
shared, and is deleted once we've told you, or sooner if you ask. If you email us for support or about using
BlueRoute in your service, we use your message only to reply.</p>
<p><strong>Where emails are stored.</strong> Our email provider, Purelymail, stores every email you send us in the
United States, on Amazon Web Services in Virginia. It isn’t covered by the UK-US data bridge, which UK law recognises
for sending personal information to certified US companies, and we don’t have a UK-approved transfer agreement with it.
This means your email may not have the same legal protection there as it would in the UK, and your rights could be
harder to enforce. Please don’t email us anything sensitive, such as names, addresses or details of a job. You can use
BlueRoute without emailing us.</p>

<h2>Other services</h2>
<ul>
  <li><strong>Map tiles</strong> come from OpenFreeMap. Like any website, it sees your phone’s IP address and which part
    of the map is being shown. The offline map, and the places and roads lists used for search with no signal, are
    downloaded whole from the BlueRoute server, so they say nothing about where you are.</li>
  <li><strong>TfL</strong>: the server reads TfL’s public road closures feed to route around closed roads. Nothing
    about you or your journeys is sent to TfL.</li>
  <li><strong>National Highways</strong>: the server reads its public closures feed for motorways and major A-roads
    (Kent, Essex and London’s), the same way. Nothing about you or your journeys is sent to National Highways.</li>
  <li><strong>Ordnance Survey</strong> receives address searches from the server, through its OS Names API (and OS
    Places, only if the server is set up with it): not your position or anything about you. House-number search runs
    on the BlueRoute server itself.</li>
  <li><strong>App updates</strong> come from Expo (expo.dev). When the app opens it asks Expo whether there's a newer
    version, sending the app's version, the phone's platform and a random ID made for update checks, and like any
    website it sees the phone's IP address. Nothing about your location, searches or journeys is sent.</li>
  <li><strong>Open in Google Maps / Waze</strong> hands the destination to that app when you tap it; their own privacy
    policies apply.</li>
</ul>

<h2>Pursuit records (on your phone only)</h2>
<p>When you tap <strong>Start pursuit</strong>, the app records the pursuit until you tap <strong>End pursuit</strong>:
about every 2 seconds, the time, your position (and how accurate it is), your speed, the speed limit, the road, your
direction, the borough and the next junction, as the Pursuit screen shows them. It's there to help you write your
statement afterwards. It's kept only on your phone, never sent to us, and deleted automatically 7 days after the
pursuit started (or sooner, if you delete it in Account → Pursuit records). It leaves your phone only if you share it
yourself (as text or a spreadsheet file) through your phone's share sheet. It's an aide-memoire, not evidence, and may
be disclosable: follow your organisation's policy on using and keeping it.</p>

<h2>Location permission</h2>
<p>The app asks for your location only while you’re using it, to give journey times and directions from where you
are. In the phone apps, while directions are on or after you tap Start pursuit, it keeps directions and voice going if the
screen locks or you switch app. While it does, Android shows a “BlueRoute: directions on” notification, and iPhone
shows that BlueRoute is using your location; that stops when you
finish directions, tap End pursuit or close the app. Opening the Pursuit tab alone doesn’t start it.</p>
<p><strong>On duty.</strong> While you’re signed on in a team, the phone apps also keep running with the screen
locked, using your location. Android shows a “BlueRoute: on duty” notification all the time it does, and iPhone shows
that BlueRoute is using your location. While you’re on duty, your phone keeps checking
the team, so an EMER still sounds and a Locate is still answered, and it shares your position with the team exactly as
your sharing choice says, with the screen locked too. That’s the same data, sent to the same team, as with the app open:
nothing more is collected or kept. It stops when you sign off, leave the team, the team ends, or you close the app.
iPhone versions from before this was added, and the web app, share nothing while the phone is locked and don’t hear
the team.</p>
<p>On Android 13 and later, the first time the app runs with the screen off it asks to show notifications, so these
notices can appear. The app never asks for location “all the time”, and doesn’t use location at any other time.</p>

<h2>Children</h2>
<p>BlueRoute is meant for people working in or responding to emergencies and isn’t directed at children.</p>

<h2>Questions</h2>
<p>To ask about this policy, ${contact(email)}. If this policy changes, the date above changes and the new version is
published here. Using BlueRoute is also subject to its <a href="/terms">terms of use</a>.</p>${emailNotice(email)}`,
  );
}

export function supportPage(email?: string): string {
  return page(
    "Support",
    `<p>BlueRoute is a navigation tool for people who work in or respond to emergency situations. It gives address and
place search filtered to the area being worked, a standard route and (for drivers legally allowed to use emergency
exemptions) a faster blue-light route, sized to the vehicle, turn-by-turn navigation with spoken directions, and a
pursuit screen. Maps and search cover parts of England for now.</p>

<h2>Getting help or reporting a problem</h2>
<p>${contact(email).replace(/^./, (c) => c.toUpperCase())}. Say what you searched for or tapped, what you expected,
and what happened, but please don’t send real addresses from jobs.</p>${emailNotice(email)}

<h2>Common questions</h2>
<ul>
  <li><strong>No blue-light route showing?</strong> Blue-light routes are on unless you’ve turned them off in the Session tab.
    One is only shown when it’s meaningfully faster than the standard route.</li>
  <li><strong>Not in London?</strong> Turn on <em>Demo drive</em> in Account to try the app with a simulated
    drive through London.</li>
  <li><strong>Search can’t find a block or estate?</strong> Save it in the Search tab with the road it’s on.</li>
  <li><strong>Team sessions?</strong> Start a team in the Session tab: a permanent one, which you invite colleagues to once, or a 12-hour one, which anyone with its code can join. You see each other only while
    BlueRoute is open on both phones, and it needs signal. It doesn’t replace your radio or any official system, and it’s
    for you to check it fits your organisation’s policy.</li>
  <li><strong>Road closures?</strong> Routes avoid roads TfL lists as fully closed, and motorways and major A-roads
    National Highways lists as closed (Kent and Essex too), updated every 5 minutes. Lane closures, closures on
    council roads outside London, and incidents not listed yet aren’t included.</li>
  <li><strong>Where is my log?</strong> On your phone only: open it from the Session tab. It’s never cleared unless you clear it.</li>
</ul>

<p><a href="/terms">Terms of use</a> · <a href="/privacy">Privacy policy</a></p>`,
  );
}

export function termsPage(email?: string): string {
  return page(
    "Terms of use",
    `<p class="muted">BlueRoute · last updated ${UPDATED}</p>

<p>These terms are set by ${MAKER}, which makes BlueRoute, and apply to anyone who uses the BlueRoute app or its website. By using BlueRoute you agree to them. If you
don’t agree, don’t use it.</p>

<h2>1. What BlueRoute is, and isn’t</h2>
<ul>
  <li>BlueRoute is an independent navigation aid made by ${MAKER}. It is not made, endorsed, supplied or approved by any police,
    ambulance or fire service, and is not an official system of any of them.</li>
  <li>It is an aid only. It does not replace your training, your judgement, your control room, your radio, your
    service’s systems or your service’s policies.</li>
  <li>It may change, stop working or be withdrawn at any time, without notice.</li>
</ul>

<h2>2. You are responsible for how you drive</h2>
<ul>
  <li>You, and the driver, are solely responsible for how the vehicle is driven, for obeying road signs, signals,
    the law and your service’s policies, and for the safety of everyone on and near the road.</li>
  <li>Follow what you see on the road over anything the app shows. Roads, restrictions, closures, speed limits and
    other conditions change, and the app’s information can be missing, out of date or wrong.</li>
  <li>The driver must not operate the app while driving. It is designed for the passenger (operator) to use, or for
    use when the vehicle is stopped safely.</li>
</ul>

<h2>3. Blue-light routes</h2>
<ul>
  <li>Blue-light routes use bus lanes and bus gates and ignore turn restrictions. They are only for drivers of police,
    ambulance, fire and other emergency vehicles who are legally entitled to use those exemptions, are trained to,
    and are using them on an authorised call. Anyone else must turn them off in Session and use the standard route.</li>
  <li>Whether a blue-light route, or any manoeuvre on it, is lawful, safe and appropriate at that moment is your
    decision alone. The app lists the restrictions a route relies on so that you can decide; it never makes that
    decision for you.</li>
  <li>The app tries never to route the wrong way down a one-way street, or under a bridge or limit your chosen vehicle
    can’t take, but it relies on map data that can be wrong. Check the road.</li>
</ul>

<h2>4. Information is provided “as is”</h2>
<ul>
  <li>Addresses, search results, routes, journey times, speed limits, road names, closures, places, custody suites,
    stations and every other piece of information in BlueRoute come from map data and other sources that can be
    incomplete or wrong. They are provided “as is” and “as available”, without any promise that they are accurate,
    complete, current or fit for any purpose.</li>
  <li>Always confirm an address and destination with your control room or by other means before relying on it.</li>
  <li>Speed limits are shown only where the map data has them, and may still be wrong. The posted limit on the road
    always applies.</li>
</ul>

<h2>5. Your notes and your phone</h2>
<ul>
  <li>Anything you type into BlueRoute (notes, saved places, callsign) stays on your phone. You are responsible for
    what you put there and for following your service’s rules on recording and protecting information. Don’t store
    information there that your service says mustn’t be kept on a personal device.</li>
  <li>Keep your phone secure. Anyone who can open it can see your search log and notes.</li>
  <li>Team sessions share your position with everyone in the team. Share a team code, or invite or let in someone, only if
    they’re a colleague you know, and only where your service’s policy allows it.</li>
  <li>A permanent team’s admins decide who is in it. They are responsible for checking who they let in, and for removing
    anyone who should no longer be there. ${MAKER} doesn’t check who is in a team.</li>
  <li>Sign off when you finish work. BlueRoute signs you off a permanent team after 12 hours as a backstop: don’t rely on
    it.</li>
</ul>

<h2>6. Team messages</h2>
<ul>
  <li>In a team, anyone can send a place to go, a caution or a note to one callsign or to the whole team.</li>
  <li><strong>You alone are responsible for what you send.</strong> Only send information your service allows to be
    shared on a personal device and on an app it hasn’t approved. Don’t send names, dates of birth, intelligence,
    results from police or other official systems, or anything your service treats as sensitive, unless your service
    has authorised you to.</li>
  <li>Team messages are not an emergency, command or officer-safety system. They can arrive late, out of order or not
    at all, and may not reach a phone that’s locked or has BlueRoute closed. Never rely on them for anything urgent: use your radio and
    your control room.</li>
  <li>Everyone in the team can read every team message, whoever it’s addressed to.</li>
  <li>Callsigns are typed in by each person and aren’t checked by us: anyone in the team can send under any callsign.
    If a message matters, confirm it over your radio or with your control room before acting on it.</li>
  <li>OPSVALE can’t read team messages, and doesn’t check, approve, keep or answer for what’s in them. A message that
    breaks these terms, your service’s rules or the law is the sender’s responsibility.</li>
  <li>A message is deleted within 12 hours, sooner if the sender withdraws it or the team ends. Don’t rely on it being
    there later: record what you need in your service’s own systems.</li>
</ul>

<h2>7. Locate, EMER and area searches (in development)</h2>
<ul>
  <li>These team features are still being developed and tested. They may change, behave unexpectedly or be withdrawn
    without notice.</li>
  <li><strong>EMER is not an emergency service, an officer-safety system or a replacement for your radio’s emergency
    button.</strong> It only reaches team phones that have BlueRoute open, can arrive late or not at all, and its
    position can be old or wrong. If you or a colleague need urgent help, use your radio and your control room first.
    Never wait for, or rely on, an EMER or a response to one.</li>
  <li>Only raise an EMER for a genuine need for urgent assistance, or in a test your team has agreed. Anyone in the team
    can stand one down.</li>
  <li>Locate asks a colleague’s phone for its position. Use it only for work, and only where your service’s policy
    allows it. The person located is always told; they can turn Locate off.</li>
  <li>Area-search maps show roads driven by units who joined, from their shared positions. They don’t show that a road
    or place has been properly searched.</li>
</ul>

<h2>8. Your service’s rules</h2>
<p>Using BlueRoute for work may be subject to your service’s approval, its policies on personal devices and apps, and
its rules on outside business interests. Checking and following those is your responsibility.</p>

<h2>9. Liability</h2>
<ul>
  <li>To the fullest extent the law allows, BlueRoute and the people who make it are not liable for any loss, damage,
    injury, delay, penalty, claim or cost arising from using, or not being able to use, BlueRoute or anything it shows,
    including a wrong address, route, journey time, speed limit or restriction.</li>
  <li>Where liability can’t be excluded but can be limited, it is limited to the amount you paid for BlueRoute (nothing,
    if you paid nothing).</li>
  <li>Nothing in these terms excludes or limits liability for death or personal injury caused by negligence, for fraud,
    or for anything else that the law does not allow to be excluded or limited, or affects your statutory rights.</li>
</ul>

<h2>10. Using BlueRoute properly</h2>
<p>Don’t misuse BlueRoute: don’t use it to break the law, to impersonate an emergency service, to interfere with the
service or its server, or to collect other people’s information. We may stop providing BlueRoute to anyone who does.</p>

<h2>11. Other services</h2>
<p>Map data © OpenStreetMap contributors, and data from Ordnance Survey, TfL, National Highways and others, each under their own terms. Powered by TfL Open Data. Powered by National Highways' Transport Data Feeds.
“Open in Google Maps” and “Open in Waze” hand over to those apps, whose own terms apply.</p>

<h2>12. Changes and law</h2>
<ul>
  <li>These terms may change. The date above changes when they do, and using BlueRoute after a change means you accept
    the new terms.</li>
  <li>These terms are governed by the law of England and Wales, and the courts of England and Wales have jurisdiction,
    except where the law where you live gives you the right to use your local courts.</li>
  <li>If any part of these terms can’t be enforced, the rest still applies.</li>
</ul>

<h2>Questions</h2>
<p>To ask about these terms, ${contact(email)}. How BlueRoute handles data is in the <a href="/privacy">privacy policy</a>.</p>`,
  );
}

/** The private usage page (/usage): totals only, and it reloads itself, with no scripts. */
export function usagePage(stats: Stats, activeNow: number, evidence: EvidenceWeek[] = [], problems?: number, used: UsedWeek[] = []): string {
  const today = stats.days[0];
  const week = stats.weeks[0];
  const n = (v: number | undefined) => (v ?? 0).toLocaleString("en-GB");
  const day = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const time = new Date(stats.generatedAt).toLocaleTimeString("en-GB", { timeZone: "Europe/London" });
  const tile = (label: string, value: number | undefined, what: string) =>
    `<div><strong>${n(value)}</strong><p><b>${label}</b><br>${what}</p></div>`;
  // Days here start at midnight UTC: 1am in the UK in summer.
  const starts = new Date(`${today?.day ?? stats.generatedAt.slice(0, 10)}T00:00:00Z`).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
  const since = starts === "00:00" ? "midnight" : "1am";
  const rows = stats.days
    .map(
      (d) =>
        `<tr><th scope="row">${day(d.day)}</th><td>${n(d.installs)}</td><td>${n(d.counts.routes_planned)}</td>` +
        `<td>${n(d.counts.navigation_sessions)}</td><td>${n(d.counts.pursuit_sessions)}</td></tr>`,
    )
    .join("\n");
  const sum = (m: Metric) => stats.days.reduce((a, d) => a + (d.counts[m] ?? 0), 0);
  const line = (label: string, value: string) => `<tr><th scope="row">${label}</th><td>${value}</td></tr>`;
  const compared = sum("routes_compared");
  const offered = sum("blue_light_offered");
  const mins = (s: number) => `${(s / 60).toFixed(1)} min`;
  const emers = (count: (m: Metric) => number) => {
    const bands = (["emer_in_10s", "emer_in_30s", "emer_in_60s", "emer_later"] as const).map(count);
    return bands.some((b) => b > 0) ? bands.map(n).join(" / ") : "none";
  };
  const evidenceRows = evidence
    .map((w) => {
      const c = w.counts;
      if (!c) return `<tr><th scope="row">${day(w.week)}</th><td>${n(w.phones)}</td><td colspan="4">too few phones to show</td></tr>`;
      return (
        `<tr><th scope="row">${day(w.week)}</th><td>${n(w.phones)}</td><td>${n(c.navigation_sessions)}</td>` +
        `<td>${n(c.emers_sent)}</td><td>${emers((m) => c[m] ?? 0)}</td><td>${n(c.screen_errors)} in ${n(c.app_opens)}</td></tr>`
      );
    })
    .join("\n");
  const [now, before] = used;
  type Named = "feature" | "setting" | "platform" | "route" | "filter";
  const phones = (w: UsedWeek | undefined, kind: Named, name: string): Used => w?.[kind][name] ?? { phones: 0, times: 0 };
  const cell = (u: Used, times: boolean) => (u.phones ? (times ? `${n(u.phones)} (${n(u.times)}×)` : n(u.phones)) : "–");
  /** This week and last side by side, most used first. */
  const usedTable = (head: string, kind: Named, names: [string, string][], times: boolean) => {
    const both = names.map(([key, label]) => ({ label, a: phones(now, kind, key), b: phones(before, kind, key) }));
    both.sort((x, y) => y.a.phones + y.b.phones - x.a.phones - x.b.phones || y.a.times + y.b.times - x.a.times - x.b.times);
    const body = both.map((r) => `<tr><th scope="row">${escape(r.label)}</th><td>${cell(r.a, times)}</td><td>${cell(r.b, times)}</td></tr>`);
    return (
      `<table>\n<thead><tr><th scope="col">${head}</th><th scope="col">This week</th><th scope="col">Last week</th></tr></thead>\n` +
      `<tbody>\n${body.join("\n") || '<tr><th scope="row">None yet</th><td>–</td><td>–</td></tr>'}\n</tbody>\n</table>`
    );
  };
  const areas = (kind: "route" | "filter"): [string, string][] =>
    [...new Set([now, before].flatMap((w) => Object.keys(w?.[kind] ?? {})))].map((b) => [b, b]);
  return page(
    "Usage",
    `<p class="muted">Updates every 30 seconds. Last updated ${time}.</p>
<div class="tiles">
${tile("Now", activeNow, "Phones and browsers with BlueRoute open in the last 5 minutes.")}
${tile("Today", today?.installs, `Different phones and browsers that have used it since ${since}.`)}
${tile("This week", week?.installs, `Different phones and browsers that have used it since ${week ? day(week.week) : "Monday"}, today included.`)}
</div>
<p class="muted">Each phone or browser counts once a day and once a week, however often it’s used. One used on three days is in three
days’ figures but only once in the week’s, so the days can add up to more than the week.</p>
<h2>Last 14 days</h2>
<table>
<thead><tr><th scope="col">Day</th><th scope="col">Phones</th><th scope="col">Routes</th><th scope="col">Drives</th><th scope="col">Pursuits</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<p class="muted">“Phones” includes browsers. Someone using both the app and the website counts as two. Anyone
who switched off “Count my usage” is left out, except for routes. Days start at ${since} UK time.</p>
${problems === undefined ? "" : `<p><a href="/problems">Problem reports: ${n(problems)}</a></p>`}
<h2>To improve BlueRoute</h2>
<p class="muted">The last 14 days. For us only: these phones weren’t asked if their counts could be shown to anyone else.</p>
<table><tbody>
${line("App opened", n(sum("app_opens")))}
${line("Error screens", n(sum("screen_errors")))}
${line("Requests with no answer", n(sum("timeouts")))}
${line("Team messages", n(sum("messages_sent")))}
${line("Locates", n(sum("locates_sent")))}
${line("Area searches", n(sum("area_searches")))}
${line("EMERs sent / not sent", `${n(sum("emers_sent"))} / ${n(sum("emers_unsent"))}`)}
${line("EMERs reaching a phone: in 10 s / 30 s / 60 s / later", emers(sum))}
</tbody></table>
<h2>What’s used, week by week</h2>
<p class="muted">Phones, then how many times in brackets. Weeks run Monday to Sunday. For us only, like the table above. Older
versions of the app don’t report most of this, so a dash can mean not updated yet.</p>
${usedTable("Phones by type", "platform", Object.entries(PLATFORMS), false)}
${usedTable("Feature", "feature", Object.entries(FEATURES), true)}
${usedTable("Setting switched on", "setting", Object.entries(SETTINGS), false)}
${usedTable("Routes to", "route", areas("route"), true)}
<p class="muted">Routes to boroughs with fewer than ${AREA_MIN_PHONES} phones, together: ${n(now?.otherRoutes)} this week, ${n(before?.otherRoutes)} last week.</p>
${usedTable("Search area picked", "filter", areas("filter"), false)}
<p class="muted">A borough shows only with ${AREA_MIN_PHONES} phones or more, so it can’t point to one crew.</p>
<h2>Can be shown to others</h2>
<p class="muted">Counted by the server itself, the last 14 days.</p>
<table><tbody>
${line("Routes compared", n(compared))}
${line("With a quicker blue-light route", compared ? `${n(offered)} (${Math.round((offered / compared) * 100)}%)` : "none")}
${line("Standard route, average estimate", offered ? mins(sum("standard_s") / offered) : "none")}
${line("Blue-light route, average estimate", offered ? mins(sum("blue_light_s") / offered) : "none")}
${line("Failed routes", n(sum("route_failures")))}
${line("Server errors", n(sum("server_errors")))}
${line("EMER alerts Apple accepted / refused", `${n(sum("push_accepted"))} / ${n(sum("push_failed"))}`)}
</tbody></table>
<p class="muted">The two times are BlueRoute’s own estimates, and a blue-light route is offered only when it’s quicker, so they
aren’t time saved. Don’t call them that until drives have been timed.</p>
<p class="muted">From phones that chose “Share my counts as evidence”, by week. A week shows only with ${EVIDENCE_MIN_PHONES} phones or more.</p>
<table>
<thead><tr><th scope="col">Week of</th><th scope="col">Phones</th><th scope="col">Drives</th><th scope="col">EMERs</th><th scope="col">Reached in 10 / 30 / 60 s / later</th><th scope="col">Errors in opens</th></tr></thead>
<tbody>
${evidenceRows}
</tbody>
</table>
<p class="muted">EMER times compare the server’s clock with the phone’s, so a phone with a wrong clock can be off. An EMER counts once
for each phone it reached.</p>`,
    `
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="30">
<style>
  .tiles { display: grid; gap: 10px; margin: 16px 0; }
  .tiles div { display: flex; gap: 16px; align-items: center; background: #151d30; border-radius: 12px; padding: 12px 16px; color: #8a96ad; font-size: 0.9rem; }
  .tiles strong { flex: none; min-width: 2.2ch; color: #e6ebf5; font-size: 2rem; line-height: 1.2; }
  .tiles p { margin: 0; }
  .tiles b { color: #e6ebf5; font-size: 1rem; }
  .tiles div:first-child strong { color: #f5b301; }
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 6px 4px; text-align: right; border-bottom: 1px solid #232d45; }
  th:first-child { text-align: left; font-weight: 400; }
  thead th { color: #8a96ad; font-weight: 400; }
</style>`,
  );
}

/** The private page of problem reports (/problems), newest first. Crews' own words: always escaped. */
export function problemsPage(problems: (Problem & { deleteKey: string })[]): string {
  const day = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const platform = { ios: "iPhone", android: "Android", web: "Web" } as Record<string, string>;
  const cards = problems.map(
    (p) => `<article>
<h2>${escape(PROBLEM_KINDS[p.kind] ?? p.kind)}</h2>
<p class="muted">${day(p.day)} · ${escape(platform[p.platform] ?? p.platform)} · ${escape(p.version)}${p.error ? ` · last error ${escape(p.error)}` : ""}</p>
<p class="said">${escape(p.text)}</p>
<form method="post" action="/problems/${p.id}/delete"><input type="hidden" name="key" value="${p.deleteKey}"><button>Delete</button></form>
</article>`,
  );
  return page(
    "Problem reports",
    `<p class="muted">Each is deleted by itself after ${KEEP_DAYS} days. Delete one now if it names a person, an address or a job.</p>
${cards.join("\n") || "<p>None.</p>"}
<p><a href="/usage">Usage</a></p>`,
    `
<meta name="robots" content="noindex">
<style>
  article { background: #151d30; border-radius: 12px; padding: 4px 16px 16px; margin: 16px 0; }
  .said { white-space: pre-wrap; overflow-wrap: anywhere; }
  button { min-height: 44px; padding: 0 16px; border-radius: 10px; border: 1px solid #ff6b5e; background: none; color: #ff6b5e; font: inherit; }
</style>`,
  );
}
