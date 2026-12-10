import { renderHtmlReportToPdf, triggerBlobDownload } from '@/lib/htmlReportToPdf';
import { dayDate, monthDate } from '@/lib/merchant-notes';
import { noteBodyIsEmpty, noteBodyToHtml, noteHtmlToMarkdown } from '@/lib/note-rich-text';
import type { MerchantNote } from '@/lib/tracker-helpers';

export type NotebookExportLanguage = 'en' | 'ar';

export interface MonthlyNotesExportData {
  /** `YYYY-MM` */
  month: string;
  /** The live editor draft, including edits not yet flushed to the tracker. */
  monthBody?: string;
  monthUpdatedAt?: number;
  dayNotes: MerchantNote[];
  lang: NotebookExportLanguage;
  exportedAt?: number;
}

const MONTHLY_NOTE_EXPORT_LIMIT = 500;

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function labels(lang: NotebookExportLanguage) {
  return lang === 'ar'
    ? {
        title: 'دفتر التاجر',
        subtitle: 'ملاحظات التداول الشهرية',
        monthNote: 'ملاحظة الشهر',
        dailyNotes: 'ملاحظات الأيام',
        edited: 'آخر تعديل',
        exported: 'تاريخ التصدير',
        noMonthNote: 'لا توجد ملاحظة شهرية لهذا الشهر.',
        noDailyNotes: 'لا توجد ملاحظات يومية لهذا الشهر.',
        footer: 'رصيد · دفتر التاجر',
      }
    : {
        title: 'Merchant Notebook',
        subtitle: 'Monthly trading notes',
        monthNote: 'Month note',
        dailyNotes: 'Daily notes',
        edited: 'Last edited',
        exported: 'Exported',
        noMonthNote: 'No month note for this month.',
        noDailyNotes: 'No daily notes this month.',
        footer: 'Raseed · Merchant Notebook',
      };
}

function dailyCount(count: number, lang: NotebookExportLanguage): string {
  if (lang === 'ar') {
    if (count === 0) return 'لا ملاحظات يومية';
    if (count === 1) return 'ملاحظة يومية واحدة';
    if (count === 2) return 'ملاحظتان يوميتان';
    if (count <= 10) return `${count} ملاحظات يومية`;
    return `${count} ملاحظة يومية`;
  }
  if (count === 0) return 'No daily notes';
  return `${count} daily note${count === 1 ? '' : 's'}`;
}

function formatMonth(month: string, lang: NotebookExportLanguage): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', {
    month: 'long',
    year: 'numeric',
  }).format(monthDate(month));
}

function formatDay(day: string, lang: NotebookExportLanguage): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(dayDate(day));
}

function formatWeekday(day: string, lang: NotebookExportLanguage): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', {
    weekday: 'short',
  }).format(dayDate(day));
}

function formatEdited(timestamp: number | undefined, lang: NotebookExportLanguage): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '—';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function daysForMonth(data: MonthlyNotesExportData): MerchantNote[] {
  return [...data.dayNotes]
    .filter(note => note.kind === 'day' && note.period.startsWith(`${data.month}-`) && !noteBodyIsEmpty(note.body))
    .sort((a, b) => a.period.localeCompare(b.period))
    .slice(0, MONTHLY_NOTE_EXPORT_LIMIT);
}

export function monthlyNotesFileBase(month: string, lang: NotebookExportLanguage): string {
  return `merchant-notebook-${month}-${lang}`;
}

export function buildMonthlyNotesMarkdown(data: MonthlyNotesExportData): string {
  const copy = labels(data.lang);
  const monthLabel = formatMonth(data.month, data.lang);
  const monthBody = noteHtmlToMarkdown(data.monthBody);
  const days = daysForMonth(data);
  const exportedAt = formatEdited(data.exportedAt ?? Date.now(), data.lang);
  const lines: string[] = [
    `# ${copy.title} — ${monthLabel}`,
    '',
    `_${copy.subtitle}_`,
    '',
    `> ${copy.exported}: ${exportedAt}`,
    '',
    `## ${copy.monthNote}`,
    '',
  ];

  if (monthBody) {
    lines.push(monthBody, '');
    if (data.monthUpdatedAt) {
      lines.push(`_${copy.edited}: ${formatEdited(data.monthUpdatedAt, data.lang)}_`, '');
    }
  } else {
    lines.push(copy.noMonthNote, '');
  }

  lines.push(`## ${copy.dailyNotes} (${days.length})`, '');
  if (days.length === 0) {
    lines.push(copy.noDailyNotes, '');
  } else {
    for (const note of days) {
      lines.push(`### ${formatDay(note.period, data.lang)}`, '');
      lines.push(noteHtmlToMarkdown(note.body), '');
      lines.push(`_${copy.edited}: ${formatEdited(note.updatedAt, data.lang)}_`, '');
    }
  }

  lines.push('---', '', `_${copy.footer}_`);
  return `${lines.join('\n').trim()}\n`;
}

