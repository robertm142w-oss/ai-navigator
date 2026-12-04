# Orb versions A and B

The owner chose to keep both full-screen orb implementations and let the user pick (Dec 4, 2026).

| | A — Spatial stage (default) | B — Spatial orb with energy |
|---|---|---|
| Built by | Claude session `…gk2Yz9…` | Claude session `…gj9Hmq…` |
| Files | `src/the-mouth.js`, `src/spatial-gesture-engine.js`, `src/orb-stage.js` | `src/orb-b/the-mouth.js` (`TheMouthB`), `src/orb-b/spatial-gesture-engine.js` (`WordSpatial`), `src/orb-b/spatial-orb.js` (`WordSpatialOrb`) |
| Look | Original orb | Original or **evolved** (electricity in the mouth, energy veins, sheen) |
| Settings | Gesture / selection / customization / animation groups in Permissions & controls | "Orb movement & spatial commands" section (A's groups hidden while B is on) |
| API | `window.TheWordSpatial` | `window.WordSpatialAPI` |
| Docs and tests | `docs/spatial-engine/`, `tests/spatial-*` | `docs/orb-b.md`, `tests/orb-b-*` |

- **Switch:** Permissions & controls → Animation and performance → **Orb version**. Saved as `theword.orbVersion.v1` (`a` or `b`); the screen reloads. Each version keeps its own saved position, assignments and settings.
- **Shared:** the app's functions (one list, real handlers), the corner controls icon, every classic gesture (tap, hold, swipes, two-finger tap, wiggle, flick to Earth), voice, navigation, AI.
- **Only the chosen version is created.** The other version's scripts load but stay idle (no canvas, no listeners).
- **Fallback:** without WebGL both versions fall back to the centered emblem, as before.
