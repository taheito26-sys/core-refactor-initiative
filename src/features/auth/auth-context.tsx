import { withAuthDeadline, profileReadFailure } from './auth-request';
import { clearPersistedSession, isRejectedSession } from './session-rejection';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { claimLocalScope, releaseLocalScope } from '@/lib/session-scope';
import { resetTrackerSyncSession } from '@/lib/tracker-sync';
import type { User, Session } from '@supabase/supabase-js';
import {
  getAuthFlowContext,
  isNativeRuntime,
} from '@/features/auth/auth-redirects';
import { getNativePlugin, isNativeApp } from '@/platform/runtime';
import { startAppActivityTracking } from '@/lib/app-activity';
import { unregisterPushDevicesOnSignOut } from '@/lib/push-cleanup';
import { isNativeBiometricUnlockEnabled } from '@/platform/native-biometrics';
import {
  clearNativeRefreshCredential,
  hasNativeRefreshCredential,
} from '@/platform/native-keychain';
import {
  rememberFaceIdCredential,
  signOutLocallyKeepingFaceId,
} from '@/features/auth/native-faceid-signin';

export interface Profile {
  id: string;
  user_id: string;
  email: string;
  status: string;
  role: string;
  approved_at: string | null;
  approved_by: string | null;
  rejection_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface CustomerProfile {
  id: string;
  user_id: string;
  display_name: string;
  display_name_ar: string | null;
  phone: string | null;
  region: string | null;
  country: string | null;
  preferred_currency: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface MerchantProfile {
  id: string;
  user_id: string;
  merchant_id: string;
  nickname: string;
  display_name: string;
  bio: string | null;
  region: string | null;
  default_currency: string;
  merchant_code: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

type BrowserPlugin = {
  open?: (options: { url: string }) => Promise<void>;
};

interface AuthState {
  isLoading: boolean;
  isAuthenticated: boolean;
  user: User | null;
  session: Session | null;
  userId: string | null;
  email: string | null;
  profile: Profile | null;
  merchantProfile: MerchantProfile | null;
  customerProfile: CustomerProfile | null;
  login: (email: string, password: string) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  signup: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  devLogin: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isLoading, setIsLoading] = useState(true);
  const profilesLoadedRef = useRef(false);
  const appActivityStopRef = useRef<(() => void) | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [merchantProfile, setMerchantProfile] = useState<MerchantProfile | null>(null);
  const [customerProfile, setCustomerProfile] = useState<CustomerProfile | null>(null);
  // What is already known, so a failed re-read never turns a known profile into "none".
  const knownRef = useRef<{ profile: boolean; merchant: boolean; customer: boolean }>({ profile: false, merchant: false, customer: false });
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadAttemptsRef = useRef(0);
  const knownUserRef = useRef<string | null>(null);

  const fetchUserProfiles = useCallback(async (currentUserId?: string | null, retries = 2) => {
    const resolvedUserId = currentUserId ?? (await supabase.auth.getUser()).data.user?.id ?? null;

    if (!resolvedUserId) {
      setProfile(null);
      setMerchantProfile(null);
      setCustomerProfile(null);
      knownRef.current = { profile: false, merchant: false, customer: false };
      return;
    }

    // A different account starts with nothing known.
    if (knownUserRef.current !== resolvedUserId) {
      knownUserRef.current = resolvedUserId;
      knownRef.current = { profile: false, merchant: false, customer: false };
    }

    for (let attempt = 0; attempt <= retries; attempt++) {
      const [profileRes, merchantRes, customerRes] = await Promise.all([
        withAuthDeadline(supabase
          .from('profiles')
          .select('*')
          .eq('user_id', resolvedUserId)
          .maybeSingle()).catch(profileReadFailure),
        withAuthDeadline(supabase
          .from('merchant_profiles')
          .select('*')
          .eq('user_id', resolvedUserId)
          .maybeSingle()).catch(profileReadFailure),
        withAuthDeadline(supabase
          .from('customer_profiles')
          .select('*')
          .eq('user_id', resolvedUserId)
          .maybeSingle()).catch(profileReadFailure),
      ]);

      const hasError = profileRes.error || merchantRes.error || customerRes.error;

      if (hasError && attempt < retries) {
        console.warn(`[Auth] Profile load attempt ${attempt + 1} failed, retrying...`, {
          profileErr: profileRes.error?.message,
          merchantErr: merchantRes.error?.message,
          customerErr: customerRes.error?.message,
        });
        // This retries against our own Supabase project, not a rate-limited
        // external API — a transient failure here (connection-pool hiccup,
        // brief network blip) typically clears in well under a second, so a
        // 1s/2s backoff was adding up to ~3s of blocked spinner on top of
        // every sign-in that hit one. 300ms/600ms keeps the same safety net
        // at a fraction of the worst-case wait.
        await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
        continue;
      }

      // Ensure customer profile exists (auto-create if needed) -- only for a
      // customer-role account. Doing it for everyone gave every merchant a
      // customer profile, and a brand-new merchant (no merchant profile yet)
      // was then routed into the customer portal instead of onboarding.
      const isCustomerAccount = (profileRes.data as { role?: string } | null)?.role === 'customer';
      let ensuredCustomerProfile: CustomerProfile | null = null;
      if (!customerRes.data && !customerRes.error && !merchantRes.data && isCustomerAccount) {
        try {
          const { data: ensuredProfile, error: ensureErr } = await withAuthDeadline(supabase
            .rpc('ensure_customer_profile', { p_user_id: resolvedUserId }));
          if (ensureErr) {
            console.warn('[Auth] Failed to ensure customer profile:', ensureErr);
          } else {
            ensuredCustomerProfile = ensuredProfile as CustomerProfile | null;
          }
        } catch (e) {
          console.warn('[Auth] Exception ensuring customer profile:', e);
        }
      }

      // Apply only what was actually read. A query that errored says nothing about whether the
      // profile exists, so it must not overwrite a profile already known with "none" (that sent
      // established merchants back to the onboarding form after a hiccup on one request).
      if (!profileRes.error) { setProfile(profileRes.data as Profile | null); knownRef.current.profile = !!profileRes.data; }
      if (!merchantRes.error) { setMerchantProfile(merchantRes.data as MerchantProfile | null); knownRef.current.merchant = !!merchantRes.data; }
      if (!customerRes.error) {
        setCustomerProfile((customerRes.data as CustomerProfile | null) ?? ensuredCustomerProfile);
        knownRef.current.customer = !!(customerRes.data ?? ensuredCustomerProfile);
      }

      // Not knowing is not the same as "no profile": if a merchant or customer lookup failed and nothing
      // is known yet, report it unresolved so the guard keeps waiting instead of redirecting to onboarding.
      const profileUnknown = !!profileRes.error && !knownRef.current.profile;
      const merchantUnknown = !!merchantRes.error && !knownRef.current.merchant;
      const customerUnknown = !!customerRes.error && !knownRef.current.customer;
      if (hasError && (profileUnknown || (merchantUnknown && !knownRef.current.customer) || (customerUnknown && !knownRef.current.merchant))) {
        // A session the server rejects cannot be fixed by retrying: every read
        // fails the same way and the app would sit on its loading screen until
        // the user reinstalls. Hand it back as an auth failure so the stored
        // session is dropped and the login screen takes over.
        if (isRejectedSession([profileRes.error, merchantRes.error, customerRes.error])) {
          console.warn('[Auth] Stored session was rejected by the server — returning to sign-in');
          return 'auth_failed' as const;
        }
        console.error('[Auth] Profile lookup unresolved after retries — waiting instead of redirecting');
        return 'all_failed' as const;
      }
      return 'ok' as const;
    }
    return 'ok' as const;
  }, []);

  // Auth can emit overlapping sign-in events. Share only pending reads, never a completed profile response.
  const pendingProfilesRef = useRef(new Map<string, ReturnType<typeof fetchUserProfiles>>());
  const loadUserProfiles = useCallback(async (currentUserId?: string | null) => {
    const resolvedUserId = currentUserId ?? (await supabase.auth.getUser()).data.user?.id;
    if (!resolvedUserId) return fetchUserProfiles(null);
    const pending = pendingProfilesRef.current.get(resolvedUserId);
    if (pending) return pending;
    const request = fetchUserProfiles(resolvedUserId);
    pendingProfilesRef.current.set(resolvedUserId, request);
    try {
      return await request;
    } finally {
      pendingProfilesRef.current.delete(resolvedUserId);
    }
  }, [fetchUserProfiles]);

  const refreshProfile = useCallback(async () => {
    await loadUserProfiles();
  }, [loadUserProfiles]);

  useEffect(() => {
    let isMounted = true;

    const syncAuthState = async (newSession: Session | null, isInitial = false) => {
      if (!isMounted) return;

      // Handle Dev Mode Bypass — only when explicitly enabled AND there is no real session
      if (!newSession && localStorage.getItem('p2p_dev_mode') === 'true') {
        const mockUser: User = {
          id: '00000000-0000-0000-0000-000000000000',
          email: 'dev@local.test',
          app_metadata: {},
          user_metadata: { full_name: 'Dev Admin' },
          aud: 'authenticated',
          created_at: new Date().toISOString(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;

        const mockSession: Session = {
          access_token: 'mock-access-token',
          user: mockUser,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;

        const mockProfile: Profile = {
          id: 'dev-profile-123',
          user_id: mockUser.id,
          email: mockUser.email!,
          status: 'approved',
          approved_at: new Date().toISOString(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;

        const mockMerchant: MerchantProfile = {
          id: 'dev-merchant-123',
          user_id: mockUser.id,
          merchant_id: 'M-TEST-001',
          nickname: 'Alpha',
          display_name: 'Alpha Merchant (DEV)',
          status: 'active',
          default_currency: 'USDT',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;

        setSession(mockSession);
        setUser(mockUser);
        setProfile(mockProfile);
        setMerchantProfile(mockMerchant);
        setCustomerProfile(null);
        setIsLoading(false);
        return;
      }

      setSession(newSession);
      setUser(newSession?.user ?? null);

      if (newSession?.user) {
        // Keep the Keychain copy aligned with Supabase's rotating refresh
        // token, so Face ID can sign this account back in after a sign-out.
        void rememberFaceIdCredential(newSession);

        // Hand the device-local tracker caches to this user before anything
        // reads them. A different account's cached state is wiped here, so it
        // can neither be shown to this user nor merged into their snapshot.
        if (claimLocalScope(newSession.user.id)) {
          resetTrackerSyncSession();
        }

        // Only show loading spinner on the very first load —
        // subsequent token refreshes keep existing profile data visible.
        if (!profilesLoadedRef.current) {
          setIsLoading(true);
        }
        const result = await loadUserProfiles(newSession.user.id);
        if (isMounted) {
          // The server refused this session. Retrying the same token cannot
          // succeed, so end it here and let the login screen take over instead
          // of leaving the app on its loading screen indefinitely.
          if (result === 'auth_failed' && !profilesLoadedRef.current) {
            clearPersistedSession();
            void supabase.auth.stopAutoRefresh().catch(() => undefined);
            setSession(null);
            setUser(null);
            setProfile(null);
            setMerchantProfile(null);
            setCustomerProfile(null);
            knownRef.current = { profile: false, merchant: false, customer: false };
            setIsLoading(false);
            return;
          }
          // If all profile queries failed, keep isLoading true to prevent
          // ProfileGuard from falsely redirecting to onboarding
          if (result === 'all_failed' && !profilesLoadedRef.current) {
            // Keep waiting (spinner) and try again with a growing pause, instead of guessing.
            reloadAttemptsRef.current += 1;
            const delay = Math.min(1500 * reloadAttemptsRef.current, 15000);
            if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
            reloadTimerRef.current = setTimeout(() => { void syncAuthState(newSession); }, delay);
            return;
          }
          reloadAttemptsRef.current = 0;
          profilesLoadedRef.current = true;
        }
      } else {
        setProfile(null);
        setMerchantProfile(null);
        setCustomerProfile(null);
        if (isMounted) profilesLoadedRef.current = false;
      }

      if (isMounted) {
        setIsLoading(false);
      }
    };

    // Use ONLY onAuthStateChange — it fires INITIAL_SESSION on mount.
    // Calling getSession() in parallel causes the "lock stolen" race.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, newSession) => {
        void syncAuthState(newSession, _event === 'INITIAL_SESSION');
      }
    );

    return () => {
      isMounted = false;
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      subscription.unsubscribe();
    };
  }, [loadUserProfiles]);

  useEffect(() => {
    appActivityStopRef.current?.();
    appActivityStopRef.current = null;

    if (!user?.id) return;

    const isDevUser = user.id === '00000000-0000-0000-0000-000000000000';
    if (isDevUser) return;

    appActivityStopRef.current = startAppActivityTracking(user.id);

    return () => {
      appActivityStopRef.current?.();
      appActivityStopRef.current = null;
    };
  }, [user?.id]);

  const login = useCallback(async (email: string, password: string) => {
    console.info('[Auth] Starting password login', { email: email.trim().toLowerCase() });

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });

    if (error) throw error;

    console.info('[Auth] Password login session request completed');
  }, []);

  const loginWithGoogle = useCallback(async () => {
    const flowContext = getAuthFlowContext();
    const useNativeBrowser = isNativeRuntime();

    console.info('[Auth] Starting Google OAuth with Supabase', {
      runtime: flowContext.runtime,
      redirectTo: flowContext.oauthRedirectTo,
      returnPath: window.location.pathname + window.location.search,
      useNativeBrowser,
    });

    if (import.meta.env.DEV) {
      console.info('[Auth][DEV] Active Supabase URL:', import.meta.env.VITE_SUPABASE_URL);
      console.info('[Auth][DEV] Active Project ID:', import.meta.env.VITE_SUPABASE_PROJECT_ID);
    }

    sessionStorage.setItem('oauth:return-path', window.location.pathname + window.location.search);
    sessionStorage.setItem('oauth:started-at', String(Date.now()));

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: flowContext.oauthRedirectTo,
        skipBrowserRedirect: useNativeBrowser,
      },
    });

    if (error) {
      console.error('[Auth] Google OAuth initiation failed', {
        message: error.message,
        name: error.name,
        status: 'status' in error ? error.status : undefined,
        redirectTo: flowContext.oauthRedirectTo,
        runtime: flowContext.runtime,
      });
      throw error;
    }

    console.info('[Auth] Google OAuth redirect prepared', {
      runtime: flowContext.runtime,
      redirectTo: flowContext.oauthRedirectTo,
      authorizationUrlHost: data?.url ? new URL(data.url).host : null,
      useNativeBrowser,
    });

    if (useNativeBrowser) {
      if (!data?.url) {
        throw new Error('Google OAuth redirect URL was not returned for native runtime.');
      }

      const browserPlugin = getNativePlugin<BrowserPlugin>('Browser');
      if (!browserPlugin?.open) {
        throw new Error('Native Browser plugin is not available for OAuth redirect.');
      }

      await browserPlugin.open({ url: data.url });
    }
  }, []);

  const signup = useCallback(async (email: string, password: string) => {
    const flowContext = getAuthFlowContext();

    const { error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: {
        emailRedirectTo: flowContext.oauthRedirectTo,
      },
    });
    if (error) throw error;
  }, []);

