import type {
  HeatingType,
  RollingHourlyLogItem,
  RollingShiftRecord,
  SteelHeatRecord,
} from '../types/portal.ts';

export interface BilletSizeBreakdownItem {
  billetFt: number;
  billetWeightKg: number;
  pcs: number;
  inputKg: number;
}

export interface RollingShiftSummary {
  totalPcs: number;
  activeIntervals: number;
  highestHourlyPcs: number;
  highestSlotLabel: string;
  lowestHourlyPcs: number;
  lowestSlotLabel: string;
  totalDurationHrs: number;
  avgHourlyPcs: number;
  avgPerActiveSlot: number;
  hotChargingPcs: number;
  reheatPcs: number;
  effectiveBurningLossPct: number;
  hotBurningLossKg: number;
  reheatBurningLossKg: number;
  totalBurningLossKg: number;
  totalBurningLossMt: number;
  perBilletInitialKg: number;
  perBilletBurningLossKg: number;
  perBilletHeadTailKg: number;
  perBilletColdShearKg: number;
  perBilletTotalLossKg: number;
  perBilletNetFinishedKg: number;
  totalInputKg: number;
  totalInputMt: number;
  totalLossKg: number;
  totalLossMt: number;
  totalNetOutputKg: number;
  totalNetOutputMt: number;
  hasMixedBilletSizes: boolean;
  billetSizeBreakdown: BilletSizeBreakdownItem[];
  normalizedHourly: RollingHourlyLogItem[];
}

const AUTO_CALC_NOTE_RE = /^\d+\s*[-–—]\s*\d+\s*=\s*\d+(?:\s*pcs?)?$/i;
const MASTER_LOG_SUMMARY_NOTE_RE = /^Master Log summary:\s*[\d.,]+\s*pcs?\b/i;

export function isAutoCalcNote(note?: string | null): boolean {
  const trimmed = (note ?? '').trim();
  return (
    trimmed.length > 0 &&
    (AUTO_CALC_NOTE_RE.test(trimmed) || MASTER_LOG_SUMMARY_NOTE_RE.test(trimmed))
  );
}

export function normalizeHourlyLogs(
  logs: Array<{
    id?: number;
    slotOrder: number;
    timeSlot: string;
    counterReading: number | null;
    heatingType?: string;
    billetFt?: number | null;
    billetWeightKg?: number | null;
    notes?: string;
  }>,
): RollingHourlyLogItem[] {
  const sorted = [...logs].sort((a, b) => a.slotOrder - b.slotOrder);
  let previousReading = 0;

  return sorted.map((slot, index) => {
    const rawHeating = slot.heatingType === 'Reheat (বাত্তি)' ? 'Reheat (বাত্তি)' : 'Hot Charging';
    const rawNote = (slot.notes ?? '').trim();
    const customNote = isAutoCalcNote(rawNote) ? '' : rawNote;
    const billetFt =
      slot.billetFt !== null && slot.billetFt !== undefined && Number.isFinite(Number(slot.billetFt)) && Number(slot.billetFt) > 0
        ? Number(slot.billetFt)
        : null;
    const billetWeightKg =
      slot.billetWeightKg !== null &&
      slot.billetWeightKg !== undefined &&
      Number.isFinite(Number(slot.billetWeightKg)) &&
      Number(slot.billetWeightKg) > 0
        ? Number(slot.billetWeightKg)
        : null;
    const reading =
      slot.counterReading === null || slot.counterReading === undefined || Number.isNaN(Number(slot.counterReading))
        ? null
        : Math.max(0, Math.round(Number(slot.counterReading)));

    if (reading === null) {
      return {
        id: slot.id,
        slotOrder: slot.slotOrder ?? index,
        timeSlot: slot.timeSlot,
        counterReading: null,
        hourlyPcs: 0,
        cumulativePcs: previousReading,
        heatingType: rawHeating as HeatingType,
        billetFt,
        billetWeightKg,
        notes: customNote,
      };
    }

    if (reading === 0 && previousReading > 0) {
      return {
        id: slot.id,
        slotOrder: slot.slotOrder ?? index,
        timeSlot: slot.timeSlot,
        counterReading: null,
        hourlyPcs: 0,
        cumulativePcs: previousReading,
        heatingType: rawHeating as HeatingType,
        billetFt,
        billetWeightKg,
        notes: customNote,
      };
    }

    const hourlyPcs = Math.max(0, reading - previousReading);
    const calcNote = `${reading} - ${previousReading} = ${hourlyPcs} pc`;
    previousReading = Math.max(previousReading, reading);

    return {
      id: slot.id,
      slotOrder: slot.slotOrder ?? index,
      timeSlot: slot.timeSlot,
      counterReading: reading,
      hourlyPcs,
      cumulativePcs: reading,
      heatingType: rawHeating as HeatingType,
      billetFt,
      billetWeightKg,
      notes: customNote || calcNote,
    };
  });
}

