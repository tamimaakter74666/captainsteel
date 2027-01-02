import type { RollingShiftRecord, SteelHeatRecord } from '../types/portal.ts';
import {
  aggregateRollingShifts,
  aggregateSteelHeats,
  calculateRollingShift,
  calculateSteelHeat,
} from './calculations.ts';

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadCsv(filename: string, rows: Array<Array<string | number | null | undefined>>) {
  const csv = rows.map((row) => row.map(escapeCsvCell).join(',')).join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportRollingShiftCsv(shift: RollingShiftRecord) {
  const summary = calculateRollingShift(shift);
  const rows: Array<Array<string | number | null | undefined>> = [
    ['CAPTAIN STEEL AND RE-ROLLING MILLS'],
    [`${shift.productSize} Production Final Report`],
    [`Date: ${shift.shiftDate} | Product: ${shift.productSize} | Window: ${shift.startTime} - ${shift.endTime} | Slot: ${shift.slotDurationMin} min`],
    [],
    ['Shift Parameters'],
    ['Shift Date', shift.shiftDate, 'Initial Billet Weight (kg)', shift.initialBilletWeightKg.toFixed(2)],
    ['Product Size', shift.productSize, 'Default Billet Length (ft)', (shift.billetFt ?? 5).toFixed(2)],
    ['Charge Type', shift.chargeType, 'Effective Burning Loss (%)', `${summary.effectiveBurningLossPct.toFixed(2)}%`],
    ['Slot Duration (min)', shift.slotDurationMin, 'Head & Tail Loss (kg)', shift.headTailLossKg.toFixed(2)],
    ['Cold Shear Cutting Loss (%)', `${shift.coldShearLossPct.toFixed(2)}%`],
    [],
    ['Setup & Fault Log'],
    ['Start Time', 'End Time', 'Category', 'Description'],
    ...shift.faultLogs.map((f) => [f.startTime, f.endTime, f.category, f.description]),
    [],
    ['Hourly Production Breakdown'],
    ['Time Slot', 'Counter Reading', 'Hourly Production (pc)', 'Cumulative Total (pc)', 'Billet Length (ft)', 'Billet Weight (kg)', 'Calculation / Notes', 'Heating Type'],
    ...summary.normalizedHourly.map((h) => [
      h.timeSlot,
      h.counterReading ?? '',
      h.counterReading === null ? '' : h.hourlyPcs,
      h.counterReading === null ? '' : h.cumulativePcs,
      h.billetFt ?? shift.billetFt ?? 5,
      h.billetWeightKg ?? shift.initialBilletWeightKg,
      h.notes,
      h.heatingType,
    ]),
    ['Total Production', summary.totalPcs, summary.totalPcs, summary.totalPcs, '', '', `${summary.activeIntervals} intervals`],
    [],
    ['Summary & Key Performance Indicators'],
    ['Metric', 'Value', 'Details'],
    ['Total Production (pc)', summary.totalPcs, `${summary.activeIntervals} intervals`],
    ['Highest Hourly Output (pc)', summary.highestHourlyPcs, summary.highestSlotLabel],
    ['Lowest Hourly Output (pc)', summary.lowestHourlyPcs, summary.lowestSlotLabel],
    ['Total Duration (hrs)', summary.totalDurationHrs.toFixed(2), `${shift.startTime} - ${shift.endTime}`],
    ['Average Hourly Output (pc/hr)', summary.avgHourlyPcs.toFixed(2), `Avg per slot: ${summary.avgPerActiveSlot.toFixed(2)}`],
    ['Total Hot Charging Pcs', summary.hotChargingPcs, `${shift.hotBurningLossPct}% burning loss rate`],
    ['Total Reheat (বাত্তি) Pcs', summary.reheatPcs, `${shift.reheatBurningLossPct}% burning loss rate`],
    ['Hot Charging Burning Loss (kg)', summary.hotBurningLossKg.toFixed(2)],
    ['Reheat Burning Loss (kg)', summary.reheatBurningLossKg.toFixed(2)],
    ['Total Burning Loss (kg)', summary.totalBurningLossKg.toFixed(2)],
    ['Total Burning Loss (MT)', summary.totalBurningLossMt.toFixed(3)],
    [],
    ['Total Production Weight Summary'],
    ['Metric', 'Weight (kg)', 'Weight (MT)'],
    ['Total Input Billet Weight', summary.totalInputKg.toFixed(2), summary.totalInputMt.toFixed(4)],
    ['Total Production Loss', summary.totalLossKg.toFixed(2), summary.totalLossMt.toFixed(4)],
    ['Total Actual Output Weight', summary.totalNetOutputKg.toFixed(2), summary.totalNetOutputMt.toFixed(4)],
  ];

  downloadCsv(`Rolling_${shift.productSize.replace(/\s+/g, '')}_${shift.shiftDate}.csv`, rows);
}

export function exportRollingSummaryCsv(shifts: RollingShiftRecord[]) {
  const agg = aggregateRollingShifts(shifts);
  const ordered = [...shifts].sort((a, b) => a.shiftDate.localeCompare(b.shiftDate) || a.id - b.id);
  const rows: Array<Array<string | number | null | undefined>> = [
    [
      'Date',
      'Product Size',
      'Start Time',
      'Close Time',
      'Duration (hrs)',
      'Total Production (pc)',
      'Avg Rate (pc/hr)',
      'Billet Weight (kg)',
      'Burning Loss %',
      'Head & Tail Loss (kg)',
      'Cold Shear Loss %',
      'Input Weight (MT)',
      'Loss Weight (MT)',
      'Actual Output (MT)',
      'Charge_Type',
      'Notes',
    ],
    ...ordered.map((s) => {
      const m = calculateRollingShift(s);
      return [
        s.shiftDate,
        s.productSize,
        s.startTime,
        s.endTime,
        m.totalDurationHrs.toFixed(2),
        m.totalPcs,
        m.avgHourlyPcs.toFixed(2),
        s.initialBilletWeightKg.toFixed(2),
        `${m.effectiveBurningLossPct.toFixed(2)}%`,
        s.headTailLossKg.toFixed(2),
        `${s.coldShearLossPct.toFixed(2)}%`,
        m.totalInputMt.toFixed(4),
        m.totalLossMt.toFixed(4),
        m.totalNetOutputMt.toFixed(4),
        s.chargeType,
        s.notes,
      ];
    }),
    [
      'Totals / Summary',
      '',
      '',
      '',
      agg.totalDurationHrs.toFixed(2),
      agg.totalBillets,
      agg.totalDurationHrs > 0 ? (agg.totalBillets / agg.totalDurationHrs).toFixed(2) : '0.00',
      '',
      `${agg.effectiveBurningLossPct.toFixed(2)}%`,
      '',
      '',
      agg.totalInputMt.toFixed(4),
      agg.totalLossMt.toFixed(4),
      agg.totalNetOutputMt.toFixed(4),
      '',
      `${agg.count} shifts`,
    ],
  ];
  downloadCsv(`Rolling_Summary_Clean_${new Date().toISOString().slice(0, 10)}.csv`, rows);
}

export function exportSteelHeatsCsv(heats: SteelHeatRecord[]) {
  const agg = aggregateSteelHeats(heats);
  const rows: Array<Array<string | number | null | undefined>> = [
    ['CAPTAIN STEEL — Executive Furnace Summary'],
    [],
    [
      'Date',
      'Day',
      'Heat #',
      'Patching Life',
      'Shift',
      'Start',
      'End',
      'Duration (min)',
      'Duration (hrs)',
      'Billet (ft)',
      'Field Pcs',
      'Hot Charging Pcs',
      'Total Pcs',
      'Total kg',
      'Total MT',
      'Avg kg/pc',
      'Hot % vs Field',
      'Hot % vs Total',
      'Hot Weight kg',
      'Rate MT/hr',
      'Rate kg/min',
      'Loss %',
      'Loss kg',
      'Loss MT',
      'Net kg',
      'Net MT',
      'Units (kWh)',
      'Electricity (kWh/MT)',
      'Chemical (kg)',
      'Chemical (g/kg)',
      'Mal Loss (kg)',
      'Ladle Return (kg)',
      'Load (KW)',
      'Notes',
      'Supervisor',
    ],
    ...heats.map((h) => {
      const m = calculateSteelHeat(h);
      return [
        h.heatDate,
        h.dayBn,
        h.heatNumber,
        h.patchingLife,
        h.shiftName,
        h.startTime,
        h.endTime,
        h.durationMin,
        m.durationHrs.toFixed(2),
        h.billetFt.toFixed(2),
        h.fieldPcs,
        h.hotChargingPcs,
        m.totalPcs,
        h.totalWeightKg.toFixed(0),
        m.totalMt.toFixed(3),
        m.avgWeightPerPcKg.toFixed(2),
        `${m.hotPctVsField.toFixed(2)}%`,
        `${m.hotPctVsTotal.toFixed(2)}%`,
        m.hotWeightKg.toFixed(0),
        m.rateMtPerHr.toFixed(2),
        m.rateKgPerMin.toFixed(2),
        `${h.burningLossPct.toFixed(2)}%`,
        m.burningLossKg.toFixed(2),
        m.burningLossMt.toFixed(3),
        m.netWeightKg.toFixed(2),
        m.netWeightMt.toFixed(3),
        m.effectiveUnitsTotal.toFixed(2),
        m.effectiveKwhPerMt.toFixed(2),
        m.effectiveChemKgTotal.toFixed(2),
        m.effectiveChemGPerKg.toFixed(2),
        h.malLossKg.toFixed(2),
        h.ladleReturnKg.toFixed(2),
        h.loadKw.toFixed(0),
        h.notes,
        h.supervisor,
      ];
    }),
    [
      `${agg.count} Heats`,
      '',
      'Total / Avg',
      '',
      '',
      '',
      '',
      agg.totalDurationMin,
      agg.totalDurationHrs.toFixed(2),
      '',
      agg.totalFieldPcs,
      agg.totalHotPcs,
      agg.totalPcs,
      agg.totalWeightKg.toFixed(0),
      agg.totalMt.toFixed(3),
      agg.avgWeightPerPcKg.toFixed(2),
      `${agg.hotPctVsField.toFixed(2)}%`,
      `${agg.hotPctVsTotal.toFixed(2)}%`,
      agg.totalHotWeightKg.toFixed(0),
      agg.avgRateMtPerHr.toFixed(2),
      agg.avgRateKgPerMin.toFixed(2),
      '',
      agg.totalLossKg.toFixed(2),
      agg.totalLossMt.toFixed(3),
      agg.totalNetKg.toFixed(2),
      agg.totalNetMt.toFixed(3),
      agg.totalUnitsKwh.toFixed(0),
      agg.avgElecKwhPerMt.toFixed(2),
      agg.totalChemKg.toFixed(2),
      agg.avgChemGPerKg.toFixed(2),
      agg.totalMalLossKg.toFixed(2),
      agg.totalLadleReturnKg.toFixed(2),
      agg.avgLoadKw > 0 ? agg.avgLoadKw.toFixed(0) : '',
      '',
      '',
    ],
  ];

  downloadCsv(`Captain_Steel_Furnace_Summary_${new Date().toISOString().slice(0, 10)}.csv`, rows);
}
