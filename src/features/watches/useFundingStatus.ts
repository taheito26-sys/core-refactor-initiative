import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/auth-context';
import { readFunding } from './watch-funding';

export function useFundingStatus(merchantId: string | null) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['funding-status', userId, merchantId], queryFn: readFunding,
    enabled: !!merchantId, gcTime: 0, retry: 1, refetchInterval: 30000,
  });
}
