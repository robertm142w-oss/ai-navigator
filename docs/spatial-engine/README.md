# Full-screen 3D orb and Spatial Gesture Engine (SGE)

The blue horned orb now lives on the whole screen. You can move it anywhere, push it far away or pull it close, throw it through an edge, and spin it. A spin runs whatever is assigned to the spot where the orb is. The original orb, its animations, the Earth morph and all earlier gestures still work.

## Files

| File | What it is |
|---|---|
| `src/spatial-gesture-engine.js` | **New.** The engine. It recognizes gestures, tracks the 9 regions × 3 depths, stores the command map, and applies the safety rules. Pure JavaScript with no DOM, so it runs in Node tests. |
| `src/orb-stage.js` | **New.** Connects the engine to the screen. It handles the full-screen pose, spring physics, throwing and wrapping, roaming, hit-testing and input routing. |
| `src/the-mouth.js` | **Changed, additions only.** Adds full-screen mode (`unit`, `uUnit`, `uFloor`), an external pose (`setPose`), a frame hook (`onFrame`), outside input (`input: 'external'`, `pointer`, `abortGesture`), plus `project`, `unproject`, `setQuality`, `tap`, `flash` and `maxFps`. The default behavior is unchanged. |
| `index.html` | **Changed.** Full-screen orb, corner controls icon, zone caption, Permissions & Controls grouped into 10 sections, spatial command editor, function registry, `window.TheWordSpatial` API. |
| `spatial-demo.html` | **New.** Standalone interactive demo with a live readout. Build a single-file copy with `node scripts/build-spatial-demo.cjs out.html`. |
| `scripts/prepare-web.cjs` | Copies the two new modules and the demo into `www/`. |
| `tests/spatial-gesture-engine.test.cjs` | **New.** 24 unit tests, run in Node with simulated input. |
| `tests/spatial-browser-check.py` | **New.** 33 browser checks with real mouse and multi-touch input in headless Chrome. |

## How to use it

| Gesture on the orb | Result |
|---|---|
| Tap | Speak / stop / send (unchanged) |
| Hold, then release | Task queue (unchanged) |
| **Hold, then drag** | Move the orb. It lifts slightly and vibrates when picked up. |
| **Hold, drag, and let go while moving** | Throw it. Slow throws bounce partly past the edge. Fast throws go behind the screen and come back from the opposite side. |
| Swipe up / down / left / right | Controls / text box / map / “Hey The Word” (unchanged) |
| Flick up | Earth view (unchanged) |
| **Draw a circle** (clockwise or counterclockwise) | Runs the command assigned to this spot and depth |
| **Pinch** / **spread** | Farther away / closer. Snaps to the nearest depth level: Near, Middle or Far. |
| **Two-finger twist** | Rotate around the viewing axis. A twist past 90° also counts as a spin command. |
| **Two fingers moving together** | Rotate in 3D (yaw and pitch) |
| **Double tap** | Runs a command only where one is assigned. Otherwise a tap stays instant. |
| Wiggle side to side | Help card (unchanged) |
| Two-finger tap | Share the latest reply (unchanged) |
| Keyboard (orb button focused) | `]` / `[` spin, `+` / `-` depth, plus the existing arrows, Q, E, H, S |

When idle, the orb floats, hops now and then, glances around, and every so often wanders off an edge and comes back from another. Turn this off under **Animation and performance**. It is also off when the phone has reduced motion turned on.

## Default spatial commands (clockwise spin)

| Position | Function | Status in this build |
|---|---|---|
| Center · Near | AI conversation | Works (starts listening) |
| Center · Middle | General assistant | Works (opens the text box) |
| Center · Far | Knowledge and memory search | **Not available yet.** Says so and does nothing. |
| Left · Near | Search | **Not available yet** |
| Left · Far | Experience recall | Works. Runs “What have you learned” through the reasoning engine, which must be allowed first. |
| Right · Near | Device functions | Works. Runs “Open camera”, and Android asks for camera permission. |
| Right · Far | Authorized connected-device controls | **Not available yet.** Marked sensitive. |
| Upper center · any depth | Navigation and Earth view | Works |
| Lower center · any depth | Teaching and learning | Works (opens saved lessons) |

Counterclockwise spins and double taps start unassigned. 9 regions × 3 depths × 2 spin directions gives 54 spin commands, and double tap adds 27 more. The editor also offers: task queue, share reply, permissions, diagnostics, flashlight on/off, “Hey The Word”, return to center and gesture help.

## Safety rules

- **Only the owner's gestures run commands.** Scripted or synthetic pointer events (`isTrusted === false`) are labeled `synthetic` and blocked. Animations never produce gestures.
- **Commands use the anchor**, which is where the owner put the orb. Floating, hops and roaming never change the anchor. A gesture is blocked while the orb is flying, roaming or being dragged.
- **Thresholds:**
  - Circles must turn at least 300°, keep turning one way, have a radius of at least 20 px, and take 0.15–4 s.
  - A wiggle is not a spin.
  - A pinch needs a 12 % change in finger distance.
  - The first two-finger mode to cross its threshold (pinch, twist or rotate) locks in, so one gesture cannot be read as two.
