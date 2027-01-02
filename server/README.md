# BlueRoute server

A small TypeScript API (Fastify) in front of a [Valhalla](https://github.com/valhalla/valhalla) routing engine built from the OpenStreetMap extract for Greater London. The app talks only to the API; API keys and the routing engine stay on the server.

## API

`POST /v1/routes` with `{"from": {"lat", "lng"}, "to": {"lat", "lng"}}` returns:

- `standard`: the fully legal car route (Valhalla `auto` costing)
- `police`: the police route, or `null` with `noPoliceReason` when it isn't offered

Each route has `durationS`, `distanceM`, `shape` (`[lng, lat]` points) and turn-by-turn `maneuvers`. The police route also has `savingS` and `restrictions`, one entry per restricted manoeuvre or bus-only section it relies on, e.g. `{"kind": "turn", "description": "No right turn: Upper Street into Islington Green", "location": {...}}`. If `restrictionsComplete` is false, the list is a lower bound.

`POST /v1/follow` with `{"from": {...}, "track": [[lng, lat], ...]}` returns `{"route", "joinedAtM"}`: a colleague's way in, from here (team sessions). The route lists restrictions like a blue-light route; a track that goes the wrong way down a one-way street is refused (422 `follow-refused`).

`PUT /v1/teams/:teamId/members/:memberId` `{token, blob}`, `GET /v1/teams/:teamId`, `DELETE …/members/:memberId` `{token}`: team sessions. Blobs are sealed on the phones; the server keeps them (with a saved copy on its own disk) until the team ends, 12 hours after it starts (for a permanent team, below, 12 hours after a phone last used it).

`GET /v1/teams/:teamId` and `GET …/wait` are for the team's members: `Authorization: Bearer <memberId>.<token>`. App versions from before this send no header; while a phone running one is in a team, requests without the header are still answered for that team (`checkReader` in `src/teams.ts`). Once no such versions are in use, that allowance can go.

`POST /v1/teams/:teamId/move` `{memberId, token, to, keep, sealedCode, before}`: changes the team's code, or removes someone. Only for the member that started the team. The team moves to the ID `to` with the members in `keep`; each of them gets `sealedCode` (the new code, sealed with the old one) the next time it loads the old ID. Safe to send twice.

`/v1/standing/:id` (`GET`, `PUT`, `DELETE`) and under it `/invites`, `/asks/:memberId`, `/members/:memberId/admin`, `/members/:memberId/remove` and `/me`, with `/v1/standing-invites` for the person joining: permanent teams. `/doors` under it holds the door numbers the team has added where the map has none (`src/doors.ts`, `DOORS_DB`), sealed so the server can't read them; `POST /v1/doors/streets` checks first that the map has none and gives the streets by the building. Of the rest, only the membership is kept (`src/standing.ts`, saved to `STANDING_FILE`): random member IDs with hashed tokens, admins, the day last used, and sealed names, callsigns and keys. What the team shares goes through `/v1/teams` above and is kept 12 hours at most. 30 changes a minute per IP. Details: `docs/TEAM_SHARING.md`.

`POST /v1/teams/:teamId/messages` `{memberId, token, blob, keepMs?}` and `DELETE …/messages/:messageId` `{memberId, token}`: team messages (a place to go, a caution, a note). Sealed on the sender's device like member blobs; only a member can post, only the sender can withdraw; kept in memory for at most 12 hours (`keepMs` is capped) and returned to members in `GET /v1/teams/:teamId` as `messages`.

Both route responses avoid roads TfL lists as fully closed (`src/closures.ts`) and say so in `closures: {active, updatedAt, ignored}`.

`POST /v1/addresses` with `{"query": "Flat 3, 53 Caledonian Road"}` returns `{"addresses": [...]}`, each with `id`, `source`, `precision`, `label`, `postcode` (may be empty), `borough` and `lat`/`lng` (and `uprn` from OS Places). Free by default; see "Address search" below. Only London addresses are returned, and every `borough` is one of the app's borough names; the app sorts them into the officer's boroughs and the rest. With no provider set up it returns 503 `addresses-not-configured`, and 503 `addresses-unavailable` only if every provider failed; either way the app falls back to its offline road search.

`GET /v1/places-data` returns every named place in London (shops, cafés, schools, parks, blocks, estates…) as a gzipped text file for the app to keep offline. It has an ETag, so the app only downloads it when it changes. It's public OpenStreetMap data and the request carries nothing about the officer.

`GET /health` returns, for example:

```json
{"ok": true, "routing": true, "places": true,
 "addresses": {"osNames": true, "nominatim": true, "osPlaces": false},
 "learning": false, "closures": 18}
```

`routing` and `places`: the map data is built. `addresses`: which address providers the server has; `nominatim` is true once its database is built and answering.

### Who may call it

- **Browsers:** only our own web pages (`bluerouteapp.com`, `www.bluerouteapp.com`, the GitHub Pages copy and local development) get CORS headers. Set `CORS_ORIGINS` (comma-separated) to change the list. The phone apps send no `Origin` and aren't affected.
- **Rate limit:** 600 requests a minute per address, then `429 rate-limited` with `Retry-After: 60`. Set `RATE_LIMIT_PER_MINUTE` to change it, or `0` to turn it off. `/health` is never limited. Counts are kept in memory for the current minute only; addresses are never logged or stored. The address is the one Caddy sees, never a header the caller sends.
- **Starts inside a park or estate:** if a start or destination snaps to a small island of roads with no way off, the route is tried again snapping only to roads that reach at least 500 junctions (Valhalla `minimum_reachability`).

### Places

**Map build.** `scripts/build-map.sh` downloads the OSM extract named by `PBF_URL` in `.env` (Greater London by default), adds travel speeds with `places/practical_speeds.py`, builds Valhalla's tiles and swaps them in. Travel speeds go in `maxspeed:practical`, which Valhalla uses for timing while `maxspeed` stays the signed limit: main roads are timed near their limit, side streets slower, so routes favour main roads as blue-light drives do. Learned speeds in `data/learned/practical_speeds.csv` (`way_id,mph`) override the model road by road. Cron runs it weekly as `rebuild-tiles.sh`.

**Timed closures.** `places/timed_closures.py`, run with the speeds, rewrites the timed road closures Valhalla 3.9 misreads (`private @ (07:00-19:00)`, `vehicle:conditional`, and tags with an exception such as `yes @ permit`) as `motor_vehicle:conditional = no @ (…)`, and drops a `restriction:bicycle` copy that stops a turn ban applying to cars. About 130 roads in London, among them Mare Street's bus gate and Cornhill (2 Jan 2027).

**Where a route ends.** With `to.street` (the app sends it for a picked address), `src/streetEnd.ts` ends the route on that street when a different road is nearer the door. If the start or the destination is on a road closed at this hour, the route ends at the nearest open road (`endsNearby`), or with none near uses the closed roads and says so (`usesClosedRoads`).

`places/extract_places.py` reads the region's OSM extract (London, Kent and Essex, merged by `map-build.sh`) and writes `data/places/places.txt.gz`: one line per named place with its type ("Coffee shop", "Corner shop", "School"…), group, area (point-in-polygon against `places/london-boroughs.geojson`, `places/kent-districts.geojson` and `places/essex-districts.geojson`; Kent's and Essex's are ONS Local Authority District boundaries, December 2024, generalised: Contains OS data © Crown copyright and database right, Open Government Licence v3.0), a point inside it and its address where OSM has one. `places/categories.py` decides what counts as a place and what to call it. A building with no name but with flat numbers in OSM (`addr:flats`) is called by them ("Flats 101-148"), and neighbouring blocks that share a name get theirs added ("Cluse Court, flats 137-156"). `scripts/build-places.sh` runs it in Docker; `build-map.sh` runs it after each map build. Tests: `pytest places` (needs `pip install -r places/requirements.txt`).

### Address search

`src/addressSearch.ts` asks every provider the server has, in parallel, and merges the answers: `door` first, then `postcode`, `road` and `place`; the same address or road from two providers within 30 m shown once (OS Places preferred, then OpenStreetMap, then OS Names); at most 30. One provider failing doesn't fail the search. A full postcode goes to OS first, and to OpenStreetMap only if OS has nothing.

| Provider | Key | What it gives | Precision |
|---|---|---|---|
| **OS Names** (`src/osNames.ts`) | `OS_NAMES_KEY`, free (OS OpenData plan) | postcodes, roads, areas, stations, hospitals… | `postcode`, `road`, `place` |
| **Nominatim**, our own (`src/nominatim.ts`) | none: `NOMINATIM_URL`, set by `build-geocoder.sh` | house numbers OpenStreetMap has mapped, streets | `door` (a mapped house with the number and street asked for), `road` (an interpolated number or the street), `postcode`, `place` |
| **OS Places** (`src/places.ts`), optional | `OS_PLACES_KEY`, **paid** | every address, down to flats and named buildings | `door` |

- **OS Names** is free for any use under the Open Government Licence, but needs a key from an OS Data Hub project on the OS OpenData plan, with the project switched to **live** (600 requests a minute; 50 in development mode). Results come in British National Grid; `src/bng.ts` converts them (inverse Transverse Mercator and OS's 7-parameter Helmert, a few metres at most). The borough comes from OS's `DISTRICT_BOROUGH`/`COUNTY_UNITARY` when it's one of ours, else from the area boundaries in `places/`; anything outside London, Kent and Essex is dropped. It can't find house numbers ("21 Croxton Road").
- **Nominatim** (`mediagis/nominatim:5.3`, amd64 and arm64) imports the same London extract as the routing map. `scripts/build-geocoder.sh` imports it into a fresh database after the weekly map build (never at the same time: both need most of the memory), checks it finds a known street, then switches the live service over and deletes the old copy. Settings are in `nominatim.env` (`IMPORT_STYLE=address`, `FREEZE=true`, GB postcodes, Postgres tuned down for 4 GB). It's on the internal network only, with logging off. Coverage is OpenStreetMap's: about 623,000 London objects carry a house number, far fewer than London's addresses, so many numbers come back as the road (the app then warns it isn't the door). 54 Caledonian Road, for example, isn't mapped.
- **OS Places** is Premium only, about £0.028 a search, with no free searches. Used only if `OS_PLACES_KEY` is set, alongside the free providers, for flats and named buildings. Boroughs are matched by local custodian code (`src/boroughs.ts`). Its answers are never cached, as its licence on keeping results isn't clear for this use.
- **Cache:** answers from OS Names and Nominatim are kept **in memory only**, for 24 hours (empty answers for 10 minutes), up to 5,000 queries, keyed by the query in lower case with spaces tidied. A repeat search makes no outbound call. Errors and incomplete answers aren't kept. Nothing about searches is written to disk or logged.

**Nominatim on the server** (measured on a Hetzner CX23, 2 vCPU, 4 GB RAM + 4 GB swap, during the deploy of this change):

- First deploy (21 Oct 2026, from an empty server): the routing map, places and the Nominatim import were all done 128 minutes after the server was created; the London smoke test then passed with no OS Places key.
- Import (London, `IMPORT_STYLE=address`, 21 Oct 2026, on GitHub's 4-core build machine): 33 minutes; the import peaked at 1,336 MiB and the whole machine at 2,375 MiB with no swap, so it fits a 4 GB CX23. The database is 3.6 GB on disk (853 MB compressed). On the CX23 itself, early in an import: 528 MiB for the import, 1,012 MiB used on the whole server, no swap.
- Memory while serving, with Valhalla and the API: reported by `GET /stats` (`server`) once servers run the code that adds it; the serving container is capped at 1 GB (`mem_limit`), and served in 171 MiB on an Islington-sized test.

### How the police route works

- Valhalla `bus` costing, so bus lanes, bus-only roads and bus gates are usable, with `ignore_restrictions: true` (turn restrictions ignored) and `ignore_oneways: false`.
- **Private roads and gates:** with a departure time Valhalla only adds a time penalty for a private road or a private gate, and ignores `locked=yes`, so a long enough way round loses to a short cut through them. The map build marks locked gates private, and after routing every road and barrier on both routes is checked: a private road or closed gate part-way along is excluded and the route recalculated. A private road the route starts or ends on is fine. If the only way in is through a private gate or road, the route keeps it and says so ("Private gate: …", may need a code or key).
- **One-way streets:** bus costing still allows contraflow bus lanes. After routing, every stretch the route uses is checked, and any that drives against the flow of a one-way street is excluded and the route recalculated. If that can't be avoided, no police route is offered.
- **Finding the restrictions:** for stretches of the police route, a legal car route is requested between the same two points. If the car has to detour, the stretch is split in half and each half re-checked, down to a single road (bus-only) or a pair of roads (a banned turn). See `src/restrictions.ts`.
- **Only when worth it:** offered only if it saves at least 30 s and 5% (`MIN_SAVING_SECONDS`, `MIN_SAVING_FRACTION`), and only if the restrictions it relies on were found.
- **Known gap:** Valhalla's `ignore_restrictions` also turns off height, width and weight limits, so the car dimensions set in `src/costing.ts` have no effect.

## Privacy

Requests contain officers' positions and control-room addresses. Nothing is stored:

- The API logs no requests and no request bodies, only failures without payloads.
- Valhalla's logs are switched off in `docker-compose.yml` (it logs slow requests in full).
- Caddy access logging is off.
- Nominatim's logs are switched off too (its requests are addresses), and address answers are cached in memory only.

## Development

Needs Node 22, and Python with `pyvalhalla` and `osmium` for the integration tests:

```bash
pip install pyvalhalla==3.9.1 osmium
npm install
npm run typecheck
npm test          # unit tests, plus integration tests against a real Valhalla
```

The integration tests build a small synthetic street network (`test/fixtures/make_fixture.py`) with a one-way street, a one-way street with a contraflow bus lane, a bus gate, a banned right turn, private roads, private and locked gates, bollards and a plain grid. They run a real Valhalla on it and check the API end to end, including that neither route ever goes the wrong way down a one-way street. Set `VALHALLA_PYTHON` if `python3` isn't the one with those packages.

To run against a local Valhalla: `VALHALLA_URL=http://localhost:8002 npm run dev`.

## Deploying (one small VPS)

Quickest: on a fresh Ubuntu 22.04/24.04 VPS with the domain already pointing at it, as root:

```bash
curl -fsSL https://raw.githubusercontent.com/1jo39donovan-sketch/pursuitnav/main/server/scripts/install.sh | bash
```

`scripts/install.sh` does everything below (Docker, firewall, swap for the build, code, `.env`, start, places, weekly cron, HTTPS check) and is safe to re-run to update. By hand:

On a VPS with Docker and at least 4 GB RAM (the tile build needs it; serving needs much less):

```bash
git clone <repo> /opt/blue-route && cd /opt/blue-route/server
cp .env.example .env            # set DOMAIN to a domain pointing at this server
docker compose up -d            # first start downloads London and builds tiles (~15–30 min)
scripts/build-places.sh         # once the tiles are built: extract shops, cafés, schools, parks…
docker compose logs -f api      # Valhalla's own logs are off by design
curl https://$DOMAIN/health
```

London smoke test against a live server (the deploy runs it last): one-way streets, a bus gate, and address search with no OS Places key (a door OpenStreetMap has mapped on Caledonian Road, `N7 8LA` as a postcode, and `54 Caledonian Road` as the road in Islington, or as the door when OS Places is on):

```bash
server/scripts/smoke-london.sh https://$DOMAIN                     # everything
server/scripts/smoke-london.sh https://$DOMAIN --skip-address      # a test server with no address search
server/scripts/smoke-london.sh https://$DOMAIN --address "10 Downing Street" --borough Westminster
```

## Updates

The server keeps itself up to date (`scripts/cron.sh` writes its schedule; install and every update re-apply it):

- **Code, every 5 minutes** (`scripts/update.sh`): with nothing new on `main` it stops in a second. With a new commit it waits until GitHub's CI has passed on that commit, then takes it, rebuilds the API, restarts, and runs `scripts/check-server.sh` (health, a London route, address search). If the checks fail it goes back to the version it was running, writes the failed commit to `data/update-failed` and doesn't try that commit again; the next commit on `main` gets its own try. An update cut off partway (a reboot) goes back to the version before it and starts again. Log: `/var/log/blue-route-update.log`. A merge is live about 5 to 10 minutes later; to take one without waiting for CI, run `SKIP_CI_CHECK=1 bash server/scripts/update.sh` on the server; `GET /health` shows the `version` (commit) running.
- **Map, places and house-number search, daily 03:15** (`scripts/rebuild-tiles.sh` → `scripts/fetch-data.sh`): GitHub builds them every Sunday (the "Map data" workflow, `.github/workflows/data.yml`) and publishes a `data-YYYYMMDD-HHMM` release; the server downloads the newest, checks the SHA-256 sums, unpacks it beside the live data, swaps it in and runs the same checks, going back to the previous map if they fail. Usually there's nothing new and it stops at once. A new server gets its data the same way in a few minutes (`install.sh`). The server builds them itself only when it can't use GitHub's (no release, a region other than London in `PBF_URL`, or learned speeds): `build-map.sh` (= `map-build.sh` + `map-switch.sh`) and `build-geocoder.sh` (= `geocoder-import.sh` + `geocoder-switch.sh`), on Sundays. `GET /health` shows the live release (`data`).
- **Operating system security fixes, daily** (unattended-upgrades).

The live server runs only `main`, and so does the deploy workflow. Its `server_type` stays `cx23` (x86, 4 GB): the downloaded house-number database is built on GitHub's x86 machines, and a bigger type costs more.

**HTTPS:** Caddy gets the certificate from Let's Encrypt, which allows 5 for one name a week; with `CONTACT_EMAIL` set, it falls back to ZeroSSL. Rebuilding the server from empty uses one each time, so it's for a broken server only.

**Sizing:** `GET /stats` (with `STATS_TOKEN`) includes `server`: the machine's memory and swap in use. Each data release's `manifest.json` records the house-number import's time, memory and database size.

**Uptime check** (`.github/workflows/uptime.yml`): GitHub runs `check-server.sh` against the live server; a failure fails the run and GitHub emails about it. It's set for every 10 minutes, but GitHub runs it only every few hours in practice (typically 6½, up to 11½, in November), so UptimeRobot also checks `/health` every 5 minutes (since 26 November) and emails support@bluerouteapp.com when it fails and when it recovers.

**Compatibility:** `test/unit/contract.test.ts` pins what app versions already on phones read from the server. Phones don't all update at once, so CI fails a server change that would break them.

```bash
server/scripts/check-server.sh https://$DOMAIN            # the same checks, by hand
```

Settings (environment variables on the `api` service): `VALHALLA_URL`, `OS_NAMES_KEY` (free, address search), `OS_MAPS_KEY` (the OS road map, free OpenData zooms only; defaults to `OS_NAMES_KEY`, so add the OS Maps API to the same OS Data Hub project), `NOMINATIM_URL` (set by `build-geocoder.sh`), `OS_PLACES_KEY` (paid, optional), `IMAGERY_KEY` (optional: an ArcGIS Location Platform API key with basemap access, free up to 2 million tiles a month; without one the Satellite map style uses Esri's public imagery service, which Esri's terms expect an account for in an app, so set one before the stores), `IMAGERY` (`0` turns the Satellite style off), `PORT`, `REGION_BOUNDS` (`west,south,east,north`, London by default), `MIN_SAVING_SECONDS`, `MIN_SAVING_FRACTION`, `RESTRICTION_CHECK_BUDGET`, `TFL_APP_KEY` (optional key for the TfL closures feed), `NATIONAL_HIGHWAYS_KEY` (optional, free from developer.data.nationalhighways.co.uk, product Road and Lane Closures: carriageway closures on motorways and major A-roads, so Kent and Essex get live closures too), `TFL_CLOSURES` (`0` turns live closures off).

Map data © OpenStreetMap contributors, under the Open Database License.
