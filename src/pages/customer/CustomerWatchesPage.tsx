import { useNavigate } from 'react-router-dom';
import { useTheme } from '@/lib/theme-context';
import { useNotifications } from '@/hooks/useNotifications';
import { useIsMobile } from '@/hooks/use-mobile';
import WatchInventoryPage from '@/features/watches/WatchInventoryPage';

export default function CustomerWatchesPage() {
  const navigate = useNavigate();
  const { update } = useTheme();
  const { unreadCount } = useNotifications();
  const mobile = useIsMobile();
  return (
    <WatchInventoryPage
      controls={
        mobile
          ? {
              onBell: () => navigate('/c/notifications'),
              onLanguage: (language) => update({ language }),
              unreadCount,
            }
          : undefined
      }
    />
  );
}
