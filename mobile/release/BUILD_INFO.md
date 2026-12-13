# Trip Mode Mobile Release Artifacts

- **Package ID**: `com.tripmode.app`
- **Version**: `1.0.3` (`versionCode: 4`)
- **Signing Certificate SHA-256**: `06:9B:E6:4A:31:4C:85:1C:4D:7A:F5:15:03:33:56:DC:CD:BF:A2:E7:5F:21:AC:A8:76:0D:A0:28:F0:34:D2:53`

## Artifacts
- `tripmode-release.apk` — Signed Android APK (direct device install / sideload)
- `tripmode-release.aab` — Signed Android App Bundle (Google Play Store upload)

## Deep Linking (Open in App if Installed, Otherwise Website)
- Verified HTTPS App Links host (default): `tripmode-fsd.onrender.com` (override at build time via `APP_LINK_HOST`)
- Supported paths: `/join/<CODE>`, `/lobby/<TRIP_ID>`, `/trip/<TRIP_ID>`
- Custom URL scheme fallback: `tripmode://join/<CODE>`
- Digital Asset Links file: `public/.well-known/assetlinks.json` and Express route `GET /.well-known/assetlinks.json`

## Rebuilding Release APK & AAB
```powershell
cd tripmode
$env:VITE_API_URL = "https://your-backend-domain.com"
$env:VITE_PUBLIC_WEB_URL = "https://your-web-domain.com"
$env:APP_LINK_HOST = "your-web-domain.com"
npm run mobile:sync

cd mobile\android
$env:JAVA_HOME = "$env:USERPROFILE\.gradle\jdks\eclipse_adoptium-21-amd64-windows.2"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
.\gradlew.bat :app:testProdDebugUnitTest :app:assembleProdRelease :app:bundleProdRelease
```
