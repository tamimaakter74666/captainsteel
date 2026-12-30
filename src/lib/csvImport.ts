import type {
  ChargeType,
  FaultCategory,
  HeatingType,
  ShiftName,
} from '../types/portal.ts';
import { computeDurationMinutes } from './calculations.ts';

/**
 * Quote-aware RFC 4180 CSV parser supporting multi-line quoted headers
 * such as "তারিখ\n(Date)".
 */
export function parseCsvMatrix(raw: string): string[][] {
  const text = raw.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }

  return rows;
}

function parseNumber(val: string | undefined, fallback = 0): number {
  if (!val) return fallback;
  const cleaned = val.replace(/[,%\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function normalizeDate(val: string | undefined): string | null {
  if (!val) return null;
  const s = val.trim();
  const iso = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[2]);
    const y = dmy[3];
    // Assume DD/MM/YYYY when first part > 12 or standard Bangladesh date format
    const day = a > 12 ? a : b > 12 ? b : a;
    const month = a > 12 ? b : b > 12 ? a : b;
    return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const dMonthY = s.match(/^(\d{1,2})[\s/-]+([A-Za-z]+),?[\s/-]+(\d{4})$/);
  if (dMonthY) {
    const m = MONTH_MAP[dMonthY[2].toLowerCase()];
    if (m) {
      return `${dMonthY[3]}-${m}-${dMonthY[1].padStart(2, '0')}`;
    }
  }
  const monthDY = s.match(/^([A-Za-z]+)[\s/-]+(\d{1,2}),?[\s/-]+(\d{4})$/);
  if (monthDY) {
    const m = MONTH_MAP[monthDY[1].toLowerCase()];
    if (m) {
      return `${monthDY[3]}-${m}-${monthDY[2].padStart(2, '0')}`;
    }
  }
  return null;
}

function normalizeShiftName(val: string | undefined): ShiftName {
  if (!val || !val.trim()) return 'Day Shift';
  const trimmed = val.trim();
  const lower = trimmed.toLowerCase();
  if (lower.includes('night') || trimmed.includes('রাত')) return 'Night Shift';
  if (lower.includes('day') || trimmed.includes('দিন')) return 'Day Shift';
  if (lower === 'a' || lower === 'shift a' || lower === 'shift-a') return 'Shift A';
  if (lower === 'b' || lower === 'shift b' || lower === 'shift-b') return 'Shift B';
  if (lower === 'c' || lower === 'shift c' || lower === 'shift-c') return 'Shift C';
  return trimmed.slice(0, 40);
}

export interface ParsedSteelHeatRow {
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
}

export function parseSteelHeatsCsv(csvText: string): ParsedSteelHeatRow[] {
  return parseSteelHeatsMatrix(parseCsvMatrix(csvText), 'Imported from CSV sheet');
}

export function parseSteelHeatsMatrix(
  matrix: string[][],
  sourceNote = 'Imported from CSV sheet',
): ParsedSteelHeatRow[] {
  // Locate header row by checking for Date + Heat keywords (EN or BN)
  let headerIdx = -1;
  for (let i = 0; i < matrix.length; i++) {
    const joined = (matrix[i] ?? []).join(' ').toLowerCase();
    const hasDate = joined.includes('date') || joined.includes('তারিখ');
    const hasHeat = joined.includes('heat') || joined.includes('হিট');
    if (hasDate && hasHeat) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error(
      'Could not find header row (Date / তারিখ and Heat # / হিট নং) in this sheet.',
    );
  }

  const headers = (matrix[headerIdx] ?? []).map((h) => h.replace(/\s+/g, ' ').toLowerCase());
  const findCol = (patterns: string[], exclude: string[] = []) =>
    headers.findIndex(
      (h) =>
        patterns.some((p) => h.includes(p.toLowerCase())) &&
        !exclude.some((ex) => h.includes(ex.toLowerCase())),
    );

  const dateCol = findCol(['(date)', 'date', 'তারিখ']);
  const dayCol = findCol(['day', 'বার']);
  const heatCol = findCol(['heat #', 'heat no', 'হিট নং', 'heat']);
  const patchingCol = findCol(['patching', 'প্যাচিং']);
  const shiftCol = findCol(['shift', 'শিফট']);
  const startCol = findCol(['start', 'হিট শুরু', 'শুরু']);
  const endCol = findCol(['end', 'হিট শেষ', 'শেষ']);
  const durMinCol = findCol(['duration min', 'সময় (মিনিট)', 'মিনিট']);
  const billetCol = findCol(['billet (ft)', 'billet ft', 'বিলেট (ফুট)', 'বিলেট']);
  const fieldCol = findCol(['field pcs', 'মাঠে']);
  const hotCol = findCol(['hot charging pcs', 'hot pcs', 'হট চার্জিং']);
  const totalKgCol = findCol(['total kg', 'উৎপাদন (কেজি)', 'মোট ওজন (কেজি)', 'production (kg)']);
  const unitsCol = findCol(
    ['units (kwh)', 'total units', 'মোট ইউনিট', 'ইউনিট'],
    ['kwh/mt', 'এভারেজ', 'avg', 'প্রতি টন'],
  );
  const elecCol = findCol(['kwh/mt', 'এভারেজ ইউনিট', 'প্রতি টন', 'বিদ্যুৎ']);
  const chemKgCol = findCol(
    ['chemical (kg)', 'কেমিক্যাল (কেজি)'],
    ['g/kg', 'গ্রাম', 'এভারেজ', 'avg'],
  );
  const chemCol = findCol(['g/kg', 'গ্রাম/কেজি', 'কেমিক্যাল এভারেজ']);
  const malLossCol = findCol(['mal loss', 'মাল লস']);
  const ladleCol = findCol(['ladle return', 'লেডেল ফেরত']);
  const loadKwCol = findCol(['load (kw)', 'লোড']);
  const notesCol = findCol(['notes', 'remarks', 'মন্তব্য']);
  const supervisorCol = findCol(['supervisor', 'সুপারভাইজার']);

  if (dateCol === -1 || heatCol === -1 || totalKgCol === -1) {
    throw new Error('Sheet is missing required columns (Date, Heat #, Total kg / উৎপাদন (কেজি)).');
  }

  const results: ParsedSteelHeatRow[] = [];

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.every((c) => !c)) continue;

    const heatDate = normalizeDate(row[dateCol]);
    if (!heatDate) continue; // skip total/summary/observation rows automatically

    const heatNumber = (row[heatCol] ?? '').replace(/^#/, '').trim();
    if (!heatNumber) continue;

    const totalWeightKg = parseNumber(row[totalKgCol], 0);
    if (totalWeightKg <= 0) continue;

    const startTime = (startCol !== -1 ? row[startCol] : '') || '06:00';
    const endTime = (endCol !== -1 ? row[endCol] : '') || '08:20';
    let durationMin = durMinCol !== -1 ? Math.round(parseNumber(row[durMinCol], 0)) : 0;
    if (durationMin <= 0) {
      durationMin = computeDurationMinutes(startTime, endTime) || 140;
    }

    const fieldPcs = fieldCol !== -1 ? Math.round(parseNumber(row[fieldCol], 0)) : 0;
    const hotChargingPcs = hotCol !== -1 ? Math.round(parseNumber(row[hotCol], 0)) : 0;
    const electricityUnitsTotal = unitsCol !== -1 ? parseNumber(row[unitsCol], 0) : 0;
    const electricityKwhPerMt = elecCol !== -1 ? parseNumber(row[elecCol], 0) : 0;
    const chemicalKgTotal = chemKgCol !== -1 ? parseNumber(row[chemKgCol], 0) : 0;
    const chemicalGPerKg = chemCol !== -1 ? parseNumber(row[chemCol], 0) : 0;
    const noteText = (notesCol !== -1 ? (row[notesCol] ?? '').trim() : '') || sourceNote;

    results.push({
      heatDate,
      dayBn: dayCol !== -1 ? (row[dayCol] ?? '').trim() : '',
      heatNumber,
      patchingLife: patchingCol !== -1 ? Math.max(0, Math.round(parseNumber(row[patchingCol], 0))) : 0,
      shiftName: shiftCol !== -1 ? normalizeShiftName(row[shiftCol]) : 'Day Shift',
      startTime,
      endTime,
      durationMin,
      billetFt: billetCol !== -1 ? parseNumber(row[billetCol], 5) || 5 : 5,
      fieldPcs,
      hotChargingPcs,
      totalWeightKg,
      burningLossPct: 1.5,
      electricityUnitsTotal,
      electricityKwhPerMt,
      chemicalKgTotal,
      chemicalGPerKg,
      malLossKg: malLossCol !== -1 ? parseNumber(row[malLossCol], 0) : 0,
      ladleReturnKg: ladleCol !== -1 ? parseNumber(row[ladleCol], 0) : 0,
      loadKw: loadKwCol !== -1 ? parseNumber(row[loadKwCol], 0) : 0,
      notes: noteText,
      supervisor: supervisorCol !== -1 ? (row[supervisorCol] ?? '').trim() : '',
    });
  }

  if (results.length === 0) {
    throw new Error('No valid furnace heat rows were found in this sheet.');
  }

  return results;
}

export interface ParsedRollingShiftPayload {
  shiftDate: string;
  productSize: string;
  startTime: string;
  endTime: string;
  slotDurationMin: number;
  chargeType: ChargeType;
  initialBilletWeightKg: number;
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
    notes: string;
  }>;
  faultLogs: Array<{
    startTime: string;
    endTime: string;
    category: FaultCategory;
    description: string;
  }>;
}

