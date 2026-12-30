import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { PortalLang, ShiftName, SteelHeatRecord } from '../types/portal.ts';
import {
  aggregateSteelHeats,
  BANGLA_DAYS,
  calculateSteelHeat,
  computeRangeMinutes,
  formatDurationHHMM,
  formatMinutes24h,
  formatTonKg,
  getBanglaDayName,
  parseTimeToMinutes,
} from '../lib/calculations.ts';
import { exportSteelHeatsCsv } from '../lib/csvExport.ts';
import { parseSteelHeatsCsv } from '../lib/csvImport.ts';
import { getShiftLabel, t } from '../lib/i18n.ts';
import { authFetch, readApiJson } from '../lib/firebase.ts';

interface SteelMillsViewProps {
  lang: PortalLang;
  heats: SteelHeatRecord[];
  canEdit: boolean;
  onRefresh: () => Promise<void>;
}

interface HeatFormState {
  id: number | null;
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

function toPickerHHMM(raw: string, fallback: string): string {
  const mins = parseTimeToMinutes(raw);
  return mins === null ? fallback : formatMinutes24h(mins);
}

function getLocalDateISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function emptyHeatForm(): HeatFormState {
  const today = getLocalDateISO();
  return {
    id: null,
    heatDate: today,
    dayBn: getBanglaDayName(today),
    heatNumber: '',
    patchingLife: 0,
    shiftName: 'Day Shift',
    startTime: '06:00',
    endTime: '08:20',
    durationMin: 140,
    billetFt: 5,
    fieldPcs: 130,
    hotChargingPcs: 0,
    totalWeightKg: 15300,
    burningLossPct: 1.5,
    electricityUnitsTotal: 0,
    electricityKwhPerMt: 0,
    chemicalKgTotal: 0,
    chemicalGPerKg: 0,
    malLossKg: 0,
    ladleReturnKg: 0,
    loadKw: 0,
    notes: '',
    supervisor: '',
  };
}

const STANDARD_SHIFTS = ['Day Shift', 'Night Shift', 'Shift A', 'Shift B', 'Shift C'] as const;

function getShiftSortOrder(shiftName: string): number {
  const idx = STANDARD_SHIFTS.indexOf(shiftName as (typeof STANDARD_SHIFTS)[number]);
  return idx === -1 ? STANDARD_SHIFTS.length : idx;
}

export function SteelMillsView({
  lang,
  heats,
  canEdit,
  onRefresh,
}: SteelMillsViewProps) {
  const [shiftFilter, setShiftFilter] = useState<'all' | ShiftName>('all');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllColumns, setShowAllColumns] = useState(false);
  const [expandedOverrides, setExpandedOverrides] = useState<Record<string, boolean>>({});
  const [allExpandedMode, setAllExpandedMode] = useState<boolean | null>(null);
  const [customShiftMode, setCustomShiftMode] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<HeatFormState>(() => emptyHeatForm());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
  const [inspectorHeatId, setInspectorHeatId] = useState<number | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const uniqueDates = useMemo(
    () => Array.from(new Set(heats.map((h) => h.heatDate))).sort().reverse(),
    [heats],
  );

  const availableShifts = useMemo(() => {
    const set = new Set<string>(['Day Shift', 'Night Shift']);
    heats.forEach((h) => {
      if (h.shiftName?.trim()) set.add(h.shiftName.trim());
    });
    return Array.from(set).sort(
      (a, b) => getShiftSortOrder(a) - getShiftSortOrder(b) || a.localeCompare(b),
    );
  }, [heats]);

