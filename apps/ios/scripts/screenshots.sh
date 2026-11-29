#!/usr/bin/env bash
# App Store screenshots of the Vitals iPhone app: real Simulator captures of
# the labelled Sample PC, in English and Romanian, at the 6.9" size App Store
# Connect requires (iPhone 17 Pro Max, 1320x2868). Needs a Mac with a GPU:
# on vmui-mac (no Metal) iOS 26's glass tab bar renders only the selected
# item, so the images are made by .github/workflows/ios-screenshots.yml on an
# Apple-silicon runner. By hand:
#
#   bash scripts/build.sh screenshots   -> build/screenshots/<lang>/NN-name.png
#                                         build/screenshots-watch/<lang>/NN-name.png
# (build.sh generates the Xcode project first.)
# The iPhone set carries 01..05 of the Sample PC's screens and 06-widget.png,
# the widget itself on the Home Screen (see the widget pass below).
# The watch images sit in their own folder so scripts/ios-screenshots-upload.mjs,
# which reads build/screenshots/<lang>, keeps uploading only iPhone sizes.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$HERE"
if [ -z "${DEVELOPER_DIR:-}" ] && [ -d "$HOME/Applications/Xcode.app" ]; then
  export DEVELOPER_DIR="$HOME/Applications/Xcode.app/Contents/Developer"
fi
OUT="$HERE/build/screenshots"
DERIVED="$HERE/build/sim"
BUNDLE="app.vitals.ios"
log() { printf '== %s\n' "$*"; }

[ -d Vitals.xcodeproj ] || { echo "Vitals.xcodeproj missing: run scripts/build.sh build first" >&2; exit 1; }

log "build for the Simulator"
xcodebuild -project Vitals.xcodeproj -scheme Vitals -configuration Release \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$DERIVED" \
  CODE_SIGNING_ALLOWED=NO build -quiet
APP="$(find "$DERIVED/Build/Products" -maxdepth 2 -name 'VitalsMonitor.app' -path '*iphonesimulator*' | head -1)"
[ -n "$APP" ] || { echo "no simulator .app" >&2; exit 1; }

RUNTIME="$(xcrun simctl list runtimes -j | /usr/bin/python3 -c 'import json,sys; r=[x for x in json.load(sys.stdin)["runtimes"] if x["platform"]=="iOS" and x["isAvailable"]]; print(r[-1]["identifier"])')"
# The newest "Pro Max" the runtime offers: 6.9" is the size App Store Connect
# requires, and the iPhone 17 Pro Max is what the app was tested on.
DEVICE_TYPE="$(xcrun simctl list devicetypes -j | /usr/bin/python3 -c 'import json,sys; d=[x["identifier"] for x in json.load(sys.stdin)["devicetypes"] if x["name"].startswith("iPhone") and x["name"].endswith("Pro Max")]; print(d[-1])')"
log "device $DEVICE_TYPE on $RUNTIME"
UDID="$(xcrun simctl create vitals-shots "$DEVICE_TYPE" "$RUNTIME")"
trap 'xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true; xcrun simctl delete "$UDID" >/dev/null 2>&1 || true' EXIT
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b >/dev/null
# A clean, honest status bar: full signal, charged, 9:41.
xcrun simctl status_bar "$UDID" override --time 9:41 --batteryState charged --batteryLevel 100 \
  --cellularBars 4 --wifiBars 3 --dataNetwork wifi
xcrun simctl install "$UDID" "$APP"

shot() { # locale lang name args...
  local locale="$1" lang="$2" name="$3"; shift 3
  xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
  xcrun simctl launch "$UDID" "$BUNDLE" -AppleLanguages "($lang)" -AppleLocale "$locale" "$@" >/dev/null
  sleep 6 # the Sample PC ticks once a second; let the charts fill a little
  mkdir -p "$OUT/$lang"
  xcrun simctl io "$UDID" screenshot --type=png "$OUT/$lang/$name.png" >/dev/null
  log "$lang/$name.png"
}

