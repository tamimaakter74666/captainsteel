import { authFetch, readApiJson } from './firebase.ts';
import {
  deleteRoleInviteFromFirestore,
  deleteRollingShiftFromFirestore,
  deleteSteelHeatFromFirestore,
  ensurePortalUserInFirestore,
  generateNumericRecordId,
  importRollingShiftsToFirestore,
  importSteelHeatsToFirestore,
  loadDashboardFromFirestore,
  loadTeamFromFirestore,
  sanitizeRollingPayload,
  sanitizeSteelPayload,
  saveRollingShiftToFirestore,
  saveSteelHeatToFirestore,
  updateUserRoleInFirestore,
  upsertRoleInviteInFirestore,
  type RollingShiftPayload,
  type SteelHeatPayload,
} from './firestoreDb.ts';
import {
  isSuperadminEmail,
  type PortalUser,
  type RoleInvite,
  type RollingShiftRecord,
  type SteelHeatRecord,
  type UserRole,
} from '../types/portal.ts';

type SyncErrorListener = (error: string | null) => void;
const syncErrorListeners = new Set<SyncErrorListener>();
let lastFirestoreSyncError: string | null = null;
let autoSyncInFlight = false;

export function subscribeFirestoreSyncError(listener: SyncErrorListener): () => void {
  syncErrorListeners.add(listener);
  listener(lastFirestoreSyncError);
  return () => {
    syncErrorListeners.delete(listener);
  };
}

function formatFirestoreSyncError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string | null };
    if (parsed && parsed.error) {
      const target = parsed.path ? ` (${parsed.operationType ?? 'sync'} ${parsed.path})` : '';
      return `Firestore sync failed${target}: ${parsed.error}`;
    }
  } catch {
    // not JSON
  }
  return `Firestore sync failed: ${raw}`;
}

function reportFirestoreSyncError(err: unknown | null): void {
  lastFirestoreSyncError = err === null ? null : formatFirestoreSyncError(err);
  if (err !== null) {
    console.error(lastFirestoreSyncError);
  }
  for (const listener of syncErrorListeners) {
    listener(lastFirestoreSyncError);
  }
}

function toRollingPayload(s: RollingShiftRecord): RollingShiftPayload {
  return {
    shiftDate: s.shiftDate,
    productSize: s.productSize,
    startTime: s.startTime,
    endTime: s.endTime,
    slotDurationMin: s.slotDurationMin,
    chargeType: s.chargeType,
    initialBilletWeightKg: s.initialBilletWeightKg,
    billetFt: s.billetFt,
    hotBurningLossPct: s.hotBurningLossPct,
    reheatBurningLossPct: s.reheatBurningLossPct,
    headTailLossKg: s.headTailLossKg,
    coldShearLossPct: s.coldShearLossPct,
    notes: s.notes,
    hourlyLogs: s.hourlyLogs,
    faultLogs: s.faultLogs,
  };
}

function toSteelPayload(h: SteelHeatRecord): SteelHeatPayload {
  return {
    heatDate: h.heatDate,
    dayBn: h.dayBn,
    heatNumber: h.heatNumber,
    patchingLife: h.patchingLife,
    shiftName: h.shiftName,
    startTime: h.startTime,
    endTime: h.endTime,
    durationMin: h.durationMin,
    billetFt: h.billetFt,
    fieldPcs: h.fieldPcs,
    hotChargingPcs: h.hotChargingPcs,
    totalWeightKg: h.totalWeightKg,
    burningLossPct: h.burningLossPct,
    electricityUnitsTotal: h.electricityUnitsTotal,
    electricityKwhPerMt: h.electricityKwhPerMt,
    chemicalKgTotal: h.chemicalKgTotal,
    chemicalGPerKg: h.chemicalGPerKg,
    malLossKg: h.malLossKg,
    ladleReturnKg: h.ladleReturnKg,
    loadKw: h.loadKw,
    notes: h.notes,
    supervisor: h.supervisor,
  };
}

function rollingFingerprint(s: RollingShiftRecord): string {
  const { createdByUid: _ignored, ...comparable } = sanitizeRollingPayload(
    toRollingPayload(s),
    s.id,
    '',
  );
  return JSON.stringify(comparable);
}

