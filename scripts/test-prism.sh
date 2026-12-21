#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
if command -v javac >/dev/null; then compiler=(javac); else compiler=(java -m jdk.compiler/com.sun.tools.javac.Main); fi
"${compiler[@]}" -source 21 -target 21 -encoding UTF-8 -d "$build" android-overlay/prism/UnitSafeCalculator.java tests/prism/*.java
java -cp "$build" com.asrm.prism.math.PrismMath006ReleaseGateTest
java -cp "$build" com.asrm.prism.math.IndependentGate
