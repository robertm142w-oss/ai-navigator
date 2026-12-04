# Orb version B — spatial orb with energy

The Word ships **two** full-screen orb versions; the owner picks one in **Permissions & controls → Animation and performance → Orb version** (saved on the phone; the screen reloads).
- **A — Spatial stage (default):** `src/orb-b/the-mouth.js` (global `TheMouthB`), `src/orb-b/spatial-gesture-engine.js`, `src/orb-stage.js`. See `docs/spatial-engine/`.
- **B — Spatial orb with energy:** this document. Files under `src/orb-b/`; its renderer is a separate copy exposed as `window.TheMouthB`, so A is untouched.

Both run the **same app functions** (A's function list). Version A's own spatial controls are hidden while B is active, and B's section (“Orb movement & spatial commands”) appears in their place. The corner controls icon is shared.

---

# Full-Screen 3D Orb & Spatial Gesture Engine (version B)

Assignment: *The Word — Full-Screen 3D Orb & Spatial Gesture Engine*. Owner: Robert Madrid.
Branch: `claude/spatial-gesture-engine`, based on `codex/word-repair`. Status: browser-verified. Physical-device checklist below.

## What it does
- **The whole screen is the orb's world.** The Mouth (the blue horned orb) is drawn on a full-screen transparent canvas. It can go to every corner and edge, hang past them, leave one side and come back in from another, come close or recede, and roll, pitch and yaw. Only the display edge limits what's visible.
- **Its placement chooses what a deliberate gesture does.** There are 9 screen regions × 3 depths × spin clockwise/counterclockwise = 54 spin commands. Each region and depth also has a double-tap slot.
- **Automatic movement never runs anything.** Idle "excursions" are purely visual, and commands only come from the user's own touch at the place where the user left the orb.
- **Nothing that worked before was removed.** Tap, hold, swipes, two-finger tap, wiggle, flick-to-Earth, keyboard control, voice, transcription, waveform, navigation, AI and permissions all still work. Checked by the existing browser checks: 23/23 and 20/20, the same as the base.
- **Two looks:** *classic* (the original orb, unchanged) and *evolved*. The evolved look keeps the same shape and size and adds electricity arcing across the mouth, energy veins, an iridescent sheen and a pulsing rim. The energy rises while listening or thinking. Switch between them in Permissions & controls.

## How to use it (owner)
| Gesture on the orb | Result |
|---|---|
| **Touch, pause ~0.2 s, then move** (any direction, any grip) | Picks the orb up and drags it anywhere. Let go while still to place it; let go while moving to throw it. A gentle throw bounces off the edges; a hard one leaves the screen and comes back from the other side. |
| **Spread two fingers / pinch** | Brings the orb **near** / sends it **far**. It settles on near, middle or far. |
| **Twist two fingers** | Rolls the orb. |
| **Trace a full circle around the orb, starting at once** (clockwise or counterclockwise) | Runs whatever is assigned to the orb's current region and depth. It glows and vibrates once the circle is far enough round. |
| Quick swipe, tap, hold, two-finger tap, wiggle, flick up | Same as before (controls, command box, map, "Hey The Word", speak/stop, task queue, share, help, Earth). |
| Small icon, bottom-right corner (shared with version A) | Opens Permissions & controls. It never moves. |

Default assignments (clockwise; counterclockwise is free to assign):

| Position | Function | Status in this build |
|---|---|---|
| Center · near | AI conversation | works (starts listening) |
| Center · middle | General assistant | works (opens the command box) |
| Center · far | Knowledge and memory search | not available yet (shared function list) |
| Middle left · near | Search | not available yet, and says so |
| Middle left · far | Experience recall | works (“What have you learned”) |
| Middle right · near | Device functions | works (open camera) |
| Middle right · far | Authorized connected-device controls | not available yet; sensitive (needs permission) |
| Upper center · any depth | Navigation and Earth view | works |
| Lower center · any depth | Teaching and learning | works (saved lessons) |

Change, add or remove assignments in **Permissions & controls → Orb movement & spatial commands → Customize spatial commands**. Pick a cell, depth, gesture and function, or use **Demonstrate a gesture** to place the orb, spin it, and let the editor fill in the fields. Assignments, settings and the orb's position are saved on the phone and survive restarts and updates.

## Files
| File | Role |
|---|---|
| `src/orb-b/spatial-gesture-engine.js` | **The engine.** Pure logic with no DOM, works offline: camera maths, `RegionTracker`, `DepthTracker`, `GestureClassifier`, `MappingStore`, `SettingsStore`, `CommandGate`, `MotionModel`, `createEngine`. Global `WordSpatial`. |
| `src/orb-b/spatial-orb.js` | App wiring. Full-screen stage, touch target that follows the orb, gestures, settings section, editor, proposal prompt, on-screen feedback. Global `WordSpatialOrb`. |
| `src/orb-b/the-mouth.js` (global `TheMouthB`) | The renderer. New options (`inputElement`, `unitElement`, `look`, `energy`, `fpsCap`) and hooks (`onFrame`, `setBase`, `placement`, `view`, `claimGesture`, `setRoll`, `setLook`, `setQuality`, `flash`, `pinchend` event). With none of them it behaves exactly as before. |
| `index.html` | Loads the two new scripts, creates The Mouth in spatial mode, binds the functions (real handlers only), and routes taps through `spatial.handleTap`. Falls back to the old centered orb if anything is missing. |
| `scripts/prepare-web.cjs` | Copies the two new scripts into `www/` for the APK. |
| `orb-b-demo.html` | Standalone interactive demo (one file, works offline). |
| `tests/orb-b-engine.test.cjs` | 26 unit tests (simulated). |
| `tests/orb-b-browser-check.py` | 19 checks on the real app page (browser). |
| `tests/orb-b-owner-verification.py` | 8 owner-acceptance checks (browser). |

## Architecture
```
touch on the orb ──► #orb-hit (follows the orb every frame)
        │ capture phase
        ├─► spatial-orb.js ─► GestureClassifier ─► drag / spin / (leave it)
        │        drag → MotionModel.dragTo / release (glide, bounce, wrap) → anchor saved
        │        spin → engine.gesture(spin-cw|ccw, {trusted, position = anchor at touch-down})
        │                     └► CommandGate → MappingStore → function.run()  (or: unavailable / needs permission / unassigned)
        └─► the-mouth.js (tap, swipe, flick, pinch → depth; ignores streams spatial-orb claimed)
render loop (the-mouth.js) ─► onFrame hook ─► MotionModel.step (rest spring / glide / excursion) ─► setBase(x, y, z, yaw, pitch, roll)
```
- **Camera:** at z = 5, focal length 1.6. One "orb unit" is the size of the old square, so at rest the orb is exactly its old size. World ↔ screen conversions are `WordSpatial.project` and `unproject`.
- **Depth levels:** near 1.45 / middle 0 / far −3.4, with ±0.3 hysteresis. A live pinch can go from −6 to 2.2. The renderer never goes past 3.2.
- **Regions:** thirds of the screen, with 3.5% hysteresis. They're computed from the normalized anchor, so they stay the same in portrait and landscape.
- **Extending:** `RegionTracker({rows, cols})` accepts any grid. More depth levels mean adding entries to `DepthTracker({levels})`, and more gestures mean adding to `GESTURES`. Saved mappings are validated against these lists.

## API for the learning engine (`window.WordSpatialAPI`)
```js
WordSpatialAPI.position()      // {region, depth, nx, ny, z}
WordSpatialAPI.mappings()      // [{key, region, depth, gesture, functionId}]
WordSpatialAPI.functions()     // [{id, label, sensitive, available}]
WordSpatialAPI.propose({region, depth, gesture, functionId, reason})  // queued; the owner sees Allow / Dismiss
WordSpatialAPI.onCommand(fn)   // called after a spatial command ran
```
Proposals are never applied without the owner tapping **Allow**. There's no approve function in the API. Sensitive functions need the owner's permission once, which can be withdrawn in settings.

## Safety rules
1. Commands need `event.isTrusted` (a real touch) and use the anchor captured when the finger went down. Idle animation, excursions, throws and wraps never count.
2. 700 ms between commands, 1.5 s before the same command repeats. More than 3 commands in 6 s pauses gestures for 4 s.
3. Unavailable functions say so on screen and never pretend to run.
4. Sensitive functions (connected-device control) need explicit permission, both to assign and to run.
5. Ordinary preferences default to **on** (gestures, automatic selection, full-screen movement, lively movement, evolved look, vibration). Consent items stay **off** until the owner turns them on, as before: AI model download, Python download, wake on launch. Android still asks for microphone, location and camera when a feature needs them.

## Performance
- The canvas covers the screen, but pixels away from the orb exit after a quick sphere test. The energy effects run only on the orb's own pixels.
- Measured in headless Chrome with **software** WebGL (the worst case): evolved ran at **0.93×** the classic frame rate (36.0 vs 38.7 fps), with the orb at full size.
- If frames average more than 26 ms over 2 s, resolution drops automatically. The **Battery saver rendering** setting forces 1.0× resolution and 30 fps.
- Rendering stops while the app is in the background (existing behavior, kept).

## Test results (actual, Dec 4, 2026)
| Suite | Kind | Result |
|---|---|---|
| `node --test tests/*.cjs android-localai/web/*.test.cjs` | simulated (Node) | **107/107** (81 existing + 26 new) |
| `node tests/ai-smoke.cjs` | simulated | PASS |
| `tests/spatial-browser-check.py www` | browser, real app | **19/19** |
| `tests/spatial-owner-verification.py www` | browser, real app | **8/8** |
| `tests/mouth-browser-check.py www` (existing) | browser | **23/23** (base: 23/23) |
| `tests/browser-check.py www` (existing, voice bridge) | browser | **20/20** (base: 20/20) |
| Galaxy A17 checklist below | physical device | **not yet run** |

Browser = headless Chrome 412×892 (and 892×412), software WebGL (SwiftShader). A mouse stands in for one finger, and Chrome's touch input does the two-finger pinch.

## Manual Android checklist (Galaxy A17; physical-device test)
Install the APK built from `codex/word-repair` after this branch is merged. Tick each line:
1. ☐ The orb opens centered at its usual size. The settings icon is a tiny gear in the bottom-right corner and opens Permissions & controls.
2. ☐ Touch, pause, drag: the orb follows the finger to all four corners and all four edges. Part of it hangs past the glass, and there's no square cut-off anywhere.
3. ☐ Spread two fingers: it comes close and gets bigger than before, still with no square cut-off (horns included). Pinch: it goes far and small. Repeat step 2 at near and at far.
4. ☐ Throw gently: it bounces. Throw hard: it leaves and comes back from the opposite side, then settles on screen.
5. ☐ Circle clockwise at the center: the command box opens ("General assistant"). Circle at the top center: the navigation panel and Earth appear. Circle at the bottom center: Saved lessons opens. Circle counterclockwise at the center: "Nothing assigned".
6. ☐ Circle at the middle left, near: "Search is not available yet" (nothing else happens).
7. ☐ Quick swipes still work: up = controls, down = command box, left = map, right = "Hey The Word". Tap = speak. Hold = task queue. Two-finger tap = share. Wiggle = help. Flick up = Earth.
8. ☐ Leave the app untouched for 1 to 2 minutes (excursions only start after 20 s with no touch; touching anywhere brings the orb home): the orb occasionally hops, peeks off an edge, loops around or dives. Nothing opens, nothing is spoken, no command runs. In settings, "Show how the orb moves" plays all of them.
9. ☐ Rotate the phone to landscape and back: the orb stays in the same relative spot and region.
10. ☐ Close and reopen the app: the orb's position, depth, settings and any custom assignments are kept.
11. ☐ Deny the microphone (or location) permission: voice (or navigation) reports it can't run. The orb and gestures keep working.
12. ☐ Turn on Battery saver rendering. Then use the app for 10 minutes with the evolved look: no stutter, and the phone doesn't get noticeably warm. Compare with the classic look.
13. ☐ Background the app for a minute, then come back: the orb resumes and no battery drain is shown for it in Android's battery settings.
14. ☐ Voice: speak a command, and the waveform, transcript and reply all work as before. Navigation: enter coordinates and the arrow points.

## Known limitations / unresolved
- **Thresholds are tuned in a desktop browser, not on a phone yet:** pick-up 220 ms, spin 300°, swipe ≥45 px under 260 ms. They're all in `CLASSIFIER_DEFAULTS`.
- **Resting more than ~0.55 s before dragging** also triggers the existing *hold*, which opens the task queue. The pick-up pause is shorter than that.
- **Double tap** waits 280 ms for a second tap only where a double-tap command is assigned. There are none by default, so taps stay instant.
- **The sensitive-permission prompt** uses the system confirm box. It works, but it isn't styled yet.
- **Search, Experience recall and Connected-device controls** have no implementation yet. They're clearly marked as not available.
- **Without WebGL**, the old centered emblem is shown and spatial gestures are off.
- **Performance and heat on the A17** haven't been measured yet (checklist items 12 and 13).
- **Signing:** this branch doesn't change the application ID, the signing key or the workflows. The APK is built by "The Word new install APK" from `codex/word-repair`.