export function calculateRollingShift(shift: {
  startTime?: string;
  endTime?: string;
  slotDurationMin: number;
  initialBilletWeightKg: number;
  billetFt?: number;
  hotBurningLossPct: number;
  reheatBurningLossPct: number;
  headTailLossKg: number;
  coldShearLossPct: number;
  hourlyLogs: Array<{
    id?: number;
    slotOrder: number;
    timeSlot: string;
    counterReading: number | null;
    heatingType?: string;
    billetFt?: number | null;
    billetWeightKg?: number | null;
    notes?: string;
  }>;
}): RollingShiftSummary {
  const normalizedHourly = normalizeHourlyLogs(shift.hourlyLogs);

  const rawBillet = Number(shift.initialBilletWeightKg);
  const billetKg = Number.isFinite(rawBillet) && rawBillet > 0 ? rawBillet : 120;
  const rawDefaultFt = Number(shift.billetFt);
  const defaultBilletFt = Number.isFinite(rawDefaultFt) && rawDefaultFt > 0 ? rawDefaultFt : 5;
  const kgPerFt = billetKg / defaultBilletFt;

  const rawHotPct = Number(shift.hotBurningLossPct);
  const hotPct = Number.isFinite(rawHotPct) && rawHotPct >= 0 ? rawHotPct : 1.5;
  const rawReheatPct = Number(shift.reheatBurningLossPct);
  const reheatPct = Number.isFinite(rawReheatPct) && rawReheatPct >= 0 ? rawReheatPct : 3.0;
  const rawHeadTail = Number(shift.headTailLossKg);
  const headTailKg = Number.isFinite(rawHeadTail) && rawHeadTail >= 0 ? rawHeadTail : 2.0;
  const rawColdShear = Number(shift.coldShearLossPct);
  const coldShearPct = Number.isFinite(rawColdShear) && rawColdShear >= 0 ? rawColdShear : 1.0;

  let totalPcs = 0;
  let hotChargingPcs = 0;
  let reheatPcs = 0;
  let activeIntervals = 0;
  let highestHourlyPcs = 0;
  let highestSlotLabel = '—';
  let lowestHourlyPcs = Number.POSITIVE_INFINITY;
  let lowestSlotLabel = '—';

  let totalInputKg = 0;
  let hotBurningLossKg = 0;
  let reheatBurningLossKg = 0;
  const sizeMap = new Map<string, BilletSizeBreakdownItem>();

  for (const row of normalizedHourly) {
    if (row.counterReading !== null && row.counterReading > 0) {
      activeIntervals += 1;
      totalPcs = Math.max(totalPcs, row.cumulativePcs);
      if (row.hourlyPcs > highestHourlyPcs) {
        highestHourlyPcs = row.hourlyPcs;
        highestSlotLabel = row.timeSlot;
      }
      if (row.hourlyPcs > 0 && row.hourlyPcs < lowestHourlyPcs) {
        lowestHourlyPcs = row.hourlyPcs;
        lowestSlotLabel = row.timeSlot;
      }

      const rowFt = row.billetFt !== null && row.billetFt !== undefined && row.billetFt > 0
        ? row.billetFt
        : defaultBilletFt;
      const rowWeightKg =
        row.billetWeightKg !== null && row.billetWeightKg !== undefined && row.billetWeightKg > 0
          ? row.billetWeightKg
          : row.billetFt !== null && row.billetFt !== undefined && row.billetFt > 0
            ? Number((row.billetFt * kgPerFt).toFixed(2))
            : billetKg;

      const slotInputKg = row.hourlyPcs * rowWeightKg;
      totalInputKg += slotInputKg;

      if (row.heatingType === 'Reheat (বাত্তি)') {
        reheatPcs += row.hourlyPcs;
        reheatBurningLossKg += slotInputKg * (reheatPct / 100);
      } else {
        hotChargingPcs += row.hourlyPcs;
        hotBurningLossKg += slotInputKg * (hotPct / 100);
      }

      if (row.hourlyPcs > 0) {
        const key = `${rowFt.toFixed(2)}::${rowWeightKg.toFixed(2)}`;
        const existing = sizeMap.get(key);
        if (existing) {
          existing.pcs += row.hourlyPcs;
          existing.inputKg += slotInputKg;
        } else {
          sizeMap.set(key, {
            billetFt: rowFt,
            billetWeightKg: rowWeightKg,
            pcs: row.hourlyPcs,
            inputKg: slotInputKg,
          });
        }
      }
    }
  }

  if (lowestHourlyPcs === Number.POSITIVE_INFINITY) {
    lowestHourlyPcs = 0;
  }

  const slotCount = normalizedHourly.length || 1;
  const parsedRangeMin =
    shift.startTime && shift.endTime ? computeRangeMinutes(shift.startTime, shift.endTime) : null;
  const totalDurationHrs =
    parsedRangeMin && parsedRangeMin > 0
      ? parsedRangeMin / 60
      : (slotCount * (shift.slotDurationMin || 60)) / 60;
  const avgHourlyPcs = totalDurationHrs > 0 ? totalPcs / totalDurationHrs : 0;
  const avgPerActiveSlot = activeIntervals > 0 ? totalPcs / activeIntervals : 0;

  const billetSizeBreakdown = Array.from(sizeMap.values()).sort(
    (a, b) => a.billetFt - b.billetFt || a.billetWeightKg - b.billetWeightKg,
  );
  const hasMixedBilletSizes = billetSizeBreakdown.length > 1;

  // Handle legacy shifts where cumulative counter reading exceeds summed hourlyPcs (none expected, safe fallback)
  const countedPcs = hotChargingPcs + reheatPcs;
  if (totalPcs > countedPcs) {
    const diffPcs = totalPcs - countedPcs;
    totalInputKg += diffPcs * billetKg;
    hotBurningLossKg += diffPcs * billetKg * (hotPct / 100);
  }

  const totalBurningLossKg = hotBurningLossKg + reheatBurningLossKg;
  const totalBurningLossMt = totalBurningLossKg / 1000;
  const totalInputMt = totalInputKg / 1000;
  const effectiveBurningLossPct = totalInputKg > 0 ? (totalBurningLossKg / totalInputKg) * 100 : 0;

  const avgBilletKg = totalPcs > 0 ? totalInputKg / totalPcs : billetKg;
  const totalHeadTailKg = totalPcs * headTailKg;
  const totalColdShearKg = totalInputKg * (coldShearPct / 100);
  const totalLossKg = totalBurningLossKg + totalHeadTailKg + totalColdShearKg;
  const totalLossMt = totalLossKg / 1000;
  const totalNetOutputKg = totalInputKg - totalLossKg;
  const totalNetOutputMt = totalNetOutputKg / 1000;

  const perBilletBurningLossKg = avgBilletKg * (effectiveBurningLossPct / 100);
  const perBilletColdShearKg = avgBilletKg * (coldShearPct / 100);
  const perBilletTotalLossKg = perBilletBurningLossKg + headTailKg + perBilletColdShearKg;
  const perBilletNetFinishedKg = avgBilletKg - perBilletTotalLossKg;

  return {
    totalPcs,
    activeIntervals,
    highestHourlyPcs,
    highestSlotLabel,
    lowestHourlyPcs,
    lowestSlotLabel,
    totalDurationHrs,
    avgHourlyPcs,
    avgPerActiveSlot,
    hotChargingPcs,
    reheatPcs,
    effectiveBurningLossPct,
    hotBurningLossKg,
    reheatBurningLossKg,
    totalBurningLossKg,
    totalBurningLossMt,
    perBilletInitialKg: avgBilletKg,
    perBilletBurningLossKg,
    perBilletHeadTailKg: headTailKg,
    perBilletColdShearKg,
    perBilletTotalLossKg,
    perBilletNetFinishedKg,
    totalInputKg,
    totalInputMt,
    totalLossKg,
    totalLossMt,
    totalNetOutputKg,
    totalNetOutputMt,
    hasMixedBilletSizes,
    billetSizeBreakdown,
    normalizedHourly,
  };
}