export function parseRollingShiftCsv(csvText: string): ParsedRollingShiftPayload {
  return parseRollingShiftMatrix(parseCsvMatrix(csvText), 'Imported from CSV sheet');
}

export function parseRollingShiftMatrix(
  matrix: string[][],
  sourceNote = 'Imported from CSV sheet',
): ParsedRollingShiftPayload {
  let shiftDate = new Date().toISOString().slice(0, 10);
  let productSize = '8 mm';
  let startTime = '7:00 AM';
  let endTime = '11:00 PM';
  let slotDurationMin = 60;
  let chargeType: ChargeType = 'Both';
  let initialBilletWeightKg = 120;
  let headTailLossKg = 2.0;
  let coldShearLossPct = 1.0;

  let hourlyHeaderIdx = -1;
  let faultStartIdx = -1;

  for (let i = 0; i < matrix.length; i++) {
    const row = matrix[i];
    const joined = row.join(' ').toLowerCase();

    for (let c = 0; c < row.length - 1; c++) {
      const label = row[c].toLowerCase();
      const val = row[c + 1];
      if (!val) continue;
      if (label === 'shift date') {
        const d = normalizeDate(val);
        if (d) shiftDate = d;
      } else if (label === 'product size') {
        productSize = val;
      } else if (label === 'starting time') {
        startTime = val;
      } else if (label.includes('closing') && label.includes('time')) {
        endTime = val;
      } else if (label.includes('time slot duration')) {
        slotDurationMin = Math.round(parseNumber(val, 60)) || 60;
      } else if (label === 'charge_type' || label === 'charge type') {
        if (val.includes('Reheat')) chargeType = 'Reheat (বাত্তি)';
        else if (val.includes('Hot')) chargeType = 'Hot Charging';
        else chargeType = 'Both';
      } else if (label.includes('initial billet weight')) {
        initialBilletWeightKg = parseNumber(val, 120) || 120;
      } else if (label.includes('head & tail loss')) {
        headTailLossKg = parseNumber(val, 2.0);
      } else if (label.includes('cold shear cutting loss')) {
        coldShearLossPct = parseNumber(val, 1.0);
      }
    }

    if (joined.includes('pre-production instructions') || joined.includes('setup & fault log')) {
      faultStartIdx = i + 1;
    }
    if (joined.includes('time slot') && joined.includes('counter reading')) {
      hourlyHeaderIdx = i;
    }
  }

  const faultLogs: ParsedRollingShiftPayload['faultLogs'] = [];
  if (faultStartIdx !== -1) {
    for (let i = faultStartIdx; i < matrix.length; i++) {
      const row = matrix[i];
      const joined = row.join(' ').toLowerCase();
      if (joined.includes('hourly production') || joined.includes('time slot')) break;
      const vals = row.filter((v, idx) => idx > 0 || v);
      if (vals.length === 0) continue;
      const nonEmptyStart = row.findIndex((c) => c.length > 0);
      if (nonEmptyStart === -1) continue;
      const s = row[nonEmptyStart] ?? '';
      const e = row[nonEmptyStart + 1] ?? '';
      if (!s || !e || s.toLowerCase() === 'start time') continue;
      const rawCat = row[nonEmptyStart + 2] ?? 'Other';
      const validCats: FaultCategory[] = ['Other', 'Mechanical', 'Electrical', 'Power Outage', 'Setup'];
      const category: FaultCategory = validCats.includes(rawCat as FaultCategory)
        ? (rawCat as FaultCategory)
        : 'Other';
      const description = row[nonEmptyStart + 3] ?? '';
      faultLogs.push({ startTime: s, endTime: e, category, description });
    }
  }

  const hourlyLogs: ParsedRollingShiftPayload['hourlyLogs'] = [];
  if (hourlyHeaderIdx !== -1) {
    const hdr = matrix[hourlyHeaderIdx].map((h) => h.toLowerCase());
    const slotCol = hdr.findIndex((h) => h.includes('time slot'));
    const readCol = hdr.findIndex((h) => h.includes('counter reading'));
    const noteCol = hdr.findIndex((h) => h.includes('calculation') || h.includes('notes'));
    const heatCol = hdr.findIndex((h) => h.includes('heating type'));

    for (let i = hourlyHeaderIdx + 1; i < matrix.length; i++) {
      const row = matrix[i];
      const timeSlot = slotCol !== -1 ? (row[slotCol] ?? '') : '';
      if (!timeSlot) continue;
      if (timeSlot.toLowerCase().includes('total production')) break;

      const rawRead = readCol !== -1 ? row[readCol] : '';
      const counterReading =
        rawRead && rawRead.trim() !== '' && Number.isFinite(Number(rawRead.replace(/,/g, '')))
          ? Math.round(Number(rawRead.replace(/,/g, '')))
          : null;
      const rawHeat = heatCol !== -1 ? (row[heatCol] ?? '') : '';
      const heatingType: HeatingType = rawHeat.toLowerCase().includes('reheat') || rawHeat.includes('বাত্তি')
        ? 'Reheat (বাত্তি)'
        : 'Hot Charging';
      const notes = noteCol !== -1 ? (row[noteCol] ?? '') : '';

      hourlyLogs.push({
        slotOrder: hourlyLogs.length,
        timeSlot,
        counterReading,
        heatingType,
        notes,
      });
    }
  }

  if (hourlyLogs.length === 0) {
    throw new Error('Could not find Hourly Production Breakdown rows in this Rolling Mills sheet.');
  }

  return {
    shiftDate,
    productSize,
    startTime,
    endTime,
    slotDurationMin,
    chargeType,
    initialBilletWeightKg,
    hotBurningLossPct: 1.5,
    reheatBurningLossPct: 3.0,
    headTailLossKg,
    coldShearLossPct,
    notes: sourceNote,
    hourlyLogs,
    faultLogs,
  };
}