export function buildMonthlyNotesHtml(data: MonthlyNotesExportData): string {
  const copy = labels(data.lang);
  const dir = data.lang === 'ar' ? 'rtl' : 'ltr';
  const monthLabel = formatMonth(data.month, data.lang);
  const monthBody = noteBodyToHtml(data.monthBody);
  const monthHasBody = !noteBodyIsEmpty(data.monthBody);
  const days = daysForMonth(data);
  const exportedAt = formatEdited(data.exportedAt ?? Date.now(), data.lang);
  const monthMeta = monthHasBody && data.monthUpdatedAt
    ? `<span class="meta">${copy.edited}: ${escapeHtml(formatEdited(data.monthUpdatedAt, data.lang))}</span>`
    : '';
  const monthCard = monthHasBody
    ? `<div class="card month-card">
        <div class="month-body" dir="auto">${monthBody}</div>
      </div>`
    : `<div class="card empty-card">${copy.noMonthNote}</div>`;

  const dayCards = days.map(note => `
    <div class="card note-card">
      <div class="date-badge">
        <strong>${Number(note.period.slice(-2))}</strong>
        <span>${escapeHtml(formatWeekday(note.period, data.lang))}</span>
      </div>
      <div class="note-content">
        <div class="note-head">
          <h3>${escapeHtml(formatDay(note.period, data.lang))}</h3>
          <span>${copy.edited}: ${escapeHtml(formatEdited(note.updatedAt, data.lang))}</span>
        </div>
        <div class="note-body" dir="auto">${noteBodyToHtml(note.body)}</div>
      </div>
    </div>`).join('');

  return `<!doctype html>
<html lang="${data.lang}" dir="${dir}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(copy.title)} — ${escapeHtml(monthLabel)}</title>
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: #eef3f8; color: #172033;
    font-family: 'Tahoma', 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
    font-size: 11px; line-height: 1.5;
  }
  .sheet {
    width: 800px; max-width: 800px; margin: 0 auto; padding: 26px 30px 22px;
    background: #fff; direction: ${dir};
  }
  .banner {
    position: relative; overflow: hidden; border-radius: 16px; padding: 20px 22px 18px;
    background: linear-gradient(135deg, #0b1f34 0%, #143a5c 60%, #1d527b 100%);
    color: #fff;
  }
  .banner::after {
    content: ""; position: absolute; width: 240px; height: 240px; border-radius: 50%;
    border: 1px solid rgba(255,255,255,.18); inset-inline-end: -110px; top: -130px;
  }
  .eyebrow {
    color: #8ec5ff; font-size: 9px; font-weight: 800; letter-spacing: .16em;
    text-transform: uppercase;
  }
  h1 { margin: 8px 0 3px; font-size: 30px; font-weight: 900; letter-spacing: -.03em; line-height: 1.05; }
  .subtitle { margin: 0; color: #c7d8e8; font-size: 12px; }
  .stats { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 13px; }
  .stat {
    padding: 4px 9px; border: 1px solid rgba(255,255,255,.18); border-radius: 999px;
    background: rgba(255,255,255,.08); color: #dbe9f6; font-size: 9px; font-weight: 700;
  }
  .stat strong { margin-inline-end: 4px; color: #fff; font-size: 12px; }
  .section { margin-top: 16px; }
  .section-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
  .section-head h2 { margin: 0; color: #0e2b46; font-size: 13px; font-weight: 900; letter-spacing: -.01em; }
  .meta { color: #748399; font-size: 9px; }
  .card { margin-bottom: 8px; padding: 13px 14px; border: 1px solid #dce5ee; border-radius: 13px; background: #fff; }
  .month-card { border-color: #cfe0ee; background: #f4f8fc; }
  .month-body, .note-body { color: #26374a; font-size: 11.5px; line-height: 1.65; white-space: normal; overflow-wrap: anywhere; }
  .month-body p, .note-body p { margin: 0 0 6px; }
  .month-body p:last-child, .note-body p:last-child { margin-bottom: 0; }
  .month-body h1, .note-body h1 { margin: 8px 0 5px; font-size: 18px; }
  .month-body h2, .note-body h2 { margin: 7px 0 4px; font-size: 15px; }
  .month-body h3, .note-body h3 { margin: 6px 0 4px; font-size: 13px; }
  .month-body ul, .note-body ul, .month-body ol, .note-body ol { margin: 4px 0 7px; padding-inline-start: 20px; }
  .month-body li, .note-body li { margin: 2px 0; }
  .month-body blockquote, .note-body blockquote { margin: 6px 0; padding-inline-start: 10px; border-inline-start: 3px solid #9fc3e3; color: #51677f; }
  .month-body mark, .note-body mark { border-radius: 2px; padding: 0 2px; }
  .month-body a, .note-body a { color: #1d527b; text-decoration: underline; }
  .month-body sub, .note-body sub, .month-body sup, .note-body sup { font-size: 75%; }
  .note-card { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 12px; padding: 10px 12px; }
  .date-badge {
    display: flex; min-height: 48px; flex-direction: column; align-items: center; justify-content: center;
    border: 1px solid #cfe0ee; border-radius: 10px; background: #eaf3fb; color: #17527d;
  }
  .date-badge strong { font-size: 20px; font-weight: 900; line-height: 1; }
  .date-badge span { margin-top: 3px; font-size: 8px; font-weight: 800; text-transform: uppercase; }
  .note-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 3px; }
  .note-head h3 { margin: 0; color: #0e2b46; font-size: 11px; font-weight: 900; }
  .note-head span { flex: 0 0 auto; color: #7b899c; font-size: 8px; white-space: nowrap; }
  .empty-card {
    border-style: dashed; background: #fbfcfe; color: #7b899c;
    font-size: 10px; text-align: center;
  }
  .footer {
    display: flex; justify-content: space-between; gap: 10px; margin-top: 18px; padding-top: 8px;
    border-top: 1px solid #e4ebf2; color: #8794a6; font-size: 8px;
  }
</style>
</head>
<body>
<div class="sheet">
  <header class="banner">
    <div class="eyebrow">${escapeHtml(copy.title)}</div>
    <h1>${escapeHtml(monthLabel)}</h1>
    <p class="subtitle">${escapeHtml(copy.subtitle)}</p>
    <div class="stats">
      <span class="stat"><strong>${days.length}</strong>${escapeHtml(copy.dailyNotes)}</span>
      <span class="stat"><strong>${monthHasBody ? 1 : 0}</strong>${escapeHtml(copy.monthNote)}</span>
    </div>
  </header>

  <section class="section">
    <div class="section-head">
      <h2>${escapeHtml(copy.monthNote)}</h2>
      ${monthMeta}
    </div>
    ${monthCard}
  </section>

  <section class="section">
    <div class="section-head">
      <h2>${escapeHtml(copy.dailyNotes)}</h2>
      <span class="meta">${escapeHtml(dailyCount(days.length, data.lang))}</span>
    </div>
    ${dayCards || `<div class="card empty-card">${copy.noDailyNotes}</div>`}
  </section>

  <footer class="footer">
    <span>${escapeHtml(copy.footer)}</span>
    <span>${copy.exported}: ${escapeHtml(exportedAt)}</span>
  </footer>
</div>
</body>
</html>`;
}

export function downloadMonthlyNotesMarkdown(data: MonthlyNotesExportData): void {
  triggerBlobDownload(
    new Blob([buildMonthlyNotesMarkdown(data)], { type: 'text/markdown;charset=utf-8' }),
    `${monthlyNotesFileBase(data.month, data.lang)}.md`,
  );
}

export async function exportMonthlyNotesPdf(data: MonthlyNotesExportData): Promise<void> {
  await renderHtmlReportToPdf(
    buildMonthlyNotesHtml(data),
    `${monthlyNotesFileBase(data.month, data.lang)}.pdf`,
    { orientation: 'portrait', renderWidth: 800 },
  );
}
