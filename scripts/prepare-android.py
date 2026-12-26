"""Install native sources and permissions into the generated Capacitor project."""

from pathlib import Path
import re
import shutil
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
ANDROID_NS = "http://schemas.android.com/apk/res/android"
ANDROID_NAME = f"{{{ANDROID_NS}}}name"


def prepare_android(app_id: str) -> None:
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+", app_id):
        raise ValueError("Invalid Android application ID")

    source = ROOT / "android/app/src/main"
    app_source = source / "java" / Path(*app_id.split("."))
    activity = app_source / "MainActivity.java"
    if not activity.is_file():
        raise FileNotFoundError(f"Run Capacitor Android setup first. Missing {activity}")

    overlay = ROOT / "android-overlay"
    reminders = source / "java/com/asrm/reminders"
    reminders.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(overlay / "WordReminders.java", reminders / "WordReminders.java")
    gradle = ROOT / "android/app/build.gradle"
    if "androidx.work:work-runtime:" not in gradle.read_text():
        with gradle.open("a") as out:
            out.write("\ndependencies { implementation 'androidx.work:work-runtime:2.10.1' }\n")
    prism = source / "java/com/asrm/prism/math"
    prism.mkdir(parents=True, exist_ok=True)
    for name in ("UnitSafeCalculator.java", "PrismMathPlugin.java"):
        shutil.copyfile(overlay / "prism" / name, prism / name)
    for package, filename in (("voice", "WordVoicePlugin.java"), ("share", "WordSharePlugin.java"), ("device", "WordDevicePlugin.java")):
        plugin = source / "java/com/example/ainavigator" / package
        plugin.mkdir(parents=True, exist_ok=True)
        if package == "voice":
            (plugin / filename).write_text((overlay / filename).read_text().replace("com.robertm142w.theword.", app_id + "."))
        else:
            shutil.copyfile(overlay / filename, plugin / filename)
    # Preserve the supplied engine source except for its Android package.
    engine = overlay / "VoiceEngine.java"
    if engine.is_file():
        body = engine.read_text(encoding="utf-8-sig")
        body, count = re.subn(r"(?m)^[ \t]*package[ \t]+[\w.]+[ \t]*;", f"package {app_id};", body, count=1)
        if not count:
            body = f"package {app_id};\n" + body
        (app_source / engine.name).write_text(body, encoding="utf-8")
    activity.write_text(
        f"""package {app_id};

import android.os.Bundle;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import com.example.ainavigator.device.WordDevicePlugin;
import com.example.ainavigator.share.WordSharePlugin;
import com.example.ainavigator.voice.WordVoicePlugin;
import com.getcapacitor.BridgeActivity;
import com.asrm.prism.math.PrismMathPlugin;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {{
    public VoiceEngine wordVoice;
    @Override
    public void onDestroy() {{
        super.onDestroy();
        if (wordVoice != null) wordVoice.shutdown();
    }}
    @Override
    public void onCreate(Bundle savedInstanceState) {{
        wordVoice = new VoiceEngine(this);
        registerPlugin(WordVoicePlugin.class);
        registerPlugin(WordDevicePlugin.class);
        registerPlugin(WordSharePlugin.class);
        registerPlugin(PrismMathPlugin.class);
        registerPlugin(com.asrm.reminders.WordReminders.class);
        super.onCreate(savedInstanceState);
        if (bridge != null) {{
            bridge.addWebViewListener(new WebViewListener() {{
                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {{
                    // The WebView renderer died (typically out of memory while the local AI model
                    // loads). Returning true keeps the app process alive; Android requires the dead
                    // WebView to be removed and destroyed. Recreating the activity reloads the page,
                    // where the crash guard in index.html pauses local AI.
                    Log.w("TheWord", "WebView renderer gone; recovering without local AI");
                    if (view.getParent() instanceof ViewGroup) {{
                        ((ViewGroup) view.getParent()).removeView(view);
                    }}
                    view.destroy();
                    runOnUiThread(MainActivity.this::recreate);
                    return true;
                }}
            }});
        }}
    }}
}}
""",
        encoding="utf-8",
    )

    manifest = source / "AndroidManifest.xml"
    ET.register_namespace("android", ANDROID_NS)
    tree = ET.parse(manifest)
    root = tree.getroot()
    app = root.find("application")
    app.set(f"{{{ANDROID_NS}}}icon", "@mipmap/the_word_launcher")
    app.set(f"{{{ANDROID_NS}}}roundIcon", "@mipmap/the_word_launcher")
    app.find("activity").set(f"{{{ANDROID_NS}}}theme", "@style/TheWordLaunch")

    resources = source / "res"
    for directory, filename in (
        ("drawable", "the_word_mark.xml"),
        ("mipmap-anydpi-v26", "the_word_launcher.xml"),
        ("values", "the_word_styles.xml"),
    ):
        target = resources / directory
        target.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(overlay / filename, target / filename)
    fallback_icons = resources / "mipmap-anydpi"
    fallback_icons.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(overlay / "the_word_mark.xml", fallback_icons / "the_word_launcher.xml")
    artwork = resources / "drawable-nodpi"
    artwork.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "assets/compass-emblem.webp", artwork / "the_word_compass_art.webp")
    styles = resources / "values/styles.xml"
    style_tree = ET.parse(styles)
    old_launch_style = style_tree.find("./style[@name='AppTheme.NoActionBarLaunch']")
    if old_launch_style is not None:
        style_tree.getroot().remove(old_launch_style)
        ET.indent(style_tree, space="    ")
        style_tree.write(styles, encoding="UTF-8", xml_declaration=True)
    for pattern in ("drawable*/splash.png", "drawable*/ic_launcher_*.xml", "mipmap-*/ic_launcher*.*"):
        for default in resources.glob(pattern):
            default.unlink()

    permissions = {element.get(ANDROID_NAME) for element in root.findall("uses-permission")}
    for permission in (
        "RECEIVE_BOOT_COMPLETED", "POST_NOTIFICATIONS", "RECORD_AUDIO", "CAMERA", "VIBRATE", "ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION",
    ):
        name = f"android.permission.{permission}"
        if name not in permissions:
            ET.SubElement(root, "uses-permission", {ANDROID_NAME: name})

    receiver = ET.SubElement(app, "receiver", {ANDROID_NAME:"com.asrm.reminders.WordReminders$Wake", f"{{{ANDROID_NS}}}exported":"false"})
    events = ET.SubElement(receiver, "intent-filter")
    for event in ("BOOT_COMPLETED", "MY_PACKAGE_REPLACED", "TIME_SET"):
        ET.SubElement(events, "action", {ANDROID_NAME:"android.intent.action."+event})
    queries = root.find("queries")
    if queries is None:
        queries = ET.SubElement(root, "queries")
    root.remove(queries)
    root.insert(list(root).index(app), queries)
    actions = {element.get(ANDROID_NAME) for element in queries.findall("intent/action")}
    for action in ("android.speech.RecognitionService", "android.intent.action.TTS_SERVICE"):
        if action not in actions:
            ET.SubElement(ET.SubElement(queries, "intent"), "action", {ANDROID_NAME: action})

    ET.indent(tree, space="    ")
    tree.write(manifest, encoding="UTF-8", xml_declaration=True)


if __name__ == "__main__":
    prepare_android(sys.argv[1] if len(sys.argv) > 1 else "com.example.ainavigator.test")
