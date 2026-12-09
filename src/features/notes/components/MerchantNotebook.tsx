import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Bell,
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileDown,
  FileText,
  Flame,
  ImagePlus,
  ListChecks,
  Loader2,
  Mic,
  MoreHorizontal,
  NotebookPen,
  Pencil,
  Plus,
  ScanText,
  Search,
  Target,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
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
import { JournalQuickCapture, type JournalQuickMode } from './JournalQuickCapture';
import '../notes.css';
import '../journal.css';

interface MerchantNotebookProps {
  notes?: MerchantNote[];
  onSave: (input: SaveMerchantNoteInput) => void;
  onDelete: (id: string) => void;
  cloudLoaded?: boolean;
  /** Injectable for deterministic tests. */
  today?: Date;
}

type JournalSortMode = 'date-asc' | 'date-desc' | 'notes-first';

function JournalStat({
  icon: Icon,
  value,
  label,
  tone,
}: {
  icon: LucideIcon;
  value: string | number;
  label: string;
  tone: 'blue' | 'violet' | 'green' | 'orange';
}) {
  return (
    <div className={cn('journal-stat', `journal-stat--${tone}`)}>
      <span className="journal-stat-icon"><Icon /></span>
      <div className="journal-stat-copy">
        <strong>{value}</strong>
        <span>{label}</span>
      </div>
    </div>
  );
}

function JournalDayRow({
  day,
  label,
  weekday,
  note,
  isToday,
  onOpen,
  onCopy,
  onDelete,
}: {
  day: string;
  label: string;
  weekday: string;
  note?: MerchantNote;
  isToday: boolean;
  onOpen: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const dayNumber = Number(day.slice(-2));

  return (
    <div className={cn('journal-day', note && 'has-note', isToday && 'is-today')}>
      <div className="journal-day-rail">
        <span className="journal-day-check">{note ? <Check /> : null}</span>
      </div>
      <button
        type="button"
        className="journal-day-date"
        onClick={onOpen}
        aria-label={label}
      >
        <span>{weekday}</span>
        <strong>{dayNumber}</strong>
      </button>
      {note ? (
        <div className="journal-note">
          <button type="button" className="journal-note-body" onClick={onOpen}>
            <p>{note.body}</p>
          </button>
          <div className="journal-note-tools">
            <button type="button" onClick={onOpen} aria-label={t('journalEditNote')}>
              <Pencil />
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={t('journalMore')}>
                  <MoreHorizontal />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" dir={t.isRTL ? 'rtl' : 'ltr'} className="journal-menu">
                <DropdownMenuItem onSelect={onOpen}>
                  <Pencil />
                  <span>{t('journalEditNote')}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onCopy}>
                  <Copy />
                  <span>{t('journalCopyNote')}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onDelete} className="journal-menu-danger">
                  <Trash2 />
                  <span>{t('noteDelete')}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="journal-note journal-note--empty"
          onClick={onOpen}
          aria-label={`${t('journalAddNote')} — ${label}`}
        >
          <span>{t('journalAddNote')}</span>
          <span className="journal-note-plus"><Plus /></span>
        </button>
      )}
    </div>
  );
}