function steelFingerprint(h: SteelHeatRecord): string {
  const { createdByUid: _ignored, ...comparable } = sanitizeSteelPayload(
    toSteelPayload(h),
    h.id,
    '',
  );
  return JSON.stringify(comparable);
}

interface SqlResult<T = Record<string, any>> {
  ok: boolean;
  unavailable: boolean;
  status: number;
  data: T | null;
  error?: string;
}

async function callSqlApi<T = Record<string, any>>(
  input: string,
  init: RequestInit = {},
): Promise<SqlResult<T>> {
  try {
    const res = await authFetch(input, init);
    const text = await res.text();
    const trimmed = text.trimStart();

    if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html') || trimmed.startsWith('<')) {
      return {
        ok: false,
        unavailable: true,
        status: res.status,
        data: null,
        error: 'SQL API returned HTML (backend not configured).',
      };
    }

    const parsed = trimmed ? (JSON.parse(trimmed) as any) : {};
    if (!res.ok) {
      const unavailable = res.status === 503 || res.status === 502 || res.status === 504;
      return {
        ok: false,
        unavailable,
        status: res.status,
        data: null,
        error: parsed?.error || `Request failed (${res.status})`,
      };
    }

    return { ok: true, unavailable: false, status: res.status, data: parsed as T };
  } catch (err) {
    // Fallback gracefully on network/HTML errors
    return {
      ok: false,
      unavailable: true,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : 'Unable to reach SQL API.',
    };
  }
}

export async function fetchPortalSession(): Promise<{
  user: PortalUser | null;
  rollingShifts: RollingShiftRecord[];
  steelHeats: SteelHeatRecord[];
  activeSource: 'both' | 'sql' | 'firestore';
}> {
  // Always ensure user exists in Firestore so Firestore rules recognize the portal member
  const fsUserPromise = ensurePortalUserInFirestore().catch((err) => {
    reportFirestoreSyncError(err);
    return null;
  });

  const [meRes, dashRes] = await Promise.all([
    callSqlApi<{ user: PortalUser }>('/api/me'),
    callSqlApi<{ rollingShifts: RollingShiftRecord[]; steelHeats: SteelHeatRecord[] }>(
      '/api/dashboard',
    ),
  ]);

  let fsUser = await fsUserPromise;

  if (meRes.ok && dashRes.ok && meRes.data?.user && dashRes.data) {
    const sqlUser = meRes.data.user;
    const rollingShifts = dashRes.data.rollingShifts ?? [];
    const steelHeats = dashRes.data.steelHeats ?? [];

    // Sync SQL recordId to Firestore profile if needed
    if (!fsUser || fsUser.id !== sqlUser.id) {
      try {
        fsUser = await ensurePortalUserInFirestore(sqlUser.id);
      } catch (err) {
        reportFirestoreSyncError(err);
      }
    }

    // Automatically mirror any missing or modified SQL records into Firestore (delta sync: 0 writes if already synced)
    if (fsUser && sqlUser.role !== 'viewer' && !autoSyncInFlight) {
      autoSyncInFlight = true;
      void syncSqlSnapshotToFirestore(rollingShifts, steelHeats, {
        role: sqlUser.role,
        force: false,
      })
        .then(() => {
          reportFirestoreSyncError(null);
        })
        .catch((err) => {
          reportFirestoreSyncError(err);
        })
        .finally(() => {
          autoSyncInFlight = false;
        });
    }

    return {
      user: sqlUser,
      rollingShifts,
      steelHeats,
      activeSource: fsUser ? 'both' : 'sql',
    };
  }

  // Fallback seamlessly to Firestore when SQL/Supabase is unconfigured (503) or unreachable
  if (meRes.unavailable || dashRes.unavailable) {
    const fsData = await loadDashboardFromFirestore();
    return {
      user: fsUser,
      rollingShifts: fsData.rollingShifts,
      steelHeats: fsData.steelHeats,
      activeSource: 'firestore',
    };
  }

  throw new Error(meRes.error || dashRes.error || 'Failed to load portal data.');
}

