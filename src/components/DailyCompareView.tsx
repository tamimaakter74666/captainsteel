import { useMemo, useState } from 'react';
import {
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
import { Printer, X } from 'lucide-react';
import type { PortalLang, RollingShiftRecord, SteelHeatRecord } from '../types/portal.ts';
import { aggregateRollingShifts, aggregateSteelHeats } from '../lib/calculations.ts';
import { t } from '../lib/i18n.ts';
import { ReportCommentsSection, ReportPrintHeader, triggerReportPrint } from './ReportPrintLayout.tsx';

interface DailyCompareViewProps {
  lang: PortalLang;
  rollingShifts: RollingShiftRecord[];
  steelHeats: SteelHeatRecord[];
  preparedBy?: string;
  onSelectDateInMain?: (date: string) => void;
}

type ComparePreset = 'all' | '7d' | '10d' | '30d';

interface CompareTooltipPayload {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
  payload?: {
    fullDate?: string;
    rollingPcs?: number;
  };
}

function CompareTooltip({
  active,
  payload,
  lang,
}: {
  active?: boolean;
  payload?: readonly CompareTooltipPayload[];
  lang: PortalLang;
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
          const formatted =
            item.dataKey === 'varianceMt'
              ? `${val >= 0 ? '+' : ''}${val.toFixed(3)}`
              : val.toFixed(3);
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
                {formatted} <span className="text-[10px] font-normal text-slate-500">MT</span>
              </span>
            </div>
          );
        })}
        {typeof row?.rollingPcs === 'number' && row.rollingPcs > 0 && (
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

export function DailyCompareView({
  lang,
  rollingShifts,
  steelHeats,
  preparedBy,
  onSelectDateInMain,
}: DailyCompareViewProps) {
  const [mobileView, setMobileView] = useState<'table' | 'chart'>('table');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [preset, setPreset] = useState<ComparePreset>('all');
  const [chartType, setChartType] = useState<'bar' | 'variance'>('bar');

  const allRows = useMemo(() => {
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
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((entry) => {
        const sAgg = aggregateSteelHeats(entry.heats);
        const rAgg = aggregateRollingShifts(entry.shifts);
        const varianceMt = sAgg.totalMt - rAgg.totalNetOutputMt;
        return {
          date: entry.date,
          heatCount: sAgg.count,
          furnaceMt: sAgg.totalMt,
          furnaceNetMt: sAgg.totalNetMt,
          furnaceLossMt: sAgg.totalLossMt,
          shiftCount: rAgg.count,
          rollingPcs: rAgg.totalBillets,
          rollingInputMt: rAgg.totalInputMt,
          rollingLossMt: rAgg.totalLossMt,
          rollingOutputMt: rAgg.totalNetOutputMt,
          varianceMt,
          hasBoth: sAgg.count > 0 && rAgg.count > 0,
        };
      });
  }, [steelHeats, rollingShifts]);

  const uniqueDates = useMemo(() => allRows.map((r) => r.date).reverse(), [allRows]);

  const allowedDates = useMemo(() => {
    if (startDate || endDate) {
      const set = new Set<string>();
      uniqueDates.forEach((d) => {
        if (startDate && d < startDate) return;
        if (endDate && d > endDate) return;
        set.add(d);
      });
      return set;
    }
    if (dateFilter !== 'all') return new Set([dateFilter]);
    if (preset === '7d') return new Set(uniqueDates.slice(0, 7));
    if (preset === '10d') return new Set(uniqueDates.slice(0, 10));
    if (preset === '30d') return new Set(uniqueDates.slice(0, 30));
    return null;
  }, [dateFilter, startDate, endDate, preset, uniqueDates]);

  const rows = useMemo(
    () => (allowedDates ? allRows.filter((r) => allowedDates.has(r.date)) : allRows),
    [allRows, allowedDates],
  );

  const totals = useMemo(() => {
    const filteredHeats = allowedDates
      ? steelHeats.filter((h) => allowedDates.has(h.heatDate))
      : steelHeats;
    const filteredShifts = allowedDates
      ? rollingShifts.filter((s) => allowedDates.has(s.shiftDate))
      : rollingShifts;
    const sAgg = aggregateSteelHeats(filteredHeats);
    const rAgg = aggregateRollingShifts(filteredShifts);
    return {
      heatCount: sAgg.count,
      furnaceMt: sAgg.totalMt,
      shiftCount: rAgg.count,
      rollingPcs: rAgg.totalBillets,
      rollingOutputMt: rAgg.totalNetOutputMt,
      varianceMt: sAgg.totalMt - rAgg.totalNetOutputMt,
    };
  }, [steelHeats, rollingShifts, allowedDates]);

  const chartData = useMemo(
    () =>
      rows.map((r) => ({
        date: r.date.slice(5),
        fullDate: r.date,
        furnaceMt: Number(r.furnaceMt.toFixed(3)),
        rollingMt: Number(r.rollingOutputMt.toFixed(3)),
        varianceMt: Number(r.varianceMt.toFixed(3)),
        rollingPcs: r.rollingPcs,
      })),
    [rows],
  );

  const dateRangeLabel = useMemo(() => {
    if (rows.length === 0) return t(lang, 'No dates recorded yet', 'কোনো তারিখ পাওয়া যায়নি');
    if (rows.length === 1) return rows[0].date;
    return `${rows[0].date} ${t(lang, 'to', 'থেকে')} ${rows[rows.length - 1].date}`;
  }, [rows, lang]);

  return (
    <div className="space-y-4">
      <ReportPrintHeader
        lang={lang}
        reportTitle={t(
          lang,
          'Daily Mill Comparison & Reconciliation Report',
          'দৈনিক মিল তুলনা ও সমন্বয় প্রতিবেদন',
        )}
        reportSubtitle={t(
          lang,
          'Day-by-day 15T Steel Furnace vs 8mm Rolling Mill Output & Variance',
          'তারিখ অনুযায়ী ১৫ টন স্টিল ফার্নেস ও ৮ মিমি রোলিং মিলের উৎপাদন ও পার্থক্য',
        )}
        scopeLabel={`${dateRangeLabel} (${rows.length} ${t(lang, 'dates', 'তারিখ')})`}
        preparedBy={preparedBy}
        metaItems={[
          { label: t(lang, 'Furnace', 'ফার্নেস'), value: `${totals.furnaceMt.toFixed(3)} MT` },
          { label: t(lang, 'Rolling Net', 'রোলিং নিট'), value: `${totals.rollingOutputMt.toFixed(4)} MT` },
          {
            label: t(lang, 'Variance', 'পার্থক্য'),
            value: `${totals.varianceMt >= 0 ? '+' : ''}${totals.varianceMt.toFixed(3)} MT`,
          },
        ]}
      />

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
      {/* Header & Controls */}
      <div className="px-4 sm:px-6 py-3.5 sm:py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
            {t(lang, 'Daily Mill Comparison', 'দৈনিক মিল তুলনা')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums truncate">
            {dateRangeLabel} · {rows.length} {t(lang, 'dates', 'তারিখ')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <div
            role="group"
            aria-label={t(lang, 'Range filter', 'সময়সীমা ফিল্টার')}
            className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg"
          >
            {(
              [
                ['all', t(lang, 'All', 'সব')],
                ['7d', t(lang, '7D', '৭ দিন')],
                ['10d', t(lang, '10D', '১০ দিন')],
                ['30d', t(lang, '30D', '৩০ দিন')],
              ] as const
            ).map(([key, label]) => {
              const active = !startDate && !endDate && dateFilter === 'all' && preset === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setPreset(key);
                    setDateFilter('all');
                    setStartDate('');
                    setEndDate('');
                  }}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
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
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setDateFilter('all');
              }}
              aria-label={t(lang, 'End date', 'শেষ তারিখ')}
              title={t(lang, 'End date', 'শেষ তারিখ')}
              className="text-xs font-mono font-semibold text-slate-900 bg-transparent focus:outline-none py-0.5 cursor-pointer"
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

          <select
            value={uniqueDates.includes(dateFilter) ? dateFilter : 'all'}
            onChange={(e) => {
              const nextDate = e.target.value;
              setDateFilter(nextDate);
              if (nextDate !== 'all') {
                setStartDate('');
                setEndDate('');
                setPreset('all');
              }
            }}
            aria-label="Filter comparison by date"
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

          <button
            type="button"
            onClick={() =>
              triggerReportPrint({
                lang,
                title: t(
                  lang,
                  'Daily Mill Comparison Report',
                  'দৈনিক মিল তুলনা রিপোর্ট',
                ),
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{t(lang, 'Print', 'প্রিন্ট')}</span>
          </button>
        </div>
      </div>

      {/* Unified 4-KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200 bg-slate-50/40 tabular-nums">
        <div className="px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="text-xs font-semibold text-amber-800 truncate">
            {t(lang, 'Furnace Output', 'ফার্নেস উৎপাদন')}
          </div>
          <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-slate-900">
            {totals.furnaceMt.toFixed(3)}{' '}
            <span className="text-xs font-medium text-slate-500">MT</span>
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            {totals.heatCount} {t(lang, 'heats', 'টি হিট')}
          </div>
        </div>

        <div className="px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="text-xs font-semibold text-sky-800 truncate">
            {t(lang, 'Rolling Net', 'রোলিং নিট')}
          </div>
          <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-slate-900">
            {totals.rollingOutputMt.toFixed(4)}{' '}
            <span className="text-xs font-medium text-slate-500">MT</span>
          </div>
          <div className="mt-0.5 text-xs text-slate-500 truncate">
            {totals.shiftCount} {t(lang, 'shifts', 'শিফট')} · {totals.rollingPcs.toLocaleString()} pc
          </div>
        </div>

        <div className="px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="text-xs font-semibold text-slate-700 truncate">
            {t(lang, 'Variance (F − R)', 'পার্থক্য (F − R)')}
          </div>
          <div
            className={`mt-1 font-mono text-xl sm:text-2xl font-bold ${
              totals.varianceMt >= 0 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {totals.varianceMt >= 0 ? '+' : ''}
            {totals.varianceMt.toFixed(3)}{' '}
            <span className="text-xs font-medium text-slate-500">MT</span>
          </div>
          <div className="mt-0.5 text-xs text-slate-500 truncate">
            {totals.varianceMt >= 0
              ? t(lang, 'Billet surplus', 'বিলেট উদ্বৃত্ত')
              : t(lang, 'From prior stock', 'পূর্বের স্টক থেকে')}
          </div>
        </div>

        <div className="px-4 sm:px-6 py-3.5 sm:py-4">
          <div className="text-xs font-semibold text-slate-700 truncate">
            {t(lang, 'Dates Tracked', 'মোট তারিখ')}
          </div>
          <div className="mt-1 font-mono text-xl sm:text-2xl font-bold text-slate-900">
            {rows.length}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 truncate">
            {rows.filter((r) => r.hasBoth).length} {t(lang, 'both mills', 'দিনে উভয় মিল')}
          </div>
        </div>
      </div>

      {/* Mobile-only Table/Chart switcher */}
      <div className="md:hidden grid grid-cols-2 bg-slate-100 divide-x divide-slate-200 no-print">
        <button
          type="button"
          onClick={() => setMobileView('table')}
          className={`py-2.5 text-xs font-semibold cursor-pointer ${
            mobileView === 'table' ? 'bg-slate-900 text-white' : 'text-slate-600'
          }`}
        >
          {t(lang, 'Table', 'টেবিল')}
        </button>
        <button
          type="button"
          onClick={() => setMobileView('chart')}
          className={`py-2.5 text-xs font-semibold cursor-pointer ${
            mobileView === 'chart' ? 'bg-slate-900 text-white' : 'text-slate-600'
          }`}
        >
          {t(lang, 'Chart', 'চার্ট')}
        </button>
      </div>

      {/* Comparison Chart */}
      <div
        className={`p-4 sm:p-6 print-shadow-none print:block print-show print-avoid-break ${
          mobileView === 'chart' ? 'block' : 'hidden md:block'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-bold text-slate-900">
            {t(lang, 'Daily Output Comparison (MT)', 'দৈনিক উৎপাদন তুলনা (টন)')}
          </h2>
          <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg no-print">
            <button
              type="button"
              onClick={() => setChartType('bar')}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                chartType === 'bar'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t(lang, 'Bar Output', 'বার চার্ট')}
            </button>
            <button
              type="button"
              onClick={() => setChartType('variance')}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                chartType === 'variance'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t(lang, 'With Variance', 'পার্থক্যসহ')}
            </button>
          </div>
        </div>
        {chartData.length === 0 ? (
          <div className="h-56 flex items-center justify-center text-xs text-slate-500">
            {t(lang, 'No production records available yet.', 'এখনো কোনো প্রোডাকশন ডেটা নেই।')}
          </div>
        ) : (
          <div className="h-60 sm:h-72 w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              {chartType === 'bar' ? (
                <BarChart data={chartData} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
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
                      <CompareTooltip
                        active={props.active}
                        payload={props.payload as readonly CompareTooltipPayload[] | undefined}
                        lang={lang}
                      />
                    )}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey="furnaceMt"
                    name={t(lang, 'Furnace (MT)', 'ফার্নেস (MT)')}
                    fill="#F59E0B"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={38}
                  />
                  <Bar
                    dataKey="rollingMt"
                    name={t(lang, 'Rolling Net (MT)', 'রোলিং নিট (MT)')}
                    fill="#0EA5E9"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={38}
                  />
                </BarChart>
              ) : (
                <ComposedChart data={chartData} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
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
                      <CompareTooltip
                        active={props.active}
                        payload={props.payload as readonly CompareTooltipPayload[] | undefined}
                        lang={lang}
                      />
                    )}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey="furnaceMt"
                    name={t(lang, 'Furnace (MT)', 'ফার্নেস (MT)')}
                    fill="#F59E0B"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={30}
                  />
                  <Bar
                    dataKey="rollingMt"
                    name={t(lang, 'Rolling Net (MT)', 'রোলিং নিট (MT)')}
                    fill="#0EA5E9"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={30}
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
              )}
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Side-by-Side Daily Table */}
      <div
        className={`overflow-hidden print-shadow-none print:block print-show ${
          mobileView === 'table' ? 'block' : 'hidden md:block'
        }`}
      >
        <div className="px-4 sm:px-6 py-3 border-b border-slate-200 bg-slate-50/40 flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">
            {t(lang, 'Per-Day Reconciliation', 'প্রতিদিনের মিল ও তুলনা')}
          </h2>
          {onSelectDateInMain && (
            <span className="text-xs text-slate-500 hidden sm:inline">
              {t(lang, 'Click a row to open date in overview', 'ওভারভিউতে দেখতে সারিতে ক্লিক করুন')}
            </span>
          )}
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-xs text-left tabular-nums">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 whitespace-nowrap">
              <tr>
                <th className="px-4 sm:px-6 py-2.5 font-semibold">{t(lang, 'Date', 'তারিখ')}</th>
                <th className="hidden md:table-cell px-3 py-2.5 font-semibold text-right">
                  {t(lang, 'Heats', 'হিট')}
                </th>
                <th className="px-3 sm:px-4 py-2.5 font-semibold text-right text-amber-900 bg-amber-50/50">
                  {t(lang, 'Furnace (MT)', 'ফার্নেস (MT)')}
                </th>
                <th className="hidden md:table-cell px-3 py-2.5 font-semibold text-right">
                  {t(lang, 'Shifts', 'শিফট')}
                </th>
                <th className="hidden sm:table-cell px-3 py-2.5 font-semibold text-right">
                  {t(lang, 'Billets (Pcs)', 'বিলেট (পিস)')}
                </th>
                <th className="px-3 sm:px-4 py-2.5 font-semibold text-right text-sky-900 bg-sky-50/50">
                  {t(lang, 'Rolling Net (MT)', 'রোলিং নিট (MT)')}
                </th>
                <th className="px-3 sm:px-4 py-2.5 font-semibold text-right">
                  {t(lang, 'Variance (MT)', 'পার্থক্য (MT)')}
                </th>
                <th className="hidden lg:table-cell px-4 sm:px-6 py-2.5 font-semibold">
                  {t(lang, 'Coverage', 'তথ্যের অবস্থা')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr
                  key={r.date}
                  onClick={() => onSelectDateInMain?.(r.date)}
                  className={
                    onSelectDateInMain
                      ? 'hover:bg-slate-50 cursor-pointer transition-colors'
                      : 'hover:bg-slate-50'
                  }
                >
                  <td className="px-4 sm:px-6 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                    <span className="hidden sm:inline">{r.date}</span>
                    <span className="sm:hidden">{r.date.slice(5)}</span>
                  </td>
                  <td className="hidden md:table-cell px-3 py-2.5 text-right font-mono text-slate-700">
                    {r.heatCount > 0 ? r.heatCount : '—'}
                  </td>
                  <td className="px-3 sm:px-4 py-2.5 text-right font-mono font-semibold text-amber-900 bg-amber-50/30">
                    {r.heatCount > 0 ? r.furnaceMt.toFixed(3) : '—'}
                  </td>
                  <td className="hidden md:table-cell px-3 py-2.5 text-right font-mono text-slate-700">
                    {r.shiftCount > 0 ? r.shiftCount : '—'}
                  </td>
                  <td className="hidden sm:table-cell px-3 py-2.5 text-right font-mono text-slate-700">
                    {r.shiftCount > 0 ? r.rollingPcs.toLocaleString() : '—'}
                  </td>
                  <td className="px-3 sm:px-4 py-2.5 text-right font-mono font-semibold text-sky-900 bg-sky-50/30">
                    {r.shiftCount > 0 ? r.rollingOutputMt.toFixed(4) : '—'}
                  </td>
                  <td
                    className={`px-3 sm:px-4 py-2.5 text-right font-mono font-semibold ${
                      r.varianceMt >= 0 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {r.varianceMt >= 0 ? '+' : ''}
                    {r.varianceMt.toFixed(3)}
                  </td>
                  <td className="hidden lg:table-cell px-4 sm:px-6 py-2.5 text-xs text-slate-600 whitespace-nowrap">
                    {r.hasBoth
                      ? t(lang, 'Both mills reported', 'উভয় মিলের ডেটা আছে')
                      : r.heatCount > 0
                        ? t(lang, 'Furnace only', 'শুধু ফার্নেস')
                        : t(lang, 'Rolling only', 'শুধু রোলিং')}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    {t(lang, 'No records to compare yet.', 'তুলনার জন্য কোনো ডেটা নেই।')}
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot className="bg-slate-100/80 font-bold text-slate-900 border-t border-slate-300">
                <tr>
                  <td className="px-4 sm:px-6 py-3">{t(lang, 'Total', 'মোট')}</td>
                  <td className="hidden md:table-cell px-3 py-3 text-right font-mono">
                    {totals.heatCount}
                  </td>
                  <td className="px-3 sm:px-4 py-3 text-right font-mono text-amber-900">
                    {totals.furnaceMt.toFixed(3)}
                  </td>
                  <td className="hidden md:table-cell px-3 py-3 text-right font-mono">
                    {totals.shiftCount}
                  </td>
                  <td className="hidden sm:table-cell px-3 py-3 text-right font-mono">
                    {totals.rollingPcs.toLocaleString()}
                  </td>
                  <td className="px-3 sm:px-4 py-3 text-right font-mono text-sky-900">
                    {totals.rollingOutputMt.toFixed(4)}
                  </td>
                  <td
                    className={`px-3 sm:px-4 py-3 text-right font-mono ${
                      totals.varianceMt >= 0 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {totals.varianceMt >= 0 ? '+' : ''}
                    {totals.varianceMt.toFixed(3)}
                  </td>
                  <td className="hidden lg:table-cell px-4 sm:px-6 py-3 text-xs font-normal text-slate-600">
                    {t(lang, 'Verified formulas applied', 'যাচাইকৃত ফর্মুলা প্রযোজ্য')}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
      </div>

      <ReportCommentsSection
        lang={lang}
        storageKey={`compare_${preset}_${dateFilter}`}
        preparedBy={preparedBy}
        reportTitle={t(
          lang,
          'Daily Mill Comparison Report',
          'দৈনিক মিল তুলনা রিপোর্ট',
        )}
      />
    </div>
  );
}
