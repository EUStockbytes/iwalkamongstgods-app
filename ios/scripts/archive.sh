#!/bin/bash
# Existing IWAG signing identities and profiles only. Never uploads.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname)" == Darwin ]]
: "${IWAG_TEAM_ID:?Set the registered IWAG Apple team}"
: "${IWAG_PROFILE:?Set the installed IWAG App Store profile name}"
: "${IWAG_BUILD:?Supply the next unused build number}"
[[ "$IWAG_TEAM_ID" =~ ^[A-Z0-9]{10}$ && "$IWAG_BUILD" =~ ^[1-9][0-9]*$ ]]
npm ci --ignore-scripts --prefix ../iwag-production
npm ci --ignore-scripts
npm test
npm run sync
[[ ! -e ios/App/App/public/staging.json ]] || { echo "Refusing a staging archive"; exit 1; }
out="$PWD/build/release-$IWAG_BUILD"
mkdir -p build
mkdir "$out"
archive="$out/IWAG.xcarchive"
xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'generic/platform=iOS' \
  -configuration Release -archivePath "$archive" archive CURRENT_PROJECT_VERSION="$IWAG_BUILD" \
  CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM="$IWAG_TEAM_ID" CODE_SIGN_IDENTITY="Apple Distribution" \
  PROVISIONING_PROFILE_SPECIFIER="$IWAG_PROFILE"
app="$archive/Products/Applications/App.app"
codesign --verify --deep --strict "$app"
[[ "$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")" == com.iwalkamongstgods.app ]]
security cms -D -i "$app/embedded.mobileprovision" > "$out/profile.plist"
[[ "$(plutil -extract Entitlements.application-identifier raw "$out/profile.plist")" == "$IWAG_TEAM_ID.com.iwalkamongstgods.app" ]]
opts="$out/ExportOptions.plist"
plutil -create xml1 "$opts"
plutil -insert method -string app-store-connect "$opts"
plutil -insert signingStyle -string manual "$opts"
plutil -insert teamID -string "$IWAG_TEAM_ID" "$opts"
plutil -insert manageAppVersionAndBuildNumber -bool NO "$opts"
/usr/libexec/PlistBuddy -c 'Add :provisioningProfiles dict' "$opts"
/usr/libexec/PlistBuddy -c "Add :provisioningProfiles:com.iwalkamongstgods.app string $IWAG_PROFILE" "$opts"
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out/export" -exportOptionsPlist "$opts"
unzip -t "$out"/export/*.ipa >/dev/null
echo "Verified archive and exported IPA in $out"