export async function saveRollingShiftDual(
  payload: RollingShiftPayload,
  existingId: number | null,
): Promise<RollingShiftRecord> {
  const isCreate = existingId === null;
  const sqlRes = await callSqlApi<{ shift: RollingShiftRecord }>(
    isCreate ? '/api/rolling/shifts' : `/api/rolling/shifts/${existingId}`,
    {
      method: isCreate ? 'POST' : 'PUT',
      body: JSON.stringify(payload),
    },
  );

  if (sqlRes.ok && sqlRes.data?.shift) {
    const saved = sqlRes.data.shift;
    // Mirror to Firestore so both databases stay in sync
    try {
      await ensurePortalUserInFirestore();
      await saveRollingShiftToFirestore(payload, saved.id, !isCreate);
      reportFirestoreSyncError(null);
    } catch (err) {
      reportFirestoreSyncError(err);
    }
    return saved;
  }

  if (sqlRes.unavailable) {
    const targetId = isCreate ? generateNumericRecordId() : existingId;
    return saveRollingShiftToFirestore(payload, targetId, !isCreate);
  }

  throw new Error(sqlRes.error || 'Failed to save shift.');
}

export async function deleteRollingShiftDual(shiftId: number): Promise<void> {
  const sqlRes = await callSqlApi(`/api/rolling/shifts/${shiftId}`, { method: 'DELETE' });

  if (sqlRes.ok) {
    try {
      await deleteRollingShiftFromFirestore(shiftId);
      reportFirestoreSyncError(null);
    } catch (err) {
      reportFirestoreSyncError(err);
    }
    return;
  }

  if (sqlRes.unavailable) {
    await deleteRollingShiftFromFirestore(shiftId);
    return;
  }

  throw new Error(sqlRes.error || 'Failed to delete shift.');
}

export async function importRollingShiftsDual(
  shifts: RollingShiftPayload[],
): Promise<{ insertedCount: number; skippedCount: number }> {
  const sqlRes = await callSqlApi<{ insertedCount: number; skippedCount: number }>(
    '/api/rolling/shifts/import',
    {
      method: 'POST',
      body: JSON.stringify({ shifts }),
    },
  );

  if (sqlRes.ok && sqlRes.data) {
    // Mirror using real SQL IDs so updates/deletes stay aligned across both databases
    try {
      const latestDash = await callSqlApi<{
        rollingShifts: RollingShiftRecord[];
        steelHeats: SteelHeatRecord[];
      }>('/api/dashboard');
      if (latestDash.ok && latestDash.data) {
        await syncSqlSnapshotToFirestore(latestDash.data.rollingShifts ?? [], [], {
          role: 'rolling_operator',
          force: false,
        });
        reportFirestoreSyncError(null);
      }
    } catch (err) {
      reportFirestoreSyncError(err);
    }
    return {
      insertedCount: sqlRes.data.insertedCount ?? 0,
      skippedCount: sqlRes.data.skippedCount ?? 0,
    };
  }

  if (sqlRes.unavailable) {
    return importRollingShiftsToFirestore(shifts);
  }

  throw new Error(sqlRes.error || 'Failed to import Rolling Mills shifts.');
}

export async function saveSteelHeatDual(
  payload: SteelHeatPayload,
  existingId: number | null,
): Promise<SteelHeatRecord> {
  const isCreate = existingId === null;
  const sqlRes = await callSqlApi<{ heat: SteelHeatRecord }>(
    isCreate ? '/api/steel/heats' : `/api/steel/heats/${existingId}`,
    {
      method: isCreate ? 'POST' : 'PUT',
      body: JSON.stringify(payload),
    },
  );

  if (sqlRes.ok && sqlRes.data?.heat) {
    const saved = sqlRes.data.heat;
    try {
      await ensurePortalUserInFirestore();
      await saveSteelHeatToFirestore(payload, saved.id, !isCreate);
      reportFirestoreSyncError(null);
    } catch (err) {
      reportFirestoreSyncError(err);
    }
    return saved;
  }

  if (sqlRes.unavailable) {
    const targetId = isCreate ? generateNumericRecordId() : existingId;
    return saveSteelHeatToFirestore(payload, targetId, !isCreate);
  }

  throw new Error(sqlRes.error || 'Failed to save furnace heat.');
}