- **Hysteresis:** region borders have a 6 % margin and depth borders a 0.3 margin, so the zone does not flicker at an edge.
- **Debouncing and cooldowns:** each gesture can run at most one command. There is 0.7 s between any two commands and 1.5 s before the same command can repeat. Zone feedback is limited to one every 250 ms.
- **Cancellation:** pointer cancel, a third finger, the app going to the background, or touching the orb while it roams.
- **Touches away from the orb are ignored.** Two-finger gestures must start with a finger on the orb.
- **Unavailable functions** report “not available yet” and never pretend to run.
- **Sensitive functions** need an explicit authorization checkbox in the editor.
- **Automatic function selection off:** a recognized command waits for one confirming tap within 4 s.

## Permissions & Controls

The icon in the bottom-right corner shows at 14 px with a 48 px touch target. It stays put when the orb moves. Swipe up still opens the same menu.

The menu has ten sections:

1. AI processing
2. Voice interaction
3. Learning and memory
4. Navigation assistance
5. Local data processing
6. Gesture controls
7. Automatic function selection
8. Spatial command customization
9. Animation and performance
10. Reset to defaults

The new spatial preferences are on by default, and each can be turned off on its own. Existing preferences keep their previous defaults. **Reset to defaults** restores gestures, assignments, orb position and display settings. It does not touch saved lessons, memory or pairing.

Spatial settings and assignments are stored on the device in `localStorage` under `the-word-spatial-v1`. They survive restarts and updates, as long as updates keep the same app ID and signing key. If the stored data is corrupted, the app falls back to the defaults.

## Rendering and battery

- The scene is ray-marched in one fragment shader, as before. Pixels outside the orb's bounding sphere exit early, so the full-screen canvas costs little more than the old square one.
- **Rendering** options are Automatic, Full, and Battery saver (0.85× resolution, 30 fps). Automatic switches to Battery saver after about 150 slow frames (under 30 fps).
- Rendering stops when the app goes to the background, using the existing `visibilitychange` pause. All stage physics run inside the same frame loop, so they stop too.
- Without WebGL, the original 2D emblem appears in the center with its usual gestures. Spatial movement and spin commands need WebGL, but the settings and editor still work.

## Integration (for another page or a future build)

```html
<div id="orb" style="position:fixed;inset:0"></div>
<script src="src/the-mouth.js"></script>
<script src="src/spatial-gesture-engine.js"></script>
<script src="src/orb-stage.js"></script>
<script>
  const engine = SpatialGestureEngine.createEngine({storage: localStorage});
  engine.registerFunction('ai-conversation', {run: () => startListening()});   // one per real feature
  const mouth = TheMouth.create('#orb', {background: 'transparent', input: 'external',
      unit: (w, h) => Math.min(w * 0.8, h * 0.44, 384)});
  const stage = OrbStage.create(mouth, engine, {element: document.getElementById('orb')});
  stage.on('tap', () => {/* the orb's tap */});
  stage.on('hold', () => {/* hold */});
  stage.on('command', result => {/* status: executed | unassigned | unavailable | blocked | needs-confirmation | needs-authorization | failed */});
  mouth.on('permissions', ...); mouth.on('map', ...);   // classic swipes, unchanged
</script>
```

Extending the engine:

- More regions: `createEngine({cols: 4, rows: 4})`.
- More depth levels: `createEngine({depths: [{id, label, z}, ...]})`.
- New gestures: `engine.registerGesture('triple-tap', {label})`, then make the recognizer emit that type.
- New functions: `engine.registerFunction(id, {label, run, available, sensitive})`.

## API for the future AI learning engine

The app exposes `window.TheWordSpatial`, a frozen object:

| Call | Returns |
|---|---|
| `getState()` | Pose (x, y, z, rotation, angular speed), mode, zone, last gesture (type, direction, duration, velocity), settings, rendering on/off |
| `listFunctions()`, `listMappings()`, `zones()`, `gestures()` | Read-only lists |
| `proposeMapping({zone, gesture, fn, reason})` | A **proposal**. It does nothing until the owner taps **Approve** in Spatial commands. Approval only accepts a real tap (`isTrusted`). Sensitive functions also need the authorization box. |
| `listProposals()` | Pending proposals |
| `on(name, fn)` | Events: `zone`, `command`, `mappings`, `proposals`, `settings` |
| `roam()` | Plays the off-screen excursion. Animation only. |

The API has no approve, assign or run calls. An AI engine can only suggest.

## Known limitations and unresolved issues

- **Not yet tested on a physical phone.** Nothing has run on a Galaxy A17 or any other device, so frame rate, battery use, haptics and touch feel there are unknown. All results come from Node unit tests and headless Chrome with software WebGL. Use `ANDROID-CHECKLIST.md` on the phone.
- **Not built yet:** knowledge and memory search, search, and connected-device controls. Each is wired as an interface that reports “not available yet”.
- **Device functions** only opens the camera.
- **Experience recall** needs the reasoning engine turned on first (Python download or the owner's server). Otherwise the app explains how to turn it on.
- **Panels can cover the orb.** The text box, map and reply panels dock at the bottom, so they can cover the orb if it is parked in the lower third. Move the orb or close the panel.
- **Tap delay with double tap:** where a double tap is assigned, a single tap waits about 0.3 s to tell the two apart. Everywhere else, taps are instant.
- **The no-WebGL fallback** (2D emblem) does not move around the screen.
- **Hold now acts on release:** the task queue opens when you let go (previously it opened at 0.55 s while still held), so hold-then-drag can move the orb.
- **App ID and signing:** the APK comes from the existing **The Word new install APK** workflow, with package `com.robertm142w.theword` and the new permanent key. It installs as an update over “The Word 102” and earlier builds of that package, and does not replace the older-package installs.
