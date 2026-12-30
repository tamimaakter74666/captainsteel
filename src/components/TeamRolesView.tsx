import { useEffect, useState, type FormEvent } from 'react';
import { Trash2, UserPlus } from 'lucide-react';
import { authFetch, readApiJson } from '../lib/firebase.ts';
import type { PortalLang, PortalUser, RoleInvite, UserRole } from '../types/portal.ts';
import { ROLE_LABELS, t } from '../lib/i18n.ts';

interface TeamRolesViewProps {
  lang: PortalLang;
  currentUser: PortalUser;
}

const ROLE_OPTIONS: UserRole[] = ['admin', 'rolling_operator', 'steel_operator', 'viewer'];

export function TeamRolesView({ lang, currentUser }: TeamRolesViewProps) {
  const [users, setUsers] = useState<PortalUser[]>([]);
  const [invites, setInvites] = useState<RoleInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('rolling_operator');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadTeam = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/team');
      const data = await readApiJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load team accounts.');
      setUsers(data.users ?? []);
      setInvites(data.invites ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load team list.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTeam();
  }, []);

  const handleAssignInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/team/invites', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), role, note: note.trim() }),
      });
      const data = await readApiJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to save role assignment.');
      setEmail('');
      setNote('');
      setNotice(
        t(
          lang,
          'Role assignment saved. When that person signs in with Google, they will receive this access automatically.',
          'রোল নির্ধারণ সংরক্ষিত হয়েছে। এই ইমেইল দিয়ে Google সাইন-ইন করলে স্বয়ংক্রিয়ভাবে নির্ধারিত অ্যাক্সেস পাবেন।',
        ),
      );
      await loadTeam();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save assignment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangeUserRole = async (userId: number, newRole: UserRole) => {
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/team/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role: newRole }),
      });
      const data = await readApiJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to update role.');
      setUsers((prev) => prev.map((u) => (u.id === userId ? data.user : u)));
      setNotice(t(lang, 'Account role updated.', 'অ্যাকাউন্ট রোল আপডেট হয়েছে।'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    }
  };

  const handleDeleteInvite = async (inviteId: number) => {
    setError(null);
    try {
      const res = await authFetch(`/api/team/invites/${inviteId}`, { method: 'DELETE' });
      const data = await readApiJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to remove assignment.');
      setInvites((prev) => prev.filter((i) => i.id !== inviteId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove assignment.');
    }
  };

  return (
    <div className="bg-white sm:border sm:border-slate-200 sm:rounded-xl overflow-hidden divide-y divide-slate-200">
      <div className="px-3 sm:px-5 py-3">
        <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
          {t(lang, 'Team & Access', 'টিম ও অ্যাক্সেস')}
        </h1>
        <p className="mt-0.5 text-xs text-slate-500">
          {t(
            lang,
            'Assign Google accounts to Rolling, Steel, Admin, or Viewer.',
            'রোলিং, স্টিল মিল, অ্যাডমিন বা ভিউয়ার রোল নির্ধারণ করুন।',
          )}
        </p>
      </div>

      {error && (
        <div className="px-3 sm:px-5 py-2.5 text-xs text-red-700 bg-red-50">
          {error}
        </div>
      )}
      {notice && (
        <div className="px-3 sm:px-5 py-2.5 text-xs text-emerald-800 bg-emerald-50">
          {notice}
        </div>
      )}

      {/* Pre-assign form */}
      <form onSubmit={handleAssignInvite} className="px-3 sm:px-5 py-3.5 bg-slate-50/40">
        <h2 className="text-xs font-bold text-slate-900 mb-2.5">
          {t(lang, 'Assign Role by Google Email', 'Google ইমেইল দিয়ে রোল নির্ধারণ')}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
          <div className="md:col-span-4">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              {t(lang, 'Staff Email', 'স্টাফের ইমেইল')}
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="operator@gmail.com"
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              {t(lang, 'Role', 'রোল')}
            </label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            >
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r][lang]}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              {t(lang, 'Note (optional)', 'নোট (ঐচ্ছিক)')}
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t(lang, 'e.g., Night Shift Foreman', 'যেমন: রাতের শিফট')}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{t(lang, 'Assign', 'সেভ')}</span>
            </button>
          </div>
        </div>
      </form>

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
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-2.5 px-3 sm:px-5 min-w-0">
                    <div className="font-medium text-slate-900 truncate">
                      {u.displayName || u.email.split('@')[0]}
                      {u.uid === currentUser.uid && (
                        <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                          ({t(lang, 'You', 'আপনি')})
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono truncate max-w-[180px] sm:max-w-none">
                      {u.email}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 sm:px-5 text-right">
                    <select
                      value={u.role}
                      onChange={(e) => void handleChangeUserRole(u.id, e.target.value as UserRole)}
                      disabled={u.email.toLowerCase() === 'arafathislam279@gmail.com'}
                      className="px-2 py-1 text-[11px] font-medium border border-slate-300 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-500 max-w-[130px] sm:max-w-none"
                    >
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r][lang]}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pre-assigned Email Rules */}
      {invites.length > 0 && (
        <div>
          <div className="px-3 sm:px-5 py-2.5 border-b border-slate-100">
            <h2 className="text-xs font-bold text-slate-900">
              {t(lang, 'Pre-Assigned Email Roles', 'পূর্ব-নির্ধারিত ইমেইল রোল')}
            </h2>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-[11px] text-slate-500 border-b border-slate-200">
                <th className="py-2 px-3 sm:px-5 font-medium">{t(lang, 'Email', 'ইমেইল')}</th>
                <th className="py-2 px-2 sm:px-4 font-medium">{t(lang, 'Role', 'রোল')}</th>
                <th className="hidden sm:table-cell py-2 px-4 font-medium">{t(lang, 'Note', 'নোট')}</th>
                <th className="py-2 px-3 sm:px-5 font-medium text-right">{t(lang, 'Action', 'মুছুন')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invites.map((inv) => (
                <tr key={inv.id}>
                  <td className="py-2.5 px-3 sm:px-5 font-mono text-[11px] text-slate-900 truncate max-w-[140px] sm:max-w-none">
                    {inv.email}
                  </td>
                  <td className="py-2.5 px-2 sm:px-4 text-[11px] font-medium text-slate-700">
                    {ROLE_LABELS[inv.role][lang]}
                  </td>
                  <td className="hidden sm:table-cell py-2.5 px-4 text-xs text-slate-500">
                    {inv.note || '—'}
                  </td>
                  <td className="py-2.5 px-3 sm:px-5 text-right">
                    <button
                      type="button"
                      onClick={() => void handleDeleteInvite(inv.id)}
                      className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{t(lang, 'Remove', 'মুছুন')}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