export async function deleteSteelHeatDual(heatId: number): Promise<void> {
  const sqlRes = await callSqlApi(`/api/steel/heats/${heatId}`, { method: 'DELETE' });

  if (sqlRes.ok) {
    try {
      await deleteSteelHeatFromFirestore(heatId);
      reportFirestoreSyncError(null);
    } catch (err) {
      reportFirestoreSyncError(err);
    }
    return;
  }

  if (sqlRes.unavailable) {
    await deleteSteelHeatFromFirestore(heatId);
    return;
  }

  throw new Error(sqlRes.error || 'Failed to delete heat.');
}

export async function importSteelHeatsDual(
  heats: SteelHeatPayload[],
): Promise<{ insertedCount: number; skippedCount: number }> {
  const sqlRes = await callSqlApi<{ insertedCount: number; skippedCount: number }>(
    '/api/steel/heats/import',
    {
      method: 'POST',
      body: JSON.stringify({ heats }),
    },
  );

  if (sqlRes.ok && sqlRes.data) {
    // Mirror using real SQL IDs so updates/deletes stay aligned across both databases
    try {
      const latestDash = await callSqlApi<{
        rollingShifts: RollingShiftRecord[];
        steelHeats: SteelHeatRecord[];
      }>('/api/dashboard');
      if (latestDash.ok && latestDash.data) {
        await syncSqlSnapshotToFirestore([], latestDash.data.steelHeats ?? [], {
          role: 'steel_operator',
          force: false,
        });
        reportFirestoreSyncError(null);
      }
    } catch (err) {
      reportFirestoreSyncError(err);
    }
    return {
      insertedCount: sqlRes.data.insertedCount ?? 0,
      skippedCount: sqlRes.data.skippedCount ?? 0,
    };
  }

  if (sqlRes.unavailable) {
    return importSteelHeatsToFirestore(heats);
  }

  throw new Error(sqlRes.error || 'Failed to import furnace heats.');
}

export async function fetchTeamDual(): Promise<{
  users: PortalUser[];
  invites: RoleInvite[];
}> {
  const sqlRes = await callSqlApi<{ users: PortalUser[]; invites: RoleInvite[] }>('/api/team');
  if (sqlRes.ok && sqlRes.data) {
    const sqlInvites = sqlRes.data.invites ?? [];
    let mergedInvites = sqlInvites;
    try {
      const fsTeam = await loadTeamFromFirestore();
      const verifiedByEmail = new Map<string, boolean>();
      for (const fsInv of fsTeam.invites) {
        verifiedByEmail.set(fsInv.email.trim().toLowerCase(), fsInv.manualVerified === true);
      }
      mergedInvites = sqlInvites.map((inv) => ({
        ...inv,
        manualVerified: verifiedByEmail.get(inv.email.trim().toLowerCase()) === true,
      }));
    } catch {
      // Keep SQL invites if Firestore read is unavailable
    }
    return {
      users: sqlRes.data.users ?? [],
      invites: mergedInvites,
    };
  }
  if (sqlRes.unavailable) {
    return loadTeamFromFirestore();
  }
  throw new Error(sqlRes.error || 'Failed to load team accounts.');
}

export async function upsertRoleInviteDual(
  email: string,
  role: UserRole,
  note: string,
  manualVerified?: boolean,
): Promise<RoleInvite> {
  if (isSuperadminEmail(email)) {
    throw new Error('Superadmin account is permanently protected and cannot be modified or removed.');
  }
  const sqlRes = await callSqlApi<{ invite: RoleInvite }>('/api/team/invites', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim(), role, note: note.trim() }),
  });

  if (sqlRes.ok && sqlRes.data?.invite) {
    let resolvedManualVerified = false;
    try {
      const mirrored = await upsertRoleInviteInFirestore(
        email,
        role,
        note,
        sqlRes.data.invite.id,
        manualVerified,
      );
      resolvedManualVerified = mirrored.manualVerified === true;
      reportFirestoreSyncError(null);
    } catch (err) {
      reportFirestoreSyncError(err);
      if (manualVerified !== undefined) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Saved role in SQL, but failed to update manual verification in Firestore: ${msg}`,
        );
      }
    }
    return { ...sqlRes.data.invite, manualVerified: resolvedManualVerified };
  }

  if (sqlRes.unavailable) {
    return upsertRoleInviteInFirestore(email, role, note, undefined, manualVerified);
  }

  throw new Error(sqlRes.error || 'Failed to save role assignment.');
}

export async function updateUserRoleDual(
  user: PortalUser,
  newRole: UserRole,
): Promise<PortalUser> {
  if (isSuperadminEmail(user.email)) {
    throw new Error('Superadmin account is permanently protected and cannot be modified or removed.');
  }
  const sqlRes = await callSqlApi<{ user: PortalUser }>(`/api/team/users/${user.id}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ role: newRole }),
  });

  if (sqlRes.ok && sqlRes.data?.user) {
    try {
      await updateUserRoleInFirestore(user.uid, newRole, user.email);
      reportFirestoreSyncError(null);
    } catch (err) {
      reportFirestoreSyncError(err);
    }
    return sqlRes.data.user;
  }

  if (sqlRes.unavailable) {
    await updateUserRoleInFirestore(user.uid, newRole, user.email);
    return { ...user, role: newRole };
  }

  throw new Error(sqlRes.error || 'Failed to update role.');
}

