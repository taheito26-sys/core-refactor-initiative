import { useCallback, useEffect, useRef, useState } from 'react';
import { NotebookPen, ShieldCheck } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { SecretVault } from '@/features/notes/vault/SecretVault';
import { useTheme } from '@/lib/theme-context';
import { useTrackerState } from '@/lib/useTrackerState';
import { deleteMerchantNote, saveMerchantNote, type SaveMerchantNoteInput } from '@/lib/merchant-notes';
import { MerchantNotebook } from '@/features/notes/components/MerchantNotebook';
import '@/styles/tracker.css';
import '@/styles/customer-theme.css';
import '@/features/notes/vault/vault.css';

export default function NotebookPage() {
  const { settings } = useTheme();
  const { state, applyState, cloudLoaded } = useTrackerState({
    lowStockThreshold: settings.lowStockThreshold,
    priceAlertThreshold: settings.priceAlertThreshold,
    range: settings.range,
    currency: settings.currency,
  });
  const stateRef = useRef(state);
  const t = useT();
  const [tab, setTab] = useState<'notes' | 'vault'>('notes');

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const saveNote = useCallback((input: SaveMerchantNoteInput) => {
    const current = stateRef.current;
    const result = saveMerchantNote(current.merchantNotes, current.deletedMerchantNoteIds, input);
    if (
      result.notes === current.merchantNotes &&
      result.deletedMerchantNoteIds === current.deletedMerchantNoteIds
    ) return;

    const next = {
      ...current,
      merchantNotes: result.notes,
      deletedMerchantNoteIds: result.deletedMerchantNoteIds,
    };
    stateRef.current = next;
    applyState(next);
  }, [applyState]);

  const removeNote = useCallback((id: string) => {
    const current = stateRef.current;
    const result = deleteMerchantNote(current.merchantNotes, current.deletedMerchantNoteIds, id);
    const next = {
      ...current,
      merchantNotes: result.notes,
      deletedMerchantNoteIds: result.deletedMerchantNoteIds,
    };
    stateRef.current = next;
    applyState(next);
  }, [applyState]);

  return (
    <>
      <div className="vlt-tabs" role="tablist" dir={t.isRTL ? 'rtl' : 'ltr'}>
        <button type="button" role="tab" aria-selected={tab === 'notes'} onClick={() => setTab('notes')}><NotebookPen />{t('vaultTabNotes')}</button>
        <button type="button" role="tab" aria-selected={tab === 'vault'} onClick={() => setTab('vault')}><ShieldCheck />{t('vaultTabVault')}</button>
      </div>
      {/* The vault keeps its secrets out of the tracker state; leaving the tab locks it. */}
      {tab === 'vault' ? <SecretVault /> : (
        <MerchantNotebook
          notes={state.merchantNotes}
          onSave={saveNote}
          onDelete={removeNote}
          cloudLoaded={cloudLoaded}
        />
      )}
    </>
  );
}
