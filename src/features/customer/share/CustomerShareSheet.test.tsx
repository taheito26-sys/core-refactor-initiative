import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CustomerShareSheet } from './CustomerShareSheet';

const { isNativePlatform, isPluginAvailable, nativeShare, writeFile } = vi.hoisted(() => ({
  isNativePlatform: vi.fn(),
  isPluginAvailable: vi.fn(),
  nativeShare: vi.fn(),
  writeFile: vi.fn(),
}));
const renderHtmlReportToPng = vi.fn(async () => new Blob(['png'], { type: 'image/png' }));
const triggerBlobDownload = vi.fn();

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform, isPluginAvailable },
}));
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: { writeFile },
}));
vi.mock('@capacitor/share', () => ({
  Share: { share: nativeShare },
}));
vi.mock('@/lib/htmlReportToPdf', () => ({
  renderHtmlReportToPng: (...args: unknown[]) => renderHtmlReportToPng(...args),
  triggerBlobDownload: (...args: unknown[]) => triggerBlobDownload(...args),
}));

beforeEach(() => {
  isNativePlatform.mockReset();
  isNativePlatform.mockReturnValue(false);
  isPluginAvailable.mockReset();
  isPluginAvailable.mockReturnValue(false);
  nativeShare.mockReset();
  nativeShare.mockResolvedValue({});
  writeFile.mockReset();
  writeFile.mockResolvedValue({ uri: 'file:///cache/share.png' });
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
  it('renders the generated image and downloads it without opening a text composer when file sharing is unavailable', async () => {
    render(
      <CustomerShareSheet
        open
        onOpenChange={() => {}}
        lang="en"
        title="Balance card"
        filename="balance.png"
        html={'<html><style></style><body><div class="sheet">card</div></body></html>'}
      />,
    );

    expect(screen.getByRole('dialog')).toBeTruthy();
    await waitFor(() => expect(screen.getByAltText('Balance card')).toBeTruthy());
    expect(renderHtmlReportToPng).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Share to WhatsApp/ }));
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'balance.png'));
    expect(window.open).not.toHaveBeenCalled();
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
      />,
    );

    await waitFor(() => expect(screen.getByAltText('إيصال الدفع')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /مشاركة على واتساب/ }));
    await waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1));
    expect(navigator.share).toHaveBeenCalledWith(expect.objectContaining({
      files: [expect.objectContaining({ name: 'receipt.png', type: 'image/png' })],
    }));
    expect(vi.mocked(navigator.share).mock.calls[0][0]).not.toHaveProperty('text');
    expect(triggerBlobDownload).not.toHaveBeenCalled();
  });

  it('downloads the PNG instead of calling missing native plugins in an older APK', async () => {
    isNativePlatform.mockReturnValue(true);
    render(
      <CustomerShareSheet
        open
        onOpenChange={() => {}}
        lang="en"
        title="Balance card"
        filename="balance.png"
        html={'<html><style></style><body><div class="sheet">card</div></body></html>'}
      />,
    );

    await waitFor(() => expect(screen.getByAltText('Balance card')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Share to WhatsApp/ }));
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'balance.png'));
    expect(writeFile).not.toHaveBeenCalled();
    expect(nativeShare).not.toHaveBeenCalled();
  });

  it('shares a cached PNG through Capacitor on native Android and iOS', async () => {
    isNativePlatform.mockReturnValue(true);
    isPluginAvailable.mockReturnValue(true);
    render(
      <CustomerShareSheet
        open
        onOpenChange={() => {}}
        lang="en"
        title="Payment receipt"
        filename="receipt.png"
        html={'<html><style></style><body><div class="sheet">card</div></body></html>'}
      />,
    );

    await waitFor(() => expect(screen.getByAltText('Payment receipt')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Share to WhatsApp/ }));

    await waitFor(() => expect(nativeShare).toHaveBeenCalledWith({
      files: ['file:///cache/share.png'],
      title: 'Payment receipt',
      dialogTitle: 'Payment receipt',
    }));
    expect(writeFile).toHaveBeenCalledWith({
      path: 'receipt.png',
      data: expect.any(String),
      directory: 'CACHE',
    });
    expect(navigator.share).not.toHaveBeenCalled();
    expect(triggerBlobDownload).not.toHaveBeenCalled();
  });
});
