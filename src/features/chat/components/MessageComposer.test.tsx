import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MessageComposer } from './MessageComposer';

vi.mock('@/features/auth/auth-context', () => ({
  useAuth: () => ({ userId: 'merchant-1' }),
}));

vi.mock('@/lib/theme-context', () => ({
  useTheme: () => ({ settings: { language: 'ar' } }),
}));

vi.mock('../api/chat', () => ({
  uploadAttachment: vi.fn(),
  validateAttachment: () => ({ ok: true }),
}));

vi.mock('../lib/privacy-engine', () => ({
  validateFileUpload: () => ({ ok: true }),
}));

describe('MessageComposer', () => {
  it('preserves a complete Arabic IME draft and sends it once', () => {
    const onSend = vi.fn();
    const phrase = 'قاروره كبيره لو عندك';

    render(
      <MessageComposer
        roomId="room-1"
        roomType="merchant_private"
        roomPolicy={null}
        onSend={onSend}
        onTyping={() => {}}
        meId="merchant-1"
      />,
    );

    const textarea = screen.getByPlaceholderText('رسالة مشفّرة…');
    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: phrase } });
    fireEvent.compositionEnd(textarea);
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith(phrase, expect.any(Object));
    expect(textarea).toHaveValue('');
  });

  it('does not send Enter while Arabic IME composition is active', () => {
    const onSend = vi.fn();

    render(
      <MessageComposer
        roomId="room-1"
        roomType="merchant_private"
        roomPolicy={null}
        onSend={onSend}
        onTyping={() => {}}
        meId="merchant-1"
      />,
    );

    const textarea = screen.getByPlaceholderText('رسالة مشفّرة…');
    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: 'مرحبا' } });
    fireEvent.keyDown(textarea, { key: 'Enter', keyCode: 229 });

    expect(onSend).not.toHaveBeenCalled();
  });
});
