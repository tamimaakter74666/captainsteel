import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  LogOut,
  Mail,
  RefreshCw,
} from 'lucide-react';
import steelMillHero from '../assets/images/steel_mill_hero_1798631714929.jpg';
import type { PortalLang } from '../types/portal.ts';
import { t } from '../lib/i18n.ts';

type AuthMode = 'signin' | 'signup' | 'reset';

interface SignInScreenProps {
  onSignInGoogle: () => Promise<void>;
  onSignInEmail: (email: string, password: string) => Promise<void>;
  onSignUpEmail: (email: string, password: string, fullName: string) => Promise<void>;
  onResetPassword: (email: string) => Promise<void>;
  onClearError: () => void;
  lang: PortalLang;
  onToggleLang: () => void;
  authError: string | null;
}

interface VerifyEmailScreenProps {
  email: string;
  lang: PortalLang;
  onToggleLang: () => void;
  onCheckVerified: () => Promise<boolean>;
  onResendEmail: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

function GoogleMark() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.105-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.225 1.18-3.24 0-5.99-2.19-6.97-5.14H1.02v3.14C3.045 21.2 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.03a7.18 7.18 0 0 1 0-4.06V6.83H1.02a11.99 11.99 0 0 0 0 10.34l4.01-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.83c1.8 0 3.42.62 4.69 1.84l3.51-3.51C18.075 1.19 15.3 0 12 0 7.21 0 3.045 2.8 1.02 6.83l4.01 3.14C6.01 7.02 8.76 4.83 12 4.83Z"
      />
    </svg>
  );
}