export interface SteelHeatMetrics {
  totalPcs: number;
  totalMt: number;
  avgWeightPerPcKg: number;
  hotPctVsField: number;
  hotPctVsTotal: number;
  hotWeightKg: number;
  durationHrs: number;
  rateMtPerHr: number;
  rateKgPerMin: number;
  burningLossKg: number;
  burningLossMt: number;
  netWeightKg: number;
  netWeightMt: number;
  effectiveUnitsTotal: number;
  effectiveKwhPerMt: number;
  effectiveChemKgTotal: number;
  effectiveChemGPerKg: number;
}

export function calculateSteelHeat(heat: {
  durationMin: number;
  fieldPcs: number;
  hotChargingPcs: number;
  totalWeightKg: number;
  burningLossPct: number;
  electricityUnitsTotal?: number;
  electricityKwhPerMt?: number;
  chemicalKgTotal?: number;
  chemicalGPerKg?: number;
}): SteelHeatMetrics {
  const fieldPcs = Number(heat.fieldPcs) || 0;
  const hotChargingPcs = Number(heat.hotChargingPcs) || 0;
  const totalWeightKg = Number(heat.totalWeightKg) || 0;
  const durationMin = Number(heat.durationMin) || 0;
  const rawLossPct = Number(heat.burningLossPct);
  const lossPct = Number.isFinite(rawLossPct) && rawLossPct >= 0 ? rawLossPct : 1.5;

  const totalPcs = fieldPcs + hotChargingPcs;
  const totalMt = totalWeightKg / 1000;
  const avgWeightPerPcKg = fieldPcs > 0 ? totalWeightKg / fieldPcs : 0;
  const hotPctVsField = fieldPcs > 0 ? (hotChargingPcs / fieldPcs) * 100 : 0;
  const hotPctVsTotal = totalPcs > 0 ? (hotChargingPcs / totalPcs) * 100 : 0;
  const hotWeightKg = hotChargingPcs * avgWeightPerPcKg;
  const durationHrs = durationMin / 60;
  const rateMtPerHr = durationHrs > 0 ? totalMt / durationHrs : 0;
  const rateKgPerMin = durationMin > 0 ? totalWeightKg / durationMin : 0;
  const roundHalfUp2 = (n: number) => Math.floor(n * 100 + 0.5 + 1e-9) / 100;
  const rawLossKg = totalWeightKg * (lossPct / 100);
  const burningLossKg = roundHalfUp2(rawLossKg);
  const burningLossMt = rawLossKg / 1000;
  const netWeightKg = roundHalfUp2(totalWeightKg - rawLossKg);
  const netWeightMt = (totalWeightKg - rawLossKg) / 1000;

  const rawUnits = Number(heat.electricityUnitsTotal) || 0;
  const rawKwhPerMt = Number(heat.electricityKwhPerMt) || 0;
  const effectiveUnitsTotal = rawUnits > 0 ? rawUnits : rawKwhPerMt * totalMt;
  const effectiveKwhPerMt =
    rawUnits > 0 ? (totalMt > 0 ? rawUnits / totalMt : 0) : rawKwhPerMt;

  const rawChemKg = Number(heat.chemicalKgTotal) || 0;
  const rawChemGPerKg = Number(heat.chemicalGPerKg) || 0;
  const effectiveChemKgTotal = rawChemKg > 0 ? rawChemKg : (rawChemGPerKg * totalWeightKg) / 1000;
  const effectiveChemGPerKg =
    rawChemKg > 0 ? (totalWeightKg > 0 ? (rawChemKg * 1000) / totalWeightKg : 0) : rawChemGPerKg;

  return {
    totalPcs,
    totalMt,
    avgWeightPerPcKg,
    hotPctVsField,
    hotPctVsTotal,
    hotWeightKg,
    durationHrs,
    rateMtPerHr,
    rateKgPerMin,
    burningLossKg,
    burningLossMt,
    netWeightKg,
    netWeightMt,
    effectiveUnitsTotal,
    effectiveKwhPerMt,
    effectiveChemKgTotal,
    effectiveChemGPerKg,
  };
}

