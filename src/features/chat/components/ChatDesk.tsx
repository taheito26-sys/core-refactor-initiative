import { Filter, Lock, Mic, MoreHorizontal, Pin, Search, ShieldCheck, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { presenceOf, useChatStore } from '@/lib/chat-store';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { ChatRoomListItem } from '../types';
import { resolveRoomDisplayName } from '../lib/identity';
import { previewOf, roleLabel, type DeskFilter } from '../lib/desk';

/** The Raseed mark: an R cut by a diagonal, drawn in the current text colour. */
function RaseedMark() {
  return (
    <svg className="chat-desk-mark" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 27V5h10a6.5 6.5 0 0 1 0 13H7" />
      <path d="M15 18l9 9" />
      <path d="M11 11h6" opacity=".55" />
    </svg>
  );
}

interface HeaderProps {
  isRTL: boolean;
  searchOpen: boolean;
  query: string;
  unreadOnly: boolean;
  onToggleSearch: () => void;
  onQuery: (value: string) => void;
  onToggleUnread: () => void;
  onNewChat: () => void;
  onPrivacy: () => void;
}

export function ChatDeskHeader({ isRTL, searchOpen, query, unreadOnly, onToggleSearch, onQuery, onToggleUnread, onNewChat, onPrivacy }: HeaderProps) {
  const tx = (en: string, ar: string) => (isRTL ? ar : en);
  return (
    <header className="chat-desk-header">
      <div className="chat-desk-brand">
        <RaseedMark />
        <h1>Raseed</h1>
        <span className="chat-desk-e2e"><ShieldCheck aria-hidden="true" />{tx('End-to-End Encrypted', 'مشفّر من طرف إلى طرف')}</span>
      </div>
      <div className="chat-desk-tools">
        <button type="button" aria-label={tx('Search conversations', 'بحث في المحادثات')} aria-pressed={searchOpen} onClick={onToggleSearch}><Search /></button>
        <button type="button" aria-label={tx('Show unread only', 'غير المقروءة فقط')} aria-pressed={unreadOnly} className={cn(unreadOnly && 'is-on')} onClick={onToggleUnread}><Filter /></button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" aria-label={tx('More', 'المزيد')}><MoreHorizontal /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onNewChat}>{tx('New conversation', 'محادثة جديدة')}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onPrivacy}>{tx('Privacy & security', 'الخصوصية والأمان')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {searchOpen && (
        <label className="chat-desk-search">
          <Search aria-hidden="true" />
          <input autoFocus type="search" value={query} onChange={e => onQuery(e.target.value)} placeholder={tx('Search conversations…', 'ابحث في المحادثات…')} aria-label={tx('Search conversations', 'بحث في المحادثات')} />
          {query && <button type="button" aria-label={tx('Clear', 'مسح')} onClick={() => onQuery('')}><X /></button>}
        </label>
      )}
    </header>
  );
}

interface ChipsProps {
  isRTL: boolean;
  value: DeskFilter;
  unread: Record<DeskFilter, number>;
  onChange: (value: DeskFilter) => void;
}

export function ChatDeskChips({ isRTL, value, unread, onChange }: ChipsProps) {
  const chips: { id: DeskFilter; label: string }[] = [
    { id: 'all', label: isRTL ? 'الكل' : 'All' },
    { id: 'p2p', label: 'P2P' },
    { id: 'client', label: isRTL ? 'العملاء' : 'Client' },
    { id: 'hub', label: isRTL ? 'المركز' : 'Hub' },
  ];
  return (
    <nav className="chat-desk-chips" aria-label={isRTL ? 'تصفية المحادثات' : 'Filter conversations'}>
      {chips.map(chip => (
        <button key={chip.id} type="button" className={cn('chat-desk-chip', value === chip.id && 'is-active')} aria-pressed={value === chip.id} onClick={() => onChange(chip.id)}>
          {chip.label}
          {unread[chip.id] > 0 && <span className={cn('chat-desk-chip-badge', chip.id === 'hub' && 'is-hub')}>{unread[chip.id] > 99 ? '99+' : unread[chip.id]}</span>}
        </button>
      ))}
    </nav>
  );
}

function DeskCard({ room, active, unread, isRTL, onSelect }: { room: ChatRoomListItem; active: boolean; unread: number; isRTL: boolean; onSelect: () => void }) {
  const presence = useChatStore(presenceOf(room.other_user_id ?? ''));
  const online = !!room.other_user_id && presence === 'online';
  const preview = previewOf(room.last_message_preview, isRTL);
  const time = room.last_message_at ? new Date(room.last_message_at).toLocaleTimeString(isRTL ? 'ar-QA' : 'en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const name = resolveRoomDisplayName(room);
  return (
    <button type="button" className={cn('chat-desk-card', active && 'is-active')} aria-pressed={active} aria-label={name} onClick={onSelect}>
      <span className="chat-desk-card-top">
        <b>{name}</b>
        {room.other_user_id && <span className={cn('chat-desk-presence', online && 'is-online')}><i aria-hidden="true" />{online ? (isRTL ? 'متصل' : 'Online') : (isRTL ? 'غير متصل' : 'Offline')}</span>}
      </span>
      <span className="chat-desk-card-role">
        <span>{roleLabel(room.room_type, isRTL)}</span>
        {room.is_pinned && <Pin aria-label={isRTL ? 'مثبّتة' : 'Pinned'} />}
        {unread > 0 && <span className="chat-desk-unread" aria-label={`${unread}`}>{unread > 99 ? '99+' : unread}</span>}
      </span>
      <span className="chat-desk-card-preview">
        {preview.kind === 'voice' ? <Mic aria-hidden="true" /> : <Lock aria-hidden="true" className="is-lock" />}
        <span className="chat-desk-card-text">{preview.text || (isRTL ? 'لا توجد رسائل بعد' : 'No messages yet')}</span>
        <time>{time}</time>
      </span>
    </button>
  );
}

interface DeskProps {
  rooms: ChatRoomListItem[];
  activeRoomId: string | null;
  unreadCounts: Record<string, number>;
  isRTL: boolean;
  isLoading: boolean;
  onSelect: (roomId: string) => void;
}

export function PinnedDesk({ rooms, activeRoomId, unreadCounts, isRTL, isLoading, onSelect }: DeskProps) {
  const allPinned = rooms.length > 0 && rooms.every(r => r.is_pinned);
  return (
    <section className="chat-desk-strip" aria-label={isRTL ? 'المحادثات' : 'Conversations'}>
      <h2>{allPinned ? (isRTL ? 'المكتب المثبّت' : 'Pinned Desk') : (isRTL ? 'المحادثات' : 'Conversations')}</h2>
      {rooms.length ? (
        <div className="chat-desk-cards" role="list">
          {rooms.map(room => <div role="listitem" key={room.room_id}><DeskCard room={room} active={room.room_id === activeRoomId} unread={unreadCounts[room.room_id] ?? room.unread_count ?? 0} isRTL={isRTL} onSelect={() => onSelect(room.room_id)} /></div>)}
        </div>
      ) : <p className="chat-desk-empty">{isLoading ? (isRTL ? 'جارٍ التحميل…' : 'Loading…') : (isRTL ? 'لا توجد محادثات' : 'No conversations')}</p>}
    </section>
  );
}
