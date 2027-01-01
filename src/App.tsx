import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Factory,
  Flame,
  GitCompareArrows,
  Globe,
  LayoutDashboard,
  LogOut,
  RefreshCw,
  Sheet,
  Users,
} from 'lucide-react';
import {
  auth,
  formatFirebaseAuthError,
  logOut,
  resendVerificationEmail,
  resetPasswordWithEmail,
  signInWithEmailPassword,
  signInWithGoogle,
  signUpWithEmailPassword,
} from './lib/firebase.ts';
import { fetchPortalSession, subscribeFirestoreSyncError } from './lib/dualDb.ts';
import {
  checkManualVerificationInFirestore,
  checkManualVerificationStatus,
} from './lib/firestoreDb.ts';
import type {
  PortalLang,
  PortalUser,
  RollingShiftRecord,
  SteelHeatRecord,
} from './types/portal.ts';
import { ROLE_LABELS, t } from './lib/i18n.ts';
import { SignInScreen, VerifyEmailScreen } from './components/SignInScreen.tsx';
import { ExecutiveView } from './components/ExecutiveView.tsx';
import { MobilePrintModal } from './components/ReportPrintLayout.tsx';

const SteelMillsView = lazy(() =>
  import('./components/SteelMillsView.tsx').then((m) => ({ default: m.SteelMillsView })),
);
const RollingMillsView = lazy(() =>
  import('./components/RollingMillsView.tsx').then((m) => ({ default: m.RollingMillsView })),
);
const DailyCompareView = lazy(() =>
  import('./components/DailyCompareView.tsx').then((m) => ({ default: m.DailyCompareView })),
);
const TeamRolesView = lazy(() =>
  import('./components/TeamRolesView.tsx').then((m) => ({ default: m.TeamRolesView })),
);
const GoogleSheetsSyncModal = lazy(() =>
  import('./components/GoogleSheetsSyncModal.tsx').then((m) => ({
    default: m.GoogleSheetsSyncModal,
  })),
);

