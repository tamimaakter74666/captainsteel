import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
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

interface RollingMillsViewProps {
  lang: PortalLang;
  shifts: RollingShiftRecord[];
  canEdit: boolean;
  initialSelectedShiftId: number | null;
  onConsumedInitialShift?: () => void;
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
  const [showParams, setShowParams] = useState(false);
  const [mobileTab, setMobileTab] = useState<'hourly' | 'summary' | 'weights' | 'faults'>('hourly');

  const [draft, setDraft] = useState(() => createEmptyShiftDraft());

  const uniqueDates = useMemo(
    () => Array.from(new Set(shifts.map((s) => s.shiftDate))).sort().reverse(),
    [shifts],
  );

  const visibleShifts = useMemo(
    () => (dateFilter === 'all' ? shifts : shifts.filter((s) => s.shiftDate === dateFilter)),
    [shifts, dateFilter],
  );

  const allAgg = useMemo(() => aggregateRollingShifts(visibleShifts), [visibleShifts]);
  const visibleShiftRows = useMemo(
    () => visibleShifts.map((shift) => ({ shift, summary: calculateRollingShift(shift) })),
    [visibleShifts],
  );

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

  // Sync draft when switching active shift in read mode
  useEffect(() => {
    if (selectedId === 'new') return;
    if (activeShiftRecord && !isEditing) {
      setDraft(toShiftDraft(activeShiftRecord));
    }
  }, [activeShiftRecord, selectedId, isEditing]);

  const liveSummary = useMemo(() => calculateRollingShift(draft), [draft]);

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
      setConfirmDelete(false);
      setIsEditing(false);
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
    patch: Partial<Pick<RollingHourlyLogItem, 'counterReading' | 'heatingType' | 'notes' | 'timeSlot'>>,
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