  const logout = useCallback(async () => {
    // With Face ID sign-in on, this device keeps a refresh token in the
    // Keychain. GoTrue revokes the current refresh token on every sign-out
    // scope, so a normal sign-out would kill the very credential Face ID
    // needs. Drop the local session without calling the server instead.
    const keepFaceIdCredential =
      isNativeApp() && isNativeBiometricUnlockEnabled() && (await hasNativeRefreshCredential());

    // Remove this browser's subscription and this device's FCM token while the
    // session is still valid, so a shared device stops receiving pushes for
    // the account that is signing out.
    await unregisterPushDevicesOnSignOut();

    if (keepFaceIdCredential) {
      releaseLocalScope();
      resetTrackerSyncSession();
      appActivityStopRef.current?.();
      appActivityStopRef.current = null;
      setProfile(null);
      setMerchantProfile(null);
      setCustomerProfile(null);
      const leftLocally = await signOutLocallyKeepingFaceId();
      if (leftLocally) return;
      // The stored session could not be cleared; fall back to a real sign-out
      // so the device never stays signed in by accident.
      await clearNativeRefreshCredential();
    }

    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    await clearNativeRefreshCredential();
    // Drop this user's device-local caches and in-memory sync state so the
    // next account to sign in on this device starts from their own data.
    releaseLocalScope();
    resetTrackerSyncSession();
    appActivityStopRef.current?.();
    appActivityStopRef.current = null;
    setProfile(null);
    setMerchantProfile(null);
    setCustomerProfile(null);
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    const flowContext = getAuthFlowContext();

    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: flowContext.passwordResetRedirectTo,
    });
    if (error) throw error;
  }, []);

  const devLogin = useCallback(() => {
    localStorage.setItem('p2p_dev_mode', 'true');
    window.location.reload();
  }, []);

  const value: AuthState = {
    isLoading,
    isAuthenticated: !!session,
    user,
    session,
    userId: user?.id ?? null,
    email: user?.email ?? null,
    profile,
    merchantProfile,
    customerProfile,
    login,
    loginWithGoogle,
    signup,
    logout,
    refreshProfile,
    resetPassword,
    devLogin,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
