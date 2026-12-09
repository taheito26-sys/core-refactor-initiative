import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { MerchantNote } from '@/lib/tracker-helpers';

const exportMocks = vi.hoisted(() => ({
  markdown: vi.fn(),
  pdf: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/features/notes/monthlyNotesExport', () => ({
  downloadMonthlyNotesMarkdown: exportMocks.markdown,
  exportMonthlyNotesPdf: exportMocks.pdf,
}));

vi.mock('@/lib/i18n', () => ({
  useT: () => {
    const t = (key: string) => key;
    t.lang = 'en';
    t.isRTL = false;
    return t;
  },
}));

vi.mock('@/lib/theme-context', () => ({
  useTheme: () => ({
    settings: { language: 'en', currency: 'QAR', layout: 'flux' },
    update: vi.fn(),
  }),
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { MerchantNotebook } from '@/features/notes/components/MerchantNotebook';
import { MobileBottomNav, tradingNav } from '@/components/layout/AppSidebar';

const notes: MerchantNote[] = [
  {
    id: 'merchant-note:month:2026-12',
    kind: 'month',
    period: '2026-12',
    body: 'December plan',
    createdAt: 1,
    updatedAt: 1,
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
    id: 'merchant-note:day:2026-12-09',
    kind: 'day',
    period: '2026-12-09',
    body: 'Follow up with Ali',
    createdAt: 3,
    updatedAt: 3,
  },
  {
    id: 'merchant-note:day:2026-11-30',
    kind: 'day',
    period: '2026-11-30',
    body: 'November note',
    createdAt: 4,
    updatedAt: 4,
  },
];

const today = new Date(2026, 11, 9, 12);

function renderNotebook(overrides: Partial<Parameters<typeof MerchantNotebook>[0]> = {}) {
  return render(
    <MerchantNotebook
      notes={notes}
      onSave={vi.fn()}
      onDelete={vi.fn()}
      today={today}
      {...overrides}
    />,
  );
}

describe('MerchantNotebook journal', () => {
  beforeEach(() => {
    exportMocks.markdown.mockReset();
    exportMocks.pdf.mockReset().mockResolvedValue(undefined);
  });

  it('renders the journal header, month stats, calendar dots and day timeline', () => {
    const { container } = renderNotebook();

    expect(screen.getByText('notebookTitle')).toBeInTheDocument();
    expect(screen.getByText('notebookSubtitle')).toBeInTheDocument();
    expect(screen.getByText('December 2026')).toBeInTheDocument();

    const stats = container.querySelectorAll('.journal-stat');
    expect(stats).toHaveLength(4);
    expect(within(stats[0] as HTMLElement).getByText('2')).toBeInTheDocument();
    expect(within(stats[0] as HTMLElement).getByText('journalNotes')).toBeInTheDocument();
    expect(within(stats[1] as HTMLElement).getByText('9')).toBeInTheDocument();
    expect(within(stats[1] as HTMLElement).getByText('journalDays')).toBeInTheDocument();
    expect(within(stats[2] as HTMLElement).getByText('22%')).toBeInTheDocument();
    expect(within(stats[3] as HTMLElement).getByText('2')).toBeInTheDocument();

    expect(container.querySelectorAll('.journal-calendar-dot')).toHaveLength(2);
    expect(container.querySelectorAll('.journal-calendar-day.has-note')).toHaveLength(2);
    expect(container.querySelectorAll('.journal-day')).toHaveLength(9);
    expect(container.querySelectorAll('.journal-note:not(.journal-note--empty)')).toHaveLength(2);
  });

  it('opens and saves the month note from the journal toolbar', () => {
    const onSave = vi.fn();
    renderNotebook({ onSave });

    fireEvent.click(screen.getByRole('button', { name: 'noteMonthNote' }));

    const textarea = screen.getByDisplayValue('December plan') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'December plan, updated' } });
    fireEvent.click(screen.getByRole('button', { name: 'noteSave' }));

    expect(onSave).toHaveBeenCalledWith({
      kind: 'month',
      period: '2026-12',
      body: 'December plan, updated',
    });
  });

  it('opens a day note from the timeline and deletes it after confirmation', () => {
    const onSave = vi.fn();
    const onDelete = vi.fn();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderNotebook({ onSave, onDelete });

    fireEvent.click(screen.getByText('Sent Mohamed 20,000 USDT at 3.77'));
    expect(screen.getByDisplayValue('Sent Mohamed 20,000 USDT at 3.77')).toBeInTheDocument();

    const textarea = screen.getByDisplayValue('Sent Mohamed 20,000 USDT at 3.77') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Updated day note' } });
    fireEvent.click(screen.getByRole('button', { name: 'noteSave' }));
    expect(onSave).toHaveBeenCalledWith({
      kind: 'day',
      period: '2026-12-08',
      body: 'Updated day note',
    });

    fireEvent.click(screen.getByRole('button', { name: 'noteDelete' }));
    expect(onDelete).toHaveBeenCalledWith('merchant-note:day:2026-12-08');
    confirm.mockRestore();
  });

  it('searches across months and opens the matching day', () => {
    const { container } = renderNotebook();

    fireEvent.click(screen.getByRole('button', { name: 'noteSearch' }));
    fireEvent.change(screen.getByPlaceholderText('noteSearch'), { target: { value: 'Mohamed' } });

    expect(screen.getByText('noteSearchResults')).toBeInTheDocument();
    expect(container.querySelectorAll('.journal-search-result')).toHaveLength(1);
    expect(screen.getByText('Sent Mohamed 20,000 USDT at 3.77')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Sent Mohamed 20,000 USDT at 3.77'));
    expect(screen.getByDisplayValue('Sent Mohamed 20,000 USDT at 3.77')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('noteSearch')).not.toBeInTheDocument();
  });

  it('sorts the timeline by newest first and notes first', () => {
    const { container } = renderNotebook();

    const sortTrigger = screen.getByRole('button', { name: 'journalSortNotes' });
    sortTrigger.focus();
    fireEvent.keyDown(sortTrigger, { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'journalNewestFirst' }));

    const newestDays = container.querySelectorAll('.journal-day-date strong');
    expect(newestDays[0]).toHaveTextContent('9');

    sortTrigger.focus();
    fireEvent.keyDown(sortTrigger, { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'journalNotesFirst' }));

    const sortedRows = Array.from(container.querySelectorAll('.journal-day'));
    expect(sortedRows[0]).toHaveClass('has-note');
    expect(sortedRows[1]).toHaveClass('has-note');
    expect(sortedRows[2]).not.toHaveClass('has-note');
  });

  it('exports the visible month as Markdown and PDF', async () => {
    renderNotebook();

    const trigger = screen.getByRole('button', { name: 'noteExportMonth' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'noteExportMarkdown' }));

    await waitFor(() => expect(exportMocks.markdown).toHaveBeenCalledTimes(1));
    expect(exportMocks.markdown.mock.calls[0][0]).toMatchObject({
      month: '2026-12',
      monthBody: 'December plan',
      lang: 'en',
    });
    expect(exportMocks.markdown.mock.calls[0][0].dayNotes).toHaveLength(2);

    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'exportPdf' }));

    await waitFor(() => expect(exportMocks.pdf).toHaveBeenCalledTimes(1));
    expect(exportMocks.pdf.mock.calls[0][0]).toMatchObject({
      month: '2026-12',
      monthBody: 'December plan',
      lang: 'en',
    });
  });

  it('disables export when the selected month has nothing to export', () => {
    renderNotebook({ notes: [] });

    const trigger = screen.getByRole('button', { name: 'noteExportMonth' });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute('title', 'noteExportEmpty');
  });

  it('keeps the Arabic word the keyboard is still composing during a save re-render', async () => {
    const onSave = vi.fn();
    const { rerender } = renderNotebook({ onSave });

    fireEvent.click(screen.getByRole('button', { name: 'noteMonthNote' }));
    const textarea = screen.getByDisplayValue('December plan') as HTMLTextAreaElement;
    fireEvent.compositionStart(textarea);
    // Android/Gboard keeps the unfinished word in the textarea DOM until the
    // composition ends; React state still holds the last committed text.
    textarea.value = 'December plan جميعا';

    rerender(
      <MerchantNotebook
        notes={notes}
        onSave={onSave}
        onDelete={vi.fn()}
        today={today}
      />,
    );

    expect(textarea.value).toBe('December plan جميعا');

    fireEvent.compositionEnd(textarea);
    await waitFor(
      () => expect(onSave).toHaveBeenCalledWith({
        kind: 'month',
        period: '2026-12',
        body: 'December plan جميعا',
      }),
      { timeout: 2000 },
    );
  });

  it('keeps composing text in the day editor when autosave re-renders it', async () => {
    const onSave = vi.fn();
    const { rerender } = renderNotebook({ onSave });

    fireEvent.click(screen.getByText('Follow up with Ali'));
    const textarea = screen.getByDisplayValue('Follow up with Ali') as HTMLTextAreaElement;
    fireEvent.compositionStart(textarea);
    textarea.value = 'Follow up with Ali جميعا';

    rerender(
      <MerchantNotebook
        notes={notes}
        onSave={onSave}
        onDelete={vi.fn()}
        today={today}
      />,
    );

    expect(textarea.value).toBe('Follow up with Ali جميعا');

    fireEvent.compositionEnd(textarea);
    await waitFor(
      () => expect(onSave).toHaveBeenCalledWith({
        kind: 'day',
        period: '2026-12-09',
        body: 'Follow up with Ali جميعا',
      }),
      { timeout: 2000 },
    );
  });

  it('inserts a quick voice note into today\'s day editor', () => {
    renderNotebook();

    fireEvent.click(screen.getByRole('button', { name: 'journalVoiceNote' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'journalVoiceTitle' }), {
      target: { value: 'Quick voice thought' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'journalInsertNote' }));

    expect(document.querySelector('.note-editor-textarea')).toHaveValue('Follow up with Ali\n\nQuick voice thought');
  });

  it('copies a day note from its action menu', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderNotebook();

    const row = screen.getByText('Follow up with Ali').closest('.journal-day') as HTMLElement;
    const more = within(row).getByRole('button', { name: 'journalMore' });
    more.focus();
    fireEvent.keyDown(more, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'journalCopyNote' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Follow up with Ali'));
  });
});

describe('merchant navigation', () => {
  it('keeps the normal five-tab bottom navigation while adding Notebook to the sidebar', () => {
    expect(tradingNav.map(item => item.path)).toEqual([
      '/dashboard',
      '/trading/orders',
      '/trading/stock',
      '/trading/cash',
      '/chat',
      '/notes',
      '/trading/p2p',
    ]);

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <MobileBottomNav onMoreClick={vi.fn()} />
      </MemoryRouter>,
    );

    expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/dashboard',
      '/trading/orders',
      '/trading/stock',
      '/trading/cash',
      '/chat',
    ]);
    expect(screen.queryByText('notebook')).not.toBeInTheDocument();
  });
});
