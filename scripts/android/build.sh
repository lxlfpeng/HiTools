#!/usr/bin/env bash
# Refresh the bundled one-shot reader. Normal HiTools builds do not require the Android SDK.
set -eu
cd "$(dirname "$0")/../.."
sdk=${ANDROID_HOME:-"$HOME/Library/Android/sdk"}
platform="$sdk/platforms/android-36/android.jar"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
javac --release 8 -g:none -classpath "$platform" -d "$stage" scripts/android/Apps.java
"$sdk/build-tools/36.0.0/d8" --release --min-api 24 --lib "$platform" --output "$stage" "$stage/dev/hitools/device/Apps.class"
cp "$stage/classes.dex" build/apps.dex
