#!/bin/bash
# Archive, sign and upload one platform. Used by the winnickio-app branch of RivianSpotter, which has the Apple key. Usage: testflight.sh <iOS|macOS> <ios|macos> <build number>
set -uo pipefail
P="$1"; TYPE="$2"; BUILD="$3"; T="$RUNNER_TEMP"; KEY="$T/keys/AuthKey_$ASC_KEY_ID.p8"
auth=(-allowProvisioningUpdates -authenticationKeyPath "$KEY" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
fail() { grep -E "error" "$1" | sort -u | tail -30; exit 1; }
archive() {
  xcodebuild archive -project WinnickIO.xcodeproj -scheme WinnickIO -configuration Release -destination "generic/platform=$P" \
    -archivePath "$T/$TYPE.xcarchive" "${auth[@]}" CURRENT_PROJECT_VERSION="$BUILD" > "$T/$TYPE-archive.log" 2>&1
}
# Apple sometimes refuses a valid key for a moment. Only that error gets a second try.
if ! archive; then
  grep -q "Authentication failed" "$T/$TYPE-archive.log" || fail "$T/$TYPE-archive.log"
  echo "Apple refused the key; trying once more in a minute."; sleep 60
  archive || fail "$T/$TYPE-archive.log"
fi
echo "Archived"
xcodebuild -exportArchive -archivePath "$T/$TYPE.xcarchive" -exportOptionsPlist "$T/export.plist" -exportPath "$T/$TYPE" "${auth[@]}" > "$T/$TYPE-export.log" 2>&1 || fail "$T/$TYPE-export.log"
f="$(ls "$T/$TYPE"/*.ipa "$T/$TYPE"/*.pkg 2>/dev/null | head -1)"
echo "Signed: $(basename "$f")"
# SETUP_ONLY registers the app with Apple and checks signing, without uploading.
if [ -n "${SETUP_ONLY:-}" ]; then echo "$P is registered and signs correctly." | tee -a "$GITHUB_STEP_SUMMARY"; exit 0; fi
API_PRIVATE_KEYS_DIR="$T/keys" xcrun altool --upload-app --type "$TYPE" --file "$f" --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID" > "$T/$TYPE-upload.log" 2>&1
grep -qiE "UPLOAD SUCCEEDED|No errors uploading" "$T/$TYPE-upload.log" || { tail -30 "$T/$TYPE-upload.log"; exit 1; }
echo "$P build $BUILD uploaded." | tee -a "$GITHUB_STEP_SUMMARY"
