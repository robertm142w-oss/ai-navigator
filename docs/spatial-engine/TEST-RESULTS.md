# Test results: full-screen orb and Spatial Gesture Engine

Run on 2026-12-04 in a Linux cloud workspace (Node 22, headless Chrome with software WebGL/SwiftShader), on top of commit `6335158` plus the final lens fix.

Three kinds of test, kept separate:

- **Simulated (Node unit tests):** synthetic pointer streams fed straight to the engine. No browser, no device.
- **Browser (headless Chrome):** the real app page with real mouse and multi-touch input sent through Chrome DevTools, so the page sees trusted events. Software rendering: frame rates are not phone numbers.
- **Physical device:** **not run.** No Android phone is available here. See `ANDROID-CHECKLIST.md`.

## Summary

| Suite | Kind | Result |
|---|---|---|
| All unit tests (`node --test tests/*.cjs android-localai/web/*.test.cjs`) | Simulated | **105 of 105 passed** (24 new spatial engine tests + 81 existing) |
| `tests/spatial-browser-check.py` (new) | Browser | **33 of 33 passed** |
| `tests/mouth-browser-check.py` (existing orb checks) | Browser | **23 of 23 passed** |
| `tests/browser-check.py` (existing app checks) | Browser | **20 of 20 passed** |
| Android checklist | Physical device | Not run |

## New unit tests (simulated)

- ✅ the screen is divided into nine named regions
- ✅ three depth levels: near, middle, far
- ✅ spatial hysteresis: small wobbles at a boundary do not flip the region or depth
- ✅ regions, depth levels and gestures can be extended
- ✅ clockwise and counterclockwise one-finger circles are told apart
- ✅ a partial arc, a tiny scribble, a slow loop or a wiggle is not a spin
- ✅ two-finger twist: rotation, direction and a spin command past 90 degrees
- ✅ pinch moves the orb farther away and spread brings it closer
- ✅ two fingers moving together rotate the orb in 3D
- ✅ tap, double tap, long press (hold) and drag to reposition
- ✅ directional swipes and flicks keep their direction and speed
- ✅ cancel: pointer cancel and a third finger abort the gesture
- ✅ scripted (untrusted) input is marked synthetic and can never run a command
- ✅ the same gesture runs different commands at different positions and depths
- ✅ unsupported functions report unavailable and never pretend to run
- ✅ accidental execution guards: animation, moving orb, cooldown, repeats, reuse
- ✅ with automatic selection off, a command waits for a confirming tap
- ✅ sensitive functions need explicit owner authorization
- ✅ owner can assign, replace, remove and reset commands; they persist
- ✅ corrupted storage falls back to defaults instead of crashing
- ✅ AI proposals wait for owner approval
- ✅ state tracking records position, depth, rotation and the last gesture
- ✅ pausing before letting go of a drag places the orb instead of throwing it
- ✅ every dispatch outcome is reported once on the command event

## New browser checks

