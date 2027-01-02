import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db } from './firebase.ts';
import {
  isSuperadminEmail,
  SUPERADMIN_EMAIL,
  type ChargeType,
  type FaultCategory,
  type HeatingType,
  type PortalUser,
  type RoleInvite,
  type RollingFaultLogItem,
  type RollingHourlyLogItem,
  type RollingShiftRecord,
  type ShiftName,
  type SteelHeatRecord,
  type UserRole,
} from '../types/portal.ts';
import { normalizeHourlyLogs } from './calculations.ts';

const OWNER_ADMIN_EMAIL = SUPERADMIN_EMAIL;
const SUPERADMIN_PROTECTED_MSG =
  'Superadmin account is permanently protected and cannot be modified or removed.';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const VALID_ROLES = new Set<UserRole>(['admin', 'rolling_operator', 'steel_operator', 'viewer']);
const VALID_CHARGE_TYPES = new Set<ChargeType>(['Hot Charging', 'Reheat (বাত্তি)', 'Both']);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  const str = typeof val === 'string' ? val.trim() : val == null ? fallback : String(val).trim();
  const base = str.length > 0 ? str : fallback;
  return base.slice(0, maxLen);
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNumber(val, min, max, fallback));
}

function safeDateString(val: unknown): string {
  const s = clampString(val, 10, '');
  if (DATE_PATTERN.test(s)) return s;
  return new Date().toISOString().slice(0, 10);
}

function timestampToIso(ts: unknown): string {
  if (ts && typeof (ts as Timestamp).toDate === 'function') {
    return (ts as Timestamp).toDate().toISOString();
  }
  if (typeof ts === 'string' && ts.length > 0) return ts;
  return new Date().toISOString();
}

export function generateNumericRecordId(): number {
  return Math.max(1, (Math.floor(Date.now()) % 1_900_000_000) + Math.floor(Math.random() * 1000));
}

export function rollingDocId(recordId: number): string {
  return `r_${Math.max(1, Math.round(recordId))}`;
}

export function steelDocId(recordId: number): string {
  return `s_${Math.max(1, Math.round(recordId))}`;
}

export async function inviteDocIdForEmail(email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const bytes = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function safeChargeType(val: unknown): ChargeType {
  if (typeof val === 'string' && VALID_CHARGE_TYPES.has(val as ChargeType)) {
    return val as ChargeType;
  }
  return 'Both';
}

function safeRole(val: unknown): UserRole {
  if (typeof val === 'string' && VALID_ROLES.has(val as UserRole)) {
    return val as UserRole;
  }
  return 'viewer';
}

export interface RollingShiftPayload {
  shiftDate: string;
  productSize: string;
  startTime: string;
  endTime: string;
  slotDurationMin: number;
  chargeType: ChargeType;
  initialBilletWeightKg: number;
  billetFt?: number;
  hotBurningLossPct: number;
  reheatBurningLossPct: number;
  headTailLossKg: number;
  coldShearLossPct: number;
  notes?: string;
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
    description?: string;
  }>;
}

export interface SteelHeatPayload {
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
  electricityKwhPerMt?: number;
  chemicalKgTotal?: number;
  chemicalGPerKg?: number;
  malLossKg?: number;
  ladleReturnKg?: number;
  loadKw?: number;
  notes?: string;
  supervisor?: string;
}

