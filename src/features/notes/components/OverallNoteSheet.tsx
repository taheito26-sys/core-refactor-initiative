import * as DialogPrimitive from '@radix-ui/react-dialog';
import { NotebookPen, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';

export interface OverallNoteEntry {
  day: string;
  label: string;
  body: string;
  isToday: boolean;
}

interface OverallNoteSheetProps {
  open: boolean;
  monthLabel: string;
  entries: OverallNoteEntry[];
  notedCount: number;
  totalDays: number;
  onOpenDay: (day: string) => void;
  onClose: () => void;
}

export function OverallNoteSheet({
  open,
  monthLabel,
  entries,
  notedCount,
  totalDays,
  onOpenDay,
  onClose,
}: OverallNoteSheetProps) {
  const t = useT();
  const isMobile = useIsMobile();

  return (
    <DialogPrimitive.Root open={open} onOpenChange={value => { if (!value) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="note-editor-overlay" />
        <DialogPrimitive.Content
          className={cn(
            'note-editor-sheet notes-overall-sheet',
            isMobile ? 'note-editor-sheet--mobile notes-overall-sheet--mobile' : 'note-editor-sheet--desktop',
          )}
        >
          <DialogPrimitive.Title className="sr-only">{t('noteOverallTitle')}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            {t('noteOverallSubtitleMonth')}
          </DialogPrimitive.Description>

          <div className="note-editor-head">
            <div className="notes-overall-sheet-heading">
              <span className="notes-card-icon"><NotebookPen /></span>
              <div>
                <span className="note-editor-kicker">{t('noteOverallKicker')}</span>
                <h2>{monthLabel}</h2>
              </div>
            </div>
            <button type="button" className="note-editor-close" onClick={onClose} aria-label={t('noteClose')}>
              <X />
            </button>
          </div>

          {totalDays === 0 ? (
            <div className="notes-overall-sheet-empty">
              <NotebookPen />
              <p>{t('noteOverallFuture')}</p>
            </div>
          ) : entries.length === 0 ? (
            <div className="notes-overall-sheet-empty">
              <NotebookPen />
              <p>{t('noteOverallEmptyMonth')}</p>
            </div>
          ) : (
            <>
              <div className="notes-overall-sheet-count">
                {notedCount} / {totalDays} {t('noteDays')}
              </div>
              <p className="note-editor-hint">{t('noteOverallTapDay')}</p>
              <div className="notes-overall-sheet-body">
                <article className="notes-overall-sheet-paper">
                  {entries.map(entry => (
                    <section key={entry.day} className={cn('notes-overall-sheet-day', entry.isToday && 'is-today')}>
                      <button
                        type="button"
                        className="notes-overall-sheet-day-head"
                        onClick={() => onOpenDay(entry.day)}
                        aria-label={`${t('noteOpenDay')} — ${entry.label}`}
                      >
                        <span>{entry.label}</span>
                      </button>
                      <p className={cn('notes-overall-sheet-text', !entry.body && 'is-empty')} dir="auto">
                        {entry.body || t('noteOverallEmptyDay')}
                      </p>
                    </section>
                  ))}
                </article>
              </div>
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
