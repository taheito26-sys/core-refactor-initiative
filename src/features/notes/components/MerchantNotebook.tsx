import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileDown,
  FileText,
  ImagePlus,
  Loader2,
  Mic,
  NotebookPen,
  Pencil,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { ar as arLocale, enUS } from 'date-fns/locale';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { isStaleChunkError, recoverFromStaleChunk } from '@/lib/staleChunkRecovery';
import {
  dateKey,
  dayDate,
  getDayNote,
  getDayNotesForMonth,
  getMonthNote,
  getNotedDays,
  monthDate,
  monthKey,
  searchMerchantNotes,
  type SaveMerchantNoteInput,
} from '@/lib/merchant-notes';
import { appendTextToNoteBody, noteBodyIsEmpty, noteBodyToText } from '@/lib/note-rich-text';
import type { MerchantNote } from '@/lib/tracker-helpers';
import {
  downloadMonthlyNotesMarkdown,
  exportMonthlyNotesPdf,
  type MonthlyNotesExportData,
} from '../monthlyNotesExport';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { NoteEditor, type NoteEditorTarget } from './NoteEditor';
import { RichNoteEditor, type RichNoteEditorHandle } from './RichNoteEditor';
import { OverallNoteSheet } from './OverallNoteSheet';
import { JournalQuickCapture, type JournalQuickMode } from './JournalQuickCapture';
import '../notes.css';
import '../quickCapture.css';

interface MerchantNotebookProps {
  notes?: MerchantNote[];
  onSave: (input: SaveMerchantNoteInput) => void;
  onDelete: (id: string) => void;
  cloudLoaded?: boolean;
  /** Injectable for deterministic tests. */
  today?: Date;
}

