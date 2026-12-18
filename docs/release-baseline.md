# The Word release baseline

Run `node --test tests/*.cjs android-localai/web/*.test.cjs` from the repository root. The repair baseline passed all 67 tests.

| Area | Evidence at baseline |
| --- | --- |
| Logo and navigation | Emblem tap, hold, upward spin and reduced motion pass command tests. Coordinate validation, distance and bearing pass navigation tests. Orb Trials and the WebGL Mouth are present and need Android gesture and rendering checks. |
| Voice and direct answers | Voice UI state, partial and final transcript rendering, automatic submission, spoken reply routing, arithmetic, clock and denied location pass tests. Android recognition, language availability, TTS and permissions need phone checks. |
| Phone actions | Camera and flashlight bridge routing and explicit share confirmation pass tests. Native execution and return to the assistant need phone checks. |
| Navigation memory | Saved trips, trip resume, return to start, route correction and exit alerts have no passing baseline evidence. |
| Assistant memory | Approved lessons persist, resolve, can be forgotten and can be handed off to paired devices in tests. Encrypted local memory, editing and export have no passing baseline evidence. |
| Recovery | Local AI crash marker and next-launch pause pass tests. Android process recovery and update data retention need phone checks. |

## Signed update

Set Actions variables `WORD_APP_ID`, `WORD_INSTALLED_VERSION_CODE`, `NAVIGATOR_CERT_SHA256` and optionally `NAVIGATOR_KEYSTORE_TYPE` (defaults to PKCS12). Use the existing The Word APK package, highest installed build code and signing certificate fingerprint. Keep the version baseline fixed or increase it. Set Actions secrets `NAVIGATOR_KEYSTORE_B64`, `NAVIGATOR_STORE_PASSWORD`, `NAVIGATOR_KEY_ALIAS` and `NAVIGATOR_KEY_PASSWORD` for the matching key. Run **The Word signed update APK**. A successful run offers **the-word-signed-update** under Artifacts.

On the Galaxy A17, install over The Word and confirm existing settings and lessons remain. Check gestures and the navigation arrow with reduced motion both on and off. Test an offline phrase, its transcript, TTS, math, time and location permission denial. Check the flashlight, camera and share sheet, then return to the assistant. Replay the previous local AI failure and check recovery.
