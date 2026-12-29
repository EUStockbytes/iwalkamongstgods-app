#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname)" == Darwin ]]
xcodebuild -version
npm ci --ignore-scripts --prefix ../iwag-production
npm ci --ignore-scripts
npm test
npm run sync
cd ios/App
plutil -lint App/Info.plist App/App.entitlements App/PrivacyInfo.xcprivacy
args=(-project App.xcodeproj -scheme App -derivedDataPath "$PWD/build" CODE_SIGNING_ALLOWED=NO)
xcodebuild "${args[@]}" -destination 'generic/platform=iOS' -configuration Release build
xcodebuild "${args[@]}" -destination 'generic/platform=iOS Simulator' -configuration Debug build
device=$(xcrun simctl list devices available -j | node -e "let d=Object.values(JSON.parse(require('fs').readFileSync(0)).devices).flat().filter(x=>x.name.startsWith('iPhone')); console.log((d.find(x=>x.name==='iPhone 17 Pro Max')||d[0]).udid)")
xcrun simctl bootstatus "$device" -b
xcrun simctl install "$device" build/Build/Products/Debug-iphonesimulator/App.app
xcrun simctl launch "$device" com.iwalkamongstgods.app
sleep 10
xcrun simctl io "$device" screenshot build/Home.png
xcrun simctl spawn "$device" launchctl list | grep 'com.iwalkamongstgods.app' | grep -E '^[0-9]+'