export async function deleteRoleInviteDual(invite: RoleInvite): Promise<void> {
  if (isSuperadminEmail(invite.email)) {
    throw new Error('Superadmin account is permanently protected and cannot be modified or removed.');
  }
  const sqlRes = await callSqlApi(`/api/team/invites/${invite.id}`, { method: 'DELETE' });

  if (sqlRes.ok) {
    try {
      await deleteRoleInviteFromFirestore(invite.email);
      reportFirestoreSyncError(null);
    } catch (err) {
      reportFirestoreSyncError(err);
    }
    return;
  }

  if (sqlRes.unavailable) {
    await deleteRoleInviteFromFirestore(invite.email);
    return;
  }

  throw new Error(sqlRes.error || 'Failed to remove assignment.');
}

export async function syncSqlSnapshotToFirestore(
  rollingShifts: RollingShiftRecord[],
  steelHeats: SteelHeatRecord[],
  options: { role?: UserRole; invites?: RoleInvite[]; force?: boolean } = {},
): Promise<{
  rollingCount: number;
  steelCount: number;
  inviteCount: number;
  unchangedCount: number;
}> {
  const role = options.role ?? 'admin';
  const canRolling = role === 'admin' || role === 'rolling_operator';
  const canSteel = role === 'admin' || role === 'steel_operator';
  const canInvites = role === 'admin' && Array.isArray(options.invites) && options.invites.length > 0;
  const force = options.force === true;

  if (!canRolling && !canSteel && !canInvites) {
    return { rollingCount: 0, steelCount: 0, inviteCount: 0, unchangedCount: 0 };
  }

  await ensurePortalUserInFirestore();

  const existing = await loadDashboardFromFirestore();
  const existingRollingMap = new Map<number, string>();
  for (const r of existing.rollingShifts) {
    existingRollingMap.set(r.id, rollingFingerprint(r));
  }
  const existingSteelMap = new Map<number, string>();
  for (const h of existing.steelHeats) {
    existingSteelMap.set(h.id, steelFingerprint(h));
  }

  let rollingCount = 0;
  let steelCount = 0;
  let inviteCount = 0;
  let unchangedCount = 0;

  if (canRolling) {
    for (const s of rollingShifts.slice(0, 100)) {
      const prevFp = existingRollingMap.get(s.id);
      const existsInFs = prevFp !== undefined;
      if (!force && existsInFs && prevFp === rollingFingerprint(s)) {
        unchangedCount += 1;
        continue;
      }
      await saveRollingShiftToFirestore(toRollingPayload(s), s.id, existsInFs, existsInFs);
      rollingCount += 1;
    }
  }

  if (canSteel) {
    for (const h of steelHeats.slice(0, 500)) {
      const prevFp = existingSteelMap.get(h.id);
      const existsInFs = prevFp !== undefined;
      if (!force && existsInFs && prevFp === steelFingerprint(h)) {
        unchangedCount += 1;
        continue;
      }
      await saveSteelHeatToFirestore(toSteelPayload(h), h.id, existsInFs, existsInFs);
      steelCount += 1;
    }
  }

  if (canInvites && options.invites) {
    for (const inv of options.invites.slice(0, 200)) {
      await upsertRoleInviteInFirestore(inv.email, inv.role, inv.note, inv.id);
      inviteCount += 1;
    }
  }

  reportFirestoreSyncError(null);
  return { rollingCount, steelCount, inviteCount, unchangedCount };
}

export { readApiJson };
