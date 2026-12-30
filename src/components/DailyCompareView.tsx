import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Printer, X } from 'lucide-react';
import type { PortalLang, RollingShiftRecord, SteelHeatRecord } from '../types/portal.ts';
import { aggregateRollingShifts, aggregateSteelHeats } from '../lib/calculations.ts';
import { t } from '../lib/i18n.ts';

interface DailyCompareViewProps {
  lang: PortalLang;
  rollingShifts: RollingShiftRecord[];
  steelHeats: SteelHeatRecord[];
  onSelectDateInMain?: (date: string) => void;
}

export function DailyCompareView({
  lang,
  rollingShifts,
  steelHeats,
  onSelectDateInMain,
}: DailyCompareViewProps) {
  const [mobileView, setMobileView] = useState<'table' | 'chart'>('table');
  const [dateFilter, setDateFilter] = useState<string>('all');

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

  const rows = useMemo(
    () => (dateFilter === 'all' ? allRows : allRows.filter((r) => r.date === dateFilter)),
    [allRows, dateFilter],
  );

  const totals = useMemo(() => {
    const filteredHeats =
      dateFilter === 'all' ? steelHeats : steelHeats.filter((h) => h.heatDate === dateFilter);
    const filteredShifts =
      dateFilter === 'all'
        ? rollingShifts
        : rollingShifts.filter((s) => s.shiftDate === dateFilter);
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
  }, [steelHeats, rollingShifts, dateFilter]);

  const chartData = useMemo(
    () =>
      rows.map((r) => ({
        date: r.date.slice(5),
        fullDate: r.date,
        furnaceMt: Number(r.furnaceMt.toFixed(3)),
        rollingMt: Number(r.rollingOutputMt.toFixed(3)),
      })),
    [rows],
  );

  const dateRangeLabel = useMemo(() => {
    if (rows.length === 0) return t(lang, 'No dates recorded yet', 'কোনো তারিখ পাওয়া যায়নি');
    if (rows.length === 1) return rows[0].date;
    return `${rows[0].date} ${t(lang, 'to', 'থেকে')} ${rows[rows.length - 1].date}`;
  }, [rows, lang]);

  return (
    <div className="bg-white sm:border sm:border-slate-200 sm:rounded-xl overflow-hidden divide-y divide-slate-200">
      {/* Compact page header */}
      <div className="px-3 sm:px-5 py-2.5 sm:py-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
            {t(lang, 'Daily Compare', 'দৈনিক তুলনা')}
          </h1>
          <p className="text-[11px] text-slate-500 tabular-nums truncate">
            {dateRangeLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 no-print">
          <div className="inline-flex items-center gap-1 bg-white border border-slate-300 rounded-md px-1.5 py-0.5">
            <input
              type="date"
              value={dateFilter === 'all' ? '' : dateFilter}
              onChange={(e) => setDateFilter(e.target.value || 'all')}
              aria-label={t(lang, 'Search by date', 'তারিখ দিয়ে খুঁজুন')}
              title={t(lang, 'Search by date', 'তারিখ দিয়ে খুঁজুন')}
              className="text-xs font-mono font-semibold text-slate-900 bg-transparent focus:outline-none py-0.5 cursor-pointer"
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
            aria-label="Filter comparison by date"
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
            onClick={() => window.print()}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{t(lang, 'Print', 'প্রিন্ট')}</span>
          </button>
        </div>
      </div>

      {/* Unified Flush KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200 bg-slate-50/40 tabular-nums">
        <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
          <div className="text-[11px] font-medium text-amber-800 truncate">
            {t(lang, 'Furnace Output', 'ফার্নেস উৎপাদন')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
            {totals.furnaceMt.toFixed(3)}{' '}
            <span className="text-[10px] sm:text-xs font-normal text-slate-500">MT</span>
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-500">
            {totals.heatCount} {t(lang, 'heats', 'টি হিট')}
          </div>
        </div>

        <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
          <div className="text-[11px] font-medium text-sky-800 truncate">
            {t(lang, 'Rolling Net', 'রোলিং নিট')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
            {totals.rollingOutputMt.toFixed(4)}{' '}
            <span className="text-[10px] sm:text-xs font-normal text-slate-500">MT</span>
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">
            {totals.shiftCount} {t(lang, 'shifts', 'শিফট')} · {totals.rollingPcs.toLocaleString()} pc
          </div>
        </div>

        <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
          <div className="text-[11px] font-medium text-slate-600 truncate">
            {t(lang, 'Variance (F − R)', 'পার্থক্য (F − R)')}
          </div>
          <div
            className={`mt-0.5 font-mono text-lg sm:text-2xl font-bold ${
              totals.varianceMt >= 0 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {totals.varianceMt >= 0 ? '+' : ''}
            {totals.varianceMt.toFixed(3)}{' '}
            <span className="text-[10px] sm:text-xs font-normal text-slate-500">MT</span>
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">
            {totals.varianceMt >= 0
              ? t(lang, 'Billet surplus', 'বিলেট উদ্বৃত্ত')
              : t(lang, 'From prior stock', 'পূর্বের স্টক থেকে')}
          </div>
        </div>

        <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
          <div className="text-[11px] font-medium text-slate-600 truncate">
            {t(lang, 'Dates Tracked', 'মোট তারিখ')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
            {rows.length}
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">
            {rows.filter((r) => r.hasBoth).length} {t(lang, 'both mills', 'দিনে উভয় মিল')}
          </div>
        </div>
      </div>

      {/* Mobile-only Table/Chart switcher */}
      <div className="md:hidden grid grid-cols-2 bg-slate-100 divide-x divide-slate-200 no-print">
        <button
          type="button"
          onClick={() => setMobileView('table')}
          className={`py-2 text-xs font-semibold cursor-pointer ${
            mobileView === 'table' ? 'bg-slate-900 text-white' : 'text-slate-600'
          }`}
        >
          {t(lang, 'Table', 'টেবিল')}
        </button>
        <button
          type="button"
          onClick={() => setMobileView('chart')}
          className={`py-2 text-xs font-semibold cursor-pointer ${
            mobileView === 'chart' ? 'bg-slate-900 text-white' : 'text-slate-600'
          }`}
        >
          {t(lang, 'Chart', 'চার্ট')}
        </button>
      </div>

      {/* Comparison Chart */}
      <div
        className={`p-3 sm:p-5 print-shadow-none ${
          mobileView === 'chart' ? 'block' : 'hidden md:block'
        }`}
      >
        <h2 className="text-xs sm:text-sm font-bold text-slate-900 mb-2">
          {t(lang, 'Daily Output Comparison (MT)', 'দৈনিক উৎপাদন তুলনা (টন)')}
        </h2>
        {chartData.length === 0 ? (
          <div className="h-56 flex items-center justify-center text-xs text-slate-500">
            {t(lang, 'No production records available yet.', 'এখনো কোনো প্রোডাকশন ডেটা নেই।')}
          </div>
        ) : (
          <div className="h-56 sm:h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                />
                <YAxis
                  tick={{ fontSize: 10, fill: '#475569' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#CBD5E1',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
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
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Side-by-Side Daily Table (fits mobile without horizontal scroll) */}
      <div
        className={`overflow-hidden print-shadow-none ${
          mobileView === 'table' ? 'block' : 'hidden md:block'
        }`}
      >
        <div className="px-3 sm:px-5 py-2.5 border-b border-slate-100">
          <h2 className="text-xs sm:text-sm font-bold text-slate-900">
            {t(lang, 'Per-Day Reconciliation', 'প্রতিদিনের মিল ও তুলনা')}
          </h2>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-xs text-left tabular-nums">
            <thead className="bg-slate-900 text-slate-100 whitespace-nowrap">
              <tr>
                <th className="px-3 sm:px-4 py-2.5 font-semibold">{t(lang, 'Date', 'তারিখ')}</th>
                <th className="hidden md:table-cell px-3 py-2.5 font-semibold text-right">
                  {t(lang, 'Heats', 'হিট')}
                </th>
                <th className="px-2 sm:px-4 py-2.5 font-semibold text-right bg-amber-950/70 text-amber-200">
                  {t(lang, 'Furn. MT', 'ফার্নেস')}
                </th>
                <th className="hidden md:table-cell px-3 py-2.5 font-semibold text-right">
                  {t(lang, 'Shifts', 'শিফট')}
                </th>
                <th className="hidden sm:table-cell px-3 py-2.5 font-semibold text-right">
                  {t(lang, 'Roll. Pcs', 'পিস')}
                </th>
                <th className="px-2 sm:px-4 py-2.5 font-semibold text-right bg-sky-950/70 text-sky-200">
                  {t(lang, 'Roll. MT', 'রোলিং')}
                </th>
                <th className="px-3 sm:px-4 py-2.5 font-semibold text-right">
                  {t(lang, 'Diff', 'পার্থক্য')}
                </th>
                <th className="hidden lg:table-cell px-4 py-2.5 font-semibold">
                  {t(lang, 'Status', 'অবস্থা')}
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
                  <td className="px-3 sm:px-4 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                    <span className="hidden sm:inline">{r.date}</span>
                    <span className="sm:hidden">{r.date.slice(5)}</span>
                  </td>
                  <td className="hidden md:table-cell px-3 py-2.5 text-right font-mono text-slate-700">
                    {r.heatCount > 0 ? r.heatCount : '—'}
                  </td>
                  <td className="px-2 sm:px-4 py-2.5 text-right font-mono font-semibold text-amber-900 bg-amber-50/40">
                    {r.heatCount > 0 ? r.furnaceMt.toFixed(3) : '—'}
                  </td>
                  <td className="hidden md:table-cell px-3 py-2.5 text-right font-mono text-slate-700">
                    {r.shiftCount > 0 ? r.shiftCount : '—'}
                  </td>
                  <td className="hidden sm:table-cell px-3 py-2.5 text-right font-mono text-slate-700">
                    {r.shiftCount > 0 ? r.rollingPcs.toLocaleString() : '—'}
                  </td>
                  <td className="px-2 sm:px-4 py-2.5 text-right font-mono font-semibold text-sky-900 bg-sky-50/40">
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
                  <td className="hidden lg:table-cell px-4 py-2.5 text-xs text-slate-600 whitespace-nowrap">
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
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    {t(lang, 'No records to compare yet.', 'তুলনার জন্য কোনো ডেটা নেই।')}
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                <tr>
                  <td className="px-3 sm:px-4 py-2.5">{t(lang, 'Total', 'মোট')}</td>
                  <td className="hidden md:table-cell px-3 py-2.5 text-right font-mono">
                    {totals.heatCount}
                  </td>
                  <td className="px-2 sm:px-4 py-2.5 text-right font-mono text-amber-900">
                    {totals.furnaceMt.toFixed(3)}
                  </td>
                  <td className="hidden md:table-cell px-3 py-2.5 text-right font-mono">
                    {totals.shiftCount}
                  </td>
                  <td className="hidden sm:table-cell px-3 py-2.5 text-right font-mono">
                    {totals.rollingPcs.toLocaleString()}
                  </td>
                  <td className="px-2 sm:px-4 py-2.5 text-right font-mono text-sky-900">
                    {totals.rollingOutputMt.toFixed(4)}
                  </td>
                  <td
                    className={`px-3 sm:px-4 py-2.5 text-right font-mono ${
                      totals.varianceMt >= 0 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {totals.varianceMt >= 0 ? '+' : ''}
                    {totals.varianceMt.toFixed(3)}
                  </td>
                  <td className="hidden lg:table-cell px-4 py-2.5 text-xs font-normal text-slate-600">
                    {t(lang, 'Verified formulas applied', 'যাচাইকৃত ফর্মুলা প্রযোজ্য')}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
