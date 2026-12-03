"""Add the isolated local AI service (android-localai/) to a generated Capacitor Android project.

Run after `npx cap add android` / `npx cap sync android`, and after scripts/prepare-android.py
if that script exists on the branch. Idempotent. Does not change applicationId or signing.

    python3 scripts/prepare-android-localai.py <applicationId>
"""

from pathlib import Path
import re
import shutil
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "android-localai"
ANDROID_NS = "http://schemas.android.com/apk/res/android"
A = f"{{{ANDROID_NS}}}"
KOTLIN_VERSION = "2.0.21"  # compatible with AGP 8.7.2 used by Capacitor 7.4.3
SERVICE = "com.theword.ai.LocalAiService"
PLUGIN_LINE = "registerPlugin(com.theword.ai.WordLocalAiPlugin.class);"


def edit(path: Path, change) -> None:
    text = path.read_text(encoding="utf-8")
    updated = change(text)
    if updated != text:
        path.write_text(updated, encoding="utf-8")


def prepare(app_id: str, android: Path) -> None:
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+", app_id):
        raise ValueError("Invalid Android application ID")
    main = android / "app/src/main"
    activity = main / "java" / Path(*app_id.split(".")) / "MainActivity.java"
    if not activity.is_file():
        raise FileNotFoundError(f"Run Capacitor Android setup first. Missing {activity}")

    # 1. Sources and unit tests
    code = main / "java/com/theword/ai"
    tests = android / "app/src/test/java/com/theword/ai"
    code.mkdir(parents=True, exist_ok=True)
    tests.mkdir(parents=True, exist_ok=True)
    for f in [SRC / "core/SafeLocalAi.kt", *sorted((SRC / "android").glob("*.kt"))]:
        shutil.copyfile(f, code / f.name)
    shutil.copyfile(SRC / "test/SafeLocalAiUnitTest.kt", tests / "SafeLocalAiUnitTest.kt")

    # 2. Kotlin Gradle plugin (root) and kotlin-android (app)
    agp = re.compile(r"^(\s*)classpath ['\"]com\.android\.tools\.build:gradle:[^'\"]+['\"]\s*$", re.M)

    def root_gradle(t: str) -> str:
        if "kotlin-gradle-plugin" in t:
            return t
        if not agp.search(t):
            raise RuntimeError("AGP classpath line not found in android/build.gradle")
        return agp.sub(lambda m: m.group(0) + f"\n{m.group(1)}classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:{KOTLIN_VERSION}'", t, count=1)

    def app_gradle(t: str) -> str:
        if "kotlin-android" in t:
            return t
        anchor = "apply plugin: 'com.android.application'"
        if anchor not in t:
            raise RuntimeError("com.android.application plugin line not found in app/build.gradle")
        t = t.replace(anchor, anchor + "\napply plugin: 'kotlin-android'", 1)
        # Capacitor 7 compiles Java at 21 (capacitor.build.gradle); Kotlin must match.
        return t + "\nandroid {\n    kotlinOptions {\n        jvmTarget = '21'\n    }\n}\n"

    edit(android / "build.gradle", root_gradle)
    edit(android / "app/build.gradle", app_gradle)

    # 3. Manifest: service in its own process
    manifest = main / "AndroidManifest.xml"
    ET.register_namespace("android", ANDROID_NS)
    tree = ET.parse(manifest)
    app = tree.getroot().find("application")
    if not any(s.get(A + "name") == SERVICE for s in app.findall("service")):
        ET.SubElement(app, "service", {A + "name": SERVICE, A + "process": ":localai", A + "exported": "false"})
        ET.indent(tree, space="    ")
        tree.write(manifest, encoding="UTF-8", xml_declaration=True)

    # 4. Register the Capacitor plugin in MainActivity
    def activity_source(t: str) -> str:
        if PLUGIN_LINE in t:
            return t
        if "super.onCreate(" in t:
            return re.sub(r"^(\s*)super\.onCreate\(", lambda m: f"{m.group(1)}{PLUGIN_LINE}\n{m.group(0)}", t, count=1, flags=re.M)
        empty = re.search(r"public class MainActivity extends BridgeActivity\s*\{\s*\}", t)
        if not empty:
            raise RuntimeError("Unrecognised MainActivity; add the plugin registration by hand")
        body = ("public class MainActivity extends BridgeActivity {\n"
                "    @Override\n"
                "    public void onCreate(android.os.Bundle savedInstanceState) {\n"
                f"        {PLUGIN_LINE}\n"
                "        super.onCreate(savedInstanceState);\n"
                "    }\n"
                "}")
        return t[:empty.start()] + body + t[empty.end():]

    edit(activity, activity_source)


if __name__ == "__main__":
    prepare(sys.argv[1] if len(sys.argv) > 1 else "com.example.ainavigator.test", ROOT / "android")
