import { useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/auth-context';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { TrendingUp, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CUSTOMER_COUNTRIES } from '@/features/customer/customer-portal';
import { useT } from '@/lib/i18n';
import { ButtonLabel, FloatingField, shake, step } from '@/features/auth/components/auth-motion';

export default function SignupPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState<'merchant' | 'customer'>('merchant');
  const [country, setCountry] = useState(CUSTOMER_COUNTRIES[0]);
  const [loading, setLoading] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const { signup, loginWithGoogle } = useAuth();
  const navigate = useNavigate();
  const t = useT();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      toast.error(t('customerPasswordsMismatch'));
      shake(formRef.current);
      return;
    }
    if (password.length < 8) {
      toast.error(t('customerPasswordTooShort'));
      shake(formRef.current);
      return;
    }
    if (role === 'customer' && !country) {
      toast.error(t('customerCountryRequired'));
      shake(formRef.current);
      return;
    }
    setLoading(true);
    try {
      // Store chosen role so onboarding can use it after email verification
      localStorage.setItem('p2p_signup_role', role);
      if (role === 'customer') {
        localStorage.setItem('p2p_signup_country', country);
      } else {
        localStorage.removeItem('p2p_signup_country');
      }
      await signup(email, password);
      toast.success(t('customerSignupSuccess'));
      navigate('/verify-email');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t('customerSignupFailed');
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4" style={{ '--auth-accent': 'hsl(var(--primary))' } as CSSProperties}>
      <Card className="auth-in w-full max-w-md">
        <CardHeader className="text-center">
          <div className="auth-mark mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            <TrendingUp className="h-6 w-6 text-primary" />
          </div>
          <CardTitle className="text-2xl">{t('customerSignupTitle')}</CardTitle>
          <CardDescription>{t('customerSignupDesc')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form ref={formRef} onSubmit={handleSubmit} className="auth-in space-y-4" style={step(2)}>
            {/* Role picker */}
            <div className="space-y-2">
              <Label>{t('customerRoleLabel')}</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRole('merchant')}
                  className={`flex flex-col items-center gap-1 rounded-lg border-2 p-3 text-sm transition-colors ${
                    role === 'merchant'
                      ? 'border-primary bg-primary/5 text-primary'
                      : 'border-border text-muted-foreground hover:border-primary/40'
                  }`}
                >
                  <TrendingUp className="h-5 w-5" />
                  <span className="font-medium">{t('customerMerchantRoleTitle')}</span>
                  <span className="text-[11px]">{t('customerMerchantRoleDesc')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRole('customer')}
                  className={`flex flex-col items-center gap-1 rounded-lg border-2 p-3 text-sm transition-colors ${
                    role === 'customer'
                      ? 'border-primary bg-primary/5 text-primary'
                      : 'border-border text-muted-foreground hover:border-primary/40'
                  }`}
                >
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 4-7 8-7s8 3 8 7"/></svg>
                  <span className="font-medium">{t('customerCustomerRoleTitle')}</span>
                  <span className="text-[11px]">{t('customerCustomerRoleDesc')}</span>
                </button>
              </div>
            </div>

            {role === 'customer' && (
              <div className="space-y-2">
                <Label htmlFor="country">{t('country')}</Label>
                <Select value={country} onValueChange={setCountry}>
                  <SelectTrigger id="country">
                    <SelectValue placeholder={t('customerSelectCountryPrompt')} />
                  </SelectTrigger>
                  <SelectContent>
                    {CUSTOMER_COUNTRIES.map((item) => (
                      <SelectItem key={item} value={item}>
                        {item}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <FloatingField
              id="email"
              label={t('customerEmail')}
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              showHint
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="border-input bg-background"
            />
            <FloatingField
              id="password"
              label={t('customerPassword')}
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              showHint
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="border-input bg-background"
            />
            <FloatingField
              id="confirmPassword"
              label={t('customerConfirmPassword')}
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              showHint
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              className="border-input bg-background"
            />
            <Button type="submit" className="auth-btn w-full h-11" disabled={loading} aria-busy={loading}>
              <ButtonLabel busy={loading}>{t('customerCreateAccount')}</ButtonLabel>
            </Button>
          </form>

          <div className="relative my-4">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-card px-2 text-muted-foreground">{t('or')}</span>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            className="auth-btn w-full h-11"
            disabled={googleBusy}
            onClick={async () => {
              setGoogleBusy(true);
              try {
                await loginWithGoogle();
              } catch (err: unknown) {
                const message = err instanceof Error ? err.message : t('customerSignupFailed');
                toast.error(message);
              } finally {
                setGoogleBusy(false);
              }
            }}
          >
            <svg className="mr-2 h-4 w-4" viewBox="0 0 24 24">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
            Sign up with Google
            {googleBusy && <Loader2 className="h-4 w-4 animate-spin" />}
          </Button>

          <p className="mt-4 text-center text-sm text-muted-foreground">
            {t('customerAlreadyHaveAccount')}{' '}
            <Link to="/login" className="text-primary hover:underline">
              {t('customerSignIn')}
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
