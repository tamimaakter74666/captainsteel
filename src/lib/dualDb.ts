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
  saveRollingShiftToFirestore,
  saveSteelHeatToFirestore,
  updateUserRoleInFirestore,
  upsertRoleInviteInFirestore,
  type RollingShiftPayload,
  type SteelHeatPayload,
} from './firestoreDb.ts';
import type {
  PortalUser,
  RoleInvite,
  RollingShiftRecord,
  SteelHeatRecord,
  UserRole,
} from '../types/portal.ts';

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
    console.warn('Firestore user profile check skipped:', err);
    return null;
  });

  const [meRes, dashRes] = await Promise.all([
    callSqlApi<{ user: PortalUser }>('/api/me'),
    callSqlApi<{ rollingShifts: RollingShiftRecord[]; steelHeats: SteelHeatRecord[] }>(
      '/api/dashboard',
    ),
  ]);

  const fsUser = await fsUserPromise;

  if (meRes.ok && dashRes.ok && meRes.data?.user && dashRes.data) {
    // Sync SQL recordId to Firestore profile in background if changed
    if (fsUser && fsUser.id !== meRes.data.user.id) {
      void ensurePortalUserInFirestore(meRes.data.user.id).catch(() => {});
    }
    return {
      user: meRes.data.user,
      rollingShifts: dashRes.data.rollingShifts ?? [],
      steelHeats: dashRes.data.steelHeats ?? [],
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
      await saveRollingShiftToFirestore(payload, saved.id, !isCreate);
    } catch (err) {
      console.warn('Firestore mirror warning (rolling shift saved in SQL):', err);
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
    } catch (err) {
      console.warn('Firestore mirror delete warning (rolling shift deleted in SQL):', err);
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
    // Mirror imported shifts into Firestore
    try {
      await importRollingShiftsToFirestore(shifts);
    } catch (err) {
      console.warn('Firestore mirror import warning (rolling shifts):', err);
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
      await saveSteelHeatToFirestore(payload, saved.id, !isCreate);
    } catch (err) {
      console.warn('Firestore mirror warning (steel heat saved in SQL):', err);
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
    } catch (err) {
      console.warn('Firestore mirror delete warning (steel heat deleted in SQL):', err);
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
    try {
      await importSteelHeatsToFirestore(heats);
    } catch (err) {
      console.warn('Firestore mirror import warning (steel heats):', err);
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
    return {
      users: sqlRes.data.users ?? [],
      invites: sqlRes.data.invites ?? [],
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
): Promise<RoleInvite> {
  const sqlRes = await callSqlApi<{ invite: RoleInvite }>('/api/team/invites', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim(), role, note: note.trim() }),
  });

  if (sqlRes.ok && sqlRes.data?.invite) {
    try {
      await upsertRoleInviteInFirestore(email, role, note, sqlRes.data.invite.id);
    } catch (err) {
      console.warn('Firestore mirror warning (role invite):', err);
    }
    return sqlRes.data.invite;
  }

  if (sqlRes.unavailable) {
    return upsertRoleInviteInFirestore(email, role, note);
  }

  throw new Error(sqlRes.error || 'Failed to save role assignment.');
}

export async function updateUserRoleDual(
  user: PortalUser,
  newRole: UserRole,
): Promise<PortalUser> {
  const sqlRes = await callSqlApi<{ user: PortalUser }>(`/api/team/users/${user.id}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ role: newRole }),
  });

  if (sqlRes.ok && sqlRes.data?.user) {
    try {
      await updateUserRoleInFirestore(user.uid, newRole, user.email);
    } catch (err) {
      console.warn('Firestore mirror warning (user role update):', err);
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
  const sqlRes = await callSqlApi(`/api/team/invites/${invite.id}`, { method: 'DELETE' });

  if (sqlRes.ok) {
    try {
      await deleteRoleInviteFromFirestore(invite.email);
    } catch (err) {
      console.warn('Firestore mirror warning (delete invite):', err);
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
): Promise<{ rollingCount: number; steelCount: number }> {
  let rollingCount = 0;
  let steelCount = 0;
  for (const s of rollingShifts.slice(0, 100)) {
    await saveRollingShiftToFirestore(
      {
        shiftDate: s.shiftDate,
        productSize: s.productSize,
        startTime: s.startTime,
        endTime: s.endTime,
        slotDurationMin: s.slotDurationMin,
        chargeType: s.chargeType,
        initialBilletWeightKg: s.initialBilletWeightKg,
        hotBurningLossPct: s.hotBurningLossPct,
        reheatBurningLossPct: s.reheatBurningLossPct,
        headTailLossKg: s.headTailLossKg,
        coldShearLossPct: s.coldShearLossPct,
        notes: s.notes,
        hourlyLogs: s.hourlyLogs,
        faultLogs: s.faultLogs,
      },
      s.id,
      true,
    );
    rollingCount += 1;
  }
  for (const h of steelHeats.slice(0, 500)) {
    await saveSteelHeatToFirestore(
      {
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
      },
      h.id,
      true,
    );
    steelCount += 1;
  }
  return { rollingCount, steelCount };
}

export { readApiJson };