function HeroShowcase({ lang }: { lang: PortalLang }) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <section
      aria-label="Captain Steel portal overview"
      className="relative lg:col-span-7 rounded-2xl overflow-hidden bg-slate-950 text-white min-h-[420px] lg:min-h-[600px] flex flex-col justify-between border border-slate-800/80"
    >
      {/* Background photograph with graceful fallback */}
      {!imgFailed ? (
        <img
          src={steelMillHero}
          alt={t(
            lang,
            'Glowing steel billet moving across precision rollers inside Captain Steel facility',
            'ক্যাপ্টেন স্টিল কারখানার রোলিং মিলে উত্তপ্ত স্টিল বিলেট',
          )}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-br from-slate-900 via-slate-950 to-amber-950/60"
        />
      )}

      {/* Measured contrast scrim for crisp WCAG AA+ legibility */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/70 to-slate-950/35"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-slate-950/65 via-slate-950/20 to-transparent"
      />

      {/* Top quiet kicker */}
      <div className="relative z-10 p-7 sm:p-10 lg:p-12">
        <p className="text-xs font-semibold tracking-wide text-amber-400">
          {t(
            lang,
            'Captain Steel & Re-Rolling Mills · Operations Portal',
            'ক্যাপ্টেন স্টিল অ্যান্ড রি-রোলিং মিলস · অপারেশন পোর্টাল',
          )}
        </p>
      </div>

      {/* Bottom headline & editorial capability index */}
      <div className="relative z-10 p-7 sm:p-10 lg:p-12 pt-0">
        <h1
          className="text-3xl sm:text-4xl lg:text-[42px] font-bold leading-[1.15] tracking-tight text-white max-w-xl"
          style={{ textWrap: 'balance' }}
        >
          {t(
            lang,
            'Built for real-time Rolling Mill and Furnace clarity.',
            'রোলিং মিল ও স্টিল ফার্নেস উৎপাদনের নির্ভুল ও রিয়েল-টাইম হিসাব।',
          )}
        </h1>

        <p className="mt-4 text-sm sm:text-[15px] leading-relaxed text-slate-200 max-w-lg">
          {t(
            lang,
            'Record shift counters, billet weights, burning losses, and furnace heat logs in one reliable workspace—ready for floor operators and executive review.',
            'শিফট কাউন্টার, বিলেট ওজন, বার্নিং লস ও ফার্নেস হিট লগ এক জায়গা থেকেই এন্ট্রি এবং পর্যবেক্ষণ করুন—অপারেটর ও ম্যানেজমেন্ট সবার জন্য।',
          )}
        </p>

        <div className="mt-8 pt-7 border-t border-white/15 grid grid-cols-1 sm:grid-cols-3 gap-6">
          <div>
            <p className="text-xs font-mono tabular-nums text-amber-400">01</p>
            <h2 className="mt-1 text-sm font-semibold text-white">
              {t(lang, 'Rolling Mills', 'রোলিং মিল')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-300">
              {t(
                lang,
                'Hourly counters, hot vs reheat loss, downtime faults.',
                'ঘণ্টাভিত্তিক কাউন্টার, হট বনাম রীহিট লস ও ফল্ট লগ।',
              )}
            </p>
          </div>
          <div>
            <p className="text-xs font-mono tabular-nums text-amber-400">02</p>
            <h2 className="mt-1 text-sm font-semibold text-white">
              {t(lang, 'Steel Furnace', 'স্টিল ফার্নেস')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-300">
              {t(
                lang,
                'Heat weights, hot charging ratio, kWh/MT efficiency.',
                'হিট ওজন, হট চার্জিং অনুপাত ও বিদ্যুৎ দক্ষতা।',
              )}
            </p>
          </div>
          <div>
            <p className="text-xs font-mono tabular-nums text-amber-400">03</p>
            <h2 className="mt-1 text-sm font-semibold text-white">
              {t(lang, 'Executive Review', 'ম্যানেজমেন্ট রিপোর্ট')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-300">
              {t(
                lang,
                'Daily comparisons, CSV exports, and role permissions.',
                'দৈনিক তুলনা, CSV এক্সপোর্ট ও টিম রোল নিয়ন্ত্রণ।',
              )}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function WelcomeHeader({
  lang,
  onToggleLang,
}: {
  lang: PortalLang;
  onToggleLang: () => void;
}) {
  return (
    <header className="w-full max-w-[1200px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-6">
      <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
        <span
          aria-hidden="true"
          className="h-8 w-8 rounded-lg bg-amber-500 text-slate-950 font-bold flex items-center justify-center text-xs select-none"
        >
          CS
        </span>
        <span className="text-base font-bold tracking-tight text-slate-900">
          Captain Steel
        </span>
      </div>

      <button
        type="button"
        onClick={onToggleLang}
        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Globe className="w-3.5 h-3.5 shrink-0" />
        <span>{lang === 'en' ? 'বাংলা' : 'English'}</span>
      </button>
    </header>
  );
}

export function SignInScreen({
  onSignInGoogle,
  onSignInEmail,
  onSignUpEmail,
  onResetPassword,
  onClearError,
  lang,
  onToggleLang,
  authError,
}: SignInScreenProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const displayedError = localError || authError;

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setLocalError(null);
    setResetSentTo(null);
    onClearError();
  };

  const handleGoogleClick = async () => {
    setLocalError(null);
    setResetSentTo(null);
    setGoogleLoading(true);
    try {
      await onSignInGoogle();
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLocalError(null);
    setResetSentTo(null);
    onClearError();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setLocalError(
        t(
          lang,
          'Please enter a valid email address.',
          'অনুগ্রহ করে একটি সঠিক ইমেইল ঠিকানা লিখুন।',
        ),
      );
      return;
    }

    if (mode === 'reset') {
      setSubmitting(true);
      try {
        await onResetPassword(trimmedEmail);
        setResetSentTo(trimmedEmail);
      } catch {
        // Error surfaced through authError prop
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (password.length < 6) {
      setLocalError(
        t(
          lang,
          'Password must be at least 6 characters long.',
          'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।',
        ),
      );
      return;
    }

    if (mode === 'signup') {
      if (!fullName.trim()) {
        setLocalError(
          t(lang, 'Please enter your full name.', 'অনুগ্রহ করে আপনার পুরো নাম লিখুন।'),
        );
        return;
      }
      if (password !== confirmPassword) {
        setLocalError(
          t(
            lang,
            'Passwords do not match. Please re-enter.',
            'পাসওয়ার্ড দুটি মিলছে না। আবার যাচাই করুন।',
          ),
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await onSignInEmail(trimmedEmail, password);
      } else {
        await onSignUpEmail(trimmedEmail, password, fullName.trim());
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isBusy = submitting || googleLoading;

  return (
    <div className="min-h-screen bg-[#F1F5F9] flex flex-col">
      <WelcomeHeader lang={lang} onToggleLang={onToggleLang} />

      <main className="flex-1 flex items-center justify-center px-5 sm:px-8 py-6 sm:py-10">
        <div className="w-full max-w-[1200px] grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          <HeroShowcase lang={lang} />

          {/* Right auth panel — single elevation flat white surface */}
          <section
            aria-label={t(lang, 'Account access', 'অ্যাকাউন্ট প্রবেশ')}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-9 flex flex-col justify-center"
          >
            {mode !== 'reset' ? (
              <div
                role="tablist"
                aria-label={t(lang, 'Sign in or create account', 'সাইন-ইন অথবা সাইন-আপ')}
                className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-6"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signin'}
                  onClick={() => switchMode('signin')}
                  className={`py-2 px-3 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'signin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t(lang, 'Sign in', 'সাইন-ইন')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  onClick={() => switchMode('signup')}
                  className={`py-2 px-3 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'signup'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t(lang, 'Create account', 'সাইন-আপ')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="mb-5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 w-fit cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t(lang, 'Back to sign in', 'সাইন-ইনে ফিরে যান')}</span>
              </button>
            )}

            <div>
              <h2 className="text-2xl font-bold tracking-tight text-slate-900">
                {mode === 'signin' && t(lang, 'Welcome back', 'স্বাগতম')}
                {mode === 'signup' && t(lang, 'Create your account', 'নতুন অ্যাকাউন্ট খুলুন')}
                {mode === 'reset' && t(lang, 'Reset your password', 'পাসওয়ার্ড রিসেট করুন')}
              </h2>
              <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                {mode === 'signin' &&
                  t(
                    lang,
                    'Sign in with your email and password or continue with Google.',
                    'ইমেইল ও পাসওয়ার্ড দিয়ে সাইন-ইন করুন অথবা Google ব্যবহার করুন।',
                  )}
                {mode === 'signup' &&
                  t(
                    lang,
                    'Register with your email and password to join the operations portal.',
                    'অপারেশন পোর্টালে যুক্ত হতে আপনার ইমেইল ও পাসওয়ার্ড দিয়ে রেজিস্টার করুন।',
                  )}
                {mode === 'reset' &&
                  t(
                    lang,
                    'Enter your registered email and we will send you a password reset link.',
                    'আপনার নিবন্ধিত ইমেইল লিখুন, আমরা পাসওয়ার্ড রিসেট লিংক পাঠিয়ে দেব।',
                  )}
              </p>
            </div>

            {displayedError && (
              <div
                role="alert"
                className="mt-5 p-3.5 text-xs leading-relaxed text-red-800 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{displayedError}</span>
              </div>
            )}

            {resetSentTo && (
              <div
                role="status"
                className="mt-5 p-3.5 text-xs leading-relaxed text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2.5"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  {t(
                    lang,
                    `Password reset link sent to ${resetSentTo}. Please check your inbox and spam folder.`,
                    `${resetSentTo} ঠিকানায় পাসওয়ার্ড রিসেট লিংক পাঠানো হয়েছে। ইনবক্স ও স্প্যাম ফোল্ডার চেক করুন।`,
                  )}
                </span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
              {mode === 'signup' && (
                <div>
                  <label
                    htmlFor="auth-fullname"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {t(lang, 'Full name', 'পুরো নাম')}
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    maxLength={120}
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    disabled={isBusy}
                    placeholder={t(lang, 'e.g. Rahim Uddin', 'যেমন: রহিম উদ্দিন')}
                    className="w-full h-11 px-3.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 disabled:bg-slate-50 transition-colors"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  {t(lang, 'Email address', 'ইমেইল ঠিকানা')}
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  maxLength={255}
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={isBusy}
                  placeholder="name@company.com"
                  className="w-full h-11 px-3.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 disabled:bg-slate-50 transition-colors"
                />
              </div>

              {mode !== 'reset' && (
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="auth-password"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      {t(lang, 'Password', 'পাসওয়ার্ড')}
                    </label>
                    {mode === 'signin' && (
                      <button
                        type="button"
                        onClick={() => switchMode('reset')}
                        className="text-xs font-medium text-amber-700 hover:text-amber-800 hover:underline cursor-pointer"
                      >
                        {t(lang, 'Forgot password?', 'পাসওয়ার্ড ভুলে গেছেন?')}
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={isBusy}
                      placeholder={t(lang, 'Minimum 6 characters', 'কমপক্ষে ৬ অক্ষর')}
                      className="w-full h-11 pl-3.5 pr-11 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 disabled:bg-slate-50 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={
                        showPassword
                          ? t(lang, 'Hide password', 'পাসওয়ার্ড লুকান')
                          : t(lang, 'Show password', 'পাসওয়ার্ড দেখুন')
                      }
                      className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              {mode === 'signup' && (
                <div>
                  <label
                    htmlFor="auth-confirm-password"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {t(lang, 'Confirm password', 'পাসওয়ার্ড নিশ্চিত করুন')}
                  </label>
                  <input
                    id="auth-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={isBusy}
                    placeholder={t(lang, 'Re-enter your password', 'পাসওয়ার্ডটি পুনরায় লিখুন')}
                    className="w-full h-11 px-3.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 disabled:bg-slate-50 transition-colors"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={isBusy}
                className="w-full h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-slate-900 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                <span>
                  {submitting
                    ? mode === 'signin'
                      ? t(lang, 'Signing in...', 'সাইন-ইন হচ্ছে...')
                      : mode === 'signup'
                        ? t(lang, 'Creating account...', 'অ্যাকাউন্ট তৈরি হচ্ছে...')
                        : t(lang, 'Sending link...', 'লিংক পাঠানো হচ্ছে...')
                    : mode === 'signin'
                      ? t(lang, 'Sign in', 'সাইন-ইন করুন')
                      : mode === 'signup'
                        ? t(lang, 'Create account', 'অ্যাকাউন্ট তৈরি করুন')
                        : t(lang, 'Send reset link', 'রিসেট লিংক পাঠান')}
                </span>
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            {mode !== 'reset' && (
              <>
                <div className="my-5 flex items-center gap-3">
                  <div className="flex-1 h-px bg-slate-200" />
                  <span className="text-xs text-slate-500 whitespace-nowrap">
                    {t(lang, 'or', 'অথবা')}
                  </span>
                  <div className="flex-1 h-px bg-slate-200" />
                </div>

                <button
                  type="button"
                  onClick={handleGoogleClick}
                  disabled={isBusy}
                  className="w-full h-11 px-5 inline-flex items-center justify-center gap-2.5 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  <GoogleMark />
                  <span>
                    {googleLoading
                      ? t(lang, 'Connecting to Google...', 'Google-এ যুক্ত হচ্ছে...')
                      : t(lang, 'Continue with Google', 'Google দিয়ে এগিয়ে যান')}
                  </span>
                </button>
              </>
            )}

            <p className="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
              {mode === 'signup'
                ? t(
                    lang,
                    'We will send a verification link to your email. New accounts start as Viewer until an admin assigns an Operator role.',
                    'আপনার ইমেইলে একটি ভেরিফিকেশন লিংক পাঠানো হবে। অ্যাডমিন রোল না দেওয়া পর্যন্ত নতুন অ্যাকাউন্ট ভিউয়ার হিসেবে থাকবে।',
                  )
                : t(
                    lang,
                    'Access is role-based for Rolling Operators, Steel Operators, Viewers, and Management.',
                    'রোলিং অপারেটর, স্টিল অপারেটর, ভিউয়ার এবং ম্যানেজমেন্টের জন্য রোল-ভিত্তিক প্রবেশাধিকার।',
                  )}
            </p>
          </section>
        </div>
      </main>

      <footer className="w-full max-w-[1200px] mx-auto px-5 sm:px-8 py-5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          © {new Date().getFullYear()} Captain Steel &amp; Re-Rolling Mills
        </span>
        <span>
          {t(lang, 'Rolling Mills · Steel Furnace · Management', 'রোলিং মিল · স্টিল ফার্নেস · ম্যানেজমেন্ট')}
        </span>
      </footer>
    </div>
  );
}

export function VerifyEmailScreen({
  email,
  lang,
  onToggleLang,
  onCheckVerified,
  onResendEmail,
  onSignOut,
}: VerifyEmailScreenProps) {
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(
    null,
  );

  const handleCheck = async () => {
    setChecking(true);
    setFeedback(null);
    try {
      const verified = await onCheckVerified();
      if (!verified) {
        setFeedback({
          type: 'info',
          text: t(
            lang,
            'Your email is not verified yet. Open the link we sent to your inbox, then tap again.',
            'আপনার ইমেইল এখনো ভেরিফাই হয়নি। ইনবক্সে পাঠানো লিংকে ক্লিক করে আবার চেষ্টা করুন।',
          ),
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : t(lang, 'Could not verify status.', 'যাচাই করা যায়নি।'),
      });
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    setResending(true);
    setFeedback(null);
    try {
      await onResendEmail();
      setFeedback({
        type: 'success',
        text: t(
          lang,
          `A fresh verification email has been sent to ${email}.`,
          `${email} ঠিকানায় নতুন ভেরিফিকেশন ইমেইল পাঠানো হয়েছে।`,
        ),
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : t(lang, 'Could not resend email.', 'ইমেইল পাঠানো যায়নি।'),
      });
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F1F5F9] flex flex-col">
      <WelcomeHeader lang={lang} onToggleLang={onToggleLang} />

      <main className="flex-1 flex items-center justify-center px-5 sm:px-8 py-6 sm:py-10">
        <div className="w-full max-w-[1200px] grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          <HeroShowcase lang={lang} />

          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-9 flex flex-col justify-center">
            <div className="h-11 w-11 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center">
              <Mail className="w-5 h-5" />
            </div>

            <h2 className="mt-5 text-2xl font-bold tracking-tight text-slate-900">
              {t(lang, 'Verify your email', 'আপনার ইমেইল ভেরিফাই করুন')}
            </h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {t(
                lang,
                `We sent a confirmation link to `,
                `আমরা একটি ভেরিফিকেশন লিংক পাঠিয়েছি: `,
              )}
              <span className="font-semibold text-slate-900 break-all">{email}</span>
              {t(
                lang,
                `. Click the link to activate your account and enter the portal.`,
                `। অ্যাকাউন্ট সক্রিয় করে পোর্টালে প্রবেশ করতে লিংকটিতে ক্লিক করুন।`,
              )}
            </p>

            {feedback && (
              <div
                role="status"
                className={`mt-5 p-3.5 text-xs leading-relaxed rounded-lg border flex items-start gap-2.5 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : feedback.type === 'error'
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            <div className="mt-6 space-y-3">
              <button
                type="button"
                onClick={handleCheck}
                disabled={checking || resending}
                className="w-full h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
                <span>
                  {checking
                    ? t(lang, 'Checking...', 'যাচাই হচ্ছে...')
                    : t(lang, 'I verified — Continue', 'ভেরিফাই হয়েছে — প্রবেশ করুন')}
                </span>
              </button>

              <button
                type="button"
                onClick={handleResend}
                disabled={checking || resending}
                className="w-full h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                <span>
                  {resending
                    ? t(lang, 'Sending...', 'পাঠানো হচ্ছে...')
                    : t(lang, 'Resend verification email', 'ভেরিফিকেশন ইমেইল আবার পাঠান')}
                </span>
              </button>
            </div>

            <div className="mt-6 pt-5 border-t border-slate-100 flex items-center justify-between gap-4">
              <span className="text-xs text-slate-500">
                {t(lang, 'Wrong email address?', 'ভুল ইমেইল দিয়েছেন?')}
              </span>
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t(lang, 'Sign out', 'সাইন-আউট')}</span>
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
