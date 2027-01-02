import { asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import {
  roleInvites,
  rollingFaultLogs,
  rollingHourlyLogs,
  rollingShifts,
  steelHeats,
  users,
} from './schema.ts';
import {
  isSuperadminEmail,
  SUPERADMIN_EMAIL,
  type ChargeType,
  type FaultCategory,
  type HeatingType,
  type PortalUser,
  type RoleInvite,
  type RollingShiftRecord,
  type ShiftName,
  type SteelHeatRecord,
  type UserRole,
} from '../types/portal.ts';
import { normalizeHourlyLogs } from '../lib/calculations.ts';

const OWNER_ADMIN_EMAIL = SUPERADMIN_EMAIL;
const SUPERADMIN_PROTECTED_MSG =
  'Superadmin account is permanently protected and cannot be modified or removed.';

function sanitizeDbError(context: string, error: unknown): Error {
  console.error(`Database error [${context}]:`, error);
  return new Error('Database operation failed. Please try again shortly.', { cause: error });
}

export async function getOrCreatePortalUser(
  uid: string,
  email: string,
  displayName = '',
): Promise<PortalUser> {
  const normalizedEmail = email.trim().toLowerCase();
  try {
    const existingRows = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    if (existingRows.length > 0) {
      const existing = existingRows[0];
      const shouldUpgradeOwner =
        normalizedEmail === OWNER_ADMIN_EMAIL && existing.role !== 'admin';
      const updatedDisplay = displayName || existing.displayName;
      if (
        shouldUpgradeOwner ||
        existing.email !== normalizedEmail ||
        existing.displayName !== updatedDisplay
      ) {
        const [updated] = await db
          .update(users)
          .set({
            email: normalizedEmail,
            displayName: updatedDisplay,
            role: shouldUpgradeOwner ? 'admin' : existing.role,
            updatedAt: new Date(),
          })
          .where(eq(users.id, existing.id))
          .returning();
        return {
          id: updated.id,
          uid: updated.uid,
          email: updated.email,
          displayName: updated.displayName,
          role: updated.role as UserRole,
          createdAt: updated.createdAt.toISOString(),
        };
      }
      return {
        id: existing.id,
        uid: existing.uid,
        email: existing.email,
        displayName: existing.displayName,
        role: existing.role as UserRole,
        createdAt: existing.createdAt.toISOString(),
      };
    }

    // Check if an admin pre-assigned a role for this email
    const inviteRows = await db
      .select()
      .from(roleInvites)
      .where(eq(roleInvites.email, normalizedEmail))
      .limit(1);

    const assignedRole: UserRole =
      normalizedEmail === OWNER_ADMIN_EMAIL
        ? 'admin'
        : inviteRows.length > 0
          ? (inviteRows[0].role as UserRole)
          : 'viewer';

    const [created] = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        displayName: displayName || normalizedEmail.split('@')[0] || 'Team Member',
        role: assignedRole,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          displayName: displayName || normalizedEmail.split('@')[0] || 'Team Member',
          updatedAt: new Date(),
        },
      })
      .returning();

    return {
      id: created.id,
      uid: created.uid,
      email: created.email,
      displayName: created.displayName,
      role: created.role as UserRole,
      createdAt: created.createdAt.toISOString(),
    };
  } catch (error) {
    throw sanitizeDbError('getOrCreatePortalUser', error);
  }
}

export async function listUsersAndInvites(): Promise<{
  users: PortalUser[];
  invites: RoleInvite[];
}> {
  try {
    const [userRows, inviteRows] = await Promise.all([
      db.select().from(users).orderBy(asc(users.email)),
      db.select().from(roleInvites).orderBy(desc(roleInvites.createdAt)),
    ]);

    return {
      users: userRows.map((u) => ({
        id: u.id,
        uid: u.uid,
        email: u.email,
        displayName: u.displayName,
        role: u.role as UserRole,
        createdAt: u.createdAt.toISOString(),
      })),
      invites: inviteRows.map((i) => ({
        id: i.id,
        email: i.email,
        role: i.role as UserRole,
        note: i.note,
        createdAt: i.createdAt.toISOString(),
      })),
    };
  } catch (error) {
    throw sanitizeDbError('listUsersAndInvites', error);
  }
}

