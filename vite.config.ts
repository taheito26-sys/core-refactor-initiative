import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const buildId = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA
    || process.env.CF_PAGES_COMMIT_SHA || process.env.COMMIT_SHA || new Date().toISOString();
  const disablePwaBuild = process.env.DISABLE_PWA_BUILD === "1";
  // importScripts files are not revisioned by Workbox. Bump this when the push
  // handlers change so an installed PWA actually fetches the new behavior.
  const pushSwVersion = "2";

  // Absolute origin used by `related_applications` so the browser can answer
  // `navigator.getInstalledRelatedApps()` — that call is what lets a plain
  // browser tab know the app is already installed. Override per environment
  // with PWA_ORIGIN when the deployment is served from another domain.
  const pwaOrigin = (
    process.env.PWA_ORIGIN ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "https://qtrp2ptracker.vercel.app")
  ).replace(/\/$/, "");

  const essentialJs = new Set<string>();
  // The Android app checks this manifest from the deployed site. Only publish
  // an APK block when the file matches the Gradle version, so a half-finished
  // local build can never advertise a version it does not host.
  // Raseed Lite (no SMS permissions, for friends) is published beside the
  // full APK as raseed-v<version>-lite.apk and updates only to Lite.
  const androidRelease = (variant: "debug" | "lite" = "debug") => {
    try {
      const gradle = readFileSync(path.resolve(__dirname, "android/app/build.gradle"), "utf8");
      const versionCode = Number(/versionCode\s+(\d+)/.exec(gradle)?.[1] || 0);
      const versionName = /versionName\s+"([^"]+)"/.exec(gradle)?.[1] || "";
      if (!versionCode || !versionName) return undefined;
      const fileName = `raseed-v${versionName}-${variant}.apk`;
      const apkPath = path.resolve(__dirname, "downloads", fileName);
      if (!existsSync(apkPath)) return undefined;
      const apk = readFileSync(apkPath);
      return {
        versionCode,
        versionName,
        apkUrl: `${pwaOrigin}/downloads/${fileName}`,
        size: apk.length,
        sha256: createHash("sha256").update(apk).digest("hex"),
      };
    } catch {
      return undefined;
    }
  };

  return {
    define: { __APP_BUILD_ID__: JSON.stringify(buildId) },
    server: {
      host: "::",
      port: 5000,
      hmr: {
        overlay: false,
      },
    },
    build: {
      // Prevent long/blocked gzip-size analysis in constrained CI environments.
      reportCompressedSize: false,
    },
    plugins: [
      { name: 'app-version', generateBundle(_options, bundle) {
        const visit = (fileName: string) => {
          const chunk = bundle[fileName];
          if (!chunk || chunk.type !== 'chunk' || essentialJs.has(fileName)) return;
          essentialJs.add(fileName);
          chunk.imports.forEach(visit);
        };
        for (const chunk of Object.values(bundle)) if (chunk.type === 'chunk' && chunk.isEntry) visit(chunk.fileName);
        this.emitFile({ type: 'asset', fileName: 'app-version.json', source: JSON.stringify({ buildId, android: androidRelease(), android_lite: androidRelease("lite") }) });
      } },
      react(),
      !disablePwaBuild &&
        VitePWA({
          registerType: "autoUpdate",
          injectRegister: false,
          includeAssets: [
            "favicon.ico?v=2",
            "favicon.png?v=2",
            "icon-192.png?v=2",
            "icon-512.png?v=2",
            "apple-touch-icon.png",
            "robots.txt",
          ],
          workbox: {
            // Push + notification-click handlers live in /public/push-sw.js so
            // they are available even when no app tab is open.
            importScripts: [`push-sw.js?v=${pushSwVersion}`],
            globIgnores: ["**/app-version.json", "**/auth/refresh.html"],
            // Install only startup JavaScript; page modules are cached as they are opened.
            manifestTransforms: [async entries => ({
              manifest: entries.filter(entry => entry.url !== 'index.html' && (!entry.url.endsWith('.js') || essentialJs.has(entry.url))),
              warnings: [],
            })],
            maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
            navigateFallback: undefined,
            navigateFallbackDenylist: [
              /^\/auth\//,
              /^\/~oauth/,
              /^\/login/,
              /^\/signup/,
              /^\/reset-password/,
              /^\/verify-email/,
            ],
            clientsClaim: true,
            skipWaiting: true,
            cleanupOutdatedCaches: true,
            runtimeCaching: [
              {
                // Fetch the current document on launch; use the last successful page offline.
                urlPattern: ({ request, url }) => request.mode === 'navigate' && url.origin === self.location.origin
                  && !/^\/(auth\/|~oauth|login|signup|reset-password|verify-email)/.test(url.pathname),
                handler: "NetworkFirst",
                options: {
                  cacheName: "tracker-navigation",
                  networkTimeoutSeconds: 3,
                  cacheableResponse: { statuses: [200] },
                  expiration: { maxEntries: 20, maxAgeSeconds: 30 * 24 * 60 * 60 },
                },
              },
              {
                urlPattern: /^https:\/\/.*\.supabase\.co\/.*/i,
                handler: "NetworkOnly",
              },
              {
                urlPattern: /\/assets\/.*\.js$/,
                handler: "CacheFirst",
                options: {
                  cacheName: "tracker-page-code",
                  expiration: { maxEntries: 150, maxAgeSeconds: 30 * 24 * 60 * 60 },
                },
              },
            ],
          },
          manifest: {
            // Identity pinned to the existing start_url so already-installed
            // copies keep the same app id instead of being seen as new apps.
            id: "/?icon_v=2",
            name: "Raseed",
            short_name: "Raseed",
            description:
              "Raseed — live market rates, deals & merchant management",
            theme_color: "#0f172a",
            background_color: "#0f172a",
            display: "standalone",
            // Chromium (Chrome and Edge alike) needs an unambiguous app display
            // intent to offer a real install instead of a bookmark/shortcut.
            display_override: ["standalone", "minimal-ui"],
            orientation: "portrait-primary",
            scope: "/",
            launch_handler: { client_mode: "navigate-existing" },
            categories: ["finance", "business", "productivity"],
            // Lets `getInstalledRelatedApps()` report this PWA as installed from
            // inside a normal browser tab. Both manifest URLs are listed because
            // the page has historically been served with a `?v=2` query on the
            // manifest link, and installs are keyed by the URL used at the time.
            related_applications: [
              { platform: "webapp", url: `${pwaOrigin}/manifest.webmanifest` },
              { platform: "webapp", url: `${pwaOrigin}/manifest.webmanifest?v=2` },
              { platform: "play", id: "com.taheito26sys.corerefactorinitiative" },
            ],
            prefer_related_applications: false,
            start_url: "/?icon_v=2",
            icons: [
              {
                src: "/icon-192.png?v=2",
                sizes: "192x192",
                type: "image/png",
                purpose: "any",
              },
              {
                src: "/icon-512.png?v=2",
                sizes: "512x512",
                type: "image/png",
                purpose: "any",
              },
              {
                src: "/icon-512.png?v=2",
                sizes: "512x512",
                type: "image/png",
                purpose: "maskable",
              },
            ],
          },
        }),
    ].filter(Boolean),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
      // Capacitor plugins that list @capacitor/core as a regular dependency
      // (rather than a peer) pull in their own copy. Two cores in one bundle
      // means two plugin registries, so keep every import on the app's copy.
      dedupe: ["react", "react-dom", "@capacitor/core"],
    },
  };
});