export function sanitizeRollingPayload(input: RollingShiftPayload, recordId: number, createdByUid: string) {
  const normalizedHourly = normalizeHourlyLogs(
    (input.hourlyLogs ?? []).slice(0, 96).map((h, idx) => ({
      slotOrder: idx,
      timeSlot: clampString(h.timeSlot, 80, `Slot ${idx + 1}`),
      counterReading:
        h.counterReading === null || h.counterReading === undefined || !Number.isFinite(Number(h.counterReading))
          ? null
          : clampInt(h.counterReading, 0, 100000, 0),
      heatingType: h.heatingType === 'Reheat (বাত্তি)' ? 'Reheat (বাত্তি)' : 'Hot Charging',
      billetFt:
        h.billetFt === null || h.billetFt === undefined || !Number.isFinite(Number(h.billetFt)) || Number(h.billetFt) <= 0
          ? null
          : clampNumber(h.billetFt, 0, 100, 5),
      billetWeightKg:
        h.billetWeightKg === null ||
        h.billetWeightKg === undefined ||
        !Number.isFinite(Number(h.billetWeightKg)) ||
        Number(h.billetWeightKg) <= 0
          ? null
          : clampNumber(h.billetWeightKg, 1, 5000, 120),
      notes: clampString(h.notes, 300, ''),
    })),
  );

  const faultLogs = (input.faultLogs ?? [])
    .slice(0, 40)
    .filter((f) => f.startTime?.trim() && f.endTime?.trim())
    .map((f) => ({
      startTime: clampString(f.startTime, 32, '00:00'),
      endTime: clampString(f.endTime, 32, '00:00'),
      category: f.category || 'Other',
      description: clampString(f.description, 300, ''),
    }));

  return {
    recordId: Math.max(1, Math.round(recordId)),
    shiftDate: safeDateString(input.shiftDate),
    productSize: clampString(input.productSize, 32, '10mm'),
    startTime: clampString(input.startTime, 32, '08:00 AM'),
    endTime: clampString(input.endTime, 32, '08:00 PM'),
    slotDurationMin: clampInt(input.slotDurationMin, 15, 1440, 60),
    chargeType: safeChargeType(input.chargeType),
    initialBilletWeightKg: clampNumber(input.initialBilletWeightKg, 1, 5000, 120),
    billetFt: clampNumber(input.billetFt, 0, 100, 5),
    hotBurningLossPct: clampNumber(input.hotBurningLossPct, 0, 20, 1.5),
    reheatBurningLossPct: clampNumber(input.reheatBurningLossPct, 0, 20, 3.0),
    headTailLossKg: clampNumber(input.headTailLossKg, 0, 500, 2.0),
    coldShearLossPct: clampNumber(input.coldShearLossPct, 0, 20, 1.0),
    notes: clampString(input.notes, 1000, ''),
    hourlyLogs: normalizedHourly.map((h) => ({
      slotOrder: h.slotOrder,
      timeSlot: h.timeSlot,
      counterReading: h.counterReading,
      hourlyPcs: h.hourlyPcs,
      cumulativePcs: h.cumulativePcs,
      heatingType: h.heatingType,
      billetFt: h.billetFt ?? null,
      billetWeightKg: h.billetWeightKg ?? null,
      notes: h.notes,
    })),
    faultLogs,
    createdByUid,
  };
}

export function sanitizeSteelPayload(input: SteelHeatPayload, recordId: number, createdByUid: string) {
  const totalWeightKg = clampNumber(input.totalWeightKg, 1, 500000, 1);
  const totalMt = totalWeightKg / 1000;
  const unitsTotal = clampNumber(input.electricityUnitsTotal, 0, 500000, 0);
  const derivedKwhPerMt =
    unitsTotal > 0 && totalMt > 0
      ? clampNumber(unitsTotal / totalMt, 0, 5000, 0)
      : clampNumber(input.electricityKwhPerMt, 0, 5000, 0);
  const chemKgTotal = clampNumber(input.chemicalKgTotal, 0, 50000, 0);
  const derivedChemGPerKg =
    chemKgTotal > 0 && totalWeightKg > 0
      ? clampNumber((chemKgTotal * 1000) / totalWeightKg, 0, 500, 0)
      : clampNumber(input.chemicalGPerKg, 0, 500, 0);

  return {
    recordId: Math.max(1, Math.round(recordId)),
    heatDate: safeDateString(input.heatDate),
    dayBn: clampString(input.dayBn, 40, ''),
    heatNumber: clampString(input.heatNumber, 24, 'H-1'),
    patchingLife: clampInt(input.patchingLife, 0, 1000, 0),
    shiftName: clampString(input.shiftName, 40, 'Day Shift'),
    startTime: clampString(input.startTime, 24, '08:00 AM'),
    endTime: clampString(input.endTime, 24, '10:00 AM'),
    durationMin: clampInt(input.durationMin, 1, 1440, 120),
    billetFt: clampNumber(input.billetFt, 0, 100, 5),
    fieldPcs: clampInt(input.fieldPcs, 0, 10000, 0),
    hotChargingPcs: clampInt(input.hotChargingPcs, 0, 10000, 0),
    totalWeightKg,
    burningLossPct: clampNumber(input.burningLossPct, 0, 20, 1.5),
    electricityUnitsTotal: unitsTotal,
    electricityKwhPerMt: derivedKwhPerMt,
    chemicalKgTotal: chemKgTotal,
    chemicalGPerKg: derivedChemGPerKg,
    malLossKg: clampNumber(input.malLossKg, 0, 50000, 0),
    ladleReturnKg: clampNumber(input.ladleReturnKg, 0, 50000, 0),
    loadKw: clampNumber(input.loadKw, 0, 100000, 0),
    notes: clampString(input.notes, 1000, ''),
    supervisor: clampString(input.supervisor, 120, ''),
    createdByUid,
  };
}

