# Navigator stability sweep

Pinned prior main: 0077874f15825fca9dd957baa3ad4757822e3743. The previous signed APK had Android versionCode 1 even though its Actions run was #237.

The lifecycle repair keeps a single GPS watch, releases sensor/wake-lock resources on Stop and background, validates coordinates and headings, and uses no more than one heavyweight local AI worker at a time. The navigation-lifecycle and AI-smoke tests exercise actual entry code with mock device services. No physical Android test has been performed.

The signed test build uses the existing com.example.ainavigator package and approved certificate, advances versionCode using the signed build workflow run, and verifies the packaged source. Never uninstall an existing app to bypass a package or signing mismatch. This branch is isolated from main pending review and phone testing.
