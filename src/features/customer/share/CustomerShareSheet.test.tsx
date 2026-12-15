import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CustomerShareSheet } from './CustomerShareSheet';

const renderHtmlReportToPng = vi.fn(async () => new Blob(['png'], { type: 'image/png' }));
const triggerBlobDownload = vi.fn();

vi.mock('@/lib/htmlReportToPdf', () => ({
  renderHtmlReportToPng: (...args: unknown[]) => renderHtmlReportToPng(...args),
  triggerBlobDownload: (...args: unknown[]) => triggerBlobDownload(...args),
}));

beforeEach(() => {
  renderHtmlReportToPng.mockClear();
  triggerBlobDownload.mockClear();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:preview') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  Object.defineProperty(navigator, 'share', { configurable: true, value: vi.fn(async () => {}) });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: vi.fn(() => false) });
  window.open = vi.fn();
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('CustomerShareSheet', () => {
  it('renders the generated image and downloads it when file sharing is unavailable', async () => {
    render(
      <CustomerShareSheet
        open
        onOpenChange={() => {}}
        lang="en"
        title="Balance card"
        filename="balance.png"
        html={'<html><style></style><body><div class="sheet">card</div></body></html>'}
        shareText="My balance"
      />,
    );

    expect(screen.getByRole('dialog')).toBeTruthy();
    await waitFor(() => expect(screen.getByAltText('Balance card')).toBeTruthy());
    expect(renderHtmlReportToPng).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Share to WhatsApp/ }));
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'balance.png'));
  });

  it('uses the native share sheet when the browser can share files', async () => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: vi.fn(() => true) });
    render(
      <CustomerShareSheet
        open
        onOpenChange={() => {}}
        lang="ar"
        title="إيصال الدفع"
        filename="receipt.png"
        html={'<html><style></style><body><div class="sheet">card</div></body></html>'}
        shareText="إيصال دفع"
      />,
    );

    await waitFor(() => expect(screen.getByAltText('إيصال الدفع')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /مشاركة على واتساب/ }));
    await waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1));
    expect(navigator.share).toHaveBeenCalledWith(expect.objectContaining({
      files: [expect.objectContaining({ name: 'receipt.png', type: 'image/png' })],
    }));
    expect(triggerBlobDownload).not.toHaveBeenCalled();
  });
});