  return (
    <div className="bg-white sm:border sm:border-slate-200 sm:rounded-xl overflow-hidden divide-y divide-slate-200">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        onChange={(e) => void handleImportCsv(e)}
        className="hidden"
      />
      {/* Compact page header */}
      <div className="px-3 sm:px-5 py-2.5 sm:py-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
            {t(lang, 'Rolling Mill (8mm)', 'রোলিং মিল (৮ মিমি)')}
          </h1>
          <p className="text-[11px] text-slate-500 tabular-nums truncate">
            {visibleShifts.length} {t(lang, 'shifts', 'শিফট')} ·{' '}
            {activeShiftRecord
              ? `${activeShiftRecord.productSize} · ${activeShiftRecord.shiftDate}`
              : `${allAgg.totalBillets.toLocaleString()} pc · ${allAgg.totalNetOutputMt.toFixed(4)} MT (${
                  dateFilter === 'all' ? t(lang, 'Total', 'মোট') : dateFilter
                })`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 no-print">
          {!showEditor && selectedId === 'all' && visibleShifts.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => exportRollingSummaryCsv(visibleShifts)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
                title="Summary CSV"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">CSV</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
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
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
                title="CSV"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">CSV</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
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
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white cursor-pointer whitespace-nowrap"
                >
                  <span>{t(lang, 'Edit', 'এডিট')}</span>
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
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                title={t(lang, 'Import CSV', 'ইম্পোর্ট')}
              >
                <Upload className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {importing ? t(lang, 'Importing...', 'ইম্পোর্ট...') : t(lang, 'Import', 'ইম্পোর্ট')}
                </span>
              </button>
              <button
                type="button"
                onClick={startNewShift}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t(lang, 'New', 'নতুন')}</span>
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
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t(lang, 'Cancel', 'বাতিল')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-md text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {saving ? t(lang, 'Saving...', 'সেভ...') : t(lang, 'Save', 'সেভ')}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {!canEdit && (
        <div className="px-3 sm:px-5 py-2 text-[11px] text-slate-600 bg-slate-50">
          {t(
            lang,
            'Read-only view. Only Rolling Mills Operators and Admins can edit.',
            'শুধু দেখার মোড।',
          )}
        </div>
      )}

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

      {/* Compact single-row Shift Selector */}
      {shifts.length > 0 && (
        <div className="px-3 sm:px-5 py-2 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center gap-2 no-print">
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <div className="inline-flex items-center gap-1 bg-white border border-slate-300 rounded-md px-1.5 py-0.5">
              <input
                type="date"
                value={dateFilter === 'all' ? '' : dateFilter}
                onChange={(e) => {
                  const nextDate = e.target.value || 'all';
                  setDateFilter(nextDate);
                  setIsEditing(false);
                  setConfirmDelete(false);
                  if (nextDate === 'all') {
                    setSelectedId('all');
                  } else {
                    const matches = shifts.filter((s) => s.shiftDate === nextDate);
                    setSelectedId(matches.length === 1 ? matches[0].id : 'all');
                  }
                }}
                aria-label={t(lang, 'Search by date', 'তারিখ দিয়ে খুঁজুন')}
                title={t(lang, 'Search by date', 'তারিখ দিয়ে খুঁজুন')}
                className="text-xs font-mono font-semibold text-slate-900 bg-transparent focus:outline-none py-0.5 cursor-pointer"
              />
              {dateFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFilter('all');
                    setIsEditing(false);
                    setConfirmDelete(false);
                    setSelectedId('all');
                  }}
                  className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  title={t(lang, 'Clear date filter', 'তারিখ ফিল্টার মুছুন')}
                  aria-label="Clear date filter"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <select
              id="rolling-date-filter"
              value={uniqueDates.includes(dateFilter) ? dateFilter : 'all'}
              onChange={(e) => {
                const nextDate = e.target.value;
                setDateFilter(nextDate);
                setIsEditing(false);
                setConfirmDelete(false);
                if (nextDate === 'all') {
                  setSelectedId('all');
                } else {
                  const matches = shifts.filter((s) => s.shiftDate === nextDate);
                  if (matches.length === 1) {
                    setSelectedId(matches[0].id);
                  } else {
                    setSelectedId('all');
                  }
                }
              }}
              aria-label="Filter shifts by date"
              className="px-2 py-1 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none"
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
            <button
              type="button"
              disabled={selectedId === 'all'}
              onClick={() => stepShift('prev')}
              className="p-1 rounded-md bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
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
              className="p-1 rounded-md bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
              title={t(lang, 'Next shift', 'পরের শিফট')}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <span className="sm:hidden ml-auto text-[11px] text-slate-500 tabular-nums">
              {selectedId === 'all'
                ? t(lang, `Total (${visibleShifts.length})`, `মোট (${visibleShifts.length})`)
                : `${activeVisibleIndex >= 0 ? activeVisibleIndex + 1 : 0}/${visibleShifts.length}`}
            </span>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => {
                setIsEditing(false);
                setConfirmDelete(false);
                setSelectedId('all');
              }}
              className={`px-2.5 py-1 text-left rounded-md border transition-colors shrink-0 cursor-pointer text-[11px] whitespace-nowrap tabular-nums ${
                selectedId === 'all' && !showEditor
                  ? 'bg-slate-900 border-slate-900 text-white font-semibold'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {dateFilter === 'all'
                ? t(lang, `Total (${visibleShifts.length})`, `মোট (${visibleShifts.length})`)
                : t(lang, `Date Total (${visibleShifts.length})`, `দিনের মোট (${visibleShifts.length})`)}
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
                  className={`px-2.5 py-1 text-left rounded-md border transition-colors shrink-0 cursor-pointer text-[11px] whitespace-nowrap tabular-nums ${
                    active
                      ? 'bg-slate-900 border-slate-900 text-white font-semibold'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {s.shiftDate.slice(5)} · {s.productSize} · {sum.totalPcs}pc
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Empty State */}
      {!showEditor && shifts.length === 0 && (
        <div className="p-8 text-center">
          <h2 className="text-sm font-semibold text-slate-900">
            {t(lang, 'No Rolling Mills shifts recorded yet', 'এখনো কোনো রোলিং মিল শিফট এন্ট্রি নেই')}
          </h2>
          {canEdit && (
            <button
              type="button"
              onClick={startNewShift}
              className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t(lang, 'Log First Shift', 'প্রথম শিফট যোগ করুন')}</span>
            </button>
          )}
        </div>
      )}

      {/* Default Combined Total Summary across all shifts when selectedId === 'all' */}
      {!showEditor && shifts.length > 0 && selectedId === 'all' && (
        <div className="divide-y divide-slate-200">
          {/* Unified Flush 4-Metric Total Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200 bg-slate-50/40 tabular-nums">
            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
              <div className="text-[11px] font-medium text-sky-800 truncate">
                {t(lang, 'Total Production', 'মোট উৎপাদন')}
              </div>
              <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
                {allAgg.totalBillets.toLocaleString()}{' '}
                <span className="text-[10px] sm:text-xs font-medium text-slate-500">pc</span>
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">
                {allAgg.count} {t(lang, 'shifts', 'শিফট')} · {t(lang, 'Hot', 'হট')} {allAgg.totalHotPcs} ·{' '}
                {t(lang, 'Reheat', 'বাত্তি')} {allAgg.totalReheatPcs}
              </div>
            </div>

            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
              <div className="text-[11px] font-medium text-slate-600 truncate">
                {t(lang, 'Effective Burn Loss', 'গড় বার্নিং লস')}
              </div>
              <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
                {allAgg.effectiveBurningLossPct.toFixed(2)}%
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 font-mono truncate">
                {allAgg.totalBurningLossKg.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{' '}
                kg ({allAgg.totalBurningLossMt.toFixed(3)} MT)
              </div>
            </div>

            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
              <div className="text-[11px] font-medium text-slate-600 truncate">
                {t(lang, 'Total Input Weight', 'মোট ইনপুট ওজন')}
              </div>
              <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
                {allAgg.totalInputMt.toFixed(4)}{' '}
                <span className="text-[10px] sm:text-xs font-medium text-slate-500">MT</span>
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 font-mono truncate">
                {allAgg.totalInputKg.toLocaleString(undefined, { maximumFractionDigits: 2 })} kg
              </div>
            </div>

            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
              <div className="text-[11px] font-medium text-emerald-800 truncate">
                {t(lang, 'Total Finished Output', 'মোট নিট আউটপুট')}
              </div>
              <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-emerald-700">
                {allAgg.totalNetOutputMt.toFixed(4)}{' '}
                <span className="text-[10px] sm:text-xs font-medium text-slate-500">MT</span>
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 font-mono truncate">
                {t(lang, 'Total Loss', 'মোট লস')}: {allAgg.totalLossMt.toFixed(4)} MT
              </div>
            </div>
          </div>

          {/* Compact Total Weight & Loss Breakdown strip (matches sheet totals) */}
          <div className="px-3 sm:px-5 py-2 bg-slate-50/60 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-600 tabular-nums">
            <span>
              <strong className="text-blue-700">{t(lang, 'Hot', 'হট')}:</strong>{' '}
              {allAgg.totalHotPcs.toLocaleString()} pc ({allAgg.totalHotBurningLossKg.toFixed(2)} kg)
            </span>
            <span>
              <strong className="text-amber-700">{t(lang, 'Reheat', 'বাত্তি')}:</strong>{' '}
              {allAgg.totalReheatPcs.toLocaleString()} pc ({allAgg.totalReheatBurningLossKg.toFixed(2)} kg)
            </span>
            <span>
              <strong>{t(lang, 'H&T + Shear', 'হেড ও শিয়ার')}:</strong>{' '}
              {(allAgg.totalHeadTailLossKg + allAgg.totalColdShearLossKg).toFixed(2)} kg
            </span>
            <span className="font-mono font-semibold text-red-700">
              {t(lang, 'Total Loss', 'মোট লস')}: {allAgg.totalLossKg.toFixed(2)} kg ({allAgg.totalLossMt.toFixed(4)} MT)
            </span>
          </div>

          {/* All Rolling Shifts Summary Table */}
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="bg-slate-900 text-slate-100 whitespace-nowrap">
                  <th className="py-2.5 px-3 sm:px-4 font-semibold">{t(lang, 'Date / Size', 'তারিখ / সাইজ')}</th>
                  <th className="hidden lg:table-cell py-2.5 px-3 font-medium">{t(lang, 'Shift Window', 'শিফট সময়')}</th>
                  <th className="py-2.5 px-2.5 sm:px-3 font-medium text-right">{t(lang, 'Pcs', 'পিস')}</th>
                  <th className="hidden sm:table-cell py-2.5 px-3 font-medium text-right">{t(lang, 'Burn %', 'লস %')}</th>
                  <th className="hidden md:table-cell py-2.5 px-3 font-medium text-right">{t(lang, 'Input MT', 'ইনপুট MT')}</th>
                  <th className="hidden sm:table-cell py-2.5 px-3 font-medium text-right">{t(lang, 'Loss MT', 'লস MT')}</th>
                  <th className="py-2.5 px-3 sm:px-4 font-medium text-right">{t(lang, 'Net MT', 'নিট MT')}</th>
                  {canEdit && (
                    <th className="py-2.5 px-3 font-medium text-right no-print">{t(lang, 'Act', 'এডিট')}</th>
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
                    <td className="py-2.5 px-3 sm:px-4">
                      <span className="font-mono font-semibold text-slate-900">
                        <span className="hidden sm:inline">{s.shiftDate}</span>
                        <span className="sm:hidden">{s.shiftDate.slice(5)}</span>
                      </span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="text-slate-700 font-medium">{s.productSize}</span>
                    </td>
                    <td className="hidden lg:table-cell py-2.5 px-3 font-mono text-slate-600">
                      {s.startTime} – {s.endTime} ({sum.totalDurationHrs.toFixed(2)}h)
                    </td>
                    <td className="py-2.5 px-2.5 sm:px-3 text-right font-mono font-semibold text-slate-900">
                      {sum.totalPcs.toLocaleString()}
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
                    <td className="py-2.5 px-3 sm:px-4 text-right font-mono font-semibold text-emerald-700">
                      {sum.totalNetOutputMt.toFixed(4)}
                    </td>
                    {canEdit && (
                      <td className="py-2.5 px-3 text-right no-print">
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
                <tr className="bg-slate-900 text-white font-semibold whitespace-nowrap">
                  <td className="py-2.5 px-3 sm:px-4">
                    {allAgg.count} {t(lang, 'Total', 'মোট')}
                  </td>
                  <td className="hidden lg:table-cell py-2.5 px-3 font-mono text-slate-300">
                    {allAgg.totalDurationHrs.toFixed(2)} hrs
                  </td>
                  <td className="py-2.5 px-2.5 sm:px-3 text-right font-mono">
                    {allAgg.totalBillets.toLocaleString()}
                  </td>
                  <td className="hidden sm:table-cell py-2.5 px-3 text-right font-mono">
                    {allAgg.effectiveBurningLossPct.toFixed(2)}%
                  </td>
                  <td className="hidden md:table-cell py-2.5 px-3 text-right font-mono">
                    {allAgg.totalInputMt.toFixed(4)}
                  </td>
                  <td className="hidden sm:table-cell py-2.5 px-3 text-right font-mono text-red-300">
                    {allAgg.totalLossMt.toFixed(4)}
                  </td>
                  <td className="py-2.5 px-3 sm:px-4 text-right font-mono text-emerald-300">
                    {allAgg.totalNetOutputMt.toFixed(4)}
                  </td>
                  {canEdit && <td className="py-2.5 px-3 no-print" />}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Main Sheet Content (flat divide-y sections, zero nested card clutter) */}
      {(showEditor || activeShiftRecord) && (
        <div className="divide-y divide-slate-200">
          {/* Shift Input Panel (slim line in view mode, expanded when editing) */}
          <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
            <div className={`flex flex-wrap items-center justify-between gap-2 ${showEditor || showParams ? 'mb-3 pb-2.5 border-b border-slate-100' : ''}`}>
              <div className="min-w-0">
                <p className="text-xs text-slate-700 tabular-nums truncate">
                  <span className="font-semibold text-slate-900">{draft.shiftDate}</span> ·{' '}
                  {draft.productSize} · {draft.startTime}–{draft.endTime} (
                  {formatDurationHrsMin(liveSummary.totalDurationHrs * 60, lang)}) ·{' '}
                  {draft.initialBilletWeightKg}kg
                </p>
                <p className="text-[10px] sm:text-[11px] text-slate-500 tabular-nums truncate">
                  {t(lang, 'Auto Eff. Loss', 'অটো বার্নিং লস')}{' '}
                  {liveSummary.effectiveBurningLossPct.toFixed(2)}% · Hot {draft.hotBurningLossPct}% /
                  Reheat {draft.reheatBurningLossPct}% / H&amp;T {draft.headTailLossKg}kg / Shear{' '}
                  {draft.coldShearLossPct}%
                </p>
              </div>
              <div className="flex items-center gap-3 no-print">
                {!showEditor && (
                  <button
                    type="button"
                    onClick={() => setShowParams((prev) => !prev)}
                    className="text-xs font-medium text-sky-700 hover:text-sky-900 underline cursor-pointer"
                  >
                    {showParams
                      ? t(lang, 'Hide details', 'সংক্ষিপ্ত করুন')
                      : t(lang, 'Show details', 'বিস্তারিত দেখুন')}
                  </button>
                )}
                {activeShiftRecord && canEdit && !showEditor && (
                  <div>
                    {!confirmDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700 cursor-pointer"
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
                          className="px-2.5 py-1 bg-red-600 text-white rounded hover:bg-red-700 cursor-pointer"
                        >
                          {t(lang, 'Confirm', 'হ্যাঁ')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded hover:bg-slate-200 cursor-pointer"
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
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t(lang, 'Shift Date', 'তারিখ')}
                </label>
                {showEditor ? (
                  <input
                    type="date"
                    value={draft.shiftDate}
                    onChange={(e) => setDraft({ ...draft, shiftDate: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-sm font-mono bg-sky-50/50 border border-sky-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                  />
                ) : (
                  <div className="text-sm font-mono font-medium text-slate-900">{draft.shiftDate}</div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t(lang, 'Product Size', 'রড সাইজ')}
                </label>
                {showEditor ? (
                  <select
                    value={draft.productSize}
                    onChange={(e) => setDraft({ ...draft, productSize: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-sm bg-sky-50/50 border border-sky-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/20"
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
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t(lang, 'Charge Type', 'চার্জের ধরন')}
                </label>
                {showEditor ? (
                  <select
                    value={draft.chargeType}
                    onChange={(e) => handleChargeTypeChange(e.target.value as ChargeType)}
                    className="w-full px-2.5 py-1.5 text-sm bg-sky-50/50 border border-sky-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                  >
                    <option value="Both">Both</option>
                    <option value="Hot Charging">Hot Charging</option>
                    <option value="Reheat (বাত্তি)">Reheat (বাত্তি)</option>
                  </select>
                ) : (
                  <div className="text-sm font-medium text-slate-900">{draft.chargeType}</div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t(lang, 'Start Time', 'শুরুর সময়')}
                </label>
                {showEditor ? (
                  <input
                    type="time"
                    value={toTimePickerValue(draft.startTime, '07:00')}
                    onChange={(e) => handleTimePickerChange('startTime', e.target.value)}
                    className="w-full px-2.5 py-1.5 text-sm font-mono bg-sky-50/50 border border-sky-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                  />
                ) : (
                  <div className="text-sm font-mono text-slate-900">{draft.startTime}</div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {t(lang, 'Closing Time', 'শেষের সময়')}
                </label>
                {showEditor ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="time"
                      value={toTimePickerValue(draft.endTime, '23:00')}
                      onChange={(e) => handleTimePickerChange('endTime', e.target.value)}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-sm font-mono bg-sky-50/50 border border-sky-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/20"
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
                      className="px-1.5 py-1.5 text-xs font-mono bg-white border border-sky-200 rounded-md"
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
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-md"
                  />
                ) : (
                  <div className="text-sm font-mono tabular-nums font-medium text-slate-900">
                    {draft.initialBilletWeightKg.toFixed(2)} kg
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-md"
                  />
                ) : (
                  <div className="text-sm font-mono tabular-nums text-slate-900">
                    {draft.hotBurningLossPct.toFixed(2)}%
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-md"
                  />
                ) : (
                  <div className="text-sm font-mono tabular-nums text-slate-900">
                    {draft.reheatBurningLossPct.toFixed(2)}%
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-md"
                  />
                ) : (
                  <div className="text-sm font-mono tabular-nums text-slate-900">
                    {draft.headTailLossKg.toFixed(2)} kg
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-sky-50/50 border border-sky-200 rounded-md"
                  />
                ) : (
                  <div className="text-sm font-mono tabular-nums text-slate-900">
                    {draft.coldShearLossPct.toFixed(2)}%
                  </div>
                )}
              </div>

              <div className="col-span-2 sm:col-span-3 lg:col-span-5 pt-1 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="text-[11px] font-mono text-slate-600 shrink-0 tabular-nums">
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
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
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

          {/* Unified Flush 4-Metric Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200 bg-slate-50/40 tabular-nums">
            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
              <div className="text-[11px] font-medium text-sky-800 truncate">
                {t(lang, 'Total Production', 'মোট উৎপাদন')}
              </div>
              <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
                {liveSummary.totalPcs.toLocaleString()}{' '}
                <span className="text-[10px] sm:text-xs font-medium text-slate-500">pc</span>
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">
                {t(lang, 'Hot', 'হট')} {liveSummary.hotChargingPcs} ·{' '}
                {t(lang, 'Reheat', 'বাত্তি')} {liveSummary.reheatPcs}
              </div>
            </div>

            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
              <div className="text-[11px] font-medium text-slate-600 truncate">
                {t(lang, 'Effective Burn Loss', 'গড় বার্নিং লস')}
              </div>
              <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
                {liveSummary.effectiveBurningLossPct.toFixed(2)}%
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 font-mono truncate">
                {liveSummary.totalBurningLossKg.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{' '}
                kg ({liveSummary.totalBurningLossMt.toFixed(3)} MT)
              </div>
            </div>

            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
              <div className="text-[11px] font-medium text-slate-600 truncate">
                {t(lang, 'Input Weight', 'ইনপুট ওজন')}
              </div>
              <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
                {liveSummary.totalInputMt.toFixed(4)}{' '}
                <span className="text-[10px] sm:text-xs font-medium text-slate-500">MT</span>
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 font-mono truncate">
                {liveSummary.totalInputKg.toLocaleString(undefined, { maximumFractionDigits: 2 })} kg
              </div>
            </div>

            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
              <div className="text-[11px] font-medium text-emerald-800 truncate">
                {t(lang, 'Finished Output', 'নিট আউটপুট')}
              </div>
              <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-emerald-700">
                {liveSummary.totalNetOutputMt.toFixed(4)}{' '}
                <span className="text-[10px] sm:text-xs font-medium text-slate-500">MT</span>
              </div>
              <div className="text-[10px] sm:text-[11px] text-slate-500 font-mono truncate">
                {liveSummary.perBilletNetFinishedKg.toFixed(2)} kg / billet
              </div>
            </div>
          </div>

          {/* Mobile-only section switcher (eliminates endless vertical scrolling) */}
          <div className="xl:hidden grid grid-cols-4 bg-slate-100 divide-x divide-slate-200 no-print">
            {(
              [
                ['hourly', t(lang, 'Hourly', 'ঘণ্টা')],
                ['summary', t(lang, 'Summary', 'সারাংশ')],
                ['weights', t(lang, 'Weight', 'ওজন')],
                ['faults', `${t(lang, 'Faults', 'ফল্ট')} (${draft.faultLogs.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMobileTab(key)}
                className={`py-2 text-xs font-semibold transition-colors cursor-pointer truncate px-1 ${
                  mobileTab === key
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Hourly Breakdown Table + Fault Log & Calculation Summary */}
          <div className="grid grid-cols-1 xl:grid-cols-12 xl:divide-x divide-slate-200 items-start">
            {/* Hourly Production Breakdown */}
            <div
              className={`xl:col-span-8 overflow-hidden ${
                mobileTab === 'hourly' ? 'block' : 'hidden xl:block'
              }`}
            >
              <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-slate-100 flex items-center justify-between gap-3">
                <h2 className="text-xs sm:text-sm font-bold text-slate-900">
                  {t(lang, 'Hourly Production Breakdown', 'ঘণ্টাভিত্তিক উৎপাদন বিবরণ')}
                </h2>
                {showEditor && (
                  <button
                    type="button"
                    onClick={addHourlySlot}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t(lang, 'Add Slot', 'স্লট যোগ')}</span>
                  </button>
                )}
              </div>

              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-900 text-slate-100">
                      <th className="py-2 px-2.5 sm:px-4 font-medium">{t(lang, 'Time Slot', 'সময়')}</th>
                      <th className={`${showEditor ? '' : 'hidden sm:table-cell '}py-2 px-2 sm:px-3 font-medium text-right`}>
                        {t(lang, 'Counter', 'কাউন্টার')}
                      </th>
                      <th className="py-2 px-2 sm:px-3 font-medium text-right">
                        {t(lang, 'Hr (pc)', 'ঘণ্টায়')}
                      </th>
                      <th className="py-2 px-2 sm:px-3 font-medium text-right">
                        {t(lang, 'Total', 'মোট')}
                      </th>
                      <th className="py-2 px-2 sm:px-3 font-medium">
                        {t(lang, 'Type', 'ধরন')}
                      </th>
                      <th className={`${showEditor ? '' : 'hidden md:table-cell '}py-2 px-3 sm:px-4 font-medium`}>
                        {t(lang, 'Notes', 'নোট')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {liveSummary.normalizedHourly.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/70">
                        <td className="py-1.5 sm:py-2 px-2.5 sm:px-4 whitespace-nowrap font-mono text-[11px] sm:text-xs text-slate-800">
                          {showEditor ? (
                            <input
                              type="text"
                              value={draft.hourlyLogs[idx]?.timeSlot ?? row.timeSlot}
                              onChange={(e) =>
                                updateHourlyRow(idx, { timeSlot: e.target.value })
                              }
                              className="w-36 sm:w-44 px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                            />
                          ) : (
                            row.timeSlot
                          )}
                        </td>
                        <td className={`${showEditor ? '' : 'hidden sm:table-cell '}py-1.5 sm:py-2 px-2 sm:px-3 text-right font-mono tabular-nums`}>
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
                              className="w-20 px-2 py-1 text-right text-xs font-mono tabular-nums bg-blue-50/60 border border-blue-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                            />
                          ) : row.counterReading === null ? (
                            <span className="text-slate-300">—</span>
                          ) : (
                            <span className="font-semibold text-slate-900">
                              {row.counterReading}
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 sm:py-2 px-2 sm:px-3 text-right font-mono tabular-nums text-slate-800">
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
                              className="w-16 px-2 py-1 text-right text-xs font-mono tabular-nums bg-emerald-50/70 border border-emerald-200 rounded focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                            />
                          ) : row.counterReading === null ? (
                            <span className="text-slate-300">—</span>
                          ) : (
                            row.hourlyPcs
                          )}
                        </td>
                        <td className="py-1.5 sm:py-2 px-2 sm:px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                          {row.counterReading === null ? (
                            <span className="text-slate-300">—</span>
                          ) : (
                            row.cumulativePcs
                          )}
                        </td>
                        <td className="py-1.5 sm:py-2 px-2 sm:px-3 whitespace-nowrap">
                          {showEditor ? (
                            <select
                              value={draft.hourlyLogs[idx]?.heatingType ?? row.heatingType}
                              onChange={(e) =>
                                updateHourlyRow(idx, {
                                  heatingType: e.target.value as HeatingType,
                                })
                              }
                              className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                            >
                              <option value="Hot Charging">Hot Charging</option>
                              <option value="Reheat (বাত্তি)">Reheat (বাত্তি)</option>
                            </select>
                          ) : (
                            <span
                              className={
                                row.heatingType === 'Reheat (বাত্তি)'
                                  ? 'text-amber-700 font-medium'
                                  : 'text-blue-700 font-medium'
                              }
                            >
                              <span className="hidden sm:inline">{row.heatingType}</span>
                              <span className="sm:hidden">
                                {row.heatingType === 'Reheat (বাত্তি)' ? 'Reheat' : 'Hot'}
                              </span>
                            </span>
                          )}
                        </td>
                        <td className={`${showEditor ? '' : 'hidden md:table-cell '}py-1.5 sm:py-2 px-3 sm:px-4 text-slate-500 font-mono whitespace-nowrap`}>
                          {showEditor ? (
                            <input
                              type="text"
                              value={draft.hourlyLogs[idx]?.notes ?? ''}
                              placeholder={row.counterReading !== null ? row.notes : ''}
                              onChange={(e) =>
                                updateHourlyRow(idx, { notes: e.target.value })
                              }
                              className="w-36 px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white placeholder:text-slate-500"
                            />
                          ) : (
                            row.notes || '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-900 text-white font-semibold">
                      <td className="py-2 px-2.5 sm:px-4">{t(lang, 'Total', 'মোট')}</td>
                      <td className={`${showEditor ? '' : 'hidden sm:table-cell '}py-2 px-2 sm:px-3 text-right font-mono tabular-nums`}>
                        {liveSummary.totalPcs}
                      </td>
                      <td className="py-2 px-2 sm:px-3 text-right font-mono tabular-nums">
                        {liveSummary.totalPcs}
                      </td>
                      <td className="py-2 px-2 sm:px-3 text-right font-mono tabular-nums">
                        {liveSummary.totalPcs}
                      </td>
                      <td className="py-2 px-2 sm:px-3 text-[11px] font-normal text-slate-300">
                        {liveSummary.activeIntervals} {t(lang, 'intv.', 'রিডিং')}
                      </td>
                      <td className={`${showEditor ? '' : 'hidden md:table-cell '}py-2 px-3 sm:px-4 text-[11px] font-normal text-slate-300`}>
                        {draft.startTime} – {draft.endTime}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Right Calculation Breakdown & Fault Log */}
            <div className="xl:col-span-4 divide-y divide-slate-200">
              {/* Fault & Setup Log */}
              <div
                className={`p-3.5 sm:p-5 ${
                  mobileTab === 'faults' ? 'block' : 'hidden xl:block'
                }`}
              >
                <div className="flex items-center justify-between gap-3 mb-3">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {t(lang, 'Setup & Fault Log', 'সেটআপ ও ফল্ট লগ')}
                  </h3>
                  {showEditor && (
                    <button
                      type="button"
                      onClick={addFaultRow}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t(lang, 'Add Fault', 'ফল্ট যোগ')}</span>
                    </button>
                  )}
                </div>

                {draft.faultLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {t(lang, 'No stoppages or faults logged.', 'কোনো স্টপেজ বা ফল্ট লগ নেই।')}
                  </p>
                ) : (
                  <div className="space-y-3">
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
                                className="px-2 py-1 font-mono bg-white border border-slate-200 rounded"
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
                                className="px-2 py-1 font-mono bg-white border border-slate-200 rounded"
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
                                className="flex-1 px-2 py-1 bg-white border border-slate-200 rounded"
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
                              className="w-full px-2 py-1 bg-white border border-slate-200 rounded"
                            />
                          </>
                        ) : (
                          <div>
                            <div className="flex items-center justify-between gap-2 font-medium text-slate-900">
                              <span className="font-mono">
                                {f.startTime} – {f.endTime}
                              </span>
                              <span className="text-slate-500">{f.category}</span>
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

              {/* Billet Weight & Loss Calculation (Per-Billet 5-foot Billet) */}
              <div
                className={`p-3.5 sm:p-5 ${
                  mobileTab === 'weights' ? 'block' : 'hidden xl:block'
                }`}
              >
                <h3 className="text-sm font-semibold text-slate-900 mb-3">
                  {t(
                    lang,
                    'Billet Weight & Loss Calculation (Per-Billet)',
                    'প্রতি বিলেট ওজন ও লস হিসাব (৫-ফুট বিলেট)',
                  )}
                </h3>
                <dl className="divide-y divide-slate-100 text-xs">
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">
                        {t(lang, 'Initial Billet Weight (5-foot)', 'প্রাথমিক বিলেট ওজন (৫-ফুট)')}
                      </dt>
                      <div className="text-[11px] text-slate-400">
                        {t(lang, 'Standard billet input weight', 'স্ট্যান্ডার্ড বিলেট ওজন')}
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                      {liveSummary.perBilletInitialKg.toFixed(2)} kg
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">
                        {t(lang, 'Burning Loss', 'বার্নিং লস')} ({liveSummary.effectiveBurningLossPct.toFixed(2)}%)
                      </dt>
                      <div className="text-[11px] text-slate-400 font-mono">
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
                      <div className="text-[11px] text-slate-400">
                        {t(lang, 'Fixed loss per billet', 'প্রতি বিলেটে নির্ধারিত লস')}
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {liveSummary.perBilletHeadTailKg.toFixed(2)} kg
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">
                        {t(lang, 'Cold Shear Cutting Loss', 'কোল্ড শিয়ার কাটিং লস')} ({draft.coldShearLossPct.toFixed(1)}%)
                      </dt>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {liveSummary.perBilletInitialKg.toFixed(0)} × {draft.coldShearLossPct.toFixed(1)}%
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {liveSummary.perBilletColdShearKg.toFixed(2)} kg
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3 font-medium">
                    <dt className="text-slate-800">{t(lang, 'Total Loss per Billet', 'মোট লস / বিলেট')}</dt>
                    <dd className="font-mono tabular-nums text-red-700 whitespace-nowrap">
                      {liveSummary.perBilletTotalLossKg.toFixed(2)} kg
                    </dd>
                  </div>
                  <div className="py-2.5 flex justify-between gap-3 font-semibold text-sm">
                    <dt className="text-slate-900">{t(lang, 'Actual Finished Weight / Billet', 'নিট ফিনিশড ওজন / বিলেট')}</dt>
                    <dd className="font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {liveSummary.perBilletNetFinishedKg.toFixed(2)} kg
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Complete 12-row Summary & KPIs from sheet */}
              <div
                className={`p-3.5 sm:p-5 ${
                  mobileTab === 'summary' ? 'block' : 'hidden xl:block'
                }`}
              >
                <h3 className="text-sm font-semibold text-slate-900 mb-3">
                  {t(lang, 'Summary & Key Performance Indicators', 'সারাংশ ও মূল সূচকসমূহ (KPI)')}
                </h3>
                <dl className="divide-y divide-slate-100 text-xs">
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">{t(lang, 'Total Production', 'মোট উৎপাদন')}</dt>
                      <div className="text-[11px] text-slate-400">
                        {liveSummary.activeIntervals} {t(lang, 'intervals (pc)', 'টি রিডিং (পিস)')}
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 font-semibold whitespace-nowrap">
                      {liveSummary.totalPcs.toLocaleString()} pc
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">{t(lang, 'Highest Hourly Output', 'সর্বোচ্চ ঘণ্টাভিত্তিক')}</dt>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {liveSummary.highestSlotLabel}
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {liveSummary.highestHourlyPcs} pc
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">{t(lang, 'Lowest Hourly Output', 'সর্বনিম্ন ঘণ্টাভিত্তিক')}</dt>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {liveSummary.lowestSlotLabel}
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {liveSummary.lowestHourlyPcs} pc
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">{t(lang, 'Total Duration (hrs)', 'মোট সময় (ঘণ্টা)')}</dt>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {draft.startTime} – {draft.endTime}
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {liveSummary.totalDurationHrs.toFixed(2)} hrs
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">{t(lang, 'Average Hourly Output', 'গড় ঘণ্টাভিত্তিক উৎপাদন')}</dt>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {t(lang, 'Avg per slot:', 'প্রতি স্লট গড়:')} {liveSummary.avgPerActiveSlot.toFixed(2)} pc
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {liveSummary.avgHourlyPcs.toFixed(2)}
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <dt className="text-slate-700">{t(lang, 'Total Hot Charging Pcs', 'মোট হট চার্জিং পিস')}</dt>
                    <dd className="font-mono tabular-nums text-blue-700 font-medium whitespace-nowrap">
                      {liveSummary.hotChargingPcs} pc
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <dt className="text-slate-700">{t(lang, 'Total Reheat (বাত্তি) Pcs', 'মোট রীহিট (বাত্তি) পিস')}</dt>
                    <dd className="font-mono tabular-nums text-amber-700 font-medium whitespace-nowrap">
                      {liveSummary.reheatPcs} pc
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">{t(lang, 'Effective Burning Loss (%)', 'গড় বার্নিং লস (%)')}</dt>
                      <div className="text-[11px] text-slate-400">
                        {draft.hotBurningLossPct.toFixed(1)}% Hot · {draft.reheatBurningLossPct.toFixed(1)}% Reheat
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                      {liveSummary.effectiveBurningLossPct.toFixed(2)}%
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">{t(lang, 'Hot Charging Burning Loss', 'হট চার্জিং বার্নিং লস')}</dt>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {liveSummary.hotChargingPcs} × {liveSummary.perBilletInitialKg.toFixed(0)} × {draft.hotBurningLossPct.toFixed(1)}%
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {liveSummary.hotBurningLossKg.toFixed(2)} kg
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3">
                    <div>
                      <dt className="text-slate-700">{t(lang, 'Reheat Burning Loss', 'রীহিট (বাত্তি) বার্নিং লস')}</dt>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {liveSummary.reheatPcs} × {liveSummary.perBilletInitialKg.toFixed(0)} × {draft.reheatBurningLossPct.toFixed(1)}%
                      </div>
                    </div>
                    <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {liveSummary.reheatBurningLossKg.toFixed(2)} kg
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3 font-medium">
                    <dt className="text-slate-800">{t(lang, 'Total Heat/Burning Loss (kg)', 'মোট বার্নিং লস (কেজি)')}</dt>
                    <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {liveSummary.totalBurningLossKg.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{' '}
                      kg
                    </dd>
                  </div>
                  <div className="py-2 flex justify-between gap-3 font-medium">
                    <dt className="text-slate-800">{t(lang, 'Total Heat/Burning Loss (MT)', 'মোট বার্নিং লস (MT)')}</dt>
                    <dd className="font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {liveSummary.totalBurningLossMt.toFixed(3)} MT
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>

          {/* Full Total Production Weight Summary Table */}
          <div
            className={`overflow-hidden ${
              mobileTab === 'weights' ? 'block' : 'hidden xl:block'
            }`}
          >
            <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-slate-100">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                {t(lang, 'Total Production Weight Summary', 'মোট উৎপাদন ওজন সারসংক্ষেপ')}
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-100">
                    <th className="py-2 px-3 sm:px-5 font-medium">{t(lang, 'Metric', 'বিবরণ')}</th>
                    <th className="py-2 px-2 sm:px-4 font-medium text-right">{t(lang, 'kg', 'কেজি')}</th>
                    <th className="py-2 px-3 sm:px-4 font-medium text-right">{t(lang, 'MT', 'টন')}</th>
                    <th className="hidden sm:table-cell py-2 px-5 font-medium">{t(lang, 'Calculation / Notes', 'হিসাব / বিবরণ')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-2 px-3 sm:px-5 font-medium text-slate-900">
                      {t(lang, 'Total Billets Produced', 'মোট উৎপাদিত বিলেট')}
                    </td>
                    <td className="py-2 px-2 sm:px-4 text-right font-mono tabular-nums text-slate-900">
                      {liveSummary.totalPcs.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 sm:px-4 text-right font-mono text-slate-400">—</td>
                    <td className="hidden sm:table-cell py-2 px-5 text-slate-500">
                      {t(lang, 'Linked to Total Production', 'মোট উৎপাদন কাউন্টার থেকে সংযুক্ত')}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 sm:px-5 font-medium text-slate-900">
                      {t(lang, 'Total Input Billet Weight', 'মোট ইনপুট বিলেট ওজন')}
                    </td>
                    <td className="py-2 px-2 sm:px-4 text-right font-mono tabular-nums text-slate-900">
                      {liveSummary.totalInputKg.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </td>
                    <td className="py-2 px-3 sm:px-4 text-right font-mono tabular-nums text-slate-900">
                      {liveSummary.totalInputMt.toFixed(4)}
                    </td>
                    <td className="hidden sm:table-cell py-2 px-5 font-mono text-slate-500">
                      {liveSummary.totalPcs} pc × {liveSummary.perBilletInitialKg.toFixed(2)} kg/pc
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 sm:px-5 font-medium text-slate-900">
                      {t(lang, 'Total Production Loss', 'মোট প্রোডাকশন লস')}
                    </td>
                    <td className="py-2 px-2 sm:px-4 text-right font-mono tabular-nums text-red-700">
                      {liveSummary.totalLossKg.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </td>
                    <td className="py-2 px-3 sm:px-4 text-right font-mono tabular-nums text-red-700">
                      {liveSummary.totalLossMt.toFixed(4)}
                    </td>
                    <td className="hidden sm:table-cell py-2 px-5 font-mono text-slate-500">
                      {liveSummary.totalPcs} pc × {liveSummary.perBilletTotalLossKg.toFixed(2)} kg/pc
                    </td>
                  </tr>
                  <tr className="bg-slate-50 font-semibold">
                    <td className="py-2.5 px-3 sm:px-5 text-slate-900">
                      {t(lang, 'Total Actual Output Weight', 'মোট প্রকৃত ফিনিশড ওজন')}
                    </td>
                    <td className="py-2.5 px-2 sm:px-4 text-right font-mono tabular-nums text-emerald-700">
                      {liveSummary.totalNetOutputKg.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </td>
                    <td className="py-2.5 px-3 sm:px-4 text-right font-mono tabular-nums text-emerald-700">
                      {liveSummary.totalNetOutputMt.toFixed(4)}
                    </td>
                    <td className="hidden sm:table-cell py-2.5 px-5 font-mono font-normal text-slate-600">
                      {liveSummary.totalPcs} pc × {liveSummary.perBilletNetFinishedKg.toFixed(2)} kg/pc (Net finished output)
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {showEditor && (
            <div className="px-3 sm:px-5 py-3 bg-slate-50 flex items-center justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => {
                  setIsEditing(false);
                  if (selectedId === 'new') {
                    setSelectedId(shifts[0]?.id ?? null);
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t(lang, 'Cancel', 'বাতিল')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {saving ? t(lang, 'Saving...', 'সেভ হচ্ছে...') : t(lang, 'Save Shift', 'শিফট সেভ করুন')}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
