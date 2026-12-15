# Android signing migration: v2.5 to v2.7

## Status

Raseed v2.6 uses a new signing certificate because the private key that signed the installed v2.5 APK could not be recovered.

The current updater release is v2.7 / version code 18. It uses the same shared v2.6 certificate and is the release to install after completing the migration.

- Package ID remains: `com.taheito26sys.corerefactorinitiative`
- v2.5 / version code: `16`
- v2.6 / version code: `17`
- v2.7 / version code: `18`
- Old v2.5 certificate: `4C:35:D8:E5:3D:10:F2:BF:0C:B8:B3:61:46:2A:EF:DA:8A:EA:DA:44:66:2D:25:B4:AC:94:88:C9:64:2E:51:14`
- Non-shared v2.6 test APK certificate: `2D:10:65…` (do not use for future builds)
- New shared v2.6 certificate: `7F:BE:46:28:E0:19:F5:11:73:B0:C6:A6:8E:FD:38:20:40:2B:9C:F6:8D:C3:C4:4A:FD:50:76:57:BD:13:60:3B`

## Non-negotiable Android behavior

Android does not allow an APK with the new certificate to update an installed v2.5 APK with the old certificate. The package name and higher version code are not enough. The Android installer rejects the update because the signing certificates differ.

The normal updater now advertises v2.7/code18. An old v2.5 installation, or a v2.6 test installation signed with the non-shared `2D:10:65…` key, may download the APK, but Android will reject the installation. This is expected for this migration and must be explained to users before they tap Install.

## Migration procedure for a user with v2.5 or a non-shared v2.6 test build

1. Confirm that the user can sign back into Raseed and that server-backed data is synchronized.
2. Export any device-only data that is not already synchronized. Do not assume Android app-local storage will survive removal.
3. Download the v2.7 APK from the Raseed updater or the published artifact.
4. Uninstall the old Raseed v2.5 application.
5. Install v2.7 from the downloaded APK and allow the Android installer confirmation.
6. Open Raseed, sign in again, and verify customers, orders, stock, cash, notes, and customer-portal sharing.
7. Verify the customer balance-card and payment-receipt Share actions open a native Android share sheet with a PNG attachment. Do not send a message during verification.

Uninstalling can remove data stored only in the old app's private storage. This is why the synchronization and export checks come first.

## For Claude, Codex, Manus, and local developers

Read this file and [`docs/apk-signing.md`](apk-signing.md) before building or publishing an APK. The single shared key is tracked at:

```text
android/app/raseed-debug.keystore
```

The Gradle alias and passwords are intentionally the standard debug values used by the repository build configuration:

```text
alias: androiddebugkey
store password: android
key password: android
```

Run the signing guard before every release:

```powershell
npm run guard:signing -- downloads/raseed-v2.7-debug.apk downloads/raseed-v2.7-lite.apk
```

Never create a replacement key during a routine build. Never use a machine-local `~/.android/debug.keystore`. A certificate mismatch is a release blocker.

## Future signing rotations

The new shared key must be retained for all future updates to this package. If it is ever lost, do not publish another APK under this package until a deliberate migration plan is approved. A new key cannot be made compatible with an already-installed APK signed by the old key.

For a future rotation, use a new package ID and a separately identified application, or use an Android distribution channel that supports a documented signing-key upgrade path. Preserve a server-backed data export/import route for the new application.

## Release artifact names

The updater manifest is generated during the Vite build. It only advertises files whose names exactly match the Gradle version:

```text
downloads/raseed-v2.7-debug.apk
downloads/raseed-v2.7-lite.apk
```

Do not manually edit `dist/app-version.json`. Verify the live manifest after deployment and confirm that it contains version code `18`, version `2.7`, and the expected APK SHA-256 values.
