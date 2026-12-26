# ASRM OpenUI optional provider

The Word remains the orchestrator. PRISM supplies local tool selection and ASRM's provider-neutral contract constrains generated content. OpenUI 1.4.2 is the current rendering provider; replace `src/provider.jsx` with an ASRM-native provider in the future, retaining the contract and existing tools.

## Current candidate

Open The Word > OpenUI (or say “open OpenUI”). A sandboxed, local iframe mounts only when selected and is removed when leaving the workspace. No OpenUI scripts load during normal startup. A standalone entry point is `www/tools/openui/index.html`.

The demo accepts two tightly bounded, read-only component types: StatusCard and Checklist. Checkboxes are local user interactions. Replay animates a validated complete sample in chunks; it is not a live LLM stream. A model prompt can be exported and model-generated output pasted into the editor. Live reasoning-to-renderer integration and general PRISM validation remain future work. Nothing connects to a cloud service, native actions, telemetry or external tools. No permissions, credentials or signing configuration are changed.

## Reproduce

From `tools/openui-pilot`: `npm ci --ignore-scripts`, `npm test`, `npm run build`. Copy `dist/index.html`, `dist/style.css`, `dist/bundle.js`, `dist/contract.mjs`, and `dist/THIRD-PARTY-NOTICES.txt` to `../../www/tools/openui/` after rebuilding. The bundled JS is checked in so standard Android packaging needs no new dependency install or network access. Run browser smoke with Playwright installed and `CHROMIUM_PATH` pointing at a local Chromium: `node tests/browser-smoke.cjs`. No paid dependencies. All bundled dependency notices are generated from the installed packages by the build script. Preserve them when distributing.

## Verification and release gates

- Contract tests: 2 passed, including bounded input and rejected external action/program syntax.
- Real Chromium at 360px: status card, checklist, checkbox interaction, stream replay, rejected query, no external requests or uncaught JS errors; no horizontal overflow.
- Sandboxed iframe loaded local OpenUI assets in Chromium.
- npm audit after dependency upgrade: 0 known vulnerabilities. This is a point-in-time report, not a guarantee.
- Pending: complete existing app regression/build suite, A17 cold startup and navigation, offline airplane-mode test, repeat opening/closing and compare WebView memory, verify APK preserves signing identity. Do not merge or release until checks pass.

## Dynamic interface update
ResultTable is now a third safe component. For explicit visual requests (e.g. “visualize: ...” or “make a checklist ...”), The Word supplies bounded component instructions to its existing reasoning path. A valid completed response is passed to the sandboxed OpenUI iframe, which sends a ready handshake. Invalid/plain responses remain readable in the original chat. The local contract is loaded only on demand; the model cannot invoke tools, native actions, URLs, or queries through this renderer. This is generated UI after complete response validation, not unvalidated live token streaming. The same interface displayed a real OR-Tools solution in the workspace fixture; live model and Samsung A17 verification are still required.
