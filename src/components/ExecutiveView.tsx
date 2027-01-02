import { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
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
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Factory,
  Flame,
  Plus,
  Printer,
  Search,
  Sheet,
  X,
} from 'lucide-react';
import type { PortalLang, RollingShiftRecord, SteelHeatRecord } from '../types/portal.ts';
import {
  aggregateRollingShifts,
  aggregateSteelHeats,
  calculateRollingShift,
  calculateSteelHeat,
  formatTonKg,
  getBanglaDayName,
} from '../lib/calculations.ts';
import { getShiftLabel, t } from '../lib/i18n.ts';
import { exportRollingShiftCsv, exportSteelHeatsCsv } from '../lib/csvExport.ts';
import { ReportCommentsSection, ReportPrintHeader, triggerReportPrint } from './ReportPrintLayout.tsx';

type RangePreset = 'all' | 'latest' | '7d' | '10d' | '30d';
type ChartMode = 'output' | 'variance' | 'energy';

interface ExecutiveViewProps {
  lang: PortalLang;
  loading?: boolean;
  rollingShifts: RollingShiftRecord[];
  steelHeats: SteelHeatRecord[];
  selectedDate: string;
  onSelectedDateChange: (date: string) => void;
  onNavigateTab: (tab: 'rolling' | 'steel' | 'compare') => void;
  onOpenRollingShift: (shiftId: number) => void;
  onOpenSheetSync?: () => void;
  canEditSteel?: boolean;
  canEditRolling?: boolean;
  preparedBy?: string;
}

interface TooltipPayloadEntry {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
  payload?: {
    fullDate?: string;
    furnaceMt?: number;
    rollingMt?: number;
    varianceMt?: number;
    kwhPerMt?: number;
    rateMtPerHr?: number;
    rollingPcs?: number;
  };
}

