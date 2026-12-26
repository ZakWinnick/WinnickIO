#!/bin/bash
# Screenshots of the demo content. Usage: shots.sh <iphone|ipad|duo|mac> <app> <folder>
set -u
K="$1"; APP="$2"; OUT="$3"; mkdir -p "$OUT"; ID=io.winnick.app
lim() { perl -e 'alarm shift; exec @ARGV' "$@"; } # macOS has no "timeout"
if [ "$K" = mac ]; then
  for s in new clips record post posts; do
    "$APP/Contents/MacOS/WinnickIO" -demo $s >/tmp/mac.log 2>&1 & p=$!; sleep 10
    lim 20 screencapture -x "$OUT/mac-$s.png" && echo "mac-$s"; kill $p 2>/dev/null; sleep 1
  done; exit 0
fi
case "$K" in iphone) names="iPhone 18 Pro|iPhone 17 Pro"; d="";; ipad) names="iPad Pro 13-inch (M5)|iPad Pro 13-inch (M4)"; d="";; duo) names="iPhone Duo"; d="--display=primary";; esac
IFS='|'; for n in $names; do t="$(xcrun simctl list devicetypes | grep -F "$n (com" | head -1 | sed -E 's/.*\((com\.apple[^)]+)\).*/\1/')"; [ -n "$t" ] && break; done; unset IFS
echo "device: $t"
u="$(lim 60 xcrun simctl create "wio $K" "$t")" || exit 1
lim 60 xcrun simctl boot "$u"; lim 420 xcrun simctl bootstatus "$u" -b | tail -1
lim 30 xcrun simctl status_bar "$u" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4
lim 180 xcrun simctl install "$u" "$APP" || exit 1
shoot() { # name prefix, then screens
  p="$1"; shift
  for s in "$@"; do
    lim 60 xcrun simctl launch --terminate-running-process "$u" $ID -demo $s >/dev/null || echo "launch $s failed"; sleep 10
    lim 40 xcrun simctl io "$u" screenshot $d "$OUT/$p-$s.png" >/dev/null 2>&1 && echo "$p-$s" || { echo "STUCK on $p-$s"; lim 20 sample "$(pgrep -n WinnickIO)" 2 -file "$OUT/$p-$s-sample.txt" >/dev/null 2>&1; }
  done
}
tour() { # Goes in and out of every page. The app has to finish.
  xcrun simctl terminate "$u" $ID 2>/dev/null; docs="$(lim 30 xcrun simctl get_app_container "$u" $ID data)/Documents"; rm -f "$docs/tour.txt"
  lim 60 xcrun simctl launch "$u" $ID -demo tour >/dev/null
  for i in $(seq 1 60); do sleep 3; [ -f "$docs/tour.txt" ] && { echo "TOUR $1: finished"; return; }; done
  echo "TOUR $1: DID NOT FINISH"; lim 40 xcrun simctl io "$u" screenshot $d "$OUT/$K-tour-$1.png" >/dev/null 2>&1
}
trap 'cp ~/Library/Logs/DiagnosticReports/WinnickIO*.ips "$OUT/" 2>/dev/null' EXIT
[ "$K" = ipad ] || tour plain
shoot "$K" posts blank new clips clip record preview post connect
# Again with the accessibility settings that change buttons most: Button Shapes and larger text.
[ "$K" = ipad ] && exit 0
lim 30 xcrun simctl spawn "$u" defaults write com.apple.Accessibility ButtonShapesEnabled -bool true
lim 60 xcrun simctl shutdown "$u"; lim 60 xcrun simctl boot "$u"; lim 300 xcrun simctl bootstatus "$u" -b | tail -1
tour shapes
shoot "$K-shapes" posts blank clips clip record preview
lim 30 xcrun simctl ui "$u" content_size accessibility-large
shoot "$K-large" posts blank clips
