# Installing Word Analytics into The Word (AI Navigator repo)

Paste this whole note into the Claude session that has The Word's code, together with the file
`word-analytics.js`. It tells that session exactly what to do.

---

**Task for Claude:** add the attached usage/support tracker (`word-analytics.js`) to The Word.
Do not change any app behaviour. Steps:

1. **Add the file.** Save `word-analytics.js` next to `index.html` (repo root). Update
   `scripts/prepare-web.cjs` so it ALSO copies `word-analytics.js` into `www/` (it currently copies
   only `index.html`).

2. **Load it first.** In `index.html`, inside `<head>`, before any other script:
   ```html
   <script src="word-analytics.js"></script>
   ```

3. **Start it** at the top of the app's main script (before anything else runs):
   ```js
   WordAnalytics.init({
     endpoint: 'https://YOUR-ANALYTICS-SERVER',   // where server.js runs
     apiKey: 'YOUR_APP_KEY',                     // the APP_KEY set on the server (NOT the admin key)
     appVersion: '0.4.0',
     analyticsDefault: true,                     // usage stats on until the user switches them off
     supportDefault: true                        // remote support on until the user switches it off
   });
   WordAnalytics.registerFeatures([
     // every user-facing function, so the portal can show which are never used
     'nav.start', 'nav.unit_toggle', 'ai.send', 'ai.team_mode', 'ai.clear_memory',
     'mouth.ask', 'mouth.orb.render', 'orb.trials.start', 'orb.trials.complete', 'map.search'
     // ← adjust to the real feature list
   ]);
   ```

4. **Name the screens.** Wherever the app switches view (navigation screen, The Mouth, Orb Trials,
   map, settings…), call `WordAnalytics.screen('The Mouth')` etc. Also register a navigator so
   the portal's Simulator can replay sessions:
   ```js
   WordAnalytics.onNavigate(function (screenName) { /* open that screen */ });
   ```

5. **Time the important functions** by wrapping them (arguments/results are never sent):
   ```js
   sendMessage   = WordAnalytics.wrap('ai.send', sendMessage);
   startTracking = WordAnalytics.wrap('nav.start', startTracking);
   // The Mouth's ask function, Orb Trials start/complete, map search, etc. the same way
   ```

6. **Label controls** so taps show up with clear names: add `data-track="..."` to important buttons
   and inputs (e.g. `data-track="mouth.input"`, `data-track="map.search"`). Existing `id`s already work
   (`start-btn`, `aiSend`, `unit-toggle`, `teamMode`, `clearMemory`). Add `data-private` to anything
   that must never be captured.

7. **Mouth conversations (opt-in only).** After each Mouth answer:
   ```js
   WordAnalytics.trackContent('mouth.exchange', { input: question, output: answer, field: 'mouth.input' });
   ```
   This sends nothing unless the user turned on "Help improve The Word".

8. **Feature switches.** Wrap features you may want to turn off remotely:
   ```js
   if (WordAnalytics.isEnabled('orb.trials')) { /* show Orb Trials */ }
   ```

9. **Diagnostics** the portal can run on a device (keep them content-free):
   ```js
   WordAnalytics.registerTest('local-ai-responds', async () => { /* ping the local AI service */ return 'ok'; });
   WordAnalytics.registerTest('orb-renders', () => { /* check WebGL context */ return 'ok'; });
   ```

10. **Settings → Privacy screen** — three switches, the device ID, and links:
    | Label | Wire to | Default |
    |---|---|---|
    | Share anonymous usage statistics | `WordAnalytics.setConsent(on)` / `hasConsent()` | On |
    | Allow remote support and diagnostics | `WordAnalytics.setSupportMode(on)` / `supportMode()` | On |
    | Help improve The Word (share conversations and typed searches) | `WordAnalytics.setContentSharing(on)` / `contentSharing()` | **Off** |
    | Your device ID | `WordAnalytics.deviceId()` (selectable text) | — |
    | Terms of Use · Privacy Policy | links to the hosted pages | — |

11. **First-launch notice.** If `WordAnalytics.needsNotice()` is true, show the privacy notice
    (wording in the Terms doc), then call `WordAnalytics.markNoticeShown()`.

12. **Optional Capacitor plugins** (richer device data; the tracker works without them):
    `@capacitor/device`, `@capacitor/network`, `@capacitor/app` (version 7.x, then `npx cap sync`).

13. **Android network config.** The server must be HTTPS. If testing against plain `http://` on a
    local network, allow cleartext only in debug builds.

14. **Native crash capture (optional).** Add the `CrashReporter.kt` file from the package to the Android
    app and call `CrashReporter.install(this, "https://YOUR-ANALYTICS-SERVER", "YOUR_APP_KEY")` in
    `MainActivity.onCreate`.

15. Run the existing tests (`node tests/ai-smoke.cjs`), build, and check in the portal's **Live** tab that
    events arrive from your phone.

**To remove all collection later:** replace `word-analytics.js` with `word-analytics-off.js` (rename it to
`word-analytics.js`). Every call keeps working but does nothing.