function ChartTooltipContent({
  active,
  payload,
  lang,
  mode,
}: {
  active?: boolean;
  payload?: readonly TooltipPayloadEntry[];
  lang: PortalLang;
  mode: ChartMode;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm px-3 py-2 text-xs text-slate-800 tabular-nums min-w-[170px]">
      <div className="font-mono font-bold text-slate-900 pb-1 mb-1 border-b border-slate-100">
        {row?.fullDate || ''}
      </div>
      <div className="space-y-1">
        {payload.map((item) => {
          const val = Number(item.value ?? 0);
          let formatted = val.toFixed(3);
          let unit = 'MT';
          if (item.dataKey === 'kwhPerMt') {
            formatted = val.toFixed(1);
            unit = 'kWh/MT';
          } else if (item.dataKey === 'rateMtPerHr') {
            formatted = val.toFixed(2);
            unit = 'MT/hr';
          } else if (item.dataKey === 'varianceMt') {
            formatted = `${val >= 0 ? '+' : ''}${val.toFixed(3)}`;
          }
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
                {formatted} <span className="text-[10px] font-normal text-slate-500">{unit}</span>
              </span>
            </div>
          );
        })}
        {mode !== 'energy' && typeof row?.rollingPcs === 'number' && row.rollingPcs > 0 && (
          <div className="pt-1 mt-1 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>{t(lang, 'Billets rolled', 'রোলিং বিলেট')}</span>
            <span className="font-mono font-medium text-slate-700">
              {row.rollingPcs.toLocaleString()} pc
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function ExecutiveView({
  lang,
  loading = false,
  rollingShifts,
  steelHeats,
  selectedDate,
  onSelectedDateChange,
  onNavigateTab,
  onOpenRollingShift,
  onOpenSheetSync,
  canEditSteel = false,
  canEditRolling = false,
  preparedBy,
}: ExecutiveViewProps) {
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [rangePreset, setRangePreset] = useState<RangePreset>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [chartMode, setChartMode] = useState<ChartMode>('output');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSection, setMobileSection] = useState<'summary' | 'chart' | 'steel' | 'rolling'>(
    'summary',
  );
  const [expandedSteelDays, setExpandedSteelDays] = useState<Record<string, boolean>>({});

  const uniqueDates = useMemo(() => {
    const set = new Set<string>();
    rollingShifts.forEach((s) => set.add(s.shiftDate));
    steelHeats.forEach((h) => set.add(h.heatDate));
    return Array.from(set).sort().reverse();
  }, [rollingShifts, steelHeats]);

  // Active date window derived from selectedDate, startDate/endDate, or rangePreset
  const allowedDateSet = useMemo(() => {
    if (startDate || endDate) {
      const set = new Set<string>();
      uniqueDates.forEach((d) => {
        if (startDate && d < startDate) return;
        if (endDate && d > endDate) return;
        set.add(d);
      });
      return set;
    }
    if (selectedDate !== 'all') {
      return new Set([selectedDate]);
    }
    if (rangePreset === 'latest') {
      return uniqueDates.length > 0 ? new Set([uniqueDates[0]]) : new Set<string>();
    }
    if (rangePreset === '7d') {
      return new Set(uniqueDates.slice(0, 7));
    }
    if (rangePreset === '10d') {
      return new Set(uniqueDates.slice(0, 10));
    }
    if (rangePreset === '30d') {
      return new Set(uniqueDates.slice(0, 30));
    }
    return null; // all
  }, [selectedDate, startDate, endDate, rangePreset, uniqueDates]);

  const effectivePreset: RangePreset | 'custom' =
    startDate || endDate
      ? 'custom'
      : selectedDate !== 'all'
        ? selectedDate === uniqueDates[0] && rangePreset === 'latest'
          ? 'latest'
          : 'custom'
        : rangePreset;

  const handleSelectPreset = (preset: RangePreset) => {
    setStartDate('');
    setEndDate('');
    setRangePreset(preset);
    if (preset === 'latest' && uniqueDates.length > 0) {
      onSelectedDateChange(uniqueDates[0]);
    } else {
      onSelectedDateChange('all');
    }
  };

  const handleDateChange = (nextDate: string) => {
    setStartDate('');
    setEndDate('');
    onSelectedDateChange(nextDate);
  };

  const scopedRolling = useMemo(
    () =>
      allowedDateSet
        ? rollingShifts.filter((s) => allowedDateSet.has(s.shiftDate))
        : rollingShifts,
    [rollingShifts, allowedDateSet],
  );

  const scopedSteel = useMemo(
    () =>
      allowedDateSet ? steelHeats.filter((h) => allowedDateSet.has(h.heatDate)) : steelHeats,
    [steelHeats, allowedDateSet],
  );

  // Live search filter applied to logs while KPIs reflect date scope
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredRolling = useMemo(() => {
    if (!normalizedQuery) return scopedRolling;
    return scopedRolling.filter((s) => {
      const haystack = `${s.shiftDate} ${s.productSize} ${s.chargeType} ${s.notes}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [scopedRolling, normalizedQuery]);

  const filteredSteel = useMemo(() => {
    if (!normalizedQuery) return scopedSteel;
    return scopedSteel.filter((h) => {
      const haystack = `${h.heatDate} #${h.heatNumber} ${h.heatNumber} ${h.shiftName} ${h.dayBn}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [scopedSteel, normalizedQuery]);

  const steelRows = useMemo(
    () => filteredSteel.map((heat) => ({ heat, metrics: calculateSteelHeat(heat) })),
    [filteredSteel],
  );

  const steelDayGroups = useMemo(() => {
    const map = new Map<string, SteelHeatRecord[]>();
    for (const h of filteredSteel) {
      const list = map.get(h.heatDate) ?? [];
      list.push(h);
      map.set(h.heatDate, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, heats]) => {
        const sorted = [...heats].sort(
          (a, b) =>
            a.shiftName.localeCompare(b.shiftName) ||
            Number(a.heatNumber) - Number(b.heatNumber) ||
            a.id - b.id,
        );
        return {
          date,
          dayBn: heats[0]?.dayBn || getBanglaDayName(date),
          agg: aggregateSteelHeats(sorted),
          rows: sorted.map((heat) => ({ heat, metrics: calculateSteelHeat(heat) })),
        };
      });
  }, [filteredSteel]);

  const rollingRows = useMemo(
    () => filteredRolling.map((shift) => ({ shift, summary: calculateRollingShift(shift) })),
    [filteredRolling],
  );

  const steelAgg = useMemo(() => aggregateSteelHeats(scopedSteel), [scopedSteel]);
  const rollingAgg = useMemo(() => aggregateRollingShifts(scopedRolling), [scopedRolling]);
  const combinedBurningLossMt = steelAgg.totalLossMt + rollingAgg.totalBurningLossMt;
  const rollingYieldPct =
    rollingAgg.totalInputMt > 0
      ? (rollingAgg.totalNetOutputMt / rollingAgg.totalInputMt) * 100
      : 0;
  const rollingTotalBillets = rollingAgg.totalHotPcs + rollingAgg.totalReheatPcs;
  const rollingHotSharePct =
    rollingTotalBillets > 0 ? (rollingAgg.totalHotPcs / rollingTotalBillets) * 100 : 0;

  // Previous-date comparison when viewing a single day
  const singleActiveDate =
    selectedDate !== 'all'
      ? selectedDate
      : rangePreset === 'latest' && uniqueDates.length > 0
        ? uniqueDates[0]
        : null;

  const prevDayMetrics = useMemo(() => {
    if (!singleActiveDate) return null;
    const idx = uniqueDates.indexOf(singleActiveDate);
    if (idx === -1 || idx + 1 >= uniqueDates.length) return null;
    const prevDate = uniqueDates[idx + 1];
    const prevSteel = aggregateSteelHeats(steelHeats.filter((h) => h.heatDate === prevDate));
    const prevRolling = aggregateRollingShifts(
      rollingShifts.filter((s) => s.shiftDate === prevDate),
    );
    return {
      date: prevDate,
      furnaceDeltaMt: steelAgg.totalMt - prevSteel.totalMt,
      rollingDeltaMt: rollingAgg.totalNetOutputMt - prevRolling.totalNetOutputMt,
      hasPrevSteel: prevSteel.count > 0 && steelAgg.count > 0,
      hasPrevRolling: prevRolling.count > 0 && rollingAgg.count > 0,
    };
  }, [
    singleActiveDate,
    uniqueDates,
    steelHeats,
    rollingShifts,
    steelAgg.totalMt,
    steelAgg.count,
    rollingAgg.totalNetOutputMt,
    rollingAgg.count,
  ]);

  const dailyReconRows = useMemo(() => {
    const map = new Map<
      string,
      {
        date: string;
        heats: SteelHeatRecord[];
        shifts: RollingShiftRecord[];
      }
    >();
    for (const h of steelHeats) {
      const entry = map.get(h.heatDate) ?? { date: h.heatDate, heats: [], shifts: [] };
      entry.heats.push(h);
      map.set(h.heatDate, entry);
    }
    for (const s of rollingShifts) {
      const entry = map.get(s.shiftDate) ?? { date: s.shiftDate, heats: [], shifts: [] };
      entry.shifts.push(s);
      map.set(s.shiftDate, entry);
    }
    return Array.from(map.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((entry) => {
        const sAgg = aggregateSteelHeats(entry.heats);
        const rAgg = aggregateRollingShifts(entry.shifts);
        return {
          date: entry.date,
          heatCount: sAgg.count,
          furnaceMt: sAgg.totalMt,
          kwhPerMt: sAgg.avgElecKwhPerMt,
          rateMtPerHr: sAgg.avgRateMtPerHr,
          shiftCount: rAgg.count,
          rollingPcs: rAgg.totalBillets,
          rollingOutputMt: rAgg.totalNetOutputMt,
          varianceMt: sAgg.totalMt - rAgg.totalNetOutputMt,
        };
      });
  }, [steelHeats, rollingShifts]);

  const compareChartData = useMemo(
    () =>
      [...dailyReconRows]
        .reverse()
        .filter((r) => !allowedDateSet || allowedDateSet.has(r.date))
        .map((r) => ({
          date: r.date.slice(5),
          fullDate: r.date,
          furnaceMt: Number(r.furnaceMt.toFixed(3)),
          rollingMt: Number(r.rollingOutputMt.toFixed(3)),
          varianceMt: Number(r.varianceMt.toFixed(3)),
          kwhPerMt: Number(r.kwhPerMt.toFixed(1)),
          rateMtPerHr: Number(r.rateMtPerHr.toFixed(2)),
          rollingPcs: r.rollingPcs,
        })),
    [dailyReconRows, allowedDateSet],
  );

  const stepDate = (direction: 'prev' | 'next') => {
    if (uniqueDates.length === 0) return;
    if (selectedDate === 'all') {
      handleDateChange(
        direction === 'prev' ? uniqueDates[uniqueDates.length - 1] : uniqueDates[0],
      );
      return;
    }
    const idx = uniqueDates.indexOf(selectedDate);
    if (idx === -1) {
      handleDateChange(uniqueDates[0]);
      return;
    }
    const nextIdx = direction === 'prev' ? idx + 1 : idx - 1;
    if (nextIdx >= 0 && nextIdx < uniqueDates.length) {
      handleDateChange(uniqueDates[nextIdx]);
    }
  };

  const scopeLabel = useMemo(() => {
    if (selectedDate !== 'all') return selectedDate;
    if (rangePreset === 'latest' && uniqueDates.length > 0) return uniqueDates[0];
    if (rangePreset === '7d') return t(lang, 'Last 7 days', 'শেষ ৭ দিন');
    if (rangePreset === '30d') return t(lang, 'Last 30 days', 'শেষ ৩০ দিন');
    return t(lang, 'All dates', 'সব তারিখ');
  }, [selectedDate, rangePreset, uniqueDates, lang]);

  const handleCopySummary = async () => {
    const text = [
      `CAPTAIN STEEL — OPERATIONS SUMMARY (${scopeLabel})`,
      `Furnace (15T): ${steelAgg.count} heats | Gross: ${steelAgg.totalMt.toFixed(3)} MT | Net: ${steelAgg.totalNetMt.toFixed(3)} MT | Rate: ${steelAgg.avgRateMtPerHr.toFixed(2)} MT/hr | Energy: ${steelAgg.avgElecKwhPerMt.toFixed(1)} kWh/MT | Hot: ${steelAgg.hotPctVsField.toFixed(1)}%`,
      `Rolling (8mm): ${rollingAgg.count} shifts | ${rollingAgg.totalBillets} pcs | Input: ${rollingAgg.totalInputMt.toFixed(4)} MT | Net: ${rollingAgg.totalNetOutputMt.toFixed(4)} MT | Yield: ${rollingYieldPct.toFixed(1)}%`,
      `Combined Burning Loss: ${combinedBurningLossMt.toFixed(3)} MT (Steel ${steelAgg.totalLossMt.toFixed(3)} + Rolling ${rollingAgg.totalBurningLossMt.toFixed(3)})`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 1800);
    } catch {
      // clipboard blocked in sandbox
    }
  };

  const latestSteel = steelRows[steelRows.length - 1] ?? null;
  const latestRolling = rollingRows[0] ?? null;
  const isInitialLoading = loading && rollingShifts.length === 0 && steelHeats.length === 0;
  const hasAnyRecords = rollingShifts.length > 0 || steelHeats.length > 0;

  if (isInitialLoading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label={t(lang, 'Loading dashboard', 'ড্যাশবোর্ড লোড হচ্ছে')}>
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
          <div className="px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <div className="h-5 w-48 bg-slate-200/80 rounded" />
              <div className="h-3.5 w-64 bg-slate-100 rounded" />
            </div>
            <div className="flex items-center gap-2">
              <div className="h-8 w-44 bg-slate-100 rounded-lg" />
              <div className="h-8 w-28 bg-slate-100 rounded-lg" />
            </div>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200">
            {[0, 1, 2, 3].map((slot) => (
              <div key={slot} className="px-4 sm:px-6 py-4 space-y-2.5">
                <div className="h-3 w-24 bg-slate-200/80 rounded" />
                <div className="h-7 w-32 bg-slate-200/70 rounded" />
                <div className="h-3 w-36 bg-slate-100 rounded" />
              </div>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 h-[330px] flex flex-col justify-between">
            <div className="h-4 w-44 bg-slate-200/80 rounded" />
            <div className="h-56 w-full bg-slate-100 rounded-lg" />
          </div>
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 h-[330px] space-y-4">
            <div className="h-4 w-40 bg-slate-200/80 rounded" />
            <div className="h-14 w-full bg-slate-100 rounded-lg" />
            <div className="h-28 w-full bg-slate-100 rounded-lg" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ReportPrintHeader
        lang={lang}
        reportTitle={t(
          lang,
          'Plant Operations Executive Report',
          'প্ল্যান্ট অপারেশনস এক্সিকিউটিভ রিপোর্ট',
        )}
        reportSubtitle={t(
          lang,
          '15T Induction Furnace Steel Mill & 8mm Re-Rolling Mill Consolidated Summary',
          '১৫ টন ইন্ডাকশন ফার্নেস স্টিল মিল ও ৮ মিমি রি-রোলিং মিলের সমন্বিত প্রতিবেদন',
        )}
        scopeLabel={scopeLabel}
        preparedBy={preparedBy}
        metaItems={[
          { label: t(lang, 'Steel Gross', 'স্টিল মোট'), value: `${steelAgg.totalMt.toFixed(3)} MT` },
          { label: t(lang, 'Rolling Net', 'রোলিং নিট'), value: `${rollingAgg.totalNetOutputMt.toFixed(4)} MT` },
          { label: t(lang, 'Heats', 'হিট'), value: String(steelAgg.count) },
          { label: t(lang, 'Shifts', 'শিফট'), value: String(rollingAgg.count) },
        ]}
      />

      {/* Section 1: Executive Header, Controls & 4-KPI Strip */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200 print-avoid-break">
        {/* Toolbar */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
              {t(lang, 'Plant Operations Overview', 'প্ল্যান্ট অপারেশনস ওভারভিউ')}
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{scopeLabel}</span>
              <span aria-hidden="true">·</span>
              <span>
                {uniqueDates.length} {t(lang, 'dates recorded', 'তারিখ সংরক্ষিত')}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {steelAgg.count} {t(lang, 'heats', 'হিট')}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {rollingAgg.count} {t(lang, 'shifts', 'শিফট')}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print">
            {/* Quick timeframe segmented filter */}
            <div
              role="group"
              aria-label={t(lang, 'Timeframe presets', 'সময়সীমা ফিল্টার')}
              className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg"
            >
              {(
                [
                  ['all', t(lang, 'All', 'সব')],
                  ['latest', t(lang, 'Latest', 'সর্বশেষ')],
                  ['7d', t(lang, '7D', '৭ দিন')],
                  ['10d', t(lang, '10D', '১০ দিন')],
                  ['30d', t(lang, '30D', '৩০ দিন')],
                ] as const
              ).map(([key, label]) => {
                const active = effectivePreset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleSelectPreset(key)}
                    className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Custom Date Range Picker: From Date to To Date */}
            <div className="inline-flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 py-1">
              <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                {t(lang, 'From', 'হতে')}
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  onSelectedDateChange('all');
                }}
                aria-label={t(lang, 'Start date', 'শুরুর তারিখ')}
                title={t(lang, 'Start date', 'শুরুর তারিখ')}
                className="bg-transparent text-slate-900 text-xs font-mono font-semibold focus:outline-none py-0.5 cursor-pointer"
              />
              <span className="text-slate-400">→</span>
              <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                {t(lang, 'To', 'পর্যন্ত')}
              </span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  onSelectedDateChange('all');
                }}
                aria-label={t(lang, 'End date', 'শেষ তারিখ')}
                title={t(lang, 'End date', 'শেষ তারিখ')}
                className="bg-transparent text-slate-900 text-xs font-mono font-semibold focus:outline-none py-0.5 cursor-pointer"
              />
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                  }}
                  className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer ml-0.5"
                  title={t(lang, 'Clear date range', 'তারিখ সীমা মুছুন')}
                  aria-label="Clear date range"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Stepper + dropdown */}
            <div className="inline-flex items-center bg-white border border-slate-300 rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => stepDate('prev')}
                disabled={
                  uniqueDates.length === 0 ||
                  selectedDate === uniqueDates[uniqueDates.length - 1]
                }
                title={t(lang, 'Previous date', 'আগের তারিখ')}
                aria-label={t(lang, 'Previous date', 'আগের তারিখ')}
                className="px-2 py-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30 cursor-pointer border-r border-slate-200"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <select
                value={uniqueDates.includes(selectedDate) ? selectedDate : 'all'}
                onChange={(e) => handleDateChange(e.target.value)}
                aria-label={t(lang, 'Filter by date', 'তারিখ অনুযায়ী ফিল্টার')}
                className="bg-transparent text-slate-900 px-2.5 py-1.5 text-xs font-semibold focus:outline-none max-w-[130px] sm:max-w-none"
              >
                <option value="all">
                  {t(lang, `All (${uniqueDates.length})`, `সব (${uniqueDates.length})`)}
                </option>
                {uniqueDates.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => stepDate('next')}
                disabled={uniqueDates.length === 0 || selectedDate === uniqueDates[0]}
                title={t(lang, 'Next date', 'পরের তারিখ')}
                aria-label={t(lang, 'Next date', 'পরের তারিখ')}
                className="px-2 py-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30 cursor-pointer border-l border-slate-200"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Quick entry buttons for operators/admins */}
            {canEditSteel && (
              <button
                type="button"
                onClick={() => onNavigateTab('steel')}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-amber-400" />
                <span>{t(lang, 'Heat', 'হিট')}</span>
              </button>
            )}
            {canEditRolling && (
              <button
                type="button"
                onClick={() => onNavigateTab('rolling')}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-sky-400" />
                <span>{t(lang, 'Shift', 'শিফট')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title={t(lang, 'Copy Summary', 'সামারি কপি')}
            >
              {copiedSummary ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">
                {copiedSummary ? t(lang, 'Copied', 'কপি হয়েছে') : t(lang, 'Copy Report', 'রিপোর্ট কপি')}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                triggerReportPrint({
                  lang,
                  title: t(
                    lang,
                    'Plant Operations Executive Report',
                    'প্ল্যান্ট অপারেশনস এক্সিকিউটিভ রিপোর্ট',
                  ),
                })
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{t(lang, 'Print', 'প্রিন্ট')}</span>
            </button>
          </div>
        </div>

        {/* 4-Column Executive KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200 bg-slate-50/40 tabular-nums">
          {/* KPI 1: Furnace 15T */}
          <div className="px-4 sm:px-6 py-3.5 sm:py-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-amber-800 truncate">
                {t(lang, 'Steel Furnace (15T)', 'স্টিল ফার্নেস (১৫ টন)')}
              </span>
              {prevDayMetrics?.hasPrevSteel && (
                <span
                  className={`inline-flex items-center gap-0.5 text-[11px] font-mono font-semibold whitespace-nowrap ${
                    prevDayMetrics.furnaceDeltaMt >= 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                  title={t(lang, `vs ${prevDayMetrics.date}`, `পূর্বের দিন ${prevDayMetrics.date}`)}
                >
                  {prevDayMetrics.furnaceDeltaMt >= 0 ? (
                    <ArrowUpRight className="w-3 h-3" />
                  ) : (
                    <ArrowDownRight className="w-3 h-3" />
                  )}
                  {prevDayMetrics.furnaceDeltaMt >= 0 ? '+' : ''}
                  {prevDayMetrics.furnaceDeltaMt.toFixed(2)}
                </span>
              )}
            </div>
            <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {steelAgg.totalMt.toFixed(3)}{' '}
              <span className="text-xs font-medium text-slate-500">MT</span>
            </div>
            <div className="mt-1 text-xs text-slate-500 truncate">
              {steelAgg.count} {t(lang, 'heats', 'হিট')} · {steelAgg.avgRateMtPerHr.toFixed(2)}{' '}
              MT/hr · {t(lang, 'Net', 'নিট')} {steelAgg.totalNetMt.toFixed(2)} MT
            </div>
          </div>

          {/* KPI 2: Rolling 8mm */}
          <div className="px-4 sm:px-6 py-3.5 sm:py-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-sky-800 truncate">
                {t(lang, 'Rolling Mill (8mm)', 'রোলিং মিল (৮ মিমি)')}
              </span>
              {prevDayMetrics?.hasPrevRolling ? (
                <span
                  className={`inline-flex items-center gap-0.5 text-[11px] font-mono font-semibold whitespace-nowrap ${
                    prevDayMetrics.rollingDeltaMt >= 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                  title={t(lang, `vs ${prevDayMetrics.date}`, `পূর্বের দিন ${prevDayMetrics.date}`)}
                >
                  {prevDayMetrics.rollingDeltaMt >= 0 ? (
                    <ArrowUpRight className="w-3 h-3" />
                  ) : (
                    <ArrowDownRight className="w-3 h-3" />
                  )}
                  {prevDayMetrics.rollingDeltaMt >= 0 ? '+' : ''}
                  {prevDayMetrics.rollingDeltaMt.toFixed(2)}
                </span>
              ) : (
                rollingAgg.totalInputMt > 0 && (
                  <span className="text-[11px] font-mono font-semibold text-emerald-700 whitespace-nowrap">
                    {rollingYieldPct.toFixed(1)}% {t(lang, 'yield', 'ফলন')}
                  </span>
                )
              )}
            </div>
            <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {rollingAgg.totalNetOutputMt.toFixed(4)}{' '}
              <span className="text-xs font-medium text-slate-500">MT</span>
            </div>
            <div className="mt-1 text-xs text-slate-500 truncate">
              {rollingAgg.totalBillets.toLocaleString()} pc · {rollingAgg.count}{' '}
              {t(lang, 'shifts', 'শিফট')} · {t(lang, 'In', 'ইনপুট')} {rollingAgg.totalInputMt.toFixed(2)} MT
            </div>
          </div>

          {/* KPI 3: Hot Charging & Furnace Energy */}
          <div className="px-4 sm:px-6 py-3.5 sm:py-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 truncate">
                {t(lang, 'Hot Charging & Energy', 'হট চার্জিং ও বিদ্যুৎ')}
              </span>
              {steelAgg.avgChemGPerKg > 0 && (
                <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                  {steelAgg.avgChemGPerKg.toFixed(1)} g/kg
                </span>
              )}
            </div>
            <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {steelAgg.hotPctVsField.toFixed(1)}
              <span className="text-sm font-medium text-slate-500">%</span>
            </div>
            <div className="mt-1 text-xs text-slate-500 truncate">
              {steelAgg.totalHotPcs}/{steelAgg.totalFieldPcs} pc ·{' '}
              {steelAgg.avgElecKwhPerMt > 0
                ? `${steelAgg.avgElecKwhPerMt.toFixed(0)} kWh/MT`
                : t(lang, 'No energy logged', 'বিদ্যুৎ তথ্য নেই')}
            </div>
          </div>

          {/* KPI 4: Burning & Process Loss */}
          <div className="px-4 sm:px-6 py-3.5 sm:py-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 truncate">
                {t(lang, 'Burning Loss', 'বার্নিং লস')}
              </span>
              {rollingAgg.effectiveBurningLossPct > 0 && (
                <span className="text-[11px] font-mono text-slate-600 whitespace-nowrap">
                  {rollingAgg.effectiveBurningLossPct.toFixed(2)}% {t(lang, 'roll', 'রোলিং')}
                </span>
              )}
            </div>
            <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-red-700 tracking-tight">
              {combinedBurningLossMt.toFixed(3)}{' '}
              <span className="text-xs font-medium text-slate-500">MT</span>
            </div>
            <div className="mt-1 text-xs text-slate-500 truncate">
              {t(lang, 'Steel', 'স্টিল')} {steelAgg.totalLossMt.toFixed(3)} +{' '}
              {t(lang, 'Roll', 'রোল')} {rollingAgg.totalBurningLossMt.toFixed(3)} MT
            </div>
          </div>
        </div>
      </section>

      {/* Empty State when plant database has zero records */}
      {!hasAnyRecords ? (
        <section className="bg-white border border-slate-200 rounded-xl p-8 sm:p-12 text-center">
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            {t(lang, 'No Production Logs Recorded Yet', 'এখনো কোনো প্রোডাকশন ডেটা নেই')}
          </h2>
          <p className="mt-1.5 text-sm text-slate-500 max-w-lg mx-auto">
            {t(
              lang,
              'Start by logging a 15T Steel Furnace heat, an 8mm Rolling Mill shift, or syncing records from your linked Google Sheets workbook.',
              'শুরু করতে ১৫ টন স্টিল ফার্নেস হিট, ৮ মিমি রোলিং মিল শিফট যোগ করুন অথবা Google Sheets থেকে ডেটা সিঙ্ক করুন।',
            )}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            {canEditSteel && (
              <button
                type="button"
                onClick={() => onNavigateTab('steel')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors cursor-pointer"
              >
                <Flame className="w-4 h-4" />
                <span>{t(lang, 'Log First Furnace Heat', 'প্রথম হিট যোগ করুন')}</span>
              </button>
            )}
            {canEditRolling && (
              <button
                type="button"
                onClick={() => onNavigateTab('rolling')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer"
              >
                <Factory className="w-4 h-4" />
                <span>{t(lang, 'Log First Rolling Shift', 'প্রথম শিফট যোগ করুন')}</span>
              </button>
            )}
            {onOpenSheetSync && (
              <button
                type="button"
                onClick={onOpenSheetSync}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition-colors cursor-pointer"
              >
                <Sheet className="w-4 h-4 text-emerald-600" />
                <span>{t(lang, 'Sync Google Sheets', 'Google Sheets সিঙ্ক')}</span>
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          {/* Mobile Section Switcher */}
          <div className="lg:hidden grid grid-cols-4 bg-white border border-slate-200 rounded-xl overflow-hidden divide-x divide-slate-200 no-print">
            {(
              [
                ['summary', t(lang, 'Dates', 'তারিখ')],
                ['chart', t(lang, 'Analytics', 'চার্ট')],
                ['steel', t(lang, 'Steel', 'স্টিল')],
                ['rolling', t(lang, 'Rolling', 'রোলিং')],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMobileSection(key)}
                className={`py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                  mobileSection === key
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Section 2: Analytics Chart + Plant Mass Balance & Efficiency */}
          <section
            className={`grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch print:grid print-show-grid print-avoid-break ${
              mobileSection === 'chart' ? 'grid' : 'hidden lg:grid'
            }`}
          >
            {/* Left: Interactive Production & Energy Chart */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {chartMode === 'output'
                      ? t(lang, 'Daily Production Comparison (MT)', 'দৈনিক উৎপাদন তুলনা (MT)')
                      : chartMode === 'variance'
                        ? t(lang, 'Output & Net Variance Trend', 'উৎপাদন ও পার্থক্যের ধারা')
                        : t(lang, 'Furnace Energy & Melt Rate', 'ফার্নেস বিদ্যুৎ ও মেল্ট রেট')}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {chartMode === 'output'
                      ? t(lang, '15T Furnace gross vs 8mm Rolling net output', '১৫ টন ফার্নেস বনাম ৮ মিমি রোলিং নিট')
                      : chartMode === 'variance'
                        ? t(lang, 'Surplus / billet draw balance across recorded dates', 'তারিখ অনুযায়ী বিলেট উদ্বৃত্ত বা ঘাটতির ধারা')
                        : t(lang, 'Average electricity kWh/MT and hourly melt rate', 'দৈনিক গড় বিদ্যুৎ kWh/MT ও উৎপাদন হার')}
                  </p>
                </div>

                <div className="flex items-center gap-2 no-print">
                  <div
                    role="group"
                    aria-label={t(lang, 'Chart view mode', 'চার্ট মোড')}
                    className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg"
                  >
                    {(
                      [
                        ['output', t(lang, 'Output', 'উৎপাদন')],
                        ['variance', t(lang, 'Trend', 'ধারা')],
                        ['energy', t(lang, 'Energy', 'বিদ্যুৎ')],
                      ] as const
                    ).map(([modeKey, modeLabel]) => (
                      <button
                        key={modeKey}
                        type="button"
                        onClick={() => setChartMode(modeKey)}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                          chartMode === modeKey
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {modeLabel}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('compare')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950 cursor-pointer whitespace-nowrap"
                  >
                    <span>{t(lang, 'Compare', 'তুলনা')}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {compareChartData.length === 0 ? (
                <div className="flex-1 min-h-[240px] flex items-center justify-center text-xs text-slate-500">
                  {t(lang, 'No production data for this timeframe.', 'এই সময়সীমায় কোনো ডেটা নেই।')}
                </div>
              ) : (
                <div className="h-[250px] sm:h-[280px] w-full mt-auto">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    {chartMode === 'output' ? (
                      <BarChart
                        data={compareChartData}
                        margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                        <XAxis
                          dataKey="date"
                          tick={{ fontSize: 11, fill: '#475569' }}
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
                            <ChartTooltipContent
                              active={props.active}
                              payload={props.payload as readonly TooltipPayloadEntry[] | undefined}
                              lang={lang}
                              mode="output"
                            />
                          )}
                        />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                        <Bar
                          dataKey="furnaceMt"
                          name={t(lang, 'Furnace (MT)', 'ফার্নেস (MT)')}
                          fill="#F59E0B"
                          radius={[3, 3, 0, 0]}
                          maxBarSize={32}
                        />
                        <Bar
                          dataKey="rollingMt"
                          name={t(lang, 'Rolling Net (MT)', 'রোলিং নিট (MT)')}
                          fill="#0EA5E9"
                          radius={[3, 3, 0, 0]}
                          maxBarSize={32}
                        />
                      </BarChart>
                    ) : chartMode === 'variance' ? (
                      <ComposedChart
                        data={compareChartData}
                        margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                        <XAxis
                          dataKey="date"
                          tick={{ fontSize: 11, fill: '#475569' }}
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
                            <ChartTooltipContent
                              active={props.active}
                              payload={props.payload as readonly TooltipPayloadEntry[] | undefined}
                              lang={lang}
                              mode="variance"
                            />
                          )}
                        />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                        <Area
                          type="monotone"
                          dataKey="furnaceMt"
                          name={t(lang, 'Furnace (MT)', 'ফার্নেস (MT)')}
                          fill="#FEF3C7"
                          stroke="#D97706"
                          strokeWidth={2}
                        />
                        <Area
                          type="monotone"
                          dataKey="rollingMt"
                          name={t(lang, 'Rolling Net (MT)', 'রোলিং নিট (MT)')}
                          fill="#E0F2FE"
                          stroke="#0284C7"
                          strokeWidth={2}
                        />
                        <Line
                          type="monotone"
                          dataKey="varianceMt"
                          name={t(lang, 'Variance (MT)', 'পার্থক্য (MT)')}
                          stroke="#0F172A"
                          strokeWidth={2}
                          dot={{ r: 2.5, fill: '#0F172A' }}
                        />
                      </ComposedChart>
                    ) : (
                      <ComposedChart
                        data={compareChartData}
                        margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                      >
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
                            <ChartTooltipContent
                              active={props.active}
                              payload={props.payload as readonly TooltipPayloadEntry[] | undefined}
                              lang={lang}
                              mode="energy"
                            />
                          )}
                        />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                        <Bar
                          yAxisId="left"
                          dataKey="kwhPerMt"
                          name={t(lang, 'Energy (kWh/MT)', 'বিদ্যুৎ (kWh/MT)')}
                          fill="#334155"
                          radius={[3, 3, 0, 0]}
                          maxBarSize={28}
                        />
                        <Line
                          yAxisId="right"
                          type="monotone"
                          dataKey="rateMtPerHr"
                          name={t(lang, 'Melt Rate (MT/hr)', 'মেল্ট রেট (MT/hr)')}
                          stroke="#D97706"
                          strokeWidth={2}
                          dot={{ r: 2.5, fill: '#D97706' }}
                        />
                      </ComposedChart>
                    )}
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Right: Mill Balance & Operational Efficiency Panel */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      {t(lang, 'Mill Balance & Efficiency', 'মিল ব্যালেন্স ও দক্ষতা')}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {t(lang, 'Material flow, charging mix & plant load', 'উৎপাদন প্রবাহ, চার্জিং অনুপাত ও লোড')}
                    </p>
                  </div>
                  <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
                    {rollingYieldPct.toFixed(1)}% {t(lang, 'yield', 'ফলন')}
                  </span>
                </div>

                {/* Mass Balance Summary */}
                <div className="py-3.5 space-y-2.5 border-b border-slate-200 tabular-nums">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600">
                      {t(lang, 'Furnace Gross → Net Output', 'ফার্নেস মোট → নিট উৎপাদন')}
                    </span>
                    <span className="font-mono font-semibold text-slate-900">
                      {steelAgg.totalMt.toFixed(3)} → {steelAgg.totalNetMt.toFixed(3)} MT
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600">
                      {t(lang, 'Rolling Input → Net Finished', 'রোলিং ইনপুট → নিট ফিনিশড')}
                    </span>
                    <span className="font-mono font-semibold text-slate-900">
                      {rollingAgg.totalInputMt.toFixed(3)} → {rollingAgg.totalNetOutputMt.toFixed(3)} MT
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600">
                      {t(lang, 'Net Mill Balance (F − R)', 'নিট মিল ব্যালেন্স (F − R)')}
                    </span>
                    <span
                      className={`font-mono font-semibold ${
                        steelAgg.totalMt - rollingAgg.totalNetOutputMt >= 0
                          ? 'text-emerald-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {steelAgg.totalMt - rollingAgg.totalNetOutputMt >= 0 ? '+' : ''}
                      {(steelAgg.totalMt - rollingAgg.totalNetOutputMt).toFixed(3)} MT
                    </span>
                  </div>
                </div>

                {/* Hot Charging vs Reheat Mix */}
                <div className="py-3.5 border-b border-slate-200 tabular-nums">
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-medium text-slate-700">
                      {t(lang, 'Rolling Charge Mix', 'রোলিং চার্জ অনুপাত')}
                    </span>
                    <span className="font-mono text-slate-600">
                      {rollingTotalBillets > 0
                        ? `${rollingHotSharePct.toFixed(1)}% ${t(lang, 'Hot', 'হট')} · ${(100 - rollingHotSharePct).toFixed(1)}% ${t(lang, 'Reheat', 'রিহিট')}`
                        : t(lang, 'No billets logged', 'কোনো বিলেট নেই')}
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 rounded-sm overflow-hidden flex">
                    {rollingTotalBillets > 0 && (
                      <>
                        <div
                          className="h-full bg-amber-500"
                          style={{ width: `${rollingHotSharePct}%` }}
                          title={`${t(lang, 'Hot Charging', 'হট চার্জিং')}: ${rollingAgg.totalHotPcs.toLocaleString()} pc`}
                        />
                        <div
                          className="h-full bg-sky-500"
                          style={{ width: `${100 - rollingHotSharePct}%` }}
                          title={`${t(lang, 'Reheat', 'রিহিট')}: ${rollingAgg.totalReheatPcs.toLocaleString()} pc`}
                        />
                      </>
                    )}
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 font-mono">
                    <span>
                      {t(lang, 'Hot', 'হট')}: {rollingAgg.totalHotPcs.toLocaleString()} pc
                    </span>
                    <span>
                      {t(lang, 'Reheat', 'রিহিট')}: {rollingAgg.totalReheatPcs.toLocaleString()} pc
                    </span>
                  </div>
                </div>
              </div>

              {/* Clean 2x3 Operational Key Figures */}
              <div className="pt-3 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 tabular-nums">
                <div>
                  <div className="text-[11px] text-slate-500">
                    {t(lang, 'Avg Furnace Load', 'গড় ফার্নেস লোড')}
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {steelAgg.avgLoadKw > 0 ? `${Math.round(steelAgg.avgLoadKw).toLocaleString()} kW` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">
                    {t(lang, 'Total Melt Time', 'মোট গলন সময়')}
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {steelAgg.totalDurationHrs > 0 ? `${steelAgg.totalDurationHrs.toFixed(1)} hrs` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">
                    {t(lang, 'Avg Billet Weight', 'গড় বিলেট ওজন')}
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {steelAgg.avgWeightPerPcKg > 0 ? `${steelAgg.avgWeightPerPcKg.toFixed(1)} kg` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">
                    {t(lang, 'Total Rolling Loss', 'মোট রোলিং লস')}
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {rollingAgg.totalLossMt > 0 ? `${rollingAgg.totalLossMt.toFixed(3)} MT` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">
                    {t(lang, 'Mal / Ladle Return', 'মাল / ল্যাডল রিটার্ন')}
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {steelAgg.totalMalLossKg + steelAgg.totalLadleReturnKg > 0
                      ? `${Math.round(steelAgg.totalMalLossKg + steelAgg.totalLadleReturnKg)} kg`
                      : '0 kg'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">
                    {t(lang, 'Rolling Faults', 'রোলিং ফল্ট')}
                  </div>
                  <div
                    className={`font-mono text-sm font-bold ${
                      rollingAgg.totalFaultCount > 0 ? 'text-amber-700' : 'text-slate-900'
                    }`}
                  >
                    {rollingAgg.totalFaultCount}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Section 3: Reconciliation Table & Dual Mill Production Logs */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
            {/* Search & filter header */}
            <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  {t(lang, 'Production Logs & Reconciliation', 'প্রোডাকশন লগ ও মিল হিসাব')}
                </h2>
                <span className="text-xs text-slate-500 tabular-nums">
                  · {filteredSteel.length} {t(lang, 'heats', 'হিট')} · {filteredRolling.length}{' '}
                  {t(lang, 'shifts', 'শিফট')}
                </span>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t(lang, 'Filter date, heat #, size...', 'তারিখ, হিট #, সাইজ খুঁজুন...')}
                  aria-label={t(lang, 'Search production logs', 'প্রোডাকশন লগ খুঁজুন')}
                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label={t(lang, 'Clear search', 'সার্চ মুছুন')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Date-by-Date Reconciliation */}
            <div className={mobileSection === 'summary' ? 'block' : 'hidden lg:block'}>
              <div className="px-4 sm:px-6 py-2.5 bg-slate-50/50 border-b border-slate-200 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  {t(lang, 'Date-by-Date Summary', 'তারিখ অনুযায়ী সারসংক্ষেপ')}
                </span>
                <div className="flex items-center gap-3">
                  {selectedDate !== 'all' && (
                    <button
                      type="button"
                      onClick={() => handleSelectPreset('all')}
                      className="text-xs font-semibold text-amber-800 hover:underline cursor-pointer"
                    >
                      {t(lang, 'Show all dates', 'সব তারিখ দেখুন')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigateTab('compare')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950 cursor-pointer"
                  >
                    <span>{t(lang, 'Full Compare', 'পূর্ণ তুলনা')}</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="max-h-[290px] overflow-y-auto custom-scrollbar">
                <table className="w-full text-xs text-left tabular-nums">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="py-2.5 px-4 sm:px-6 font-semibold">{t(lang, 'Date', 'তারিখ')}</th>
                      <th className="hidden sm:table-cell py-2.5 px-3 font-semibold text-right">
                        {t(lang, 'Heats', 'হিট')}
                      </th>
                      <th className="py-2.5 px-3 font-semibold text-right text-amber-900">
                        {t(lang, 'Furnace (MT)', 'ফার্নেস (MT)')}
                      </th>
                      <th className="hidden md:table-cell py-2.5 px-3 font-semibold text-right">
                        {t(lang, 'Shifts', 'শিফট')}
                      </th>
                      <th className="hidden sm:table-cell py-2.5 px-3 font-semibold text-right">
                        {t(lang, 'Billets', 'বিলেট')}
                      </th>
                      <th className="py-2.5 px-3 font-semibold text-right text-sky-900">
                        {t(lang, 'Rolling Net (MT)', 'রোলিং নিট (MT)')}
                      </th>
                      <th className="py-2.5 px-4 sm:px-6 font-semibold text-right">
                        {t(lang, 'Variance (MT)', 'পার্থক্য (MT)')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dailyReconRows.map((r) => {
                      const active = selectedDate === r.date;
                      return (
                        <tr
                          key={r.date}
                          onClick={() => handleDateChange(active ? 'all' : r.date)}
                          className={`cursor-pointer transition-colors ${
                            active
                              ? 'bg-amber-50/80 text-slate-950 font-semibold'
                              : 'hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <td className="py-2.5 px-4 sm:px-6 font-mono font-semibold whitespace-nowrap">
                            <span className="hidden sm:inline">{r.date}</span>
                            <span className="sm:hidden">{r.date.slice(5)}</span>
                            {active && (
                              <span className="ml-2 text-[11px] font-sans font-semibold text-amber-800">
                                ({t(lang, 'Filtered', 'ফিল্টারকৃত')})
                              </span>
                            )}
                          </td>
                          <td className="hidden sm:table-cell py-2.5 px-3 text-right font-mono text-slate-600">
                            {r.heatCount > 0 ? r.heatCount : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-amber-900">
                            {r.heatCount > 0 ? r.furnaceMt.toFixed(3) : '—'}
                          </td>
                          <td className="hidden md:table-cell py-2.5 px-3 text-right font-mono text-slate-600">
                            {r.shiftCount > 0 ? r.shiftCount : '—'}
                          </td>
                          <td className="hidden sm:table-cell py-2.5 px-3 text-right font-mono text-slate-600">
                            {r.shiftCount > 0 ? r.rollingPcs.toLocaleString() : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-sky-900">
                            {r.shiftCount > 0 ? r.rollingOutputMt.toFixed(4) : '—'}
                          </td>
                          <td
                            className={`py-2.5 px-4 sm:px-6 text-right font-mono font-semibold ${
                              r.varianceMt >= 0 ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {r.varianceMt >= 0 ? '+' : ''}
                            {r.varianceMt.toFixed(3)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Dual Mill Production Tables */}
            <div className="grid grid-cols-1 xl:grid-cols-2 xl:divide-x divide-slate-200">
              {/* Steel Mill Heats */}
              <div className={`${mobileSection === 'steel' ? 'block' : 'hidden lg:block'} print:block print-show`}>
                <div className="px-4 sm:px-6 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/40">
                  <div className="text-xs sm:text-sm font-bold text-slate-900">
                    {t(lang, 'Steel Mill Heats', 'স্টিল মিল হিটসমূহ')}
                    <span className="ml-1.5 text-xs font-normal text-slate-500 tabular-nums">
                      ({filteredSteel.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-3 no-print">
                    {filteredSteel.length > 0 && (
                      <button
                        type="button"
                        onClick={() => exportSteelHeatsCsv(filteredSteel)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>CSV</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onNavigateTab('steel')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <span>{t(lang, 'Manage', 'সব দেখুন')}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-slate-200 max-h-[380px] overflow-y-auto custom-scrollbar print-expand">
                  {steelDayGroups.map((dayGroup, idx) => {
                    const isOpen =
                      dayGroup.date in expandedSteelDays
                        ? expandedSteelDays[dayGroup.date]
                        : selectedDate !== 'all' || Boolean(normalizedQuery) || idx === 0;
                    return (
                      <div key={dayGroup.date}>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSteelDays((prev) => ({
                              ...prev,
                              [dayGroup.date]: !isOpen,
                            }))
                          }
                          className="w-full px-4 sm:px-5 py-2.5 bg-slate-50/70 hover:bg-slate-100/80 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors"
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {isOpen ? (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            )}
                            <span className="font-mono font-bold text-slate-900">
                              {dayGroup.date}
                            </span>
                            {dayGroup.dayBn && (
                              <span className="hidden sm:inline text-slate-500">
                                · {dayGroup.dayBn}
                              </span>
                            )}
                            <span className="text-xs text-amber-800 font-semibold tabular-nums">
                              · {dayGroup.agg.count} {t(lang, 'heats', 'হিট')}
                            </span>
                          </span>
                          <span className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                            <span className="font-semibold text-slate-900">
                              {dayGroup.agg.totalMt.toFixed(3)} MT
                            </span>
                            <span className="hidden sm:inline text-amber-800">
                              {dayGroup.agg.hotPctVsField.toFixed(1)}%
                            </span>
                          </span>
                        </button>
                        {isOpen && (
                          <table className="w-full text-xs text-left tabular-nums border-t border-slate-100">
                            <thead className="bg-white text-slate-500 border-b border-slate-200">
                              <tr>
                                <th className="py-2 px-4 font-medium">{t(lang, 'Heat', 'হিট')}</th>
                                <th className="py-2 px-2 font-medium">{t(lang, 'Shift', 'শিফট')}</th>
                                <th className="py-2 px-2 font-medium text-right">MT</th>
                                <th className="py-2 px-2 font-medium text-right">
                                  {t(lang, 'Hot %', 'হট %')}
                                </th>
                                <th className="hidden sm:table-cell py-2 px-2 font-medium text-right">
                                  kWh/MT
                                </th>
                                <th className="py-2 px-4 font-medium text-right">MT/hr</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {dayGroup.rows.map(({ heat: h, metrics: m }) => (
                                <tr
                                  key={h.id}
                                  onClick={() => onNavigateTab('steel')}
                                  className="hover:bg-amber-50/40 cursor-pointer transition-colors"
                                >
                                  <td className="py-2 px-4 whitespace-nowrap">
                                    <span className="font-mono font-semibold text-slate-900">
                                      #{h.heatNumber}
                                    </span>
                                    <span className="ml-1.5 text-[11px] font-mono text-slate-500">
                                      {h.startTime}–{h.endTime}
                                    </span>
                                  </td>
                                  <td className="py-2 px-2 text-slate-600 whitespace-nowrap">
                                    {getShiftLabel(h.shiftName, lang)}
                                  </td>
                                  <td className="py-2 px-2 text-right font-mono font-semibold text-slate-900">
                                    {m.totalMt.toFixed(3)}
                                  </td>
                                  <td className="py-2 px-2 text-right font-mono text-amber-800">
                                    {m.hotPctVsField.toFixed(1)}%
                                  </td>
                                  <td className="hidden sm:table-cell py-2 px-2 text-right font-mono text-slate-600">
                                    {m.effectiveKwhPerMt > 0 ? m.effectiveKwhPerMt.toFixed(0) : '—'}
                                  </td>
                                  <td className="py-2 px-4 text-right font-mono text-slate-700">
                                    {m.rateMtPerHr.toFixed(2)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    );
                  })}
                  {steelDayGroups.length === 0 && (
                    <div className="py-10 px-4 text-center text-xs text-slate-500">
                      {t(
                        lang,
                        'No furnace heats match the active filter.',
                        'এই ফিল্টারে কোনো ফার্নেস হিট নেই।',
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Rolling Mill Shifts */}
              <div
                className={`border-t xl:border-t-0 border-slate-200 print:block print-show ${
                  mobileSection === 'rolling' ? 'block' : 'hidden lg:block'
                }`}
              >
                <div className="px-4 sm:px-6 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/40">
                  <div className="text-xs sm:text-sm font-bold text-slate-900">
                    {t(lang, 'Rolling Mill Shifts', 'রোলিং মিল শিফটসমূহ')}
                    <span className="ml-1.5 text-xs font-normal text-slate-500 tabular-nums">
                      ({filteredRolling.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-3 no-print">
                    {latestRolling && (
                      <button
                        type="button"
                        onClick={() => exportRollingShiftCsv(latestRolling.shift)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                        title={t(lang, 'Export latest shift CSV', 'সর্বশেষ শিফট CSV')}
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>CSV</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onNavigateTab('rolling')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-sky-800 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <span>{t(lang, 'Manage', 'সব দেখুন')}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="max-h-[380px] overflow-y-auto custom-scrollbar print-expand">
                  <table className="w-full text-xs text-left tabular-nums">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                      <tr>
                        <th className="py-2 px-4 font-semibold">
                          {t(lang, 'Size / Date', 'সাইজ / তারিখ')}
                        </th>
                        <th className="py-2 px-2 font-semibold text-right">
                          {t(lang, 'Pcs', 'পিস')}
                        </th>
                        <th className="hidden sm:table-cell py-2 px-2 font-semibold text-right">
                          {t(lang, 'Faults', 'ফল্ট')}
                        </th>
                        <th className="py-2 px-2 font-semibold text-right">
                          {t(lang, 'Loss %', 'লস %')}
                        </th>
                        <th className="py-2 px-4 font-semibold text-right">
                          {t(lang, 'Net MT', 'নিট MT')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rollingRows.map(({ shift: s, summary: rs }) => (
                        <tr
                          key={s.id}
                          onClick={() => onOpenRollingShift(s.id)}
                          className="hover:bg-sky-50/40 cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span className="font-semibold text-slate-900">{s.productSize}</span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            <span className="font-mono text-slate-500">
                              <span className="hidden sm:inline">{s.shiftDate}</span>
                              <span className="sm:hidden">{s.shiftDate.slice(5)}</span>
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-slate-800">
                            {rs.totalPcs.toLocaleString()}
                          </td>
                          <td className="hidden sm:table-cell py-2.5 px-2 text-right font-mono text-slate-600">
                            {s.faultLogs.length}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-slate-600">
                            {rs.effectiveBurningLossPct.toFixed(2)}%
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-emerald-700">
                            {rs.totalNetOutputMt.toFixed(4)}
                          </td>
                        </tr>
                      ))}
                      {rollingRows.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-10 px-4 text-center text-slate-500">
                            {t(
                              lang,
                              'No rolling shifts match the active filter.',
                              'এই ফিল্টারে কোনো রোলিং শিফট নেই।',
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Latest Verification Summary Strip */}
            {(latestSteel || latestRolling) && (
              <div className="px-4 sm:px-6 py-3.5 bg-slate-50/60 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-600 tabular-nums">
                {latestSteel && (
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {t(lang, 'Latest Furnace Heat', 'সর্বশেষ ফার্নেস হিট')}: #{latestSteel.heat.heatNumber}{' '}
                      <span className="font-mono font-normal text-slate-500">
                        ({latestSteel.heat.heatDate})
                      </span>
                    </span>
                    <span className="font-mono text-slate-700">
                      {formatTonKg(latestSteel.heat.totalWeightKg, lang)} ·{' '}
                      {latestSteel.metrics.avgWeightPerPcKg.toFixed(2)} kg/pc ·{' '}
                      {t(lang, 'Net', 'নিট')} {latestSteel.metrics.netWeightMt.toFixed(3)} MT
                    </span>
                  </div>
                )}
                {latestRolling && (
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {t(lang, 'Latest Rolling Shift', 'সর্বশেষ রোলিং শিফট')}:{' '}
                      {latestRolling.shift.productSize}{' '}
                      <span className="font-mono font-normal text-slate-500">
                        ({latestRolling.shift.shiftDate})
                      </span>
                    </span>
                    <span className="font-mono text-slate-700">
                      {latestRolling.summary.totalPcs.toLocaleString()} pc ({latestRolling.summary.hotChargingPcs}{' '}
                      {t(lang, 'Hot', 'হট')}, {latestRolling.summary.reheatPcs}{' '}
                      {t(lang, 'Reheat', 'রিহিট')}) · {latestRolling.summary.totalNetOutputMt.toFixed(4)} MT
                    </span>
                  </div>
                )}
              </div>
            )}
          </section>

          <ReportCommentsSection
            lang={lang}
            storageKey={`exec_${selectedDate}_${effectivePreset}`}
            preparedBy={preparedBy}
            reportTitle={t(
              lang,
              'Plant Operations Executive Report',
              'প্ল্যান্ট অপারেশনস এক্সিকিউটিভ রিপোর্ট',
            )}
          />
        </>
      )}
    </div>
  );
}
