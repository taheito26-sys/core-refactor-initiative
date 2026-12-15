# APK signing: one key for every agent

Android only installs an update when it is signed with the same key as the installed app.
Each machine auto-creates its own `~/.android/debug.keystore`, so an APK built by Manus, Codex
or Claude in another sandbox had a different key. v2.4 and v2.5 were signed that way and cannot
update over v2.3.

The key is now a repository file, `android/app/raseed-debug.keystore` (alias `androiddebugkey`,
passwords `android`), and `android/app/build.gradle` signs every build with it. The build stops if the
file is missing, so nothing can fall back to a machine's own key. Pinned SHA256:

    49:77:20:4F:05:6A:EB:2F:A1:FB:FA:46:86:4C:50:60:62:33:1C:AE:C3:22:3E:E6:53:F4:99:DF:44:DA:CE:26

## One-time setup (owner's PC)

The original key signed v1.1 to v2.3. Copy it into the repo and commit it:

    copy %USERPROFILE%\.android\debug.keystore android\app\raseed-debug.keystore
    npm run guard:signing
    git add android/app/raseed-debug.keystore && git commit -m "Pin the shared APK signing key" && git push origin main

If `guard:signing` prints a different fingerprint, that PC's debug key is not the original one; look for the
original in an older Android Studio profile or backup.

## Every release, any agent

1. `git pull`, then bump `versionCode` and `versionName` in `android/app/build.gradle`.
2. Build with `gradlew assembleDebug assembleLite`.
3. `npm run guard:signing -- downloads/raseed-vX.Y-debug.apk downloads/raseed-vX.Y-lite.apk` before publishing.