export async function updateUserRole(userId: number, role: UserRole): Promise<PortalUser | null> {
  try {
    const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!target) return null;
    if (isSuperadminEmail(target.email)) {
      throw new Error(SUPERADMIN_PROTECTED_MSG);
    }
    const [updated] = await db
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return {
      id: updated.id,
      uid: updated.uid,
      email: updated.email,
      displayName: updated.displayName,
      role: updated.role as UserRole,
      createdAt: updated.createdAt.toISOString(),
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Superadmin')) {
      throw error;
    }
    throw sanitizeDbError('updateUserRole', error);
  }
}

export async function upsertRoleInvite(
  email: string,
  role: UserRole,
  note = '',
): Promise<RoleInvite> {
  const normalizedEmail = email.trim().toLowerCase();
  if (isSuperadminEmail(normalizedEmail)) {
    throw new Error(SUPERADMIN_PROTECTED_MSG);
  }
  try {
    const [invite] = await db
      .insert(roleInvites)
      .values({ email: normalizedEmail, role, note: note.trim() })
      .onConflictDoUpdate({
        target: roleInvites.email,
        set: { role, note: note.trim() },
      })
      .returning();

    // Also update existing user account if already registered
    await db
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.email, normalizedEmail));

    return {
      id: invite.id,
      email: invite.email,
      role: invite.role as UserRole,
      note: invite.note,
      createdAt: invite.createdAt.toISOString(),
    };
  } catch (error) {
    throw sanitizeDbError('upsertRoleInvite', error);
  }
}

export async function deleteRoleInvite(inviteId: number): Promise<boolean> {
  try {
    const [target] = await db
      .select()
      .from(roleInvites)
      .where(eq(roleInvites.id, inviteId))
      .limit(1);
    if (!target) return false;
    if (isSuperadminEmail(target.email)) {
      throw new Error(SUPERADMIN_PROTECTED_MSG);
    }
    const deleted = await db
      .delete(roleInvites)
      .where(eq(roleInvites.id, inviteId))
      .returning({ id: roleInvites.id });
    return deleted.length > 0;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Superadmin')) {
      throw error;
    }
    throw sanitizeDbError('deleteRoleInvite', error);
  }
}

