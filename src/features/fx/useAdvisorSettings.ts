import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, sanitizeSettings, type AdvisorSettings } from '@/lib/fx/sellingRate';

export const SETTINGS_KEY = 'raseed_egp_advisor_v1';

function read(): AdvisorSettings {
  try {
    return sanitizeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null'));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** The advisor's inputs, kept on this device so they survive a reload. */
export function useAdvisorSettings() {
  const [settings, setSettings] = useState<AdvisorSettings>(read);
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Storage unavailable: the settings last for this session only.
    }
  }, [settings]);
  const update = useCallback((patch: Partial<AdvisorSettings>) => setSettings((s) => ({ ...s, ...patch })), []);
  return { settings, update };
}
