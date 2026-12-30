import { useState } from 'react';
import { Factory, Flame, LayoutDashboard, LogIn, Globe } from 'lucide-react';
import type { PortalLang } from '../types/portal.ts';
import { t } from '../lib/i18n.ts';

interface SignInScreenProps {
  onSignIn: () => Promise<void>;
  lang: PortalLang;
  onToggleLang: () => void;
  authError: string | null;
}

export function SignInScreen({
  onSignIn,
  lang,
  onToggleLang,
  authError,
}: SignInScreenProps) {
  const [signingIn, setSigningIn] = useState(false);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await onSignIn();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F1F5F9] flex flex-col">
      {/* Minimal 3-zone top bar */}
      <header className="w-full max-w-[1200px] mx-auto px-6 py-5 flex items-center justify-between gap-6">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
          <div className="h-9 w-9 rounded-lg bg-amber-500 text-slate-950 font-extrabold flex items-center justify-center text-sm shrink-0">
            CS
          </div>
          <span className="text-lg font-bold tracking-tight text-slate-900">
            Captain Steel &amp; Re-Rolling Mills
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleLang}
          className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Globe className="w-3.5 h-3.5" />
          <span>{lang === 'en' ? 'বাংলা' : 'English'}</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-10">
        <div className="w-full max-w-[1040px] grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left architectural summary panel */}
          <div className="lg:col-span-7 bg-slate-950 text-white rounded-2xl p-8 lg:p-10 flex flex-col justify-between border border-slate-800">
            <div>
              <p className="text-xs font-semibold text-amber-400 tracking-wide">
                {t(
                  lang,
                  'Integrated Plant Operations · SQL-Backed Portal',
                  'সমন্বিত প্ল্যান্ট অপারেশন · SQL-ভিত্তিক পোর্টাল',
                )}
              </p>
              <h1
                className="mt-4 text-3xl lg:text-[40px] font-bold leading-tight tracking-tight text-white"
                style={{ textWrap: 'balance' }}
              >
                {t(
                  lang,
                  'One unified portal for Rolling Mills and Steel Furnace reporting.',
                  'রোলিং মিল ও স্টিল ফার্নেস রিপোর্টিংয়ের জন্য একক সমন্বিত পোর্টাল।',
                )}
              </h1>
              <p className="mt-4 text-sm lg:text-[15px] leading-relaxed text-slate-300 max-w-xl">
                {t(
                  lang,
                  'Department operators enter daily shift counters, billet weights, burning losses, and furnace heat logs directly into PostgreSQL. Management monitors combined production live from anywhere.',
                  'প্রতিটি বিভাগের অপারেটররা তাদের দৈনিক শিফট কাউন্টার, বিলেট ওজন, বার্নিং লস ও ফার্নেস হিট ডেটা সরাসরি PostgreSQL ডেটাবেসে এন্ট্রি করবেন। ম্যানেজমেন্ট এক জায়গা থেকেই সব ডেটা লাইভ দেখতে পারবেন।',
                )}
              </p>
            </div>

            <div className="mt-10 pt-8 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-6">
              <div>
                <div className="flex items-center gap-2 text-blue-400">
                  <Factory className="w-4 h-4 shrink-0" />
                  <span className="text-xs font-semibold">
                    {t(lang, 'Rolling Mills', 'রোলিং মিল')}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                  {t(
                    lang,
                    'Hourly counter logs, Hot vs Reheat loss, fault tracking.',
                    'ঘণ্টাভিত্তিক কাউন্টার, হট বনাম রীহিট লস ও ফল্ট লগ।',
                  )}
                </p>
              </div>
              <div>
                <div className="flex items-center gap-2 text-orange-400">
                  <Flame className="w-4 h-4 shrink-0" />
                  <span className="text-xs font-semibold">
                    {t(lang, 'Steel Mills', 'স্টিল মিল (ফার্নেস)')}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                  {t(
                    lang,
                    'Heat weights, hot charging %, kWh/MT, 1.5% burning loss.',
                    'হিট ওজন, হট চার্জিং %, বিদ্যুৎ ও ১.৫% বার্নিং লস।',
                  )}
                </p>
              </div>
              <div>
                <div className="flex items-center gap-2 text-emerald-400">
                  <LayoutDashboard className="w-4 h-4 shrink-0" />
                  <span className="text-xs font-semibold">
                    {t(lang, 'Management View', 'ম্যানেজমেন্ট ভিউ')}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                  {t(
                    lang,
                    'Combined tonnage, CSV exports, and role permissions.',
                    'মোট উৎপাদন, CSV এক্সপোর্ট ও টিম রোল নিয়ন্ত্রণ।',
                  )}
                </p>
              </div>
            </div>
          </div>

          {/* Right sign-in panel */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-8 flex flex-col justify-center">
            <h2 className="text-xl font-bold text-slate-900">
              {t(lang, 'Sign in to continue', 'পোর্টালে প্রবেশ করতে সাইন-ইন করুন')}
            </h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {t(
                lang,
                'Use your Google account to access your assigned department dashboard and production entry forms.',
                'আপনার নির্ধারিত বিভাগের ড্যাশবোর্ড ও ডেটা এন্ট্রি ফর্মে প্রবেশ করতে Google অ্যাকাউন্ট দিয়ে সাইন-ইন করুন।',
              )}
            </p>

            {authError && (
              <div className="mt-5 p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={handleSignIn}
              disabled={signingIn}
              className="mt-6 w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>
                {signingIn
                  ? t(lang, 'Signing in...', 'সাইন-ইন হচ্ছে...')
                  : t(lang, 'Sign in with Google', 'Google দিয়ে সাইন-ইন করুন')}
              </span>
            </button>

            <div className="mt-8 pt-6 border-t border-slate-100 space-y-2.5 text-xs text-slate-500">
              <div className="flex items-start justify-between gap-4">
                <span className="font-medium text-slate-700">
                  {t(lang, 'Rolling Operator', 'রোলিং অপারেটর')}
                </span>
                <span className="text-right">
                  {t(lang, 'Enters shift & hourly logs', 'শিফট ও ঘণ্টাভিত্তিক এন্ট্রি')}
                </span>
              </div>
              <div className="flex items-start justify-between gap-4">
                <span className="font-medium text-slate-700">
                  {t(lang, 'Steel Operator', 'স্টিল অপারেটর')}
                </span>
                <span className="text-right">
                  {t(lang, 'Enters furnace heat data', 'ফার্নেস হিট ডেটা এন্ট্রি')}
                </span>
              </div>
              <div className="flex items-start justify-between gap-4">
                <span className="font-medium text-slate-700">
                  {t(lang, 'Admin / Owner', 'অ্যাডমিন / মালিক')}
                </span>
                <span className="text-right">
                  {t(lang, 'Full view, edit & team roles', 'সকল ডেটা ও রোল নিয়ন্ত্রণ')}
                </span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
