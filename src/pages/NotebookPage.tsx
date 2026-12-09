import { useCallback, useEffect, useRef } from 'react';
import { useTheme } from '@/lib/theme-context';
import { useTrackerState } from '@/lib/useTrackerState';
import { deleteMerchantNote, saveMerchantNote, type SaveMerchantNoteInput } from '@/lib/merchant-notes';
import { MerchantNotebook } from '@/features/notes/components/MerchantNotebook';
import '@/styles/tracker.css';

export default function NotebookPage() {
  const { settings } = useTheme();
  const { state, applyState, cloudLoaded } = useTrackerState({
    lowStockThreshold: settings.lowStockThreshold,
    priceAlertThreshold: settings.priceAlertThreshold,
    range: settings.range,
    currency: settings.currency,
  });
  const stateRef = useRef(state);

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
    <MerchantNotebook
      notes={state.merchantNotes}
      onSave={saveNote}
      onDelete={removeNote}
      cloudLoaded={cloudLoaded}
    />
  );
}