export async function listRollingShifts(): Promise<RollingShiftRecord[]> {
  try {
    const shifts = await db
      .select()
      .from(rollingShifts)
      .orderBy(desc(rollingShifts.shiftDate), desc(rollingShifts.id))
      .limit(100);

    if (shifts.length === 0) return [];
    const shiftIds = shifts.map((s) => s.id);

    const [hourlyRows, faultRows] = await Promise.all([
      db
        .select()
        .from(rollingHourlyLogs)
        .where(inArray(rollingHourlyLogs.shiftId, shiftIds))
        .orderBy(asc(rollingHourlyLogs.shiftId), asc(rollingHourlyLogs.slotOrder)),
      db
        .select()
        .from(rollingFaultLogs)
        .where(inArray(rollingFaultLogs.shiftId, shiftIds))
        .orderBy(asc(rollingFaultLogs.shiftId), asc(rollingFaultLogs.id)),
    ]);

    const hourlyMap = new Map<number, typeof hourlyRows>();
    for (const row of hourlyRows) {
      const list = hourlyMap.get(row.shiftId) ?? [];
      list.push(row);
      hourlyMap.set(row.shiftId, list);
    }

    const faultMap = new Map<number, typeof faultRows>();
    for (const row of faultRows) {
      const list = faultMap.get(row.shiftId) ?? [];
      list.push(row);
      faultMap.set(row.shiftId, list);
    }

    return shifts.map((s) => ({
      id: s.id,
      shiftDate: s.shiftDate,
      productSize: s.productSize,
      startTime: s.startTime,
      endTime: s.endTime,
      slotDurationMin: s.slotDurationMin,
      chargeType: s.chargeType as ChargeType,
      initialBilletWeightKg: Number(s.initialBilletWeightKg),
      billetFt: Number(s.billetFt ?? 5),
      hotBurningLossPct: Number(s.hotBurningLossPct),
      reheatBurningLossPct: Number(s.reheatBurningLossPct),
      headTailLossKg: Number(s.headTailLossKg),
      coldShearLossPct: Number(s.coldShearLossPct),
      notes: s.notes,
      createdByUid: s.createdByUid,
      createdByEmail: s.createdByEmail,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
      hourlyLogs: normalizeHourlyLogs(
        (hourlyMap.get(s.id) ?? []).map((h) => ({
          id: h.id,
          slotOrder: h.slotOrder,
          timeSlot: h.timeSlot,
          counterReading: h.counterReading,
          heatingType: h.heatingType as HeatingType,
          billetFt: h.billetFt === null || h.billetFt === undefined ? null : Number(h.billetFt),
          billetWeightKg:
            h.billetWeightKg === null || h.billetWeightKg === undefined
              ? null
              : Number(h.billetWeightKg),
          notes: h.notes,
        })),
      ),
      faultLogs: (faultMap.get(s.id) ?? []).map((f) => ({
        id: f.id,
        startTime: f.startTime,
        endTime: f.endTime,
        category: f.category as FaultCategory,
        description: f.description,
      })),
    }));
  } catch (error) {
    throw sanitizeDbError('listRollingShifts', error);
  }
}

export interface UpsertRollingShiftInput {
  shiftDate: string;
  productSize: string;
  startTime: string;
  endTime: string;
  slotDurationMin: number;
  chargeType: ChargeType;
  initialBilletWeightKg: number;
  billetFt: number;
  hotBurningLossPct: number;
  reheatBurningLossPct: number;
  headTailLossKg: number;
  coldShearLossPct: number;
  notes: string;
  hourlyLogs: Array<{
    slotOrder: number;
    timeSlot: string;
    counterReading: number | null;
    heatingType: HeatingType;
    billetFt?: number | null;
    billetWeightKg?: number | null;
    notes?: string;
  }>;
  faultLogs: Array<{
    startTime: string;
    endTime: string;
    category: FaultCategory;
    description: string;
  }>;
}

export async function createRollingShift(
  input: UpsertRollingShiftInput,
  actor: { uid: string; email: string },
): Promise<RollingShiftRecord> {
  try {
    const normalizedHourly = normalizeHourlyLogs(input.hourlyLogs);

    const createdId = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(rollingShifts)
        .values({
          shiftDate: input.shiftDate,
          productSize: input.productSize,
          startTime: input.startTime,
          endTime: input.endTime,
          slotDurationMin: input.slotDurationMin,
          chargeType: input.chargeType,
          initialBilletWeightKg: input.initialBilletWeightKg.toFixed(2),
          billetFt: (input.billetFt ?? 5).toFixed(2),
          hotBurningLossPct: input.hotBurningLossPct.toFixed(3),
          reheatBurningLossPct: input.reheatBurningLossPct.toFixed(3),
          headTailLossKg: input.headTailLossKg.toFixed(2),
          coldShearLossPct: input.coldShearLossPct.toFixed(3),
          notes: input.notes,
          createdByUid: actor.uid,
          createdByEmail: actor.email,
        })
        .returning({ id: rollingShifts.id });

      if (normalizedHourly.length > 0) {
        await tx.insert(rollingHourlyLogs).values(
          normalizedHourly.map((row, idx) => ({
            shiftId: inserted.id,
            slotOrder: idx,
            timeSlot: row.timeSlot,
            counterReading: row.counterReading,
            hourlyPcs: row.hourlyPcs,
            cumulativePcs: row.cumulativePcs,
            heatingType: row.heatingType,
            billetFt:
              row.billetFt !== null && row.billetFt !== undefined && Number.isFinite(row.billetFt)
                ? row.billetFt.toFixed(2)
                : null,
            billetWeightKg:
              row.billetWeightKg !== null &&
              row.billetWeightKg !== undefined &&
              Number.isFinite(row.billetWeightKg)
                ? row.billetWeightKg.toFixed(2)
                : null,
            notes: row.notes,
          })),
        );
      }

      if (input.faultLogs.length > 0) {
        await tx.insert(rollingFaultLogs).values(
          input.faultLogs.map((f) => ({
            shiftId: inserted.id,
            startTime: f.startTime,
            endTime: f.endTime,
            category: f.category,
            description: f.description,
          })),
        );
      }

      return inserted.id;
    });

    const all = await listRollingShifts();
    const created = all.find((s) => s.id === createdId);
    if (!created) {
      throw new Error('Created rolling shift could not be reloaded.');
    }
    return created;
  } catch (error) {
    throw sanitizeDbError('createRollingShift', error);
  }
}

