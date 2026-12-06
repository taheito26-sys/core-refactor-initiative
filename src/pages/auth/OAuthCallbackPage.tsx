import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/auth-context';
import { supabase } from '@/integrations/supabase/client';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { getNativePlugin, isNativeApp } from '@/platform/runtime';
import { readOAuthCallbackPayload } from '@/features/auth/oauth-callback';
import { NATIVE_APP_SCHEME, NATIVE_OAUTH_CALLBACK_HOST } from '@/features/auth/auth-redirects';

type BrowserPlugin = {
  close?: () => Promise<void>;
};

type AuthSession = Awaited<ReturnType<typeof supabase.auth.getSession>>['data']['session'];

/**
 * Whether this browser started a PKCE sign-in itself. When the callback
 * arrives from the app's sign-in, the verifier lives in the app, not here.
 */
function hasPkceVerifier(): boolean {
  try {
    const ref = import.meta.env.VITE_SUPABASE_PROJECT_ID;
    if (!ref) return true;
    const prefix = `sb-${ref}-auth-token`;
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(prefix) && key.includes('code-verifier')) return true;
    }
  } catch {
    return true;
  }
  return false;
}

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
  const [handoffUrl, setHandoffUrl] = useState<string | null>(null);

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

      // The app's sign-in came back through the browser (the phone did not
      // hand the App Link back). The code can only be exchanged where the
      // PKCE verifier lives, so forward it to the app instead of failing.
      if (code && !isNativeApp() && !hasPkceVerifier()) {
        const schemeUrl = `${NATIVE_APP_SCHEME}://${NATIVE_OAUTH_CALLBACK_HOST}${window.location.search}${window.location.hash}`;
        console.info('[OAuthCallback] No PKCE verifier in this browser; offering app handoff');
        redirectedRef.current = true;
        if (isMounted) setHandoffUrl(schemeUrl);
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

  if (handoffUrl) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-border/60 bg-card p-6 text-center shadow-sm">
          <h1 className="text-lg font-bold text-foreground">Finish signing in</h1>
          <p className="text-sm text-muted-foreground">
            Google sign-in is ready. Open the Raseed app to complete it.
          </p>
          <a
            href={handoffUrl}
            className="block rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground"
          >
            Open Raseed app
          </a>
          <p className="text-xs text-muted-foreground">
            If nothing happens, go back to the app and try signing in again.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );
}
