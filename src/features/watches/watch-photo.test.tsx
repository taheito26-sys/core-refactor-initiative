import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import { thumbnailUrl } from './watch-photo';
import { WatchPhoto } from './WatchPhoto';

describe('watch photos', () => {
  it('turns a Commons original into a 1200px thumbnail', () => {
    expect(thumbnailUrl('https://upload.wikimedia.org/wikipedia/commons/a/ab/Rolex.jpg')).toBe(
      'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Rolex.jpg/1200px-Rolex.jpg',
    );
    expect(thumbnailUrl('/watch-photos/x.jpg')).toBe('/watch-photos/x.jpg');
    expect(thumbnailUrl(null)).toBeNull();
  });

  it('falls back to the bundled photo, then to an icon when everything fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    render(<WatchPhoto item={{ brand: 'Rolex', model: 'Cosmograph Daytona', photo_url: 'https://example.com/broken.jpg' }} />);
    const first = screen.getByRole('img') as HTMLImageElement;
    expect(first.src).toContain('example.com/broken.jpg');
    fireEvent.error(first);
    const second = screen.getByRole('img') as HTMLImageElement;
    expect(second.src).toContain('/watch-photos/rolex-daytona-panda.jpg');
    fireEvent.error(second);
    await waitFor(() => expect(screen.getByRole('img').tagName).toBe('SPAN'));
  });
});