export function aggregateSteelHeats(heats: SteelHeatRecord[]) {
  const count = heats.length;
  let totalDurationMin = 0;
  let totalFieldPcs = 0;
  let totalHotPcs = 0;
  let totalWeightKg = 0;
  let totalHotWeightKg = 0;
  let totalLossKg = 0;
  let totalNetKg = 0;
  let totalUnitsKwh = 0;
  let totalChemKg = 0;
  let totalMalLossKg = 0;
  let totalLadleReturnKg = 0;
  let loadKwSum = 0;
  let loadKwCount = 0;

  for (const h of heats) {
    const m = calculateSteelHeat(h);
    totalDurationMin += h.durationMin;
    totalFieldPcs += h.fieldPcs;
    totalHotPcs += h.hotChargingPcs;
    totalWeightKg += h.totalWeightKg;
    totalHotWeightKg += m.hotWeightKg;
    const rawHeatLossPct = Number(h.burningLossPct);
    const heatLossPct = Number.isFinite(rawHeatLossPct) && rawHeatLossPct >= 0 ? rawHeatLossPct : 1.5;
    const rawHeatLoss = h.totalWeightKg * (heatLossPct / 100);
    totalLossKg += rawHeatLoss;
    totalNetKg += h.totalWeightKg - rawHeatLoss;
    totalUnitsKwh += m.effectiveUnitsTotal;
    totalChemKg += m.effectiveChemKgTotal;
    totalMalLossKg += Number(h.malLossKg) || 0;
    totalLadleReturnKg += Number(h.ladleReturnKg) || 0;
    if ((Number(h.loadKw) || 0) > 0) {
      loadKwSum += Number(h.loadKw);
      loadKwCount += 1;
    }
  }

  const totalPcs = totalFieldPcs + totalHotPcs;
  const totalMt = totalWeightKg / 1000;
  const totalDurationHrs = totalDurationMin / 60;
  const avgWeightPerPcKg = totalFieldPcs > 0 ? totalWeightKg / totalFieldPcs : 0;
  const hotPctVsField = totalFieldPcs > 0 ? (totalHotPcs / totalFieldPcs) * 100 : 0;
  const hotPctVsTotal = totalPcs > 0 ? (totalHotPcs / totalPcs) * 100 : 0;
  const avgRateMtPerHr = totalDurationHrs > 0 ? totalMt / totalDurationHrs : 0;
  const avgRateKgPerMin = totalDurationMin > 0 ? totalWeightKg / totalDurationMin : 0;
  const avgElecKwhPerMt = totalMt > 0 ? totalUnitsKwh / totalMt : 0;
  const avgChemGPerKg = totalWeightKg > 0 ? (totalChemKg * 1000) / totalWeightKg : 0;
  const avgLoadKw = loadKwCount > 0 ? loadKwSum / loadKwCount : 0;

  return {
    count,
    totalDurationMin,
    totalDurationHrs,
    totalFieldPcs,
    totalHotPcs,
    totalPcs,
    totalWeightKg,
    totalMt,
    avgWeightPerPcKg,
    hotPctVsField,
    hotPctVsTotal,
    totalHotWeightKg,
    avgRateMtPerHr,
    avgRateKgPerMin,
    totalLossKg,
    totalLossMt: totalLossKg / 1000,
    totalNetKg,
    totalNetMt: totalNetKg / 1000,
    totalUnitsKwh,
    totalChemKg,
    avgElecKwhPerMt,
    avgChemGPerKg,
    totalMalLossKg,
    totalLadleReturnKg,
    avgLoadKw,
  };
}

