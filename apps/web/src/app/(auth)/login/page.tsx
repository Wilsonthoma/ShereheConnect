'use client';

import { useState, useEffect, useMemo, useCallback, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Mail, Lock, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { AuthLayout } from '@/components/auth';
import { FullPageLoader } from '@/components/ui';
import { authApi, ApiException } from '@/lib/api';
import { setAuth, clearAuth, getHomeRoute, isLoggedIn, getUser } from '@/lib/auth';
import { toast } from '@/lib/toast';
import { validateEmail, validatePassword } from '@/lib/validation';
import { useLanguage } from '@/lib/i18n/LanguageContext';

type FieldName = 'email' | 'password';

function resolveDestination(role: string, nextParam: string | null): string {
  const home = getHomeRoute(role);
  if (role === 'ADMIN' || role === 'ORGANIZER') return home;
  if (nextParam && nextParam.startsWith('/') && nextParam !== '/') {
    return nextParam;
  }
  return home;
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t } = useLanguage();

  const nextParam = searchParams.get('next');
  const expiredParam = searchParams.get('expired');
  const verifiedParam = searchParams.get('verified');

  const tr = useCallback(
    (key: string, fallback: string): string => {
      const value = t(key);
      return value === key ? fallback : value;
    },
    [t],
  );

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState<Record<FieldName, boolean>>({
    email: false,
    password: false,
  });
  const [showPassword, setShowPassword] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'submitting' | 'redirecting'>('idle');

  const isBusy = phase !== 'idle';

  useEffect(() => {
    if (expiredParam === '1') {
      toast.info('Session expired', 'Please log in again to continue.');
    }
  }, [expiredParam]);

  useEffect(() => {
    if (verifiedParam === '1') {
      toast.success('Email verified', 'Please log in to continue.');
    }
  }, [verifiedParam]);

  useEffect(() => {
    if (nextParam && nextParam.startsWith('/') && nextParam !== '/') {
      router.prefetch(nextParam);
    }
  }, [router, nextParam]);

  useEffect(() => {
    if (!isLoggedIn()) return;
    const u = getUser();
    if (!u) return;

    if (u.status === 'SUSPENDED') {
      router.replace('/suspended');
      return;
    }
    router.replace(resolveDestination(u.role, nextParam));
  }, [router, nextParam]);

  const errors = useMemo(() => {
    const e: Record<FieldName, string> = { email: '', password: '' };
    const emailRes = validateEmail(email);
    if (!emailRes.valid) e.email = emailRes.error || '';
    const passRes = validatePassword(password);
    if (!passRes.valid) e.password = passRes.error || '';
    return e;
  }, [email, password]);

  const getError = (field: FieldName): string => (touched[field] ? errors[field] : '');
  const isFormValid = (): boolean => !errors.email && !errors.password;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ email: true, password: true });
    if (!isFormValid() || isBusy) return;

    setPhase('submitting');
    try {
      const res = await authApi.login(email.trim().toLowerCase(), password);

      if (res.user.status === 'SUSPENDED') {
        clearAuth();
        setPhase('redirecting');
        router.replace('/suspended');
        return;
      }

      if (!res.accessToken) {
        throw new Error('Could not start your session. Please try again.');
      }

      const destination = resolveDestination(res.user.role, nextParam);
      router.prefetch(destination);

      setAuth(res.accessToken, res.refreshToken ?? null, {
        id: res.user.id,
        email: res.user.email,
        phone: res.user.phone,
        fullName: res.user.fullName,
        role: res.user.role,
        status: res.user.status || 'ACTIVE',
        suspensionReason: null,
      });

      setPhase('redirecting');
      window.setTimeout(() => {
        toast.success(
          tr('auth.login.welcomeToast', 'Welcome back!'),
          `${tr('auth.login.signedInAs', 'Signed in as')} ${res.user.fullName}`,
        );
      }, 150);

      router.replace(destination);
    } catch (err) {
      const msg =
        err instanceof ApiException
          ? err.message
          : tr('auth.login.error.generic', 'Something went wrong. Please try again.');
      toast.error(tr('auth.login.error.title', 'Login failed'), msg);
      setPhase('idle');
    }
  };

  return (
    <AuthLayout
      title={tr('auth.login.title', 'Welcome Back')}
      subtitle={tr('auth.login.subtitle', 'Log in to continue to your account')}
      footer={
        <>
          {tr('auth.login.noAccount', "Don't have an account?")}{' '}
          <Link
            href={`/register${nextParam ? `?next=${encodeURIComponent(nextParam)}` : ''}`}
            className="text-gold hover:text-orange font-semibold transition-colors"
          >
            {tr('auth.login.signUp', 'Sign Up')}
          </Link>
        </>
      }
    >
      {expiredParam === '1' && (
        <div className="mb-4 flex items-start gap-2.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30">
          <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <p className="text-xs text-amber-700 dark:text-amber-300">
            Your session has expired. Please log in to continue.
          </p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        <FormField
          type="email"
          placeholder={tr('auth.login.email.placeholder', 'you@example.com')}
          value={email}
          onChange={setEmail}
          onBlur={() => setTouched((p) => ({ ...p, email: true }))}
          error={getError('email')}
          leftIcon={<Mail className="w-4 h-4" />}
          autoComplete="email"
          disabled={isBusy}
        />
        <FormField
          type={showPassword ? 'text' : 'password'}
          placeholder={tr('auth.login.password.placeholder', 'Enter your password')}
          value={password}
          onChange={setPassword}
          onBlur={() => setTouched((p) => ({ ...p, password: true }))}
          error={getError('password')}
          leftIcon={<Lock className="w-4 h-4" />}
          rightIcon={
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="text-slate-500 dark:text-white/50 hover:text-gold transition-colors"
              tabIndex={-1}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          }
          autoComplete="current-password"
          disabled={isBusy}
        />

        <div className="flex items-center justify-between text-xs pt-1">
          <label className="flex items-center gap-2 text-slate-600 dark:text-white/60 cursor-pointer transition-colors">
            <input type="checkbox" className="w-3.5 h-3.5 accent-gold cursor-pointer rounded" />
            <span>{tr('auth.login.rememberMe', 'Remember me')}</span>
          </label>
          <Link href="/forgot-password" className="text-gold hover:text-orange transition-colors font-medium">
            {tr('auth.login.forgotPassword', 'Forgot password?')}
          </Link>
        </div>

        <button
          type="submit"
          disabled={isBusy}
          className="w-full mt-2 py-3 rounded-xl bg-brand-gradient text-white text-sm font-bold hover:-translate-y-0.5 hover:shadow-lg active:translate-y-0 disabled:opacity-60 transition-all flex items-center justify-center gap-2"
        >
          {phase === 'submitting' && (
            <>
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              {tr('auth.login.submitting', 'Logging in...')}
            </>
          )}
          {phase === 'redirecting' && (
            <>
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              {tr('auth.login.redirecting', 'Redirecting to your workspace...')}
            </>
          )}
          {phase === 'idle' && tr('auth.login.submit', 'Log In')}
        </button>
      </form>
    </AuthLayout>
  );
}

interface FormFieldProps {
  type?: 'text' | 'email' | 'password';
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  error?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  autoComplete?: string;
  disabled?: boolean;
}

function FormField({
  type = 'text',
  placeholder,
  value,
  onChange,
  onBlur,
  error,
  leftIcon,
  rightIcon,
  autoComplete,
  disabled,
}: FormFieldProps) {
  const hasError = !!error;
  return (
    <div>
      <div
        className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border transition-all ${
          hasError
            ? 'border-red-500/60 focus-within:border-red-500 bg-slate-100 dark:bg-white/5'
            : 'border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/5 focus-within:border-gold focus-within:bg-white dark:focus-within:bg-white/8'
        }`}
      >
        {leftIcon && (
          <span className={`shrink-0 ${hasError ? 'text-red-500/70' : 'text-slate-500 dark:text-white/40'}`}>
            {leftIcon}
          </span>
        )}
        <input
          type={type}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          autoComplete={autoComplete}
          disabled={disabled}
          className="flex-1 bg-transparent outline-none text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-white/40 min-w-0"
        />
        {rightIcon && <span className="shrink-0">{rightIcon}</span>}
      </div>
      {hasError && <p className="mt-1 text-[0.7rem] text-red-500 px-1">{error}</p>}
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<FullPageLoader message="Loading login..." />}>
      <LoginForm />
    </Suspense>
  );
}