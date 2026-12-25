import { useState, useEffect, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/features/auth/auth-context';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { KeyRound, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { ButtonLabel, FloatingField } from '@/features/auth/components/auth-motion';

export default function ResetPasswordPage() {
  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [isRecoveryMode, setIsRecoveryMode] = useState(false);
  const [checkingRecovery, setCheckingRecovery] = useState(false);
  const { resetPassword } = useAuth();

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams(window.location.search);
    const code = query.get('code');
    const hash = window.location.hash;
    const hasRecoveryInHash = hash && hash.includes('type=recovery');
    const hasRecoveryInQuery = query.get('type') === 'recovery';

    // Native recovery links use PKCE, so exchange the code before enabling
    // updateUser(). Web recovery links keep their implicit hash flow.
    if (code) {
      setCheckingRecovery(true);
      void supabase.auth.exchangeCodeForSession(code).then(({ error }) => {
        if (!active) return;
        if (error) {
          toast.error(error.message);
        } else {
          setIsRecoveryMode(true);
          window.history.replaceState({}, document.title, '/reset-password');
        }
        setCheckingRecovery(false);
      });
      return () => {
        active = false;
      };
    }

    if (hasRecoveryInHash || hasRecoveryInQuery) {
      console.info('[Auth] Password reset callback received', { hasRecoveryInHash, hasRecoveryInQuery });
      setIsRecoveryMode(true);
    }

    return () => {
      active = false;
    };
  }, []);

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await resetPassword(email);
      toast.success('If an account exists with that email, a reset link has been sent.');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to process password reset request';
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      toast.success('Password updated successfully! You can now sign in.');
      setIsRecoveryMode(false);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to update password';
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  if (checkingRecovery) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4" style={{ '--auth-accent': 'hsl(var(--primary))' } as CSSProperties}>
      <Card className="auth-in w-full max-w-md">
        <CardHeader className="text-center">
          <div className="auth-mark mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            <KeyRound className="h-6 w-6 text-primary" />
          </div>
          <CardTitle className="text-2xl">Reset Password</CardTitle>
          <CardDescription>
            {isRecoveryMode
              ? 'Enter your new password below.'
              : 'Request a password recovery link.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isRecoveryMode ? (
            <form onSubmit={handleUpdatePassword} className="auth-in space-y-4">
              <FloatingField
                id="newPassword"
                label="New Password"
                type="password"
                autoComplete="new-password"
                placeholder="••••••••"
                showHint
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                className="border-input bg-background"
              />
              <Button type="submit" className="auth-btn w-full h-11" disabled={loading} aria-busy={loading}>
                <ButtonLabel busy={loading}>Update Password</ButtonLabel>
              </Button>
            </form>
          ) : (
            <form onSubmit={handleRequestReset} className="auth-in space-y-4">
              <FloatingField
                id="email"
                label="Email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                showHint
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="border-input bg-background"
              />
              <Button type="submit" className="auth-btn w-full h-11" disabled={loading} aria-busy={loading}>
                <ButtonLabel busy={loading}>Request Password Reset</ButtonLabel>
              </Button>
            </form>
          )}
          <p className="mt-4 text-center">
            <Button asChild variant="link">
              <Link to="/login">Return to Sign In</Link>
            </Button>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
