import { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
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
import type { MerchantNote } from '@/lib/tracker-helpers';
import { NoteEditor, type NoteEditorTarget } from './NoteEditor';
import '../notes.css';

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
  const [monthDraft, setMonthDraft] = useState('');
  const [monthDirty, setMonthDirty] = useState(false);
  const [monthJustSaved, setMonthJustSaved] = useState(false);

  const monthNote = getMonthNote(notes, month);
  const dayNotes = getDayNotesForMonth(notes, month);
  const notedDays = getNotedDays(notes, month);
  const monthValue = monthDate(month);
  const searchQuery = search.trim();
  const searchResults = useMemo(() => searchMerchantNotes(notes, searchQuery), [notes, searchQuery]);
  const dailyCountLabel = dayNotes.length === 1 ? t('noteEntry') : t('noteEntries');
  const monthNoteCount = monthNote?.body ? 1 : 0;
  const monthCountLabel = monthNoteCount === 1 ? t('noteMonthEntry') : t('noteMonthNotes');
  const matchCountLabel = searchResults.length === 1 ? t('noteMatch') : t('noteMatches');

  const formatMonth = (key: string) =>
    new Intl.DateTimeFormat(intlLocale, { month: 'long', year: 'numeric' }).format(monthDate(key));
  const formatFullDay = (key: string) =>
    new Intl.DateTimeFormat(intlLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dayDate(key));
  const formatWeekday = (key: string) =>
    new Intl.DateTimeFormat(intlLocale, { weekday: 'short' }).format(dayDate(key));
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

  useEffect(() => {
    setMonthDraft(monthNote?.body ?? '');
    setMonthDirty(false);
    setMonthJustSaved(false);
    // Only reset the draft when the visible month changes; autosave updates
    // monthNote while the user is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  // If the page opened before the cloud copy arrived, fill the empty month
  // editor once. Never overwrite a draft the merchant has already started.
  useEffect(() => {
    if (cloudLoaded && !monthDirty && monthDraft === '' && monthNote?.body) {
      setMonthDraft(monthNote.body);
    }
  }, [cloudLoaded, monthDirty, monthDraft, monthNote?.body]);

  useEffect(() => {
    if (!monthDirty) return undefined;
    const timer = setTimeout(() => {
      onSave({ kind: 'month', period: month, body: monthDraft });
      setMonthDirty(false);
      setMonthJustSaved(true);
    }, 900);
    return () => clearTimeout(timer);
  }, [month, monthDraft, monthDirty, onSave]);

  const flushMonth = () => {
    if (!monthDirty) return;
    onSave({ kind: 'month', period: month, body: monthDraft });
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

  const openDay = (day: string) => {
    const note = getDayNote(notes, day);
    setEditor({
      kind: 'day',
      period: day,
      noteId: note?.id,
      initialBody: note?.body ?? '',
      dateLabel: formatFullDay(day),
    });
  };

  const openMonthFromSearch = (monthToOpen: string) => {
    flushMonth();
    setSearch('');
    setMonth(monthToOpen);
  };

  const copyMonth = async () => {
    flushMonth();
    const parts: string[] = [];
    if (monthNote?.body || (monthDirty && monthDraft.trim())) {
      parts.push(`${t('noteMonthNote')} — ${monthLabel}\n${monthDraft.trim() || monthNote?.body || ''}`);
    }
    for (const note of [...dayNotes].sort((a, b) => a.period.localeCompare(b.period))) {
      parts.push(`${formatFullDay(note.period)}\n${note.body}`);
    }
    if (parts.length === 0) return;
    try {
      await navigator.clipboard.writeText(`${monthLabel}\n\n${parts.join('\n\n')}`);
      toast.success(t('noteCopied'));
    } catch {
      toast.error(t('noteCopyMonth'));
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
          <button type="button" className="notes-primary-action" onClick={() => openDay(todayKey)}>
            <Plus />
            <span>{t('noteAddToday')}</span>
          </button>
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
              <button
                type="button"
                className="notes-copy-button"
                onClick={() => void copyMonth()}
                disabled={dayNotes.length === 0 && !monthNote?.body && !monthDraft.trim()}
              >
                <Copy />
                <span>{t('noteCopyMonth')}</span>
              </button>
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
                        <span className="notes-result-body">{note.body}</span>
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
                    <span className={cn('notes-save-state', monthDirty && 'is-dirty')} aria-live="polite">
                      {monthDirty ? t('noteSaving') : (monthJustSaved || monthNote) ? <><Check /> {t('noteSaved')}</> : null}
                    </span>
                  </div>
                  <p className="notes-month-hint">{t('noteMonthNoteHint')}</p>
                  <textarea
                    className="notes-month-textarea"
                    value={monthDraft}
                    onChange={event => {
                      setMonthDraft(event.target.value);
                      setMonthDirty(true);
                      setMonthJustSaved(false);
                    }}
                    placeholder={t('notePlaceholderMonth')}
                    rows={4}
                    dir="auto"
                    spellCheck
                  />
                  <div className="notes-month-foot">
                    <span>{monthNote ? `${t('noteEdited')} ${relativeEdited(monthNote.updatedAt)}` : t('noteNoMonthNote')}</span>
                    <span>{dayNotes.length} {t('noteDays')}</span>
                  </div>
                </section>

                <section className="notes-day-section">
                  <div className="notes-section-head">
                    <div>
                      <span className="notes-kicker">{t('noteQuickCapture')}</span>
                      <h2>{t('noteDailyNotes')}</h2>
                    </div>
                    <span className="notes-section-count">{dayNotes.length} {dailyCountLabel}</span>
                  </div>

                  {dayNotes.length === 0 ? (
                    <div className="notes-empty">
                      <div className="notes-empty-icon"><NotebookPen /></div>
                      <h3>{t('noteNoDailyNotes')}</h3>
                      <p>{t('noteNoDailyNotesHint')}</p>
                      <button type="button" className="notes-secondary-action" onClick={() => openDay(todayKey)}>
                        <Plus />
                        <span>{t('noteStartToday')}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="notes-day-list">
                      {dayNotes.map(note => (
                        <article key={note.id} className="notes-day-card">
                          <button type="button" className="notes-day-main" onClick={() => openDay(note.period)}>
                            <span className="notes-day-date">
                              <strong>{Number(note.period.slice(-2))}</strong>
                              <span>{formatWeekday(note.period)}</span>
                            </span>
                            <span className="notes-day-content">
                              <span className="notes-day-title-row">
                                <span className="notes-day-title">{formatFullDay(note.period)}</span>
                                <span className="notes-day-edited">{t('noteEdited')} {relativeEdited(note.updatedAt)}</span>
                              </span>
                              <span className="notes-day-body">{note.body}</span>
                            </span>
                          </button>
                          <button type="button" className="notes-day-edit" onClick={() => openDay(note.period)} aria-label={t('noteSave')}>
                            <Pencil />
                          </button>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </main>
        </div>
      </div>

      <NoteEditor
        target={editor}
        onSave={saveEditor}
        onDelete={() => {
          if (editor?.noteId) onDelete(editor.noteId);
        }}
        onClose={() => setEditor(null)}
      />
    </div>
  );
}
