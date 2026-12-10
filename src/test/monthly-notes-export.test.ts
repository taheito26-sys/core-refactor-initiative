import { describe, expect, it } from 'vitest';
import {
  buildMonthlyNotesHtml,
  buildMonthlyNotesMarkdown,
  monthlyNotesFileBase,
  type MonthlyNotesExportData,
} from '@/features/notes/monthlyNotesExport';
import type { MerchantNote } from '@/lib/tracker-helpers';

const exportedAt = new Date(2026, 11, 9, 15, 30).getTime();

const notes: MerchantNote[] = [
  {
    id: 'merchant-note:day:2026-12-09',
    kind: 'day',
    period: '2026-12-09',
    body: 'Follow up with Ali',
    createdAt: 3,
    updatedAt: 3,
  },
  {
    id: 'merchant-note:day:2026-12-08',
    kind: 'day',
    period: '2026-12-08',
    body: 'Sent Mohamed 20,000 USDT at 3.77',
    createdAt: 2,
    updatedAt: 2,
  },
  {
    id: 'merchant-note:day:2026-11-30',
    kind: 'day',
    period: '2026-11-30',
    body: 'November note',
    createdAt: 4,
    updatedAt: 4,
  },
  {
    id: 'merchant-note:day:2026-12-07',
    kind: 'day',
    period: '2026-12-07',
    body: '   ',
    createdAt: 5,
    updatedAt: 5,
  },
];

const english: MonthlyNotesExportData = {
  month: '2026-12',
  monthBody: 'December plan',
  monthUpdatedAt: 1,
  dayNotes: notes,
  lang: 'en',
  exportedAt,
};

describe('monthly notebook exports', () => {
  it('builds a chronological Markdown copy of the selected month only', () => {
    const markdown = buildMonthlyNotesMarkdown(english);

    expect(markdown).toContain('# Merchant Notebook — December 2026');
    expect(markdown).toContain('## Month note');
    expect(markdown).toContain('December plan');
    expect(markdown).toContain('## Daily notes (2)');
    expect(markdown).toContain('### Tuesday, December 8, 2026');
    expect(markdown).toContain('### Wednesday, December 9, 2026');
    expect(markdown).toContain('Sent Mohamed 20,000 USDT at 3.77');
    expect(markdown).toContain('Follow up with Ali');
    expect(markdown).not.toContain('November note');
    expect(markdown.indexOf('December 8')).toBeLessThan(markdown.indexOf('December 9'));
    expect(markdown).toContain('_Last edited:');
    expect(markdown).toContain('_Raseed · Merchant Notebook_');
  });

  it('writes Arabic headings and month names when the app is in Arabic', () => {
    const markdown = buildMonthlyNotesMarkdown({
      ...english,
      lang: 'ar',
      monthBody: 'خطة ديسمبر',
      dayNotes: [notes[1]],
    });

    expect(markdown).toContain('# دفتر التاجر —');
    expect(markdown).toContain('ديسمبر');
    expect(markdown).toContain('## ملاحظة الشهر');
    expect(markdown).toContain('خطة ديسمبر');
    expect(markdown).toContain('## ملاحظات الأيام (1)');
    expect(markdown).not.toContain('Month note');
  });

  it('renders an RTL, escaped PDF document with unbreakable note cards', () => {
    const html = buildMonthlyNotesHtml({
      ...english,
      lang: 'ar',
      monthBody: 'سطر <script>alert("x")</script>',
      dayNotes: [
        {
          ...notes[1],
          body: 'محمد & علي <b>20,000</b>',
        },
      ],
    });

    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('دفتر التاجر');
    expect(html).toContain('ديسمبر');
    expect(html).toContain('class="card note-card"');
    expect(html).toContain('<p>سطر &lt;script&gt;alert("x")&lt;/script&gt;</p>');
    expect(html).toContain('<p>محمد &amp; علي &lt;b&gt;20,000&lt;/b&gt;</p>');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('<strong>1</strong>ملاحظات الأيام');
    expect(html).toContain('ملاحظة يومية واحدة');
  });

  it('uses LTR placeholders when the month has no notes', () => {
    const html = buildMonthlyNotesHtml({
      month: '2026-12',
      monthBody: '',
      dayNotes: [],
      lang: 'en',
      exportedAt,
    });

    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(html).toContain('No month note for this month.');
    expect(html).toContain('No daily notes this month.');
    expect(html).toContain('class="card empty-card"');
  });

  it('uses a stable, language-specific file name', () => {
    expect(monthlyNotesFileBase('2026-12', 'en')).toBe('merchant-notebook-2026-12-en');
    expect(monthlyNotesFileBase('2026-12', 'ar')).toBe('merchant-notebook-2026-12-ar');
  });
});
