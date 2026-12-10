import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Loader2, ScanFace, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useT } from '@/lib/i18n';
import { isNativeApp } from '@/platform/runtime';
import {
  forgetFaceIdCredential,
  rememberCurrentFaceIdCredential,
} from '@/features/auth/native-faceid-signin';
import {
  authenticateWithNativeBiometrics,
  getNativeBiometry,
  isNativeBiometricUnlockEnabled,
  setNativeBiometricUnlockEnabled,
  type NativeBiometryState,
} from '@/platform/native-biometrics';

type Props = { variant?: 'card' | 'customer' };

/**
 * Settings control for the native app lock. Only rendered inside the Capacitor
 * shell — the web build uses passkeys instead.
 */
export function NativeBiometricUnlockCard({ variant = 'card' }: Props) {
  const t = useT();
  const isRTL = t.isRTL;
  const [biometry, setBiometry] = useState<NativeBiometryState | null>(null);
  const [enabled, setEnabled] = useState(() => isNativeBiometricUnlockEnabled());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isNativeApp()) return;
    let alive = true;
    void getNativeBiometry().then(state => {
      if (alive) setBiometry(state);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!isNativeApp()) return null;

  const label = biometry?.label ?? 'Face ID';
  const available = biometry?.available ?? false;

  const handleToggle = async (next: boolean) => {
    if (busy) return;
    if (!next) {
      setNativeBiometricUnlockEnabled(false);
      await forgetFaceIdCredential();
      setEnabled(false);
      toast.info(isRTL ? 'تم إيقاف فتح التطبيق بالبصمة' : `${label} sign-in turned off`);
      return;
    }
    setBusy(true);
    const result = await authenticateWithNativeBiometrics(
      isRTL ? `تفعيل فتح TRACKER بـ ${label}` : `Turn on ${label} unlock for TRACKER`,
      isRTL,
    );
    setBusy(false);
    if (result.ok) {
      setNativeBiometricUnlockEnabled(true);
      // Keep the refresh token so this device can sign back in after a
      // sign-out without asking for the password again.
      const stored = await rememberCurrentFaceIdCredential();
      setEnabled(true);
      if (stored) {
        toast.success(isRTL ? `تم تفعيل فتح التطبيق بـ ${label}` : `${label} unlock and sign-in are on`);
      } else {
        toast.warning(
          isRTL
            ? `تم تفعيل قفل التطبيق، لكن تعذّر حفظ رمز الدخول في Keychain.`
            : `App unlock is on, but the sign-in token could not be stored in the Keychain.`,
        );
      }
    } else if (!result.cancelled) {
      toast.error(result.message ?? (isRTL ? 'تعذّر التحقق' : 'Verification failed'));
    }
  };

  const body = (
    <>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <Label className="text-xs font-semibold">
            {isRTL ? `فتح التطبيق بـ ${label}` : `Unlock with ${label}`}
          </Label>
          <p className="text-[10px] leading-snug text-muted-foreground">
            {isRTL
              ? 'يُطلب التحقق بالبصمة عند فتح التطبيق، وبعد تسجيل الخروج يمكنك الدخول بها بدل كلمة المرور.'
              : 'Ask for biometrics when the app opens, and use it instead of your password after signing out.'}
          </p>
        </div>
        {busy ? (
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-muted-foreground" />
        ) : (
          <Switch checked={enabled} disabled={!available} onCheckedChange={checked => void handleToggle(checked)} />
        )}
      </div>

      <div className="flex items-start gap-2 rounded-lg bg-muted/20 p-2 text-[11px] text-muted-foreground">
        <ShieldCheck className={`mt-0.5 h-4 w-4 shrink-0 ${available ? 'text-emerald-500' : 'text-amber-500'}`} />
        <span className="leading-snug">
          {available
            ? isRTL
              ? `${label} مُعدّة على هذا الجهاز. يبقى رمز الدخول في Keychain حتى توقف هذا الخيار.`
              : `${label} is set up on this device. The sign-in token stays in the iOS Keychain until you turn this off.`
            : isRTL
              ? `أعدّ ${label} من إعدادات iPhone أولاً لتفعيل هذا الخيار.`
              : `Set up ${label} in iPhone Settings first to turn this on.`}
        </span>
      </div>
    </>
  );

  if (variant === 'customer') {
    return (
      <div className="rounded-2xl border border-border/50 bg-card overflow-hidden">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-border/40">
          <ScanFace className="h-4 w-4 text-muted-foreground" />
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {isRTL ? 'قفل التطبيق بالبصمة' : 'Face ID unlock'}
          </p>
        </div>
        <div className="space-y-3 px-4 py-4">{body}</div>
      </div>
    );
  }

  return (
    <Card className="glass">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-display flex items-center gap-2">
          <ScanFace className="h-4 w-4 text-primary" />
          {isRTL ? 'قفل التطبيق بالبصمة' : 'Face ID unlock'}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">{body}</CardContent>
    </Card>
  );
}

export default NativeBiometricUnlockCard;