| Check | Result | Detail |
|---|---|---|
| canvas covers whole screen | ✅ | {"w": 412, "h": 915, "vw": 412, "vh": 915} |
| engine and stage running | ✅ | "center:middle" |
| settings icon small with 48dp target | ✅ | {"touch": [48, 48], "visible": [14, 14], "right": 4, "bottom": 4} |
| long press drag moves orb to upper left | ✅ | {"zone": "upper-left:middle", "x": 60.011939610526376, "y": 90.03005346819637} |
| orb drawn near corner without clipping | ✅ | {"blue_in_corner": 2307, "blue_at_left_edge": 62} |
| settings icon stationary when orb moves | ✅ | [360, 863] |
| zone changes recognized while dragging | ✅ | ["upper-center:middle", "upper-left:middle"] |
| all nine regions recognized | ✅ | [["upper-center", "upper-center"], ["upper-right", "upper-right"], ["middle-left", "middle-left"], ["center", "center"], ["middle-right", "middle-right"], ["… |
| pinch moves far and spread moves near | ✅ | {"far": ["center:far", 59], "mid_r": 105, "near": ["center:near", 151]} |
| back to middle depth | ✅ | "center:middle" |
| clockwise circle runs center middle command | ✅ | {"cmd": [{"status": "executed", "zone": "center:middle", "gesture": "spin-cw", "fn": "general-assistant", "label": "General assistant (type a request)"}], "t… |
| counterclockwise is independent and unassigned | ✅ | [{"status": "unassigned", "gesture": "spin-ccw", "zone": "center:middle"}] |
| same gesture different position different command | ✅ | [["lower-center:middle", "teaching-learning", "executed"], ["center:far", "knowledge-search", "unavailable"]] |
| unbuilt function reported unavailable not faked | ✅ | "Knowledge and memory search is not available yet." |
| orb travels completely off screen and returns | ✅ | {"modes": ["rest", "excursion", "behind", "return", "rest"], "offscreen_frames": 58} |
| no command from animation roaming or scripted input | ✅ |  |
| two finger tap away from orb does nothing | ✅ | "Knowledge and memory search is not available yet." |
| fast drag release throws the orb | ✅ | "flight" |
| controls menu has all sections | ✅ | ["AI processing", "Voice interaction", "Learning and memory", "Navigation assistance", "Local data processing", "Gesture controls", "Automatic function selec… |
| editor marks unbuilt functions unavailable | ✅ | ["knowledge-search", "search", "connected-device-controls"] |
| demonstrated gesture is selected | ✅ | "Recognized: Counterclockwise spin" |
| assignment persists after restart | ✅ | {"map": "diagnostics", "haptics": false, "quality": "saver", "stage": "saver"} |
| preferences persist after restart | ✅ | {"map": "diagnostics", "haptics": false, "quality": "saver", "stage": "saver"} |
| ai proposal inactive until approved | ✅ |  |
| ai interface cannot approve itself | ✅ |  |
| reset restores defaults | ✅ | {"map": false, "haptics": true, "zone": "center:middle"} |
| landscape keeps full screen and zone | ✅ | {"before": "upper-right:middle", "after": {"w": 915, "h": 412, "zone": "upper-right:middle", "x": 799, "y": 54}} |
| rendering pauses in background | ✅ |  |
| memory stable after repeated gestures | ✅ | {"heap_before": 3623685, "heap_after": 3692609, "growth_bytes": 68924} |
| browser frame rate info | ✅ | "52 rAF/s in headless software GL (information only)" |
| no page errors | ✅ |  |
| denied location reported not crashing | ✅ | "Location error: denied" |
| standalone demo runs and recognizes spin | ✅ | {"log": "✓ General assistant selected (demo: nothing is run)\n\nDraw a circle on the orb, or hold it and drag it somewhere else.", "errors": []} |

The frame-rate line is information only: software rendering in a headless container is far slower than a phone GPU. The memory check forces garbage collection before and after 25 rounds of drag and pinch gestures, using `--enable-precise-memory-info`.

## Existing checks (regression)

All existing browser checks still pass with the orb on the full screen:

- ✅ mouth: orb active
- ✅ mouth: webgl canvas rendered
- ✅ mouth: emblem kept as accessible button
- ✅ mouth: no buttons or tabs on screen
- ✅ mouth: orb centered
- ✅ mouth: no written instructions
- ✅ mouth: wiggle reveals instructions
- ✅ mouth: wiggle triggers nothing else
- ✅ mouth: instructions hide on touch elsewhere
- ✅ mouth: slide left opens navigation
- ✅ mouth: orb stays centered with panel open
- ✅ mouth: slide right starts listen mode
- ✅ mouth: tilt down reveals text box
- ✅ mouth: empty text box hides again
- ✅ mouth: slide up opens permissions
- ✅ mouth: hold shows task queue
- ✅ mouth: flick up morphs to earth
- ✅ mouth: flick up on earth returns to logo
- ✅ mouth: no page errors
- ✅ mouth: reduced motion help text
- ✅ mouth: reduced motion no errors
- ✅ mouth: no webgl falls back to emblem
- ✅ mouth: no webgl no errors
- ✅ app: page loads without js errors
- ✅ app: voice face hidden when idle
- ✅ app: navigation arrow present
- ✅ app: navigation controls present
- ✅ app: live waveform from real getUserMedia stream
- ✅ app: microphone released after listening
- ✅ app: unavailable recognition shows error not crash
- ✅ app: gesture slide up opens permissions
- ✅ app: gesture flick up morphs to earth
- ✅ app: back returns earth to logo
- ✅ app: no errors after gestures
- ✅ app: state sequence ready listening processing speaking success
- ✅ app: partial transcript displayed live
- ✅ app: mouth moves with mic level
- ✅ app: speaking state during tts
- ✅ app: tts not started while listening
- ✅ app: command submitted from transcript
- ✅ app: returns to idle
- ✅ app: no errors bridge path
- ✅ app: animation paused when hidden

## How to rerun

```
node --test tests/*.cjs android-localai/web/*.test.cjs
node scripts/prepare-web.cjs
python3 tests/spatial-browser-check.py www shots
python3 tests/mouth-browser-check.py www shots
python3 tests/browser-check.py www shots
```