export function MerchantNotebook({ notes, onSave, onDelete, today: todayProp }: MerchantNotebookProps) {
  const t = useT();
  const today = useMemo(() => todayProp ?? new Date(), [todayProp]);
  const todayKey = dateKey(today);
  const currentMonth = monthKey(today);
  const intlLocale = t.lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US';

  const [month, setMonth] = useState(currentMonth);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [sortMode, setSortMode] = useState<JournalSortMode>('date-asc');
  const [selectedDay, setSelectedDay] = useState(month === currentMonth ? todayKey : dateKey(monthDate(month)));
  const [editor, setEditor] = useState<NoteEditorTarget | null>(null);
  const [quickMode, setQuickMode] = useState<JournalQuickMode | null>(null);
  const [exporting, setExporting] = useState<'pdf' | 'markdown' | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const monthNote = getMonthNote(notes, month);
  const dayNotes = getDayNotesForMonth(notes, month);
  const notedDays = getNotedDays(notes, month);
  const monthValue = monthDate(month);
  const searchQuery = search.trim();
  const searchResults = useMemo(() => searchMerchantNotes(notes, searchQuery), [notes, searchQuery]);

  const formatMonth = (key: string) =>
    new Intl.DateTimeFormat(intlLocale, { month: 'long', year: 'numeric' }).format(monthDate(key));
  const formatFullDay = (key: string) =>
    new Intl.DateTimeFormat(intlLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dayDate(key));
  const formatWeekday = (key: string) =>
    new Intl.DateTimeFormat(intlLocale, { weekday: 'short' }).format(dayDate(key));

  const monthParts = useMemo(() => {
    const date = monthDate(month);
    return {
      month: new Intl.DateTimeFormat(intlLocale, { month: 'long' }).format(date),
      year: new Intl.DateTimeFormat(intlLocale, { year: 'numeric' }).format(date),
    };
  }, [intlLocale, month]);
  const monthLabel = `${monthParts.month} ${monthParts.year}`;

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

  // The journal is a live view, not a stored duplicate: current month runs
  // 1..today, past months show the full month, future months have no days yet.
  const overallDays = useMemo(() => {
    const year = monthValue.getFullYear();
    const monthIndex = monthValue.getMonth();
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const endDay = month === currentMonth
      ? today.getDate()
      : month < currentMonth
        ? daysInMonth
        : 0;

    return Array.from({ length: endDay }, (_, index) => {
      const day = dateKey(new Date(year, monthIndex, index + 1));
      return { day, note: getDayNote(notes, day) };
    });
  }, [monthValue, month, currentMonth, notes, today]);

  const notedCount = overallDays.filter(({ note }) => Boolean(note?.body)).length;
  const daysElapsed = overallDays.length;
  const progress = daysElapsed === 0 ? 0 : Math.round((notedCount / daysElapsed) * 100);

  const streak = useMemo(() => {
    let count = 0;
    const cursor = dayDate(todayKey);
    if (!getDayNote(notes, todayKey)?.body) cursor.setDate(cursor.getDate() - 1);
    for (let index = 0; index < 366; index += 1) {
      if (!getDayNote(notes, dateKey(cursor))?.body) break;
      count += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }, [notes, todayKey]);

  const visibleDays = useMemo(() => {
    const days = [...overallDays];
    if (sortMode === 'date-desc') days.reverse();
    if (sortMode === 'notes-first') {
      days.sort((a, b) => Number(Boolean(b.note?.body)) - Number(Boolean(a.note?.body)) || a.day.localeCompare(b.day));
    }
    return days;
  }, [overallDays, sortMode]);

  const sortLabel = sortMode === 'date-desc'
    ? t('journalNewestFirst')
    : sortMode === 'notes-first'
      ? t('journalNotesFirst')
      : t('journalByDate');
  const notesCountLabel = `${t('journalNotes')} (${notedCount} ${t('journalOf')} ${daysElapsed} ${t('noteDays')})`;

  useEffect(() => {
    setSelectedDay(month === currentMonth ? todayKey : dateKey(monthDate(month)));
  }, [month, currentMonth, todayKey]);

  useEffect(() => {
    if (!searchOpen) return;
    const frame = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [searchOpen]);

  const changeMonth = (nextMonth: string) => {
    setSearch('');
    setSearchOpen(false);
    setMonth(nextMonth);
  };

  const shiftMonth = (delta: number) => {
    const next = monthDate(month);
    next.setMonth(next.getMonth() + delta);
    changeMonth(monthKey(next));
  };

  const openDay = (day: string) => {
    const note = getDayNote(notes, day);
    setSelectedDay(day);
    setEditor({
      kind: 'day',
      period: day,
      noteId: note?.id,
      initialBody: note?.body ?? '',
      dateLabel: formatFullDay(day),
    });
  };

  const openToday = () => {
    if (month !== currentMonth) changeMonth(currentMonth);
    setSelectedDay(todayKey);
    openDay(todayKey);
  };

  const openMonthNote = () => {
    setEditor({
      kind: 'month',
      period: month,
      noteId: monthNote?.id,
      initialBody: monthNote?.body ?? '',
      dateLabel: monthLabel,
    });
  };

  const openMonthFromSearch = (monthToOpen: string) => {
    const note = getMonthNote(notes, monthToOpen);
    setSearch('');
    setSearchOpen(false);
    setMonth(monthToOpen);
    setEditor({
      kind: 'month',
      period: monthToOpen,
      noteId: note?.id,
      initialBody: note?.body ?? '',
      dateLabel: formatMonth(monthToOpen),
    });
  };

  const openDayFromSearch = (day: string) => {
    const note = getDayNote(notes, day);
    setSearch('');
    setSearchOpen(false);
    setMonth(day.slice(0, 7));
    setSelectedDay(day);
    setEditor({
      kind: 'day',
      period: day,
      noteId: note?.id,
      initialBody: note?.body ?? '',
      dateLabel: formatFullDay(day),
    });
  };

  const copyMonth = async () => {
    const body = monthNote?.body?.trim() || '';
    const parts: string[] = [];
    if (body) {
      parts.push(`${t('noteMonthNote')} — ${monthLabel}\n${body}`);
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

  const copyNote = async (note: MerchantNote) => {
    try {
      await navigator.clipboard.writeText(note.body);
      toast.success(t('journalNoteCopied'));
    } catch {
      toast.error(t('noteCopyMonth'));
    }
  };

  const deleteNote = (note: MerchantNote) => {
    if (!window.confirm(t('noteDeleteConfirm'))) return;
    onDelete(note.id);
  };

  const canExport = Boolean(monthNote?.body?.trim() || dayNotes.length > 0);

  const exportMonth = async (format: 'pdf' | 'markdown') => {
    if (!canExport || exporting) return;
    const data: MonthlyNotesExportData = {
      month,
      monthBody: monthNote?.body ?? '',
      monthUpdatedAt: monthNote?.updatedAt,
      dayNotes,
      lang: t.lang === 'ar' ? 'ar' : 'en',
      exportedAt: Date.now(),
    };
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

  const useQuickText = (text: string) => {
    const existing = getDayNote(notes, todayKey);
    const body = [existing?.body?.trim(), text.trim()].filter(Boolean).join('\n\n');
    setQuickMode(null);
    if (month !== currentMonth) changeMonth(currentMonth);
    setSelectedDay(todayKey);
    setEditor({
      kind: 'day',
      period: todayKey,
      noteId: existing?.id,
      initialBody: body,
      dateLabel: formatFullDay(todayKey),
    });
  };

  return (
    <div className="journal-page tracker-root" dir={t.isRTL ? 'rtl' : 'ltr'}>
      <header className="journal-hero">
        <div className="journal-hero-inner">
          <div className="journal-topbar">
            <div className="journal-brand">
              <span className="journal-logo"><NotebookPen /></span>
              <div>
                <h1>{t('notebookTitle')}</h1>
                <p>{t('notebookSubtitle')}</p>
              </div>
            </div>
            <div className="journal-top-actions">
              <button
                type="button"
                className={cn('journal-round', searchOpen && 'is-active')}
                onClick={() => setSearchOpen(value => !value)}
                aria-label={t('noteSearch')}
                aria-expanded={searchOpen}
              >
                <Search />
              </button>
              <a className="journal-round journal-bell" href="/notifications" aria-label={t('journalNotifications')}>
                <Bell />
                <i className="journal-bell-dot" />
              </a>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="journal-round" aria-label={t('journalMore')}>
                    <MoreHorizontal />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" dir={t.isRTL ? 'rtl' : 'ltr'} className="journal-menu">
                  <DropdownMenuItem onSelect={openMonthNote}>
                    <NotebookPen />
                    <span>{t('noteMonthNote')}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void copyMonth()} disabled={!canExport}>
                    <Copy />
                    <span>{t('noteCopyMonth')}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void exportMonth('pdf')} disabled={!canExport || exporting !== null}>
                    <FileDown />
                    <span>{t('exportPdf')}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void exportMonth('markdown')} disabled={!canExport || exporting !== null}>
                    <FileText />
                    <span>{t('noteExportMarkdown')}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <div className="journal-date-row">
            <button type="button" className="journal-date-arrow" onClick={() => shiftMonth(-1)} aria-label={t('notePrevMonth')}>
              {t.isRTL ? <ChevronRight /> : <ChevronLeft />}
            </button>
            <div className="journal-date-copy">
              <h2><span>{monthParts.month}</span> <strong>{monthParts.year}</strong></h2>
              <p><CalendarDays /> {t('journalMonthlyOverview')}</p>
            </div>
            <button type="button" className="journal-date-arrow" onClick={() => shiftMonth(1)} aria-label={t('noteNextMonth')}>
              {t.isRTL ? <ChevronLeft /> : <ChevronRight />}
            </button>
            <button type="button" className="journal-today-chip" onClick={() => changeMonth(currentMonth)}>
              {t('noteToday')}
            </button>
          </div>

          <div className="journal-stats">
            <JournalStat icon={FileText} value={notedCount} label={t('journalNotes')} tone="blue" />
            <JournalStat icon={CalendarCheck} value={daysElapsed} label={t('journalDays')} tone="violet" />
            <JournalStat icon={Target} value={`${progress}%`} label={t('journalProgress')} tone="green" />
            <JournalStat icon={Flame} value={streak} label={t('journalStreak')} tone="orange" />
          </div>

          {searchOpen && (
            <div className="journal-search-panel">
              <Search />
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder={t('noteSearch')}
                aria-label={t('noteSearch')}
              />
              {search && (
                <button type="button" onClick={() => setSearch('')} aria-label={t('noteClearSearch')}>
                  <X />
                </button>
              )}
              <button
                type="button"
                className="journal-search-close"
                onClick={() => { setSearch(''); setSearchOpen(false); }}
                aria-label={t('journalClose')}
              >
                <X />
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="journal-body">
        <div className="journal-layout">
          <aside className="journal-left">
            <section className="journal-card journal-calendar-card">
              <div className="journal-calendar-head">
                <div className="journal-calendar-title">
                  <span className="journal-soft-icon"><CalendarDays /></span>
                  <div>
                    <span>{t('noteThisMonth')}</span>
                    <h3>{monthLabel}</h3>
                  </div>
                </div>
                <div className="journal-calendar-nav">
                  <button type="button" onClick={() => shiftMonth(-1)} aria-label={t('notePrevMonth')}>
                    {t.isRTL ? <ChevronRight /> : <ChevronLeft />}
                  </button>
                  <button type="button" onClick={() => shiftMonth(1)} aria-label={t('noteNextMonth')}>
                    {t.isRTL ? <ChevronLeft /> : <ChevronRight />}
                  </button>
                </div>
              </div>

              <div className="journal-weekdays">
                {weekdayLabels.map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}
              </div>
              <div className="journal-calendar-grid">
                {calendarCells.map((day, index) => {
                  if (!day) return <span key={`blank-${index}`} className="journal-calendar-blank" />;
                  const dayNumber = Number(day.slice(-2));
                  return (
                    <button
                      key={day}
                      type="button"
                      className={cn(
                        'journal-calendar-day',
                        notedDays.has(day) && 'has-note',
                        [5, 6].includes(dayDate(day).getDay()) && 'is-weekend',
                        day === todayKey && 'is-today',
                        day === selectedDay && 'is-selected',
                      )}
                      onClick={() => openDay(day)}
                      aria-label={formatFullDay(day)}
                    >
                      <span>{dayNumber}</span>
                      {notedDays.has(day) && <i className="journal-calendar-dot" />}
                    </button>
                  );
                })}
              </div>

              <button type="button" className="journal-add-note" onClick={openToday}>
                <Plus />
                <span>{t('journalAddNewNote')}</span>
              </button>
            </section>

            <section className="journal-card journal-quick-card">
              <h3>{t('journalQuickActions')}</h3>
              <div className="journal-quick-grid">
                <button type="button" className="journal-quick journal-quick--violet" onClick={() => setQuickMode('voice')}>
                  <span className="journal-quick-icon"><Mic /></span>
                  <span>{t('journalVoiceNote')}</span>
                </button>
                <button type="button" className="journal-quick journal-quick--green" onClick={() => setQuickMode('photo')}>
                  <span className="journal-quick-icon"><ImagePlus /></span>
                  <span>{t('journalAddPhoto')}</span>
                </button>
                <button type="button" className="journal-quick journal-quick--orange" onClick={() => setQuickMode('scan')}>
                  <span className="journal-quick-icon"><ScanText /></span>
                  <span>{t('journalScanText')}</span>
                </button>
              </div>
            </section>
          </aside>

          <main className="journal-right">
            <section className="journal-card journal-notes-card">
              <div className="journal-notes-head">
                <div className="journal-notes-title">
                  <span className="journal-soft-icon"><ListChecks /></span>
                  <div>
                    <h3>{searchQuery ? t('noteSearchResults') : notesCountLabel}</h3>
                    <p>{searchQuery ? `${searchResults.length} ${t('noteMatches')}` : t('journalMonthlyOverview')}</p>
                  </div>
                </div>
                <div className="journal-notes-tools">
                  <button
                    type="button"
                    className={cn('journal-icon-button', monthNote?.body && 'has-value')}
                    onClick={openMonthNote}
                    aria-label={t('noteMonthNote')}
                    title={t('noteMonthNote')}
                  >
                    <NotebookPen />
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className="journal-sort" aria-label={t('journalSortNotes')}>
                        <ArrowUpDown />
                        <span>{sortLabel}</span>
                        <ChevronDown />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" dir={t.isRTL ? 'rtl' : 'ltr'} className="journal-menu">
                      <DropdownMenuItem onSelect={() => setSortMode('date-asc')}>
                        <CalendarDays />
                        <span>{t('journalByDate')}</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setSortMode('date-desc')}>
                        <ArrowUpDown />
                        <span>{t('journalNewestFirst')}</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setSortMode('notes-first')}>
                        <ListChecks />
                        <span>{t('journalNotesFirst')}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="journal-icon-button"
                        disabled={!canExport || exporting !== null}
                        aria-label={t('noteExportMonth')}
                        title={canExport ? t('noteExportMonth') : t('noteExportEmpty')}
                      >
                        {exporting ? <Loader2 className="animate-spin" /> : <Download />}
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" dir={t.isRTL ? 'rtl' : 'ltr'} className="journal-menu">
                      <DropdownMenuItem onSelect={() => void exportMonth('pdf')}>
                        <FileDown />
                        <span>{t('exportPdf')}</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void exportMonth('markdown')}>
                        <FileText />
                        <span>{t('noteExportMarkdown')}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>

              {searchQuery ? (
                searchResults.length === 0 ? (
                  <div className="journal-empty">
                    <Search />
                    <h4>{t('noteSearchEmpty')}</h4>
                  </div>
                ) : (
                  <div className="journal-search-results">
                    {searchResults.map(note => (
                      <button
                        key={note.id}
                        type="button"
                        className="journal-search-result"
                        onClick={() => note.kind === 'month'
                          ? openMonthFromSearch(note.period)
                          : openDayFromSearch(note.period)}
                      >
                        <span className="journal-search-kind">
                          {note.kind === 'month'
                            ? `${t('noteMonthNote')} · ${formatMonth(note.period)}`
                            : formatFullDay(note.period)}
                        </span>
                        <span className="journal-search-body">{note.body}</span>
                      </button>
                    ))}
                  </div>
                )
              ) : daysElapsed === 0 ? (
                <div className="journal-empty">
                  <NotebookPen />
                  <h4>{month > currentMonth ? t('noteOverallFuture') : t('journalNoNotes')}</h4>
                  <p>{t('journalNoNotesHint')}</p>
                </div>
              ) : (
                <div className="journal-timeline">
                  {visibleDays.map(({ day, note }) => (
                    <JournalDayRow
                      key={day}
                      day={day}
                      label={formatFullDay(day)}
                      weekday={formatWeekday(day)}
                      note={note}
                      isToday={day === todayKey}
                      onOpen={() => openDay(day)}
                      onCopy={() => note && void copyNote(note)}
                      onDelete={() => note && deleteNote(note)}
                    />
                  ))}
                </div>
              )}
            </section>
          </main>
        </div>
      </div>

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
        onClose={() => setEditor(null)}
      />
    </div>
  );
}
