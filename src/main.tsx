import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { applyZoom, getStoredZoom } from "./lib/app-zoom";
import { startAppUpdates } from './lib/app-updates';
import { primeP2PAlarmAudio } from './features/exchanges/p2p-alarm-sound';
import { isNativeApp } from './platform/runtime';

applyZoom(getStoredZoom());
// Installed before the login screen so the sign-in click unlocks later alerts.
primeP2PAlarmAudio();

// Native builds ship their assets inside the app bundle, so the web service
// worker has nothing to cache and a worker left over from an earlier build can
// keep serving an old index.html whose hashed assets no longer exist — which
// shows up as a blank white screen that never recovers. Clear it on launch.
if (isNativeApp() && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
    .catch(() => undefined);
  if (typeof caches !== 'undefined') {
    void caches
      .keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .catch(() => undefined);
  }
}

if (import.meta.env.PROD && !isNativeApp()) startAppUpdates(__APP_BUILD_ID__);

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <React.StrictMode><App /></React.StrictMode>
  );
}