export async function updateRollingShift(
  shiftId: number,
  input: UpsertRollingShiftInput,
): Promise<RollingShiftRecord | null> {
  try {
    const normalizedHourly = normalizeHourlyLogs(input.hourlyLogs);

    const updatedOk = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: rollingShifts.id })
        .from(rollingShifts)
        .where(eq(rollingShifts.id, shiftId))
        .limit(1);
      if (!existing) return false;

      await tx
        .update(rollingShifts)
        .set({
          shiftDate: input.shiftDate,
          productSize: input.productSize,
          startTime: input.startTime,
          endTime: input.endTime,
          slotDurationMin: input.slotDurationMin,
          chargeType: input.chargeType,
          initialBilletWeightKg: input.initialBilletWeightKg.toFixed(2),
          billetFt: (input.billetFt ?? 5).toFixed(2),
          hotBurningLossPct: input.hotBurningLossPct.toFixed(3),
          reheatBurningLossPct: input.reheatBurningLossPct.toFixed(3),
          headTailLossKg: input.headTailLossKg.toFixed(2),
          coldShearLossPct: input.coldShearLossPct.toFixed(3),
          notes: input.notes,
          updatedAt: new Date(),
        })
        .where(eq(rollingShifts.id, shiftId));

      await tx.delete(rollingHourlyLogs).where(eq(rollingHourlyLogs.shiftId, shiftId));
      await tx.delete(rollingFaultLogs).where(eq(rollingFaultLogs.shiftId, shiftId));

      if (normalizedHourly.length > 0) {
        await tx.insert(rollingHourlyLogs).values(
          normalizedHourly.map((row, idx) => ({
            shiftId,
            slotOrder: idx,
            timeSlot: row.timeSlot,
            counterReading: row.counterReading,
            hourlyPcs: row.hourlyPcs,
            cumulativePcs: row.cumulativePcs,
            heatingType: row.heatingType,
            billetFt:
              row.billetFt !== null && row.billetFt !== undefined && Number.isFinite(row.billetFt)
                ? row.billetFt.toFixed(2)
                : null,
            billetWeightKg:
              row.billetWeightKg !== null &&
              row.billetWeightKg !== undefined &&
              Number.isFinite(row.billetWeightKg)
                ? row.billetWeightKg.toFixed(2)
                : null,
            notes: row.notes,
          })),
        );
      }

      if (input.faultLogs.length > 0) {
        await tx.insert(rollingFaultLogs).values(
          input.faultLogs.map((f) => ({
            shiftId,
            startTime: f.startTime,
            endTime: f.endTime,
            category: f.category,
            description: f.description,
          })),
        );
      }

      return true;
    });

    if (!updatedOk) return null;
    const all = await listRollingShifts();
    return all.find((s) => s.id === shiftId) ?? null;
  } catch (error) {
    throw sanitizeDbError('updateRollingShift', error);
  }
}