function mapRollingDoc(docId: string, data: Record<string, any>): RollingShiftRecord {
  const numericId = Number(data.recordId) || Math.abs(Number(docId.replace(/\D/g, ''))) || generateNumericRecordId();
  const hourlyRaw = Array.isArray(data.hourlyLogs) ? data.hourlyLogs : [];
  const faultRaw = Array.isArray(data.faultLogs) ? data.faultLogs : [];

  const hourlyLogs: RollingHourlyLogItem[] = normalizeHourlyLogs(
    hourlyRaw.map((h: any, idx: number) => ({
      slotOrder: Number(h.slotOrder ?? idx),
      timeSlot: String(h.timeSlot ?? `Slot ${idx + 1}`),
      counterReading: h.counterReading === null || h.counterReading === undefined ? null : Number(h.counterReading),
      heatingType: (h.heatingType === 'Reheat (বাত্তি)' ? 'Reheat (বাত্তি)' : 'Hot Charging') as HeatingType,
      billetFt:
        h.billetFt === null || h.billetFt === undefined || !Number.isFinite(Number(h.billetFt)) || Number(h.billetFt) <= 0
          ? null
          : Number(h.billetFt),
      billetWeightKg:
        h.billetWeightKg === null ||
        h.billetWeightKg === undefined ||
        !Number.isFinite(Number(h.billetWeightKg)) ||
        Number(h.billetWeightKg) <= 0
          ? null
          : Number(h.billetWeightKg),
      notes: String(h.notes ?? ''),
    })),
  );

  const faultLogs: RollingFaultLogItem[] = faultRaw.map((f: any) => ({
    startTime: String(f.startTime ?? ''),
    endTime: String(f.endTime ?? ''),
    category: (f.category ?? 'Other') as FaultCategory,
    description: String(f.description ?? ''),
  }));

  return {
    id: numericId,
    shiftDate: String(data.shiftDate ?? ''),
    productSize: String(data.productSize ?? ''),
    startTime: String(data.startTime ?? ''),
    endTime: String(data.endTime ?? ''),
    slotDurationMin: Number(data.slotDurationMin ?? 60),
    chargeType: safeChargeType(data.chargeType),
    initialBilletWeightKg: Number(data.initialBilletWeightKg ?? 120),
    billetFt: Number(data.billetFt ?? 5),
    hotBurningLossPct: Number(data.hotBurningLossPct ?? 1.5),
    reheatBurningLossPct: Number(data.reheatBurningLossPct ?? 3.0),
    headTailLossKg: Number(data.headTailLossKg ?? 2.0),
    coldShearLossPct: Number(data.coldShearLossPct ?? 1.0),
    notes: String(data.notes ?? ''),
    createdByUid: String(data.createdByUid ?? ''),
    createdByEmail: '',
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
    hourlyLogs,
    faultLogs,
  };
}

