import { useEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Check, Trash2, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMobileViewport } from '@/hooks/use-mobile-viewport';
import { mobileSheetMaxHeight } from '@/lib/safe-area';
import { cn } from '@/lib/utils';
import type { MerchantNoteKind } from '@/lib/tracker-helpers';

export interface NoteEditorTarget {
  kind: MerchantNoteKind;
  /** `YYYY-MM-DD` for a day note, `YYYY-MM` for a month note. */
  period: string;
  noteId?: string;
  initialBody: string;
  dateLabel: string;
}

interface NoteEditorProps {
  target: NoteEditorTarget | null;
  onSave: (body: string) => void;
  onDelete?: () => void;
  onClose: () => void;
}

export function NoteEditor({ target, onSave, onDelete, onClose }: NoteEditorProps) {
  const t = useT();
  const isMobile = useIsMobile();
  const viewport = useMobileViewport(isMobile);
  const [draft, setDraft] = useState('');
  const [dirty, setDirty] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [composing, setComposing] = useState(false);
  const lastSavedRef = useRef('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const onSaveRef = useRef(onSave);
  const targetKey = target ? `${target.kind}:${target.period}` : '';

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  // Reset only when a different note is opened. Autosave updates the parent's
  // note body, and must not overwrite what the user is currently typing.
  useEffect(() => {
    if (!target) return;
    setDraft(target.initialBody);
    lastSavedRef.current = target.initialBody;
    setDirty(false);
    setJustSaved(false);
    setComposing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  useEffect(() => {
    if (!target || !dirty || composing) return undefined;
    const timer = setTimeout(() => {
      const body = textareaRef.current?.value ?? draft;
      onSaveRef.current(body);
      lastSavedRef.current = body;
      setDraft(body);
      setDirty(false);
      setJustSaved(true);
    }, 700);
    return () => clearTimeout(timer);
  }, [draft, dirty, composing, target]);

  if (!target) return null;

  const save = () => {
    const body = textareaRef.current?.value ?? draft;
    onSaveRef.current(body);
    lastSavedRef.current = body;
    setDraft(body);
    setDirty(false);
    setJustSaved(true);
  };

  const close = () => {
    const body = textareaRef.current?.value ?? draft;
    if (body !== lastSavedRef.current) save();
    onClose();
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) close();
  };

  const remove = () => {
    if (!target.noteId || !onDelete) return;
    if (!window.confirm(t('noteDeleteConfirm'))) return;
    onDelete();
    onClose();
  };

  return (
    <DialogPrimitive.Root open onOpenChange={handleOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="note-editor-overlay" />
        <DialogPrimitive.Content
          className={cn('note-editor-sheet', isMobile ? 'note-editor-sheet--mobile' : 'note-editor-sheet--desktop')}
          style={isMobile ? {
            bottom: viewport.keyboardInset,
            maxHeight: mobileSheetMaxHeight(viewport.height),
          } : undefined}
        >
          <DialogPrimitive.Title className="sr-only">
            {target.kind === 'month' ? t('noteMonthNoteTitle') : t('noteDayNote')}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            {target.kind === 'month' ? t('noteEditorHintMonth') : t('noteEditorHintDay')}
          </DialogPrimitive.Description>

          <div className="note-editor-head">
            <div>
              <span className="note-editor-kicker">
                {target.kind === 'month' ? t('noteMonthNoteTitle') : t('noteDayNote')}
              </span>
              <h2>{target.dateLabel}</h2>
            </div>
            <button type="button" className="note-editor-close" onClick={close} aria-label={t('noteClose')}>
              <X />
            </button>
          </div>

          <p className="note-editor-hint">
            {target.kind === 'month' ? t('noteEditorHintMonth') : t('noteEditorHintDay')}
          </p>

          <textarea
            key={targetKey}
            ref={textareaRef}
            autoFocus
            className="note-editor-textarea"
            defaultValue={target.initialBody}
            onChange={event => {
              setDraft(event.target.value);
              setDirty(true);
              setJustSaved(false);
            }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={event => {
              setComposing(false);
              setDraft(event.currentTarget.value);
              setDirty(true);
              setJustSaved(false);
            }}
            onKeyDown={event => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault();
                save();
              }
            }}
            placeholder={target.kind === 'month' ? t('notePlaceholderMonth') : t('notePlaceholderDay')}
            dir="auto"
            spellCheck
          />

          <div className="note-editor-status" aria-live="polite">
            {dirty ? t('noteUnsaved') : justSaved ? <><Check /> {t('noteSaved')}</> : null}
          </div>

          <div className="note-editor-actions">
            {target.noteId && onDelete && (
              <button type="button" className="note-editor-delete" onClick={remove}>
                <Trash2 />
                <span>{t('noteDelete')}</span>
              </button>
            )}
            <span className="note-editor-shortcut">Ctrl / ⌘ + Enter</span>
            <button type="button" className="note-editor-save" onClick={save}>
              {t('noteSave')}
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
