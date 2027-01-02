import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowLeft,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Download,
  HelpCircle,
  Pencil,
  Plus,
  Printer,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ChargeType,
  FaultCategory,
  HeatingType,
  PortalLang,
  RollingFaultLogItem,
  RollingHourlyLogItem,
  RollingShiftRecord,
} from '../types/portal.ts';
import {
  aggregateRollingShifts,
  buildDefaultTimeSlots,
  buildTimeSlotsForRange,
  calculateRollingShift,
  formatDurationHrsMin,
  formatMinutes12h,
  formatMinutes24h,
  isAutoCalcNote,
  parseTimeToMinutes,
} from '../lib/calculations.ts';
import { exportRollingShiftCsv, exportRollingSummaryCsv } from '../lib/csvExport.ts';
import {
  isRollingSummaryLogMatrix,
  parseCsvMatrix,
  parseRollingShiftMatrix,
  parseRollingSummaryLogMatrix,
} from '../lib/csvImport.ts';
import { t } from '../lib/i18n.ts';
import {
  deleteRollingShiftDual,
  importRollingShiftsDual,
  saveRollingShiftDual,
} from '../lib/dualDb.ts';
import { ReportCommentsSection, ReportPrintHeader, triggerReportPrint } from './ReportPrintLayout.tsx';

interface RollingMillsViewProps {
  lang: PortalLang;
  shifts: RollingShiftRecord[];
  canEdit: boolean;
  initialSelectedShiftId: number | null;
  onConsumedInitialShift?: () => void;
  preparedBy?: string;
  onRefresh: () => Promise<void>;
}

const PRODUCT_SIZES = ['8 mm', '10 mm', '12 mm', '16 mm', '20 mm', '22 mm', '25 mm'];
const FAULT_CATEGORIES: FaultCategory[] = [
  'Other',
  'Setup',
  'Mechanical',
  'Electrical',
  'Power Outage',
];

interface RollingChartTooltipPayload {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
  payload?: {
    fullLabel?: string;
    pcs?: number;
    heatingType?: string;
  };
}

