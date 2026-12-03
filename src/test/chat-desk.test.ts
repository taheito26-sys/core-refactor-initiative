import { describe, expect, it } from 'vitest';
import type { ChatRoomListItem } from '@/features/chat/types';
import { clock, deskKind, filterDeskRooms, latestOrderReference, previewOf, readOrderReference, roleLabel, unreadByFilter } from '@/features/chat/lib/desk';

const room = (id: string, over: Partial<ChatRoomListItem> = {}): ChatRoomListItem => ({
  room_id: id, room_type: 'merchant_private', name: `Room ${id}`, avatar_url: null, is_direct: true, last_message_at: null, last_message_preview: null,
  unread_count: 0, is_muted: false, is_pinned: false, is_archived: false, member_count: 2, other_user_id: null, other_user_metadata: {}, ...over,
});
const base = { filter: 'all' as const, query: '', unreadOnly: false, unread: {} };

describe('desk filters', () => {
  it('maps room types to the chips', () => {
    expect(deskKind(room('a'))).toBe('p2p');
    expect(deskKind(room('b', { room_type: 'merchant_client' }))).toBe('client');
    expect(deskKind(room('c', { room_type: 'merchant_collab' }))).toBe('hub');
  });

  it('puts pinned rooms first, then the most recently active, and hides archived ones', () => {
    const rooms = [
      room('old', { last_message_at: '2026-12-01T10:00:00Z' }),
      room('new', { last_message_at: '2026-12-03T10:00:00Z' }),
      room('pin', { is_pinned: true, last_message_at: '2026-11-01T10:00:00Z' }),
      room('gone', { is_archived: true }),
    ];
    expect(filterDeskRooms(rooms, base).map(r => r.room_id)).toEqual(['pin', 'new', 'old']);
  });

  it('filters by chip, by search text and by unread', () => {
    const rooms = [room('a', { name: 'Zack', last_message_preview: 'Hey, 4,300 USDT' }), room('b', { room_type: 'merchant_client', name: 'Acme' }), room('c', { room_type: 'merchant_collab', name: 'Hub' })];
    expect(filterDeskRooms(rooms, { ...base, filter: 'client' }).map(r => r.room_id)).toEqual(['b']);
    expect(filterDeskRooms(rooms, { ...base, query: 'usdt' }).map(r => r.room_id)).toEqual(['a']);
    expect(filterDeskRooms(rooms, { ...base, query: 'ZACK' }).map(r => r.room_id)).toEqual(['a']);
    expect(filterDeskRooms(rooms, { ...base, unreadOnly: true, unread: { c: 3 } }).map(r => r.room_id)).toEqual(['c']);
  });

  it('counts unread per chip from the live counts, skipping muted and archived rooms', () => {
    const rooms = [room('a', { unread_count: 1 }), room('b', { room_type: 'merchant_client' }), room('c', { room_type: 'merchant_collab', is_muted: true }), room('d', { is_archived: true, unread_count: 9 })];
    expect(unreadByFilter(rooms, { a: 2, b: 2, c: 5 })).toEqual({ all: 0, p2p: 2, client: 2, hub: 0 });
  });
});

describe('desk card preview', () => {
  it('shows voice notes and photos with a short label', () => {
    expect(previewOf('🎙 Voice message', false)).toEqual({ kind: 'voice', text: 'Voice message' });
    expect(previewOf('🎙', true)).toEqual({ kind: 'voice', text: 'رسالة صوتية' });
    expect(previewOf('🖼 IMG_1.jpg', false)).toEqual({ kind: 'photo', text: 'Photo' });
    expect(previewOf('📎 invoice.pdf', false)).toEqual({ kind: 'file', text: 'invoice.pdf' });
    expect(previewOf('Hey there', false)).toEqual({ kind: 'text', text: 'Hey there' });
    expect(previewOf(null, false)).toEqual({ kind: 'text', text: '' });
  });
  it('labels who is on the other side', () => {
    expect(roleLabel('merchant_private', false)).toBe('P2P Counterparty');
    expect(roleLabel('merchant_client', false)).toBe('Client');
  });
  it('formats a voice note length', () => { expect(clock(42000)).toBe('0:42'); expect(clock(125400)).toBe('2:05'); expect(clock(undefined)).toBe('0:00'); });
});

describe('order reference card', () => {
  const card = (metadata: Record<string, unknown>, type = 'order_card' as const) => ({ type, metadata, is_deleted: false });
  it('reads the order from a message, whatever the fields are called', () => {
    expect(readOrderReference(card({ order_ref: '#RS29384', amount: '4300', price: 3.64, side: 'Buying', status: 'In Progress' }))).toEqual({
      reference: '#RS29384', amount: 4300, asset: 'USDT', rate: 3.64, currency: 'QAR', side: 'buy', status: 'In Progress',
    });
    expect(readOrderReference(card({ order_id: 'abc', usdt_amount: 10, fx_rate: 3.6, order_type: 'sell' }))).toMatchObject({ reference: 'abc', amount: 10, rate: 3.6, side: 'sell' });
  });
  it('ignores other message types and cards with no order', () => {
    expect(readOrderReference(card({ order_ref: 'x' }, 'text' as never))).toBeNull();
    expect(readOrderReference(card({ amount: 5 }))).toBeNull();
  });
  it('uses the newest order, skipping deleted ones', () => {
    const msgs = [card({ order_ref: 'OLD' }), card({ order_ref: 'NEW' }), { ...card({ order_ref: 'DELETED' }), is_deleted: true }];
    expect(latestOrderReference(msgs)?.reference).toBe('NEW');
    expect(latestOrderReference([])).toBeNull();
  });
});
