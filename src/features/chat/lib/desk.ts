import type { ChatMessage, ChatRoomListItem, ChatRoomType } from '../types';

/** The chips above the desk: every room, or one kind of room. */
export type DeskFilter = 'all' | 'p2p' | 'client' | 'hub';
export type DeskKind = Exclude<DeskFilter, 'all'>;

const KIND: Record<ChatRoomType, DeskKind> = { merchant_private: 'p2p', merchant_client: 'client', merchant_collab: 'hub' };

export const deskKind = (room: Pick<ChatRoomListItem, 'room_type'>): DeskKind => KIND[room.room_type] ?? 'p2p';

/** Who the person on the other side is, shown next to their name above a message. */
export function roleLabel(type: ChatRoomType, isRTL: boolean): string {
  switch (type) {
    case 'merchant_private': return isRTL ? 'طرف P2P' : 'P2P Counterparty';
    case 'merchant_client': return isRTL ? 'عميل' : 'Client';
    case 'merchant_collab': return isRTL ? 'مركز التجار' : 'Hub';
  }
}

interface FilterInput {
  filter: DeskFilter;
  query: string;
  unreadOnly: boolean;
  /** Live unread counts by room id; falls back to the count the server sent. */
  unread: Record<string, number>;
}

const unreadOf = (room: ChatRoomListItem, unread: Record<string, number>) => unread[room.room_id] ?? room.unread_count ?? 0;

/** Rooms for the desk strip: filtered, pinned first, then the most recently active. */
export function filterDeskRooms(rooms: ChatRoomListItem[], { filter, query, unreadOnly, unread }: FilterInput): ChatRoomListItem[] {
  const q = query.trim().toLowerCase();
  return rooms
    .filter(r => !r.is_archived)
    .filter(r => filter === 'all' || deskKind(r) === filter)
    .filter(r => !unreadOnly || unreadOf(r, unread) > 0)
    .filter(r => !q || (r.display_name ?? r.name ?? '').toLowerCase().includes(q) || (r.last_message_preview ?? '').toLowerCase().includes(q))
    .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned) || (Date.parse(b.last_message_at ?? '') || 0) - (Date.parse(a.last_message_at ?? '') || 0));
}

/** Unread totals per chip. The "all" chip carries no badge in the design, so it is left at 0. */
export function unreadByFilter(rooms: ChatRoomListItem[], unread: Record<string, number>): Record<DeskFilter, number> {
  const out: Record<DeskFilter, number> = { all: 0, p2p: 0, client: 0, hub: 0 };
  for (const room of rooms) {
    if (room.is_archived || room.is_muted) continue;
    const n = unreadOf(room, unread);
    if (n > 0) out[deskKind(room)] += n;
  }
  return out;
}

export interface DeskPreview { kind: 'text' | 'voice' | 'photo' | 'file'; text: string }

/** The one-line preview on a desk card. Voice notes and photos get an icon and a short label instead of raw text. */
export function previewOf(preview: string | null | undefined, isRTL: boolean): DeskPreview {
  const raw = (preview ?? '').trim();
  if (!raw) return { kind: 'text', text: '' };
  if (raw.startsWith('🎙')) return { kind: 'voice', text: raw.replace(/^🎙\s*/u, '').trim() || (isRTL ? 'رسالة صوتية' : 'Voice note') };
  if (raw.startsWith('🖼')) return { kind: 'photo', text: isRTL ? 'صورة' : 'Photo' };
  if (raw.startsWith('📎')) return { kind: 'file', text: raw.replace(/^📎\s*/u, '').trim() };
  return { kind: 'text', text: raw };
}

export interface OrderReference {
  reference: string;
  amount: number | null;
  asset: string;
  rate: number | null;
  currency: string;
  side: 'buy' | 'sell' | null;
  status: string | null;
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown) => { const n = typeof v === 'string' ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) ? n : null; };

/** Reads an order card message, accepting the several spellings the order fields have gone by. Returns null when it has no order to show. */
export function readOrderReference(message: Pick<ChatMessage, 'type' | 'metadata'>): OrderReference | null {
  if (message.type !== 'order_card') return null;
  const m = (message.metadata ?? {}) as Record<string, unknown>;
  const reference = text(m.order_ref) ?? text(m.reference) ?? text(m.order_number) ?? text(m.order_id);
  if (!reference) return null;
  const side = String(m.side ?? m.order_type ?? m.offer_type ?? m.direction ?? '').toLowerCase();
  return {
    reference,
    amount: num(m.amount) ?? num(m.usdt_amount),
    asset: text(m.asset) ?? 'USDT',
    rate: num(m.rate) ?? num(m.price) ?? num(m.fx_rate),
    currency: text(m.currency) ?? text(m.fiat_currency) ?? 'QAR',
    side: side === 'buy' || side === 'buying' ? 'buy' : side === 'sell' || side === 'selling' ? 'sell' : null,
    status: text(m.status),
  };
}

/** The newest order the conversation refers to, for the card pinned above the messages. */
export function latestOrderReference(messages: Pick<ChatMessage, 'type' | 'metadata' | 'is_deleted'>[]): OrderReference | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].is_deleted) continue;
    const ref = readOrderReference(messages[i]);
    if (ref) return ref;
  }
  return null;
}

/** "0:42" from a duration in milliseconds. */
export function clock(ms: number | null | undefined): string {
  const total = Math.max(0, Math.round((ms ?? 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
