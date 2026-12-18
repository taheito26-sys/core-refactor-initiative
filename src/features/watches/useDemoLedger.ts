import { useEffect, useState } from 'react';
import { initialDemo, updateDemo, type DemoData } from './demo-ledger';

export function useDemoLedger(scope: string) {
  const key = 'watch-demo:v1:' + scope;
  const [initial] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw) as DemoData;
      const seed = initialDemo();
      localStorage.setItem(key, JSON.stringify(seed));
      return seed;
    } catch {
      return null;
    }
  });
  const [data, setData] = useState(initial);
  useEffect(() => {
    function refresh(e: StorageEvent) {
      if (e.key === key || e.key === null) {
        try {
          setData(JSON.parse(localStorage.getItem(key) ?? 'null'));
        } catch {
          setData(null);
        }
      }
    }
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [key]);
  function save(mutation?: (draft: DemoData) => string) {
    const current = JSON.parse(localStorage.getItem(key) ?? 'null') as DemoData | null;
    if (!data || current?.revision !== data.revision) {
      setData(current);
      throw Error('Demo changed in another tab. Please retry.');
    }
    const next = mutation ? updateDemo(data, mutation) : updateDemo(initialDemo(), () => '');
    localStorage.setItem(key, JSON.stringify(next.data));
    setData(next.data);
    return next.id;
  }
  return { data, save };
}
