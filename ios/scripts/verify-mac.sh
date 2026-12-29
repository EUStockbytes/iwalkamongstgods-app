#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname)" == Darwin ]]
xcodebuild -version
if [[ "${1:-all}" != simulator ]]; then
npm ci --ignore-scripts --prefix ../iwag-production
npm ci --ignore-scripts
npm test
npm run sync
cd ios/App
plutil -lint App/Info.plist App/App.entitlements App/PrivacyInfo.xcprivacy
args=(-project App.xcodeproj -scheme App -derivedDataPath "$PWD/build" CODE_SIGNING_ALLOWED=NO)
xcodebuild "${args[@]}" -destination 'generic/platform=iOS' -configuration Release build
if [[ "${1:-all}" == device ]]; then exit 0; fi
else
  cd ios/App
  args=(-project App.xcodeproj -scheme App -derivedDataPath "$PWD/build" CODE_SIGNING_ALLOWED=NO)
fi
xcodebuild -project App.xcodeproj -scheme App -derivedDataPath "$PWD/build" -destination 'generic/platform=iOS Simulator' -configuration Debug CODE_SIGN_IDENTITY=- CODE_SIGN_ENTITLEMENTS="" build
runtime=$(xcrun simctl list runtimes available -j | node -e "let runtimes=JSON.parse(require('fs').readFileSync(0)).runtimes.filter(x=>x.identifier.includes('.iOS-'));console.log(runtimes.at(-1).identifier)")
model=$(xcrun simctl list devicetypes -j | node -e "let devices=JSON.parse(require('fs').readFileSync(0)).devicetypes.filter(x=>/iPhone.*Pro Max/.test(x.name)); console.log((devices.find(x=>x.name==='iPhone 17 Pro Max')||devices.at(-1)).identifier)")
device=$(xcrun simctl create "IWAG-guest-$$" "$model" "$runtime")
trap 'xcrun simctl delete "$device"' EXIT
xcrun simctl bootstatus "$device" -b
app=com.iwalkamongstgods.app
simapp=build/Build/Products/Debug-iphonesimulator/App.app
codesign --verify "$simapp"
xcrun simctl install "$device" "$simapp"
marker="$(xcrun simctl get_app_container "$device" "$app" data)/Library/Caches/iwag-ready"
mkdir -p build/guest
SIMCTL_CHILD_IWAG_CAPTURE=hero xcrun simctl launch "$device" "$app"
last=waiting
for attempt in {1..120}; do
  state=$(cat "$marker" 2>/dev/null || echo waiting)
  if [[ "$state" != "$last" ]]; then echo "Guest check $state"; last="$state"; fi
  case "$state" in
    complete) break ;;
    timeout|*-failed|not-guest*|storage-*|auth-error-*) exit 1 ;;
  esac
  sleep 3
done
[[ "$state" == complete ]] || { echo "Guest check timed out at $state"; exit 1; }
for page in hero oracle meditation music affirmations nature journal; do
  cp "$(dirname "$marker")/$page.png" "build/guest/$page.png"
  sips -g pixelWidth -g pixelHeight "build/guest/$page.png"
done
