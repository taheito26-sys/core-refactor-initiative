import { dashboardDefaultPinned } from './kpi-catalog';
import { useState } from 'react';
import { useAuth } from '@/features/auth/auth-context';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

export type KpiLayout = { overview: string[]; pinned: string[] };
export type OverviewOption = { key: string; label: string };

export const recommended: KpiLayout = {
  overview: ['total', 'net', 'unpaid', 'usdt', 'cash', 'orders', 'margin', 'pending', 'trend', 'clients', 'period', 'months'],
  pinned: dashboardDefaultPinned(),
};

function ids(value: unknown) {
  return Array.isArray(value) && value.every(x => typeof x === 'string') ? [...new Set<string>(value)] : null;
}

function read(key: string) {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); }
  catch { return null; }
}

function layout(value: unknown): KpiLayout | null {
  if (!value || typeof value !== 'object') return null;
  const overview = ids('overview' in value && value.overview);
  const pinned = ids('pinned' in value && value.pinned);
  return overview && pinned ? { overview, pinned } : null;
}

export function useKpiLayout(ar: boolean) {
  const { user } = useAuth();
  const id = user?.id;
  const key = 'merchant-dashboard-v1:' + id;
  const [saved, setSaved] = useState<{ key: string; value: KpiLayout }>();
  const [saving, setSaving] = useState(false);
  const legacy = id && ids(read('dashboard-pinned-kpis:' + id));
  const account = user?.user_metadata?.merchant_dashboard_v1;
  const device = id ? read(key) : null;
  const preferred = device?.updatedAt > (account?.updatedAt ?? 0) ? device : account;
  const current = saved?.key === key ? saved.value :
    layout(preferred) ?? layout(account) ?? layout(device) ??
    (legacy ? { ...recommended, pinned: legacy } : recommended);

  async function save(value: KpiLayout) {
    setSaved({ key, value });
    if (!id) return;
    const snapshot = { ...value, updatedAt: Date.now() };
    let local = false;
    try { localStorage.setItem(key, JSON.stringify(snapshot)); local = true; } catch { /* Try account storage. */ }
    setSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ data: { merchant_dashboard_v1: snapshot } });
      if (error) throw error;
    } catch {
      toast.warning(local
        ? (ar ? 'تعذرت المزامنة. حُفظت المؤشرات على هذا الجهاز.' : 'Sync failed. KPIs saved on this device.')
        : (ar ? 'تعذر حفظ المؤشرات بعد هذه الجلسة.' : 'KPIs saved for this session only.'));
    } finally { setSaving(false); }
  }
  return { current, save, saving, visible: (key: string) => current.overview.includes(key) };
}