function RollingChartTooltip({
  active,
  payload,
  lang,
  mode,
}: {
  active?: boolean;
  payload?: readonly RollingChartTooltipPayload[];
  lang: PortalLang;
  mode: 'overview' | 'hourly';
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm px-3 py-2 text-xs text-slate-800 tabular-nums min-w-[165px]">
      <div className="font-mono font-bold text-slate-900 pb-1 mb-1 border-b border-slate-100">
        {row?.fullLabel || ''}
      </div>
      <div className="space-y-1">
        {payload.map((item) => {
          const val = Number(item.value ?? 0);
          return (
            <div key={String(item.dataKey)} className="flex items-center justify-between gap-4">
              <span className="text-slate-600">{item.name}</span>
              <span className="font-mono font-semibold text-slate-900">
                {mode === 'hourly' ? `${val.toLocaleString()} pc` : `${val.toFixed(3)} MT`}
              </span>
            </div>
          );
        })}
        {mode === 'overview' && typeof row?.pcs === 'number' && (
          <div className="pt-1 mt-1 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>{t(lang, 'Billets', 'বিলেট')}</span>
            <span className="font-mono font-medium text-slate-700">
              {row.pcs.toLocaleString()} pc
            </span>
          </div>
        )}
        {mode === 'hourly' && row?.heatingType && (
          <div className="pt-1 mt-1 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>{t(lang, 'Charge type', 'চার্জের ধরন')}</span>
            <span className="font-medium text-slate-700">{row.heatingType}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function getLocalDateISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createEmptyShiftDraft(): Omit<
  RollingShiftRecord,
  'id' | 'createdByUid' | 'createdByEmail' | 'createdAt' | 'updatedAt'
> {
  const defaultSlots = buildDefaultTimeSlots(7, 16, 60);
  return {
    shiftDate: getLocalDateISO(),
    productSize: '8 mm',
    startTime: '7:00 AM',
    endTime: '11:00 PM',
    slotDurationMin: 60,
    chargeType: 'Both',
    initialBilletWeightKg: 120,
    billetFt: 5,
    hotBurningLossPct: 1.5,
    reheatBurningLossPct: 3.0,
    headTailLossKg: 2.0,
    coldShearLossPct: 1.0,
    notes: '',
    hourlyLogs: defaultSlots.map((slot, idx) => ({
      slotOrder: idx,
      timeSlot: slot,
      counterReading: null,
      hourlyPcs: 0,
      cumulativePcs: 0,
      heatingType: 'Hot Charging',
      notes: '',
    })),
    faultLogs: [],
  };
}

function toShiftDraft(shift: RollingShiftRecord) {
  return {
    shiftDate: shift.shiftDate,
    productSize: shift.productSize,
    startTime: shift.startTime,
    endTime: shift.endTime,
    slotDurationMin: shift.slotDurationMin,
    chargeType: shift.chargeType,
    initialBilletWeightKg: shift.initialBilletWeightKg,
    billetFt: shift.billetFt ?? 5,
    hotBurningLossPct: shift.hotBurningLossPct,
    reheatBurningLossPct: shift.reheatBurningLossPct,
    headTailLossKg: shift.headTailLossKg,
    coldShearLossPct: shift.coldShearLossPct,
    notes: shift.notes,
    hourlyLogs: [...shift.hourlyLogs]
      .sort((a, b) => a.slotOrder - b.slotOrder)
      .map((h, idx) => ({
        ...h,
        slotOrder: idx,
        notes: isAutoCalcNote(h.notes) ? '' : h.notes,
      })),
    faultLogs: shift.faultLogs.map((f) => ({ ...f })),
  };
}

export function RollingMillsView({
  lang,
  shifts,
  canEdit,
  initialSelectedShiftId,
  onConsumedInitialShift,
  preparedBy,
  onRefresh,
}: RollingMillsViewProps) {
  const [selectedId, setSelectedId] = useState<'all' | number | 'new'>(
    initialSelectedShiftId ?? 'all',
  );
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [startDateFilter, setStartDateFilter] = useState<string>('');
  const [endDateFilter, setEndDateFilter] = useState<string>('');
  const [showParams, setShowParams] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [showChart, setShowChart] = useState(true);
  const [mobileTab, setMobileTab] = useState<'hourly' | 'summary' | 'weights' | 'faults'>('hourly');
  const [showPerHourBillet, setShowPerHourBillet] = useState(false);
  const [showMixCalc, setShowMixCalc] = useState(false);
  const [mixRows, setMixRows] = useState<Array<{ ft: string; kg: string; pcs: string }>>([
    { ft: '5', kg: '120', pcs: '' },
    { ft: '5.5', kg: '132', pcs: '' },
  ]);

  const [draft, setDraft] = useState(() => createEmptyShiftDraft());

  const uniqueDates = useMemo(
    () => Array.from(new Set(shifts.map((s) => s.shiftDate))).sort().reverse(),
    [shifts],
  );

  const visibleShifts = useMemo(() => {
    return shifts.filter((s) => {
      if (dateFilter !== 'all' && s.shiftDate !== dateFilter) return false;
      if (startDateFilter && s.shiftDate < startDateFilter) return false;
      if (endDateFilter && s.shiftDate > endDateFilter) return false;
      return true;
    });
  }, [shifts, dateFilter, startDateFilter, endDateFilter]);

  const allAgg = useMemo(() => aggregateRollingShifts(visibleShifts), [visibleShifts]);
  const visibleShiftRows = useMemo(
    () => visibleShifts.map((shift) => ({ shift, summary: calculateRollingShift(shift) })),
    [visibleShifts],
  );

  const overviewChartData = useMemo(
    () =>
      [...visibleShiftRows]
        .reverse()
        .map(({ shift: s, summary: sum }) => ({
          label: `${s.shiftDate.slice(5)} (${s.productSize.replace(/\s+/g, '')})`,
          fullLabel: `${s.shiftDate} · ${s.productSize} (${s.startTime}–${s.endTime})`,
          netMt: Number(sum.totalNetOutputMt.toFixed(3)),
          inputMt: Number(sum.totalInputMt.toFixed(3)),
          pcs: sum.totalPcs,
        })),
    [visibleShiftRows],
  );

  const allTotalBillets = allAgg.totalHotPcs + allAgg.totalReheatPcs;
  const allHotSharePct = allTotalBillets > 0 ? (allAgg.totalHotPcs / allTotalBillets) * 100 : 0;
  const allYieldPct =
    allAgg.totalInputMt > 0 ? (allAgg.totalNetOutputMt / allAgg.totalInputMt) * 100 : 0;

  const activeVisibleIndex = useMemo(
    () => visibleShifts.findIndex((s) => s.id === selectedId),
    [visibleShifts, selectedId],
  );

  const stepShift = (dir: 'prev' | 'next') => {
    if (visibleShifts.length === 0) return;
    setIsEditing(false);
    setConfirmDelete(false);
    if (selectedId === 'all') {
      setSelectedId(dir === 'next' ? visibleShifts[0].id : visibleShifts[visibleShifts.length - 1].id);
      return;
    }
    const cur = activeVisibleIndex >= 0 ? activeVisibleIndex : 0;
    const next = dir === 'prev' ? cur - 1 : cur + 1;
    if (next < 0) {
      setSelectedId('all');
    } else if (next < visibleShifts.length) {
      setSelectedId(visibleShifts[next].id);
    }
  };

  const lastAppliedInitialIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (
      initialSelectedShiftId &&
      initialSelectedShiftId !== lastAppliedInitialIdRef.current &&
      shifts.some((s) => s.id === initialSelectedShiftId)
    ) {
      lastAppliedInitialIdRef.current = initialSelectedShiftId;
      setSelectedId(initialSelectedShiftId);
      setIsEditing(false);
      onConsumedInitialShift?.();
    }
  }, [initialSelectedShiftId, shifts, onConsumedInitialShift]);

  const activeShiftRecord = useMemo(
    () =>
      typeof selectedId === 'number' ? shifts.find((s) => s.id === selectedId) ?? null : null,
    [shifts, selectedId],
  );

  useEffect(() => {
    if (selectedId === 'new') return;
    if (activeShiftRecord && !isEditing) {
      setDraft(toShiftDraft(activeShiftRecord));
    }
  }, [activeShiftRecord, selectedId, isEditing]);

  const liveSummary = useMemo(() => calculateRollingShift(draft), [draft]);
  const liveYieldPct =
    liveSummary.totalInputMt > 0
      ? (liveSummary.totalNetOutputMt / liveSummary.totalInputMt) * 100
      : 0;

  const hourlyChartData = useMemo(
    () =>
      liveSummary.normalizedHourly.map((row) => ({
        slot: row.timeSlot.split('-')[0]?.trim() || row.timeSlot,
        fullLabel: row.timeSlot,
        hourlyPcs: row.hourlyPcs,
        heatingType: row.heatingType,
      })),
    [liveSummary.normalizedHourly],
  );

  const startNewShift = () => {
    setError(null);
    setNotice(null);
    setConfirmDelete(false);
    setDraft(createEmptyShiftDraft());
    setSelectedId('new');
    setMobileTab('hourly');
    setIsEditing(true);
  };

  const handleSave = async () => {
    if (!canEdit) return;
    setSaving(true);
    setError(null);
    setNotice(null);

    const payload = {
      ...draft,
      hourlyLogs: liveSummary.normalizedHourly.map((row, idx) => ({
        slotOrder: idx,
        timeSlot: row.timeSlot,
        counterReading: row.counterReading,
        heatingType: row.heatingType,
        billetFt: row.billetFt ?? null,
        billetWeightKg: row.billetWeightKg ?? null,
        notes: row.notes,
      })),
      faultLogs: draft.faultLogs.filter((f) => f.startTime.trim() && f.endTime.trim()),
    };

    try {
      const isCreate = selectedId === 'new' || !activeShiftRecord;
      const savedShift = await saveRollingShiftDual(
        payload,
        isCreate ? null : activeShiftRecord.id,
      );

      setDraft(toShiftDraft(savedShift));
      await onRefresh();
      if (dateFilter !== 'all' && savedShift.shiftDate !== dateFilter) {
        setDateFilter('all');
      }
      setSelectedId(savedShift.id);
      setIsEditing(false);
      setNotice(
        t(
          lang,
          'Rolling Mills shift saved.',
          'রোলিং মিল শিফট সফলভাবে সংরক্ষিত হয়েছে।',
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save shift.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!canEdit || !activeShiftRecord) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteRollingShiftDual(activeShiftRecord.id);
      setConfirmDelete(false);
      setIsEditing(false);
      await onRefresh();
      setSelectedId('all');
      setNotice(t(lang, 'Shift deleted.', 'শিফটটি মুছে ফেলা হয়েছে।'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete shift.');
    } finally {
      setDeleting(false);
    }
  };

  const regenerateSlotsForRange = (
    nextStart: string,
    nextEnd: string,
    nextDurationMin: number,
  ) => {
    const slots = buildTimeSlotsForRange(nextStart, nextEnd, nextDurationMin);
    setDraft((prev) => {
      if (!slots) {
        return {
          ...prev,
          startTime: nextStart,
          endTime: nextEnd,
          slotDurationMin: nextDurationMin,
        };
      }
      const prevByLabel = new Map(
        prev.hourlyLogs.map((row) => [row.timeSlot.replace(/\s*\(Close\)\s*$/i, '').trim(), row]),
      );
      const defaultHeating: HeatingType =
        prev.chargeType === 'Reheat (বাত্তি)' ? 'Reheat (বাত্তি)' : 'Hot Charging';
      const nextLogs: RollingHourlyLogItem[] = slots.map((slot, idx) => {
        const cleanKey = slot.replace(/\s*\(Close\)\s*$/i, '').trim();
        const existing = prevByLabel.get(cleanKey) ?? prev.hourlyLogs[idx];
        return {
          slotOrder: idx,
          timeSlot: slot,
          counterReading: existing ? existing.counterReading : null,
          hourlyPcs: 0,
          cumulativePcs: 0,
          heatingType:
            prev.chargeType === 'Both'
              ? (existing ? existing.heatingType : defaultHeating)
              : defaultHeating,
          notes: existing && !isAutoCalcNote(existing.notes) ? existing.notes : '',
        };
      });
      return {
        ...prev,
        startTime: nextStart,
        endTime: nextEnd,
        slotDurationMin: nextDurationMin,
        hourlyLogs: nextLogs,
      };
    });
  };

  const toTimePickerValue = (raw: string, fallback: string) => {
    const mins = parseTimeToMinutes(raw);
    return mins === null ? fallback : formatMinutes24h(mins);
  };

  const handleTimePickerChange = (field: 'startTime' | 'endTime', hhmm: string) => {
    const mins = parseTimeToMinutes(hhmm);
    if (mins === null) return;
    const formatted = formatMinutes12h(mins);
    const nextStart = field === 'startTime' ? formatted : draft.startTime;
    const nextEnd = field === 'endTime' ? formatted : draft.endTime;
    regenerateSlotsForRange(nextStart, nextEnd, draft.slotDurationMin);
  };

  const handleChargeTypeChange = (nextCharge: ChargeType) => {
    setDraft((prev) => ({
      ...prev,
      chargeType: nextCharge,
      hourlyLogs:
        nextCharge === 'Both'
          ? prev.hourlyLogs
          : prev.hourlyLogs.map((row) => ({
              ...row,
              heatingType: nextCharge as HeatingType,
            })),
    }));
  };

  const updateHourlyRow = (
    index: number,
    patch: Partial<
      Pick<
        RollingHourlyLogItem,
        'counterReading' | 'heatingType' | 'billetFt' | 'billetWeightKg' | 'notes' | 'timeSlot'
      >
    >,
  ) => {
    setDraft((prev) => ({
      ...prev,
      hourlyLogs: prev.hourlyLogs.map((row, idx) => {
        if (idx === index) {
          return { ...row, ...patch };
        }
        return 'counterReading' in patch && isAutoCalcNote(row.notes)
          ? { ...row, notes: '' }
          : row;
      }),
    }));
  };

  const selectDefaultBilletFt = (nextFt: number) => {
    setDraft((prev) => {
      const prevFt = prev.billetFt > 0 ? prev.billetFt : 5;
      const kgPerFt = prev.initialBilletWeightKg > 0 ? prev.initialBilletWeightKg / prevFt : 24;
      return {
        ...prev,
        billetFt: nextFt,
        initialBilletWeightKg: Number((nextFt * kgPerFt).toFixed(2)),
      };
    });
  };

  const applyHourlyBilletFt = (index: number, rawVal: string) => {
    const defaultFt = draft.billetFt > 0 ? draft.billetFt : 5;
    const kgPerFt = draft.initialBilletWeightKg > 0 ? draft.initialBilletWeightKg / defaultFt : 24;
    if (rawVal === 'default' || rawVal.trim() === '') {
      updateHourlyRow(index, { billetFt: null, billetWeightKg: null });
      return;
    }
    const nextFt = Number(rawVal);
    if (!Number.isFinite(nextFt) || nextFt <= 0) {
      updateHourlyRow(index, { billetFt: null, billetWeightKg: null });
      return;
    }
    const estimatedKg = Number((nextFt * kgPerFt).toFixed(2));
    updateHourlyRow(index, { billetFt: nextFt, billetWeightKg: estimatedKg });
  };

  const fillBilletDown = (startIndex: number) => {
    setDraft((prev) => {
      const src = prev.hourlyLogs[startIndex];
      if (!src) return prev;
      return {
        ...prev,
        hourlyLogs: prev.hourlyLogs.map((row, idx) =>
          idx >= startIndex
            ? {
                ...row,
                billetFt: src.billetFt ?? null,
                billetWeightKg: src.billetWeightKg ?? null,
              }
            : row,
        ),
      };
    });
  };

  const resetAllHourlyBillets = () => {
    setDraft((prev) => ({
      ...prev,
      hourlyLogs: prev.hourlyLogs.map((row) => ({
        ...row,
        billetFt: null,
        billetWeightKg: null,
      })),
    }));
  };

  const applyMixCalculator = () => {
    const valid = mixRows
      .map((r) => ({
        ft: Number(r.ft) || 0,
        kg: Number(r.kg) || 0,
        pcs: Number(r.pcs) || 0,
      }))
      .filter((r) => r.kg > 0 && r.pcs > 0);
    if (valid.length === 0) return;

    const totalMixPcs = valid.reduce((sum, r) => sum + r.pcs, 0);
    const totalMixKg = valid.reduce((sum, r) => sum + r.kg * r.pcs, 0);
    const weightedAvgKg = Number((totalMixKg / totalMixPcs).toFixed(2));
    const weightedAvgFt = Number(
      (
        valid.reduce((sum, r) => sum + (r.ft > 0 ? r.ft : draft.billetFt || 5) * r.pcs, 0) /
        totalMixPcs
      ).toFixed(2),
    );
    const mixNote = valid
      .map((r) => `${r.pcs}pc@${r.ft > 0 ? `${r.ft}ft` : `${r.kg}kg`}`)
      .join(' + ');

    setDraft((prev) => ({
      ...prev,
      billetFt: weightedAvgFt,
      initialBilletWeightKg: weightedAvgKg,
      notes: prev.notes?.includes('Mix:')
        ? prev.notes.replace(/Mix:[^|]*/i, `Mix: ${mixNote} `)
        : prev.notes
          ? `${prev.notes} | Mix: ${mixNote}`
          : `Mix: ${mixNote}`,
      hourlyLogs: prev.hourlyLogs.map((row) => ({
        ...row,
        billetFt: null,
        billetWeightKg: null,
      })),
    }));
    setShowMixCalc(false);
    setNotice(
      t(
        lang,
        `Applied mixed sizes (${mixNote}) → avg ${weightedAvgKg.toFixed(2)} kg/billet (${(totalMixKg / 1000).toFixed(3)} MT).`,
        `মিশ্র সাইজ বসানো হয়েছে (${mixNote}) → গড় ${weightedAvgKg.toFixed(2)} কেজি/বিলেট (${(totalMixKg / 1000).toFixed(3)} MT)।`,
      ),
    );
  };

  const updateHourlyPcsCascade = (index: number, nextHourlyRaw: string) => {
    setDraft((prev) => {
      const normalized = calculateRollingShift(prev).normalizedHourly;
      const targetRow = normalized[index];
      if (!targetRow) return prev;

      const prevCum = index > 0 ? normalized[index - 1].cumulativePcs : 0;
      const oldHourly = targetRow.counterReading === null ? 0 : targetRow.hourlyPcs;
      const nextHourly =
        nextHourlyRaw.trim() === '' ? null : Math.max(0, Math.round(Number(nextHourlyRaw) || 0));

      const delta = (nextHourly ?? 0) - oldHourly;

      const nextLogs = prev.hourlyLogs.map((row, idx) => {
        const cleanNote = isAutoCalcNote(row.notes) ? '' : row.notes;
        if (idx < index) {
          return row;
        }
        if (idx === index) {
          return {
            ...row,
            counterReading: nextHourly === null ? null : prevCum + nextHourly,
            notes: cleanNote,
          };
        }
        if (row.counterReading === null) {
          return { ...row, notes: cleanNote };
        }
        return {
          ...row,
          counterReading: Math.max(0, row.counterReading + delta),
          notes: cleanNote,
        };
      });

      return { ...prev, hourlyLogs: nextLogs };
    });
  };

  const addHourlySlot = () => {
    setDraft((prev) => ({
      ...prev,
      hourlyLogs: [
        ...prev.hourlyLogs,
        {
          slotOrder: prev.hourlyLogs.length,
          timeSlot: `Slot ${prev.hourlyLogs.length + 1}`,
          counterReading: null,
          hourlyPcs: 0,
          cumulativePcs: 0,
          heatingType:
            prev.chargeType === 'Reheat (বাত্তি)' ? 'Reheat (বাত্তি)' : ('Hot Charging' as HeatingType),
          notes: '',
        },
      ],
    }));
  };

  const addFaultRow = () => {
    const newRow: RollingFaultLogItem = {
      startTime: '7:00 AM',
      endTime: '8:00 AM',
      category: 'Other',
      description: '',
    };
    setDraft((prev) => ({ ...prev, faultLogs: [...prev.faultLogs, newRow] }));
  };

  const updateFaultRow = (index: number, patch: Partial<RollingFaultLogItem>) => {
    setDraft((prev) => ({
      ...prev,
      faultLogs: prev.faultLogs.map((row, idx) =>
        idx === index ? { ...row, ...patch } : row,
      ),
    }));
  };

  const removeFaultRow = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      faultLogs: prev.faultLogs.filter((_, idx) => idx !== index),
    }));
  };

  const showEditor = isEditing || selectedId === 'new';
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleImportCsv = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canEdit) return;
    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const text = await file.text();
      const matrix = parseCsvMatrix(text);
      if (isRollingSummaryLogMatrix(matrix)) {
        const summaryResult = parseRollingSummaryLogMatrix(
          matrix,
          'Imported from Rolling Summary CSV',
        );
        const data = await importRollingShiftsDual(summaryResult.shifts);
        await onRefresh();
        setDateFilter('all');
        setSelectedId('all');
        setIsEditing(false);
        setNotice(
          t(
            lang,
            `Imported ${data.insertedCount} shift(s) (${data.skippedCount} duplicate, ${summaryResult.skippedCount} corrupted/blank rows skipped).`,
            `${data.insertedCount}টি শিফট ইম্পোর্ট হয়েছে (${data.skippedCount}টি ডুপ্লিকেট এবং ${summaryResult.skippedCount}টি ত্রুটিপূর্ণ/খালি সারি বাদ দেওয়া হয়েছে)।`,
          ),
        );
      } else {
        const parsed = parseRollingShiftMatrix(matrix, 'Imported from CSV sheet');
        const savedShift = await saveRollingShiftDual(parsed, null);
        await onRefresh();
        if (dateFilter !== 'all' && savedShift.shiftDate !== dateFilter) {
          setDateFilter('all');
        }
        setSelectedId(savedShift.id);
        setIsEditing(false);
        setNotice(
          t(
            lang,
            `Imported ${savedShift.productSize} shift for ${savedShift.shiftDate}.`,
            `${savedShift.shiftDate} তারিখের ${savedShift.productSize} শিফট সফলভাবে ইম্পোর্ট হয়েছে।`,
          ),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse Rolling CSV.');
    } finally {
      setImporting(false);
    }
  };

  const isSingleShiftPrint = Boolean(showEditor || activeShiftRecord);

  return (
    <div className="space-y-4">
      <ReportPrintHeader
        lang={lang}
        reportTitle={
          isSingleShiftPrint
            ? t(
                lang,
                `Rolling Mill Shift Report (${draft.productSize})`,
                `রোলিং মিল শিফট রিপোর্ট (${draft.productSize})`,
              )
            : t(
                lang,
                'Rolling Mill All-Shifts Production Report',
                'রোলিং মিল সব শিফট প্রোডাকশন রিপোর্ট',
              )
        }
        reportSubtitle={
          isSingleShiftPrint
            ? t(
                lang,
                'Hourly Counter Log, Billet Loss Calculation, Stoppages & Net Weight Reconciliation',
                'ঘণ্টাভিত্তিক কাউন্টার, বিলেট লস হিসাব, স্টপেজ ও নিট উৎপাদন সমন্বয়',
              )
            : t(
                lang,
                'Shift-by-Shift 5-Foot Billet Input, Burning/Shear Losses & Net Finished Rod Output',
                'শিফট অনুযায়ী বিলেট ইনপুট, বার্নিং/শিয়ার লস ও নিট ফিনিশড রড উৎপাদন',
              )
        }
        scopeLabel={
          isSingleShiftPrint
            ? `${draft.shiftDate} · ${draft.startTime}–${draft.endTime}`
            : dateFilter === 'all'
              ? t(lang, 'All dates', 'সব তারিখ')
              : dateFilter
        }
        preparedBy={preparedBy}
        metaItems={
          isSingleShiftPrint
            ? [
                { label: t(lang, 'Product Size', 'সাইজ'), value: draft.productSize },
                { label: t(lang, 'Total Billets', 'মোট বিলেট'), value: `${liveSummary.totalPcs.toLocaleString()} pc` },
                { label: t(lang, 'Input', 'ইনপুট'), value: `${liveSummary.totalInputMt.toFixed(4)} MT` },
                { label: t(lang, 'Net Output', 'নিট উৎপাদন'), value: `${liveSummary.totalNetOutputMt.toFixed(4)} MT` },
              ]
            : [
                { label: t(lang, 'Shifts', 'শিফট'), value: String(visibleShifts.length) },
                { label: t(lang, 'Billets', 'বিলেট'), value: `${allAgg.totalBillets.toLocaleString()} pc` },
                { label: t(lang, 'Input', 'ইনপুট'), value: `${allAgg.totalInputMt.toFixed(4)} MT` },
                { label: t(lang, 'Net Output', 'নিট উৎপাদন'), value: `${allAgg.totalNetOutputMt.toFixed(4)} MT` },
              ]
        }
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        onChange={(e) => void handleImportCsv(e)}
        className="hidden"
      />

      {/* Section 1: Header, Guide, Shift Selector */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
        {/* Header Toolbar */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {(activeShiftRecord || showEditor) && (
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    setConfirmDelete(false);
                    setSelectedId('all');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer no-print"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t(lang, 'All Shifts', 'সব শিফট')}</span>
                </button>
              )}
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                {t(lang, 'Rolling Mill Operations (8mm)', 'রোলিং মিল অপারেশনস (৮ মিমি)')}
              </h1>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {selectedId === 'new' ? (
                <span>{t(lang, 'Creating new shift entry', 'নতুন শিফট তৈরি করা হচ্ছে')}</span>
              ) : activeShiftRecord ? (
                <>
                  <span className="font-semibold text-slate-700">
                    {activeShiftRecord.shiftDate} · {activeShiftRecord.productSize}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activeShiftRecord.startTime} – {activeShiftRecord.endTime}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{liveSummary.totalPcs.toLocaleString()} pc</span>
                  <span aria-hidden="true">·</span>
                  <span>{liveSummary.totalNetOutputMt.toFixed(4)} MT</span>
                </>
              ) : (
                <>
                  <span>
                    {dateFilter === 'all' ? t(lang, 'All dates', 'সব তারিখ') : dateFilter}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {visibleShifts.length} {t(lang, 'shifts', 'শিফট')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{allAgg.totalBillets.toLocaleString()} pc</span>
                  <span aria-hidden="true">·</span>
                  <span>{allAgg.totalNetOutputMt.toFixed(4)} MT {t(lang, 'net', 'নিট')}</span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                showGuide
                  ? 'bg-sky-50 border-sky-300 text-sky-900'
                  : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
              }`}
              title={t(lang, 'How Rolling Mill calculations work', 'হিসাব ও নির্দেশিকা দেখুন')}
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t(lang, 'Guide', 'নির্দেশিকা')}</span>
            </button>

            {shifts.length > 0 && !showEditor && (
              <button
                type="button"
                onClick={() => setShowChart((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                  showChart
                    ? 'bg-slate-100 border-slate-300 text-slate-900'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t(lang, 'Chart', 'চার্ট')}</span>
              </button>
            )}

            {!showEditor && selectedId === 'all' && visibleShifts.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => exportRollingSummaryCsv(visibleShifts)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
                  title="Export Summary CSV"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerReportPrint({
                      lang,
                      title: t(
                        lang,
                        'Rolling Mill Summary Report',
                        'রোলিং মিল সারাংশ রিপোর্ট',
                      ),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{t(lang, 'Print', 'প্রিন্ট')}</span>
                </button>
              </>
            )}

            {activeShiftRecord && !showEditor && (
              <>
                <button
                  type="button"
                  onClick={() => exportRollingShiftCsv(activeShiftRecord)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
                  title="Export Shift CSV"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerReportPrint({
                      lang,
                      title: t(
                        lang,
                        `Rolling Mill Shift Report (${draft.shiftDate} · ${draft.productSize})`,
                        `রোলিং মিল শিফট রিপোর্ট (${draft.shiftDate} · ${draft.productSize})`,
                      ),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{t(lang, 'Print', 'প্রিন্ট')}</span>
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      setMobileTab('hourly');
                      setDraft(toShiftDraft(activeShiftRecord));
                      setIsEditing(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{t(lang, 'Edit Shift', 'এডিট')}</span>
                  </button>
                )}
              </>
            )}

            {canEdit && !showEditor && (
              <>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  title={t(lang, 'Import CSV', 'CSV ইম্পোর্ট')}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {importing ? t(lang, 'Importing...', 'ইম্পোর্ট...') : t(lang, 'Import', 'ইম্পোর্ট')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={startNewShift}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 text-sky-400" />
                  <span>{t(lang, 'Log Shift', 'নতুন শিফট')}</span>
                </button>
              </>
            )}

            {showEditor && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    if (selectedId === 'new') {
                      setSelectedId('all');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{t(lang, 'Cancel', 'বাতিল')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {saving ? t(lang, 'Saving...', 'সেভ...') : t(lang, 'Save Shift', 'শিফট সেভ')}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Clear Bilingual Rolling Guide (Eliminates Confusion) */}
        {showGuide && (
          <div className="px-4 sm:px-6 py-3.5 bg-sky-50/50 text-xs text-slate-700 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
            <div>
              <div className="font-semibold text-slate-900">
                {t(lang, '1. Counter vs Hourly Pcs', '১. কাউন্টার রিডিং বনাম ঘণ্টার পিস')}
              </div>
              <p className="mt-0.5 text-slate-600 leading-relaxed">
                {t(
                  lang,
                  'Enter cumulative counter (50, 105, 160) OR type hourly pcs directly — total pcs and running counts sync automatically.',
                  'কাউন্টার রিডিং (যেমন ৫০, ১০৫) অথবা সরাসরি প্রতি ঘণ্টার পিস লিখুন — মোট হিসাব অটো আপডেট হবে।',
                )}
              </p>
            </div>
            <div>
              <div className="font-semibold text-slate-900">
                {t(lang, '2. Hot vs Reheat Burn Loss', '২. হট চার্জিং বনাম বাত্তি (রীহিট) লস')}
              </div>
              <p className="mt-0.5 text-slate-600 leading-relaxed">
                {t(
                  lang,
                  'Hot Charging uses ~1.5% burning loss while Reheat (বাত্তি) uses ~3.0%. Effective Burn % blends both.',
                  'হট চার্জিং-এ ~১.৫% এবং রীহিটে ~৩.০% বার্নিং লস ধরা হয়। গড় বার্নিং লস % দুটির সমন্বয়ে হিসাব হয়।',
                )}
              </p>
            </div>
            <div>
              <div className="font-semibold text-slate-900">
                {t(lang, '3. Net Finished Output', '৩. নিট ফিনিশড ওজন')}
              </div>
              <p className="mt-0.5 text-slate-600 leading-relaxed">
                {t(
                  lang,
                  'Net Output = Input Billet Weight − (Burning Loss + Head & Tail kg + Cold Shear %).',
                  'নিট আউটপুট = মোট ইনপুট ওজন − (বার্নিং লস + হেড-টেইল কেজি + কোল্ড শিয়ার %)।',
                )}
              </p>
            </div>
            <div>
              <div className="font-semibold text-slate-900">
                {t(lang, '4. Inspect Any Shift', '৪. শিফট বিস্তারিত দেখা')}
              </div>
              <p className="mt-0.5 text-slate-600 leading-relaxed">
                {t(
                  lang,
                  'Click any shift row or tab below to view hourly breakdown, billet loss math, and stoppages.',
                  'নিচের যেকোনো শিফট সারিতে ক্লিক করলে ঘণ্টাভিত্তিক উৎপাদন, বিলেট হিসাব ও ফল্ট লগ দেখতে পাবেন।',
                )}
              </p>
            </div>
          </div>
        )}

        {!canEdit && (
          <div className="px-4 sm:px-6 py-2 text-xs text-slate-600 bg-slate-50">
            {t(
              lang,
              'View-only access. Contact an Admin if you need permission to log or edit rolling shifts.',
              'শুধু দেখার অনুমতি। শিফট যোগ বা এডিট করতে এডমিনের সাথে যোগাযোগ করুন।',
            )}
          </div>
        )}

        {error && (
          <div className="px-4 sm:px-6 py-2.5 text-xs text-red-700 bg-red-50 flex items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {notice && (
          <div className="px-4 sm:px-6 py-2.5 text-xs text-emerald-800 bg-emerald-50 flex items-center justify-between gap-2">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Shift Filter & Quick Navigation Strip */}
        {shifts.length > 0 && (
          <div className="px-4 sm:px-6 py-2.5 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center gap-2.5 no-print">
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <div className="inline-flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1">
                <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                  {t(lang, 'From', 'হতে')}
                </span>
                <input
                  type="date"
                  value={startDateFilter}
                  onChange={(e) => {
                    setStartDateFilter(e.target.value);
                    setDateFilter('all');
                  }}
                  aria-label={t(lang, 'Start date', 'শুরুর তারিখ')}
                  title={t(lang, 'Start date', 'শুরুর তারিখ')}
                  className="text-xs font-mono font-semibold text-slate-900 bg-transparent focus:outline-none py-0.5 cursor-pointer"
                />
                <span className="text-slate-400">→</span>
                <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                  {t(lang, 'To', 'পর্যন্ত')}
                </span>
                <input
                  type="date"
                  value={endDateFilter}
                  onChange={(e) => {
                    setEndDateFilter(e.target.value);
                    setDateFilter('all');
                  }}
                  aria-label={t(lang, 'End date', 'শেষ তারিখ')}
                  title={t(lang, 'End date', 'শেষ তারিখ')}
                  className="text-xs font-mono font-semibold text-slate-900 bg-transparent focus:outline-none py-0.5 cursor-pointer"
                />
                {(startDateFilter || endDateFilter || dateFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setStartDateFilter('');
                      setEndDateFilter('');
                      setDateFilter('all');
                      setIsEditing(false);
                      setConfirmDelete(false);
                      setSelectedId('all');
                    }}
                    className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer ml-0.5"
                    title={t(lang, 'Clear date range', 'তারিখ সীমা মুছুন')}
                    aria-label="Clear date range"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                id="rolling-date-filter"
                value={uniqueDates.includes(dateFilter) ? dateFilter : 'all'}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setDateFilter(nextDate);
                  if (nextDate !== 'all') {
                    setStartDateFilter('');
                    setEndDateFilter('');
                  }
                  setIsEditing(false);
                  setConfirmDelete(false);
                  if (nextDate === 'all') {
                    setSelectedId('all');
                  } else {
                    const matches = shifts.filter((s) => s.shiftDate === nextDate);
                    setSelectedId(matches.length === 1 ? matches[0].id : 'all');
                  }
                }}
                aria-label="Filter shifts by date"
                className="px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none"
              >
                <option value="all">
                  {t(lang, `All Dates (${uniqueDates.length})`, `সব তারিখ (${uniqueDates.length})`)}
                </option>
                {uniqueDates.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>

              <div className="inline-flex items-center bg-white border border-slate-300 rounded-lg overflow-hidden">
                <button
                  type="button"
                  disabled={selectedId === 'all'}
                  onClick={() => stepShift('prev')}
                  className="px-2 py-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-35 cursor-pointer border-r border-slate-200"
                  title={t(lang, 'Previous shift', 'আগের শিফট')}
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={
                    visibleShifts.length === 0 ||
                    (selectedId !== 'all' && activeVisibleIndex >= visibleShifts.length - 1)
                  }
                  onClick={() => stepShift('next')}
                  className="px-2 py-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
                  title={t(lang, 'Next shift', 'পরের শিফট')}
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => {
                  setIsEditing(false);
                  setConfirmDelete(false);
                  setSelectedId('all');
                }}
                className={`px-2.5 py-1 text-left rounded-lg border transition-colors shrink-0 cursor-pointer text-xs whitespace-nowrap tabular-nums ${
                  selectedId === 'all' && !showEditor
                    ? 'bg-slate-900 border-slate-900 text-white font-semibold'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {dateFilter === 'all'
                  ? t(lang, `All Shifts (${visibleShifts.length})`, `সব শিফট (${visibleShifts.length})`)
                  : t(lang, `Day Summary (${visibleShifts.length})`, `দিনের মোট (${visibleShifts.length})`)}
              </button>
              {visibleShiftRows.map(({ shift: s, summary: sum }) => {
                const active = selectedId === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setIsEditing(false);
                      setConfirmDelete(false);
                      setSelectedId(s.id);
                    }}
                    className={`px-2.5 py-1 text-left rounded-lg border transition-colors shrink-0 cursor-pointer text-xs whitespace-nowrap tabular-nums ${
                      active
                        ? 'bg-sky-600 border-sky-600 text-white font-semibold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {s.shiftDate.slice(5)} · {s.productSize} · {sum.totalPcs} pc
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Empty State */}
      {!showEditor && shifts.length === 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <h2 className="text-base font-bold text-slate-900">
            {t(lang, 'No Rolling Mill Shifts Recorded Yet', 'এখনো কোনো রোলিং মিল শিফট এন্ট্রি নেই')}
          </h2>
          <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
            {t(
              lang,
              'Log a shift to track hourly billet counts, burning loss, head/tail & cold shear deductions, and downtime faults.',
              'ঘণ্টাভিত্তিক বিলেট সংখ্যা, বার্নিং লস, হেড-টেইল/কোল্ড শিয়ার ও ফল্ট হিসাব করতে নতুন শিফট যোগ করুন।',
            )}
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={startNewShift}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-sky-400" />
              <span>{t(lang, 'Log First Shift', 'প্রথম শিফট যোগ করুন')}</span>
            </button>
          )}
        </section>
      )}

      {/* ALL-SHIFTS OVERVIEW MODE */}
      {!showEditor && shifts.length > 0 && selectedId === 'all' && (
        <div className="space-y-4">
          {/* KPI Strip + Charge Mix */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200 bg-slate-50/40 tabular-nums">
              <div className="px-4 sm:px-6 py-3.5 sm:py-4">
                <div className="text-xs font-semibold text-sky-800 truncate">
                  {t(lang, 'Total Billets Rolled', 'মোট রোলিং বিলেট')}
                </div>
                <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-slate-900">
                  {allAgg.totalBillets.toLocaleString()}{' '}
                  <span className="text-xs font-medium text-slate-500">pc</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 truncate">
                  {allAgg.count} {t(lang, 'shifts', 'শিফট')} · {t(lang, 'Hot', 'হট')}{' '}
                  {allAgg.totalHotPcs.toLocaleString()} · {t(lang, 'Reheat', 'বাত্তি')}{' '}
                  {allAgg.totalReheatPcs.toLocaleString()}
                </div>
              </div>

              <div className="px-4 sm:px-6 py-3.5 sm:py-4">
                <div className="text-xs font-semibold text-slate-700 truncate">
                  {t(lang, 'Total Input Weight', 'মোট ইনপুট ওজন')}
                </div>
                <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-slate-900">
                  {allAgg.totalInputMt.toFixed(4)}{' '}
                  <span className="text-xs font-medium text-slate-500">MT</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 font-mono truncate">
                  {allAgg.totalInputKg.toLocaleString(undefined, { maximumFractionDigits: 1 })} kg
                </div>
              </div>

              <div className="px-4 sm:px-6 py-3.5 sm:py-4">
                <div className="text-xs font-semibold text-slate-700 truncate">
                  {t(lang, 'Effective Burn Loss', 'গড় বার্নিং লস')}
                </div>
                <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-red-700">
                  {allAgg.effectiveBurningLossPct.toFixed(2)}
                  <span className="text-sm font-medium text-slate-500">%</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 font-mono truncate">
                  {allAgg.totalBurningLossMt.toFixed(3)} MT burn · {allAgg.totalLossMt.toFixed(3)} MT total
                </div>
              </div>

              <div className="px-4 sm:px-6 py-3.5 sm:py-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-emerald-800 truncate">
                    {t(lang, 'Net Finished Output', 'মোট নিট আউটপুট')}
                  </span>
                  <span className="text-[11px] font-mono font-semibold text-emerald-700">
                    {allYieldPct.toFixed(1)}% {t(lang, 'yield', 'ফলন')}
                  </span>
                </div>
                <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-emerald-700">
                  {allAgg.totalNetOutputMt.toFixed(4)}{' '}
                  <span className="text-xs font-medium text-slate-500">MT</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 font-mono truncate">
                  {allAgg.totalDurationHrs.toFixed(1)} hrs · {allAgg.totalFaultCount}{' '}
                  {t(lang, 'faults', 'ফল্ট')}
                </div>
              </div>
            </div>

            {/* Clean Charge Mix & Loss Breakdown Bar */}
            <div className="px-4 sm:px-6 py-3 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs tabular-nums">
              <div className="flex-1 max-w-md space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span className="font-semibold text-slate-800">
                    {t(lang, 'Charging Mix', 'চার্জিং অনুপাত')}
                  </span>
                  <span className="font-mono">
                    {allHotSharePct.toFixed(1)}% {t(lang, 'Hot', 'হট')} ·{' '}
                    {(100 - allHotSharePct).toFixed(1)}% {t(lang, 'Reheat', 'বাত্তি')}
                  </span>
                </div>
                <div className="h-2 w-full bg-slate-200 rounded-sm overflow-hidden flex">
                  {allTotalBillets > 0 && (
                    <>
                      <div className="h-full bg-sky-600" style={{ width: `${allHotSharePct}%` }} />
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${100 - allHotSharePct}%` }}
                      />
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-slate-600">
                <span>
                  <strong className="text-sky-800">{t(lang, 'Hot Burn', 'হট লস')}:</strong>{' '}
                  {allAgg.totalHotBurningLossKg.toFixed(1)} kg
                </span>
                <span>
                  <strong className="text-amber-800">{t(lang, 'Reheat Burn', 'বাত্তি লস')}:</strong>{' '}
                  {allAgg.totalReheatBurningLossKg.toFixed(1)} kg
                </span>
                <span>
                  <strong>{t(lang, 'H&T + Shear', 'হেড ও শিয়ার')}:</strong>{' '}
                  {(allAgg.totalHeadTailLossKg + allAgg.totalColdShearLossKg).toFixed(1)} kg
                </span>
                <span className="font-mono font-semibold text-red-700">
                  {t(lang, 'All Losses', 'মোট লস')}: {allAgg.totalLossMt.toFixed(4)} MT
                </span>
              </div>
            </div>
          </section>

          {/* Visual Shift Output Chart */}
          {showChart && overviewChartData.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 print-avoid-break">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {t(lang, 'Shift Production Output (MT)', 'প্রতি শিফটে রোলিং উৎপাদন (MT)')}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {t(
                      lang,
                      'Input billet tonnage vs net finished rod output across shifts',
                      'প্রতি শিফটে ইনপুট বিলেট ওজন বনাম নিট ফিনিশড উৎপাদন (MT)',
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowChart(false)}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer no-print"
                >
                  {t(lang, 'Hide chart', 'চার্ট লুকান')}
                </button>
              </div>
              <div className="h-[210px] sm:h-[230px] w-full">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={overviewChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: '#475569' }}
                      axisLine={{ stroke: '#CBD5E1' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: '#475569' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      content={(props) => (
                        <RollingChartTooltip
                          active={props.active}
                          payload={props.payload as readonly RollingChartTooltipPayload[] | undefined}
                          lang={lang}
                          mode="overview"
                        />
                      )}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar
                      dataKey="inputMt"
                      name={t(lang, 'Input (MT)', 'ইনপুট (MT)')}
                      fill="#94A3B8"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                    />
                    <Bar
                      dataKey="netMt"
                      name={t(lang, 'Net Output (MT)', 'নিট আউটপুট (MT)')}
                      fill="#0284C7"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          {/* All Rolling Shifts Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-6 py-3 border-b border-slate-200 bg-slate-50/40 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                {t(lang, 'Recorded Rolling Shifts', 'সংরক্ষিত রোলিং শিফট তালিকা')}
              </h2>
              <span className="text-xs text-slate-500">
                {t(
                  lang,
                  'Click any row to inspect hourly breakdown, billet loss math & faults',
                  'ঘণ্টাভিত্তিক হিসাব, বিলেট লস ও ফল্ট দেখতে যেকোনো সারিতে ক্লিক করুন',
                )}
              </span>
            </div>

            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 whitespace-nowrap">
                    <th className="py-2.5 px-4 sm:px-6 font-semibold">
                      {t(lang, 'Date / Rod Size', 'তারিখ / সাইজ')}
                    </th>
                    <th className="hidden lg:table-cell py-2.5 px-3 font-semibold">
                      {t(lang, 'Shift Window', 'শিফট সময়')}
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      {t(lang, 'Billets (Pcs)', 'বিলেট (পিস)')}
                    </th>
                    <th className="hidden md:table-cell py-2.5 px-3 font-semibold text-right">
                      {t(lang, 'Hot / Reheat', 'হট / বাত্তি')}
                    </th>
                    <th className="hidden sm:table-cell py-2.5 px-3 font-semibold text-right">
                      {t(lang, 'Burn Loss %', 'বার্নিং লস %')}
                    </th>
                    <th className="hidden md:table-cell py-2.5 px-3 font-semibold text-right">
                      {t(lang, 'Input (MT)', 'ইনপুট (MT)')}
                    </th>
                    <th className="hidden sm:table-cell py-2.5 px-3 font-semibold text-right">
                      {t(lang, 'Total Loss (MT)', 'মোট লস (MT)')}
                    </th>
                    <th className="py-2.5 px-4 sm:px-6 font-semibold text-right">
                      {t(lang, 'Net Output (MT)', 'নিট আউটপুট (MT)')}
                    </th>
                    {canEdit && (
                      <th className="py-2.5 px-4 font-semibold text-right no-print">
                        {t(lang, 'Actions', 'অ্যাকশন')}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleShiftRows.map(({ shift: s, summary: sum }) => (
                    <tr
                      key={s.id}
                      onClick={() => {
                        setIsEditing(false);
                        setConfirmDelete(false);
                        setSelectedId(s.id);
                      }}
                      className="hover:bg-sky-50/40 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      <td className="py-2.5 px-4 sm:px-6">
                        <span className="font-mono font-semibold text-slate-900">
                          <span className="hidden sm:inline">{s.shiftDate}</span>
                          <span className="sm:hidden">{s.shiftDate.slice(5)}</span>
                        </span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="text-slate-700 font-semibold">{s.productSize}</span>
                      </td>
                      <td className="hidden lg:table-cell py-2.5 px-3 font-mono text-slate-600">
                        {s.startTime} – {s.endTime} ({sum.totalDurationHrs.toFixed(1)}h)
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900">
                        {sum.totalPcs.toLocaleString()}
                      </td>
                      <td className="hidden md:table-cell py-2.5 px-3 text-right font-mono text-slate-600">
                        <span className="text-sky-700">{sum.hotChargingPcs}</span>
                        <span className="mx-1 text-slate-300">/</span>
                        <span className="text-amber-700">{sum.reheatPcs}</span>
                      </td>
                      <td className="hidden sm:table-cell py-2.5 px-3 text-right font-mono text-slate-600">
                        {sum.effectiveBurningLossPct.toFixed(2)}%
                      </td>
                      <td className="hidden md:table-cell py-2.5 px-3 text-right font-mono text-slate-700">
                        {sum.totalInputMt.toFixed(4)}
                      </td>
                      <td className="hidden sm:table-cell py-2.5 px-3 text-right font-mono text-red-700">
                        {sum.totalLossMt.toFixed(4)}
                      </td>
                      <td className="py-2.5 px-4 sm:px-6 text-right font-mono font-bold text-emerald-700">
                        {sum.totalNetOutputMt.toFixed(4)}
                      </td>
                      {canEdit && (
                        <td className="py-2.5 px-4 text-right no-print">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDelete(false);
                              setMobileTab('hourly');
                              setDraft(toShiftDraft(s));
                              setSelectedId(s.id);
                              setIsEditing(true);
                            }}
                            className="text-slate-500 hover:text-sky-700 cursor-pointer p-1"
                            aria-label="Edit shift"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100/90 text-slate-900 border-t border-slate-300 font-bold whitespace-nowrap">
                    <td className="py-3 px-4 sm:px-6">
                      {allAgg.count} {t(lang, 'Total Shifts', 'মোট শিফট')}
                    </td>
                    <td className="hidden lg:table-cell py-3 px-3 font-mono text-slate-600 font-medium">
                      {allAgg.totalDurationHrs.toFixed(2)} hrs
                    </td>
                    <td className="py-3 px-3 text-right font-mono">
                      {allAgg.totalBillets.toLocaleString()}
                    </td>
                    <td className="hidden md:table-cell py-3 px-3 text-right font-mono font-medium">
                      {allAgg.totalHotPcs.toLocaleString()} / {allAgg.totalReheatPcs.toLocaleString()}
                    </td>
                    <td className="hidden sm:table-cell py-3 px-3 text-right font-mono">
                      {allAgg.effectiveBurningLossPct.toFixed(2)}%
                    </td>
                    <td className="hidden md:table-cell py-3 px-3 text-right font-mono">
                      {allAgg.totalInputMt.toFixed(4)}
                    </td>
                    <td className="hidden sm:table-cell py-3 px-3 text-right font-mono text-red-700">
                      {allAgg.totalLossMt.toFixed(4)}
                    </td>
                    <td className="py-3 px-4 sm:px-6 text-right font-mono text-emerald-700">
                      {allAgg.totalNetOutputMt.toFixed(4)}
                    </td>
                    {canEdit && <td className="py-3 px-4 no-print" />}
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <ReportCommentsSection
            lang={lang}
            storageKey={`rolling_all_${dateFilter}`}
            preparedBy={preparedBy}
            reportTitle={t(
              lang,
              'Rolling Mill Summary Report',
              'রোলিং মিল সারাংশ রিপোর্ট',
            )}
          />
        </div>
      )}

      {/* INDIVIDUAL SHIFT VIEW / EDITOR MODE */}
      {(showEditor || activeShiftRecord) && (
        <div className="space-y-4">
          {/* Shift Settings + 4-KPI Strip */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
            {/* Shift Parameters Bar */}
            <div className="px-4 sm:px-6 py-3.5">
              <div
                className={`flex flex-wrap items-center justify-between gap-2 ${
                  showEditor || showParams ? 'mb-4 pb-3 border-b border-slate-200' : ''
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm text-slate-700 tabular-nums">
                    <span className="font-bold text-slate-900">{draft.shiftDate}</span> ·{' '}
                    <span className="font-semibold text-sky-800">{draft.productSize}</span> ·{' '}
                    {draft.startTime}–{draft.endTime} (
                    {formatDurationHrsMin(liveSummary.totalDurationHrs * 60, lang)}) ·{' '}
                    {liveSummary.hasMixedBilletSizes ? (
                      <span className="font-semibold text-amber-800">
                        {t(lang, 'Mixed billet sizes', 'মিশ্র বিলেট সাইজ')} (avg{' '}
                        {liveSummary.perBilletInitialKg.toFixed(1)} kg)
                      </span>
                    ) : (
                      <>
                        {draft.billetFt ?? 5} ft · {draft.initialBilletWeightKg} kg/billet
                      </>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    {t(lang, 'Effective Burn Loss', 'গড় বার্নিং লস')}{' '}
                    {liveSummary.effectiveBurningLossPct.toFixed(2)}% · Hot {draft.hotBurningLossPct}% /
                    Reheat {draft.reheatBurningLossPct}% / H&amp;T {draft.headTailLossKg} kg / Shear{' '}
                    {draft.coldShearLossPct}%
                  </p>
                </div>
                <div className="flex items-center gap-3 no-print">
                  {!showEditor && (
                    <button
                      type="button"
                      onClick={() => setShowParams((prev) => !prev)}
                      className="text-xs font-semibold text-sky-700 hover:text-sky-900 underline cursor-pointer"
                    >
                      {showParams
                        ? t(lang, 'Hide parameters', 'প্যারামিটার লুকান')
                        : t(lang, 'Shift parameters', 'শিফট প্যারামিটার দেখুন')}
                    </button>
                  )}
                  {activeShiftRecord && canEdit && !showEditor && (
                    <div>
                      {!confirmDelete ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t(lang, 'Delete Shift', 'মুছুন')}</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-slate-600">{t(lang, 'Delete?', 'নিশ্চিত?')}</span>
                          <button
                            type="button"
                            onClick={() => void handleDelete()}
                            disabled={deleting}
                            className="px-2.5 py-1 bg-red-600 text-white rounded-md hover:bg-red-700 cursor-pointer"
                          >
                            {t(lang, 'Confirm', 'হ্যাঁ')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-md hover:bg-slate-200 cursor-pointer"
                          >
                            {t(lang, 'No', 'না')}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {(showEditor || showParams) && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'Shift Date', 'তারিখ')}
                    </label>
                    {showEditor ? (
                      <input
                        type="date"
                        value={draft.shiftDate}
                        onChange={(e) => setDraft({ ...draft, shiftDate: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-sky-50/50 border border-sky-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                      />
                    ) : (
                      <div className="text-sm font-mono font-semibold text-slate-900">
                        {draft.shiftDate}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'Product Size', 'রড সাইজ')}
                    </label>
                    {showEditor ? (
                      <select
                        value={draft.productSize}
                        onChange={(e) => setDraft({ ...draft, productSize: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs bg-sky-50/50 border border-sky-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                      >
                        {PRODUCT_SIZES.map((sz) => (
                          <option key={sz} value={sz}>
                            {sz}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="text-sm font-semibold text-slate-900">{draft.productSize}</div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'Charge Type', 'চার্জের ধরন')}
                    </label>
                    {showEditor ? (
                      <select
                        value={draft.chargeType}
                        onChange={(e) => handleChargeTypeChange(e.target.value as ChargeType)}
                        className="w-full px-2.5 py-1.5 text-xs bg-sky-50/50 border border-sky-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                      >
                        <option value="Both">Both (Hot & Reheat)</option>
                        <option value="Hot Charging">Hot Charging</option>
                        <option value="Reheat (বাত্তি)">Reheat (বাত্তি)</option>
                      </select>
                    ) : (
                      <div className="text-sm font-medium text-slate-900">{draft.chargeType}</div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'Start Time', 'শুরুর সময়')}
                    </label>
                    {showEditor ? (
                      <input
                        type="time"
                        value={toTimePickerValue(draft.startTime, '07:00')}
                        onChange={(e) => handleTimePickerChange('startTime', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-sky-50/50 border border-sky-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                      />
                    ) : (
                      <div className="text-sm font-mono text-slate-900">{draft.startTime}</div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'Closing Time & Slot', 'শেষের সময় ও স্লট')}
                    </label>
                    {showEditor ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="time"
                          value={toTimePickerValue(draft.endTime, '23:00')}
                          onChange={(e) => handleTimePickerChange('endTime', e.target.value)}
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-sky-50/50 border border-sky-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                        />
                        <select
                          aria-label={t(lang, 'Slot duration', 'স্লটের সময়')}
                          value={draft.slotDurationMin}
                          onChange={(e) =>
                            regenerateSlotsForRange(
                              draft.startTime,
                              draft.endTime,
                              Number(e.target.value) || 60,
                            )
                          }
                          className="px-2 py-1.5 text-xs font-mono bg-white border border-sky-200 rounded-lg"
                        >
                          <option value={30}>30m</option>
                          <option value={60}>60m</option>
                        </select>
                      </div>
                    ) : (
                      <div className="text-sm font-mono text-slate-900">{draft.endTime}</div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'Billet Weight (kg)', 'বিলেট ওজন (কেজি)')}
                    </label>
                    {showEditor ? (
                      <input
                        type="number"
                        step="0.01"
                        value={draft.initialBilletWeightKg}
                        onChange={(e) =>
                          setDraft({ ...draft, initialBilletWeightKg: Number(e.target.value) || 0 })
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-lg"
                      />
                    ) : (
                      <div className="text-sm font-mono tabular-nums font-medium text-slate-900">
                        {draft.initialBilletWeightKg.toFixed(2)} kg
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-medium text-slate-600">
                        {t(lang, 'Billet Length (ft)', 'বিলেটের দৈর্ঘ্য (ফিট)')}
                      </label>
                      {showEditor && (
                        <div className="flex items-center gap-1">
                          {[5, 5.5, 6].map((ft) => (
                            <button
                              key={ft}
                              type="button"
                              onClick={() => selectDefaultBilletFt(ft)}
                              className={`px-1.5 py-0.5 text-[10px] font-mono rounded border cursor-pointer ${
                                draft.billetFt === ft
                                  ? 'bg-sky-600 text-white border-sky-600'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              {ft}ft
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {showEditor ? (
                      <div className="space-y-1">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="100"
                          value={draft.billetFt}
                          onChange={(e) =>
                            setDraft({ ...draft, billetFt: Number(e.target.value) || 0 })
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-lg"
                        />
                        <p className="text-[10px] text-slate-500">
                          {t(
                            lang,
                            'Clicking 5/5.5/6ft auto-scales weight (kg).',
                            '৫ / ৫.৫ / ৬ ফিট চাপলে ওজন অটো হিসাব হবে।',
                          )}
                        </p>
                      </div>
                    ) : (
                      <div className="text-sm font-mono tabular-nums font-medium text-slate-900">
                        {(draft.billetFt ?? 5).toFixed(2)} ft
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'Hot Burn Loss (%)', 'হট বার্নিং লস (%)')}
                    </label>
                    {showEditor ? (
                      <input
                        type="number"
                        step="0.1"
                        value={draft.hotBurningLossPct}
                        onChange={(e) =>
                          setDraft({ ...draft, hotBurningLossPct: Number(e.target.value) || 0 })
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-lg"
                      />
                    ) : (
                      <div className="text-sm font-mono tabular-nums text-slate-900">
                        {draft.hotBurningLossPct.toFixed(2)}%
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'Reheat Loss (%)', 'রীহিট লস (%)')}
                    </label>
                    {showEditor ? (
                      <input
                        type="number"
                        step="0.1"
                        value={draft.reheatBurningLossPct}
                        onChange={(e) =>
                          setDraft({ ...draft, reheatBurningLossPct: Number(e.target.value) || 0 })
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-lg"
                      />
                    ) : (
                      <div className="text-sm font-mono tabular-nums text-slate-900">
                        {draft.reheatBurningLossPct.toFixed(2)}%
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'Head & Tail Loss (kg)', 'হেড ও টেইল লস (কেজি)')}
                    </label>
                    {showEditor ? (
                      <input
                        type="number"
                        step="0.01"
                        value={draft.headTailLossKg}
                        onChange={(e) =>
                          setDraft({ ...draft, headTailLossKg: Number(e.target.value) || 0 })
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-lg"
                      />
                    ) : (
                      <div className="text-sm font-mono tabular-nums text-slate-900">
                        {draft.headTailLossKg.toFixed(2)} kg
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {t(lang, 'Cold Shear Loss (%)', 'কোল্ড শিয়ার লস (%)')}
                    </label>
                    {showEditor ? (
                      <input
                        type="number"
                        step="0.1"
                        value={draft.coldShearLossPct}
                        onChange={(e) =>
                          setDraft({ ...draft, coldShearLossPct: Number(e.target.value) || 0 })
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-lg"
                      />
                    ) : (
                      <div className="text-sm font-mono tabular-nums text-slate-900">
                        {draft.coldShearLossPct.toFixed(2)}%
                      </div>
                    )}
                  </div>

                  <div className="col-span-2 sm:col-span-3 lg:col-span-5 pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="text-xs font-mono text-slate-600 shrink-0 tabular-nums">
                      {t(lang, 'Window:', 'সময়:')}{' '}
                      <strong className="text-slate-900">
                        {formatDurationHrsMin(liveSummary.totalDurationHrs * 60, lang)}
                      </strong>{' '}
                      ({draft.startTime} – {draft.endTime}) · {liveSummary.normalizedHourly.length}{' '}
                      {t(lang, 'slots', 'স্লট')}
                    </div>
                    {showEditor ? (
                      <input
                        type="text"
                        value={draft.notes}
                        onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                        placeholder={t(
                          lang,
                          'Shift remarks / instructions (optional)...',
                          'শিফটের মন্তব্য / নির্দেশনা (ঐচ্ছিক)...',
                        )}
                        className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    ) : (
                      draft.notes && (
                        <div className="text-xs text-slate-600 truncate">{draft.notes}</div>
                      )
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* 4-KPI Live Shift Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200 bg-slate-50/40 tabular-nums">
              <div className="px-4 sm:px-6 py-3.5 sm:py-4">
                <div className="text-xs font-semibold text-sky-800 truncate">
                  {t(lang, 'Total Billets Rolled', 'মোট উৎপাদন')}
                </div>
                <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-slate-900">
                  {liveSummary.totalPcs.toLocaleString()}{' '}
                  <span className="text-xs font-medium text-slate-500">pc</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 truncate">
                  {t(lang, 'Hot', 'হট')} {liveSummary.hotChargingPcs} ·{' '}
                  {t(lang, 'Reheat', 'বাত্তি')} {liveSummary.reheatPcs}
                </div>
              </div>

              <div className="px-4 sm:px-6 py-3.5 sm:py-4">
                <div className="text-xs font-semibold text-slate-700 truncate">
                  {t(lang, 'Input Weight', 'ইনপুট ওজন')}
                </div>
                <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-slate-900">
                  {liveSummary.totalInputMt.toFixed(4)}{' '}
                  <span className="text-xs font-medium text-slate-500">MT</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 font-mono truncate">
                  {liveSummary.totalInputKg.toLocaleString(undefined, { maximumFractionDigits: 2 })} kg
                </div>
              </div>

              <div className="px-4 sm:px-6 py-3.5 sm:py-4">
                <div className="text-xs font-semibold text-slate-700 truncate">
                  {t(lang, 'Effective Burn Loss', 'গড় বার্নিং লস')}
                </div>
                <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-red-700">
                  {liveSummary.effectiveBurningLossPct.toFixed(2)}
                  <span className="text-sm font-medium text-slate-500">%</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 font-mono truncate">
                  {liveSummary.totalBurningLossKg.toLocaleString(undefined, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}{' '}
                  kg ({liveSummary.totalBurningLossMt.toFixed(3)} MT)
                </div>
              </div>

              <div className="px-4 sm:px-6 py-3.5 sm:py-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-emerald-800 truncate">
                    {t(lang, 'Finished Output', 'নিট আউটপুট')}
                  </span>
                  <span className="text-[11px] font-mono font-semibold text-emerald-700">
                    {liveYieldPct.toFixed(1)}% {t(lang, 'yield', 'ফলন')}
                  </span>
                </div>
                <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-emerald-700">
                  {liveSummary.totalNetOutputMt.toFixed(4)}{' '}
                  <span className="text-xs font-medium text-slate-500">MT</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500 font-mono truncate">
                  {liveSummary.perBilletNetFinishedKg.toFixed(2)} kg / billet
                </div>
              </div>
            </div>
          </section>

          {/* Hourly Output Bar Chart (when chart visible and shift has billets) */}
          {showChart && liveSummary.totalPcs > 0 && (
            <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 print-avoid-break">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {t(lang, 'Hourly Billet Output Pace', 'ঘণ্টাভিত্তিক উৎপাদনের গতি')}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {t(
                      lang,
                      'Blue = Hot Charging · Amber = Reheat (বাত্তি) · Peak:',
                      'নীল = হট চার্জিং · হলুদ = রীহিট (বাত্তি) · সর্বোচ্চ:',
                    )}{' '}
                    {liveSummary.highestHourlyPcs} pc ({liveSummary.highestSlotLabel})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowChart(false)}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer no-print"
                >
                  {t(lang, 'Hide chart', 'চার্ট লুকান')}
                </button>
              </div>
              <div className="h-[180px] sm:h-[200px] w-full">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={hourlyChartData} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="slot"
                      tick={{ fontSize: 10, fill: '#475569' }}
                      axisLine={{ stroke: '#CBD5E1' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: '#475569' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      content={(props) => (
                        <RollingChartTooltip
                          active={props.active}
                          payload={props.payload as readonly RollingChartTooltipPayload[] | undefined}
                          lang={lang}
                          mode="hourly"
                        />
                      )}
                    />
                    <Bar
                      dataKey="hourlyPcs"
                      name={t(lang, 'Billets', 'বিলেট')}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                    >
                      {hourlyChartData.map((entry, idx) => (
                        <Cell
                          key={idx}
                          fill={entry.heatingType === 'Reheat (বাত্তি)' ? '#F59E0B' : '#0284C7'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          {/* Detailed Hourly Table + Billet Math & Faults */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
            {/* Mobile-only section switcher */}
            <div className="xl:hidden grid grid-cols-4 bg-slate-100 divide-x divide-slate-200 no-print">
              {(
                [
                  ['hourly', t(lang, 'Hourly', 'ঘণ্টা')],
                  ['summary', t(lang, 'KPIs', 'সারাংশ')],
                  ['weights', t(lang, 'Weight', 'ওজন')],
                  ['faults', `${t(lang, 'Faults', 'ফল্ট')} (${draft.faultLogs.length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMobileTab(key)}
                  className={`py-2.5 text-xs font-semibold transition-colors cursor-pointer truncate px-1 ${
                    mobileTab === key
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 xl:divide-x divide-slate-200 items-start">
              {/* Left: Hourly Production Breakdown */}
              <div
                className={`xl:col-span-8 overflow-hidden print:block print-show ${
                  mobileTab === 'hourly' ? 'block' : 'hidden xl:block'
                }`}
              >
                <div className="px-4 sm:px-6 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/40">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      {t(lang, 'Hourly Production Breakdown', 'ঘণ্টাভিত্তিক উৎপাদন বিবরণ')}
                    </h2>
                    {showEditor && (
                      <p className="text-[11px] text-slate-500">
                        {t(
                          lang,
                          'Enter Counter Reading OR Hr (pc) directly — cumulative total calculates automatically.',
                          'কাউন্টার রিডিং অথবা সরাসরি ঘণ্টার পিস লিখুন — মোট হিসাব অটো হবে।',
                        )}
                      </p>
                    )}
                  </div>
                  {showEditor && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setShowMixCalc((v) => !v);
                          if (!showMixCalc && liveSummary.totalPcs > 0) {
                            const f1 = Number(mixRows[0]?.ft) || 5;
                            const kg1 = Number(((draft.initialBilletWeightKg / (draft.billetFt || 5)) * f1).toFixed(2));
                            setMixRows((prev) => [
                              { ft: String(f1), kg: String(kg1 || 120), pcs: prev[0]?.pcs || '' },
                              ...prev.slice(1),
                            ]);
                          }
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap transition-colors ${
                          showMixCalc
                            ? 'bg-amber-600 border-amber-600 text-white'
                            : 'bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100'
                        }`}
                      >
                        <span>{t(lang, 'Quick Mix Split', 'দ্রুত মিশ্র সাইজ')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowPerHourBillet((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap transition-colors ${
                          showPerHourBillet || liveSummary.hasMixedBilletSizes
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span>
                          {showPerHourBillet || liveSummary.hasMixedBilletSizes
                            ? t(lang, 'Hide ft/kg Col', 'ft/kg লুকান')
                            : t(lang, 'Per-Hour ft/kg', 'ঘণ্টাভিত্তিক ft/kg')}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={addHourlySlot}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t(lang, 'Add Slot', 'স্লট যোগ')}</span>
                      </button>
                    </div>
                  )}
                </div>

                {showEditor && showMixCalc && (
                  <div className="px-4 sm:px-6 py-3 bg-amber-50/70 border-b border-amber-200 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-amber-950">
                          {t(
                            lang,
                            'Quick Mixed Billet Calculator (Zero row-by-row typing)',
                            'দ্রুত মিশ্র বিলেট হিসাব (প্রতি ঘণ্টায় আলাদা লেখার দরকার নেই)',
                          )}
                        </div>
                        <p className="text-[11px] text-amber-800">
                          {t(
                            lang,
                            'Just enter how many pcs of each size were rolled — we compute exact weighted average kg/billet.',
                            'কোন সাইজের কত পিস হয়েছে লিখুন — আমরা অটো নিখুঁত গড় ওজন বসিয়ে দেব।',
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const defaultFt = draft.billetFt > 0 ? draft.billetFt : 5;
                          const kgPerFt = draft.initialBilletWeightKg > 0 ? draft.initialBilletWeightKg / defaultFt : 24;
                          setMixRows((prev) => [
                            ...prev,
                            { ft: '6', kg: String(Number((6 * kgPerFt).toFixed(2))), pcs: '' },
                          ]);
                        }}
                        className="text-[11px] font-semibold text-amber-900 hover:underline cursor-pointer"
                      >
                        + {t(lang, 'Add size', 'সাইজ যোগ')}
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {mixRows.map((mRow, mIdx) => {
                        const defaultFt = draft.billetFt > 0 ? draft.billetFt : 5;
                        const kgPerFt = draft.initialBilletWeightKg > 0 ? draft.initialBilletWeightKg / defaultFt : 24;
                        return (
                          <div key={mIdx} className="flex flex-wrap items-center gap-2 text-xs font-mono">
                            <input
                              type="number"
                              step="0.1"
                              placeholder="ft"
                              value={mRow.ft}
                              onChange={(e) => {
                                const val = e.target.value;
                                const ftNum = Number(val);
                                setMixRows((prev) =>
                                  prev.map((item, i) =>
                                    i === mIdx
                                      ? {
                                          ...item,
                                          ft: val,
                                          kg:
                                            Number.isFinite(ftNum) && ftNum > 0
                                              ? String(Number((ftNum * kgPerFt).toFixed(2)))
                                              : item.kg,
                                        }
                                      : item,
                                  ),
                                );
                              }}
                              className="w-16 px-2 py-1 bg-white border border-amber-300 rounded-md text-right"
                            />
                            <span className="text-slate-500">ft</span>
                            <input
                              type="number"
                              step="0.1"
                              placeholder="kg"
                              value={mRow.kg}
                              onChange={(e) =>
                                setMixRows((prev) =>
                                  prev.map((item, i) =>
                                    i === mIdx ? { ...item, kg: e.target.value } : item,
                                  ),
                                )
                              }
                              className="w-20 px-2 py-1 bg-white border border-amber-300 rounded-md text-right"
                            />
                            <span className="text-slate-500">kg ×</span>
                            <input
                              type="number"
                              min="0"
                              placeholder="Pcs"
                              value={mRow.pcs}
                              onChange={(e) =>
                                setMixRows((prev) =>
                                  prev.map((item, i) =>
                                    i === mIdx ? { ...item, pcs: e.target.value } : item,
                                  ),
                                )
                              }
                              className="w-20 px-2 py-1 bg-white border border-amber-300 rounded-md text-right font-semibold"
                            />
                            <span className="text-slate-500">pc</span>
                            {mixRows.length > 2 && (
                              <button
                                type="button"
                                onClick={() => setMixRows((prev) => prev.filter((_, i) => i !== mIdx))}
                                className="text-slate-400 hover:text-red-600 cursor-pointer"
                                aria-label="Remove size row"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="text-[11px] font-mono text-amber-900 tabular-nums">
                        {(() => {
                          const totalMixPcs = mixRows.reduce((s, r) => s + (Number(r.pcs) || 0), 0);
                          const totalMixKg = mixRows.reduce(
                            (s, r) => s + (Number(r.kg) || 0) * (Number(r.pcs) || 0),
                            0,
                          );
                          if (totalMixPcs <= 0) {
                            return t(lang, 'Enter pcs above to preview average.', 'গড় দেখতে উপরে পিস সংখ্যা লিখুন।');
                          }
                          return `${totalMixPcs} pc · ${(totalMixKg / 1000).toFixed(3)} MT · ${t(lang, 'Avg', 'গড়')} ${(totalMixKg / totalMixPcs).toFixed(2)} kg/billet`;
                        })()}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowMixCalc(false)}
                          className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          {t(lang, 'Cancel', 'বাতিল')}
                        </button>
                        <button
                          type="button"
                          onClick={applyMixCalculator}
                          className="px-3 py-1 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-md cursor-pointer"
                        >
                          {t(lang, 'Apply to Shift', 'শিফটে বসান')}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {showEditor && (showPerHourBillet || liveSummary.hasMixedBilletSizes) && (
                  <div className="px-4 sm:px-6 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-600">
                      {t(
                        lang,
                        'Tip: Change the hour where size switched and click ↓ to copy to all hours below.',
                        'টিপস: যে ঘণ্টা থেকে সাইজ বদলেছে সেখানে বসিয়ে ↓ চাপলে নিচের সব ঘণ্টায় এক ক্লিকে বসে যাবে।',
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={resetAllHourlyBillets}
                      className="text-sky-700 hover:underline font-semibold cursor-pointer"
                    >
                      {t(lang, 'Reset all to shift default', 'সবগুলো ডিফল্টে ফেরান')}
                    </button>
                  </div>
                )}

                <div className="overflow-x-auto custom-scrollbar">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <th className="py-2.5 px-3 sm:px-4 font-semibold">
                          {t(lang, 'Time Slot', 'সময় স্লট')}
                        </th>
                        <th
                          className={`${
                            showEditor ? '' : 'hidden sm:table-cell '
                          }py-2.5 px-2.5 sm:px-3 font-semibold text-right`}
                        >
                          {t(lang, 'Counter', 'কাউন্টার')}
                        </th>
                        <th className="py-2.5 px-2.5 sm:px-3 font-semibold text-right">
                          {t(lang, 'Hr (Pcs)', 'ঘণ্টায় (পিস)')}
                        </th>
                        <th className="py-2.5 px-2.5 sm:px-3 font-semibold text-right">
                          {t(lang, 'Running Total', 'মোট')}
                        </th>
                        <th className="py-2.5 px-2.5 sm:px-3 font-semibold">
                          {t(lang, 'Charge Type', 'চার্জ')}
                        </th>
                        {(showPerHourBillet || liveSummary.hasMixedBilletSizes) && (
                          <th className="py-2.5 px-2.5 sm:px-3 font-semibold whitespace-nowrap">
                            {t(lang, 'Billet (ft / kg)', 'বিলেট (ফিট / কেজি)')}
                          </th>
                        )}
                        <th
                          className={`${
                            showEditor ? '' : 'hidden md:table-cell '
                          }py-2.5 px-3 sm:px-4 font-semibold`}
                        >
                          {t(lang, 'Notes', 'নোট')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {liveSummary.normalizedHourly.map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 sm:px-4 whitespace-nowrap font-mono text-xs text-slate-800">
                            {showEditor ? (
                              <input
                                type="text"
                                value={draft.hourlyLogs[idx]?.timeSlot ?? row.timeSlot}
                                onChange={(e) =>
                                  updateHourlyRow(idx, { timeSlot: e.target.value })
                                }
                                className="w-36 sm:w-44 px-2 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white"
                              />
                            ) : (
                              row.timeSlot
                            )}
                          </td>
                          <td
                            className={`${
                              showEditor ? '' : 'hidden sm:table-cell '
                            }py-2 px-2.5 sm:px-3 text-right font-mono tabular-nums`}
                          >
                            {showEditor ? (
                              <input
                                type="number"
                                min={0}
                                placeholder="—"
                                value={
                                  draft.hourlyLogs[idx]?.counterReading === null ||
                                  draft.hourlyLogs[idx]?.counterReading === undefined
                                    ? ''
                                    : draft.hourlyLogs[idx].counterReading
                                }
                                onChange={(e) => {
                                  const val = e.target.value;
                                  updateHourlyRow(idx, {
                                    counterReading: val === '' ? null : Number(val),
                                  });
                                }}
                                className="w-20 px-2 py-1 text-right text-xs font-mono tabular-nums bg-blue-50/60 border border-blue-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                              />
                            ) : row.counterReading === null ? (
                              <span className="text-slate-300">—</span>
                            ) : (
                              <span className="font-semibold text-slate-900">
                                {row.counterReading}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2.5 sm:px-3 text-right font-mono tabular-nums text-slate-800">
                            {showEditor ? (
                              <input
                                type="number"
                                min={0}
                                placeholder="—"
                                value={row.counterReading === null ? '' : row.hourlyPcs}
                                onChange={(e) => updateHourlyPcsCascade(idx, e.target.value)}
                                title={t(
                                  lang,
                                  'Editing Hr (pc) shifts this and all later counter readings automatically',
                                  'ঘণ্টার পিস বদলালে পরের সব কাউন্টার রিডিং ও মোট উৎপাদন স্বয়ংক্রিয়ভাবে আপডেট হবে',
                                )}
                                className="w-16 px-2 py-1 text-right text-xs font-mono tabular-nums bg-emerald-50/70 border border-emerald-200 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                              />
                            ) : row.counterReading === null ? (
                              <span className="text-slate-300">—</span>
                            ) : (
                              row.hourlyPcs
                            )}
                          </td>
                          <td className="py-2 px-2.5 sm:px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {row.counterReading === null ? (
                              <span className="text-slate-300">—</span>
                            ) : (
                              row.cumulativePcs
                            )}
                          </td>
                          <td className="py-2 px-2.5 sm:px-3 whitespace-nowrap">
                            {showEditor ? (
                              <select
                                value={draft.hourlyLogs[idx]?.heatingType ?? row.heatingType}
                                onChange={(e) =>
                                  updateHourlyRow(idx, {
                                    heatingType: e.target.value as HeatingType,
                                  })
                                }
                                className="px-2 py-1 text-xs border border-slate-300 rounded-md bg-white"
                              >
                                <option value="Hot Charging">Hot Charging</option>
                                <option value="Reheat (বাত্তি)">Reheat (বাত্তি)</option>
                              </select>
                            ) : (
                              <span
                                className={
                                  row.heatingType === 'Reheat (বাত্তি)'
                                    ? 'text-amber-700 font-semibold'
                                    : 'text-sky-700 font-semibold'
                                }
                              >
                                <span className="hidden sm:inline">{row.heatingType}</span>
                                <span className="sm:hidden">
                                  {row.heatingType === 'Reheat (বাত্তি)' ? 'Reheat' : 'Hot'}
                                </span>
                              </span>
                            )}
                          </td>
                          {(showPerHourBillet || liveSummary.hasMixedBilletSizes) && (
                            <td className="py-2 px-2.5 sm:px-3 whitespace-nowrap font-mono tabular-nums">
                              {showEditor ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    step="0.1"
                                    min="0"
                                    max="100"
                                    list="rolling-billet-ft-presets"
                                    placeholder={String(draft.billetFt ?? 5)}
                                    value={
                                      draft.hourlyLogs[idx]?.billetFt === null ||
                                      draft.hourlyLogs[idx]?.billetFt === undefined
                                        ? ''
                                        : draft.hourlyLogs[idx].billetFt
                                    }
                                    onChange={(e) => applyHourlyBilletFt(idx, e.target.value)}
                                    title={t(
                                      lang,
                                      'Billet length in ft (blank uses shift default)',
                                      'বিলেটের দৈর্ঘ্য (ফিট); খালি রাখলে শিফটের ডিফল্ট হিসাব হবে',
                                    )}
                                    className="w-12 px-1 py-1 text-right text-xs font-mono bg-amber-50/50 border border-amber-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                                  />
                                  <span className="text-[10px] text-slate-400">ft</span>
                                  <input
                                    type="number"
                                    step="0.1"
                                    min="1"
                                    max="5000"
                                    placeholder={String(draft.initialBilletWeightKg)}
                                    value={
                                      draft.hourlyLogs[idx]?.billetWeightKg === null ||
                                      draft.hourlyLogs[idx]?.billetWeightKg === undefined
                                        ? ''
                                        : draft.hourlyLogs[idx].billetWeightKg
                                    }
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      updateHourlyRow(idx, {
                                        billetWeightKg: v === '' ? null : Number(v),
                                      });
                                    }}
                                    title={t(
                                      lang,
                                      'Billet weight in kg (auto-suggested from ft, editable)',
                                      'প্রতি বিলেটের ওজন (কেজি); ফিট থেকে অটো হিসাব, বদলানো যাবে',
                                    )}
                                    className="w-14 px-1 py-1 text-right text-xs font-mono bg-amber-50/50 border border-amber-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => fillBilletDown(idx)}
                                    title={t(
                                      lang,
                                      'Copy this size to all hours below',
                                      'এই সাইজ নিচের সব ঘণ্টায় কপি করুন',
                                    )}
                                    className="px-1.5 py-1 text-[11px] font-bold bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-900 border border-slate-200 rounded-md cursor-pointer"
                                  >
                                    ↓
                                  </button>
                                </div>
                              ) : (
                                <span
                                  className={
                                    row.billetFt !== null &&
                                    row.billetFt !== undefined &&
                                    row.billetFt !== (draft.billetFt ?? 5)
                                      ? 'font-semibold text-amber-800'
                                      : 'text-slate-600'
                                  }
                                >
                                  {row.billetFt ?? draft.billetFt ?? 5}ft ·{' '}
                                  {row.billetWeightKg ??
                                    (row.billetFt
                                      ? Number(
                                          (
                                            row.billetFt *
                                            (draft.initialBilletWeightKg /
                                              (draft.billetFt > 0 ? draft.billetFt : 5))
                                          ).toFixed(1),
                                        )
                                      : draft.initialBilletWeightKg)}
                                  kg
                                </span>
                              )}
                            </td>
                          )}
                          <td
                            className={`${
                              showEditor ? '' : 'hidden md:table-cell '
                            }py-2 px-3 sm:px-4 text-slate-500 font-mono whitespace-nowrap`}
                          >
                            {showEditor ? (
                              <input
                                type="text"
                                value={draft.hourlyLogs[idx]?.notes ?? ''}
                                placeholder={row.counterReading !== null ? row.notes : ''}
                                onChange={(e) =>
                                  updateHourlyRow(idx, { notes: e.target.value })
                                }
                                className="w-36 px-2 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white placeholder:text-slate-400"
                              />
                            ) : (
                              row.notes || '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100/90 text-slate-900 border-t border-slate-300 font-bold">
                        <td className="py-2.5 px-3 sm:px-4">{t(lang, 'Total', 'মোট')}</td>
                        <td
                          className={`${
                            showEditor ? '' : 'hidden sm:table-cell '
                          }py-2.5 px-2.5 sm:px-3 text-right font-mono tabular-nums`}
                        >
                          {liveSummary.totalPcs}
                        </td>
                        <td className="py-2.5 px-2.5 sm:px-3 text-right font-mono tabular-nums">
                          {liveSummary.totalPcs}
                        </td>
                        <td className="py-2.5 px-2.5 sm:px-3 text-right font-mono tabular-nums">
                          {liveSummary.totalPcs}
                        </td>
                        <td className="py-2.5 px-2.5 sm:px-3 text-xs font-normal text-slate-600">
                          {liveSummary.activeIntervals} {t(lang, 'readings', 'রিডিং')}
                        </td>
                        {(showPerHourBillet || liveSummary.hasMixedBilletSizes) && (
                          <td className="py-2.5 px-2.5 sm:px-3 text-xs font-mono font-normal text-slate-600 whitespace-nowrap">
                            {liveSummary.hasMixedBilletSizes
                              ? t(
                                  lang,
                                  `Avg ${liveSummary.perBilletInitialKg.toFixed(1)}kg`,
                                  `গড় ${liveSummary.perBilletInitialKg.toFixed(1)}কেজি`,
                                )
                              : `${draft.billetFt ?? 5}ft · ${draft.initialBilletWeightKg}kg`}
                          </td>
                        )}
                        <td
                          className={`${
                            showEditor ? '' : 'hidden md:table-cell '
                          }py-2.5 px-3 sm:px-4 text-xs font-normal text-slate-600`}
                        >
                          {draft.startTime} – {draft.endTime}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                  <datalist id="rolling-billet-ft-presets">
                    <option value="5" />
                    <option value="5.5" />
                    <option value="6" />
                  </datalist>
                </div>
              </div>

              {/* Right: Faults, Per-Billet Loss & KPIs */}
              <div className="xl:col-span-4 divide-y divide-slate-200">
                {/* Fault & Setup Log */}
                <div
                  className={`p-4 sm:p-5 print:block print-show ${
                    mobileTab === 'faults' ? 'block' : 'hidden xl:block'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-3">
                    <h3 className="text-sm font-bold text-slate-900">
                      {t(lang, 'Setup & Fault Log', 'সেটআপ ও ফল্ট লগ')}
                    </h3>
                    {showEditor && (
                      <button
                        type="button"
                        onClick={addFaultRow}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t(lang, 'Add Fault', 'ফল্ট যোগ')}</span>
                      </button>
                    )}
                  </div>

                  {draft.faultLogs.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {t(lang, 'No stoppages or faults logged for this shift.', 'এই শিফটে কোনো স্টপেজ বা ফল্ট লগ নেই।')}
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {draft.faultLogs.map((f, idx) => (
                        <div
                          key={idx}
                          className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs"
                        >
                          {showEditor ? (
                            <>
                              <div className="grid grid-cols-2 gap-2">
                                <input
                                  type="time"
                                  value={toTimePickerValue(f.startTime, '07:00')}
                                  onChange={(e) => {
                                    const mins = parseTimeToMinutes(e.target.value);
                                    if (mins !== null) {
                                      updateFaultRow(idx, { startTime: formatMinutes12h(mins) });
                                    }
                                  }}
                                  aria-label="Fault start time"
                                  className="px-2 py-1 font-mono bg-white border border-slate-300 rounded-md"
                                />
                                <input
                                  type="time"
                                  value={toTimePickerValue(f.endTime, '08:00')}
                                  onChange={(e) => {
                                    const mins = parseTimeToMinutes(e.target.value);
                                    if (mins !== null) {
                                      updateFaultRow(idx, { endTime: formatMinutes12h(mins) });
                                    }
                                  }}
                                  aria-label="Fault end time"
                                  className="px-2 py-1 font-mono bg-white border border-slate-300 rounded-md"
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <select
                                  value={f.category}
                                  onChange={(e) =>
                                    updateFaultRow(idx, {
                                      category: e.target.value as FaultCategory,
                                    })
                                  }
                                  className="flex-1 px-2 py-1 bg-white border border-slate-300 rounded-md"
                                >
                                  {FAULT_CATEGORIES.map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => removeFaultRow(idx)}
                                  className="text-red-600 hover:text-red-700 p-1 cursor-pointer"
                                  aria-label="Remove fault"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <input
                                type="text"
                                value={f.description}
                                onChange={(e) =>
                                  updateFaultRow(idx, { description: e.target.value })
                                }
                                placeholder={t(lang, 'Reason / Description', 'কারণ / বিবরণ')}
                                className="w-full px-2 py-1 bg-white border border-slate-300 rounded-md"
                              />
                            </>
                          ) : (
                            <div>
                              <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                                <span className="font-mono">
                                  {f.startTime} – {f.endTime}
                                </span>
                                <span className="text-amber-800">{f.category}</span>
                              </div>
                              {f.description && (
                                <p className="mt-1 text-slate-600">{f.description}</p>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Per-Billet Weight & Loss Calculation */}
                <div
                  className={`p-4 sm:p-5 print:block print-show ${
                    mobileTab === 'weights' ? 'block' : 'hidden xl:block'
                  }`}
                >
                  <h3 className="text-sm font-bold text-slate-900 mb-3">
                    {liveSummary.hasMixedBilletSizes
                      ? t(
                          lang,
                          'Per-Billet Weight & Loss (Mixed Avg)',
                          'প্রতি বিলেট ওজন ও লস হিসাব (মিশ্র সাইজ গড়)',
                        )
                      : t(
                          lang,
                          `Per-Billet Weight & Loss (${draft.billetFt ?? 5}-foot)`,
                          `প্রতি বিলেট ওজন ও লস হিসাব (${draft.billetFt ?? 5}-ফুট)`,
                        )}
                  </h3>
                  {liveSummary.hasMixedBilletSizes && (
                    <div className="mb-3 border border-amber-200 bg-amber-50/50 rounded-lg p-2.5 text-xs">
                      <div className="font-semibold text-amber-900 mb-1.5">
                        {t(lang, 'Billet Size Breakdown', 'বিলেট সাইজভিত্তিক হিসাব')}
                      </div>
                      <div className="space-y-1 font-mono tabular-nums">
                        {liveSummary.billetSizeBreakdown.map((item) => (
                          <div
                            key={`${item.billetFt}-${item.billetWeightKg}`}
                            className="flex items-center justify-between gap-2 text-slate-800"
                          >
                            <span>
                              {item.billetFt} ft × {item.billetWeightKg} kg
                            </span>
                            <span className="font-semibold">
                              {item.pcs} pc ({(item.inputKg / 1000).toFixed(3)} MT)
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <dl className="divide-y divide-slate-100 text-xs">
                    <div className="py-2 flex justify-between gap-3">
                      <div>
                        <dt className="text-slate-700 font-medium">
                          {liveSummary.hasMixedBilletSizes
                            ? t(lang, 'Weighted Avg Billet Weight', 'গড় প্রাথমিক বিলেট ওজন')
                            : t(lang, 'Initial Billet Weight', 'প্রাথমিক বিলেট ওজন')}
                        </dt>
                        <div className="text-[11px] text-slate-500">
                          {liveSummary.hasMixedBilletSizes
                            ? t(lang, 'Calculated from mixed slots', 'মিশ্র সাইজ স্লট থেকে হিসাবকৃত')
                            : t(lang, 'Standard input weight', 'স্ট্যান্ডার্ড বিলেট ওজন')}
                        </div>
                      </div>
                      <dd className="font-mono tabular-nums text-slate-900 font-semibold whitespace-nowrap">
                        {liveSummary.perBilletInitialKg.toFixed(2)} kg
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3">
                      <div>
                        <dt className="text-slate-700">
                          {t(lang, 'Burning Loss', 'বার্নিং লস')} ({liveSummary.effectiveBurningLossPct.toFixed(2)}%)
                        </dt>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {liveSummary.perBilletInitialKg.toFixed(0)} × {liveSummary.effectiveBurningLossPct.toFixed(2)}%
                        </div>
                      </div>
                      <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {liveSummary.perBilletBurningLossKg.toFixed(2)} kg
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3">
                      <div>
                        <dt className="text-slate-700">{t(lang, 'Head & Tail Loss', 'হেড ও টেইল লস')}</dt>
                        <div className="text-[11px] text-slate-500">
                          {t(lang, 'Fixed deduction per billet', 'প্রতি বিলেটে নির্ধারিত বাদ')}
                        </div>
                      </div>
                      <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {liveSummary.perBilletHeadTailKg.toFixed(2)} kg
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3">
                      <div>
                        <dt className="text-slate-700">
                          {t(lang, 'Cold Shear Cutting Loss', 'কোল্ড শিয়ার লস')} ({draft.coldShearLossPct.toFixed(1)}%)
                        </dt>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {liveSummary.perBilletInitialKg.toFixed(0)} × {draft.coldShearLossPct.toFixed(1)}%
                        </div>
                      </div>
                      <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {liveSummary.perBilletColdShearKg.toFixed(2)} kg
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3 font-semibold">
                      <dt className="text-slate-800">{t(lang, 'Total Loss per Billet', 'মোট লস / বিলেট')}</dt>
                      <dd className="font-mono tabular-nums text-red-700 whitespace-nowrap">
                        {liveSummary.perBilletTotalLossKg.toFixed(2)} kg
                      </dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-3 font-bold text-sm">
                      <dt className="text-slate-900">{t(lang, 'Net Finished / Billet', 'নিট ওজন / বিলেট')}</dt>
                      <dd className="font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                        {liveSummary.perBilletNetFinishedKg.toFixed(2)} kg
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* Shift KPIs */}
                <div
                  className={`p-4 sm:p-5 print:block print-show ${
                    mobileTab === 'summary' ? 'block' : 'hidden xl:block'
                  }`}
                >
                  <h3 className="text-sm font-bold text-slate-900 mb-3">
                    {t(lang, 'Shift Performance Indicators', 'শিফট পারফরম্যান্স সূচক (KPI)')}
                  </h3>
                  <dl className="divide-y divide-slate-100 text-xs">
                    <div className="py-2 flex justify-between gap-3">
                      <div>
                        <dt className="text-slate-700">{t(lang, 'Total Billets', 'মোট উৎপাদন')}</dt>
                        <div className="text-[11px] text-slate-500">
                          {liveSummary.activeIntervals} {t(lang, 'active slots', 'সক্রিয় স্লট')}
                        </div>
                      </div>
                      <dd className="font-mono tabular-nums text-slate-900 font-semibold whitespace-nowrap">
                        {liveSummary.totalPcs.toLocaleString()} pc
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3">
                      <div>
                        <dt className="text-slate-700">{t(lang, 'Peak Hour', 'সর্বোচ্চ ঘণ্টা')}</dt>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {liveSummary.highestSlotLabel}
                        </div>
                      </div>
                      <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {liveSummary.highestHourlyPcs} pc
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3">
                      <div>
                        <dt className="text-slate-700">{t(lang, 'Lowest Active Hour', 'সর্বনিম্ন সক্রিয় ঘণ্টা')}</dt>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {liveSummary.lowestSlotLabel}
                        </div>
                      </div>
                      <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {liveSummary.lowestHourlyPcs} pc
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3">
                      <div>
                        <dt className="text-slate-700">{t(lang, 'Average Pace', 'গড় ঘণ্টাভিত্তিক')}</dt>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {t(lang, 'Per active slot:', 'প্রতি সক্রিয় স্লট:')} {liveSummary.avgPerActiveSlot.toFixed(1)} pc
                        </div>
                      </div>
                      <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {liveSummary.avgHourlyPcs.toFixed(1)} pc/hr
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3">
                      <dt className="text-slate-700">{t(lang, 'Hot Charging Pcs', 'হট চার্জিং পিস')}</dt>
                      <dd className="font-mono tabular-nums text-sky-700 font-semibold whitespace-nowrap">
                        {liveSummary.hotChargingPcs} pc
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3">
                      <dt className="text-slate-700">{t(lang, 'Reheat (বাত্তি) Pcs', 'রীহিট (বাত্তি) পিস')}</dt>
                      <dd className="font-mono tabular-nums text-amber-700 font-semibold whitespace-nowrap">
                        {liveSummary.reheatPcs} pc
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3">
                      <div>
                        <dt className="text-slate-700">{t(lang, 'Hot Burn Loss', 'হট বার্নিং লস')}</dt>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {liveSummary.hotChargingPcs} × {liveSummary.perBilletInitialKg.toFixed(0)} × {draft.hotBurningLossPct.toFixed(1)}%
                        </div>
                      </div>
                      <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {liveSummary.hotBurningLossKg.toFixed(2)} kg
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3">
                      <div>
                        <dt className="text-slate-700">{t(lang, 'Reheat Burn Loss', 'রীহিট বার্নিং লস')}</dt>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {liveSummary.reheatPcs} × {liveSummary.perBilletInitialKg.toFixed(0)} × {draft.reheatBurningLossPct.toFixed(1)}%
                        </div>
                      </div>
                      <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {liveSummary.reheatBurningLossKg.toFixed(2)} kg
                      </dd>
                    </div>
                    <div className="py-2 flex justify-between gap-3 font-semibold">
                      <dt className="text-slate-800">{t(lang, 'Total Burning Loss', 'মোট বার্নিং লস')}</dt>
                      <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {liveSummary.totalBurningLossKg.toFixed(1)} kg ({liveSummary.totalBurningLossMt.toFixed(3)} MT)
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            </div>

            {/* Full Production Weight Summary Table */}
            <div
              className={`overflow-hidden print:block print-show print-avoid-break ${
                mobileTab === 'weights' ? 'block' : 'hidden xl:block'
              }`}
            >
              <div className="px-4 sm:px-6 py-3 border-b border-slate-200 bg-slate-50/40">
                <h3 className="text-sm font-bold text-slate-900">
                  {t(lang, 'Total Production Weight Reconciliation', 'মোট উৎপাদন ওজন মিল হিসাব')}
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <th className="py-2.5 px-4 sm:px-6 font-semibold">{t(lang, 'Metric', 'বিবরণ')}</th>
                      <th className="py-2.5 px-3 sm:px-4 font-semibold text-right">{t(lang, 'kg / Pcs', 'কেজি / পিস')}</th>
                      <th className="py-2.5 px-3 sm:px-4 font-semibold text-right">{t(lang, 'Metric Tons (MT)', 'মেট্রিক টন (MT)')}</th>
                      <th className="hidden sm:table-cell py-2.5 px-6 font-semibold">{t(lang, 'Formula Breakdown', 'হিসাবের সূত্র')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="py-2.5 px-4 sm:px-6 font-medium text-slate-900">
                        {t(lang, 'Total Billets Produced', 'মোট উৎপাদিত বিলেট')}
                      </td>
                      <td className="py-2.5 px-3 sm:px-4 text-right font-mono tabular-nums text-slate-900">
                        {liveSummary.totalPcs.toLocaleString()} pc
                      </td>
                      <td className="py-2.5 px-3 sm:px-4 text-right font-mono text-slate-400">—</td>
                      <td className="hidden sm:table-cell py-2.5 px-6 text-slate-500">
                        {t(lang, 'Sum of hourly billet counter intervals', 'ঘণ্টাভিত্তিক কাউন্টারের যোগফল')}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 sm:px-6 font-medium text-slate-900">
                        {t(lang, 'Total Input Billet Weight', 'মোট ইনপুট বিলেট ওজন')}
                      </td>
                      <td className="py-2.5 px-3 sm:px-4 text-right font-mono tabular-nums text-slate-900">
                        {liveSummary.totalInputKg.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{' '}
                        kg
                      </td>
                      <td className="py-2.5 px-3 sm:px-4 text-right font-mono tabular-nums text-slate-900">
                        {liveSummary.totalInputMt.toFixed(4)}
                      </td>
                      <td className="hidden sm:table-cell py-2.5 px-6 font-mono text-slate-500">
                        {liveSummary.totalPcs} pc × {liveSummary.perBilletInitialKg.toFixed(2)} kg/pc
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 sm:px-6 font-medium text-slate-900">
                        {t(lang, 'Total Production Loss (Burn + H&T + Shear)', 'মোট প্রোডাকশন লস')}
                      </td>
                      <td className="py-2.5 px-3 sm:px-4 text-right font-mono tabular-nums text-red-700">
                        {liveSummary.totalLossKg.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{' '}
                        kg
                      </td>
                      <td className="py-2.5 px-3 sm:px-4 text-right font-mono tabular-nums text-red-700">
                        {liveSummary.totalLossMt.toFixed(4)}
                      </td>
                      <td className="hidden sm:table-cell py-2.5 px-6 font-mono text-slate-500">
                        {liveSummary.totalPcs} pc × {liveSummary.perBilletTotalLossKg.toFixed(2)} kg/pc
                      </td>
                    </tr>
                    <tr className="bg-slate-100/80 font-bold border-t border-slate-300">
                      <td className="py-3 px-4 sm:px-6 text-slate-900">
                        {t(lang, 'Net Finished Rod Output', 'মোট প্রকৃত ফিনিশড ওজন')}
                      </td>
                      <td className="py-3 px-3 sm:px-4 text-right font-mono tabular-nums text-emerald-700">
                        {liveSummary.totalNetOutputKg.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{' '}
                        kg
                      </td>
                      <td className="py-3 px-3 sm:px-4 text-right font-mono tabular-nums text-emerald-700">
                        {liveSummary.totalNetOutputMt.toFixed(4)}
                      </td>
                      <td className="hidden sm:table-cell py-3 px-6 font-mono font-normal text-slate-600">
                        {liveSummary.totalPcs} pc × {liveSummary.perBilletNetFinishedKg.toFixed(2)} kg/pc
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {showEditor && (
              <div className="px-4 sm:px-6 py-3.5 bg-slate-50 flex items-center justify-end gap-2 no-print">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    if (selectedId === 'new') {
                      setSelectedId(shifts[0]?.id ?? 'all');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{t(lang, 'Cancel', 'বাতিল')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-60 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {saving ? t(lang, 'Saving...', 'সেভ হচ্ছে...') : t(lang, 'Save Shift', 'শিফট সেভ করুন')}
                  </span>
                </button>
              </div>
            )}
          </section>

          <ReportCommentsSection
            lang={lang}
            storageKey={`rolling_shift_${activeShiftRecord?.id ?? 'draft'}`}
            preparedBy={preparedBy}
            defaultNote={draft.notes || ''}
            reportTitle={t(
              lang,
              `Rolling Mill Shift Report (${draft.shiftDate} · ${draft.productSize})`,
              `রোলিং মিল শিফট রিপোর্ট (${draft.shiftDate} · ${draft.productSize})`,
            )}
          />
        </div>
      )}
    </div>
  );
}