export async function deleteRollingShift(shiftId: number): Promise<boolean> {
  try {
    const deleted = await db
      .delete(rollingShifts)
      .where(eq(rollingShifts.id, shiftId))
      .returning({ id: rollingShifts.id });
    return deleted.length > 0;
  } catch (error) {
    throw sanitizeDbError('deleteRollingShift', error);
  }
}

function mapSteelHeatRow(h: typeof steelHeats.$inferSelect): SteelHeatRecord {
  return {
    id: h.id,
    heatDate: h.heatDate,
    dayBn: h.dayBn,
    heatNumber: h.heatNumber,
    patchingLife: h.patchingLife,
    shiftName: h.shiftName as ShiftName,
    startTime: h.startTime,
    endTime: h.endTime,
    durationMin: h.durationMin,
    billetFt: Number(h.billetFt),
    fieldPcs: h.fieldPcs,
    hotChargingPcs: h.hotChargingPcs,
    totalWeightKg: Number(h.totalWeightKg),
    burningLossPct: Number(h.burningLossPct),
    electricityUnitsTotal: Number(h.electricityUnitsTotal),
    electricityKwhPerMt: Number(h.electricityKwhPerMt),
    chemicalKgTotal: Number(h.chemicalKgTotal),
    chemicalGPerKg: Number(h.chemicalGPerKg),
    malLossKg: Number(h.malLossKg),
    ladleReturnKg: Number(h.ladleReturnKg),
    loadKw: Number(h.loadKw),
    notes: h.notes,
    supervisor: h.supervisor,
    createdByUid: h.createdByUid,
    createdByEmail: h.createdByEmail,
    createdAt: h.createdAt.toISOString(),
    updatedAt: h.updatedAt.toISOString(),
  };
}

export async function listSteelHeats(): Promise<SteelHeatRecord[]> {
  try {
    const rows = await db
      .select()
      .from(steelHeats)
      .orderBy(desc(steelHeats.heatDate), desc(steelHeats.id))
      .limit(1000);

    return rows.map(mapSteelHeatRow);
  } catch (error) {
    throw sanitizeDbError('listSteelHeats', error);
  }
}

export interface UpsertSteelHeatInput {
  heatDate: string;
  dayBn?: string;
  heatNumber: string;
  patchingLife?: number;
  shiftName: ShiftName;
  startTime: string;
  endTime: string;
  durationMin: number;
  billetFt?: number;
  fieldPcs: number;
  hotChargingPcs: number;
  totalWeightKg: number;
  burningLossPct: number;
  electricityUnitsTotal?: number;
  electricityKwhPerMt: number;
  chemicalKgTotal?: number;
  chemicalGPerKg: number;
  malLossKg?: number;
  ladleReturnKg?: number;
  loadKw?: number;
  notes: string;
  supervisor?: string;
}

