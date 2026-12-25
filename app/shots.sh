#!/bin/bash
# Screenshots of the demo content on throwaway simulators and this Mac. Usage: shots.sh <iOS .app> <Mac .app> <folder>
set -u
IOS="$1"; MAC="$2"; OUT="$3"; mkdir -p "$OUT"; ID=io.winnick.app
type_of() { for n in "$@"; do i="$(xcrun simctl list devicetypes | grep -F "$n (" | head -1 | sed -E 's/.*\((com\.apple[^)]+)\).*/\1/')"; [ -n "$i" ] && { echo "$i"; return; }; done; }
shoot() { # label display names…
  label="$1"; display="$2"; shift 2; t="$(type_of "$@")"; [ -n "$t" ] || { echo "no simulator for $label"; return; }
  u="$(xcrun simctl create "wio $label" "$t")" || return
  xcrun simctl boot "$u"; xcrun simctl bootstatus "$u" -b >/dev/null
  xcrun simctl status_bar "$u" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4 || true
  xcrun simctl install "$u" "$IOS" || return
  for s in posts new preview post connect; do
    xcrun simctl launch --terminate-running-process "$u" $ID -demo $s >/dev/null; sleep 9
    xcrun simctl io "$u" screenshot $display "$OUT/$label-$s.png" >/dev/null 2>&1 && echo "$label-$s"
  done
  xcrun simctl shutdown "$u"
}
shoot iphone "" "iPhone 18 Pro" "iPhone 17 Pro"
shoot ipad "" "iPad Pro 13-inch (M5)" "iPad Pro 13-inch (M4)" "iPad Air 11-inch (M4)"
shoot duo "--display=primary" "iPhone Duo"
for s in new post; do
  "$MAC/Contents/MacOS/WinnickIO" -demo $s >/tmp/mac.log 2>&1 & p=$!; sleep 9
  screencapture -x "$OUT/mac-$s.png" && echo "mac-$s"; kill $p
done