  const filteredHeats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const dmyMatch = q.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?$/);
    const normalizedSlashDate = dmyMatch
      ? dmyMatch[3]
        ? `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`
        : `-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`
      : null;

    return heats
      .filter((h) => {
        if (dateFilter !== 'all' && h.heatDate !== dateFilter) return false;
        if (shiftFilter !== 'all' && h.shiftName !== shiftFilter) return false;
        if (!q) return true;
        return (
          h.heatNumber.toLowerCase().includes(q) ||
          h.heatDate.toLowerCase().includes(q) ||
          (normalizedSlashDate !== null && h.heatDate.includes(normalizedSlashDate)) ||
          (h.dayBn && h.dayBn.toLowerCase().includes(q)) ||
          h.shiftName.toLowerCase().includes(q) ||
          h.notes.toLowerCase().includes(q) ||
          h.supervisor.toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          a.heatDate.localeCompare(b.heatDate) ||
          Number(a.heatNumber) - Number(b.heatNumber) ||
          a.id - b.id,
      );
  }, [heats, dateFilter, shiftFilter, searchQuery]);

  // Group filtered heats inside each day (newest day first), and inside each day by shift
  const dayGroups = useMemo(() => {
    const byDate = new Map<string, SteelHeatRecord[]>();
    for (const h of filteredHeats) {
      const list = byDate.get(h.heatDate) ?? [];
      list.push(h);
      byDate.set(h.heatDate, list);
    }

    return Array.from(byDate.entries())
      .sort(([dateA], [dateB]) => dateB.localeCompare(dateA))
      .map(([date, dayHeats]) => {
        const byShift = new Map<string, SteelHeatRecord[]>();
        for (const h of dayHeats) {
          const sKey = h.shiftName?.trim() || 'Day Shift';
          const list = byShift.get(sKey) ?? [];
          list.push(h);
          byShift.set(sKey, list);
        }

        const shiftGroups = Array.from(byShift.entries())
          .sort(
            ([sa], [sb]) =>
              getShiftSortOrder(sa) - getShiftSortOrder(sb) || sa.localeCompare(sb),
          )
          .map(([shiftName, sHeats]) => {
            const orderedHeats = [...sHeats].sort(
              (a, b) => Number(a.heatNumber) - Number(b.heatNumber) || a.id - b.id,
            );
            return {
              shiftName,
              heats: orderedHeats,
              rows: orderedHeats.map((heat) => ({ heat, metrics: calculateSteelHeat(heat) })),
              agg: aggregateSteelHeats(orderedHeats),
            };
          });

        const dayBn = dayHeats[0]?.dayBn || getBanglaDayName(date);
        return {
          date,
          dayBn,
          heats: dayHeats,
          agg: aggregateSteelHeats(dayHeats),
          shiftGroups,
        };
      });
  }, [filteredHeats]);

  const isDayExpanded = (date: string, index: number): boolean => {
    if (date in expandedOverrides) {
      return expandedOverrides[date];
    }
    if (allExpandedMode !== null) {
      return allExpandedMode;
    }
    if (dateFilter !== 'all' || searchQuery.trim() !== '') {
      return true;
    }
    return index === 0;
  };

  const toggleDayExpanded = (date: string, index: number) => {
    const currentlyOpen = isDayExpanded(date, index);
    setExpandedOverrides((prev) => ({ ...prev, [date]: !currentlyOpen }));
  };

  const areAllDaysExpanded =
    dayGroups.length > 0 && dayGroups.every((g, idx) => isDayExpanded(g.date, idx));

  const toggleExpandAllDays = () => {
    const next = !areAllDaysExpanded;
    setAllExpandedMode(next);
    setExpandedOverrides({});
  };

  useEffect(() => {
    if (filteredHeats.length === 0) {
      setInspectorHeatId(null);
    } else if (!filteredHeats.some((h) => h.id === inspectorHeatId)) {
      setInspectorHeatId(filteredHeats[filteredHeats.length - 1].id);
    }
  }, [filteredHeats, inspectorHeatId]);

  const inspectedHeatIndex = useMemo(
    () => filteredHeats.findIndex((h) => h.id === inspectorHeatId),
    [filteredHeats, inspectorHeatId],
  );
  const inspectedHeat =
    inspectedHeatIndex >= 0 ? filteredHeats[inspectedHeatIndex] : filteredHeats[0] ?? null;

  const stepInspectorHeat = (dir: 'prev' | 'next') => {
    if (filteredHeats.length === 0) return;
    const cur = inspectedHeatIndex >= 0 ? inspectedHeatIndex : 0;
    const next = dir === 'prev' ? cur - 1 : cur + 1;
    if (next >= 0 && next < filteredHeats.length) {
      setInspectorHeatId(filteredHeats[next].id);
    }
  };

  const agg = useMemo(() => aggregateSteelHeats(filteredHeats), [filteredHeats]);
  const latestHeat = filteredHeats.length > 0 ? filteredHeats[filteredHeats.length - 1] : null;
  const previewMetrics = useMemo(() => calculateSteelHeat(form), [form]);

  const handleCopyBossSummary = async () => {
    if (!latestHeat) return;
    const lm = calculateSteelHeat(latestHeat);
    const lines = [
      `CAPTAIN STEEL — 15T FURNACE SUMMARY`,
      `Heats: ${agg.count} | Total: ${agg.totalMt.toFixed(3)} MT (${Math.round(agg.totalWeightKg).toLocaleString()} kg)`,
      `Latest Heat #${latestHeat.heatNumber} (${latestHeat.heatDate}): ${latestHeat.totalWeightKg.toLocaleString()} kg (${lm.totalMt.toFixed(3)} MT) | Hot: ${latestHeat.hotChargingPcs} pcs (${lm.hotPctVsField.toFixed(2)}% vs field)`,
      `Rate: ${lm.rateMtPerHr.toFixed(2)} MT/hr | Loss (${latestHeat.burningLossPct}%): ${lm.burningLossKg.toFixed(2)} kg | Net: ${lm.netWeightKg.toFixed(2)} kg`,
      `Total Burning Loss: ${agg.totalLossKg.toFixed(2)} kg (${agg.totalLossMt.toFixed(3)} MT)`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // clipboard blocked
    }
  };

  const openNewHeat = (presetDate?: string, presetShift?: ShiftName) => {
    setError(null);
    setNotice(null);
    const base = emptyHeatForm();
    const targetDate = presetDate || (dateFilter !== 'all' ? dateFilter : base.heatDate);
    const targetShift =
      presetShift || (shiftFilter !== 'all' ? shiftFilter : base.shiftName);
    setCustomShiftMode(
      !STANDARD_SHIFTS.includes(targetShift as (typeof STANDARD_SHIFTS)[number]),
    );
    setForm({
      ...base,
      heatDate: targetDate,
      dayBn: getBanglaDayName(targetDate) || base.dayBn,
      shiftName: targetShift,
    });
    setModalOpen(true);
  };

  const openEditHeat = (heat: SteelHeatRecord) => {
    setError(null);
    setNotice(null);
    const totalMt = heat.totalWeightKg / 1000;
    const derivedUnits =
      heat.electricityUnitsTotal > 0
        ? heat.electricityUnitsTotal
        : heat.electricityKwhPerMt > 0
          ? Math.round(heat.electricityKwhPerMt * totalMt)
          : 0;
    const derivedChemKg =
      heat.chemicalKgTotal > 0
        ? heat.chemicalKgTotal
        : heat.chemicalGPerKg > 0
          ? Number(((heat.chemicalGPerKg * heat.totalWeightKg) / 1000).toFixed(2))
          : 0;

    const nextShift = heat.shiftName || 'Day Shift';
    setCustomShiftMode(
      !STANDARD_SHIFTS.includes(nextShift as (typeof STANDARD_SHIFTS)[number]),
    );
    setForm({
      id: heat.id,
      heatDate: heat.heatDate,
      dayBn: heat.dayBn || getBanglaDayName(heat.heatDate),
      heatNumber: heat.heatNumber,
      patchingLife: heat.patchingLife ?? 0,
      shiftName: nextShift,
      startTime: toPickerHHMM(heat.startTime, '06:00'),
      endTime: toPickerHHMM(heat.endTime, '08:20'),
      durationMin: heat.durationMin,
      billetFt: heat.billetFt > 0 ? heat.billetFt : 5,
      fieldPcs: heat.fieldPcs,
      hotChargingPcs: heat.hotChargingPcs,
      totalWeightKg: heat.totalWeightKg,
      burningLossPct: heat.burningLossPct,
      electricityUnitsTotal: derivedUnits,
      electricityKwhPerMt: heat.electricityKwhPerMt,
      chemicalKgTotal: derivedChemKg,
      chemicalGPerKg: heat.chemicalGPerKg,
      malLossKg: heat.malLossKg ?? 0,
      ladleReturnKg: heat.ladleReturnKg ?? 0,
      loadKw: heat.loadKw ?? 0,
      notes: heat.notes,
      supervisor: heat.supervisor ?? '',
    });
    setModalOpen(true);
  };

  const handleDateChange = (nextDate: string) => {
    setForm((prev) => ({
      ...prev,
      heatDate: nextDate,
      dayBn: getBanglaDayName(nextDate) || prev.dayBn,
    }));
  };

  const handleTimeChange = (field: 'startTime' | 'endTime', value: string) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      const autoDur = computeRangeMinutes(next.startTime, next.endTime);
      if (autoDur && autoDur > 0 && autoDur <= 1440) {
        next.durationMin = autoDur;
      }
      return next;
    });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const isCreate = form.id === null;
      const url = isCreate ? '/api/steel/heats' : `/api/steel/heats/${form.id}`;
      const { id: _ignored, ...rest } = form;
      const payload = {
        ...rest,
        dayBn: rest.dayBn || getBanglaDayName(rest.heatDate),
        electricityKwhPerMt: Number(previewMetrics.effectiveKwhPerMt.toFixed(2)),
        chemicalGPerKg: Number(previewMetrics.effectiveChemGPerKg.toFixed(2)),
      };
      const res = await authFetch(url, {
        method: isCreate ? 'POST' : 'PUT',
        body: JSON.stringify(payload),
      });
      const data = await readApiJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to save furnace heat.');
      await onRefresh();
      if (dateFilter !== 'all' && data.heat?.heatDate !== dateFilter) {
        setDateFilter('all');
      }
      if (shiftFilter !== 'all' && data.heat?.shiftName !== shiftFilter) {
        setShiftFilter('all');
      }
      if (searchQuery.trim() !== '') {
        setSearchQuery('');
      }
      if (data.heat?.heatDate) {
        setExpandedOverrides((prev) => ({ ...prev, [data.heat.heatDate]: true }));
      }
      if (data.heat?.id) {
        setInspectorHeatId(data.heat.id);
      }
      setModalOpen(false);
      setNotice(
        t(
          lang,
          'Furnace heat record saved to SQL database.',
          'ফার্নেস হিট রেকর্ড সফলভাবে সংরক্ষিত হয়েছে।',
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save furnace heat.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (heatId: number) => {
    if (!canEdit) return;
    setError(null);
    try {
      const res = await authFetch(`/api/steel/heats/${heatId}`, { method: 'DELETE' });
      const data = await readApiJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to delete heat.');
      setDeleteTargetId(null);
      await onRefresh();
      setNotice(t(lang, 'Heat record deleted.', 'হিট রেকর্ডটি মুছে ফেলা হয়েছে।'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete heat.');
    }
  };

  const handleImportCsv = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canEdit) return;
    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const text = await file.text();
      const parsedHeats = parseSteelHeatsCsv(text);
      const res = await authFetch('/api/steel/heats/import', {
        method: 'POST',
        body: JSON.stringify({ heats: parsedHeats }),
      });
      const data = await readApiJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to import CSV.');
      await onRefresh();
      setNotice(
        t(
          lang,
          `Imported ${data.insertedCount} new heat(s) (${data.skippedCount} duplicate skipped).`,
          `${data.insertedCount}টি নতুন হিট ইম্পোর্ট হয়েছে (${data.skippedCount}টি ডুপ্লিকেট বাদ দেওয়া হয়েছে)।`,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse or import CSV file.');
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
            {t(lang, 'Steel Mill (15T)', 'স্টিল মিল (১৫ টন)')}
          </h1>
          <p className="text-[11px] text-slate-500 tabular-nums truncate">
            {agg.count} {t(lang, 'heats', 'হিট')} · {agg.totalMt.toFixed(2)} MT ·{' '}
            {t(lang, 'Hot', 'হট')} {agg.hotPctVsField.toFixed(1)}%
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 no-print">
          {latestHeat && (
            <button
              type="button"
              onClick={() => void handleCopyBossSummary()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
              title={t(lang, 'Copy Summary', 'সামারি কপি')}
            >
              {copiedSummary ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">
                {copiedSummary ? t(lang, 'Copied', 'কপি') : t(lang, 'Copy', 'কপি')}
              </span>
            </button>
          )}
          {filteredHeats.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => exportSteelHeatsCsv(filteredHeats)}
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
            </>
          )}
          {canEdit && (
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
                onClick={() => openNewHeat()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t(lang, 'New', 'নতুন')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {!canEdit && (
        <div className="px-3 sm:px-5 py-2 text-[11px] text-slate-600 bg-slate-50">
          {t(
            lang,
            'Read-only view. Only Steel Mills Operators and Admins can edit.',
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

      {/* Unified Flush 5-KPI Strip (matches Furnace Daily Summary sheet) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-x divide-y lg:divide-y-0 divide-slate-200 bg-slate-50/40 tabular-nums">
        <div className="px-3 sm:px-4 py-2.5">
          <div className="text-[11px] font-medium text-amber-800 truncate">
            {t(lang, 'Total Output', 'মোট উৎপাদন')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold text-slate-900">
            {Math.round(agg.totalWeightKg).toLocaleString()}{' '}
            <span className="text-[10px] font-normal text-slate-500">kg</span>
          </div>
          <div className="text-[10px] text-slate-500 truncate">
            {agg.count} {t(lang, 'heats', 'হিট')} · {agg.totalMt.toFixed(3)} MT
          </div>
        </div>
        <div className="px-3 sm:px-4 py-2.5">
          <div className="text-[11px] font-medium text-slate-600 truncate">
            {t(lang, 'Total Units (kWh)', 'মোট ইউনিট')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold text-slate-900">
            {Math.round(agg.totalUnitsKwh).toLocaleString()}
          </div>
          <div className="text-[10px] text-slate-500 truncate">
            {t(lang, 'Avg', 'এভারেজ')}: {agg.avgElecKwhPerMt.toFixed(2)} kWh/MT
          </div>
        </div>
        <div className="px-3 sm:px-4 py-2.5">
          <div className="text-[11px] font-medium text-slate-600 truncate">
            {t(lang, 'Total Chemical', 'মোট কেমিক্যাল')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold text-slate-900">
            {Math.round(agg.totalChemKg).toLocaleString()}{' '}
            <span className="text-[10px] font-normal text-slate-500">kg</span>
          </div>
          <div className="text-[10px] text-slate-500 truncate">
            {t(lang, 'Avg', 'এভারেজ')}: {agg.avgChemGPerKg.toFixed(2)} g/kg
          </div>
        </div>
        <div className="px-3 sm:px-4 py-2.5">
          <div className="text-[11px] font-medium text-slate-600 truncate">
            {t(lang, 'Field & Hot Pcs', 'মাঠে ও হট পিস')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold text-amber-800">
            {agg.totalFieldPcs.toLocaleString()}{' '}
            <span className="text-[10px] font-normal text-slate-500">pc</span>
          </div>
          <div className="text-[10px] text-slate-500 truncate">
            {t(lang, 'Hot', 'হট')}: {agg.totalHotPcs} pc ({agg.hotPctVsField.toFixed(1)}%)
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1 px-3 sm:px-4 py-2.5">
          <div className="text-[11px] font-medium text-slate-600 truncate">
            {t(lang, 'Total Time & Loss', 'মোট সময় ও লস')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-xl font-bold text-slate-900">
            {formatDurationHHMM(agg.totalDurationMin)}{' '}
            <span className="text-[10px] font-normal text-slate-500">hr</span>
          </div>
          <div className="text-[10px] text-slate-500 truncate">
            {agg.avgRateMtPerHr.toFixed(2)} MT/hr · {t(lang, 'Loss', 'লস')} {agg.totalLossMt.toFixed(3)} MT
          </div>
        </div>
      </div>

      {/* Collapsible Daily Summary & 22-Field Selected Heat Inspector */}
      {inspectedHeat && (() => {
        const im = calculateSteelHeat(inspectedHeat);
        const dayLabel = inspectedHeat.dayBn || getBanglaDayName(inspectedHeat.heatDate) || '—';
        const inspectedDayHeats = heats.filter((h) => h.heatDate === inspectedHeat.heatDate);
        const dayAgg = aggregateSteelHeats(inspectedDayHeats);
        const dailySummaryFields: Array<{ label: string; value: string }> = [
          { label: t(lang, 'Total Heats', 'মোট হিট'), value: String(dayAgg.count) },
          {
            label: t(lang, 'Total Production (kg)', 'মোট উৎপাদন (কেজি)'),
            value: Math.round(dayAgg.totalWeightKg).toLocaleString(),
          },
          {
            label: t(lang, 'Total Units (kWh)', 'মোট ইউনিট'),
            value: Math.round(dayAgg.totalUnitsKwh).toLocaleString(),
          },
          {
            label: t(lang, 'Avg Unit (kWh/MT)', 'এভারেজ ইউনিট (প্রতি টন)'),
            value: dayAgg.avgElecKwhPerMt.toFixed(2),
          },
          {
            label: t(lang, 'Total Chemical (kg)', 'মোট কেমিক্যাল (কেজি)'),
            value: dayAgg.totalChemKg.toLocaleString(undefined, { maximumFractionDigits: 2 }),
          },
          {
            label: t(lang, 'Avg Chemical (g/kg)', 'কেমিক্যাল এভারেজ (গ্রাম/কেজি)'),
            value: dayAgg.avgChemGPerKg.toFixed(2),
          },
          {
            label: t(lang, 'Total Field (pcs)', 'মোট মাঠে (পিস)'),
            value: dayAgg.totalFieldPcs.toLocaleString(),
          },
          {
            label: t(lang, 'Total Time', 'মোট সময়'),
            value: formatDurationHHMM(dayAgg.totalDurationMin),
          },
        ];

        const inspectorFields: Array<{ label: string; value: string }> = [
          { label: t(lang, 'Heat #', 'হিট নং'), value: inspectedHeat.heatNumber },
          { label: t(lang, 'Patching Life', 'প্যাচিং লাইফ'), value: String(inspectedHeat.patchingLife || 0) },
          { label: t(lang, 'Date', 'তারিখ'), value: inspectedHeat.heatDate },
          { label: t(lang, 'Day', 'বার'), value: dayLabel },
          { label: t(lang, 'Shift', 'শিফট'), value: getShiftLabel(inspectedHeat.shiftName, lang) },
          { label: t(lang, 'Heat Start', 'হিট শুরু'), value: inspectedHeat.startTime },
          { label: t(lang, 'Heat End', 'হিট শেষ'), value: inspectedHeat.endTime },
          { label: t(lang, 'Total Time', 'মোট সময়'), value: formatDurationHHMM(inspectedHeat.durationMin) },
          { label: t(lang, 'Billet (ft)', 'বিলেট (ফুট)'), value: String(inspectedHeat.billetFt || 5) },
          { label: t(lang, 'Hot Charging (pcs)', 'হট চার্জিং (পিস)'), value: String(inspectedHeat.hotChargingPcs) },
          { label: t(lang, 'Field (pcs)', 'মাঠে (পিস)'), value: String(inspectedHeat.fieldPcs) },
          {
            label: t(lang, 'Production (kg)', 'উৎপাদন (কেজি)'),
            value: Math.round(inspectedHeat.totalWeightKg).toLocaleString(),
          },
          {
            label: t(lang, 'Avg Billet Wt (kg)', 'গড় বিলেট ওজন (কেজি)'),
            value: im.avgWeightPerPcKg.toFixed(2),
          },
          {
            label: t(lang, 'Units (kWh)', 'ইউনিট'),
            value: Math.round(im.effectiveUnitsTotal).toLocaleString(),
          },
          {
            label: t(lang, 'Avg Unit (kWh/MT)', 'এভারেজ ইউনিট (প্রতি টন)'),
            value: im.effectiveKwhPerMt.toFixed(2),
          },
          {
            label: t(lang, 'Chemical (kg)', 'কেমিক্যাল (কেজি)'),
            value: im.effectiveChemKgTotal.toLocaleString(undefined, { maximumFractionDigits: 2 }),
          },
          {
            label: t(lang, 'Avg Chemical (g/kg)', 'কেমিক্যাল এভারেজ (গ্রাম/কেজি)'),
            value: im.effectiveChemGPerKg.toFixed(2),
          },
          {
            label: t(lang, 'Mal Loss (kg)', 'মাল লস'),
            value: Number(inspectedHeat.malLossKg || 0).toLocaleString(),
          },
          {
            label: t(lang, 'Ladle Return (kg)', 'লেডেল ফেরত'),
            value: Number(inspectedHeat.ladleReturnKg || 0).toLocaleString(),
          },
          {
            label: t(lang, 'Load (KW)', 'লোড (KW)'),
            value: Number(inspectedHeat.loadKw || 0).toLocaleString(),
          },
          {
            label: t(lang, 'Remarks', 'মন্তব্য'),
            value: inspectedHeat.notes || '—',
          },
          {
            label: t(lang, 'Supervisor', 'সুপারভাইজার'),
            value: inspectedHeat.supervisor || '—',
          },
        ];

        return (
          <details className="group print-shadow-none">
            <summary className="px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer list-none select-none hover:bg-slate-50">
              <div className="text-xs font-semibold text-slate-900 truncate">
                {t(
                  lang,
                  `22-Field Inspector: #${inspectedHeat.heatNumber} (${inspectedHeat.heatDate})`,
                  `২২-ফিল্ড ইন্সপেক্টর: হিট #${inspectedHeat.heatNumber} (${inspectedHeat.heatDate})`,
                )}
                <span className="ml-2 text-[11px] font-normal text-slate-500 tabular-nums">
                  {im.totalMt.toFixed(2)} MT · {im.effectiveKwhPerMt.toFixed(0)} kWh/MT ·{' '}
                  {formatDurationHHMM(inspectedHeat.durationMin)}
                </span>
              </div>
              <span className="text-[11px] text-amber-800 font-medium group-open:hidden">
                {t(lang, 'Details (22)', 'বিস্তারিত (২২)')}
              </span>
            </summary>
            <div className="border-t border-slate-100 p-3 sm:p-4 space-y-3 bg-slate-50/40">
              {/* Search summary bar & heat selector */}
              <div className="flex flex-wrap items-center justify-between gap-2 no-print">
                <div className="flex items-center gap-2 flex-wrap">
                  <select
                    value={inspectedHeat.id}
                    onChange={(e) => setInspectorHeatId(Number(e.target.value))}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900"
                  >
                    {filteredHeats.map((h) => (
                      <option key={h.id} value={h.id}>
                        #{h.heatNumber} · {h.heatDate} ({getShiftLabel(h.shiftName, lang)})
                      </option>
                    ))}
                  </select>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {t(
                      lang,
                      `Heat ${inspectedHeatIndex + 1} / ${filteredHeats.length}`,
                      `হিট ${inspectedHeatIndex + 1} / ${filteredHeats.length} প্রদর্শিত`,
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={inspectedHeatIndex <= 0}
                    onClick={() => stepInspectorHeat('prev')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>{t(lang, 'Prev', 'আগের')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={inspectedHeatIndex >= filteredHeats.length - 1}
                    onClick={() => stepInspectorHeat('next')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    <span>{t(lang, 'Next', 'পরের')}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openEditHeat(inspectedHeat)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>{t(lang, 'Edit', 'এডিট')}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Daily Summary (Selected Heat's Date) */}
              <div>
                <div className="text-[11px] font-semibold text-slate-700 mb-1.5">
                  {t(
                    lang,
                    `Daily Summary (${inspectedHeat.heatDate})`,
                    `দৈনিক সামারি (${inspectedHeat.heatDate})`,
                  )}
                </div>
                <div className="rounded-lg border border-slate-200 overflow-hidden">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 tabular-nums">
                    {dailySummaryFields.map((f) => (
                      <div key={f.label} className="bg-sky-50/50 px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-600 truncate">{f.label}</span>
                        <span className="text-xs font-mono font-bold text-slate-900 shrink-0">
                          {f.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* All 22 Fields for Selected Heat */}
              <div>
                <div className="text-[11px] font-semibold text-slate-700 mb-1.5">
                  {t(
                    lang,
                    'Selected Heat Details (All 22 Fields)',
                    'নির্বাচিত হিটের বিস্তারিত তথ্য (সকল ২২টি ফিল্ড)',
                  )}
                </div>
                <div className="rounded-lg border border-slate-200 overflow-hidden">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-slate-200 tabular-nums">
                    {inspectorFields.map((f) => (
                      <div key={f.label} className="bg-white px-3 py-2 flex items-center justify-between gap-3">
                        <span className="text-[11px] text-slate-500">{f.label}</span>
                        <span className="text-xs font-mono font-semibold text-slate-900 text-right truncate">
                          {f.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </details>
        );
      })()}

      {/* Inline Filter & Search bar */}
      <div className="px-3 sm:px-5 py-2.5 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 no-print">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-200/70 rounded-md overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => setShiftFilter('all')}
              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                shiftFilter === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t(lang, 'All', 'সব')}
            </button>
            {availableShifts.map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setShiftFilter(mode)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  shiftFilter === mode
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mode === 'Day Shift'
                  ? t(lang, 'Day', 'দিন')
                  : mode === 'Night Shift'
                    ? t(lang, 'Night', 'রাত')
                    : getShiftLabel(mode, lang)}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 bg-white border border-slate-300 rounded-md px-1.5 py-0.5">
            <input
              type="date"
              value={dateFilter === 'all' ? '' : dateFilter}
              onChange={(e) => setDateFilter(e.target.value || 'all')}
              aria-label={t(lang, 'Search by date', 'তারিখ দিয়ে খুঁজুন')}
              title={t(lang, 'Search by date', 'তারিখ দিয়ে খুঁজুন')}
              className="text-[11px] font-mono font-medium text-slate-800 bg-transparent focus:outline-none py-0.5 cursor-pointer"
            />
            {dateFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setDateFilter('all')}
                className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                title={t(lang, 'Clear date filter', 'তারিখ ফিল্টার মুছুন')}
                aria-label="Clear date filter"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <select
            value={uniqueDates.includes(dateFilter) ? dateFilter : 'all'}
            onChange={(e) => setDateFilter(e.target.value)}
            aria-label="Filter heats by recorded date"
            className="px-2 py-1 text-[11px] font-medium text-slate-800 bg-white border border-slate-300 rounded-md focus:outline-none"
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
            onClick={() => setShowAllColumns((prev) => !prev)}
            className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
              showAllColumns
                ? 'bg-slate-900 border-slate-900 text-white'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {showAllColumns
              ? t(lang, 'Compact', 'সংক্ষিপ্ত')
              : t(lang, 'All Cols (24)', 'সব কলাম')}
          </button>

          {dayGroups.length > 1 && (
            <button
              type="button"
              onClick={toggleExpandAllDays}
              className="px-2 py-1 text-[11px] font-medium rounded-md border bg-white border-slate-300 text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              {areAllDaysExpanded
                ? t(lang, 'Collapse All', 'সব বন্ধ')
                : t(lang, 'Expand All', 'সব খুলুন')}
            </button>
          )}
        </div>

        <div className="relative w-full sm:w-56">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t(lang, 'Search date, heat #, shift...', 'তারিখ, হিট নং, শিফট খুঁজুন...')}
            className="w-full pl-8 pr-7 py-1 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500/25"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Day-by-Day Grouped Furnace Logs (all shifts & heats for each day stay inside that day) */}
      <div className="divide-y divide-slate-200 print-shadow-none">
        {dayGroups.map((dayGroup, dayIndex) => {
          const expanded = isDayExpanded(dayGroup.date, dayIndex);
          const colSpanAll = showAllColumns ? (canEdit ? 26 : 25) : canEdit ? 10 : 9;
          const shiftCountsText = dayGroup.shiftGroups
            .map((sg) => `${getShiftLabel(sg.shiftName, lang)}: ${sg.agg.count}`)
            .join(' · ');

          return (
            <section key={dayGroup.date} className="bg-white">
              {/* Clickable Day Header Row */}
              <div
                role="button"
                tabIndex={0}
                aria-expanded={expanded}
                onClick={() => toggleDayExpanded(dayGroup.date, dayIndex)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toggleDayExpanded(dayGroup.date, dayIndex);
                  }
                }}
                className={`px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none transition-colors ${
                  expanded ? 'bg-slate-100/80' : 'bg-slate-50/40 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {expanded ? (
                    <ChevronDown className="w-4 h-4 text-slate-600 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm">
                      <span className="font-mono font-bold text-slate-900">{dayGroup.date}</span>
                      {dayGroup.dayBn && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="font-medium text-slate-700">{dayGroup.dayBn}</span>
                        </>
                      )}
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-[11px] font-semibold text-amber-800 tabular-nums">
                        {dayGroup.agg.count} {t(lang, 'heats', 'হিট')}
                      </span>
                      <span className="hidden sm:inline text-slate-300" aria-hidden="true">·</span>
                      <span className="hidden sm:inline text-[11px] text-slate-500 tabular-nums">
                        {shiftCountsText}
                      </span>
                    </div>
                    <div className="sm:hidden text-[10px] text-slate-500 tabular-nums truncate">
                      {shiftCountsText}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 sm:gap-4 ml-auto tabular-nums">
                  <div className="flex items-center gap-2.5 sm:gap-4 text-xs">
                    <span className="font-mono font-bold text-slate-900">
                      {dayGroup.agg.totalMt.toFixed(2)}{' '}
                      <span className="text-[10px] font-normal text-slate-500">MT</span>
                    </span>
                    <span className="hidden sm:inline font-mono text-amber-800">
                      {t(lang, 'Hot', 'হট')} {dayGroup.agg.hotPctVsField.toFixed(1)}%
                    </span>
                    <span className="font-mono font-semibold text-emerald-700">
                      {t(lang, 'Net', 'নিট')} {dayGroup.agg.totalNetMt.toFixed(2)}
                    </span>
                    <span className="hidden md:inline font-mono text-[11px] text-slate-500">
                      {formatDurationHHMM(dayGroup.agg.totalDurationMin)} hr
                    </span>
                  </div>

                  {canEdit && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openNewHeat(dayGroup.date);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-white hover:bg-slate-900 hover:text-white text-slate-800 border border-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0 no-print"
                      title={t(lang, `Add heat on ${dayGroup.date}`, `${dayGroup.date}-এ হিট যোগ করুন`)}
                    >
                      <Plus className="w-3 h-3" />
                      <span>{t(lang, 'Heat', 'হিট')}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Expanded Day Contents: Day Metrics Strip + Shift-grouped Heats Table + Day Total */}
              {expanded && (
                <div className="border-t border-slate-200">
                  <div className="px-3 sm:px-5 py-1.5 bg-slate-50/50 border-b border-slate-100 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                    <span>
                      <strong>{t(lang, 'Production', 'উৎপাদন')}:</strong>{' '}
                      <span className="font-mono text-slate-900">
                        {Math.round(dayGroup.agg.totalWeightKg).toLocaleString()} kg
                      </span>
                    </span>
                    <span>
                      <strong>{t(lang, 'Field / Hot', 'মাঠে / হট')}:</strong>{' '}
                      <span className="font-mono text-slate-900">
                        {dayGroup.agg.totalFieldPcs} / {dayGroup.agg.totalHotPcs} pc
                      </span>
                    </span>
                    <span>
                      <strong>{t(lang, 'Units', 'ইউনিট')}:</strong>{' '}
                      <span className="font-mono text-slate-900">
                        {Math.round(dayGroup.agg.totalUnitsKwh).toLocaleString()} kWh (
                        {dayGroup.agg.avgElecKwhPerMt.toFixed(1)}/MT)
                      </span>
                    </span>
                    <span>
                      <strong>{t(lang, 'Chem', 'কেমিক্যাল')}:</strong>{' '}
                      <span className="font-mono text-slate-900">
                        {dayGroup.agg.totalChemKg.toFixed(1)} kg ({dayGroup.agg.avgChemGPerKg.toFixed(2)} g/kg)
                      </span>
                    </span>
                    <span>
                      <strong>{t(lang, 'Avg Rate', 'গড় হার')}:</strong>{' '}
                      <span className="font-mono text-slate-900">
                        {dayGroup.agg.avgRateMtPerHr.toFixed(2)} MT/hr
                      </span>
                    </span>
                  </div>

                  <div className="overflow-x-auto custom-scrollbar">
                    <table className="w-full text-left border-collapse text-xs tabular-nums">
                      <thead>
                        <tr className="bg-slate-900 text-slate-100 whitespace-nowrap">
                          {showAllColumns && (
                            <th className="py-2 px-2.5 sm:px-3 font-semibold">{t(lang, 'Date', 'তারিখ')}</th>
                          )}
                          <th className="py-2 px-2.5 sm:px-3 font-semibold">{t(lang, '#', 'নং')}</th>
                          <th className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2 px-2.5 font-semibold`}>
                            {t(lang, 'Time', 'সময়')}
                          </th>
                          {showAllColumns && (
                            <>
                              <th className="py-2 px-2.5 font-medium">{t(lang, 'Shift', 'শিফট')}</th>
                              <th className="py-2 px-2.5 font-medium">{t(lang, 'Start', 'শুরু')}</th>
                              <th className="py-2 px-2.5 font-medium">{t(lang, 'End', 'শেষ')}</th>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Min', 'মিনিট')}</th>
                            </>
                          )}
                          <th className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2 px-2.5 font-medium text-right`}>
                            {t(lang, 'Hrs', 'ঘণ্টা')}
                          </th>
                          <th className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2 px-2.5 font-medium text-right`}>
                            {t(lang, 'Field', 'মাঠে')}
                          </th>
                          <th className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2 px-2.5 font-medium text-right`}>
                            {t(lang, 'Hot Pcs', 'হট পিস')}
                          </th>
                          {showAllColumns && (
                            <>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Total Pcs', 'মোট পিস')}</th>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Total kg', 'মোট কেজি')}</th>
                            </>
                          )}
                          <th className="py-2 px-2 font-medium text-right">{t(lang, 'MT', 'টন')}</th>
                          {showAllColumns && (
                            <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Avg kg/pc', 'গড় কেজি')}</th>
                          )}
                          <th className="py-2 px-2 font-medium text-right">{t(lang, 'Hot %', 'হট %')}</th>
                          {showAllColumns && (
                            <>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Hot % (Tot)', 'হট % (মোট)')}</th>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Hot Wt kg', 'হট ওজন কেজি')}</th>
                            </>
                          )}
                          <th className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2 px-2.5 font-medium text-right`}>
                            {t(lang, 'Rate', 'হার')}
                          </th>
                          {showAllColumns && (
                            <>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Rate kg/min', 'হার কেজি/মি')}</th>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Loss kg', 'লস কেজি')}</th>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Loss MT', 'লস টন')}</th>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Net kg', 'নিট কেজি')}</th>
                            </>
                          )}
                          <th className="py-2 px-2 font-medium text-right">{t(lang, 'Net MT', 'নিট')}</th>
                          {showAllColumns && (
                            <>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'kWh/MT', 'বিদ্যুৎ')}</th>
                              <th className="py-2 px-2.5 font-medium text-right">{t(lang, 'Chem g/kg', 'কেমিক্যাল')}</th>
                            </>
                          )}
                          {canEdit && (
                            <th className="py-2 px-2 sm:px-3 font-medium text-right no-print">
                              {t(lang, 'Act', 'অ্যাকশন')}
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 whitespace-nowrap">
                        {dayGroup.shiftGroups.map((shiftGroup) => (
                          <FragmentRows
                            key={`${dayGroup.date}-${shiftGroup.shiftName}`}
                            shiftHeader={
                              <tr className="bg-amber-50/60 border-y border-slate-200">
                                <td colSpan={colSpanAll} className="py-1.5 px-2.5 sm:px-3">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <div className="flex items-center gap-2">
                                      <span className="font-bold text-slate-900">
                                        {getShiftLabel(shiftGroup.shiftName, lang)}
                                      </span>
                                      <span className="text-slate-300" aria-hidden="true">·</span>
                                      <span className="text-slate-600 tabular-nums">
                                        {shiftGroup.agg.count} {t(lang, 'heats', 'হিট')}
                                      </span>
                                      <span className="text-slate-300" aria-hidden="true">·</span>
                                      <span className="font-mono text-slate-600 tabular-nums">
                                        {formatDurationHHMM(shiftGroup.agg.totalDurationMin)} hr
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-3 tabular-nums">
                                      <span className="font-mono font-semibold text-slate-900">
                                        {shiftGroup.agg.totalMt.toFixed(2)} MT
                                      </span>
                                      <span className="hidden sm:inline font-mono text-amber-800">
                                        {t(lang, 'Hot', 'হট')} {shiftGroup.agg.hotPctVsField.toFixed(1)}%
                                      </span>
                                      <span className="font-mono font-semibold text-emerald-700">
                                        {t(lang, 'Net', 'নিট')} {shiftGroup.agg.totalNetMt.toFixed(2)} MT
                                      </span>
                                      {canEdit && (
                                        <button
                                          type="button"
                                          onClick={() => openNewHeat(dayGroup.date, shiftGroup.shiftName)}
                                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-white hover:bg-slate-900 hover:text-white text-slate-700 border border-slate-300 transition-colors cursor-pointer no-print"
                                          title={t(
                                            lang,
                                            `Add heat to ${getShiftLabel(shiftGroup.shiftName, lang)}`,
                                            `${getShiftLabel(shiftGroup.shiftName, lang)}-এ হিট যোগ করুন`,
                                          )}
                                        >
                                          <Plus className="w-2.5 h-2.5" />
                                          <span>{t(lang, 'Add', 'যোগ')}</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            }
                            rows={shiftGroup.rows.map(({ heat: h, metrics: m }) => {
                              const isInspected = inspectedHeat?.id === h.id;
                              return (
                                <tr
                                  key={h.id}
                                  onClick={() => setInspectorHeatId(h.id)}
                                  className={`cursor-pointer transition-colors ${
                                    isInspected ? 'bg-amber-50/70' : 'hover:bg-slate-50/80'
                                  }`}
                                >
                                  {showAllColumns && (
                                    <td className="py-2 px-2.5 sm:px-3 font-mono text-slate-600">
                                      {h.heatDate}
                                    </td>
                                  )}
                                  <td className="py-2 px-2.5 sm:px-3 font-mono font-semibold text-slate-900">
                                    #{h.heatNumber}
                                    <span className="md:hidden ml-1.5 text-[10px] font-normal text-slate-500">
                                      {h.startTime}–{h.endTime}
                                    </span>
                                  </td>
                                  <td className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2 px-2.5 font-mono text-slate-600`}>
                                    {h.startTime} – {h.endTime}
                                  </td>
                                  {showAllColumns && (
                                    <>
                                      <td className="py-2 px-2.5 text-slate-700">
                                        {getShiftLabel(h.shiftName, lang)}
                                      </td>
                                      <td className="py-2 px-2.5 font-mono text-slate-600">{h.startTime}</td>
                                      <td className="py-2 px-2.5 font-mono text-slate-600">{h.endTime}</td>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-700">
                                        {h.durationMin}
                                      </td>
                                    </>
                                  )}
                                  <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2 px-2.5 text-right font-mono tabular-nums text-slate-700`}>
                                    {m.durationHrs.toFixed(2)}
                                  </td>
                                  <td className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2 px-2.5 text-right font-mono tabular-nums text-slate-800`}>
                                    {h.fieldPcs}
                                  </td>
                                  <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2 px-2.5 text-right font-mono tabular-nums text-orange-700 font-medium`}>
                                    {h.hotChargingPcs}
                                  </td>
                                  {showAllColumns && (
                                    <>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-900 font-medium">
                                        {m.totalPcs}
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-900">
                                        {h.totalWeightKg.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                                      </td>
                                    </>
                                  )}
                                  <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                                    {m.totalMt.toFixed(2)}
                                  </td>
                                  {showAllColumns && (
                                    <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-600">
                                      {m.avgWeightPerPcKg.toFixed(2)}
                                    </td>
                                  )}
                                  <td className="py-2 px-2 text-right font-mono tabular-nums text-amber-800">
                                    {m.hotPctVsField.toFixed(1)}%
                                  </td>
                                  {showAllColumns && (
                                    <>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-600">
                                        {m.hotPctVsTotal.toFixed(2)}%
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-orange-700">
                                        {Math.round(m.hotWeightKg).toLocaleString()}
                                      </td>
                                    </>
                                  )}
                                  <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2 px-2.5 text-right font-mono tabular-nums text-slate-800`}>
                                    {m.rateMtPerHr.toFixed(2)}
                                  </td>
                                  {showAllColumns && (
                                    <>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-600">
                                        {m.rateKgPerMin.toFixed(2)}
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-600">
                                        {m.burningLossKg.toFixed(2)}
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-600">
                                        {m.burningLossMt.toFixed(3)}
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-800">
                                        {m.netWeightKg.toLocaleString(undefined, {
                                          minimumFractionDigits: 2,
                                          maximumFractionDigits: 2,
                                        })}
                                      </td>
                                    </>
                                  )}
                                  <td className="py-2 px-2 text-right font-mono tabular-nums font-medium text-emerald-700">
                                    {m.netWeightMt.toFixed(2)}
                                  </td>
                                  {showAllColumns && (
                                    <>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-700">
                                        {m.effectiveKwhPerMt.toFixed(2)}
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-700">
                                        {m.effectiveChemGPerKg.toFixed(2)}
                                      </td>
                                    </>
                                  )}
                                  {canEdit && (
                                    <td
                                      className="py-2 px-2 sm:px-3 text-right no-print"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      {deleteTargetId === h.id ? (
                                        <span className="inline-flex items-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => void handleDelete(h.id)}
                                            className="px-2 py-0.5 text-[11px] bg-red-600 text-white rounded hover:bg-red-700 cursor-pointer"
                                          >
                                            {t(lang, 'Yes', 'হ্যাঁ')}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setDeleteTargetId(null)}
                                            className="px-2 py-0.5 text-[11px] bg-slate-200 text-slate-700 rounded hover:bg-slate-300 cursor-pointer"
                                          >
                                            {t(lang, 'No', 'না')}
                                          </button>
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-2">
                                          <button
                                            type="button"
                                            onClick={() => openEditHeat(h)}
                                            className="text-slate-500 hover:text-slate-900 cursor-pointer"
                                            aria-label="Edit heat"
                                          >
                                            <Pencil className="w-3.5 h-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setDeleteTargetId(h.id)}
                                            className="text-red-500 hover:text-red-700 cursor-pointer"
                                            aria-label="Delete heat"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </span>
                                      )}
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          />
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-900 text-white font-semibold whitespace-nowrap">
                          {showAllColumns && <td className="py-2 px-2.5 sm:px-3 font-mono">{dayGroup.date}</td>}
                          <td className="py-2 px-2.5 sm:px-3">
                            {dayGroup.agg.count} {t(lang, 'Day Total', 'দিনের মোট')}
                          </td>
                          <td className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2 px-2.5 text-slate-300 font-mono`}>
                            {dayGroup.shiftGroups.length} {t(lang, 'shifts', 'শিফট')}
                          </td>
                          {showAllColumns && (
                            <>
                              <td className="py-2 px-2.5" />
                              <td className="py-2 px-2.5" />
                              <td className="py-2 px-2.5" />
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.totalDurationMin}
                              </td>
                            </>
                          )}
                          <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2 px-2.5 text-right font-mono tabular-nums`}>
                            {dayGroup.agg.totalDurationHrs.toFixed(2)}
                          </td>
                          <td className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2 px-2.5 text-right font-mono tabular-nums`}>
                            {dayGroup.agg.totalFieldPcs}
                          </td>
                          <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2 px-2.5 text-right font-mono tabular-nums`}>
                            {dayGroup.agg.totalHotPcs}
                          </td>
                          {showAllColumns && (
                            <>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.totalPcs}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.totalWeightKg.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                              </td>
                            </>
                          )}
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {dayGroup.agg.totalMt.toFixed(2)}
                          </td>
                          {showAllColumns && (
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                              {dayGroup.agg.avgWeightPerPcKg.toFixed(2)}
                            </td>
                          )}
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {dayGroup.agg.hotPctVsField.toFixed(1)}%
                          </td>
                          {showAllColumns && (
                            <>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.hotPctVsTotal.toFixed(2)}%
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {Math.round(dayGroup.agg.totalHotWeightKg).toLocaleString()}
                              </td>
                            </>
                          )}
                          <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2 px-2.5 text-right font-mono tabular-nums`}>
                            {dayGroup.agg.avgRateMtPerHr.toFixed(2)}
                          </td>
                          {showAllColumns && (
                            <>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.avgRateKgPerMin.toFixed(2)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.totalLossKg.toFixed(2)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.totalLossMt.toFixed(3)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.totalNetKg.toLocaleString(undefined, {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </td>
                            </>
                          )}
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-emerald-300">
                            {dayGroup.agg.totalNetMt.toFixed(2)}
                          </td>
                          {showAllColumns && (
                            <>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.avgElecKwhPerMt.toFixed(2)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.avgChemGPerKg.toFixed(2)}
                              </td>
                            </>
                          )}
                          {canEdit && <td className="py-2 px-2 sm:px-3 no-print" />}
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}
            </section>
          );
        })}

        {dayGroups.length === 0 && (
          <div className="py-10 px-4 text-center space-y-3">
            <div className="text-xs text-slate-500">
              {dateFilter !== 'all'
                ? t(
                    lang,
                    `No furnace heat records found for ${dateFilter}.`,
                    `${dateFilter} তারিখে কোনো ফার্নেস হিট পাওয়া যায়নি।`,
                  )
                : t(lang, 'No furnace heat records match this filter.', 'কোনো ফার্নেস হিট পাওয়া যায়নি।')}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 no-print">
              {(dateFilter !== 'all' || shiftFilter !== 'all' || searchQuery.trim() !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFilter('all');
                    setShiftFilter('all');
                    setSearchQuery('');
                  }}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {t(lang, 'Show All Dates', 'সব তারিখ দেখুন')}
                </button>
              )}
              {canEdit && dateFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => openNewHeat(dateFilter)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t(lang, `Add Heat for ${dateFilter}`, `${dateFilter}-এ হিট যোগ করুন`)}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {dayGroups.length > 1 && (
          <div className="px-3 sm:px-5 py-2.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 text-xs font-semibold tabular-nums">
            <span>
              {t(lang, `All Days (${dayGroups.length})`, `সব দিন (${dayGroups.length})`)} · {agg.count}{' '}
              {t(lang, 'heats', 'হিট')}
            </span>
            <div className="flex flex-wrap items-center gap-4 font-mono">
              <span>{agg.totalMt.toFixed(2)} MT</span>
              <span className="text-amber-300">{t(lang, 'Hot', 'হট')} {agg.hotPctVsField.toFixed(1)}%</span>
              <span className="text-emerald-300">{t(lang, 'Net', 'নিট')} {agg.totalNetMt.toFixed(2)} MT</span>
            </div>
          </div>
        )}
      </div>

      {/* Key Findings & Boss Verification */}
      {latestHeat && (() => {
        const lm = calculateSteelHeat(latestHeat);
        const peakHeat = filteredHeats.reduce((best, curr) =>
          calculateSteelHeat(curr).hotPctVsField > calculateSteelHeat(best).hotPctVsField
            ? curr
            : best,
        );
        const peakM = calculateSteelHeat(peakHeat);
        return (
          <details className="group">
            <summary className="px-3 sm:px-5 py-2.5 text-xs font-semibold text-slate-700 cursor-pointer list-none select-none flex items-center justify-between hover:bg-slate-50">
              <span>
                {t(
                  lang,
                  'Key Findings & Verification Notes',
                  'মূল পর্যবেক্ষণ ও হিসাব যাচাই',
                )}
              </span>
              <span className="text-xs font-normal text-slate-400 group-open:hidden">
                {t(lang, 'Show notes', 'নোট দেখুন')}
              </span>
            </summary>
            <ul className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-2 text-xs text-slate-700 leading-relaxed list-disc pl-9">
              <li className="tabular-nums">
                {t(
                  lang,
                  `Heat #${latestHeat.heatNumber} Weight Check: Total production ${latestHeat.totalWeightKg.toLocaleString()} kg = ${formatTonKg(
                    latestHeat.totalWeightKg,
                    'en',
                  )} (${lm.totalMt.toFixed(3)} MT), avg ${lm.avgWeightPerPcKg.toFixed(
                    2,
                  )} kg/pc across ${latestHeat.fieldPcs} field pcs.`,
                  `হিট #${latestHeat.heatNumber} ওজন যাচাই: মোট উৎপাদন ${latestHeat.totalWeightKg.toLocaleString()} কেজি = ${formatTonKg(
                    latestHeat.totalWeightKg,
                    'bn',
                  )} (${lm.totalMt.toFixed(3)} MT), মাঠে ${latestHeat.fieldPcs} পিস বিলেটের গড় ওজন ${lm.avgWeightPerPcKg.toFixed(
                    2,
                  )} কেজি/পিস।`,
                )}
              </li>
              <li className="tabular-nums">
                {t(
                  lang,
                  `Hot Charging % Comparison: Heat #${latestHeat.heatNumber} has ${latestHeat.hotChargingPcs} hot charging pcs — ${lm.hotPctVsField.toFixed(
                    2,
                  )}% vs ${latestHeat.fieldPcs} field pcs and ${lm.hotPctVsTotal.toFixed(
                    2,
                  )}% vs ${lm.totalPcs} total pcs (${Math.round(lm.hotWeightKg).toLocaleString()} kg). Highest: Heat #${peakHeat.heatNumber} at ${peakM.hotPctVsField.toFixed(2)}% vs field.`,
                  `হট চার্জিং % তুলনা: হিট #${latestHeat.heatNumber}-এ ${latestHeat.hotChargingPcs} পিস হট চার্জিং — মাঠের ${latestHeat.fieldPcs} পিসের তুলনায় ${lm.hotPctVsField.toFixed(
                    2,
                  )}% এবং মোট ${lm.totalPcs} পিসের তুলনায় ${lm.hotPctVsTotal.toFixed(
                    2,
                  )}% (হট চার্জিং ওজন ${Math.round(lm.hotWeightKg).toLocaleString()} কেজি)। হিট #${peakHeat.heatNumber}-এ সর্বোচ্চ ${peakM.hotPctVsField.toFixed(2)}% (বনাম মাঠ)।`,
                )}
              </li>
              <li className="tabular-nums">
                {t(
                  lang,
                  `Production Rate: Heat #${latestHeat.heatNumber} ran ${latestHeat.durationMin} min (${lm.durationHrs.toFixed(
                    2,
                  )} hrs) at ${lm.rateMtPerHr.toFixed(2)} MT/hr (${lm.rateKgPerMin.toFixed(
                    2,
                  )} kg/min). Overall average rate: ${agg.avgRateMtPerHr.toFixed(2)} MT/hr (${agg.avgRateKgPerMin.toFixed(2)} kg/min).`,
                  `সময়ভিত্তিক উৎপাদন হার: হিট #${latestHeat.heatNumber}-এ ${latestHeat.durationMin} মিনিটে (${lm.durationHrs.toFixed(
                    2,
                  )} ঘণ্টা) উৎপাদন হার ${lm.rateMtPerHr.toFixed(2)} টন/ঘণ্টা (${lm.rateKgPerMin.toFixed(
                    2,
                  )} কেজি/মিনিট)। সব হিটের গড় হার ${agg.avgRateMtPerHr.toFixed(2)} টন/ঘণ্টা।`,
                )}
              </li>
              <li className="tabular-nums">
                {t(
                  lang,
                  `${latestHeat.burningLossPct.toFixed(1)}% Burning Loss: Heat #${latestHeat.heatNumber} loss ${lm.burningLossKg.toFixed(
                    2,
                  )} kg (${lm.burningLossMt.toFixed(3)} MT), net weight ${lm.netWeightKg.toLocaleString(
                    undefined,
                    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                  )} kg (${lm.netWeightMt.toFixed(3)} MT). Total loss across ${agg.count} heats: ${agg.totalLossKg.toFixed(
                    2,
                  )} kg (${agg.totalLossMt.toFixed(3)} MT).`,
                  `${latestHeat.burningLossPct.toFixed(1)}% বার্নিং লস হিসাব: হিট #${latestHeat.heatNumber}-এ লস ${lm.burningLossKg.toFixed(
                    2,
                  )} কেজি (${lm.burningLossMt.toFixed(3)} MT) বাদে নিট ওজন ${lm.netWeightKg.toLocaleString(
                    undefined,
                    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                  )} কেজি (${lm.netWeightMt.toFixed(3)} MT)। ${agg.count} হিটে মোট লস ${agg.totalLossKg.toFixed(
                    2,
                  )} কেজি (${agg.totalLossMt.toFixed(3)} MT)।`,
                )}
              </li>
              </ul>
            </details>
          );
        })()}

      {/* Add / Edit Heat Modal — Complete 22-Field Furnace Form */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-xl">
            <div className="px-4 sm:px-6 py-3 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between gap-4 sticky top-0 z-10">
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold truncate">
                  {form.id === null
                    ? t(lang, 'New Furnace Heat Entry (22 Fields)', '১. নতুন হিট ডেটা এন্ট্রি ফর্ম')
                    : t(lang, `Edit Heat #${form.heatNumber}`, `হিট #${form.heatNumber} এডিট`)}
                </h2>
                <p className="text-[11px] text-slate-300 truncate">
                  {t(
                    lang,
                    'Day, duration, avg billet weight, kWh/MT & chem g/kg auto-calculate live.',
                    'বার, মোট সময়, গড় বিলেট ওজন, ইউনিট/টন ও কেমিক্যাল গ্রাম/কেজি অটো হিসাব হয়।',
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-300 hover:text-white cursor-pointer shrink-0"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-4 sm:p-5 space-y-4">
              {/* Two-column layout matching furnace sheet entry order */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5">
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Date', 'তারিখ')}
                  </label>
                  <input
                    type="date"
                    required
                    value={form.heatDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Field (pcs)', 'মাঠে (পিস)')}
                  </label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={form.fieldPcs}
                    onChange={(e) => setForm({ ...form, fieldPcs: Number(e.target.value) || 0 })}
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-sky-50/40"
                  />
                </div>

                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Day', 'বার')}
                  </label>
                  <select
                    value={form.dayBn}
                    onChange={(e) => setForm({ ...form, dayBn: e.target.value })}
                    className="col-span-7 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    {BANGLA_DAYS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Production (kg)', 'উৎপাদন (কেজি)')}
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    step="0.01"
                    value={form.totalWeightKg}
                    onChange={(e) =>
                      setForm({ ...form, totalWeightKg: Number(e.target.value) || 0 })
                    }
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-sky-50/40"
                  />
                </div>

                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Shift', 'শিফট')}
                  </label>
                  {customShiftMode ? (
                    <div className="col-span-7 flex items-center gap-1">
                      <input
                        type="text"
                        required
                        maxLength={40}
                        placeholder={t(lang, 'e.g. Shift C', 'যেমন: শিফট সি')}
                        value={form.shiftName}
                        onChange={(e) => setForm({ ...form, shiftName: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setCustomShiftMode(false);
                          setForm({ ...form, shiftName: 'Day Shift' });
                        }}
                        className="px-2 py-1.5 text-[11px] border border-slate-300 rounded-md bg-slate-50 text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                        title={t(lang, 'Choose preset', 'তালিকা থেকে নিন')}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <select
                      value={form.shiftName}
                      onChange={(e) => {
                        if (e.target.value === '__custom__') {
                          setCustomShiftMode(true);
                          setForm({ ...form, shiftName: '' });
                        } else {
                          setForm({ ...form, shiftName: e.target.value as ShiftName });
                        }
                      }}
                      className="col-span-7 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                    >
                      {STANDARD_SHIFTS.map((s) => (
                        <option key={s} value={s}>
                          {getShiftLabel(s, lang)}
                        </option>
                      ))}
                      <option value="__custom__">
                        {t(lang, 'Other / Custom...', 'অন্যান্য শিফট...')}
                      </option>
                    </select>
                  )}
                </div>
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Units (kWh)', 'ইউনিট (মোট)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.electricityUnitsTotal}
                    onChange={(e) =>
                      setForm({ ...form, electricityUnitsTotal: Number(e.target.value) || 0 })
                    }
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-sky-50/40"
                  />
                </div>

                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Heat #', 'হিট নং')}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="13"
                    value={form.heatNumber}
                    onChange={(e) => setForm({ ...form, heatNumber: e.target.value })}
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono text-right border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Chemical (kg)', 'কেমিক্যাল (কেজি)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.chemicalKgTotal}
                    onChange={(e) =>
                      setForm({ ...form, chemicalKgTotal: Number(e.target.value) || 0 })
                    }
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-sky-50/40"
                  />
                </div>

                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Patching Life', 'প্যাচিং লাইফ')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={form.patchingLife}
                    onChange={(e) =>
                      setForm({ ...form, patchingLife: Number(e.target.value) || 0 })
                    }
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Mal Loss (kg)', 'মাল লস')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.malLossKg}
                    onChange={(e) => setForm({ ...form, malLossKg: Number(e.target.value) || 0 })}
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-white"
                  />
                </div>

                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Heat Start', 'হিট শুরু')}
                  </label>
                  <input
                    type="time"
                    required
                    value={toPickerHHMM(form.startTime, '06:00')}
                    onChange={(e) => handleTimeChange('startTime', e.target.value)}
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Ladle Return', 'লেডেল ফেরত')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.ladleReturnKg}
                    onChange={(e) =>
                      setForm({ ...form, ladleReturnKg: Number(e.target.value) || 0 })
                    }
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-white"
                  />
                </div>

                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Heat End', 'হিট শেষ')}
                  </label>
                  <input
                    type="time"
                    required
                    value={toPickerHHMM(form.endTime, '08:20')}
                    onChange={(e) => handleTimeChange('endTime', e.target.value)}
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Load (KW)', 'লোড (KW)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={form.loadKw}
                    onChange={(e) => setForm({ ...form, loadKw: Number(e.target.value) || 0 })}
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-white"
                  />
                </div>

                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Billet (ft)', 'বিলেট (ফুট)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={form.billetFt}
                    onChange={(e) => setForm({ ...form, billetFt: Number(e.target.value) || 0 })}
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Remarks', 'মন্তব্য')}
                  </label>
                  <input
                    type="text"
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    placeholder={t(lang, 'e.g. 01 no casting', 'যেমন: ০১নং কাস্টিং')}
                    className="col-span-7 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                  />
                </div>

                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Hot Charging', 'হট চার্জিং (পিস)')}
                  </label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={form.hotChargingPcs}
                    onChange={(e) =>
                      setForm({ ...form, hotChargingPcs: Number(e.target.value) || 0 })
                    }
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Supervisor', 'সুপারভাইজার')}
                  </label>
                  <input
                    type="text"
                    value={form.supervisor}
                    onChange={(e) => setForm({ ...form, supervisor: e.target.value })}
                    placeholder={t(lang, 'Supervisor name', 'সুপারভাইজারের নাম')}
                    className="col-span-7 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                  />
                </div>

                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Burning Loss %', 'বার্নিং লস (%)')}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    value={form.burningLossPct}
                    onChange={(e) =>
                      setForm({ ...form, burningLossPct: Number(e.target.value) || 0 })
                    }
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div className="grid grid-cols-12 items-center gap-2">
                  <label className="col-span-5 text-xs font-medium text-slate-700">
                    {t(lang, 'Duration (min)', 'সময় (মিনিট)')}
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={form.durationMin}
                    onChange={(e) =>
                      setForm({ ...form, durationMin: Number(e.target.value) || 0 })
                    }
                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-md bg-slate-50"
                  />
                </div>
              </div>

              {/* Auto-Calculated Preview (Read-Only) */}
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="px-3 py-1.5 bg-slate-100 text-[11px] font-bold text-slate-800 border-b border-slate-200">
                  {t(
                    lang,
                    'Auto-Calculated Preview (Read-Only)',
                    'অটো-ক্যালকুলেটেড প্রিভিউ (রিড-অনলি)',
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-slate-200 text-xs tabular-nums">
                  <div className="bg-white px-3 py-2 text-center">
                    <div className="text-[11px] text-slate-500">
                      {t(lang, 'Total Time', 'মোট সময়')}
                    </div>
                    <div className="font-mono text-sm font-bold text-slate-900 mt-0.5">
                      {formatDurationHHMM(form.durationMin)}
                    </div>
                  </div>
                  <div className="bg-white px-3 py-2 text-center">
                    <div className="text-[11px] text-slate-500">
                      {t(lang, 'Avg Billet (kg)', 'গড় বিলেট ওজন')}
                    </div>
                    <div className="font-mono text-sm font-bold text-slate-900 mt-0.5">
                      {previewMetrics.avgWeightPerPcKg.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-white px-3 py-2 text-center">
                    <div className="text-[11px] text-slate-500">
                      {t(lang, 'Avg Unit (kWh/MT)', 'এভারেজ ইউনিট (টন)')}
                    </div>
                    <div className="font-mono text-sm font-bold text-sky-700 mt-0.5">
                      {previewMetrics.effectiveKwhPerMt.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-white px-3 py-2 text-center">
                    <div className="text-[11px] text-slate-500">
                      {t(lang, 'Avg Chem (g/kg)', 'কেমিক্যাল (গ্রাম/কেজি)')}
                    </div>
                    <div className="font-mono text-sm font-bold text-amber-800 mt-0.5">
                      {previewMetrics.effectiveChemGPerKg.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-slate-50/70 px-3 py-1.5 text-center">
                    <div className="text-[10px] text-slate-500">{t(lang, 'Hot % (Field)', 'হট % (মাঠ)')}</div>
                    <div className="font-mono text-xs font-semibold text-orange-700">
                      {previewMetrics.hotPctVsField.toFixed(2)}%
                    </div>
                  </div>
                  <div className="bg-slate-50/70 px-3 py-1.5 text-center">
                    <div className="text-[10px] text-slate-500">{t(lang, 'Rate MT/hr', 'হার MT/hr')}</div>
                    <div className="font-mono text-xs font-semibold text-slate-900">
                      {previewMetrics.rateMtPerHr.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-slate-50/70 px-3 py-1.5 text-center">
                    <div className="text-[10px] text-slate-500">{t(lang, 'Burn Loss (kg)', 'বার্নিং লস')}</div>
                    <div className="font-mono text-xs font-semibold text-red-700">
                      {previewMetrics.burningLossKg.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-slate-50/70 px-3 py-1.5 text-center">
                    <div className="text-[10px] text-slate-500">{t(lang, 'Net Output', 'নিট আউটপুট')}</div>
                    <div className="font-mono text-xs font-semibold text-emerald-700">
                      {previewMetrics.netWeightMt.toFixed(3)} MT
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  {t(lang, 'Cancel', 'বাতিল')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-orange-700 hover:bg-orange-800 disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {saving
                    ? t(lang, 'Saving...', 'সংরক্ষণ হচ্ছে...')
                    : t(lang, 'Save Heat', 'হিট সেভ করুন')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function FragmentRows({
  shiftHeader,
  rows,
}: {
  shiftHeader: ReactNode;
  rows: ReactNode;
}) {
  return (
    <>
      {shiftHeader}
      {rows}
    </>
  );
}
