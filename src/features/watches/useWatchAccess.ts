import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/auth-context';
import { supabase } from '@/integrations/supabase/client';

// Authority is the server-issued grant on an active connection, never user metadata.
export function useWatchAccess() {
  const { userId, customerProfile, profile, isLoading } = useAuth();
  const eligible = !!(
    userId &&
    customerProfile?.user_id === userId &&
    profile?.user_id === userId &&
    profile.status === 'approved' &&
    profile.role === 'customer'
  );
  const query = useQuery({
    queryKey: ['watch-portal-merchant', userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('watch_portal_merchant' as never);
      if (error) throw error;
      return typeof data === 'string' ? (data as string) : null;
    },
    enabled: eligible && !isLoading,
    retry: 1,
    gcTime: 0,
    staleTime: 10000,
    refetchInterval: 30000,
    refetchOnWindowFocus: 'always',
  });
  return {
    merchantId: eligible && !isLoading && query.isSuccess ? query.data : null,
    checking: isLoading || (eligible && query.isPending),
    failed: eligible && query.isError,
    retry: query.refetch,
  };
}
