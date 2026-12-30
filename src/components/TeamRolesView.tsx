import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { createAccountForStaff, formatFirebaseAuthError } from '../lib/firebase.ts';
import {
  deleteRoleInviteDual,
  fetchTeamDual,
  syncSqlSnapshotToFirestore,
  updateUserRoleDual,
  upsertRoleInviteDual,
} from '../lib/dualDb.ts';
import {
  isSuperadminEmail,
  type PortalLang,
  type PortalUser,
  type RoleInvite,
  type RollingShiftRecord,
  type SteelHeatRecord,
  type UserRole,
} from '../types/portal.ts';
import { ROLE_LABELS, t } from '../lib/i18n.ts';

interface TeamRolesViewProps {
  lang: PortalLang;
  currentUser: PortalUser;
  rollingShifts?: RollingShiftRecord[];
  steelHeats?: SteelHeatRecord[];
}

interface CreatedAccountSummary {
  displayName: string;
  email: string;
  password: string;
  role: UserRole;
  verificationSent: boolean;
  manualVerified: boolean;
}

type TeamFormTab = 'create' | 'invite';

const ROLE_OPTIONS: UserRole[] = ['rolling_operator', 'steel_operator', 'viewer', 'admin'];

function generateTempPassword(length = 12): string {
  const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#$';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += charset[bytes[i] % charset.length];
  }
  return out;
}