export function aggregateRollingShifts(shifts: RollingShiftRecord[]) {
  let totalBillets = 0;
  let totalHotPcs = 0;
  let totalReheatPcs = 0;
  let totalInputKg = 0;
  let totalHotBurningLossKg = 0;
  let totalReheatBurningLossKg = 0;
  let totalBurningLossKg = 0;
  let totalHeadTailLossKg = 0;
  let totalColdShearLossKg = 0;
  let totalLossKg = 0;
  let totalNetOutputKg = 0;
  let totalDurationHrs = 0;
  let totalFaultCount = 0;

  for (const s of shifts) {
    const m = calculateRollingShift(s);
    totalBillets += m.totalPcs;
    totalHotPcs += m.hotChargingPcs;
    totalReheatPcs += m.reheatPcs;
    totalInputKg += m.totalInputKg;
    totalHotBurningLossKg += m.hotBurningLossKg;
    totalReheatBurningLossKg += m.reheatBurningLossKg;
    totalBurningLossKg += m.totalBurningLossKg;
    totalHeadTailLossKg += m.totalPcs * m.perBilletHeadTailKg;
    totalColdShearLossKg += m.totalPcs * m.perBilletColdShearKg;
    totalLossKg += m.totalLossKg;
    totalNetOutputKg += m.totalNetOutputKg;
    totalDurationHrs += m.totalDurationHrs;
    totalFaultCount += s.faultLogs.length;
  }

  return {
    count: shifts.length,
    totalBillets,
    totalHotPcs,
    totalReheatPcs,
    totalInputKg,
    totalInputMt: totalInputKg / 1000,
    totalHotBurningLossKg,
    totalReheatBurningLossKg,
    totalBurningLossKg,
    totalBurningLossMt: totalBurningLossKg / 1000,
    totalHeadTailLossKg,
    totalColdShearLossKg,
    effectiveBurningLossPct: totalInputKg > 0 ? (totalBurningLossKg / totalInputKg) * 100 : 0,
    totalLossKg,
    totalLossMt: totalLossKg / 1000,
    totalNetOutputKg,
    totalNetOutputMt: totalNetOutputKg / 1000,
    totalDurationHrs,
    totalFaultCount,
  };
}