function mapSteelDoc(docId: string, data: Record<string, any>): SteelHeatRecord {
  const numericId = Number(data.recordId) || Math.abs(Number(docId.replace(/\D/g, ''))) || generateNumericRecordId();
  return {
    id: numericId,
    heatDate: String(data.heatDate ?? ''),
    dayBn: String(data.dayBn ?? ''),
    heatNumber: String(data.heatNumber ?? ''),
    patchingLife: Number(data.patchingLife ?? 0),
    shiftName: String(data.shiftName ?? 'Day Shift') as ShiftName,
    startTime: String(data.startTime ?? ''),
    endTime: String(data.endTime ?? ''),
    durationMin: Number(data.durationMin ?? 120),
    billetFt: Number(data.billetFt ?? 5),
    fieldPcs: Number(data.fieldPcs ?? 0),
    hotChargingPcs: Number(data.hotChargingPcs ?? 0),
    totalWeightKg: Number(data.totalWeightKg ?? 1),
    burningLossPct: Number(data.burningLossPct ?? 1.5),
    electricityUnitsTotal: Number(data.electricityUnitsTotal ?? 0),
    electricityKwhPerMt: Number(data.electricityKwhPerMt ?? 0),
    chemicalKgTotal: Number(data.chemicalKgTotal ?? 0),
    chemicalGPerKg: Number(data.chemicalGPerKg ?? 0),
    malLossKg: Number(data.malLossKg ?? 0),
    ladleReturnKg: Number(data.ladleReturnKg ?? 0),
    loadKw: Number(data.loadKw ?? 0),
    notes: String(data.notes ?? ''),
    supervisor: String(data.supervisor ?? ''),
    createdByUid: String(data.createdByUid ?? ''),
    createdByEmail: '',
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export async function ensurePortalUserInFirestore(
  preferredRecordId?: number,
): Promise<PortalUser | null> {
  const user = auth.currentUser;
  if (!user || !user.email) return null;

  const emailLower = user.email.trim().toLowerCase();
  const displayName = clampString(user.displayName || emailLower.split('@')[0], 120, 'Team Member');
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (snap.exists()) {
    const data = snap.data();
    const nextRecordId = preferredRecordId && preferredRecordId > 0 ? Math.round(preferredRecordId) : Number(data.recordId) || 1;
    const needsUpdate =
      (preferredRecordId && Number(data.recordId) !== nextRecordId) ||
      (displayName && data.displayName !== displayName);

    if (needsUpdate) {
      try {
        await updateDoc(userRef, {
          displayName,
          recordId: nextRecordId,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    }

    return {
      id: nextRecordId,
      uid: user.uid,
      email: emailLower,
      displayName: String(data.displayName || displayName),
      role: safeRole(data.role),
      createdAt: timestampToIso(data.createdAt),
    };
  }

  // First-time sign-in in Firestore: determine role safely matching rules
  let assignedRole: UserRole = emailLower === OWNER_ADMIN_EMAIL ? 'admin' : 'viewer';
  if (assignedRole !== 'admin') {
    try {
      const inviteId = await inviteDocIdForEmail(emailLower);
      const inviteDoc = await getDoc(doc(db, 'roleInvites', inviteId));
      if (inviteDoc.exists() && inviteDoc.data().email === emailLower) {
        assignedRole = safeRole(inviteDoc.data().role);
      }
    } catch {
      // Fall back to viewer if invite lookup fails
      assignedRole = 'viewer';
    }
  }

  const recordId = preferredRecordId && preferredRecordId > 0 ? Math.round(preferredRecordId) : generateNumericRecordId();
  try {
    await setDoc(userRef, {
      uid: user.uid,
      email: emailLower,
      displayName,
      role: assignedRole,
      recordId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, userPath);
  }

  return {
    id: recordId,
    uid: user.uid,
    email: emailLower,
    displayName,
    role: assignedRole,
    createdAt: new Date().toISOString(),
  };
}

export async function checkManualVerificationStatus(email: string): Promise<{
  approved: boolean;
  error?: string;
}> {
  const emailLower = email.trim().toLowerCase();
  if (!emailLower) return { approved: false };
  try {
    const idStr = await inviteDocIdForEmail(emailLower);
    const ref = doc(db, 'roleInvites', idStr);
    const snap = await getDocFromServer(ref);
    if (!snap.exists()) {
      return { approved: false };
    }
    const data = snap.data();
    const isApproved =
      String(data.email ?? '').trim().toLowerCase() === emailLower &&
      data.manualVerified === true;
    return { approved: isApproved };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Manual verification check failed:', msg);
    // Fall back to cache read only if server is temporarily offline
    try {
      const idStr = await inviteDocIdForEmail(emailLower);
      const cached = await getDoc(doc(db, 'roleInvites', idStr));
      if (cached.exists()) {
        const data = cached.data();
        const isApproved =
          String(data.email ?? '').trim().toLowerCase() === emailLower &&
          data.manualVerified === true;
        return { approved: isApproved };
      }
    } catch {
      // ignore fallback error
    }
    return { approved: false, error: msg };
  }
}

export async function checkManualVerificationInFirestore(email: string): Promise<boolean> {
  const result = await checkManualVerificationStatus(email);
  return result.approved;
}

export async function loadDashboardFromFirestore(): Promise<{
  rollingShifts: RollingShiftRecord[];
  steelHeats: SteelHeatRecord[];
}> {
  if (!auth.currentUser) {
    return { rollingShifts: [], steelHeats: [] };
  }

  let rollingSnap;
  try {
    const rq = query(
      collection(db, 'rollingShifts'),
      orderBy('shiftDate', 'desc'),
      limit(100),
    );
    rollingSnap = await getDocs(rq);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'rollingShifts');
  }

  let steelSnap;
  try {
    const sq = query(
      collection(db, 'steelHeats'),
      orderBy('heatDate', 'desc'),
      limit(1000),
    );
    steelSnap = await getDocs(sq);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'steelHeats');
  }

  const rollingShifts = rollingSnap.docs
    .map((d) => mapRollingDoc(d.id, d.data()))
    .sort((a, b) => b.shiftDate.localeCompare(a.shiftDate) || b.id - a.id);

  const steelHeats = steelSnap.docs
    .map((d) => mapSteelDoc(d.id, d.data()))
    .sort((a, b) => b.heatDate.localeCompare(a.heatDate) || b.id - a.id);

  return { rollingShifts, steelHeats };
}

export async function saveRollingShiftToFirestore(
  input: RollingShiftPayload,
  recordId: number,
  isUpdate: boolean,
  knownExists?: boolean,
): Promise<RollingShiftRecord> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');

  const idStr = rollingDocId(recordId);
  const path = `rollingShifts/${idStr}`;
  const ref = doc(db, 'rollingShifts', idStr);
  const payload = sanitizeRollingPayload(input, recordId, uid);

  if (isUpdate && knownExists !== false) {
    if (knownExists === true) {
      const { createdByUid: _ignored, ...updatable } = payload;
      try {
        await updateDoc(ref, {
          ...updatable,
          updatedAt: serverTimestamp(),
        });
        const nowIso = new Date().toISOString();
        return mapRollingDoc(idStr, { ...payload, createdAt: nowIso, updatedAt: nowIso });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (!msg.toLowerCase().includes('no document to update') && !msg.toLowerCase().includes('not-found')) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      }
    } else {
      let snap;
      try {
        snap = await getDoc(ref);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, path);
      }
      if (snap.exists()) {
        const { createdByUid: _ignored, ...updatable } = payload;
        try {
          await updateDoc(ref, {
            ...updatable,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
        const existingData = snap.data();
        return mapRollingDoc(idStr, {
          ...existingData,
          ...updatable,
          createdAt: existingData.createdAt,
          updatedAt: new Date().toISOString(),
        });
      }
    }
  }

  try {
    await setDoc(ref, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const nowIso = new Date().toISOString();
  return mapRollingDoc(idStr, { ...payload, createdAt: nowIso, updatedAt: nowIso });
}

export async function deleteRollingShiftFromFirestore(recordId: number): Promise<void> {
  const idStr = rollingDocId(recordId);
  const path = `rollingShifts/${idStr}`;
  try {
    await deleteDoc(doc(db, 'rollingShifts', idStr));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function importRollingShiftsToFirestore(
  shifts: RollingShiftPayload[],
): Promise<{ insertedCount: number; skippedCount: number }> {
  const { rollingShifts: existing } = await loadDashboardFromFirestore();
  const keys = new Set(
    existing.map(
      (s) => `${s.shiftDate}::${s.productSize.trim().toLowerCase()}::${s.startTime.trim().toLowerCase()}`,
    ),
  );
  let insertedCount = 0;
  let skippedCount = 0;
  for (const shift of shifts.slice(0, 60)) {
    const key = `${shift.shiftDate}::${shift.productSize.trim().toLowerCase()}::${shift.startTime.trim().toLowerCase()}`;
    if (keys.has(key)) {
      skippedCount += 1;
      continue;
    }
    const newId = generateNumericRecordId() + insertedCount;
    await saveRollingShiftToFirestore(shift, newId, false);
    keys.add(key);
    insertedCount += 1;
  }
  return { insertedCount, skippedCount };
}

export async function saveSteelHeatToFirestore(
  input: SteelHeatPayload,
  recordId: number,
  isUpdate: boolean,
  knownExists?: boolean,
): Promise<SteelHeatRecord> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');

  const idStr = steelDocId(recordId);
  const path = `steelHeats/${idStr}`;
  const ref = doc(db, 'steelHeats', idStr);
  const payload = sanitizeSteelPayload(input, recordId, uid);

  if (isUpdate && knownExists !== false) {
    if (knownExists === true) {
      const { createdByUid: _ignored, ...updatable } = payload;
      try {
        await updateDoc(ref, {
          ...updatable,
          updatedAt: serverTimestamp(),
        });
        const nowIso = new Date().toISOString();
        return mapSteelDoc(idStr, { ...payload, createdAt: nowIso, updatedAt: nowIso });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (!msg.toLowerCase().includes('no document to update') && !msg.toLowerCase().includes('not-found')) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      }
    } else {
      let snap;
      try {
        snap = await getDoc(ref);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, path);
      }
      if (snap.exists()) {
        const { createdByUid: _ignored, ...updatable } = payload;
        try {
          await updateDoc(ref, {
            ...updatable,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
        const existingData = snap.data();
        return mapSteelDoc(idStr, {
          ...existingData,
          ...updatable,
          createdAt: existingData.createdAt,
          updatedAt: new Date().toISOString(),
        });
      }
    }
  }

  try {
    await setDoc(ref, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const nowIso = new Date().toISOString();
  return mapSteelDoc(idStr, { ...payload, createdAt: nowIso, updatedAt: nowIso });
}

export async function deleteSteelHeatFromFirestore(recordId: number): Promise<void> {
  const idStr = steelDocId(recordId);
  const path = `steelHeats/${idStr}`;
  try {
    await deleteDoc(doc(db, 'steelHeats', idStr));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function importSteelHeatsToFirestore(
  heats: SteelHeatPayload[],
): Promise<{ insertedCount: number; skippedCount: number }> {
  const { steelHeats: existing } = await loadDashboardFromFirestore();
  const keys = new Set(
    existing.map((h) => `${h.heatDate}::${h.heatNumber.trim().toLowerCase()}`),
  );
  let insertedCount = 0;
  let skippedCount = 0;
  for (const heat of heats.slice(0, 500)) {
    const key = `${heat.heatDate}::${heat.heatNumber.trim().toLowerCase()}`;
    if (keys.has(key)) {
      skippedCount += 1;
      continue;
    }
    const newId = generateNumericRecordId() + insertedCount;
    await saveSteelHeatToFirestore(heat, newId, false);
    keys.add(key);
    insertedCount += 1;
  }
  return { insertedCount, skippedCount };
}

export async function loadTeamFromFirestore(): Promise<{
  users: PortalUser[];
  invites: RoleInvite[];
}> {
  let usersSnap;
  try {
    usersSnap = await getDocs(query(collection(db, 'users'), orderBy('email', 'asc'), limit(200)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }

  let invitesSnap;
  try {
    invitesSnap = await getDocs(
      query(collection(db, 'roleInvites'), orderBy('createdAt', 'desc'), limit(200)),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'roleInvites');
  }

  const users: PortalUser[] = usersSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: Number(data.recordId) || generateNumericRecordId(),
      uid: String(data.uid ?? d.id),
      email: String(data.email ?? ''),
      displayName: String(data.displayName ?? ''),
      role: safeRole(data.role),
      createdAt: timestampToIso(data.createdAt),
    };
  });

  const invites: RoleInvite[] = invitesSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: Number(data.recordId) || generateNumericRecordId(),
      email: String(data.email ?? ''),
      role: safeRole(data.role),
      note: String(data.note ?? ''),
      manualVerified: data.manualVerified === true,
      createdAt: timestampToIso(data.createdAt),
    };
  });

  return { users, invites };
}

export async function upsertRoleInviteInFirestore(
  email: string,
  role: UserRole,
  note = '',
  recordId?: number,
  manualVerified?: boolean,
): Promise<RoleInvite> {
  const emailLower = clampString(email, 255, '').toLowerCase();
  if (isSuperadminEmail(emailLower)) {
    throw new Error(SUPERADMIN_PROTECTED_MSG);
  }
  const safeNote = clampString(note, 200, '');
  const idStr = await inviteDocIdForEmail(emailLower);
  const path = `roleInvites/${idStr}`;
  const ref = doc(db, 'roleInvites', idStr);
  const nextRecordId = recordId && recordId > 0 ? Math.round(recordId) : generateNumericRecordId();

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  let resolvedManualVerified = manualVerified === true;
  if (snap.exists()) {
    const existingData = snap.data();
    resolvedManualVerified =
      manualVerified !== undefined ? manualVerified : existingData.manualVerified === true;
    try {
      await updateDoc(ref, {
        role,
        note: safeNote,
        recordId: nextRecordId,
        manualVerified: resolvedManualVerified,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  } else {
    try {
      await setDoc(ref, {
        email: emailLower,
        role,
        note: safeNote,
        recordId: nextRecordId,
        manualVerified: resolvedManualVerified,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  // Also update existing registered user doc
  try {
    const userSnap = await getDocs(
      query(collection(db, 'users'), where('email', '==', emailLower), limit(1)),
    );
    if (!userSnap.empty) {
      const uDoc = userSnap.docs[0];
      await updateDoc(doc(db, 'users', uDoc.id), {
        role,
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Ignore if caller doesn't have matching user yet
  }

  return {
    id: nextRecordId,
    email: emailLower,
    role,
    note: safeNote,
    manualVerified: resolvedManualVerified,
    createdAt: new Date().toISOString(),
  };
}

export async function updateUserRoleInFirestore(
  targetUid: string,
  newRole: UserRole,
  targetEmail: string,
): Promise<void> {
  if (isSuperadminEmail(targetEmail)) {
    throw new Error(SUPERADMIN_PROTECTED_MSG);
  }
  const path = `users/${targetUid}`;
  try {
    await updateDoc(doc(db, 'users', targetUid), {
      role: newRole,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteRoleInviteFromFirestore(email: string): Promise<void> {
  if (isSuperadminEmail(email)) {
    throw new Error(SUPERADMIN_PROTECTED_MSG);
  }
  const idStr = await inviteDocIdForEmail(email);
  const path = `roleInvites/${idStr}`;
  try {
    await deleteDoc(doc(db, 'roleInvites', idStr));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