type NavTab = 'overview' | 'steel' | 'rolling' | 'compare' | 'team';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [manualVerified, setManualVerified] = useState(false);
  const [checkingManualVerify, setCheckingManualVerify] = useState(false);
  const [portalUser, setPortalUser] = useState<PortalUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [sheetsModalOpen, setSheetsModalOpen] = useState(false);
  const [lang, setLang] = useState<PortalLang>(() => {
    try {
      const saved = window.localStorage.getItem('captain_portal_lang');
      return saved === 'bn' ? 'bn' : 'en';
    } catch {
      return 'en';
    }
  });

  const [rollingShifts, setRollingShifts] = useState<RollingShiftRecord[]>([]);
  const [steelHeats, setSteelHeats] = useState<SteelHeatRecord[]>([]);
  const [selectedRollingShiftId, setSelectedRollingShiftId] = useState<number | null>(null);
  const [selectedMainDate, setSelectedMainDate] = useState<string>('all');
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    return subscribeFirestoreSyncError(setSyncError);
  }, []);

  const toggleLang = () => {
    setLang((prev) => {
      const next = prev === 'en' ? 'bn' : 'en';
      try {
        window.localStorage.setItem('captain_portal_lang', next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      const isEmailOk = Boolean(user?.emailVerified);
      setEmailVerified(isEmailOk);
      if (!user) {
        setManualVerified(false);
        setCheckingManualVerify(false);
        setPortalUser(null);
        setRollingShifts([]);
        setSteelHeats([]);
      } else if (!isEmailOk && user.email) {
        const targetUid = user.uid;
        const targetEmail = user.email;
        setCheckingManualVerify(true);
        void user
          .getIdToken()
          .catch(() => '')
          .then(() => checkManualVerificationInFirestore(targetEmail))
          .then((approved) => {
            if (auth.currentUser?.uid === targetUid) {
              setManualVerified(approved);
            }
          })
          .finally(() => {
            if (!auth.currentUser || auth.currentUser.uid === targetUid) {
              setCheckingManualVerify(false);
            }
          });
      } else {
        setManualVerified(false);
        setCheckingManualVerify(false);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const isAccessVerified = emailVerified || manualVerified;

  const loadPortalData = useCallback(async () => {
    if (!auth.currentUser || !isAccessVerified) return;
    setDataLoading(true);
    setDataError(null);
    try {
      const session = await fetchPortalSession();
      setPortalUser(session.user);
      setRollingShifts(session.rollingShifts);
      setSteelHeats(session.steelHeats);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to connect to portal database.';
      setDataError(msg);
    } finally {
      setDataLoading(false);
    }
  }, [isAccessVerified]);

  useEffect(() => {
    if (authReady && firebaseUser && isAccessVerified) {
      void loadPortalData();
    }
  }, [authReady, firebaseUser, isAccessVerified, loadPortalData]);

  const handleSignInGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, lang));
    }
  };

  const handleSignInEmail = async (email: string, password: string) => {
    setAuthError(null);
    try {
      const user = await signInWithEmailPassword(email, password);
      const isEmailOk = Boolean(user.emailVerified);
      setEmailVerified(isEmailOk);
      if (!isEmailOk && user.email) {
        await user.getIdToken();
        const approved = await checkManualVerificationInFirestore(user.email);
        setManualVerified(approved);
      }
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, lang));
    }
  };

  const handleSignUpEmail = async (email: string, password: string, fullName: string) => {
    setAuthError(null);
    try {
      const user = await signUpWithEmailPassword(email, password, fullName);
      const isEmailOk = Boolean(user.emailVerified);
      setEmailVerified(isEmailOk);
      if (!isEmailOk && user.email) {
        await user.getIdToken();
        const approved = await checkManualVerificationInFirestore(user.email);
        setManualVerified(approved);
      }
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, lang));
    }
  };

  const handleResetPassword = async (email: string) => {
    setAuthError(null);
    try {
      await resetPasswordWithEmail(email);
    } catch (err) {
      const formatted = formatFirebaseAuthError(err, lang);
      setAuthError(formatted);
      throw new Error(formatted);
    }
  };

  const handleCheckVerified = async (): Promise<boolean> => {
    const user = auth.currentUser;
    if (!user) return false;
    await user.reload();
    if (user.emailVerified) {
      await user.getIdToken(true);
      setEmailVerified(true);
      return true;
    }
    if (user.email) {
      await user.getIdToken(true);
      const result = await checkManualVerificationStatus(user.email);
      if (result.approved) {
        setManualVerified(true);
        return true;
      }
      if (result.error) {
        throw new Error(result.error);
      }
    }
    return false;
  };

  const handleResendVerification = async (): Promise<void> => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      await resendVerificationEmail(user);
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err, lang));
    }
  };

  const handleSignOut = async () => {
    await logOut();
    setAuthError(null);
    setEmailVerified(false);
    setManualVerified(false);
    setCheckingManualVerify(false);
    setActiveTab('overview');
  };

  if (!authReady || checkingManualVerify) {
    return (
      <div className="min-h-screen bg-[#F1F5F9] flex items-center justify-center">
        <div className="text-sm text-slate-600">
          {t(lang, 'Loading portal...', 'পোর্টাল লোড হচ্ছে...')}
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <SignInScreen
        onSignInGoogle={handleSignInGoogle}
        onSignInEmail={handleSignInEmail}
        onSignUpEmail={handleSignUpEmail}
        onResetPassword={handleResetPassword}
        onClearError={() => setAuthError(null)}
        lang={lang}
        onToggleLang={toggleLang}
        authError={authError}
      />
    );
  }

  if (!isAccessVerified) {
    return (
      <VerifyEmailScreen
        email={firebaseUser.email || ''}
        lang={lang}
        onToggleLang={toggleLang}
        onCheckVerified={handleCheckVerified}
        onResendEmail={handleResendVerification}
        onSignOut={handleSignOut}
      />
    );
  }

  const userRole = portalUser?.role ?? 'viewer';
  const canEditRolling = userRole === 'admin' || userRole === 'rolling_operator';
  const canEditSteel = userRole === 'admin' || userRole === 'steel_operator';
  const isAdmin = userRole === 'admin';

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof LayoutDashboard;
    show: boolean;
  }> = [
    {
      id: 'overview',
      label: t(lang, 'Overview', 'ড্যাশবোর্ড'),
      icon: LayoutDashboard,
      show: true,
    },
    {
      id: 'steel',
      label: t(lang, 'Steel Mill', 'স্টিল মিল'),
      icon: Flame,
      show: true,
    },
    {
      id: 'rolling',
      label: t(lang, 'Rolling Mill', 'রোলিং মিল'),
      icon: Factory,
      show: true,
    },
    {
      id: 'compare',
      label: t(lang, 'Compare', 'তুলনা'),
      icon: GitCompareArrows,
      show: true,
    },
    {
      id: 'team',
      label: t(lang, 'Team', 'টিম'),
      icon: Users,
      show: isAdmin,
    },
  ];

  const handleOpenRollingShift = (shiftId: number) => {
    setSelectedRollingShiftId(shiftId);
    setActiveTab('rolling');
  };

  const handleSelectDateInMain = (date: string) => {
    setSelectedMainDate(date);
    setActiveTab('overview');
  };

  const viewFallback = (
    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
      {t(lang, 'Loading view...', 'ভিউ লোড হচ্ছে...')}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F1F5F9] flex flex-col">
      {/* Single sleek 3-zone header */}
      <header className="bg-slate-950 text-white border-b border-slate-800 sticky top-0 z-30 no-print">
        <div className="max-w-[1400px] mx-auto px-3 sm:px-6 lg:px-8">
          <div className="h-12 md:h-14 flex items-center justify-between gap-4 md:gap-8">
            {/* Zone 1: Brand mark */}
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className="flex items-center gap-2.5 shrink-0 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <span className="h-7 w-7 md:h-8 md:w-8 rounded-md bg-amber-500 text-slate-950 font-extrabold flex items-center justify-center text-xs md:text-sm select-none">
                CS
              </span>
              <span className="text-sm md:text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0">
                Captain Steel
              </span>
            </button>

            {/* Zone 2: Desktop concise text nav links */}
            <nav
              aria-label="Dashboard sections"
              className="hidden md:flex items-center gap-1 lg:gap-2"
            >
              {navItems
                .filter((item) => item.show)
                .map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={`relative px-3 py-2 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                        isActive
                          ? 'text-amber-400'
                          : 'text-slate-300 hover:text-white hover:bg-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{item.label}</span>
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-3 -bottom-[11px] h-0.5 bg-amber-400 rounded-full"
                        />
                      )}
                    </button>
                  );
                })}
            </nav>

            {/* Zone 3: Global controls & user identity */}
            <div className="flex items-center gap-2 shrink-0">
              <div className="hidden lg:flex items-center gap-1.5 text-xs text-slate-300 pr-2 border-r border-slate-800 max-w-[220px]">
                <span className="truncate font-medium text-slate-100">
                  {portalUser?.displayName || firebaseUser.email}
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="text-slate-400 whitespace-nowrap shrink-0">
                  {ROLE_LABELS[userRole][lang]}
                </span>
              </div>

              {(canEditRolling || canEditSteel) && (
                <button
                  type="button"
                  onClick={() => setSheetsModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 text-emerald-300 border border-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  title={t(lang, 'Link & sync Google Sheets', 'Google Sheets সিঙ্ক')}
                >
                  <Sheet className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t(lang, 'Sync', 'সিঙ্ক')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadPortalData()}
                disabled={dataLoading}
                className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                title={t(lang, 'Refresh data', 'ডেটা রিফ্রেশ করুন')}
                aria-label="Refresh data"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${dataLoading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={toggleLang}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-amber-300 hover:bg-slate-800 border border-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{lang === 'en' ? 'বাংলা' : 'EN'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                title={`${portalUser?.displayName || firebaseUser.email} (${ROLE_LABELS[userRole][lang]}) — ${t(lang, 'Sign out', 'সাইন-আউট')}`}
                aria-label="Sign out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1400px] w-full mx-auto px-2 sm:px-6 lg:px-8 pt-3 pb-20 md:py-6 space-y-4">
        {(dataError || syncError) && (
          <div className="p-3.5 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between gap-4">
            <span className="break-words min-w-0">{dataError || syncError}</span>
            <button
              type="button"
              onClick={() => void loadPortalData()}
              className="text-xs font-semibold underline whitespace-nowrap cursor-pointer"
            >
              {t(lang, 'Retry', 'আবার চেষ্টা')}
            </button>
          </div>
        )}

        {activeTab === 'overview' && (
          <ExecutiveView
            lang={lang}
            loading={dataLoading}
            rollingShifts={rollingShifts}
            steelHeats={steelHeats}
            selectedDate={selectedMainDate}
            onSelectedDateChange={setSelectedMainDate}
            onNavigateTab={(tab) => setActiveTab(tab)}
            onOpenRollingShift={handleOpenRollingShift}
            onOpenSheetSync={
              canEditRolling || canEditSteel ? () => setSheetsModalOpen(true) : undefined
            }
            canEditSteel={canEditSteel}
            canEditRolling={canEditRolling}
            preparedBy={portalUser?.displayName || firebaseUser.email || undefined}
          />
        )}

        <Suspense fallback={viewFallback}>
          {activeTab === 'steel' && (
            <SteelMillsView
              lang={lang}
              heats={steelHeats}
              canEdit={canEditSteel}
              preparedBy={portalUser?.displayName || firebaseUser.email || undefined}
              onRefresh={loadPortalData}
            />
          )}

          {activeTab === 'rolling' && (
            <RollingMillsView
              lang={lang}
              shifts={rollingShifts}
              canEdit={canEditRolling}
              initialSelectedShiftId={selectedRollingShiftId}
              onConsumedInitialShift={() => setSelectedRollingShiftId(null)}
              preparedBy={portalUser?.displayName || firebaseUser.email || undefined}
              onRefresh={loadPortalData}
            />
          )}

          {activeTab === 'compare' && (
            <DailyCompareView
              lang={lang}
              rollingShifts={rollingShifts}
              steelHeats={steelHeats}
              preparedBy={portalUser?.displayName || firebaseUser.email || undefined}
              onSelectDateInMain={handleSelectDateInMain}
            />
          )}

          {activeTab === 'team' && isAdmin && portalUser && (
            <TeamRolesView
              lang={lang}
              currentUser={portalUser}
              rollingShifts={rollingShifts}
              steelHeats={steelHeats}
            />
          )}
        </Suspense>
      </main>

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile dashboard sections"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-slate-950 border-t border-slate-800 flex items-stretch justify-around no-print"
      >
        {navItems
          .filter((item) => item.show)
          .map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex-1 py-2 px-1 flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors cursor-pointer ${
                  isActive ? 'text-amber-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
      </nav>

      {sheetsModalOpen && (
        <Suspense fallback={null}>
          <GoogleSheetsSyncModal
            open={sheetsModalOpen}
            onClose={() => setSheetsModalOpen(false)}
            lang={lang}
            canEditRolling={canEditRolling}
            canEditSteel={canEditSteel}
            onSynced={loadPortalData}
          />
        </Suspense>
      )}

      <MobilePrintModal />
    </div>
  );
}
