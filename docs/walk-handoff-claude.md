# The Word walking navigation: Claude handoff

Assignment: location, heading, offline routing and integration.
Base: `codex/word-repair` at **`f550e3d9bff3bbec59ec12a5a676dbbd3ba29062`**.
Branch: `assignment/claude-offline-walking`. This session can read the repo but cannot push to it, so the work is delivered as a patch (see "Apply and test").

Where results came from: **synthetic test data and simulated readings only.** Nothing here has run on the Galaxy A17 or on real Portland map data yet.

## 1. Independent failure review (recorded before implementation)

| # | Area | What could fail | Status | How to verify / fix |
|---|------|-----------------|--------|---------------------|
| R1 | Signing | Run #11 on `f550e3d` fails at "Sign with permanent key": `base64: error: invalid input`. `NAVIGATOR_KEYSTORE_B64` is not a valid base64 copy of the keystore (truncated, wrapped in quotes or a `data:` prefix, or not the file at all). No update can install over the existing app until this is fixed. | **Confirmed** (Actions log) | Re-encode the original keystore as one line (`base64 -w0 file`) and replace the secret. The workflow then checks the cert against `NAVIGATOR_CERT_SHA256`. |
| R2 | Repo access | Claude's GitHub app has no write access for `robertm142w-oss`; pushes are refused with 403. | **Confirmed** | Robert installs the Claude GitHub App on ai-navigator, or reconnects GitHub in claude.ai, then starts a new session. Until then, patches. |
| R3 | Heading | Existing nav uses `360 - alpha` only. That's correct when the phone is flat but wrong when it's tilted or upright, and it ignores landscape. | **Confirmed** (by math) | `compassFromOrientation` uses the top-of-phone or back-camera direction, whichever is more horizontal, plus the screen angle. Tested flat, 45° and upright. |
| R4 | Heading | `deviceorientationabsolute` in Android WebView is referenced to **magnetic** north. Portland's declination is about 14.6° E, so an uncorrected arrow points about 15° off on every street. | **Needs testing** on A17 | Region package carries `declination`; `HeadingFusion` converts to true north. GPS course is already true north. Verify by standing on a known N–S street. Confirm 14.6° at ngdc.noaa.gov before release. |
| R5 | Heading | Compass is unreliable near steel and cars, and when the phone is in a pocket. | Needs testing | While walking, direction of travel from GPS overrides the compass. Jitter deadband 2°, smoothing 0.25. Arrow is hidden (`arrowAngle: null`) when no fresh heading exists; the written instruction stays visible. |
| R6 | Location | Capacitor WebView geolocation relies on the bridge granting Android runtime permission. Permissions `ACCESS_FINE/COARSE_LOCATION` are already added by `prepare-android.py`. | Likely OK, **needs testing** | Denied → `denied` error, tracking stops, manual start offered. Background tracking is not supported (screen must stay on; the existing wake lock covers this). |
| R7 | Location | First fix in downtown canyons can be ±50–150 m. Routing from a bad fix starts on the wrong block. | Needs testing | Readings worse than 50 m are labelled "Approximate", never advance progress and never trigger rerouting. A cached reading is shown immediately but labelled with its age. |
| R8 | Rerouting | A single GPS jump could trigger a false reroute. | Confirmed handled in simulation | Off-route needs 3 consecutive readings beyond max(25 m, 1.5 × accuracy), plus an 8 s cooldown. |
| R9 | Routing engine | **Valhalla on-device**: it's a C++ engine (boost, protobuf, NDK cross-compile) with tiles of tens of MB for a metro area, and it needs a JNI or Capacitor plugin. That adds a large native build to a workflow that has only just started passing, and a new crash surface in the APK. | Evaluated, **not chosen for the pilot** | Pilot uses a small JS A* engine over an OSM-derived walking graph in the WebView: no native code, same APK pipeline, works offline. Valhalla or GraphHopper stays an option if Portland routes need turn restrictions, elevation or transit. |
| R10 | Map data | OSM is ODbL. A derived database shipped in the app must keep attribution and stay share-alike. Portland has sidewalks mapped as separate unnamed ways, so instructions could say "walkway" a lot. | Confirmed (licence); needs testing (instruction quality) | `ATTRIBUTION.txt` and the `attribution` field ship with the package, and the app must show "© OpenStreetMap contributors" on the map. Unnamed sidewalks are treated as generic, so they don't produce extra "turns". Check real instructions against a Portland walk. |
| R11 | Storage and memory | A Portland city package could be 15–40 MB JSON and load into WebView memory. | **Needs measurement** | The "Walk region Portland" workflow builds and measures the real package. A synthetic 202k-node grid: 10.7 MB (2.1 MB gzipped), 132 ms load, 38 MB heap, 1.1 ms median route (build machine, not the phone). |
| R12 | Battery | High-accuracy GPS plus the compass drain the battery during long walks. | Needs testing | Tracking runs only while Earth or a walk is open; `stop()` clears the GPS watch and compass listeners. Measure % per 30 min on the A17. |
| R13 | Privacy | Location must stay on the phone. | Confirmed in test | Walk code has no network calls; the airplane-mode test fails if `fetch` is called. Only Grok's approved online lookup may see the destination query. |
| R14 | Shared files | `index.html` (2 script tags) and `scripts/prepare-web.cjs` (file list plus optional `regions/` copy) are edited. Grok's UI work will also touch `index.html`. | Flagged | Merge mine first; the edits are additive and small. |
| R15 | Existing feature | The existing straight-line coordinate navigation must keep working. | Confirmed | Untouched. New code only adds `window.WordWalk` and `window.WordWalkLocation`. All 69 existing tests still pass. |

