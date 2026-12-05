# Android Auto (prototype), then CarPlay

Opsvale engineering, 5 December 2026. Branch `auto/prototype`. Aim: in use in January 2027.

## Scope on the car screen

- **On the car:**
  - the map: route, position, and the blue-light restriction markers;
  - the next turn and the one after;
  - arrival time and distance;
  - Emma's voice;
  - EMER alerts with an **Acknowledge** button.
- **On the phone only:** search, team set-up and Account.
- **Blue light:** a blue-light route shows the same badge ("BLUE LIGHT · 3") and restriction markers as on the phone.
- **What the car may show:** only what the phone already shows, from the same state.

## How it's built

1. **Car-screen model** (`app/src/car/carScreen.ts`, done and tested). This is the one description of what the car shows. Both car platforms only draw it:
   - built from the navigation and team state the phone already has;
   - manoeuvres named as Google's Car App Library names them (`androidManeuverType`), with the same kinds matching Apple's CPManeuver for CarPlay later;
   - UK roundabouts go clockwise.
2. **A small Expo module of our own** (`app/modules/blueroute-car`, Kotlin; first version written 5 Dec). The app's side is `app/src/car/carBridge.ts` and `CarSync.tsx`, and the navigation screen publishes its turn card (`carNav.ts`). It receives the model from JavaScript whenever it changes, and sends an EMER acknowledgement back. Acknowledging does what the phone's "Seen" does (`markSeen`), so the team sees it.
3. **A car app service** in that module, on Google's Android for Cars App Library:
   - `CarAppService` → `Session` → a `NavigationScreen` using `NavigationTemplate`: the turn card, the time and distance, and an action strip with a few actions only.
   - **Map:** drawn on the car's surface (`AppManager.setSurfaceCallback`) with the MapLibre map the app already uses, on a virtual display.
   - **Navigation state:** reported through `NavigationManager` (`navigationStarted`, `updateTrip`, `navigationEnded`), so the car's cluster and head-up display show the turn too.
   - **EMER:** a car `Alert` with Acknowledge, plus a full-screen message while the alert is live.
   - **Voice:** the app's own prompts, with navigation audio focus (`AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK`, usage `USAGE_ASSISTANCE_NAVIGATION_GUIDANCE`), so music dips under Emma.
4. **The module's own Android manifest** (merged into the app's at build time), so nothing in `android/` is edited by hand and no separate config plugin is needed. It adds:
   - the service, with the intent filter for the `androidx.car.app.category.NAVIGATION` category;
   - the permissions `androidx.car.app.NAVIGATION_TEMPLATES` and `androidx.car.app.ACCESS_SURFACE`;
   - `automotive_app_desc.xml` and the `minCarApiLevel` setting.
5. **CarPlay later:** the same model drives a CarPlay scene (`CPMapTemplate` and `CPNavigationSession`), so only the drawing is new.

## Libraries and tools (Josh's yes, 5 Dec 2026)

Added in `app/modules/blueroute-car/android/build.gradle`, version 1.4.0:

**Libraries.** These are new dependencies: all from Google, free, Apache 2.0, and Android only.

| Library | Why |
|---|---|
| `androidx.car.app:app` | The Car App Library: templates, the map surface, navigation and alerts |
| `androidx.car.app:app-projected` | Runs it on Android Auto from the phone |
| `androidx.car.app:app-testing` (tests only) | Unit tests for the car screens |

No new npm package: the module and plugin are our own, on `expo-modules-core`, which the app already has.

**Tools on Josh's Mac.** All free downloads from Google:
- the Android SDK command-line tools;
- the **Desktop Head Unit** from the SDK Manager ("Android Auto Desktop Head Unit Emulator");
- `adb`.

**On a test Android phone:** Android Auto's developer settings switched on, with "Unknown sources" and the head unit server started. That lets the APK from GitHub's release page appear in the Desktop Head Unit and in a real car.

**Not needed for the prototype:** the Play Console, store changes or anything paid. In a real car, Android Auto shows only apps from Google Play, so crews need the Play listing and Google's review (below).

## Plan

| Step | What | When |
|---|---|---|
| 1 | The car-screen model and its tests | Done (this branch) |
| 2 | Josh's yes on the libraries and tools | Given 5 Dec |
| 2a | The first version: turn card, arrival time, a simple map (route ahead, vehicle, restriction markers), EMER alert with Acknowledge, cluster and head-up navigation state | Written 5 Dec; built on GitHub, then to see on the Desktop Head Unit |
| 3 | Module and config plugin; the turn card and the map on the Desktop Head Unit | About a week after step 2 |
| 4 | EMER alert and Acknowledge; voice with audio focus; day and night | About a week |
| 5 | Run against the review checklist below; a demo drive on the Desktop Head Unit; then a real car with developer settings | Mid January |
| 6 | Play organisation account, closed testing track, Android Auto opted in under form factors, submit for review | When the Play account exists (Josh) |

## What Google's review checks (navigation apps)

This needs checking against Google's current "Android for Cars app quality" guidelines when we submit. Designed in from the start:

- **Templates only:** only the Car App Library's templates. The only thing we draw ourselves is the map on the navigation surface, with no other UI on it.
- **Navigation category:** declared, and turn-by-turn given through `NavigationManager`. Nothing is shown that isn't about driving.
- **Driver distraction:**
  - no text entry or search on the car;
  - short text;
  - task depth within the library's limits;
  - updates no faster than the library allows;
  - no video, games or ads;
  - nothing that needs the phone while driving. A phone-only step says so, for example "Start a route on your phone".
- **Voice:** prompts take navigation audio focus and give it back, so music dips rather than stops.
- **Day and night:** the map and template colours follow the car's dark mode.
- **Permissions:** the car never asks for one. If location isn't granted, it says "Allow location on your phone".
- **Alerts:** EMER uses the library's alert, has a clear action, and doesn't block the map for longer than the alert.
- **Stability:** no crashes when the car connects mid-route, when the phone loses signal, or when the app is restarted. The car shows the last known turn and "No signal" as the phone does.
- **Blue light:** the blue-light warnings match the phone's. The terms already cover blue-light use, and car-screen use is to be added to the terms and store notes before submission.

## CarPlay

- **Waiting for:** the Apple developer enrolment, then Apple's CarPlay navigation permission. The D-U-N-S number (issued 2 Dec) is no longer the blocker.
- **Reuse:** the car-screen model is shared, so CarPlay needs only its own scene and templates.
