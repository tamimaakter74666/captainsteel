export type UserRole = 'admin' | 'rolling_operator' | 'steel_operator' | 'viewer';
export type PortalLang = 'en' | 'bn';
export type HeatingType = 'Hot Charging' | 'Reheat (বাত্তি)';
export type ChargeType = 'Hot Charging' | 'Reheat (বাত্তি)' | 'Both';
export type FaultCategory = 'Other' | 'Mechanical' | 'Electrical' | 'Power Outage' | 'Setup';
export type ShiftName = 'Day Shift' | 'Night Shift' | 'Shift A' | 'Shift B' | 'Shift C' | (string & {});

export const SUPERADMIN_EMAIL = 'arafathislam279@gmail.com';

export function isSuperadminEmail(email?: string | null): boolean {
  return (email ?? '').trim().toLowerCase() === SUPERADMIN_EMAIL;
}

export interface PortalUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt?: string;
}

export interface RoleInvite {
  id: number;
  email: string;
  role: UserRole;
  note: string;
  manualVerified?: boolean;
  createdAt?: string;
}

export interface RollingHourlyLogItem {
  id?: number;
  slotOrder: number;
  timeSlot: string;
  counterReading: number | null;
  hourlyPcs: number;
  cumulativePcs: number;
  heatingType: HeatingType;
  billetFt?: number | null;
  billetWeightKg?: number | null;
  notes: string;
}

export interface RollingFaultLogItem {
  id?: number;
  startTime: string;
  endTime: string;
  category: FaultCategory;
  description: string;
}

export interface RollingShiftRecord {
  id: number;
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
  createdByUid: string;
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
  hourlyLogs: RollingHourlyLogItem[];
  faultLogs: RollingFaultLogItem[];
}

export interface SteelHeatRecord {
  id: number;
  heatDate: string;
  dayBn: string;
  heatNumber: string;
  patchingLife: number;
  shiftName: ShiftName;
  startTime: string;
  endTime: string;
  durationMin: number;
  billetFt: number;
  fieldPcs: number;
  hotChargingPcs: number;
  totalWeightKg: number;
  burningLossPct: number;
  electricityUnitsTotal: number;
  electricityKwhPerMt: number;
  chemicalKgTotal: number;
  chemicalGPerKg: number;
  malLossKg: number;
  ladleReturnKg: number;
  loadKw: number;
  notes: string;
  supervisor: string;
  createdByUid: string;
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
}