export interface RollingSummaryParseResult {
  shifts: ParsedRollingShiftPayload[];
  skippedCount: number;
  warnings: string[];
}

export function isRollingSummaryLogMatrix(matrix: string[][]): boolean {
  return matrix.slice(0, 10).some((row) => {
    const line = (row ?? []).join(' ').toLowerCase();
    return (
      line.includes('date') &&
      (line.includes('product size') || line.includes('total production')) &&
      (line.includes('close time') || line.includes('actual output') || line.includes('billet weight'))
    );
  });
}

/**
 * Parses a multi-day Rolling Mills Master Summary Log sheet
 * (Date | Shift / Source | Product Size | Start Time | Close Time | Duration (hrs) | Total Production (pc) | ...).
 * Automatically skips summary/totals rows, blank-production rows, corrupted header-leak rows,
 * column-shifted rows, and duplicates.
 */
export function parseRollingSummaryLogMatrix(
  matrix: string[][],
  sourceNote = 'Synced from Rolling Summary Log',
): RollingSummaryParseResult {
  let headerIdx = -1;
  for (let i = 0; i < Math.min(matrix.length, 15); i++) {
    const line = (matrix[i] ?? []).join(' ').toLowerCase();
    if (
      line.includes('date') &&
      (line.includes('product size') || line.includes('total production'))
    ) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error('Could not find Rolling Mills summary log header row.');
  }

  const headers = (matrix[headerIdx] ?? []).map((h) => h.replace(/\s+/g, ' ').toLowerCase());
  const findCol = (patterns: string[]) =>
    headers.findIndex((h) => patterns.some((p) => h.includes(p.toLowerCase())));

  const dateCol = findCol(['date']);
  const sourceCol = findCol(['shift / source', 'source']);
  const sizeCol = findCol(['product size', 'size']);
  const startCol = findCol(['start time', 'start']);
  const closeCol = findCol(['close time', 'end time', 'close']);
  const durCol = findCol(['duration']);
  const prodCol = findCol(['total production']);
  const billetCol = findCol(['billet weight']);
  const burnCol = findCol(['burning loss']);
  const htCol = findCol(['head & tail', 'head and tail']);
  const shearCol = findCol(['cold shear']);
  const inputMtCol = findCol(['input weight']);
  const lossMtCol = findCol(['loss weight']);
  const outputMtCol = findCol(['actual output']);
  const statusCol = findCol(['status']);
  const notesCol = findCol(['notes']);
  const chargeCol = findCol(['charge_type', 'charge type']);

  const shifts: ParsedRollingShiftPayload[] = [];
  const warnings: string[] = [];
  const seenKeys = new Set<string>();
  let skippedCount = 0;

  const isNumericCell = (val: string | undefined): boolean => {
    if (!val) return false;
    const cleaned = val.replace(/[,%\s]/g, '');
    return cleaned.length > 0 && cleaned !== '-' && Number.isFinite(Number(cleaned));
  };

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.every((c) => !c)) continue;

    const rawDate = dateCol !== -1 ? row[dateCol] : '';
    if (!rawDate || rawDate.toLowerCase().includes('total')) continue;
    const shiftDate = normalizeDate(rawDate);
    if (!shiftDate) {
      skippedCount += 1;
      continue;
    }

    const rawProd = prodCol !== -1 ? row[prodCol] : '';
    if (!isNumericCell(rawProd)) {
      skippedCount += 1;
      warnings.push(
        rawProd
          ? `${shiftDate}: skipped invalid production cell ("${rawProd}").`
          : `${shiftDate}: skipped row with blank production count.`,
      );
      continue;
    }

    const totalPcs = Math.round(parseNumber(rawProd, 0));
    if (totalPcs <= 0) {
      skippedCount += 1;
      continue;
    }

    // Detect shifted columns where non-numeric text landed in Input/Loss/Output MT columns
    const rawInput = inputMtCol !== -1 ? row[inputMtCol] : '';
    const rawLoss = lossMtCol !== -1 ? row[lossMtCol] : '';
    const rawOutput = outputMtCol !== -1 ? row[outputMtCol] : '';
    const hasShiftedText =
      (rawInput && rawInput !== '-' && !isNumericCell(rawInput)) ||
      (rawLoss && rawLoss !== '-' && !isNumericCell(rawLoss)) ||
      (rawOutput && rawOutput !== '-' && !isNumericCell(rawOutput));
    if (rawInput === '-' || hasShiftedText) {
      skippedCount += 1;
      warnings.push(`${shiftDate}: skipped row with shifted/misaligned columns.`);
      continue;
    }

    const productSize = (sizeCol !== -1 ? row[sizeCol] : '') || '8 mm';
    const startTime = (startCol !== -1 ? row[startCol] : '') || '7:00 AM';
    const endTime = (closeCol !== -1 ? row[closeCol] : '') || '11:00 PM';

    const dedupeKey = `${shiftDate}::${productSize.toLowerCase()}::${startTime.toLowerCase()}::${endTime.toLowerCase()}::${totalPcs}`;
    if (seenKeys.has(dedupeKey)) {
      skippedCount += 1;
      warnings.push(`${shiftDate} (${startTime}–${endTime}): skipped duplicate row.`);
      continue;
    }
    seenKeys.add(dedupeKey);

    const durHrs = durCol !== -1 ? parseNumber(row[durCol], 1) : 1;
    const slotDurationMin = Math.max(15, Math.min(1440, Math.round(durHrs * 60) || 60));
    const billetKg = billetCol !== -1 ? parseNumber(row[billetCol], 120) || 120 : 120;
    const burnPct = burnCol !== -1 ? parseNumber(row[burnCol], 3.0) : 3.0;
    const headTailKg = htCol !== -1 ? parseNumber(row[htCol], 2.0) : 2.0;
    const coldShearPct = shearCol !== -1 ? parseNumber(row[shearCol], 1.0) : 1.0;

    const rawCharge = chargeCol !== -1 ? (row[chargeCol] ?? '') : '';
    const isBoth = rawCharge.toLowerCase().includes('both');
    const isHot = !isBoth && (rawCharge.toLowerCase().includes('hot') || burnPct <= 1.8);
    const chargeType: ChargeType = isBoth
      ? 'Both'
      : isHot
        ? 'Hot Charging'
        : 'Reheat (বাত্তি)';
    const heatingType: HeatingType = isHot ? 'Hot Charging' : 'Reheat (বাত্তি)';

    const sourceVal = sourceCol !== -1 ? (row[sourceCol] ?? '') : '';
    const statusVal = statusCol !== -1 ? (row[statusCol] ?? '') : '';
    const notesVal = notesCol !== -1 ? (row[notesCol] ?? '') : '';
    const combinedNotes = [sourceVal, notesVal, statusVal ? `Status: ${statusVal}` : '', sourceNote]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 950);

    shifts.push({
      shiftDate,
      productSize,
      startTime,
      endTime,
      slotDurationMin,
      chargeType,
      initialBilletWeightKg: billetKg,
      hotBurningLossPct: isBoth ? 1.5 : isHot ? burnPct : 1.5,
      reheatBurningLossPct: isBoth ? 3.0 : isHot ? 3.0 : burnPct,
      headTailLossKg: headTailKg,
      coldShearLossPct: coldShearPct,
      notes: combinedNotes,
      hourlyLogs: [
        {
          slotOrder: 0,
          timeSlot: `${startTime} - ${endTime} (Shift Total)`,
          counterReading: totalPcs,
          heatingType,
          notes: `Master Log summary: ${totalPcs} pcs${rawOutput ? ` · ${rawOutput} MT net` : ''}`,
        },
      ],
      faultLogs: [],
    });
  }

  if (shifts.length === 0) {
    throw new Error('No clean Rolling Mills shift rows were found in this summary sheet.');
  }

  return { shifts, skippedCount, warnings };
}
