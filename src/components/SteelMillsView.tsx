import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  HelpCircle,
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
import {
  deleteSteelHeatDual,
  importSteelHeatsDual,
  saveSteelHeatDual,
} from '../lib/dualDb.ts';
import { ReportCommentsSection, ReportPrintHeader, triggerReportPrint } from './ReportPrintLayout.tsx';

interface SteelMillsViewProps {
  lang: PortalLang;
  heats: SteelHeatRecord[];
  canEdit: boolean;
  preparedBy?: string;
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
  netWeightMode: boolean;
  netWeightTon: string;
  notes: string;
  supervisor: string;
}

interface SteelChartTooltipPayload {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
  payload?: {
    fullDate?: string;
    heats?: number;
    hotPct?: number;
  };
}

function SteelChartTooltip({
  active,
  payload,
  lang,
}: {
  active?: boolean;
  payload?: readonly SteelChartTooltipPayload[];
  lang: PortalLang;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm px-3 py-2 text-xs text-slate-800 tabular-nums min-w-[175px]">
      <div className="font-mono font-bold text-slate-900 pb-1 mb-1 border-b border-slate-100 flex items-center justify-between gap-3">
        <span>{row?.fullDate || ''}</span>
        {typeof row?.heats === 'number' && (
          <span className="text-[11px] font-sans font-medium text-slate-500">
            {row.heats} {t(lang, 'heats', 'হিট')}
          </span>
        )}
      </div>
      <div className="space-y-1">
        {payload.map((item) => {
          const val = Number(item.value ?? 0);
          const isKwh = item.dataKey === 'kwhPerMt';
          return (
            <div key={String(item.dataKey)} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-slate-600">
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: item.color || '#64748b' }}
                />
                <span>{item.name}</span>
              </span>
              <span className="font-mono font-semibold text-slate-900">
                {isKwh ? val.toFixed(0) : val.toFixed(2)}{' '}
                <span className="text-[10px] font-normal text-slate-500">
                  {isKwh ? 'kWh/MT' : 'MT'}
                </span>
              </span>
            </div>
          );
        })}
        {typeof row?.hotPct === 'number' && (
          <div className="pt-1 mt-1 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>{t(lang, 'Hot Charging', 'হট চার্জিং')}</span>
            <span className="font-mono font-semibold text-amber-800">{row.hotPct.toFixed(1)}%</span>
          </div>
        )}
      </div>
    </div>
  );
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
    netWeightMode: false,
    netWeightTon: '',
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
  preparedBy,
  onRefresh,
}: SteelMillsViewProps) {
  const [shiftFilter, setShiftFilter] = useState<'all' | ShiftName>('all');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [startDateFilter, setStartDateFilter] = useState<string>('');
  const [endDateFilter, setEndDateFilter] = useState<string>('');
  const [directEntryMode, setDirectEntryMode] = useState(false);
  const [directTotalTon, setDirectTotalTon] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllColumns, setShowAllColumns] = useState(false);
  const [showChart, setShowChart] = useState(true);
  const [showGuide, setShowGuide] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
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
        if (startDateFilter && h.heatDate < startDateFilter) return false;
        if (endDateFilter && h.heatDate > endDateFilter) return false;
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
  }, [heats, dateFilter, startDateFilter, endDateFilter, shiftFilter, searchQuery]);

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

  const chartData = useMemo(
    () =>
      [...dayGroups].reverse().map((dg) => ({
        date: dg.date.slice(5),
        fullDate: dg.date,
        grossMt: Number(dg.agg.totalMt.toFixed(2)),
        netMt: Number(dg.agg.totalNetMt.toFixed(2)),
        kwhPerMt: Number(dg.agg.avgElecKwhPerMt.toFixed(1)),
        heats: dg.agg.count,
        hotPct: dg.agg.hotPctVsField,
      })),
    [dayGroups],
  );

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
      `Heats: ${agg.count} | Gross: ${agg.totalMt.toFixed(3)} MT (${Math.round(agg.totalWeightKg).toLocaleString()} kg) | Net: ${agg.totalNetMt.toFixed(3)} MT`,
      `Latest Heat #${latestHeat.heatNumber} (${latestHeat.heatDate}): ${latestHeat.totalWeightKg.toLocaleString()} kg (${lm.totalMt.toFixed(3)} MT) | Hot: ${latestHeat.hotChargingPcs} pcs (${lm.hotPctVsField.toFixed(2)}% vs field)`,
      `Rate: ${lm.rateMtPerHr.toFixed(2)} MT/hr | Energy: ${lm.effectiveKwhPerMt.toFixed(1)} kWh/MT | Loss (${latestHeat.burningLossPct}%): ${lm.burningLossKg.toFixed(2)} kg | Net: ${lm.netWeightKg.toFixed(2)} kg`,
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
      netWeightMode: false,
      netWeightTon: '',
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
      const { id: _ignored, ...rest } = form;
      const payload = {
        ...rest,
        dayBn: rest.dayBn || getBanglaDayName(rest.heatDate),
        electricityKwhPerMt: Number(previewMetrics.effectiveKwhPerMt.toFixed(2)),
        chemicalGPerKg: Number(previewMetrics.effectiveChemGPerKg.toFixed(2)),
      };
      const savedHeat = await saveSteelHeatDual(payload, isCreate ? null : form.id);
      await onRefresh();
      if (dateFilter !== 'all' && savedHeat.heatDate !== dateFilter) {
        setDateFilter('all');
      }
      if (shiftFilter !== 'all' && savedHeat.shiftName !== shiftFilter) {
        setShiftFilter('all');
      }
      if (searchQuery.trim() !== '') {
        setSearchQuery('');
      }
      if (savedHeat.heatDate) {
        setExpandedOverrides((prev) => ({ ...prev, [savedHeat.heatDate]: true }));
      }
      if (savedHeat.id) {
        setInspectorHeatId(savedHeat.id);
      }
      setModalOpen(false);
      setNotice(
        t(
          lang,
          'Furnace heat record saved.',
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
      await deleteSteelHeatDual(heatId);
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
      const data = await importSteelHeatsDual(parsedHeats);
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
    <div className="space-y-4">
      <ReportPrintHeader
        lang={lang}
        reportTitle={t(
          lang,
          'Steel Mill (15T Furnace) Production Report',
          'স্টিল মিল (১৫ টন ফার্নেস) প্রোডাকশন রিপোর্ট',
        )}
        reportSubtitle={t(
          lang,
          'Heat-by-Heat Melt Output, Hot Charging, Burning Loss & Energy Consumption',
          'হিট অনুযায়ী উৎপাদন, হট চার্জিং, বার্নিং লস ও বিদ্যুৎ ব্যবহারের প্রতিবেদন',
        )}
        scopeLabel={`${dateFilter === 'all' ? t(lang, 'All dates', 'সব তারিখ') : dateFilter}${
          shiftFilter !== 'all' ? ` · ${getShiftLabel(shiftFilter, lang)}` : ''
        }`}
        preparedBy={preparedBy}
        metaItems={[
          { label: t(lang, 'Heats', 'হিট'), value: String(agg.count) },
          { label: t(lang, 'Gross Output', 'মোট উৎপাদন'), value: `${agg.totalMt.toFixed(3)} MT` },
          { label: t(lang, 'Net Output', 'নিট উৎপাদন'), value: `${agg.totalNetMt.toFixed(3)} MT` },
          { label: t(lang, 'Hot %', 'হট %'), value: `${agg.hotPctVsField.toFixed(1)}%` },
        ]}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        onChange={(e) => void handleImportCsv(e)}
        className="hidden"
      />

      {/* Section 1: Header, Actions, & 5-KPI Executive Strip */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200 print-avoid-break">
        {/* Header Toolbar */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
              {t(lang, 'Steel Mill Operations (15T Furnace)', 'স্টিল মিল অপারেশনস (১৫ টন ফার্নেস)')}
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>
                {dateFilter === 'all' ? t(lang, 'All dates', 'সব তারিখ') : dateFilter}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {agg.count} {t(lang, 'heats', 'হিট')}
              </span>
              <span aria-hidden="true">·</span>
              <span>{agg.totalMt.toFixed(2)} MT</span>
              <span aria-hidden="true">·</span>
              <span>
                {t(lang, 'Hot charging', 'হট চার্জিং')} {agg.hotPctVsField.toFixed(1)}%
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                showGuide
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
              }`}
              title={t(lang, 'How metrics are calculated', 'হিসাব ও নির্দেশিকা দেখুন')}
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t(lang, 'Guide', 'নির্দেশিকা')}</span>
            </button>

            {heats.length > 0 && (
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

            {latestHeat && (
              <button
                type="button"
                onClick={() => void handleCopyBossSummary()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
                title={t(lang, 'Copy Summary Report', 'রিপোর্ট কপি করুন')}
              >
                {copiedSummary ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>
                  {copiedSummary ? t(lang, 'Copied', 'কপি হয়েছে') : t(lang, 'Copy Summary', 'সামারি কপি')}
                </span>
              </button>
            )}

            {filteredHeats.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => exportSteelHeatsCsv(filteredHeats)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer whitespace-nowrap"
                  title="Export CSV"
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
                        'Steel Mill (15T Furnace) Report',
                        'স্টিল মিল (১৫ টন ফার্নেস) রিপোর্ট',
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

            {canEdit && (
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
                  onClick={() => openNewHeat()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t(lang, 'Log Heat', 'নতুন হিট')}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Optional Clear Formula & Field Guide (prevents user confusion) */}
        {showGuide && (
          <div className="px-4 sm:px-6 py-3.5 bg-amber-50/50 text-xs text-slate-700 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
            <div>
              <div className="font-semibold text-slate-900">
                {t(lang, '1. Billets & Hot Charging', '১. বিলেট ও হট চার্জিং')}
              </div>
              <p className="mt-0.5 text-slate-600 leading-relaxed">
                {t(
                  lang,
                  'Field Pcs = total billets cast. Hot Charging % = (Hot Pcs ÷ Field Pcs) × 100.',
                  'মাঠ পিস = মোট উৎপাদিত বিলেট। হট চার্জিং % = (হট পিস ÷ মাঠ পিস) × ১০০।',
                )}
              </p>
            </div>
            <div>
              <div className="font-semibold text-slate-900">
                {t(lang, '2. Net Output & Loss', '২. নিট উৎপাদন ও লস')}
              </div>
              <p className="mt-0.5 text-slate-600 leading-relaxed">
                {t(
                  lang,
                  'Gross MT = Total kg ÷ 1000. Net MT = Gross minus Burning Loss % (default 1.5%).',
                  'মোট টন = কেজি ÷ ১০০০। বার্নিং লস % (সাধারণত ১.৫%) বাদ দিলে নিট উৎপাদন পাওয়া যায়।',
                )}
              </p>
            </div>
            <div>
              <div className="font-semibold text-slate-900">
                {t(lang, '3. Power & Chemical', '৩. বিদ্যুৎ ও কেমিক্যাল')}
              </div>
              <p className="mt-0.5 text-slate-600 leading-relaxed">
                {t(
                  lang,
                  'kWh/MT = Total Units ÷ Gross MT. Chemical (g/kg) = (Total Chem kg × 1000) ÷ Total kg.',
                  'প্রতি টন বিদ্যুৎ = মোট ইউনিট ÷ মোট টন। কেমিক্যাল (গ্রাম/কেজি) = (কেজি × ১০০০) ÷ উৎপাদন কেজি।',
                )}
              </p>
            </div>
            <div>
              <div className="font-semibold text-slate-900">
                {t(lang, '4. Inspect Any Heat', '৪. হিট বিস্তারিত দেখুন')}
              </div>
              <p className="mt-0.5 text-slate-600 leading-relaxed">
                {t(
                  lang,
                  'Click any date row to expand shifts, or click any heat row to inspect all 22 fields.',
                  'তারিখে ক্লিক করে শিফট খুলুন এবং যেকোনো হিটে ক্লিক করে ২২টি ফিল্ডের পূর্ণ হিসাব দেখুন।',
                )}
              </p>
            </div>
          </div>
        )}

        {!canEdit && (
          <div className="px-4 sm:px-6 py-2 text-xs text-slate-600 bg-slate-50">
            {t(
              lang,
              'View-only access. Contact an Admin if you need permission to log or edit furnace heats.',
              'শুধু দেখার অনুমতি। হিট যোগ বা এডিট করতে এডমিনের সাথে যোগাযোগ করুন।',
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

        {/* 5-KPI Executive Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-x divide-y lg:divide-y-0 divide-slate-200 bg-slate-50/40 tabular-nums">
          <div className="px-4 sm:px-5 py-3.5">
            <div className="text-xs font-semibold text-amber-800 truncate">
              {t(lang, 'Gross Output', 'মোট উৎপাদন')}
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold text-slate-900">
              {agg.totalMt.toFixed(3)}{' '}
              <span className="text-xs font-normal text-slate-500">MT</span>
            </div>
            <div className="mt-0.5 text-xs text-slate-500 truncate">
              {Math.round(agg.totalWeightKg).toLocaleString()} kg · {agg.count}{' '}
              {t(lang, 'heats', 'হিট')}
            </div>
          </div>

          <div className="px-4 sm:px-5 py-3.5">
            <div className="text-xs font-semibold text-emerald-800 truncate">
              {t(lang, 'Net After Loss', 'লস বাদে নিট')}
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold text-emerald-700">
              {agg.totalNetMt.toFixed(3)}{' '}
              <span className="text-xs font-normal text-slate-500">MT</span>
            </div>
            <div className="mt-0.5 text-xs text-slate-500 truncate">
              {t(lang, 'Loss', 'লস')}: {agg.totalLossMt.toFixed(3)} MT
            </div>
          </div>

          <div className="px-4 sm:px-5 py-3.5">
            <div className="text-xs font-semibold text-slate-700 truncate">
              {t(lang, 'Billets & Hot %', 'বিলেট ও হট %')}
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold text-amber-800">
              {agg.hotPctVsField.toFixed(1)}
              <span className="text-xs font-normal text-slate-500">%</span>
            </div>
            <div className="mt-0.5 text-xs text-slate-500 truncate">
              {agg.totalHotPcs.toLocaleString()} / {agg.totalFieldPcs.toLocaleString()} pc
            </div>
          </div>

          <div className="px-4 sm:px-5 py-3.5">
            <div className="text-xs font-semibold text-slate-700 truncate">
              {t(lang, 'Power Intensity', 'বিদ্যুৎ খরচ')}
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold text-slate-900">
              {agg.avgElecKwhPerMt > 0 ? agg.avgElecKwhPerMt.toFixed(0) : '—'}{' '}
              <span className="text-xs font-normal text-slate-500">kWh/MT</span>
            </div>
            <div className="mt-0.5 text-xs text-slate-500 truncate">
              {Math.round(agg.totalUnitsKwh).toLocaleString()} kWh ·{' '}
              {agg.avgLoadKw > 0 ? `${Math.round(agg.avgLoadKw)} kW` : '—'}
            </div>
          </div>

          <div className="col-span-2 sm:col-span-1 px-4 sm:px-5 py-3.5">
            <div className="text-xs font-semibold text-slate-700 truncate">
              {t(lang, 'Melt Rate & Chem', 'গলন হার ও কেমিক্যাল')}
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold text-slate-900">
              {agg.avgRateMtPerHr.toFixed(2)}{' '}
              <span className="text-xs font-normal text-slate-500">MT/hr</span>
            </div>
            <div className="mt-0.5 text-xs text-slate-500 truncate">
              {formatDurationHHMM(agg.totalDurationMin)} hr · {agg.avgChemGPerKg.toFixed(1)} g/kg
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Visual Production & Energy Trend Chart */}
      {showChart && chartData.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 print-avoid-break">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {t(lang, 'Daily Furnace Output & Energy Trend', 'দৈনিক ফার্নেস উৎপাদন ও বিদ্যুৎ ধারা')}
              </h2>
              <p className="text-xs text-slate-500">
                {t(
                  lang,
                  'Gross vs Net production (MT) and average power usage (kWh/MT) per date',
                  'প্রতিদিনের মোট বনাম নিট উৎপাদন (MT) এবং গড় বিদ্যুৎ ব্যবহার (kWh/MT)',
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
          <div className="h-[220px] sm:h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fontSize: 10, fill: '#475569' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fontSize: 10, fill: '#475569' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  content={(props) => (
                    <SteelChartTooltip
                      active={props.active}
                      payload={props.payload as readonly SteelChartTooltipPayload[] | undefined}
                      lang={lang}
                    />
                  )}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar
                  yAxisId="left"
                  dataKey="grossMt"
                  name={t(lang, 'Gross (MT)', 'মোট (MT)')}
                  fill="#F59E0B"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={30}
                />
                <Bar
                  yAxisId="left"
                  dataKey="netMt"
                  name={t(lang, 'Net (MT)', 'নিট (MT)')}
                  fill="#10B981"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={30}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="kwhPerMt"
                  name={t(lang, 'Power (kWh/MT)', 'বিদ্যুৎ (kWh/MT)')}
                  stroke="#0F172A"
                  strokeWidth={2}
                  dot={{ r: 2.5, fill: '#0F172A' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Section 3: Filter Bar, Heat Inspector & Grouped Logs */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
        {/* Filter & Search Toolbar */}
        <div className="px-4 sm:px-6 py-3 bg-slate-50/50 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 no-print">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-200/70 rounded-lg overflow-x-auto max-w-full">
              <button
                type="button"
                onClick={() => setShiftFilter('all')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  shiftFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t(lang, 'All Shifts', 'সব শিফট')}
              </button>
              {availableShifts.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setShiftFilter(mode)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    shiftFilter === mode
                      ? 'bg-white text-slate-900 shadow-xs'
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

            <div className="inline-flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2 py-1">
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
                aria-label={t(lang, 'Start date filter', 'শুরুর তারিখ')}
                title={t(lang, 'Start date filter', 'শুরুর তারিখ')}
                className="text-xs font-mono font-semibold text-slate-800 bg-transparent focus:outline-none py-0.5 cursor-pointer"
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
                aria-label={t(lang, 'End date filter', 'শেষ তারিখ')}
                title={t(lang, 'End date filter', 'শেষ তারিখ')}
                className="text-xs font-mono font-semibold text-slate-800 bg-transparent focus:outline-none py-0.5 cursor-pointer"
              />
              {(startDateFilter || endDateFilter || dateFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDateFilter('');
                    setEndDateFilter('');
                    setDateFilter('all');
                  }}
                  className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer ml-1"
                  title={t(lang, 'Clear date range filter', 'তারিখ সীমা মুছুন')}
                  aria-label="Clear date range filter"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={uniqueDates.includes(dateFilter) ? dateFilter : 'all'}
              onChange={(e) => {
                setDateFilter(e.target.value);
                if (e.target.value !== 'all') {
                  setStartDateFilter('');
                  setEndDateFilter('');
                }
              }}
              aria-label="Filter heats by recorded date"
              className="px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg focus:outline-none"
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
              className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                showAllColumns
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {showAllColumns
                ? t(lang, 'Standard Columns', 'সংক্ষিপ্ত কলাম')
                : t(lang, 'All 24 Columns', 'সব ২৪ কলাম')}
            </button>

            {dayGroups.length > 1 && (
              <button
                type="button"
                onClick={toggleExpandAllDays}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border bg-white border-slate-300 text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                {areAllDaysExpanded
                  ? t(lang, 'Collapse All', 'সব বন্ধ করুন')
                  : t(lang, 'Expand All', 'সব খুলুন')}
              </button>
            )}
          </div>

          <div className="relative w-full xl:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t(lang, 'Search date, heat #, supervisor...', 'তারিখ, হিট নং, সুপারভাইজার...')}
              className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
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

        {/* Selected Heat 22-Field Inspector (clearly labeled & cleanly grouped) */}
        {inspectedHeat && (() => {
          const im = calculateSteelHeat(inspectedHeat);
          const dayLabel = inspectedHeat.dayBn || getBanglaDayName(inspectedHeat.heatDate) || '—';
          const inspectedDayHeats = heats.filter((h) => h.heatDate === inspectedHeat.heatDate);
          const dayAgg = aggregateSteelHeats(inspectedDayHeats);

          const dailySummaryFields: Array<{ label: string; value: string }> = [
            { label: t(lang, 'Day Heats', 'দিনের মোট হিট'), value: String(dayAgg.count) },
            {
              label: t(lang, 'Day Output (kg)', 'দিনের উৎপাদন (কেজি)'),
              value: Math.round(dayAgg.totalWeightKg).toLocaleString(),
            },
            {
              label: t(lang, 'Total Power (kWh)', 'মোট ইউনিট (kWh)'),
              value: Math.round(dayAgg.totalUnitsKwh).toLocaleString(),
            },
            {
              label: t(lang, 'Avg Power (kWh/MT)', 'গড় বিদ্যুৎ (kWh/MT)'),
              value: dayAgg.avgElecKwhPerMt.toFixed(2),
            },
            {
              label: t(lang, 'Total Chemical (kg)', 'মোট কেমিক্যাল (কেজি)'),
              value: dayAgg.totalChemKg.toLocaleString(undefined, { maximumFractionDigits: 2 }),
            },
            {
              label: t(lang, 'Avg Chemical (g/kg)', 'গড় কেমিক্যাল (গ্রাম/কেজি)'),
              value: dayAgg.avgChemGPerKg.toFixed(2),
            },
            {
              label: t(lang, 'Total Billets (pcs)', 'মোট বিলেট (পিস)'),
              value: dayAgg.totalFieldPcs.toLocaleString(),
            },
            {
              label: t(lang, 'Total Melt Time', 'মোট সময়'),
              value: formatDurationHHMM(dayAgg.totalDurationMin),
            },
          ];

          const timingFields = [
            { label: t(lang, 'Heat #', 'হিট নং'), value: `#${inspectedHeat.heatNumber}` },
            { label: t(lang, 'Date & Day', 'তারিখ ও বার'), value: `${inspectedHeat.heatDate} (${dayLabel})` },
            { label: t(lang, 'Shift', 'শিফট'), value: getShiftLabel(inspectedHeat.shiftName, lang) },
            { label: t(lang, 'Time Window', 'সময়সীমা'), value: `${inspectedHeat.startTime} – ${inspectedHeat.endTime}` },
            { label: t(lang, 'Duration', 'মোট সময়'), value: `${formatDurationHHMM(inspectedHeat.durationMin)} (${inspectedHeat.durationMin}m)` },
            { label: t(lang, 'Patching Life', 'প্যাচিং লাইফ'), value: String(inspectedHeat.patchingLife || 0) },
            { label: t(lang, 'Supervisor', 'সুপারভাইজার'), value: inspectedHeat.supervisor || '—' },
            { label: t(lang, 'Remarks', 'মন্তব্য'), value: inspectedHeat.notes || '—' },
          ];

          const billetFields = [
            { label: t(lang, 'Billet Length', 'বিলেট দৈর্ঘ্য'), value: `${inspectedHeat.billetFt || 5} ft` },
            { label: t(lang, 'Field Billets', 'মাঠে (পিস)'), value: `${inspectedHeat.fieldPcs} pc` },
            { label: t(lang, 'Hot Charging', 'হট চার্জিং'), value: `${inspectedHeat.hotChargingPcs} pc (${im.hotPctVsField.toFixed(1)}%)` },
            { label: t(lang, 'Production Weight', 'মোট উৎপাদন'), value: `${Math.round(inspectedHeat.totalWeightKg).toLocaleString()} kg (${im.totalMt.toFixed(3)} MT)` },
            { label: t(lang, 'Avg Weight / Billet', 'গড় ওজন / বিলেট'), value: `${im.avgWeightPerPcKg.toFixed(2)} kg` },
            { label: t(lang, 'Melt Rate', 'উৎপাদন হার'), value: `${im.rateMtPerHr.toFixed(2)} MT/hr` },
          ];

          const energyLossFields = [
            { label: t(lang, 'Electricity Units', 'বিদ্যুৎ ইউনিট'), value: `${Math.round(im.effectiveUnitsTotal).toLocaleString()} kWh` },
            { label: t(lang, 'Power Intensity', 'প্রতি টন বিদ্যুৎ'), value: `${im.effectiveKwhPerMt.toFixed(2)} kWh/MT` },
            { label: t(lang, 'Furnace Load', 'ফার্নেস লোড'), value: `${Number(inspectedHeat.loadKw || 0).toLocaleString()} kW` },
            { label: t(lang, 'Chemical Used', 'কেমিক্যাল'), value: `${im.effectiveChemKgTotal.toFixed(1)} kg (${im.effectiveChemGPerKg.toFixed(2)} g/kg)` },
            { label: t(lang, 'Burning Loss', 'বার্নিং লস'), value: `${im.burningLossKg.toFixed(1)} kg (${inspectedHeat.burningLossPct}%)` },
            { label: t(lang, 'Mal / Ladle Return', 'মাল / ল্যাডল রিটার্ন'), value: `${Number(inspectedHeat.malLossKg || 0)} / ${Number(inspectedHeat.ladleReturnKg || 0)} kg` },
          ];

          return (
            <div className="print-shadow-none">
              <div className="px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-white">
                <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
                  <Eye className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span className="font-semibold text-slate-900">
                    {t(
                      lang,
                      `Selected Heat #${inspectedHeat.heatNumber} (${inspectedHeat.heatDate})`,
                      `নির্বাচিত হিট #${inspectedHeat.heatNumber} (${inspectedHeat.heatDate})`,
                    )}
                  </span>
                  <span className="text-slate-400" aria-hidden="true">·</span>
                  <span className="font-mono text-slate-600 tabular-nums">
                    {im.totalMt.toFixed(2)} MT · {im.hotPctVsField.toFixed(1)}% {t(lang, 'Hot', 'হট')} ·{' '}
                    {im.effectiveKwhPerMt.toFixed(0)} kWh/MT
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setShowInspector((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:text-amber-950 cursor-pointer no-print"
                >
                  <span>
                    {showInspector
                      ? t(lang, 'Hide full breakdown', 'বিস্তারিত লুকান')
                      : t(lang, 'Inspect all 22 fields', '২২টি ফিল্ড দেখুন')}
                  </span>
                  {showInspector ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {showInspector && (
                <div className="border-t border-slate-200 p-4 sm:p-6 space-y-4 bg-slate-50/40">
                  {/* Inspector navigation bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 no-print">
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        value={inspectedHeat.id}
                        onChange={(e) => setInspectorHeatId(Number(e.target.value))}
                        aria-label={t(lang, 'Select heat to inspect', 'হিট নির্বাচন করুন')}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                      >
                        {filteredHeats.map((h) => (
                          <option key={h.id} value={h.id}>
                            #{h.heatNumber} · {h.heatDate} ({getShiftLabel(h.shiftName, lang)})
                          </option>
                        ))}
                      </select>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {t(
                          lang,
                          `Heat ${inspectedHeatIndex + 1} of ${filteredHeats.length}`,
                          `হিট ${inspectedHeatIndex + 1} / ${filteredHeats.length}`,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={inspectedHeatIndex <= 0}
                        onClick={() => stepInspectorHeat('prev')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>{t(lang, 'Prev', 'আগের')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={inspectedHeatIndex >= filteredHeats.length - 1}
                        onClick={() => stepInspectorHeat('next')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        <span>{t(lang, 'Next', 'পরের')}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditHeat(inspectedHeat)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>{t(lang, 'Edit Heat', 'এডিট')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Grouped 3-column details for immediate clarity */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 tabular-nums">
                    <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                      <h3 className="text-xs font-bold text-slate-900 pb-2 mb-2 border-b border-slate-100">
                        {t(lang, '1. Timing & Shift', '১. সময় ও শিফট')}
                      </h3>
                      <dl className="space-y-1.5 text-xs">
                        {timingFields.map((f) => (
                          <div key={f.label} className="flex justify-between gap-2">
                            <dt className="text-slate-500">{f.label}</dt>
                            <dd className="font-mono font-semibold text-slate-900 text-right">{f.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                      <h3 className="text-xs font-bold text-amber-900 pb-2 mb-2 border-b border-slate-100">
                        {t(lang, '2. Billets & Production', '২. বিলেট ও উৎপাদন')}
                      </h3>
                      <dl className="space-y-1.5 text-xs">
                        {billetFields.map((f) => (
                          <div key={f.label} className="flex justify-between gap-2">
                            <dt className="text-slate-500">{f.label}</dt>
                            <dd className="font-mono font-semibold text-slate-900 text-right">{f.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                      <h3 className="text-xs font-bold text-sky-900 pb-2 mb-2 border-b border-slate-100">
                        {t(lang, '3. Energy, Chem & Losses', '৩. বিদ্যুৎ, কেমিক্যাল ও লস')}
                      </h3>
                      <dl className="space-y-1.5 text-xs">
                        {energyLossFields.map((f) => (
                          <div key={f.label} className="flex justify-between gap-2">
                            <dt className="text-slate-500">{f.label}</dt>
                            <dd className="font-mono font-semibold text-slate-900 text-right">{f.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  </div>

                  {/* Day Totals for Selected Heat's Date */}
                  <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-800">
                      {t(
                        lang,
                        `Full Day Summary (${inspectedHeat.heatDate})`,
                        `সম্পূর্ণ দিনের সারসংক্ষেপ (${inspectedHeat.heatDate})`,
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y divide-slate-100 tabular-nums">
                      {dailySummaryFields.map((f) => (
                        <div key={f.label} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-500 truncate">{f.label}</span>
                          <span className="font-mono font-bold text-slate-900 shrink-0">{f.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Day-by-Day Grouped Furnace Logs */}
        <div className="divide-y divide-slate-200 print-shadow-none">
          {dayGroups.map((dayGroup, dayIndex) => {
            const expanded = isDayExpanded(dayGroup.date, dayIndex);
            const colSpanAll = showAllColumns ? (canEdit ? 26 : 25) : canEdit ? 10 : 9;
            const shiftCountsText = dayGroup.shiftGroups
              .map((sg) => `${getShiftLabel(sg.shiftName, lang)}: ${sg.agg.count}`)
              .join(' · ');

            return (
              <div key={dayGroup.date} className="bg-white">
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
                  className={`px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none transition-colors ${
                    expanded ? 'bg-slate-50' : 'bg-white hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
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
                        <span className="text-xs font-semibold text-amber-800 tabular-nums">
                          {dayGroup.agg.count} {t(lang, 'heats', 'হিট')}
                        </span>
                        <span className="hidden sm:inline text-slate-300" aria-hidden="true">·</span>
                        <span className="hidden sm:inline text-xs text-slate-500 tabular-nums">
                          {shiftCountsText}
                        </span>
                      </div>
                      <div className="sm:hidden text-[11px] text-slate-500 tabular-nums truncate">
                        {shiftCountsText}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 sm:gap-4 ml-auto tabular-nums">
                    <div className="flex items-center gap-3 sm:gap-4 text-xs">
                      <span className="font-mono font-bold text-slate-900">
                        {dayGroup.agg.totalMt.toFixed(2)}{' '}
                        <span className="text-[11px] font-normal text-slate-500">MT</span>
                      </span>
                      <span className="hidden sm:inline font-mono text-amber-800">
                        {t(lang, 'Hot', 'হট')} {dayGroup.agg.hotPctVsField.toFixed(1)}%
                      </span>
                      <span className="font-mono font-semibold text-emerald-700">
                        {t(lang, 'Net', 'নিট')} {dayGroup.agg.totalNetMt.toFixed(2)}
                      </span>
                      <span className="hidden md:inline font-mono text-xs text-slate-500">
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-white hover:bg-slate-900 hover:text-white text-slate-800 border border-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0 no-print"
                        title={t(lang, `Add heat on ${dayGroup.date}`, `${dayGroup.date}-এ হিট যোগ করুন`)}
                      >
                        <Plus className="w-3 h-3" />
                        <span>{t(lang, 'Add Heat', 'হিট')}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Expanded Day Contents */}
                {expanded && (
                  <div className="border-t border-slate-200">
                    <div className="px-4 sm:px-6 py-2 bg-slate-50/50 border-b border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600 tabular-nums">
                      <span>
                        <strong className="text-slate-800">{t(lang, 'Production', 'উৎপাদন')}:</strong>{' '}
                        <span className="font-mono text-slate-900">
                          {Math.round(dayGroup.agg.totalWeightKg).toLocaleString()} kg
                        </span>
                      </span>
                      <span>
                        <strong className="text-slate-800">{t(lang, 'Field / Hot', 'মাঠে / হট')}:</strong>{' '}
                        <span className="font-mono text-slate-900">
                          {dayGroup.agg.totalFieldPcs} / {dayGroup.agg.totalHotPcs} pc
                        </span>
                      </span>
                      <span>
                        <strong className="text-slate-800">{t(lang, 'Power', 'বিদ্যুৎ')}:</strong>{' '}
                        <span className="font-mono text-slate-900">
                          {Math.round(dayGroup.agg.totalUnitsKwh).toLocaleString()} kWh (
                          {dayGroup.agg.avgElecKwhPerMt.toFixed(1)}/MT)
                        </span>
                      </span>
                      <span>
                        <strong className="text-slate-800">{t(lang, 'Chemical', 'কেমিক্যাল')}:</strong>{' '}
                        <span className="font-mono text-slate-900">
                          {dayGroup.agg.totalChemKg.toFixed(1)} kg ({dayGroup.agg.avgChemGPerKg.toFixed(2)} g/kg)
                        </span>
                      </span>
                      <span>
                        <strong className="text-slate-800">{t(lang, 'Avg Rate', 'গড় হার')}:</strong>{' '}
                        <span className="font-mono text-slate-900">
                          {dayGroup.agg.avgRateMtPerHr.toFixed(2)} MT/hr
                        </span>
                      </span>
                    </div>

                    <div className="overflow-x-auto custom-scrollbar">
                      <table className="w-full text-left border-collapse text-xs tabular-nums">
                        <thead>
                          <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 whitespace-nowrap">
                            {showAllColumns && (
                              <th className="py-2.5 px-3 font-semibold">{t(lang, 'Date', 'তারিখ')}</th>
                            )}
                            <th className="py-2.5 px-3 sm:px-4 font-semibold">{t(lang, 'Heat #', 'হিট নং')}</th>
                            <th className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2.5 px-2.5 font-semibold`}>
                              {t(lang, 'Time Window', 'সময়')}
                            </th>
                            {showAllColumns && (
                              <>
                                <th className="py-2.5 px-2.5 font-semibold">{t(lang, 'Shift', 'শিফট')}</th>
                                <th className="py-2.5 px-2.5 font-semibold">{t(lang, 'Start', 'শুরু')}</th>
                                <th className="py-2.5 px-2.5 font-semibold">{t(lang, 'End', 'শেষ')}</th>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Min', 'মিনিট')}</th>
                              </>
                            )}
                            <th className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2.5 px-2.5 font-semibold text-right`}>
                              {t(lang, 'Hours', 'ঘণ্টা')}
                            </th>
                            <th className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2.5 px-2.5 font-semibold text-right`}>
                              {t(lang, 'Billets (Pcs)', 'বিলেট (পিস)')}
                            </th>
                            <th className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2.5 px-2.5 font-semibold text-right`}>
                              {t(lang, 'Hot Pcs', 'হট পিস')}
                            </th>
                            {showAllColumns && (
                              <>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Total Pcs', 'মোট পিস')}</th>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Weight (kg)', 'ওজন (কেজি)')}</th>
                              </>
                            )}
                            <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Gross MT', 'মোট MT')}</th>
                            {showAllColumns && (
                              <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Avg kg/pc', 'গড় কেজি')}</th>
                            )}
                            <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Hot %', 'হট %')}</th>
                            {showAllColumns && (
                              <>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Hot % (Tot)', 'হট % (মোট)')}</th>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Hot Wt (kg)', 'হট ওজন কেজি')}</th>
                              </>
                            )}
                            <th className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2.5 px-2.5 font-semibold text-right`}>
                              {t(lang, 'Rate (MT/hr)', 'হার (MT/hr)')}
                            </th>
                            {showAllColumns && (
                              <>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Rate kg/min', 'হার কেজি/মি')}</th>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Loss kg', 'লস কেজি')}</th>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Loss MT', 'লস টন')}</th>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Net kg', 'নিট কেজি')}</th>
                              </>
                            )}
                            <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Net MT', 'নিট MT')}</th>
                            {showAllColumns && (
                              <>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'kWh/MT', 'বিদ্যুৎ')}</th>
                                <th className="py-2.5 px-2.5 font-semibold text-right">{t(lang, 'Chem g/kg', 'কেমিক্যাল')}</th>
                              </>
                            )}
                            {canEdit && (
                              <th className="py-2.5 px-3 sm:px-4 font-semibold text-right no-print">
                                {t(lang, 'Actions', 'অ্যাকশন')}
                              </th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 whitespace-nowrap">
                          {dayGroup.shiftGroups.map((shiftGroup) => (
                            <Fragment key={`${dayGroup.date}-${shiftGroup.shiftName}`}>
                              <tr className="bg-amber-50/60 border-y border-slate-200">
                                <td colSpan={colSpanAll} className="py-2 px-3 sm:px-4">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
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
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-white hover:bg-slate-900 hover:text-white text-slate-700 border border-slate-300 transition-colors cursor-pointer no-print"
                                          title={t(
                                            lang,
                                            `Add heat to ${getShiftLabel(shiftGroup.shiftName, lang)}`,
                                            `${getShiftLabel(shiftGroup.shiftName, lang)}-এ হিট যোগ করুন`,
                                          )}
                                        >
                                          <Plus className="w-3 h-3" />
                                          <span>{t(lang, 'Add', 'যোগ')}</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                              {shiftGroup.rows.map(({ heat: h, metrics: m }) => {
                                const isInspected = inspectedHeat?.id === h.id;
                                return (
                                  <tr
                                    key={h.id}
                                    onClick={() => {
                                      setInspectorHeatId(h.id);
                                      setShowInspector(true);
                                    }}
                                    title={t(lang, 'Click to inspect all 22 fields', 'বিস্তারিত ২২টি ফিল্ড দেখতে ক্লিক করুন')}
                                    className={`cursor-pointer transition-colors ${
                                      isInspected ? 'bg-amber-50/70' : 'hover:bg-slate-50/80'
                                    }`}
                                  >
                                    {showAllColumns && (
                                      <td className="py-2.5 px-3 font-mono text-slate-600">
                                        {h.heatDate}
                                      </td>
                                    )}
                                    <td className="py-2.5 px-3 sm:px-4 font-mono font-semibold text-slate-900">
                                      #{h.heatNumber}
                                      <span className="md:hidden ml-1.5 text-[11px] font-normal text-slate-500">
                                        {h.startTime}–{h.endTime}
                                      </span>
                                    </td>
                                    <td className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2.5 px-2.5 font-mono text-slate-600`}>
                                      {h.startTime} – {h.endTime}
                                    </td>
                                    {showAllColumns && (
                                      <>
                                        <td className="py-2.5 px-2.5 text-slate-700">
                                          {getShiftLabel(h.shiftName, lang)}
                                        </td>
                                        <td className="py-2.5 px-2.5 font-mono text-slate-600">{h.startTime}</td>
                                        <td className="py-2.5 px-2.5 font-mono text-slate-600">{h.endTime}</td>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-700">
                                          {h.durationMin}
                                        </td>
                                      </>
                                    )}
                                    <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-700`}>
                                      {m.durationHrs.toFixed(2)}
                                    </td>
                                    <td className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800`}>
                                      {h.fieldPcs}
                                    </td>
                                    <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2.5 px-2.5 text-right font-mono tabular-nums text-orange-700 font-medium`}>
                                      {h.hotChargingPcs}
                                    </td>
                                    {showAllColumns && (
                                      <>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-900 font-medium">
                                          {m.totalPcs}
                                        </td>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-900">
                                          {h.totalWeightKg.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                                        </td>
                                      </>
                                    )}
                                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                                      {m.totalMt.toFixed(2)}
                                    </td>
                                    {showAllColumns && (
                                      <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600">
                                        {m.avgWeightPerPcKg.toFixed(2)}
                                      </td>
                                    )}
                                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-amber-800">
                                      {m.hotPctVsField.toFixed(1)}%
                                    </td>
                                    {showAllColumns && (
                                      <>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600">
                                          {m.hotPctVsTotal.toFixed(2)}%
                                        </td>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-orange-700">
                                          {Math.round(m.hotWeightKg).toLocaleString()}
                                        </td>
                                      </>
                                    )}
                                    <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800`}>
                                      {m.rateMtPerHr.toFixed(2)}
                                    </td>
                                    {showAllColumns && (
                                      <>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600">
                                          {m.rateKgPerMin.toFixed(2)}
                                        </td>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600">
                                          {m.burningLossKg.toFixed(2)}
                                        </td>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600">
                                          {m.burningLossMt.toFixed(3)}
                                        </td>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800">
                                          {m.netWeightKg.toLocaleString(undefined, {
                                            minimumFractionDigits: 2,
                                            maximumFractionDigits: 2,
                                          })}
                                        </td>
                                      </>
                                    )}
                                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-medium text-emerald-700">
                                      {m.netWeightMt.toFixed(2)}
                                    </td>
                                    {showAllColumns && (
                                      <>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-700">
                                          {m.effectiveKwhPerMt.toFixed(2)}
                                        </td>
                                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-700">
                                          {m.effectiveChemGPerKg.toFixed(2)}
                                        </td>
                                      </>
                                    )}
                                    {canEdit && (
                                      <td
                                        className="py-2.5 px-3 sm:px-4 text-right no-print"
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
                                              className="text-slate-500 hover:text-slate-900 cursor-pointer p-1"
                                              aria-label="Edit heat"
                                            >
                                              <Pencil className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setDeleteTargetId(h.id)}
                                              className="text-red-500 hover:text-red-700 cursor-pointer p-1"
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
                            </Fragment>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-slate-100/90 text-slate-900 border-t border-slate-300 font-bold whitespace-nowrap">
                            {showAllColumns && (
                              <td className="py-2.5 px-3 font-mono">{dayGroup.date}</td>
                            )}
                            <td className="py-2.5 px-3 sm:px-4">
                              {dayGroup.agg.count} {t(lang, 'Day Total', 'দিনের মোট')}
                            </td>
                            <td className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2.5 px-2.5 text-slate-600 font-mono font-medium`}>
                              {dayGroup.shiftGroups.length} {t(lang, 'shifts', 'শিফট')}
                            </td>
                            {showAllColumns && (
                              <>
                                <td className="py-2.5 px-2.5" />
                                <td className="py-2.5 px-2.5" />
                                <td className="py-2.5 px-2.5" />
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {dayGroup.agg.totalDurationMin}
                                </td>
                              </>
                            )}
                            <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2.5 px-2.5 text-right font-mono tabular-nums`}>
                              {dayGroup.agg.totalDurationHrs.toFixed(2)}
                            </td>
                            <td className={`${showAllColumns ? '' : 'hidden md:table-cell '}py-2.5 px-2.5 text-right font-mono tabular-nums`}>
                              {dayGroup.agg.totalFieldPcs}
                            </td>
                            <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2.5 px-2.5 text-right font-mono tabular-nums`}>
                              {dayGroup.agg.totalHotPcs}
                            </td>
                            {showAllColumns && (
                              <>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {dayGroup.agg.totalPcs}
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {dayGroup.agg.totalWeightKg.toLocaleString(undefined, {
                                    maximumFractionDigits: 0,
                                  })}
                                </td>
                              </>
                            )}
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                              {dayGroup.agg.totalMt.toFixed(2)}
                            </td>
                            {showAllColumns && (
                              <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                {dayGroup.agg.avgWeightPerPcKg.toFixed(2)}
                              </td>
                            )}
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-amber-800">
                              {dayGroup.agg.hotPctVsField.toFixed(1)}%
                            </td>
                            {showAllColumns && (
                              <>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {dayGroup.agg.hotPctVsTotal.toFixed(2)}%
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {Math.round(dayGroup.agg.totalHotWeightKg).toLocaleString()}
                                </td>
                              </>
                            )}
                            <td className={`${showAllColumns ? '' : 'hidden sm:table-cell '}py-2.5 px-2.5 text-right font-mono tabular-nums`}>
                              {dayGroup.agg.avgRateMtPerHr.toFixed(2)}
                            </td>
                            {showAllColumns && (
                              <>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {dayGroup.agg.avgRateKgPerMin.toFixed(2)}
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {dayGroup.agg.totalLossKg.toFixed(2)}
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {dayGroup.agg.totalLossMt.toFixed(3)}
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {dayGroup.agg.totalNetKg.toLocaleString(undefined, {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}
                                </td>
                              </>
                            )}
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-emerald-700">
                              {dayGroup.agg.totalNetMt.toFixed(2)}
                            </td>
                            {showAllColumns && (
                              <>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {dayGroup.agg.avgElecKwhPerMt.toFixed(2)}
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                                  {dayGroup.agg.avgChemGPerKg.toFixed(2)}
                                </td>
                              </>
                            )}
                            {canEdit && <td className="py-2.5 px-3 sm:px-4 no-print" />}
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {dayGroups.length === 0 && (
            <div className="py-12 px-4 text-center space-y-3">
              <div className="text-sm font-medium text-slate-700">
                {dateFilter !== 'all'
                  ? t(
                      lang,
                      `No furnace heats recorded on ${dateFilter}.`,
                      `${dateFilter} তারিখে কোনো ফার্নেস হিট পাওয়া যায়নি।`,
                    )
                  : t(
                      lang,
                      'No furnace heat records match this filter.',
                      'এই ফিল্টারে কোনো ফার্নেস হিট পাওয়া যায়নি।',
                    )}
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
                    className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {t(lang, 'Reset Filters', 'সব ফিল্টার মুছুন')}
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openNewHeat(dateFilter !== 'all' ? dateFilter : undefined)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-amber-400" />
                    <span>
                      {dateFilter !== 'all'
                        ? t(lang, `Log Heat for ${dateFilter}`, `${dateFilter}-এ হিট যোগ করুন`)
                        : t(lang, 'Log First Furnace Heat', 'প্রথম হিট যোগ করুন')}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}

          {dayGroups.length > 1 && (
            <div className="px-4 sm:px-6 py-3 bg-slate-100/90 text-slate-900 flex flex-wrap items-center justify-between gap-2 text-xs font-bold tabular-nums">
              <span>
                {t(lang, `All Recorded Days (${dayGroups.length})`, `সব দিন (${dayGroups.length})`)} ·{' '}
                {agg.count} {t(lang, 'heats', 'হিট')}
              </span>
              <div className="flex flex-wrap items-center gap-4 font-mono">
                <span>
                  {t(lang, 'Gross', 'মোট')}: {agg.totalMt.toFixed(2)} MT
                </span>
                <span className="text-amber-800">
                  {t(lang, 'Hot', 'হট')}: {agg.hotPctVsField.toFixed(1)}%
                </span>
                <span className="text-emerald-700">
                  {t(lang, 'Net', 'নিট')}: {agg.totalNetMt.toFixed(2)} MT
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Always-readable Verification Note Strip */}
        {latestHeat && (() => {
          const lm = calculateSteelHeat(latestHeat);
          return (
            <div className="px-4 sm:px-6 py-3 bg-slate-50/60 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2 tabular-nums">
              <span>
                <strong className="text-slate-900">
                  {t(lang, `Latest Heat #${latestHeat.heatNumber}`, `সর্বশেষ হিট #${latestHeat.heatNumber}`)}
                </strong>{' '}
                ({latestHeat.heatDate}): {formatTonKg(latestHeat.totalWeightKg, lang)} ·{' '}
                {lm.avgWeightPerPcKg.toFixed(2)} kg/pc · {lm.rateMtPerHr.toFixed(2)} MT/hr
              </span>
              <span className="font-mono text-slate-700">
                {t(lang, 'Burning Loss', 'বার্নিং লস')}: {lm.burningLossKg.toFixed(1)} kg ·{' '}
                {t(lang, 'Net', 'নিট')}: {lm.netWeightMt.toFixed(3)} MT
              </span>
            </div>
          );
        })()}
      </section>

      <ReportCommentsSection
        lang={lang}
        storageKey={`steel_${dateFilter}_${shiftFilter}`}
        preparedBy={preparedBy}
        reportTitle={t(
          lang,
          'Steel Mill (15T Furnace) Report',
          'স্টিল মিল (১৫ টন ফার্নেস) রিপোর্ট',
        )}
      />

      {/* Add / Edit Heat Modal — Organized 3-Section Furnace Entry Form */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-2 sm:p-4 no-print">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-xl">
            <div className="px-5 sm:px-6 py-3.5 border-b border-slate-200 bg-slate-950 text-white flex items-center justify-between gap-4 sticky top-0 z-10">
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold truncate">
                  {form.id === null
                    ? t(lang, 'Log New Furnace Heat (15T)', 'নতুন ফার্নেস হিট যোগ করুন (১৫ টন)')
                    : t(lang, `Edit Heat #${form.heatNumber}`, `হিট #${form.heatNumber} এডিট`)}
                </h2>
                <p className="text-xs text-slate-300 truncate">
                  {t(
                    lang,
                    'Bangla day, melt duration, avg billet kg, kWh/MT & net weight calculate automatically.',
                    'বার, সময়কাল, গড় বিলেট ওজন, বিদ্যুৎ kWh/MT ও নিট ওজন স্বয়ংক্রিয়ভাবে হিসাব হবে।',
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-300 hover:text-white cursor-pointer shrink-0 p-1"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-4 sm:p-6 space-y-5">
              {/* Group 1: Schedule & Identity */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold text-slate-900 pb-1.5 border-b border-slate-200">
                  {t(lang, '1. Schedule, Shift & Timing', '১. তারিখ, শিফট ও সময়')}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Heat Date', 'তারিখ')}
                    </label>
                    <input
                      type="date"
                      required
                      value={form.heatDate}
                      onChange={(e) => handleDateChange(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Day (Bangla)', 'বার')}
                    </label>
                    <select
                      value={form.dayBn}
                      onChange={(e) => setForm({ ...form, dayBn: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {BANGLA_DAYS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Shift', 'শিফট')}
                    </label>
                    {customShiftMode ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          required
                          maxLength={40}
                          placeholder={t(lang, 'e.g. Shift C', 'যেমন: শিফট সি')}
                          value={form.shiftName}
                          onChange={(e) => setForm({ ...form, shiftName: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setCustomShiftMode(false);
                            setForm({ ...form, shiftName: 'Day Shift' });
                          }}
                          className="p-1.5 border border-slate-300 rounded-lg bg-slate-50 text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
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
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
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
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Heat Number #', 'হিট নম্বর #')}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="13"
                      value={form.heatNumber}
                      onChange={(e) => setForm({ ...form, heatNumber: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Start Time', 'শুরুর সময়')}
                    </label>
                    <input
                      type="time"
                      required
                      value={toPickerHHMM(form.startTime, '06:00')}
                      onChange={(e) => handleTimeChange('startTime', e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'End Time', 'শেষের সময়')}
                    </label>
                    <input
                      type="time"
                      required
                      value={toPickerHHMM(form.endTime, '08:20')}
                      onChange={(e) => handleTimeChange('endTime', e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Group 2: Production & Billet Details */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-slate-200">
                  <h3 className="text-xs font-bold text-amber-900">
                    {t(lang, '2. Production Weight & Billets', '২. উৎপাদন ওজন ও বিলেট')}
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDirectEntryMode((prev) => !prev)}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                        directEntryMode
                          ? 'bg-amber-500 border-amber-600 text-slate-950 shadow-xs'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {directEntryMode
                        ? t(lang, '✓ Direct Ton Mode', '✓ ডাইরেক্ট টন মোড')
                        : t(lang, '+ Direct Total Ton', '+ ডাইরেক্ট মোট টন লিখুন')}
                    </button>
                  </div>
                </div>

                {directEntryMode ? (
                  <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl space-y-2">
                    <label className="block text-xs font-bold text-amber-900">
                      {t(lang, 'Direct Total Production (Metric Tons)', 'সরাসরি মোট উৎপাদন (মেট্রিক টন)')}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.001"
                        min="0.1"
                        placeholder="15.500"
                        value={directTotalTon}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDirectTotalTon(val);
                          const parsed = parseFloat(val);
                          if (!isNaN(parsed) && parsed > 0) {
                            setForm((prev) => ({
                              ...prev,
                              totalWeightKg: Math.round(parsed * 1000),
                            }));
                          }
                        }}
                        className="w-full px-3 py-2 text-sm font-mono font-bold tabular-nums text-slate-900 bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                      <span className="text-xs font-bold text-amber-900 whitespace-nowrap">MT</span>
                    </div>
                    <p className="text-[11px] text-amber-800">
                      {t(
                        lang,
                        'Enter total Metric Tons directly (e.g. 15.250 MT). Billet pcs and loss formulas adjust automatically.',
                        'সরাসরি মেট্রিক টন লিখুন (যেমন: ১৫.২৫০ টন)। বিলেট পিস ও লস স্বয়ংক্রিয়ভাবে হিসাব হবে।',
                      )}
                    </p>
                  </div>
                ) : form.netWeightMode ? (
                  <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-2">
                    <label className="block text-xs font-bold text-emerald-900">
                      {t(lang, 'Direct Net Finished Weight (Metric Tons)', 'সরাসরি নিট ফিনিশড ওজন (মেট্রিক টন)')}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.001"
                        min="0.1"
                        placeholder="14.500"
                        value={form.netWeightTon}
                        onChange={(e) => {
                          const val = e.target.value;
                          setForm((prev) => {
                            const lossP = Number(prev.burningLossPct) || 1.5;
                            const netT = parseFloat(val);
                            let grossKg = prev.totalWeightKg;
                            if (!isNaN(netT) && netT > 0) {
                              grossKg = Math.round((netT * 1000) / (1 - lossP / 100));
                            }
                            return { ...prev, netWeightTon: val, totalWeightKg: grossKg };
                          });
                        }}
                        className="w-full px-3 py-2 text-sm font-mono font-bold tabular-nums text-slate-900 bg-white border border-emerald-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                      <span className="text-xs font-bold text-emerald-900 whitespace-nowrap">MT Net</span>
                    </div>
                    <p className="text-[11px] text-emerald-800">
                      {t(
                        lang,
                        'Enter net finished weight (MT). Gross production is automatically calculated using the burning loss percentage.',
                        'নিট ফিনিশড ওজন (মেট্রিক টন) লিখুন। বার্নিং লস পার্সেন্টেজ অনুযায়ী গ্রস উৎপাদন স্বয়ংক্রিয়ভাবে হিসাব হবে।',
                      )}
                    </p>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setForm((prev) => ({ ...prev, netWeightMode: !prev.netWeightMode }));
                      if (!form.netWeightMode) {
                        setDirectEntryMode(false);
                        const metrics = calculateSteelHeat(form);
                        setForm((prev) => ({ ...prev, netWeightMode: true, netWeightTon: metrics.netWeightMt.toFixed(3) }));
                      }
                    }}
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                      form.netWeightMode
                        ? 'bg-emerald-600 border-emerald-700 text-white shadow-xs'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {form.netWeightMode
                      ? t(lang, '✓ Net Weight Mode', '✓ নিট ওজন মোড')
                      : t(lang, '+ Direct Net Weight (MT)', '+ সরাসরি নিট ওজন (MT) লিখুন')}
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Production (kg)', 'মোট উৎপাদন (কেজি)')}
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      step="0.01"
                      value={form.totalWeightKg}
                      onChange={(e) => {
                        const kg = Number(e.target.value) || 0;
                        setForm({ ...form, totalWeightKg: kg });
                        setDirectTotalTon((kg / 1000).toFixed(3));
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-sky-50/40"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Field Billets (pcs)', 'মাঠে বিলেট (পিস)')}
                    </label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={form.fieldPcs}
                      onChange={(e) => setForm({ ...form, fieldPcs: Number(e.target.value) || 0 })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-sky-50/40"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Hot Charged (pcs)', 'হট চার্জিং (পিস)')}
                    </label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={form.hotChargingPcs}
                      onChange={(e) =>
                        setForm({ ...form, hotChargingPcs: Number(e.target.value) || 0 })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Billet Size (ft)', 'বিলেট (ফুট)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={form.billetFt}
                      onChange={(e) => setForm({ ...form, billetFt: Number(e.target.value) || 0 })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Group 3: Energy, Chemicals, Losses & Remarks */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold text-sky-900 pb-1.5 border-b border-slate-200">
                  {t(lang, '3. Power, Chemicals, Losses & Notes', '৩. বিদ্যুৎ, কেমিক্যাল, লস ও নোট')}
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Units (kWh)', 'বিদ্যুৎ ইউনিট (kWh)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={form.electricityUnitsTotal}
                      onChange={(e) =>
                        setForm({ ...form, electricityUnitsTotal: Number(e.target.value) || 0 })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-sky-50/40"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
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
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-sky-50/40"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Load (kW)', 'লোড (kW)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={form.loadKw}
                      onChange={(e) => setForm({ ...form, loadKw: Number(e.target.value) || 0 })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Patching Life', 'প্যাচিং লাইফ')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={form.patchingLife}
                      onChange={(e) =>
                        setForm({ ...form, patchingLife: Number(e.target.value) || 0 })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Burning Loss (%)', 'বার্নিং লস (%)')}
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      value={form.burningLossPct}
                      onChange={(e) =>
                        setForm({ ...form, burningLossPct: Number(e.target.value) || 0 })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Mal Loss (kg)', 'মাল লস (কেজি)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={form.malLossKg}
                      onChange={(e) => setForm({ ...form, malLossKg: Number(e.target.value) || 0 })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Ladle Return (kg)', 'লেডেল ফেরত (কেজি)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={form.ladleReturnKg}
                      onChange={(e) =>
                        setForm({ ...form, ladleReturnKg: Number(e.target.value) || 0 })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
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
                      className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg bg-slate-50"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Supervisor', 'সুপারভাইজার')}
                    </label>
                    <input
                      type="text"
                      value={form.supervisor}
                      onChange={(e) => setForm({ ...form, supervisor: e.target.value })}
                      placeholder={t(lang, 'Supervisor name', 'সুপারভাইজারের নাম')}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t(lang, 'Remarks / Notes', 'মন্তব্য')}
                    </label>
                    <input
                      type="text"
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      placeholder={t(lang, 'e.g. 01 no casting', 'যেমন: ০১নং কাস্টিং')}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Auto-Calculated Live Preview */}
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-100 text-xs font-bold text-slate-800 border-b border-slate-200">
                  {t(
                    lang,
                    'Live Auto-Calculated Summary (Read-Only)',
                    'লাইভ অটো-হিসাব প্রিভিউ (রিড-অনলি)',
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
                      {t(lang, 'Power (kWh/MT)', 'বিদ্যুৎ (kWh/MT)')}
                    </div>
                    <div className="font-mono text-sm font-bold text-sky-700 mt-0.5">
                      {previewMetrics.effectiveKwhPerMt.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-white px-3 py-2 text-center">
                    <div className="text-[11px] text-slate-500">
                      {t(lang, 'Chem (g/kg)', 'কেমিক্যাল (গ্রাম/কেজি)')}
                    </div>
                    <div className="font-mono text-sm font-bold text-amber-800 mt-0.5">
                      {previewMetrics.effectiveChemGPerKg.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-slate-50/70 px-3 py-1.5 text-center">
                    <div className="text-[11px] text-slate-500">{t(lang, 'Hot % (Field)', 'হট % (মাঠ)')}</div>
                    <div className="font-mono text-xs font-semibold text-orange-700">
                      {previewMetrics.hotPctVsField.toFixed(2)}%
                    </div>
                  </div>
                  <div className="bg-slate-50/70 px-3 py-1.5 text-center">
                    <div className="text-[11px] text-slate-500">{t(lang, 'Rate MT/hr', 'হার MT/hr')}</div>
                    <div className="font-mono text-xs font-semibold text-slate-900">
                      {previewMetrics.rateMtPerHr.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-slate-50/70 px-3 py-1.5 text-center">
                    <div className="text-[11px] text-slate-500">{t(lang, 'Burn Loss (kg)', 'বার্নিং লস')}</div>
                    <div className="font-mono text-xs font-semibold text-red-700">
                      {previewMetrics.burningLossKg.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-slate-50/70 px-3 py-1.5 text-center">
                    <div className="text-[11px] text-slate-500">{t(lang, 'Net Output', 'নিট আউটপুট')}</div>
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
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  {t(lang, 'Cancel', 'বাতিল')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 rounded-lg cursor-pointer"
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
