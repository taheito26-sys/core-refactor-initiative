# APK signing: one shared key for every agent

Android only installs an update when it is signed with the same certificate as the installed app. Claude, Codex, Manus, and local developers must all use the repository key below; never fall back to a machine-generated `~/.android/debug.keystore`.

## Shared signing key

The tracked key is:

```text
android/app/raseed-debug.keystore
```

Gradle uses:

```text
alias: androiddebugkey
store password: android
key password: android
certificate SHA-256: 7F:BE:46:28:E0:19:F5:11:73:B0:C6:A6:8E:FD:38:20:40:2B:9C:F6:8D:C3:C4:4A:FD:50:76:57:BD:13:60:3B
```

The signing guard is `scripts/guard-apk-signing.mjs`. Run it before publishing:

```powershell
npm run guard:signing -- downloads/raseed-v2.7-debug.apk downloads/raseed-v2.7-lite.apk
```

A mismatch is a release blocker. Do not generate another key or publish an APK with a different certificate under this package name.

## Every release

1. Pull the latest `main` branch.
2. Bump `versionCode` and `versionName` in `android/app/build.gradle`.
3. Build both variants with the shared key:

   ```powershell
   cd android
   .\gradlew.bat assembleDebug assembleLite
   ```

4. Copy the outputs to the exact updater names:

   ```text
   downloads/raseed-v<versionName>-debug.apk
   downloads/raseed-v<versionName>-lite.apk
   ```

5. Run `npm run guard:signing -- <both APK paths>`.
6. Run `npm run build`. Vite generates `dist/app-version.json` from the Gradle version and those exact APK files.
7. APKs are hosted by GitHub, not Vercel: `vercel-build` does not copy them and `app-version.json` links to `https://raw.githubusercontent.com/taheito26-sys/core-refactor-initiative/main/downloads/<file>`. Update the two links in `public/install.html` to the new version. Commit and push the APKs and version bump to `main`. Do not edit `dist/app-version.json` manually.
8. Verify the production manifest before asking a user to update.

## Current migration release

The v2.6/code17 APKs introduced the shared certificate because the private key that signed the installed v2.5 APK could not be recovered. The current release is v2.7/code18, signed with that same shared certificate and keeping the existing package ID:

```text
com.taheito26sys.corerefactorinitiative
```

Existing v2.5 installations signed with the old `4C:35...` certificate cannot install v2.6 or v2.7 in place. Read [`docs/android-signing-migration.md`](android-signing-migration.md) before distributing this release.
