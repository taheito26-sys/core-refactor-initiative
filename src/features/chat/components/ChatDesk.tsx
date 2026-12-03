import { MoreHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { presenceOf, useChatStore } from '@/lib/chat-store';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { ChatRoomListItem } from '../types';
import { resolveRoomDisplayName } from '../lib/identity';

function NameChip({ room, active, unread, onSelect }: { room: ChatRoomListItem; active: boolean; unread: number; onSelect: () => void }) {
  const presence = useChatStore(presenceOf(room.other_user_id ?? ''));
  const online = !!room.other_user_id && presence === 'online';
  const name = resolveRoomDisplayName(room);
  return (
    <button type="button" className={cn('chat-desk-name', active && 'is-active')} aria-pressed={active} onClick={onSelect}>
      {online && <i className="chat-desk-name-dot" aria-hidden="true" />}
      <span>{name}</span>
      {unread > 0 && <b className="chat-desk-name-unread" aria-label={`${unread}`}>{unread > 99 ? '99+' : unread}</b>}
    </button>
  );
}

interface NamesProps {
  rooms: ChatRoomListItem[];
  activeRoomId: string | null;
  unreadCounts: Record<string, number>;
  isRTL: boolean;
  isLoading: boolean;
  onSelect: (roomId: string) => void;
  onNewChat: () => void;
  onPrivacy: () => void;
}

/** One slim row: tap a name to open that conversation. Everything else is left to the thread. */
export function ChatDeskNames({ rooms, activeRoomId, unreadCounts, isRTL, isLoading, onSelect, onNewChat, onPrivacy }: NamesProps) {
  const tx = (en: string, ar: string) => (isRTL ? ar : en);
  return (
    <nav className="chat-desk-names" aria-label={tx('Conversations', 'المحادثات')}>
      <div className="chat-desk-names-scroll">
        {rooms.length
          ? rooms.map(room => <NameChip key={room.room_id} room={room} active={room.room_id === activeRoomId} unread={unreadCounts[room.room_id] ?? room.unread_count ?? 0} onSelect={() => onSelect(room.room_id)} />)
          : <span className="chat-desk-empty">{isLoading ? tx('Loading…', 'جارٍ التحميل…') : tx('No conversations', 'لا توجد محادثات')}</span>}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" className="chat-desk-more" aria-label={tx('More', 'المزيد')}><MoreHorizontal /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onNewChat}>{tx('New conversation', 'محادثة جديدة')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onPrivacy}>{tx('Privacy & security', 'الخصوصية والأمان')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
}