export function TeamRolesView({
  lang,
  currentUser,
  rollingShifts = [],
  steelHeats = [],
}: TeamRolesViewProps) {
  const [users, setUsers] = useState<PortalUser[]>([]);
  const [invites, setInvites] = useState<RoleInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [formTab, setFormTab] = useState<TeamFormTab>('create');

  // Create Account form state
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [newRole, setNewRole] = useState<UserRole>('rolling_operator');
  const [newNote, setNewNote] = useState('');
  const [newManualVerify, setNewManualVerify] = useState(true);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [createdSummary, setCreatedSummary] = useState<CreatedAccountSummary | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Pre-assign invite form state
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('rolling_operator');
  const [note, setNote] = useState('');
  const [inviteManualVerify, setInviteManualVerify] = useState(false);
  const [togglingVerifyEmail, setTogglingVerifyEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [syncingMirror, setSyncingMirror] = useState(false);

  const loadTeam = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchTeamDual();
      setUsers(data.users);
      setInvites(data.invites);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load team list.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTeam();
  }, []);

  const handleGeneratePassword = () => {
    setNewPassword(generateTempPassword(12));
    setShowNewPassword(true);
  };

  const handleCreateAccount = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCreatedSummary(null);
    setCopiedCreds(false);

    const trimmedName = newFullName.trim();
    const trimmedEmail = newEmail.trim().toLowerCase();
    const trimmedNote = newNote.trim();

    if (!trimmedName) {
      setError(
        t(lang, 'Please enter the staff member’s full name.', 'স্টাফের পুরো নাম লিখুন।'),
      );
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError(
        t(lang, 'Please enter a valid email address.', 'সঠিক ইমেইল ঠিকানা লিখুন।'),
      );
      return;
    }
    if (isSuperadminEmail(trimmedEmail)) {
      setError(
        t(
          lang,
          'Superadmin account is permanently protected and cannot be modified or removed.',
          'সুপার অ্যাডমিন অ্যাকাউন্ট স্থায়ীভাবে সুরক্ষিত—এটি পরিবর্তন বা রিমুভ করা যাবে না।',
        ),
      );
      return;
    }
    if (newPassword.length < 6) {
      setError(
        t(
          lang,
          'Password must be at least 6 characters long.',
          'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।',
        ),
      );
      return;
    }

    setCreatingAccount(true);
    let createdAuth;
    try {
      createdAuth = await createAccountForStaff(trimmedEmail, newPassword, trimmedName);
    } catch (err) {
      setError(formatFirebaseAuthError(err, lang));
      setCreatingAccount(false);
      return;
    }

    // Account created in Firebase Auth; now pre-assign their role with the active Admin session.
    const noteToStore = trimmedNote || `${trimmedName}`;
    try {
      await upsertRoleInviteDual(
        createdAuth.email,
        newRole,
        noteToStore.slice(0, 200),
        newManualVerify,
      );
      setCreatedSummary({
        displayName: createdAuth.displayName,
        email: createdAuth.email,
        password: newPassword,
        role: newRole,
        verificationSent: createdAuth.verificationSent,
        manualVerified: newManualVerify,
      });
      setNewFullName('');
      setNewEmail('');
      setNewPassword('');
      setNewNote('');
      setShowNewPassword(false);
      await loadTeam();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save role assignment.';
      setError(
        t(
          lang,
          `Account created for ${createdAuth.email}, but saving the role failed: ${msg}. Please assign the role in the "Assign by Email" tab.`,
          `${createdAuth.email} অ্যাকাউন্ট তৈরি হয়েছে, কিন্তু রোল সেভ করা যায়নি: ${msg}। অনুগ্রহ করে "ইমেইলে রোল নির্ধারণ" ট্যাব থেকে রোল সেভ করুন।`,
        ),
      );
    } finally {
      setCreatingAccount(false);
    }
  };

  const handleCopyCredentials = async () => {
    if (!createdSummary) return;
    const text = [
      'Captain Steel & Re-Rolling Mills Portal',
      `Portal: ${window.location.origin}`,
      `Name: ${createdSummary.displayName}`,
      `Role: ${ROLE_LABELS[createdSummary.role].en}`,
      `Email: ${createdSummary.email}`,
      `Password: ${createdSummary.password}`,
      createdSummary.manualVerified
        ? 'Note: Your account is already approved — you can sign in immediately.'
        : 'Note: Please verify your email inbox once before first sign-in.',
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopiedCreds(true);
      setTimeout(() => setCopiedCreds(false), 2500);
    } catch {
      setError(
        t(
          lang,
          'Could not copy automatically. Please copy the email and password manually.',
          'অটো কপি করা যায়নি। অনুগ্রহ করে ইমেইল ও পাসওয়ার্ড ম্যানুয়ালি কপি করুন।',
        ),
      );
    }
  };

  const handleAssignInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    if (isSuperadminEmail(email)) {
      setError(
        t(
          lang,
          'Superadmin account is permanently protected and cannot be modified or removed.',
          'সুপার অ্যাডমিন অ্যাকাউন্ট স্থায়ীভাবে সুরক্ষিত—এটি পরিবর্তন বা রিমুভ করা যাবে না।',
        ),
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await upsertRoleInviteDual(email.trim(), role, note.trim(), inviteManualVerify);
      setEmail('');
      setNote('');
      setNotice(
        inviteManualVerify
          ? t(
              lang,
              'Role saved and email manually verified. They can sign in immediately without clicking an email link.',
              'রোল সেভ হয়েছে এবং ইমেইল ম্যানুয়ালি ভেরিফাই করা হয়েছে। ইমেইল লিংক ছাড়াই সাথে সাথে লগইন করতে পারবেন।',
            )
          : t(
              lang,
              'Role assignment saved. When that person signs in (Google or Email/Password), they will receive this access automatically.',
              'রোল নির্ধারণ সংরক্ষিত হয়েছে। এই ইমেইল দিয়ে Google বা Email/Password সাইন-ইন করলে স্বয়ংক্রিয়ভাবে নির্ধারিত অ্যাক্সেস পাবেন।',
            ),
      );
      await loadTeam();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save assignment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleInviteManualVerify = async (inv: RoleInvite) => {
    const nextValue = !inv.manualVerified;
    setTogglingVerifyEmail(inv.email);
    setError(null);
    setNotice(null);
    try {
      const updated = await upsertRoleInviteDual(inv.email, inv.role, inv.note, nextValue);
      setInvites((prev) =>
        prev.map((item) =>
          item.email.toLowerCase() === inv.email.toLowerCase()
            ? { ...item, manualVerified: updated.manualVerified === true }
            : item,
        ),
      );
      setNotice(
        nextValue
          ? t(
              lang,
              `${inv.email} has been manually verified inside the app.`,
              `${inv.email} অ্যাপের ভিতর থেকে ম্যানুয়ালি ভেরিফাই করা হয়েছে।`,
            )
          : t(
              lang,
              `Manual verification revoked for ${inv.email}.`,
              `${inv.email}-এর ম্যানুয়াল ভেরিফিকেশন বাতিল করা হয়েছে।`,
            ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update verification status.');
    } finally {
      setTogglingVerifyEmail(null);
    }
  };

  const handleChangeUserRole = async (targetUser: PortalUser, newRoleValue: UserRole) => {
    setError(null);
    setNotice(null);
    try {
      const updated = await updateUserRoleDual(targetUser, newRoleValue);
      setUsers((prev) => prev.map((u) => (u.uid === targetUser.uid ? updated : u)));
      setNotice(t(lang, 'Account role updated.', 'অ্যাকাউন্ট রোল আপডেট হয়েছে।'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    }
  };

  const handleDeleteInvite = async (invite: RoleInvite) => {
    setError(null);
    try {
      await deleteRoleInviteDual(invite);
      setInvites((prev) => prev.filter((i) => i.email !== invite.email));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove assignment.');
    }
  };

  const handleMirrorToFirestore = async () => {
    if (rollingShifts.length === 0 && steelHeats.length === 0 && invites.length === 0) return;
    setSyncingMirror(true);
    setError(null);
    setNotice(null);
    try {
      const result = await syncSqlSnapshotToFirestore(rollingShifts, steelHeats, {
        role: 'admin',
        invites,
        force: false,
      });
      const updatedTotal = result.rollingCount + result.steelCount + result.inviteCount;
      setNotice(
        updatedTotal === 0
          ? t(
              lang,
              `All ${result.unchangedCount} record(s) are already synced with Firestore.`,
              `সব ${result.unchangedCount}টি রেকর্ড আগেই Firestore-এর সাথে সিঙ্ক করা আছে।`,
            )
          : t(
              lang,
              `Synced ${result.rollingCount} rolling shift(s), ${result.steelCount} steel heat(s), and ${result.inviteCount} role invite(s) (${result.unchangedCount} unchanged).`,
              `${result.rollingCount}টি রোলিং শিফট, ${result.steelCount}টি স্টিল হিট এবং ${result.inviteCount}টি রোল ইনভাইট সিঙ্ক হয়েছে (${result.unchangedCount}টি অপরিবর্তিত)।`,
            ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync records to Firestore.');
    } finally {
      setSyncingMirror(false);
    }
  };

  return (
    <div className="bg-white sm:border sm:border-slate-200 sm:rounded-xl overflow-hidden divide-y divide-slate-200">
      <div className="px-3 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
            {t(lang, 'Team & Access', 'টিম ও অ্যাক্সেস')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            {t(
              lang,
              'Create staff accounts directly or assign roles for Email/Password and Google sign-in.',
              'সরাসরি নতুন স্টাফ অ্যাকাউন্ট তৈরি করুন অথবা Email/Password ও Google ইমেইলের রোল নির্ধারণ করুন।',
            )}
          </p>
        </div>
        {(rollingShifts.length > 0 || steelHeats.length > 0) && (
          <button
            type="button"
            onClick={() => void handleMirrorToFirestore()}
            disabled={syncingMirror}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingMirror ? 'animate-spin' : ''}`} />
            <span>{t(lang, 'Sync to Firestore', 'Firestore-এ সিঙ্ক')}</span>
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="px-3 sm:px-5 py-2.5 text-xs text-red-700 bg-red-50">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="px-3 sm:px-5 py-2.5 text-xs text-emerald-800 bg-emerald-50">
          {notice}
        </div>
      )}

      {/* Newly created credentials summary (in-memory only until dismissed) */}
      {createdSummary && (
        <div
          role="status"
          className="px-3 sm:px-5 py-3.5 bg-emerald-50/80 text-emerald-950"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed min-w-0">
                <p className="font-semibold text-emerald-950">
                  {t(
                    lang,
                    `Account created for ${createdSummary.displayName}`,
                    `${createdSummary.displayName}-এর অ্যাকাউন্ট তৈরি হয়েছে`,
                  )}
                </p>
                <p className="mt-1 text-emerald-900 font-mono break-all">
                  <span>{createdSummary.email}</span>
                  <span aria-hidden="true" className="mx-2 text-emerald-500">·</span>
                  <span>{createdSummary.password}</span>
                  <span aria-hidden="true" className="mx-2 text-emerald-500">·</span>
                  <span className="font-sans font-medium">
                    {ROLE_LABELS[createdSummary.role][lang]}
                  </span>
                </p>
                <p className="mt-1 text-[11px] text-emerald-800">
                  {createdSummary.manualVerified
                    ? t(
                        lang,
                        'Manually verified inside the app. They can sign in right away without clicking an email link.',
                        'অ্যাপের ভিতর থেকে ম্যানুয়ালি ভেরিফাই করা হয়েছে। ইমেইল লিংক ছাড়াই সাথে সাথে লগইন করতে পারবেন।',
                      )
                    : createdSummary.verificationSent
                      ? t(
                          lang,
                          'A verification email has been sent. Share the login details below — they can enter after clicking the email verification link once.',
                          'একটি ভেরিফিকেশন ইমেইল পাঠানো হয়েছে। নিচের লগইন তথ্য স্টাফকে দিন—ইমেইল লিংকে ক্লিক করে ভেরিফাই করলেই ঢুকতে পারবেন।',
                        )
                      : t(
                          lang,
                          'Account is ready with its role assigned. Approve manually in the list below or let the user resend verification.',
                          'অ্যাকাউন্ট ও রোল তৈরি হয়েছে। নিচের তালিকা থেকে ম্যানুয়ালি ভেরিফাই করুন অথবা ইউজার রিসেন্ড করতে পারবেন।',
                        )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyCredentials()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white hover:bg-emerald-100 border border-emerald-300 rounded-md cursor-pointer whitespace-nowrap"
              >
                {copiedCreds ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>
                  {copiedCreds
                    ? t(lang, 'Copied', 'কপি হয়েছে')
                    : t(lang, 'Copy Details', 'তথ্য কপি')}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setCreatedSummary(null)}
                aria-label={t(lang, 'Dismiss', 'বন্ধ করুন')}
                className="p-1.5 text-emerald-700 hover:text-emerald-950 rounded-md hover:bg-emerald-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Account Creation / Role Assignment section */}
      <div className="px-3 sm:px-5 py-4 bg-slate-50/40">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3.5">
          <div
            role="tablist"
            aria-label={t(lang, 'Add team member options', 'টিম সদস্য যোগ করার উপায়')}
            className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={formTab === 'create'}
              onClick={() => {
                setFormTab('create');
                setError(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                formTab === 'create'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t(lang, 'Create Account', 'অ্যাকাউন্ট তৈরি')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={formTab === 'invite'}
              onClick={() => {
                setFormTab('invite');
                setError(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                formTab === 'invite'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t(lang, 'Assign by Email', 'ইমেইলে রোল নির্ধারণ')}
            </button>
          </div>
        </div>

        {formTab === 'create' ? (
          <form onSubmit={handleCreateAccount} className="space-y-3" noValidate>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-3">
                <label
                  htmlFor="staff-create-name"
                  className="block text-[11px] font-medium text-slate-700 mb-1"
                >
                  {t(lang, 'Full Name', 'পুরো নাম')}
                </label>
                <input
                  id="staff-create-name"
                  type="text"
                  required
                  maxLength={120}
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  disabled={creatingAccount}
                  placeholder={t(lang, 'e.g. Rahim Uddin', 'যেমন: রহিম উদ্দিন')}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                />
              </div>

              <div className="md:col-span-3">
                <label
                  htmlFor="staff-create-email"
                  className="block text-[11px] font-medium text-slate-700 mb-1"
                >
                  {t(lang, 'Email Address', 'ইমেইল ঠিকানা')}
                </label>
                <input
                  id="staff-create-email"
                  type="email"
                  required
                  maxLength={255}
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  disabled={creatingAccount}
                  placeholder="operator@company.com"
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                />
              </div>

              <div className="md:col-span-3">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="staff-create-password"
                    className="block text-[11px] font-medium text-slate-700"
                  >
                    {t(lang, 'Temporary Password', 'পাসওয়ার্ড')}
                  </label>
                  <button
                    type="button"
                    onClick={handleGeneratePassword}
                    disabled={creatingAccount}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>{t(lang, 'Generate', 'তৈরি করুন')}</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="staff-create-password"
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={creatingAccount}
                    placeholder={t(lang, 'Min. 6 characters', 'কমপক্ষে ৬ অক্ষর')}
                    className="w-full h-9 pl-2.5 pr-9 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={
                      showNewPassword
                        ? t(lang, 'Hide password', 'পাসওয়ার্ড লুকান')
                        : t(lang, 'Show password', 'পাসওয়ার্ড দেখুন')
                    }
                    className="absolute right-0 top-0 h-9 w-9 flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {showNewPassword ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="md:col-span-3">
                <label
                  htmlFor="staff-create-role"
                  className="block text-[11px] font-medium text-slate-700 mb-1"
                >
                  {t(lang, 'Assigned Role', 'রোল')}
                </label>
                <select
                  id="staff-create-role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  disabled={creatingAccount}
                  className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                >
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r][lang]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-9">
                <label
                  htmlFor="staff-create-note"
                  className="block text-[11px] font-medium text-slate-700 mb-1"
                >
                  {t(lang, 'Note (optional)', 'নোট (ঐচ্ছিক)')}
                </label>
                <input
                  id="staff-create-note"
                  type="text"
                  maxLength={200}
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  disabled={creatingAccount}
                  placeholder={t(
                    lang,
                    'e.g., Night Shift Foreman, Rolling Line A',
                    'যেমন: রাতের শিফট ফোরম্যান, রোলিং লাইন এ',
                  )}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                />
              </div>
              <div className="md:col-span-3">
                <button
                  type="submit"
                  disabled={creatingAccount}
                  className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>
                    {creatingAccount
                      ? t(lang, 'Creating...', 'তৈরি হচ্ছে...')
                      : t(lang, 'Create Account', 'অ্যাকাউন্ট তৈরি করুন')}
                  </span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={newManualVerify}
                  onChange={(e) => setNewManualVerify(e.target.checked)}
                  disabled={creatingAccount}
                  className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span>
                  {t(
                    lang,
                    'Verify manually inside app (allow immediate login without email link)',
                    'অ্যাপের ভিতর থেকে ম্যানুয়ালি ভেরিফাই করুন (ইমেইল লিংক ছাড়াই লগইন)',
                  )}
                </span>
              </label>
              <span className="text-[11px] text-slate-500">
                {t(
                  lang,
                  'Your admin session stays signed in.',
                  'আপনার অ্যাডমিন সেশন লগআউট হবে না।',
                )}
              </span>
            </div>
          </form>
        ) : (
          <form onSubmit={handleAssignInvite} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
              <div className="md:col-span-4">
                <label
                  htmlFor="invite-email"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  {t(lang, 'Staff Email', 'স্টাফের ইমেইল')}
                </label>
                <input
                  id="invite-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="operator@gmail.com"
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                />
              </div>
              <div className="md:col-span-3">
                <label
                  htmlFor="invite-role"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  {t(lang, 'Role', 'রোল')}
                </label>
                <select
                  id="invite-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                >
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r][lang]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <label
                  htmlFor="invite-note"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  {t(lang, 'Note (optional)', 'নোট (ঐচ্ছিক)')}
                </label>
                <input
                  id="invite-note"
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t(lang, 'e.g., Night Shift Foreman', 'যেমন: রাতের শিফট')}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                />
              </div>
              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{t(lang, 'Assign', 'সেভ')}</span>
                </button>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={inviteManualVerify}
                onChange={(e) => setInviteManualVerify(e.target.checked)}
                disabled={submitting}
                className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>
                {t(
                  lang,
                  'Also verify manually (allow login without email link)',
                  'সাথে ম্যানুয়ালি ভেরিফাই করুন (ইমেইল লিংক ছাড়াই লগইন)',
                )}
              </span>
            </label>
          </form>
        )}
      </div>

      {/* Registered Users */}
      <div>
        <div className="px-3 sm:px-5 py-2.5 border-b border-slate-100">
          <h2 className="text-xs font-bold text-slate-900">
            {t(lang, 'Registered Accounts', 'নিবন্ধিত অ্যাকাউন্ট')}
          </h2>
        </div>
        {loading ? (
          <div className="p-4 text-xs text-slate-500">{t(lang, 'Loading team...', 'লোড হচ্ছে...')}</div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-[11px] text-slate-500 border-b border-slate-200">
                <th className="py-2 px-3 sm:px-5 font-medium">{t(lang, 'Name / Email', 'নাম / ইমেইল')}</th>
                <th className="py-2 px-3 sm:px-5 font-medium text-right">{t(lang, 'Role', 'রোল')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => {
                const isSuperadmin = isSuperadminEmail(u.email);
                return (
                  <tr key={u.id}>
                    <td className="py-2.5 px-3 sm:px-5 min-w-0">
                      <div className="font-medium text-slate-900 truncate flex items-center gap-1.5">
                        <span className="truncate">
                          {u.displayName || u.email.split('@')[0]}
                        </span>
                        {u.uid === currentUser.uid && (
                          <span className="text-[10px] font-normal text-slate-500 shrink-0">
                            ({t(lang, 'You', 'আপনি')})
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono truncate max-w-[180px] sm:max-w-none">
                        {u.email}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 sm:px-5 text-right whitespace-nowrap">
                      {isSuperadmin ? (
                        <span className="inline-flex items-center justify-end gap-1.5 text-[11px] font-semibold text-amber-800">
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {t(lang, 'Superadmin · Protected', 'সুপার অ্যাডমিন · সুরক্ষিত')}
                          </span>
                        </span>
                      ) : (
                        <select
                          value={u.role}
                          onChange={(e) => void handleChangeUserRole(u, e.target.value as UserRole)}
                          className="px-2 py-1 text-[11px] font-medium border border-slate-300 rounded-md bg-white max-w-[130px] sm:max-w-none"
                        >
                          {ROLE_OPTIONS.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r][lang]}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pre-assigned Email Rules */}
      {invites.length > 0 && (
        <div>
          <div className="px-3 sm:px-5 py-2.5 border-b border-slate-100">
            <h2 className="text-xs font-bold text-slate-900">
              {t(lang, 'Pre-Assigned Email Roles & Manual Verification', 'পূর্ব-নির্ধারিত ইমেইল রোল ও ম্যানুয়াল ভেরিফিকেশন')}
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[11px] text-slate-500 border-b border-slate-200">
                  <th className="py-2 px-3 sm:px-5 font-medium">{t(lang, 'Email', 'ইমেইল')}</th>
                  <th className="py-2 px-2 sm:px-4 font-medium">{t(lang, 'Role', 'রোল')}</th>
                  <th className="py-2 px-2 sm:px-4 font-medium">{t(lang, 'Verification', 'ভেরিফিকেশন')}</th>
                  <th className="hidden md:table-cell py-2 px-4 font-medium">{t(lang, 'Note', 'নোট')}</th>
                  <th className="py-2 px-3 sm:px-5 font-medium text-right">{t(lang, 'Action', 'অ্যাকশন')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invites.map((inv) => {
                  const isBusy = togglingVerifyEmail === inv.email;
                  return (
                    <tr key={inv.id}>
                      <td className="py-2.5 px-3 sm:px-5 font-mono text-[11px] text-slate-900 truncate max-w-[140px] sm:max-w-none">
                        {inv.email}
                      </td>
                      <td className="py-2.5 px-2 sm:px-4 text-[11px] font-medium text-slate-700 whitespace-nowrap">
                        {ROLE_LABELS[inv.role][lang]}
                      </td>
                      <td className="py-2.5 px-2 sm:px-4 whitespace-nowrap">
                        {inv.manualVerified ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>{t(lang, 'Verified', 'ভেরিফাইড')}</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500">
                            {t(lang, 'Pending', 'অপেক্ষমাণ')}
                          </span>
                        )}
                      </td>
                      <td className="hidden md:table-cell py-2.5 px-4 text-xs text-slate-500">
                        {inv.note || '—'}
                      </td>
                      <td className="py-2.5 px-3 sm:px-5 text-right whitespace-nowrap">
                        {isSuperadminEmail(inv.email) ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                            <span>{t(lang, 'Protected', 'সুরক্ষিত')}</span>
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleInviteManualVerify(inv)}
                              className={`text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                                inv.manualVerified
                                  ? 'text-slate-600 hover:text-slate-900'
                                  : 'text-amber-700 hover:text-amber-800 underline'
                              }`}
                            >
                              {isBusy
                                ? t(lang, 'Saving...', 'সেভ...')
                                : inv.manualVerified
                                  ? t(lang, 'Revoke', 'বাতিল')
                                  : t(lang, 'Verify Manually', 'ভেরিফাই করুন')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteInvite(inv)}
                              className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700 cursor-pointer"
                              title={t(lang, 'Remove', 'মুছুন')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">{t(lang, 'Remove', 'মুছুন')}</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