for pair in "en_GB en-GB" "ro_RO ro"; do
  set -- $pair
  locale="$1"; lang="$2"
  shot "$locale" "$lang" 01-now -vitalsRoute sample -vitalsTab 0
  shot "$locale" "$lang" 02-sensors -vitalsRoute sample -vitalsTab 1
  shot "$locale" "$lang" 03-history -vitalsRoute sample -vitalsTab 2
  shot "$locale" "$lang" 04-processes -vitalsRoute processes
  shot "$locale" "$lang" 05-machines
done
ls -la "$OUT"/*

# --- The widget itself, on the Home Screen ---------------------------------
# Apple rejected iOS 1.3.0 under guideline 4.4 ("there are insufficient
# features or functionality in your widgets") and not one image in this set
# showed a widget at all. The honest picture is the widget on the Home Screen,
# so this pass captures it there, once per locale, as 06-widget.png in the
# same per-locale folders as 01..05.
#
# `xcrun simctl` has no command that adds a widget, so the Home Screen is
# driven through the Simulator's own UI. The widget gallery is reached the way
# a person reaches it — long-press the Home Screen, tap the "+", search for the
# app, add its widget — and the one gesture that is not a keystroke, the long
# press, is posted with synthetic CoreGraphics events from a JXA driver
# (osascript -l JavaScript). Everything is guarded: if the Simulator window is
# not there, or macOS has not granted Accessibility to the process that runs
# osascript (System Events then throws), the attempt is abandoned, a loud
# warning is printed, and 06-widget.png is simply not produced. Nothing is
# faked and no stub is written.
#
# There is deliberately no in-app fallback image: the app has no widgets
# screen to capture (its tabs are Machines, Settings and Health), and a
# stand-in that is not the widget would be the same overstatement the review
# objected to. If the image is missing, run this on a logged-in Mac with
# Accessibility granted for the terminal, or add the widget by hand and
# re-capture that one shot.
WIDGET_JS="$HERE/build/widget-drive.js"
cat > "$WIDGET_JS" <<'JXA'
// Synthetic Home Screen input for the App Store widget screenshot. Run as
// osascript -l JavaScript widget-drive.js <tap|longpress|drag|type> <args>.
// Coordinates are pixels in the DEVICE's own screen, the same space as a
// `simctl io screenshot` PNG, so they can be read straight off a capture; the
// driver maps them into the Simulator window on screen. Needs the macOS
// Accessibility permission for whatever runs osascript.
ObjC.import('CoreGraphics');

const DEVICE_W = Number($.NSProcessInfo.processInfo.environment.objectForKey('VITALS_DEVICE_W').js) || 1320;
const TITLE_BAR = 28; // the Simulator window's chrome above the device screen

function screenPoint(x, y) {
  const win = Application('System Events').processes.byName('Simulator').windows[0];
  const pos = win.position();
  const size = win.size();
  const scale = size[0] / DEVICE_W;
  return { x: pos[0] + x * scale, y: pos[1] + TITLE_BAR + y * scale };
}
function post(type, p) {
  $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent($(), type, p, $.kCGMouseButtonLeft));
}
function tap(x, y) {
  const p = screenPoint(x, y);
  post($.kCGEventMouseMoved, p);
  delay(0.15);
  post($.kCGEventLeftMouseDown, p);
  delay(0.08);
  post($.kCGEventLeftMouseUp, p);
}
function longpress(x, y) {
  const p = screenPoint(x, y);
  post($.kCGEventMouseMoved, p);
  delay(0.15);
  post($.kCGEventLeftMouseDown, p);
  delay(1.1);
  post($.kCGEventLeftMouseUp, p);
}
function drag(x1, y1, x2, y2) {
  const a = screenPoint(x1, y1);
  const b = screenPoint(x2, y2);
  post($.kCGEventMouseMoved, a);
  delay(0.1);
  post($.kCGEventLeftMouseDown, a);
  for (let i = 1; i <= 12; i++) {
    const p = { x: a.x + ((b.x - a.x) * i) / 12, y: a.y + ((b.y - a.y) * i) / 12 };
    post($.kCGEventLeftMouseDragged, p);
    delay(0.02);
  }
  post($.kCGEventLeftMouseUp, b);
}

function run(argv) {
  const cmd = argv[0];
  const n = argv.slice(1).map(Number);
  if (cmd === 'tap') return tap(n[0], n[1]);
  if (cmd === 'longpress') return longpress(n[0], n[1]);
  if (cmd === 'drag') return drag(n[0], n[1], n[2], n[3]);
  if (cmd === 'type') return Application('System Events').keystroke(argv.slice(1).join(' '));
  throw new Error('unknown widget-drive command: ' + cmd);
}
JXA

# A widget is on the Home Screen only once SpringBoard has written it into the
# layout it owns; reading that back is what tells a real capture from a blank
# Home Screen, so a failure skips the image instead of shipping an empty page.
widget_on_home_screen() { # udid
  local state="$HOME/Library/Developer/CoreSimulator/Devices/$1/data/Library/SpringBoard/IconState.plist"
  [ -f "$state" ] || return 1
  # Either the widget extension's bundle id or its kind can appear here; accept both.
  plutil -p "$state" 2>/dev/null | grep -Eq 'app\.vitals\.ios\.widget|VitalsWidget'
}

# Long-press -> jiggle mode -> "+" -> gallery -> search "Vitals" -> Add.
# Coordinates are pixels on the iPhone 17 Pro Max screen (1320x2868); an empty
# spot well below the app grid is the long-press target, and the fixed steps of
# the system UI follow from there.
add_widget_to_home_screen() {
  local js="$WIDGET_JS"
  osascript -l JavaScript "$js" longpress 660 2100 >/dev/null 2>&1 || return 1
  sleep 1
  osascript -l JavaScript "$js" tap 120 190 >/dev/null 2>&1 || return 1
  sleep 2
  osascript -l JavaScript "$js" tap 660 400 >/dev/null 2>&1 || return 1
  osascript -l JavaScript "$js" type Vitals >/dev/null 2>&1 || return 1
  sleep 2
  osascript -l JavaScript "$js" tap 660 700 >/dev/null 2>&1 || return 1
  sleep 2
  osascript -l JavaScript "$js" tap 660 2730 >/dev/null 2>&1 || return 1
  sleep 2
  osascript -e 'tell application "System Events" to keystroke "h" using {command down, shift down}' >/dev/null 2>&1 || true
  sleep 1
}

# The Home Screen and its widget take their language from the device, not from
# the -AppleLanguages launch argument the app shots use, so the device language
# is set here and applied with a reboot.
set_simulator_language() { # udid lang locale
  local udid="$1" lang="$2" locale="$3"
  xcrun simctl spawn "$udid" defaults write -g AppleLanguages -array "$lang" >/dev/null 2>&1 || return 1
  xcrun simctl spawn "$udid" defaults write -g AppleLocale -string "$locale" >/dev/null 2>&1 || return 1
  xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
  xcrun simctl boot "$udid" >/dev/null 2>&1 || return 1
  xcrun simctl bootstatus "$udid" -b >/dev/null 2>&1 || return 1
  xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 \
    --cellularBars 4 --wifiBars 3 --dataNetwork wifi >/dev/null 2>&1 || true
}

# The device screen's pixel width, so the JXA driver can map device pixels to
# the Simulator window; read from a real capture rather than assumed.
WREF="$HERE/build/widget-ref.png"
xcrun simctl io "$UDID" screenshot --type=png "$WREF" >/dev/null 2>&1 || true
export VITALS_DEVICE_W="$(/usr/bin/python3 -c 'import struct,sys; d=open(sys.argv[1],"rb").read(24); print(struct.unpack(">I", d[16:20])[0])' "$WREF" 2>/dev/null || echo 1320)"

for pair in "en_GB en-GB" "ro_RO ro"; do
  set -- $pair
  locale="$1"; lang="$2"
  log "widget pass: $lang"
  if ! set_simulator_language "$UDID" "$lang" "$locale"; then
    echo "WARNING: could not set the Simulator language to $lang; no widget image for $lang" >&2
    continue
  fi
  # Publish the Sample PC snapshot the widget reads, then leave the app so the
  # Home Screen is what gets captured.
  xcrun simctl launch "$UDID" "$BUNDLE" -vitalsRoute sample >/dev/null 2>&1 || true
  sleep 4
  xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
  osascript -e 'tell application "Simulator" to activate' >/dev/null 2>&1 || true
  sleep 1
  osascript -e 'tell application "System Events" to keystroke "h" using {command down, shift down}' >/dev/null 2>&1 || true
  sleep 1
  if add_widget_to_home_screen "$UDID" && widget_on_home_screen "$UDID"; then
    mkdir -p "$OUT/$lang"
    xcrun simctl io "$UDID" screenshot --type=png "$OUT/$lang/06-widget.png" >/dev/null
    log "$lang/06-widget.png"
  else
    echo "WARNING: the Vitals widget could not be added to the Home Screen in the Simulator; $lang gets no 06-widget.png (nothing is faked). See the widget pass comment in apps/ios/scripts/screenshots.sh." >&2
  fi
done

# Apple Watch: the watch app opens on the labelled Sample PC by itself with
# -vitalsRoute sample (no paired iPhone in a Simulator); one image of the list.
WOUT="$HERE/build/screenshots-watch"
WBUNDLE="app.vitals.ios.watchkitapp"
log "build the watch app for the Simulator"
xcodebuild -project Vitals.xcodeproj -scheme VitalsWatch -configuration Release \
  -destination 'generic/platform=watchOS Simulator' -derivedDataPath "$DERIVED" \
  CODE_SIGNING_ALLOWED=NO build -quiet
WAPP="$(find "$DERIVED/Build/Products" -maxdepth 2 -name 'VitalsMonitorWatch.app' -path '*watchsimulator*' | head -1)"
[ -n "$WAPP" ] || { echo "no watch simulator .app" >&2; exit 1; }
WRUNTIME="$(xcrun simctl list runtimes -j | /usr/bin/python3 -c 'import json,sys; r=[x for x in json.load(sys.stdin)["runtimes"] if x["platform"]=="watchOS" and x["isAvailable"]]; print(r[-1]["identifier"] if r else "")')"
# The newest Ultra, else the newest Series: either size is accepted by App Store Connect.
WTYPE="$(xcrun simctl list devicetypes -j | /usr/bin/python3 -c 'import json,sys; d=[x for x in json.load(sys.stdin)["devicetypes"] if x["name"].startswith("Apple Watch")]; u=[x["identifier"] for x in d if "Ultra" in x["name"]]; s=[x["identifier"] for x in d if "Series" in x["name"]]; print((u or s or [""])[-1])')"
if [ -z "$WRUNTIME" ] || [ -z "$WTYPE" ]; then
  # The iPhone images above are still good; say so loudly and stop here.
  echo "WARNING: no watchOS Simulator runtime or device type, no watch screenshots" >&2
  exit 0
fi
log "watch $WTYPE on $WRUNTIME"
WUDID="$(xcrun simctl create vitals-watch-shots "$WTYPE" "$WRUNTIME")"
trap 'for u in "$UDID" "$WUDID"; do xcrun simctl shutdown "$u" >/dev/null 2>&1 || true; xcrun simctl delete "$u" >/dev/null 2>&1 || true; done' EXIT
xcrun simctl boot "$WUDID"
xcrun simctl bootstatus "$WUDID" -b >/dev/null
xcrun simctl status_bar "$WUDID" override --time 9:41 >/dev/null 2>&1 || true
xcrun simctl install "$WUDID" "$WAPP"

wshot() { # locale lang name
  local locale="$1" lang="$2" name="$3"
  sleep 3
  mkdir -p "$WOUT/$lang"
  xcrun simctl io "$WUDID" screenshot --type=png "$WOUT/$lang/$name.png" >/dev/null
  log "watch $lang/$name.png"
}

for pair in "en_GB en-GB" "ro_RO ro"; do
  set -- $pair
  locale="$1"; lang="$2"
  xcrun simctl terminate "$WUDID" "$WBUNDLE" >/dev/null 2>&1 || true
  xcrun simctl launch "$WUDID" "$WBUNDLE" -AppleLanguages "($lang)" -AppleLocale "$locale" \
    -vitalsRoute sample >/dev/null
  wshot "$locale" "$lang" 01-pcs
done
ls -la "$WOUT"/*