export async function createSteelHeat(
  input: UpsertSteelHeatInput,
  actor: { uid: string; email: string },
): Promise<SteelHeatRecord> {
  try {
    const totalMt = input.totalWeightKg / 1000;
    const unitsTotal = Number(input.electricityUnitsTotal) || 0;
    const derivedKwhPerMt =
      unitsTotal > 0 && totalMt > 0 ? unitsTotal / totalMt : Number(input.electricityKwhPerMt) || 0;
    const chemKgTotal = Number(input.chemicalKgTotal) || 0;
    const derivedChemGPerKg =
      chemKgTotal > 0 && input.totalWeightKg > 0
        ? (chemKgTotal * 1000) / input.totalWeightKg
        : Number(input.chemicalGPerKg) || 0;

    const [inserted] = await db
      .insert(steelHeats)
      .values({
        heatDate: input.heatDate,
        dayBn: input.dayBn ?? '',
        heatNumber: input.heatNumber,
        patchingLife: Math.max(0, Math.round(Number(input.patchingLife) || 0)),
        shiftName: input.shiftName,
        startTime: input.startTime,
        endTime: input.endTime,
        durationMin: input.durationMin,
        billetFt: (Number(input.billetFt) || 5).toFixed(2),
        fieldPcs: input.fieldPcs,
        hotChargingPcs: input.hotChargingPcs,
        totalWeightKg: input.totalWeightKg.toFixed(2),
        burningLossPct: input.burningLossPct.toFixed(3),
        electricityUnitsTotal: unitsTotal.toFixed(2),
        electricityKwhPerMt: derivedKwhPerMt.toFixed(2),
        chemicalKgTotal: chemKgTotal.toFixed(2),
        chemicalGPerKg: derivedChemGPerKg.toFixed(2),
        malLossKg: (Number(input.malLossKg) || 0).toFixed(2),
        ladleReturnKg: (Number(input.ladleReturnKg) || 0).toFixed(2),
        loadKw: (Number(input.loadKw) || 0).toFixed(2),
        notes: input.notes,
        supervisor: input.supervisor ?? '',
        createdByUid: actor.uid,
        createdByEmail: actor.email,
      })
      .returning();

    return mapSteelHeatRow(inserted);
  } catch (error) {
    throw sanitizeDbError('createSteelHeat', error);
  }
}

export async function updateSteelHeat(
  heatId: number,
  input: UpsertSteelHeatInput,
): Promise<SteelHeatRecord | null> {
  try {
    const totalMt = input.totalWeightKg / 1000;
    const unitsTotal = Number(input.electricityUnitsTotal) || 0;
    const derivedKwhPerMt =
      unitsTotal > 0 && totalMt > 0 ? unitsTotal / totalMt : Number(input.electricityKwhPerMt) || 0;
    const chemKgTotal = Number(input.chemicalKgTotal) || 0;
    const derivedChemGPerKg =
      chemKgTotal > 0 && input.totalWeightKg > 0
        ? (chemKgTotal * 1000) / input.totalWeightKg
        : Number(input.chemicalGPerKg) || 0;

    const [updated] = await db
      .update(steelHeats)
      .set({
        heatDate: input.heatDate,
        dayBn: input.dayBn ?? '',
        heatNumber: input.heatNumber,
        patchingLife: Math.max(0, Math.round(Number(input.patchingLife) || 0)),
        shiftName: input.shiftName,
        startTime: input.startTime,
        endTime: input.endTime,
        durationMin: input.durationMin,
        billetFt: (Number(input.billetFt) || 5).toFixed(2),
        fieldPcs: input.fieldPcs,
        hotChargingPcs: input.hotChargingPcs,
        totalWeightKg: input.totalWeightKg.toFixed(2),
        burningLossPct: input.burningLossPct.toFixed(3),
        electricityUnitsTotal: unitsTotal.toFixed(2),
        electricityKwhPerMt: derivedKwhPerMt.toFixed(2),
        chemicalKgTotal: chemKgTotal.toFixed(2),
        chemicalGPerKg: derivedChemGPerKg.toFixed(2),
        malLossKg: (Number(input.malLossKg) || 0).toFixed(2),
        ladleReturnKg: (Number(input.ladleReturnKg) || 0).toFixed(2),
        loadKw: (Number(input.loadKw) || 0).toFixed(2),
        notes: input.notes,
        supervisor: input.supervisor ?? '',
        updatedAt: new Date(),
      })
      .where(eq(steelHeats.id, heatId))
      .returning();

    if (!updated) return null;
    return mapSteelHeatRow(updated);
  } catch (error) {
    throw sanitizeDbError('updateSteelHeat', error);
  }
}

export async function deleteSteelHeat(heatId: number): Promise<boolean> {
  try {
    const deleted = await db
      .delete(steelHeats)
      .where(eq(steelHeats.id, heatId))
      .returning({ id: steelHeats.id });
    return deleted.length > 0;
  } catch (error) {
    throw sanitizeDbError('deleteSteelHeat', error);
  }
}