export function parseTimeToMinutes(raw: string): number | null {
  const s = raw.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!s) return null;
  const m12 = s.match(/^(\d{1,2})(?::(\d{2})(?::\d{2})?)?\s*(AM|PM)$/);
  if (m12) {
    let h = Number(m12[1]);
    const min = m12[2] ? Number(m12[2]) : 0;
    const period = m12[3];
    if (h < 1 || h > 12 || min < 0 || min > 59) return null;
    if (period === 'AM') {
      if (h === 12) h = 0;
    } else if (h !== 12) {
      h += 12;
    }
    return h * 60 + min;
  }
  const m24 = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (m24) {
    const h = Number(m24[1]);
    const min = Number(m24[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  }
  return null;
}

export function formatMinutes12h(totalMin: number): string {
  const wrapped = ((totalMin % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatMinutes24h(totalMin: number): string {
  const wrapped = ((totalMin % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function computeRangeMinutes(startTime: string, endTime: string): number | null {
  const s = parseTimeToMinutes(startTime);
  const e = parseTimeToMinutes(endTime);
  if (s === null || e === null) return null;
  let diff = e - s;
  if (diff <= 0) diff += 1440;
  return diff;
}

export function buildTimeSlotsForRange(
  startTime: string,
  endTime: string,
  durationMin = 60,
): string[] | null {
  const s = parseTimeToMinutes(startTime);
  const e = parseTimeToMinutes(endTime);
  if (s === null || e === null) return null;
  const step = Math.max(15, Math.min(240, Math.round(Number(durationMin) || 60)));
  let totalDiff = e - s;
  if (totalDiff <= 0) totalDiff += 1440;

  const maxSlots = 48;
  const slots: string[] = [];
  let cursor = s;
  const endAbs = s + totalDiff;
  while (cursor < endAbs && slots.length < maxSlots) {
    const next = Math.min(cursor + step, endAbs);
    const isLast = next >= endAbs;
    slots.push(`${formatMinutes12h(cursor)} - ${formatMinutes12h(next)}${isLast ? ' (Close)' : ''}`);
    cursor = next;
  }
  return slots.length > 0 ? slots : null;
}

export function buildDefaultTimeSlots(startHour24 = 7, slotCount = 16, durationMin = 60): string[] {
  const slots: string[] = [];
  for (let i = 0; i < slotCount; i++) {
    const startMin = startHour24 * 60 + i * durationMin;
    const endMin = startMin + durationMin;
    const suffix = i === slotCount - 1 ? ' (Close)' : '';
    slots.push(`${formatMinutes12h(startMin)} - ${formatMinutes12h(endMin)}${suffix}`);
  }
  return slots;
}

export function computeDurationMinutes(startTime: string, endTime: string): number {
  const s = parseTimeToMinutes(startTime);
  const e = parseTimeToMinutes(endTime);
  if (s === null || e === null) return 0;
  if (s === e) return 0;
  let diff = e - s;
  if (diff < 0) diff += 1440;
  return diff;
}

export function formatTonKg(kg: number, lang: 'en' | 'bn' = 'en'): string {
  const rounded = Math.round(kg);
  const tons = Math.floor(rounded / 1000);
  const remKg = rounded % 1000;
  return lang === 'bn' ? `${tons} টন ${remKg} কেজি` : `${tons} Ton ${remKg} kg`;
}

export const BANGLA_DAYS = [
  'রবিবার',
  'সোমবার',
  'মঙ্গলবার',
  'বুধবার',
  'বৃহস্পতিবার',
  'শুক্রবার',
  'শনিবার',
] as const;

export function getBanglaDayName(dateStr: string): string {
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(dt.getTime())) return '';
  return BANGLA_DAYS[dt.getUTCDay()] ?? '';
}

export function formatDurationHHMM(minutes: number): string {
  const safe = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

export function formatDurationHrsMin(minutes: number, lang: 'en' | 'bn' = 'en'): string {
  const safe = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return lang === 'bn' ? `${h} ঘণ্টা ${m} মিনিট` : `${h} hours ${m} minutes`;
}