export function MerchantNotebook({ notes, onSave, onDelete, cloudLoaded = true, today: todayProp }: MerchantNotebookProps) {
  const t = useT();
  const today = todayProp ?? new Date();
  const todayKey = dateKey(today);
  const currentMonth = monthKey(today);
  const locale = t.lang === 'ar' ? arLocale : enUS;
  const intlLocale = t.lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US';

  const [month, setMonth] = useState(currentMonth);
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<NoteEditorTarget | null>(null);
  const [returnToOverall, setReturnToOverall] = useState(false);
  const [monthDraft, setMonthDraft] = useState('');
  const [monthDirty, setMonthDirty] = useState(false);
  const [monthJustSaved, setMonthJustSaved] = useState(false);
  const [monthComposing, setMonthComposing] = useState(false);
  const [overallOpen, setOverallOpen] = useState(false);
  const [quickMode, setQuickMode] = useState<JournalQuickMode | null>(null);
  const [exporting, setExporting] = useState<'pdf' | 'markdown' | null>(null);
  const monthRichRef = useRef<RichNoteEditorHandle | null>(null);

  const monthNote = getMonthNote(notes, month);
  const dayNotes = getDayNotesForMonth(notes, month);
  const notedDays = getNotedDays(notes, month);
  const monthValue = monthDate(month);
  const searchQuery = search.trim();
  const searchResults = useMemo(() => searchMerchantNotes(notes, searchQuery), [notes, searchQuery]);
  const dailyCountLabel = dayNotes.length === 1 ? t('noteEntry') : t('noteEntries');
  const monthNoteCount = noteBodyIsEmpty(monthNote?.body) ? 0 : 1;
  const monthCountLabel = monthNoteCount === 1 ? t('noteMonthEntry') : t('noteMonthNotes');
  const matchCountLabel = searchResults.length === 1 ? t('noteMatch') : t('noteMatches');

  const formatMonth = (key: string) =>
    new Intl.DateTimeFormat(intlLocale, { month: 'long', year: 'numeric' }).format(monthDate(key));
  const formatFullDay = (key: string) =>
    new Intl.DateTimeFormat(intlLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dayDate(key));
  const monthLabel = formatMonth(month);
  const relativeEdited = (ts: number) => formatDistanceToNow(new Date(ts), { addSuffix: true, locale });

  const weekdayLabels = useMemo(
    () => Array.from({ length: 7 }, (_, index) =>
      new Intl.DateTimeFormat(intlLocale, { weekday: 'short' }).format(new Date(2024, 0, 7 + index))),
    [intlLocale],
  );

  const calendarCells = useMemo(() => {
    const year = monthValue.getFullYear();
    const monthIndex = monthValue.getMonth();
    const startWeekday = new Date(year, monthIndex, 1).getDay();
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const cells: Array<string | null> = Array.from({ length: startWeekday }, () => null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push(dateKey(new Date(year, monthIndex, day)));
    }
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [monthValue]);

  // The overall note is a live view, not a third stored note: it always
  // reflects the daily notes. Current month runs 1..today; past months show
  // the full month; future months have nothing to show yet.
  const overallDays = useMemo(() => {
    const year = monthValue.getFullYear();
    const monthIndex = monthValue.getMonth();
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const todayDay = Number(todayKey.slice(-2));
    const endDay = month === currentMonth
      ? todayDay
      : month < currentMonth
        ? daysInMonth
        : 0;

    return Array.from({ length: endDay }, (_, index) => {
      const day = dateKey(new Date(year, monthIndex, index + 1));
      return { day, note: getDayNote(notes, day) };
    });
  }, [monthValue, month, currentMonth, todayKey, notes]);

  const overallNotedCount = overallDays.filter(({ note }) => !noteBodyIsEmpty(note?.body)).length;

  useEffect(() => {
    setMonthDraft(monthNote?.body ?? '');
    setMonthDirty(false);
    setMonthJustSaved(false);
    setMonthComposing(false);
    setOverallOpen(false);
    // Only reset the draft when the visible month changes; autosave updates
    // monthNote while the user is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  // If the page opened before the cloud copy arrived, fill the empty month
  // editor once. Never overwrite a draft the merchant has already started.
  useEffect(() => {
    if (
      cloudLoaded
      && !monthDirty
      && !monthComposing
      && noteBodyIsEmpty(monthDraft)
      && monthNote?.body
      && (!monthRichRef.current || monthRichRef.current.isEmpty())
    ) {
      setMonthDraft(monthNote.body);
      monthRichRef.current?.setHTML(monthNote.body);
    }
  }, [cloudLoaded, monthDirty, monthComposing, monthDraft, monthNote?.body]);

  useEffect(() => {
    if (!monthDirty || monthComposing) return undefined;
    const timer = setTimeout(() => {
      const body = monthRichRef.current?.getHTML() ?? monthDraft;
      onSave({ kind: 'month', period: month, body });
      setMonthDraft(body);
      setMonthDirty(false);
      setMonthJustSaved(true);
    }, 900);
    return () => clearTimeout(timer);
  }, [month, monthDraft, monthDirty, monthComposing, onSave]);

  const readMonthBody = () => monthRichRef.current?.getHTML() ?? monthDraft;

  const flushMonth = () => {
    const body = readMonthBody();
    if (!monthDirty && body === (monthNote?.body ?? '')) return;
    onSave({ kind: 'month', period: month, body });
    setMonthDraft(body);
    setMonthDirty(false);
    setMonthJustSaved(true);
  };

  const changeMonth = (nextMonth: string) => {
    flushMonth();
    setSearch('');
    setMonth(nextMonth);
  };

  const shiftMonth = (delta: number) => {
    const next = monthDate(month);
    next.setMonth(next.getMonth() + delta);
    changeMonth(monthKey(next));
  };

  const openDay = (day: string, fromOverall = false) => {
    const note = getDayNote(notes, day);
    setReturnToOverall(fromOverall);
    setEditor({
      kind: 'day',
      period: day,
      noteId: note?.id,
      initialBody: note?.body ?? '',
      dateLabel: formatFullDay(day),
    });
  };

  const openDayFromOverall = (day: string) => {
    setOverallOpen(false);
    openDay(day, true);
  };

  // Captured voice/photo text belongs to today's note. Save it immediately so
  // closing the editor without touching the text can never drop it.
  const useQuickText = (text: string) => {
    const note = getDayNote(notes, todayKey);
    const body = appendTextToNoteBody(note?.body, text);
    onSave({ kind: 'day', period: todayKey, body });
    setReturnToOverall(false);
    setEditor({
      kind: 'day',
      period: todayKey,
      noteId: note?.id,
      initialBody: body,
      dateLabel: formatFullDay(todayKey),
    });
  };

  const openMonthFromSearch = (monthToOpen: string) => {
    flushMonth();
    setSearch('');
    setMonth(monthToOpen);
  };

  const copyMonth = async () => {
    flushMonth();
    const body = noteBodyToText(readMonthBody()) || noteBodyToText(monthNote?.body);
    const parts: string[] = [];
    if (body) {
      parts.push(`${t('noteMonthNote')} — ${monthLabel}\n${body}`);
    }
    for (const note of [...dayNotes].sort((a, b) => a.period.localeCompare(b.period))) {
      parts.push(`${formatFullDay(note.period)}\n${noteBodyToText(note.body)}`);
    }
    if (parts.length === 0) return;
    try {
      await navigator.clipboard.writeText(`${monthLabel}\n\n${parts.join('\n\n')}`);
      toast.success(t('noteCopied'));
    } catch {
      toast.error(t('noteCopyMonth'));
    }
  };

  const canExport = Boolean(!noteBodyIsEmpty(monthDraft) || dayNotes.length > 0);

  const exportMonth = async (format: 'pdf' | 'markdown') => {
    if (!canExport || exporting) return;
    const body = readMonthBody();
    const data: MonthlyNotesExportData = {
      month,
      monthBody: body,
      monthUpdatedAt: monthDirty || body !== (monthNote?.body ?? '') ? Date.now() : monthNote?.updatedAt,
      dayNotes,
      lang: t.lang === 'ar' ? 'ar' : 'en',
      exportedAt: Date.now(),
    };
    flushMonth();
    setExporting(format);
    try {
      if (format === 'markdown') downloadMonthlyNotesMarkdown(data);
      else await exportMonthlyNotesPdf(data);
      toast.success(t('noteExportDone'));
    } catch (err) {
      console.error('Monthly notes export failed', format, err);
      if (isStaleChunkError(err)) {
        toast.error(t('noteExportUpdating'));
        await recoverFromStaleChunk();
        return;
      }
      toast.error(t('exportFailed'));
    } finally {
      setExporting(null);
    }
  };

  const saveEditor = (body: string) => {
    if (!editor) return;
    onSave({ kind: editor.kind, period: editor.period, body });
  };

  return (
    <div className="notes-page tracker-root" dir={t.isRTL ? 'rtl' : 'ltr'}>
      <div className="notes-shell">
        <header className="notes-hero">
          <div className="notes-hero-copy">
            <span className="notes-eyebrow"><Sparkles /> {t('notebookEyebrow')}</span>
            <h1>{t('notebookTitle')}</h1>
            <p>{t('notebookSubtitle')}</p>
            <div className="notes-hero-stats">
              <span><strong>{dayNotes.length}</strong> {dailyCountLabel}</span>
              <span><strong>{monthNoteCount}</strong> {monthCountLabel}</span>
            </div>
          </div>
          <div className="notes-hero-actions">
            <button type="button" className="notes-primary-action" onClick={() => openDay(todayKey)}>
              <Plus />
              <span>{t('noteAddToday')}</span>
            </button>
            <div className="notes-hero-secondary">
              <button
                type="button"
                className="notes-secondary-action"
                onClick={() => setQuickMode('voice')}
                aria-label={t('journalVoiceNote')}
              >
                <Mic />
                <span>{t('journalVoiceNote')}</span>
              </button>
              <button
                type="button"
                className="notes-secondary-action"
                onClick={() => setQuickMode('photo')}
                aria-label={t('journalAddPhoto')}
              >
                <ImagePlus />
                <span>{t('journalAddPhoto')}</span>
              </button>
            </div>
          </div>
        </header>

        <div className="notes-toolbar">
          <div className="notes-month-switcher">
            <button type="button" className="notes-icon-button" onClick={() => shiftMonth(-1)} aria-label={t('notePrevMonth')}>
              {t.isRTL ? <ChevronRight /> : <ChevronLeft />}
            </button>
            <div className="notes-month-current">
              <span>{t('noteThisMonth')}</span>
              <strong>{monthLabel}</strong>
            </div>
            <button type="button" className="notes-icon-button" onClick={() => shiftMonth(1)} aria-label={t('noteNextMonth')}>
              {t.isRTL ? <ChevronLeft /> : <ChevronRight />}
            </button>
            <button type="button" className="notes-today-button" onClick={() => changeMonth(currentMonth)}>
              {t('noteToday')}
            </button>
          </div>

          <label className="notes-search">
            <Search />
            <input
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder={t('noteSearch')}
              aria-label={t('noteSearch')}
            />
            {search && (
              <button type="button" className="notes-search-clear" onClick={() => setSearch('')} aria-label={t('noteClearSearch')}>
                <X />
              </button>
            )}
          </label>
        </div>

        <div className="notes-grid">
          <aside className="notes-calendar-card">
            <div className="notes-card-head">
              <div>
                <span className="notes-kicker">{t('noteCalendarHint')}</span>
                <h2>{monthLabel}</h2>
              </div>
              <span className="notes-calendar-count">{dayNotes.length} {t('noteDays')}</span>
            </div>

            <div className="notes-calendar-weekdays">
              {weekdayLabels.map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}
            </div>
            <div className="notes-calendar-grid">
              {calendarCells.map((day, index) => {
                if (!day) return <span key={`blank-${index}`} className="notes-calendar-blank" />;
                const dayNumber = Number(day.slice(-2));
                return (
                  <button
                    key={day}
                    type="button"
                    className={cn(
                      'notes-calendar-day',
                      notedDays.has(day) && 'has-note',
                      day === todayKey && 'is-today',
                    )}
                    onClick={() => openDay(day)}
                    aria-label={formatFullDay(day)}
                  >
                    <span>{dayNumber}</span>
                    {notedDays.has(day) && <i className="notes-calendar-dot" />}
                  </button>
                );
              })}
            </div>

            <div className="notes-calendar-footer">
              <span className="notes-calendar-legend"><i /> {t('noteCalendarHint')}</span>
              <div className="notes-calendar-actions">
                <button
                  type="button"
                  className="notes-copy-button"
                  onClick={() => void copyMonth()}
                  disabled={!canExport}
                >
                  <Copy />
                  <span>{t('noteCopyMonth')}</span>
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="notes-export-button"
                      disabled={!canExport || exporting !== null}
                      aria-label={t('noteExportMonth')}
                      title={canExport ? t('noteExportMonth') : t('noteExportEmpty')}
                    >
                      {exporting ? <Loader2 className="animate-spin" /> : <Download />}
                      <span>{exporting ? t('exporting') : t('lgExport')}</span>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    dir={t.isRTL ? 'rtl' : 'ltr'}
                    className="notes-export-menu"
                  >
                    <DropdownMenuItem className="notes-export-item text-[11px] font-bold" onSelect={() => void exportMonth('pdf')}>
                      <FileDown />
                      <span>{t('exportPdf')}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem className="notes-export-item text-[11px] font-bold" onSelect={() => void exportMonth('markdown')}>
                      <FileText />
                      <span>{t('noteExportMarkdown')}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          </aside>

          <main className="notes-main">
            {searchQuery ? (
              <section className="notes-search-results" aria-live="polite">
                <div className="notes-section-head">
                  <div>
                    <span className="notes-kicker">{t('noteSearchResults')}</span>
                    <h2>{searchResults.length} {matchCountLabel}</h2>
                  </div>
                </div>
                {searchResults.length === 0 ? (
                  <div className="notes-empty notes-empty--small">
                    <Search />
                    <h3>{t('noteSearchEmpty')}</h3>
                  </div>
                ) : (
                  <div className="notes-result-list">
                    {searchResults.map(note => (
                      <button
                        key={note.id}
                        type="button"
                        className="notes-result-card"
                        onClick={() => {
                          if (note.kind === 'month') openMonthFromSearch(note.period);
                          else openDay(note.period);
                        }}
                      >
                        <span className="notes-result-kind">
                          {note.kind === 'month' ? `${t('noteMonthNote')} · ${formatMonth(note.period)}` : formatFullDay(note.period)}
                        </span>
                        <span className="notes-result-body">{noteBodyToText(note.body)}</span>
                        <span className="notes-result-meta">{t('noteEdited')} {relativeEdited(note.updatedAt)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <>
                <section className="notes-month-card">
                  <div className="notes-month-head">
                    <div className="notes-month-title">
                      <span className="notes-card-icon"><NotebookPen /></span>
                      <div>
                        <span className="notes-kicker">{t('noteMonthNote')}</span>
                        <h2>{monthLabel}</h2>
                      </div>
                    </div>
                    <span className={cn('notes-save-state', (monthDirty || monthComposing) && 'is-dirty')} aria-live="polite">
                      {monthComposing ? t('noteUnsaved') : monthDirty ? t('noteSaving') : (monthJustSaved || monthNote) ? <><Check /> {t('noteSaved')}</> : null}
                    </span>
                  </div>
                  <p className="notes-month-hint">{t('noteMonthNoteHint')}</p>
                  <RichNoteEditor
                    key={month}
                    ref={monthRichRef}
                    className="notes-month-rich"
                    initialHtml={monthNote?.body ?? ''}
                    onChange={html => {
                      setMonthDraft(html);
                      setMonthDirty(true);
                      setMonthJustSaved(false);
                    }}
                    onCompositionStart={() => setMonthComposing(true)}
                    onCompositionEnd={() => {
                      setMonthComposing(false);
                      setMonthDraft(monthRichRef.current?.getHTML() ?? '');
                      setMonthDirty(true);
                      setMonthJustSaved(false);
                    }}
                    placeholder={t('notePlaceholderMonth')}
                    label={t('richEditorLabel')}
                    minHeight={116}
                  />
                  <div className="notes-month-foot">
                    <span>{monthNote ? `${t('noteEdited')} ${relativeEdited(monthNote.updatedAt)}` : t('noteNoMonthNote')}</span>
                    <span>{dayNotes.length} {t('noteDays')}</span>
                  </div>
                </section>

                <section className="notes-month-card notes-overall-card">
                  <div className="notes-month-head">
                    <div className="notes-month-title">
                      <span className="notes-card-icon"><NotebookPen /></span>
                      <div>
                        <span className="notes-kicker">{t('noteOverallKicker')}</span>
                        <h2>{t('noteOverallTitle')}</h2>
                      </div>
                    </div>
                    <span className="notes-section-count">{overallNotedCount} / {overallDays.length} {t('noteDays')}</span>
                  </div>
                  <p className="notes-month-hint">
                    {month === currentMonth ? t('noteOverallSubtitleToday') : t('noteOverallSubtitleMonth')}
                  </p>
                  <button
                    type="button"
                    className="notes-overall-pen"
                    onClick={() => setOverallOpen(true)}
                    aria-label={t('noteOverallOpen')}
                  >
                    <span className="notes-overall-pen-icon"><Pencil /></span>
                    <span className="notes-overall-pen-copy">
                      <strong>{monthLabel}</strong>
                      <small>{t('noteOverallTitle')}</small>
                    </span>
                    <span className="notes-overall-pen-action">{t('noteOverallOpen')}</span>
                  </button>
                </section>
              </>
            )}
          </main>
        </div>
      </div>

      <OverallNoteSheet
        open={overallOpen}
        monthLabel={monthLabel}
        entries={overallDays.map(({ day, note }) => ({
          day,
          label: formatFullDay(day),
          body: note?.body ?? '',
          isToday: day === todayKey,
        }))}
        notedCount={overallNotedCount}
        totalDays={overallDays.length}
        onOpenDay={openDayFromOverall}
        onClose={() => setOverallOpen(false)}
      />

      <JournalQuickCapture
        open={quickMode !== null}
        mode={quickMode}
        onClose={() => setQuickMode(null)}
        onUseText={useQuickText}
      />

      <NoteEditor
        target={editor}
        onSave={saveEditor}
        onDelete={() => {
          if (editor?.noteId) onDelete(editor.noteId);
        }}
        onClose={() => {
          setEditor(null);
          if (returnToOverall) {
            setReturnToOverall(false);
            setOverallOpen(true);
          }
        }}
      />
    </div>
  );
}