## 2. What was built

- `src/walk-core.js`: graph loading with a spatial index, A* pedestrian routing with snapping to the nearest walkable way, maneuver text, offline address, place and street search (a street-only request returns the nearest point on that street), the progress tracker with confirmed missed-turn rerouting, tilt-compensated compass, heading fusion, location labels, and contract validators.
- `src/walk-location.js`: Android WebView glue. It gives a location session that shows a recent reading and then a fresh one, handles labels, denial and manual start, and stops cleanly. It also provides a compass listener, `createWalkSession` (location + compass → tracker → `onUpdate` / `onSpeak`), and `loadBundledRegion`.
- `scripts/build-walk-region.py`: OSM XML → `word-walk-graph/1` package (stdlib only).
- `.github/workflows/walk-region-portland.yml`: downloads the Geofabrik Oregon extract, clips Portland (45.43–45.65 N, 122.84–122.47 W), builds and benchmarks, then uploads the artifact `the-word-walk-portland`. Cost: $0.
- `scripts/walk-benchmark.cjs`: reports size, load time and route timing.
- `tests/walk.test.cjs` (15 tests), plus fixtures: a synthetic downtown-Portland OSM sample and simulated walks.
- `docs/walk-contract-example.json`: the **shared example destination and route** for Grok's display work. It is generated by the router, and a test keeps it in sync.

## 3. Shared data contract (as implemented)

```
Destination   { label, latitude, longitude, accuracyLabel? }
PhoneLocation { latitude, longitude, accuracy (m), timestamp (ms) }   (+ optional speed, course)
Orientation   { deviceHeading|null, travelHeading|null }  degrees clockwise from TRUE north
WalkingRoute  { coordinates: [{latitude, longitude}], maneuvers: [{instruction, index, type, distanceFromStart}], distanceMeters }
```

For Grok's display, `createWalkSession` calls `onUpdate` with `{status, instruction, distanceToManeuver, remainingMeters, arrowAngle, orientation, locationLabel, route}`.
- Rotate the existing 3D arrow by `arrowAngle`, where 0 means straight ahead. When it's `null`, hide the arrow and keep the instruction visible.
- `status` is one of on-route, off-route, rerouted, low-accuracy, stale, arrived or reroute-failed.
- `onSpeak(text)` carries spoken updates.
- The pin from the globe must be passed unchanged as `destination`. The router receives exactly those coordinates and the route ends at the nearest walkable access point to them.

## 4. Apply and test

```
git fetch origin codex/word-repair && git checkout -b assignment/claude-offline-walking f550e3d
git am < claude-offline-walking.patch
node --test tests/*.cjs android-localai/web/*.test.cjs     # 84 tests
node scripts/prepare-web.cjs
```
Then run **Actions → Walk region Portland → Run workflow** to build and measure the real package. To ship it in the APK, put `portland.walk.json` in `regions/` at the repo root; `prepare-web.cjs` copies it into `www/regions/`. Load it with `WordWalkLocation.loadBundledRegion('portland')`.

## 5. Results

| Check | Result | Source |
|-------|--------|--------|
| All repo tests | 84/84 pass (69 existing + 15 new) | build machine |
| Route calculated from local data with network calls blocked | pass | synthetic data |
| Simulated walk: every turn announced in order, arrival, no reroute | pass | simulation |
| Missed turn: off-route flagged, confirmed after 3 readings, one reroute, arrival | pass | simulation |
| Low accuracy (±120 m) and stale (90 s) readings: no advance, no reroute, instruction kept | pass | simulation |
| No coverage, off-network destination, unreachable island | clear error codes | synthetic data |
| Page loads the walking scripts and routes from a bundled package in Chromium, no page errors | pass | headless Chromium |
| Scaling: 202k-node graph | 132 ms load, 1.1 ms p50 / 4.6 ms p95 route | synthetic grid, build machine |

## 6. Remaining blockers and checks

1. **Signing (R1)**: Robert replaces `NAVIGATOR_KEYSTORE_B64` with a valid one-line base64 copy of the original keystore.
2. **Push access (R2)**: Robert installs or reconnects the Claude GitHub App, or someone with access applies this patch.
3. **Real Portland package**: run the workflow and record size and timings from its artifact (R11).
4. **On the A17**: confirm the location prompt (R6), compass declination (R4), a real walk with turns, a missed turn, and airplane mode with the bundled package.
5. **Integration with Grok**: wire `createWalkSession` into the Walk button, and check that the globe pin equals `destination`.
