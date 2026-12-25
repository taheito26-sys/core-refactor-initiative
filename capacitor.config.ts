import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.taheito26sys.corerefactorinitiative",
  appName: "Raseed",
  webDir: "dist",
  server: {
    // The app loads the live site, so every web release reaches the installed
    // APK automatically (same update path as the PWA). A new APK is only needed
    // for native changes; the in-app updater installs those in place.
    url: "https://qtrp2ptracker.vercel.app",
    errorPath: "offline.html",
    cleartext: false,
    androidScheme: "https",
    iosScheme: "https",
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: "#0f172a",
      androidScaleType: "CENTER_CROP",
      showSpinner: true,
      androidSpinnerStyle: "large",
      iosSpinnerStyle: "large",
      spinnerColor: "#3b82f6",
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
    StatusBar: {
      style: "LIGHT",
      backgroundColor: "#0f172a",
      overlaysWebView: false,
    },
    Keyboard: {
      resize: "body",
      style: "DARK",
    },
  },
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
    captureInput: true,
    // Android 15+ forces edge-to-edge for targetSdk 35+. Keep the WebView
    // inside the system bars on those devices so the app does not depend on
    // env(safe-area-inset-*) support in older Android WebViews. Android 14
    // and below already inset the WebView, so this is a no-op there.
    adjustMarginsForEdgeToEdge: "auto",
  },
};

export default config;
