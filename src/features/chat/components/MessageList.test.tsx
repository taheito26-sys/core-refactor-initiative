import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { ThemeProvider } from '@/lib/theme-context';
import type { ChatMessage } from '../types';
import { MessageList } from './MessageList';

const content = 'قاروره كبيره لو عندك';

beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = () => {};
});

const message: ChatMessage = {
  id: 'message-arabic-1',
  room_id: 'room-1',
  sender_id: 'me-1',
  sender_name: 'Merchant',
  type: 'text',
  content,
  metadata: {},
  reply_to_id: null,
  forwarded_from_id: null,
  client_nonce: null,
  is_edited: false,
  edited_at: null,
  is_deleted: false,
  deleted_at: null,
  deleted_by: null,
  deleted_for_sender: false,
  expires_at: null,
  view_once: false,
  viewed_by: [],
  watermark_text: null,
  created_at: '2026-12-04T16:00:00.000Z',
  updated_at: '2026-12-04T16:00:00.000Z',
  receipt_status: 'sent',
  reactions: [],
};

describe('MessageList', () => {
  it('keeps the complete Arabic message in the production bubble content region', () => {
    render(
      <ThemeProvider>
        <div dir="rtl" className="chat-desk">
          <MessageList
            messages={[message]}
            meId="me-1"
            isLoading={false}
            roomType="merchant_private"
            watermarkEnabled={false}
            onReact={() => {}}
            onEdit={() => {}}
            onDelete={() => {}}
          />
        </div>
      </ThemeProvider>,
    );

    expect(screen.getByText(content)).toBeInTheDocument();
    expect(document.querySelector('.chat-bubble-content')?.textContent).toContain(content);
  });
});
