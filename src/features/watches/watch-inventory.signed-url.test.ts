import { describe, expect, it, vi } from 'vitest';

const createSignedUrl = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { storage: { from: vi.fn(() => ({ createSignedUrl })) } },
}));

describe('createWatchDocumentDownloadUrl', () => {
  it('requests a five-minute signed URL for the private watch bucket', async () => {
    createSignedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://signed.example/document' }, error: null });
    const { createWatchDocumentDownloadUrl } = await import('./watch-inventory');

    await expect(createWatchDocumentDownloadUrl('user/watch/document.pdf')).resolves.toBe('https://signed.example/document');
    expect(createSignedUrl).toHaveBeenCalledWith('user/watch/document.pdf', 300);
  });

  it('rejects when Supabase does not return a signed URL', async () => {
    createSignedUrl.mockResolvedValueOnce({ data: null, error: null });
    const { createWatchDocumentDownloadUrl } = await import('./watch-inventory');

    await expect(createWatchDocumentDownloadUrl('user/watch/missing.pdf')).rejects.toThrow('Could not create document link.');
  });
});
