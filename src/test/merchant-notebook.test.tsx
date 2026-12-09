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

describe('MerchantNotebook', () => {
  beforeEach(() => {
    exportMocks.markdown.mockReset();
    exportMocks.pdf.mockReset().mockResolvedValue(undefined);
  });

  it('shows the selected month and its month note without mixing other months', () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    expect(screen.getByDisplayValue('December plan')).toBeInTheDocument();
    expect(screen.getByText('2 / 9 noteDays')).toBeInTheDocument();
    expect(screen.queryByText('Sent Mohamed 20,000 USDT at 3.77')).not.toBeInTheDocument();
    expect(screen.queryByText('November note')).not.toBeInTheDocument();
  });

  it('opens today\'s note in the editor from the quick-capture action', async () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'noteAddToday' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByDisplayValue('Follow up with Ali')).toBeInTheDocument();
  });

  it('adds dictated voice text to today\'s note and opens it for review', async () => {
    const onSave = vi.fn();
    render(
      <MerchantNotebook
        notes={notes}
        onSave={onSave}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'journalVoiceNote' }));
    const capture = await screen.findByRole('dialog');
    expect(capture).toHaveTextContent('journalVoiceTitle');

    const voiceInput = within(capture).getByLabelText('journalVoiceTitle') as HTMLTextAreaElement;
    fireEvent.change(voiceInput, {
      target: { value: 'New voice note' },
    });
    fireEvent.click(within(capture).getByRole('button', { name: 'journalInsertNote' }));

    const editor = await screen.findByRole('dialog');
    expect(within(editor).getByRole('textbox')).toHaveValue('Follow up with Ali\n\nNew voice note');
    expect(onSave).toHaveBeenCalledWith({
      kind: 'day',
      period: '2026-12-09',
      body: 'Follow up with Ali\n\nNew voice note',
    });
  });

  it('opens the photo capture sheet from the notebook hero', async () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'journalAddPhoto' }));
    const capture = await screen.findByRole('dialog');
    expect(capture).toHaveTextContent('journalPhotoTitle');
    expect(within(capture).getByRole('button', { name: 'journalChooseImage' })).toBeInTheDocument();
  });

  it('searches across months and filters the visible results', async () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.change(screen.getByLabelText('noteSearch'), { target: { value: 'Mohamed' } });

    await waitFor(() => {
      expect(screen.getByText('Sent Mohamed 20,000 USDT at 3.77')).toBeInTheDocument();
      expect(screen.queryByText('Follow up with Ali')).not.toBeInTheDocument();
      expect(screen.queryByDisplayValue('December plan')).not.toBeInTheDocument();
    });
  });

  it('exports the visible month as Markdown and PDF from the footer menu', async () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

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

  it('exports an unsaved month draft and flushes it first', async () => {
    const onSave = vi.fn();
    render(
      <MerchantNotebook
        notes={notes}
        onSave={onSave}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('notePlaceholderMonth'), {
      target: { value: 'December plan, updated' },
    });
    const trigger = screen.getByRole('button', { name: 'noteExportMonth' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'noteExportMarkdown' }));

    await waitFor(() => expect(exportMocks.markdown).toHaveBeenCalledTimes(1));
    expect(exportMocks.markdown.mock.calls[0][0].monthBody).toBe('December plan, updated');
    expect(onSave).toHaveBeenCalledWith({
      kind: 'month',
      period: '2026-12',
      body: 'December plan, updated',
    });
  });

  it('keeps the Arabic word the keyboard is still composing during a save re-render', async () => {
    const onSave = vi.fn();
    const { rerender } = render(
      <MerchantNotebook
        notes={notes}
        onSave={onSave}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    const textarea = screen.getByPlaceholderText('notePlaceholderMonth') as HTMLTextAreaElement;
    fireEvent.compositionStart(textarea);
    // Android/Gboard keeps the unfinished word in the textarea DOM until the
    // composition ends; React state still holds the last committed text.
    textarea.value = 'December plan جميعا';

    rerender(
      <MerchantNotebook
        notes={notes}
        onSave={onSave}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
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
    const { rerender } = render(
      <MerchantNotebook
        notes={notes}
        onSave={onSave}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'noteAddToday' }));
    const textarea = (await screen.findByDisplayValue('Follow up with Ali')) as HTMLTextAreaElement;
    fireEvent.compositionStart(textarea);
    textarea.value = 'Follow up with Ali جميعا';

    rerender(
      <MerchantNotebook
        notes={notes}
        onSave={onSave}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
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

  it('disables export when the selected month has nothing to export', () => {
    render(
      <MerchantNotebook
        notes={[]}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'noteExportMonth' });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute('title', 'noteExportEmpty');
  });

  it('opens the overall month as one note from the 1st through today', async () => {
    const { container } = render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    expect(container.querySelector('.notes-overall-section')).toBeNull();
    expect(container.querySelector('.notes-overall-row')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'noteOverallOpen' }));
    const overall = await screen.findByRole('dialog');
    expect(within(overall).getByText('noteOverallTitle')).toBeInTheDocument();
    expect(within(overall).getByText('2 / 9 noteDays')).toBeInTheDocument();
    expect(within(overall).getByText('Sent Mohamed 20,000 USDT at 3.77')).toBeInTheDocument();
    expect(within(overall).getByText('Follow up with Ali')).toBeInTheDocument();
    expect(within(overall).getByText(/December 1, 2026/)).toBeInTheDocument();
    expect(within(overall).getByText(/December 8, 2026/)).toBeInTheDocument();
    expect(within(overall).getByText(/December 9, 2026/)).toBeInTheDocument();
    expect(within(overall).queryByText(/December 10, 2026/)).not.toBeInTheDocument();
  });

  it('opens an empty day from the paper note so it can be filled in', async () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'noteOverallOpen' }));
    const overall = await screen.findByRole('dialog');
    fireEvent.click(within(overall).getByRole('button', { name: /noteOpenDay.*December 1, 2026/ }));

    expect(await screen.findByPlaceholderText('notePlaceholderDay')).toHaveValue('');

    const dayEditor = screen.getByRole('dialog');
    fireEvent.click(within(dayEditor).getByRole('button', { name: 'noteClose' }));

    expect(await screen.findByRole('dialog')).toHaveTextContent('noteOverallTitle');
    expect(screen.getByText(/December 1, 2026/)).toBeInTheDocument();
  });

  it('shows the full month in the overall note when viewing a past month', async () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'notePrevMonth' }));
    fireEvent.click(screen.getByRole('button', { name: 'noteOverallOpen' }));

    const overall = await screen.findByRole('dialog');
    expect(within(overall).getByText('1 / 30 noteDays')).toBeInTheDocument();
    expect(within(overall).getByText('November note')).toBeInTheDocument();
    expect(within(overall).getAllByRole('button', { name: /noteOpenDay/ })).toHaveLength(30);
    expect(within(overall).queryByText('Follow up with Ali')).not.toBeInTheDocument();
  });

  it('shows a clear empty state for a future month', async () => {
    render(
      <MerchantNotebook
        notes={notes}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'noteNextMonth' }));
    fireEvent.click(screen.getByRole('button', { name: 'noteOverallOpen' }));

    const overall = await screen.findByRole('dialog');
    expect(within(overall).getByText('noteOverallFuture')).toBeInTheDocument();
  });

  it('shows a blank paper listing all days when the current month has no daily notes', async () => {
    render(
      <MerchantNotebook
        notes={[]}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        today={new Date(2026, 11, 9, 12)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'noteOverallOpen' }));
    const overall = await screen.findByRole('dialog');
    expect(within(overall).getAllByRole('button', { name: /noteOpenDay/ })).toHaveLength(9);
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
