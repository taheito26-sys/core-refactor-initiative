import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/auth-context';
import { supabase } from '@/integrations/supabase/client';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { getNativePlugin, isNativeApp } from '@/platform/runtime';
import { readOAuthCallbackPayload } from '@/features/auth/oauth-callback';

type BrowserPlugin = {
  close?: () => Promise<void>;
};

type AuthSession = Awaited<ReturnType<typeof supabase.auth.getSession>>['data']['session'];

/**
 * OAuthCallbackPage — rendered at /auth/callback after Google OAuth.
 *
 * Supabase routes the user back here with either:
 *   - PKCE flow: ?code=<code>  → must call exchangeCodeForSession()
 *   - Implicit flow: #access_token=... → Supabase JS auto-detects on init
 */
export default function OAuthCallbackPage() {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const redirectedRef = useRef(false);

  useEffect(() => {
    let isMounted = true;

    const finalizeOAuth = async () => {
      const { code, accessToken, refreshToken, providerError, providerErrorDescription } =
        readOAuthCallbackPayload(window.location.search, window.location.hash);

      console.info('[OAuthCallback] Callback route opened', {
        search: window.location.search,
        hasHash: Boolean(window.location.hash),
        hasCode: Boolean(code),
        hasAccessToken: Boolean(accessToken),
        isNative: isNativeApp(),
      });

      if (providerError || providerErrorDescription) {
        const message = providerErrorDescription || providerError || 'Google sign-in was cancelled or rejected.';
        console.error('[OAuthCallback] OAuth provider returned an error', {
          error: providerError,
          errorDescription: providerErrorDescription,
          search: window.location.search,
        });
        toast.error(message);

        if (isMounted && !redirectedRef.current) {
          redirectedRef.current = true;
          navigate('/login', { replace: true });
        }

        return;
      }

      try {
        // Keep credentials out of the address bar while the exchange runs.
        window.history.replaceState({}, document.title, '/auth/callback');

        let session: AuthSession = null;

        if (code) {
          console.info('[OAuthCallback] Exchanging authorization code for session');
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);

          if (error) {
            throw error;
          }
          session = data.session;
        } else if (accessToken && refreshToken) {
          console.info('[OAuthCallback] Restoring session from implicit hash tokens');
          const { data, error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });

          if (error) {
            throw error;
          }
          session = data.session;
        }

        if (!session) {
          const { data, error: sessionError } = await supabase.auth.getSession();
          if (sessionError) {
            throw sessionError;
          }
          session = data.session;
        }

        if (!session?.user) {
          throw new Error('No authenticated session was created after Google sign-in.');
        }

        const browserPlugin = getNativePlugin<BrowserPlugin>('Browser');
        if (isNativeApp() && browserPlugin?.close) {
          await browserPlugin.close();
        }

        // Let guards decide based on role (merchant → /dashboard, customer → /c/home)
        const storedRole = localStorage.getItem('p2p_signup_role');
        const defaultPath = storedRole === 'customer' ? '/c/home' : '/dashboard';
        const returnPath = sessionStorage.getItem('oauth:return-path') || defaultPath;
        sessionStorage.removeItem('oauth:return-path');
        sessionStorage.removeItem('oauth:started-at');

        console.info('[OAuthCallback] Session established', {
          userId: session.user.id,
          email: session.user.email,
          returnPath,
        });
      } catch (err: unknown) {
        const rawMessage = err instanceof Error ? err.message : 'Unable to complete Google sign-in.';
        const message = rawMessage.toLowerCase().includes('state not found or expired')
          ? 'Google sign-in expired on this device. Please try again from the login page.'
          : rawMessage;

        console.error('[OAuthCallback] Failed to finalize Google OAuth session', {
          error: err,
          search: window.location.search,
          hash: window.location.hash,
          startedAt: sessionStorage.getItem('oauth:started-at'),
          returnPath: sessionStorage.getItem('oauth:return-path'),
        });

        toast.error(message);

        if (isMounted && !redirectedRef.current) {
          redirectedRef.current = true;
          navigate('/login', { replace: true });
        }
      }
    };

    void finalizeOAuth();

    return () => {
      isMounted = false;
    };
  }, [navigate]);

  useEffect(() => {
    if (isAuthenticated && !redirectedRef.current) {
      redirectedRef.current = true;
      const storedRole = localStorage.getItem('p2p_signup_role');
      const defaultRoute = storedRole === 'customer' ? '/c/home' : '/dashboard';
      const finalRoute = sessionStorage.getItem('oauth:return-path') || defaultRoute;
      sessionStorage.removeItem('oauth:return-path');
      sessionStorage.removeItem('oauth:started-at');
      console.info('[OAuthCallback] Navigating to authenticated route', { finalRoute });
      navigate(finalRoute, { replace: true });
    }
  }, [isAuthenticated, navigate]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!redirectedRef.current) {
        const message = 'Google sign-in timed out before a session was created.';
        console.error('[OAuthCallback] OAuth callback timed out', {
          search: window.location.search,
          hash: window.location.hash,
        });
        toast.error(message);
        redirectedRef.current = true;
        navigate('/login', { replace: true });
      }
    }, 15_000);
    return () => clearTimeout(timer);
  }, [navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );
}
