# Umbra

IPTV player in three apps sharing one version (`Directory.Build.props`): Windows (`src/`, WPF + LibVLC), Android / Fire TV (`android/`, a WebView with the web interface in `android/app/src/main/assets/www` + VLC) and Samsung TV (`tizen/`, the same web interface).

## Tests: always

After any change, run the checks of what it touches and report the result:

```powershell
.\test.ps1                 # Windows, web interface, Android build + lint
.\test.ps1 -Device         # also on the open Android emulator (needed for anything that changes the Android layout or the native side)
.\test.ps1 -Jellyfin       # also the whole Windows and Android apps against Jellyfin (needed for anything that touches Jellyfin, Emby or the player)
.\test.ps1 -Only web       # one part: windows, web, android, device, jellyfin
```

- A new text shown to the user needs its English: `src/Umbra.Core/L.cs` (Windows), `www/js/i18n.js` or `i18n-android.js` (Android), `tizen/js/i18n*.js`. The translation tests fail otherwise.
- The web interface runs on Chromium 63 (old Fire TV, Tizen 5): ES2017 only. `tests/web/syntax.test.mjs` checks it.
- Android min SDK is 22 (Fire OS 5): guard newer APIs with `Build.VERSION.SDK_INT`; lint fails otherwise.
- Behaviour that Windows and Android must share (server addresses, M3U, guide names, versions) goes in `tests/fixtures/shared-cases.json`, read by both test suites.
- Jellyfin uses `tests/jellyfin/fake-server.mjs` unless `JELLYFIN_URL`, `JELLYFIN_USER` and `JELLYFIN_PASSWORD` point to the user's own server. Never print, log or ask for that password; for a wrong sign-in use a user that does not exist (a wrong password could lock the real one).
- A bug fixed gets a test that fails without the fix (screen sizes: `tests/web/layout.test.mjs`).
